import { sql, type SQL } from 'drizzle-orm';
import { db } from '../../config/db.js';
import { SettingsService } from '../settings/settings.service.js';
import type { OrganizationStatsQuery, RevenueQuery } from './stats.schema.js';

type Row = Record<string, unknown>;

const rows = async <T = Row>(query: SQL): Promise<T[]> => (await db.execute(query)) as unknown as T[];
// COUNT et SUM reviennent en bigint (chaîne) avec postgres.js
const num = (value: unknown): number => Number(value ?? 0);

const ORG_STATUSES = ['PENDING', 'ACTIVE', 'SUSPENDED', 'INACTIVE', 'DELETED'] as const;
const USER_STATUSES = ['ACTIVE', 'BLOCKED', 'DELETED'] as const;
const ROLES = ['OWNER', 'COLLABORATOR', 'ADMIN'] as const;

const countBy = <K extends string>(keys: readonly K[], list: Row[], field: string): Record<K, number> => {
    const out = Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;
    for (const r of list) {
        const key = r[field] as K;
        if (key in out) out[key] = num(r.count);
    }
    return out;
};

// Les statistiques ne concernent que la plateforme : aucune donnée de facture hors chiffre d'affaires
export class StatsService {
    static async overview(tz: string) {
        const [orgRows, orgThisMonth, userRows, roleRows, userThisMonth, subsLatest, subsThisMonth, expiring, errors, growth, daily, heatmap, settings] =
            await Promise.all([
                rows(sql`SELECT status, COUNT(*) AS count FROM organization GROUP BY status`),
                rows(sql`SELECT COUNT(*) AS count FROM organization
                         WHERE created_at AT TIME ZONE ${tz} >= date_trunc('month', now() AT TIME ZONE ${tz})`),
                rows(sql`SELECT status, COUNT(*) AS count FROM "user" WHERE role <> 'ADMIN' GROUP BY status`),
                rows(sql`SELECT role, COUNT(*) AS count FROM "user" WHERE status <> 'DELETED' GROUP BY role`),
                rows(sql`SELECT COUNT(*) AS count FROM "user"
                         WHERE role <> 'ADMIN' AND created_at AT TIME ZONE ${tz} >= date_trunc('month', now() AT TIME ZONE ${tz})`),
                // Abonnement actif = le plus récent de chaque organisation (organisations supprimées exclues)
                rows(sql`SELECT COUNT(*) FILTER (WHERE l.expires_at > now()) AS active,
                                COUNT(*) FILTER (WHERE l.expires_at <= now()) AS expired
                         FROM (SELECT DISTINCT ON (s.organization_id) s.organization_id, s.expires_at
                               FROM subscription s JOIN organization o ON o.id = s.organization_id
                               WHERE o.status <> 'DELETED'
                               ORDER BY s.organization_id, s.paid_at DESC) l`),
                rows(sql`SELECT COUNT(*) AS count FROM subscription
                         WHERE paid_at AT TIME ZONE ${tz} >= date_trunc('month', now() AT TIME ZONE ${tz})`),
                rows(sql`SELECT l.organization_id, o.name, l.expires_at
                         FROM (SELECT DISTINCT ON (organization_id) organization_id, expires_at
                               FROM subscription ORDER BY organization_id, paid_at DESC) l
                         JOIN organization o ON o.id = l.organization_id
                         WHERE o.status <> 'DELETED' AND l.expires_at > now() AND l.expires_at <= now() + interval '30 days'
                         ORDER BY l.expires_at`),
                rows(sql`SELECT COUNT(*) AS count FROM log
                         WHERE level IN ('ERROR', 'CRITICAL') AND created_at > now() - interval '24 hours'`),
                // 12 derniers mois : créations par mois et totaux cumulés à la fin de chaque mois
                rows(sql`WITH months AS (
                           SELECT generate_series(date_trunc('month', now() AT TIME ZONE ${tz}) - interval '11 months',
                                                  date_trunc('month', now() AT TIME ZONE ${tz}), interval '1 month') AS m)
                         SELECT to_char(m, 'YYYY-MM') AS month,
                           (SELECT COUNT(*) FROM organization WHERE date_trunc('month', created_at AT TIME ZONE ${tz}) = m) AS organizations,
                           (SELECT COUNT(*) FROM "user" WHERE role <> 'ADMIN' AND date_trunc('month', created_at AT TIME ZONE ${tz}) = m) AS users,
                           (SELECT COUNT(*) FROM subscription WHERE date_trunc('month', paid_at AT TIME ZONE ${tz}) = m) AS subscriptions,
                           (SELECT COUNT(*) FROM organization WHERE created_at AT TIME ZONE ${tz} < m + interval '1 month') AS cumulative_organizations,
                           (SELECT COUNT(*) FROM "user" WHERE role <> 'ADMIN' AND created_at AT TIME ZONE ${tz} < m + interval '1 month') AS cumulative_users
                         FROM months ORDER BY m`),
                // Une connexion réussie = une session (refresh_token) ouverte ; les ADMIN ne sont pas comptés
                rows(sql`WITH days AS (
                           SELECT generate_series((now() AT TIME ZONE ${tz})::date - 29, (now() AT TIME ZONE ${tz})::date, interval '1 day')::date AS d)
                         SELECT to_char(d, 'YYYY-MM-DD') AS date, COUNT(rt.id) AS count
                         FROM days
                         LEFT JOIN (SELECT rt.id, rt.created_at FROM refresh_token rt JOIN "user" u ON u.id = rt.user_id WHERE u.role <> 'ADMIN') rt
                           ON (rt.created_at AT TIME ZONE ${tz})::date = d
                         GROUP BY d ORDER BY d`),
                rows(sql`SELECT EXTRACT(ISODOW FROM rt.created_at AT TIME ZONE ${tz})::int AS weekday,
                                EXTRACT(HOUR FROM rt.created_at AT TIME ZONE ${tz})::int AS hour,
                                COUNT(*) AS count
                         FROM refresh_token rt JOIN "user" u ON u.id = rt.user_id
                         WHERE u.role <> 'ADMIN' AND rt.created_at > now() - interval '28 days'
                         GROUP BY 1, 2 ORDER BY 1, 2`),
                SettingsService.get(),
            ]);

        const orgByStatus = countBy(ORG_STATUSES, orgRows, 'status');
        const userByStatus = countBy(USER_STATUSES, userRows, 'status');
        const dailyLogins = daily.map((r) => ({ date: String(r.date), count: num(r.count) }));
        const sum = (list: { count: number }[]) => list.reduce((acc, r) => acc + r.count, 0);

        return {
            actions: {
                pendingOrganizations: orgByStatus.PENDING,
                expiringSubscriptions: expiring.length,
                errorsLast24h: num(errors[0]?.count),
                maintenance: { webapp: settings.maintenance.webapp.enabled, mobile: settings.maintenance.mobile.enabled },
            },
            organizations: {
                total: Object.values(orgByStatus).reduce((a, b) => a + b, 0),
                byStatus: orgByStatus,
                createdThisMonth: num(orgThisMonth[0]?.count),
            },
            users: {
                total: Object.values(userByStatus).reduce((a, b) => a + b, 0),
                byStatus: userByStatus,
                byRole: countBy(ROLES, roleRows, 'role'),
                createdThisMonth: num(userThisMonth[0]?.count),
            },
            subscriptions: {
                active: num(subsLatest[0]?.active),
                expired: num(subsLatest[0]?.expired),
                paidThisMonth: num(subsThisMonth[0]?.count),
                expiring: expiring.map((r) => ({
                    organizationId: String(r.organization_id),
                    organizationName: String(r.name),
                    expiresAt: new Date(r.expires_at as string).toISOString(),
                })),
            },
            growth: growth.map((r) => ({
                month: String(r.month),
                organizations: num(r.organizations),
                users: num(r.users),
                subscriptions: num(r.subscriptions),
                cumulativeOrganizations: num(r.cumulative_organizations),
                cumulativeUsers: num(r.cumulative_users),
            })),
            logins: {
                daily: dailyLogins,
                last7Days: sum(dailyLogins.slice(-7)),
                previous7Days: sum(dailyLogins.slice(-14, -7)),
                heatmap: heatmap.map((r) => ({ weekday: num(r.weekday), hour: num(r.hour), count: num(r.count) })),
            },
        };
    }

