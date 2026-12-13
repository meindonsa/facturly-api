import { and, eq, exists, gt, notExists, sql } from 'drizzle-orm';
import { db } from '../../config/db.js';
import { organization, subscription } from '../../db/schema/index.js';
import { cache } from '../utils/cache.js';
import { authCache } from '../utils/auth-cache.js';

const CRON_INTERVAL = Number(process.env.CRON_INTERVAL_MS ?? 60 * 60 * 1000); // 1 h par défaut

/**
 * Passe à INACTIVE les organisations ACTIVE dont tous les abonnements sont expirés.
 * Une organisation qui n'a jamais eu d'abonnement n'est pas touchée.
 */
export async function deactivateExpiredOrganizations(): Promise<number> {
    const now = new Date();

    const updated = await db
        .update(organization)
        .set({ status: 'INACTIVE', updatedAt: now })
        .where(
            and(
                eq(organization.status, 'ACTIVE'),
                exists(
                    db.select({ one: sql`1` })
                        .from(subscription)
                        .where(eq(subscription.organizationId, organization.id))
                ),
                notExists(
                    db.select({ one: sql`1` })
                        .from(subscription)
                        .where(and(eq(subscription.organizationId, organization.id), gt(subscription.expiresAt, now)))
                )
            )
        )
        .returning({ id: organization.id, name: organization.name });

    if (updated.length > 0) {
        for (const { id } of updated) authCache.invalidateOrganization(id);
        cache.invalidate('/organizations');
        cache.invalidate('/subscriptions');
        cache.invalidate('GET:/stats');
        console.log(`[cron] ${updated.length} organisation(s) désactivée(s) (abonnement expiré) : ${updated.map((o) => o.name).join(', ')}`);
    }

    return updated.length;
}

async function runJobs(): Promise<void> {
    try {
        await deactivateExpiredOrganizations();
    } catch (e) {
        console.error('[cron] Erreur lors de la désactivation des organisations expirées', e);
    }
}

let cronHandle: ReturnType<typeof setInterval> | null = null;

export function startCron(): void {
    if (cronHandle) return;
    console.log(`[cron] Démarrage — intervalle : ${CRON_INTERVAL / 1000}s`);
    void runJobs();
    cronHandle = setInterval(runJobs, CRON_INTERVAL);
}

export function stopCron(): void {
    if (cronHandle) clearInterval(cronHandle);
    cronHandle = null;
}
