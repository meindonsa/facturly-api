import { randomInt } from 'node:crypto';
import { and, eq, isNull, lt, sql } from 'drizzle-orm';
import { consume, rateLimiters } from '../../shared/utils/rate-limiter.js';
import { db } from '../../config/db.js';
import { mfaChallenge, user } from '../../db/schema/index.js';
import { hashPassword, verifyPassword } from '../../shared/utils/password.js';
import { verifyTotp } from '../../shared/utils/totp.js';
import { getEmailService } from '../../shared/services/email.service.js';
import { SettingsService } from '../settings/settings.service.js';
import type { MfaMethod, PlatformSettings } from '../settings/settings.schema.js';
import type { MfaRequiredResponse } from './auth.schema.js';
import type { SessionClient } from './auth.service.js';

type UserRow = typeof user.$inferSelect;

const CHALLENGE_TTL_MIN = 10;
const MAX_ATTEMPTS = 5;

const maskEmail = (email: string): string => {
    const [local, domain] = email.split('@');
    const visible = local.slice(0, Math.min(2, local.length));
    return `${visible}${'•'.repeat(Math.max(1, local.length - visible.length))}@${domain}`;
};

const newEmailCode = (): string => randomInt(0, 1_000_000).toString().padStart(6, '0');

export class MfaService {
    /**
     * Méthode appliquée à un utilisateur : son choix s'il est autorisé (et l'App Authenticator configurée),
     * sinon la méthode par défaut. Un compte sans App Authenticator configurée reçoit un code par email.
     */
    static effectiveMethod(
        u: Pick<UserRow, 'mfaMethod' | 'totpSecret'>,
        settings: PlatformSettings
    ): MfaMethod {
        const allowed = settings.mfa.methods;
        const canUse = (m: MfaMethod) => allowed[m] && (m === 'EMAIL' || !!u.totpSecret);
        if (u.mfaMethod && canUse(u.mfaMethod)) return u.mfaMethod;
        if (canUse(settings.mfa.defaultMethod)) return settings.mfa.defaultMethod;
        return 'EMAIL';
    }

    // Retourne null si la MFA n'est pas active : la connexion se termine directement
    static async startIfRequired(u: UserRow, client: SessionClient): Promise<MfaRequiredResponse | null> {
        const settings = await SettingsService.get();
        if (!settings.mfa.enabled) return null;

        const method = this.effectiveMethod(u, settings);
        const expiresAt = new Date(Date.now() + CHALLENGE_TTL_MIN * 60_000);
        const code = method === 'EMAIL' ? newEmailCode() : null;

        // Une seule vérification en cours par utilisateur
        await db
            .update(mfaChallenge)
            .set({ consumedAt: new Date() })
            .where(and(eq(mfaChallenge.userId, u.id), isNull(mfaChallenge.consumedAt)));

        const [challenge] = await db
            .insert(mfaChallenge)
            .values({
                userId: u.id,
                method,
                codeHash: code ? await hashPassword(code) : null,
                userAgent: client.userAgent?.slice(0, 500) ?? null,
                ipAddress: client.ipAddress?.slice(0, 45) ?? null,
                expiresAt,
            })
            .returning();

        if (code) await this.sendCode(u.email, code);

        return {
            mfaRequired: true,
            challengeId: challenge.id,
            method,
            emailHint: method === 'EMAIL' ? maskEmail(u.email) : undefined,
            expiresAt,
        };
    }

    private static async sendCode(email: string, code: string): Promise<void> {
        const emailService = getEmailService();
        if (!emailService) {
            console.warn(`Mail service not configured, MFA code for ${email}: ${code}`);
            return;
        }
        try {
            await emailService.sendMfaCodeEmail(email, code);
        } catch (e) {
            console.error('Failed to send MFA code email:', e);
            throw new Error('Impossible d\'envoyer le code par email. Réessayez.');
        }
    }

    private static async loadOpenChallenge(challengeId: string) {
        const rows = await db.select().from(mfaChallenge).where(eq(mfaChallenge.id, challengeId)).limit(1);
        const ch = rows[0];
        if (!ch || ch.consumedAt || new Date() > ch.expiresAt || ch.attempts >= MAX_ATTEMPTS) {
            throw new Error('Vérification expirée. Reconnectez-vous.');
        }
        return ch;
    }

    // Vérifie le code. Retourne l'utilisateur et l'appareil d'origine pour ouvrir la session.
    static async verify(challengeId: string, code: string): Promise<{ user: UserRow; client: SessionClient }> {
        const ch = await this.loadOpenChallenge(challengeId);
        const users = await db.select().from(user).where(eq(user.id, ch.userId)).limit(1);
        const u = users[0];
        if (!u) throw new Error('Vérification expirée. Reconnectez-vous.');

        // L'essai est compté AVANT de vérifier le code, en une seule requête : des requêtes envoyées
        // en même temps ne peuvent pas toutes passer sous la limite des 5 essais
        const counted = await db
            .update(mfaChallenge)
            .set({ attempts: sql`${mfaChallenge.attempts} + 1` })
            .where(and(eq(mfaChallenge.id, ch.id), isNull(mfaChallenge.consumedAt), lt(mfaChallenge.attempts, MAX_ATTEMPTS)))
            .returning({ attempts: mfaChallenge.attempts });
        if (counted.length === 0) throw new Error('Trop d\'essais. Reconnectez-vous.');
        const attempts = counted[0].attempts;

        const valid =
            ch.method === 'EMAIL'
                ? !!ch.codeHash && (await verifyPassword(code, ch.codeHash))
                : !!u.totpSecret && (await verifyTotp(u.totpSecret, code));

        if (!valid) {
            const left = MAX_ATTEMPTS - attempts;
            throw new Error(
                left > 0
                    ? `Code incorrect. ${left} essai${left > 1 ? 's' : ''} restant${left > 1 ? 's' : ''}.`
                    : 'Trop d\'essais. Reconnectez-vous.'
            );
        }

        // Usage unique : la condition consumedAt IS NULL empêche deux validations simultanées
        const consumed = await db
            .update(mfaChallenge)
            .set({ consumedAt: new Date() })
            .where(and(eq(mfaChallenge.id, ch.id), isNull(mfaChallenge.consumedAt)))
            .returning({ id: mfaChallenge.id });
        if (consumed.length === 0) throw new Error('Vérification expirée. Reconnectez-vous.');

        return {
            user: u,
            client: { userAgent: ch.userAgent ?? undefined, ipAddress: ch.ipAddress ?? undefined },
        };
    }

    // Renvoie un nouveau code email pour la même vérification
    static async resend(challengeId: string): Promise<{ expiresAt: Date }> {
        const ch = await this.loadOpenChallenge(challengeId);
        if (ch.method !== 'EMAIL') throw new Error('Le code vient de votre App Authenticator.');
        // 3 renvois au plus par vérification (évite d'inonder une boîte mail)
        consume(rateLimiters.mfaResend, ch.id);
        const users = await db.select({ email: user.email }).from(user).where(eq(user.id, ch.userId)).limit(1);
        if (!users[0]) throw new Error('Vérification expirée. Reconnectez-vous.');

        const code = newEmailCode();
        const expiresAt = new Date(Date.now() + CHALLENGE_TTL_MIN * 60_000);
        await db
            .update(mfaChallenge)
            .set({ codeHash: await hashPassword(code), expiresAt })
            .where(eq(mfaChallenge.id, ch.id));
        await this.sendCode(users[0].email, code);
        return { expiresAt };
    }
}