    // Chiffre d'affaires = factures PAID, rangées au mois de leur paiement (issueDate si paidAt est absent)
    static async revenue({ tz, year: requestedYear, organizationId }: RevenueQuery) {
        const [{ current_year }] = await rows<{ current_year: number }>(
            sql`SELECT EXTRACT(YEAR FROM now() AT TIME ZONE ${tz})::int AS current_year`
        );
        const year = requestedYear ?? num(current_year);
        const paidDate = sql`(COALESCE(paid_at, issue_date) AT TIME ZONE ${tz})`;
        const orgFilter = organizationId ? sql`AND organization_id = ${organizationId}` : sql``;

        const [monthly, platform, top, years, organizations] = await Promise.all([
            rows(sql`SELECT EXTRACT(YEAR FROM ${paidDate})::int AS y, EXTRACT(MONTH FROM ${paidDate})::int AS m, SUM(total_amount) AS total
                     FROM invoice WHERE status = 'PAID' AND EXTRACT(YEAR FROM ${paidDate}) IN (${year}, ${year - 1}) ${orgFilter}
                     GROUP BY 1, 2`),
            rows(sql`SELECT COALESCE(SUM(total_amount), 0) AS total FROM invoice
                     WHERE status = 'PAID' AND EXTRACT(YEAR FROM ${paidDate}) = ${year}`),
            organizationId
                ? Promise.resolve([] as Row[])
                : rows(sql`SELECT i.organization_id, o.name, SUM(i.total_amount) AS total
                           FROM invoice i JOIN organization o ON o.id = i.organization_id
                           WHERE i.status = 'PAID' AND EXTRACT(YEAR FROM (COALESCE(i.paid_at, i.issue_date) AT TIME ZONE ${tz})) = ${year}
                           GROUP BY i.organization_id, o.name ORDER BY total DESC LIMIT 5`),
            rows(sql`SELECT DISTINCT EXTRACT(YEAR FROM ${paidDate})::int AS y FROM invoice WHERE status = 'PAID'`),
            rows(sql`SELECT id, name, status FROM organization ORDER BY lower(name)`),
        ]);

        const months = Array<number>(12).fill(0);
        const previousYearMonths = Array<number>(12).fill(0);
        for (const r of monthly) {
            const target = num(r.y) === year ? months : previousYearMonths;
            target[num(r.m) - 1] = num(r.total);
        }
        const total = months.reduce((a, b) => a + b, 0);

        return {
            year,
            organizationId: organizationId ?? null,
            months,
            previousYearMonths,
            total,
            previousTotal: previousYearMonths.reduce((a, b) => a + b, 0),
            platformTotal: num(platform[0]?.total),
            top: top.map((r) => ({ organizationId: String(r.organization_id), name: String(r.name), total: num(r.total) })),
            years: [...new Set([num(current_year), ...years.map((r) => num(r.y))])].sort((a, b) => b - a),
            organizations: organizations.map((r) => ({ id: String(r.id), name: String(r.name), status: String(r.status) })),
        };
    }

