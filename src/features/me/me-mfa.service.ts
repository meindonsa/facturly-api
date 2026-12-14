import { eq } from 'drizzle-orm';
import { db } from '../../config/db.js';
import { user } from '../../db/schema/index.js';
import { verifyPassword } from '../../shared/utils/password.js';
import { encryptSecret } from '../../shared/utils/secret-box.js';
import { createTotpSecret, totpQrCode, totpUri, verifyTotp } from '../../shared/utils/totp.js';
import { SettingsService } from '../settings/settings.service.js';
import { MfaService } from '../auth/mfa.service.js';
import type { MfaMethod } from '../settings/settings.schema.js';

// MFA de l'utilisateur connecté : choix de la méthode et configuration de l'App Authenticator
export class MeMfaService {
    private static async loadUser(userId: string) {
        const rows = await db.select().from(user).where(eq(user.id, userId)).limit(1);
        if (!rows[0]) throw new Error('Utilisateur introuvable');
        return rows[0];
    }

    static async get(userId: string) {
        const [u, settings] = await Promise.all([this.loadUser(userId), SettingsService.get()]);
        return {
            platform: settings.mfa,
            method: u.mfaMethod,
            effectiveMethod: MfaService.effectiveMethod(u, settings),
            authenticator: { configured: !!u.totpSecret, confirmedAt: u.totpConfirmedAt },
        };
    }

    static async setMethod(userId: string, method: MfaMethod | null) {
        const [u, settings] = await Promise.all([this.loadUser(userId), SettingsService.get()]);
        if (method && !settings.mfa.methods[method]) {
            throw new Error('Cette méthode n\'est pas autorisée sur la plateforme');
        }
        if (method === 'AUTHENTICATOR' && !u.totpSecret) {
            throw new Error('Configurez d\'abord l\'App Authenticator');
        }
        await db.update(user).set({ mfaMethod: method, updatedAt: new Date() }).where(eq(user.id, userId));
        return this.get(userId);
    }

    // Prépare un nouveau secret ; il ne remplace l'ancien qu'après confirmation d'un code
    static async startAuthenticatorSetup(userId: string, password?: string) {
        const [u, settings] = await Promise.all([this.loadUser(userId), SettingsService.get()]);
        if (!settings.mfa.methods.AUTHENTICATOR) {
            throw new Error('L\'App Authenticator n\'est pas autorisée sur la plateforme');
        }
        // Remplacer l'App Authenticator revient à la retirer : même contrôle par mot de passe
        if (u.totpSecret && !(password && (await verifyPassword(password, u.passwordHash)))) {
            throw new Error(password ? 'Mot de passe incorrect' : 'Saisissez votre mot de passe pour changer de téléphone');
        }
        const secret = createTotpSecret();
        await db.update(user).set({ totpPendingSecret: encryptSecret(secret), updatedAt: new Date() }).where(eq(user.id, userId));
        const otpauthUrl = totpUri(u.email, secret);
        return { secret, otpauthUrl, qrCode: await totpQrCode(otpauthUrl) };
    }

    static async confirmAuthenticator(userId: string, code: string) {
        const u = await this.loadUser(userId);
        if (!u.totpPendingSecret) throw new Error('Aucune configuration en cours. Recommencez.');
        if (!(await verifyTotp(u.totpPendingSecret, code))) throw new Error('Code incorrect');
        await db
            .update(user)
            .set({
                totpSecret: u.totpPendingSecret,
                totpPendingSecret: null,
                totpConfirmedAt: new Date(),
                mfaMethod: 'AUTHENTICATOR',
                updatedAt: new Date(),
            })
            .where(eq(user.id, userId));
        return this.get(userId);
    }

    // Retire l'App Authenticator : la méthode par défaut reprend la main
    static async removeAuthenticator(userId: string, password: string) {
        const u = await this.loadUser(userId);
        if (!(await verifyPassword(password, u.passwordHash))) {
            throw new Error('Mot de passe incorrect');
        }
        await db
            .update(user)
            .set({
                totpSecret: null,
                totpPendingSecret: null,
                totpConfirmedAt: null,
                mfaMethod: u.mfaMethod === 'AUTHENTICATOR' ? null : u.mfaMethod,
                updatedAt: new Date(),
            })
            .where(eq(user.id, userId));
        return this.get(userId);
    }
}
