import { eq } from 'drizzle-orm';
import { db } from '../../config/db.js';
import { platformSetting } from '../../db/schema/index.js';
import type { MfaMethod, PlatformSettings, UpdateSettingsRequest } from './settings.schema.js';

type Row = typeof platformSetting.$inferSelect;

// Les paramètres sont lus à chaque requête (maintenance, connexion) : gardés en mémoire 5 min.
// update() remplace aussitôt la valeur en mémoire : une modification du backoffice s'applique tout de suite.
const TTL_MS = 5 * 60_000;
let cached: { value: PlatformSettings; at: number } | null = null;

const toSettings = (row: Row): PlatformSettings => ({
    maintenance: {
        webapp: { enabled: row.maintenanceWebapp, since: row.maintenanceWebappSince },
        mobile: { enabled: row.maintenanceMobile, since: row.maintenanceMobileSince },
    },
    mfa: {
        enabled: row.mfaEnabled,
        methods: { EMAIL: row.mfaEmailAllowed, AUTHENTICATOR: row.mfaAuthenticatorAllowed },
        defaultMethod: row.mfaDefaultMethod,
    },
    updatedAt: row.updatedAt,
});

export class SettingsService {
    private static async loadRow(): Promise<Row> {
        const rows = await db.select().from(platformSetting).where(eq(platformSetting.id, 1)).limit(1);
        if (rows[0]) return rows[0];
        // Ligne créée par la migration ; recréée au besoin
        const [created] = await db.insert(platformSetting).values({ id: 1 }).onConflictDoNothing().returning();
        return created ?? (await db.select().from(platformSetting).where(eq(platformSetting.id, 1)).limit(1))[0];
    }

    static async get(): Promise<PlatformSettings> {
        if (cached && Date.now() - cached.at < TTL_MS) return cached.value;
        const value = toSettings(await this.loadRow());
        cached = { value, at: Date.now() };
        return value;
    }

    static async update(req: UpdateSettingsRequest, adminId: string): Promise<PlatformSettings> {
        const current = await this.get();
        const now = new Date();
        const patch: Partial<typeof platformSetting.$inferInsert> = { updatedAt: now, updatedBy: adminId };

        const webapp = req.maintenance?.webapp;
        if (webapp !== undefined && webapp !== current.maintenance.webapp.enabled) {
            patch.maintenanceWebapp = webapp;
            patch.maintenanceWebappSince = webapp ? now : null;
        }
        const mobile = req.maintenance?.mobile;
        if (mobile !== undefined && mobile !== current.maintenance.mobile.enabled) {
            patch.maintenanceMobile = mobile;
            patch.maintenanceMobileSince = mobile ? now : null;
        }

        if (req.mfa?.enabled !== undefined) patch.mfaEnabled = req.mfa.enabled;

        const methods = { ...current.mfa.methods, ...(req.mfa?.methods ?? {}) } as Record<MfaMethod, boolean>;
        if (!methods.EMAIL && !methods.AUTHENTICATOR) {
            throw new Error('Au moins une méthode MFA doit rester autorisée');
        }
        patch.mfaEmailAllowed = methods.EMAIL;
        patch.mfaAuthenticatorAllowed = methods.AUTHENTICATOR;

        let defaultMethod = req.mfa?.defaultMethod ?? current.mfa.defaultMethod;
        if (req.mfa?.defaultMethod && !methods[req.mfa.defaultMethod]) {
            throw new Error('La méthode par défaut doit faire partie des méthodes autorisées');
        }
        // La méthode par défaut retirée bascule sur celle qui reste
        if (!methods[defaultMethod]) defaultMethod = methods.EMAIL ? 'EMAIL' : 'AUTHENTICATOR';
        patch.mfaDefaultMethod = defaultMethod;

        await this.loadRow();
        const [row] = await db.update(platformSetting).set(patch).where(eq(platformSetting.id, 1)).returning();
        const value = toSettings(row);
        cached = { value, at: Date.now() };
        return value;
    }

    // Vue publique, lisible sans être connecté (écran de maintenance, écran de connexion)
    static async getPublic() {
        const s = await this.get();
        return {
            maintenance: { webapp: s.maintenance.webapp.enabled, mobile: s.maintenance.mobile.enabled },
            mfa: { enabled: s.mfa.enabled },
        };
    }
}