    // Accueil de la webapp : chiffres de l'organisation de l'utilisateur (jamais ceux d'une autre)
    static async organization(organizationId: string, { tz, year: requestedYear }: OrganizationStatsQuery) {
        const [{ current_year, current_month }] = await rows<{ current_year: number; current_month: number }>(
            sql`SELECT EXTRACT(YEAR FROM now() AT TIME ZONE ${tz})::int AS current_year,
                       EXTRACT(MONTH FROM now() AT TIME ZONE ${tz})::int AS current_month`
        );
        const year = requestedYear ?? num(current_year);
        const paidDate = sql`(COALESCE(paid_at, issue_date) AT TIME ZONE ${tz})`;
        const monthStart = sql`date_trunc('month', now() AT TIME ZONE ${tz})`;

        const [monthly, statusRows, thisMonth, years] = await Promise.all([
            rows(sql`SELECT EXTRACT(YEAR FROM ${paidDate})::int AS y, EXTRACT(MONTH FROM ${paidDate})::int AS m,
                            SUM(total_amount) AS total, COUNT(*) AS count
                     FROM invoice WHERE organization_id = ${organizationId} AND status = 'PAID'
                       AND EXTRACT(YEAR FROM ${paidDate}) IN (${year}, ${year - 1})
                     GROUP BY 1, 2`),
            // Les factures supprimées restent en base pour les statistiques de la plateforme, pas ici
            rows(sql`SELECT status, COUNT(*) AS count, COALESCE(SUM(total_amount), 0) AS total
                     FROM invoice WHERE organization_id = ${organizationId} AND status <> 'DELETED' GROUP BY status`),
            rows(sql`SELECT
                        COUNT(*) FILTER (WHERE (created_at AT TIME ZONE ${tz}) >= ${monthStart} AND status <> 'DELETED') AS created,
                        COUNT(*) FILTER (WHERE status = 'PAID' AND ${paidDate} >= ${monthStart}) AS paid_count,
                        COALESCE(SUM(total_amount) FILTER (WHERE status = 'PAID' AND ${paidDate} >= ${monthStart}), 0) AS paid_total,
                        COALESCE(SUM(total_amount) FILTER (WHERE status = 'PAID' AND ${paidDate} >= ${monthStart} - interval '1 month'
                                                                AND ${paidDate} < ${monthStart}), 0) AS previous_paid_total
                     FROM invoice WHERE organization_id = ${organizationId}`),
            rows(sql`SELECT DISTINCT EXTRACT(YEAR FROM ${paidDate})::int AS y FROM invoice
                     WHERE organization_id = ${organizationId} AND status = 'PAID'`),
        ]);

        const months = Array<number>(12).fill(0);
        const previousYearMonths = Array<number>(12).fill(0);
        for (const r of monthly) {
            (num(r.y) === year ? months : previousYearMonths)[num(r.m) - 1] = num(r.total);
        }
        const byStatus = (status: string) => statusRows.find((r) => r.status === status);
        const m = thisMonth[0] ?? {};

        return {
            year,
            currentYear: num(current_year),
            currentMonth: num(current_month),
            years: [...new Set([num(current_year), ...years.map((r) => num(r.y))])].sort((a, b) => b - a),
            months,
            previousYearMonths,
            total: months.reduce((a, b) => a + b, 0),
            previousTotal: previousYearMonths.reduce((a, b) => a + b, 0),
            invoices: {
                draft: { count: num(byStatus('DRAFT')?.count), total: num(byStatus('DRAFT')?.total) },
                paid: { count: num(byStatus('PAID')?.count), total: num(byStatus('PAID')?.total) },
                cancelled: { count: num(byStatus('CANCELLED')?.count), total: num(byStatus('CANCELLED')?.total) },
            },
            month: {
                created: num(m.created),
                paidCount: num(m.paid_count),
                paidTotal: num(m.paid_total),
                previousPaidTotal: num(m.previous_paid_total),
            },
        };
    }
}
