import { userEmailIs } from '../../shared/utils/email-match.js';
import { and, eq, isNull } from 'drizzle-orm';
import { db } from '../../config/db.js';
import { authCache } from '../../shared/utils/auth-cache.js';
import { user, refreshToken, passwordResetToken, organization } from '../../db/schema/index.js';
import { cache } from '../../shared/utils/cache.js';
import { hashPassword, verifyAgainstDummy, verifyPassword } from '../../shared/utils/password.js';
import { hashToken, tokenMatches } from '../../shared/utils/token-hash.js';
import { consume, rateLimiters } from '../../shared/utils/rate-limiter.js';
import {
    generateAccessToken,
    generateRefreshToken,
    verifyRefreshToken,
    generateResetToken,
    verifyResetToken,
} from '../../shared/utils/jwt.js';
import { env } from '../../config/env.js';
import { getEmailService } from '../../shared/services/email.service.js';
import { MfaService } from './mfa.service.js';
import type {
    AuthResponse,
    MfaRequiredResponse,
    LoginRequest,
    RegisterResponse, RegisterUserRequest
} from "./auth.schema.js";

// Appareil à l'origine d'une connexion
export type SessionClient = { userAgent?: string; ipAddress?: string };

const REFRESH_GRACE_MS = 2 * 60_000;

export class AuthService {
    // Refuse la connexion d'un compte non actif ou d'un membre d'une organisation supprimée
    private static async assertCanSignIn(found: { status: string; organizationId: string | null }): Promise<void> {
        if (found.status === 'BLOCKED') {
            throw new Error('Votre compte est désactivé');
        }
        if (found.status === 'DELETED') {
            throw new Error('Votre compte n\'existe plus');
        }
        if (found.organizationId) {
            const orgs = await db
                .select({ status: organization.status })
                .from(organization)
                .where(eq(organization.id, found.organizationId))
                .limit(1);
            if (orgs[0]?.status === 'DELETED') {
                throw new Error('Votre organisation a été supprimée');
            }
        }
    }

    // Inscription libre : crée l'organisation (PENDING) et son OWNER dans une même transaction
    static async registerUser(req: RegisterUserRequest): Promise<RegisterResponse> {
        const { email, password, firstName, lastName, organization: org } = req;

        const existing = await db
            .select({ id: user.id })
            .from(user)
            .where(userEmailIs(email))
            .limit(1);

        if (existing.length > 0) {
            throw new Error('Cet email est déjà utilisé');
        }

        const passwordHash = await hashPassword(password);

        const createdUser = await db.transaction(async (tx) => {
            const [newOrg] = await tx
                .insert(organization)
                .values({
                    name: org.name,
                    email: org.email,
                    phone: org.phone,
                    address: org.address,
                })
                .returning();

            const [newUser] = await tx
                .insert(user)
                .values({
                    email,
                    passwordHash,
                    firstName,
                    lastName,
                    role: 'OWNER',
                    organizationId: newOrg.id,
                })
                .returning();

            return newUser;
        });

        cache.invalidate('/organizations');

        return {
            id: createdUser.id,
            email: createdUser.email,
            firstName: createdUser.firstName,
            lastName: createdUser.lastName,
            role: createdUser.role,
            organizationId: createdUser.organizationId,
        };
    }

    // Connexion utilisateur (login). Si la MFA globale est active, renvoie d'abord une vérification à valider.
    static async login(req: LoginRequest, client: SessionClient = {}): Promise<AuthResponse | MfaRequiredResponse> {
        const { email, password } = req;

        // Limite par compte, en plus de la limite par IP : bloque un brute force réparti sur plusieurs IP
        consume(rateLimiters.loginPerEmail, email);

        const users = await db
            .select()
            .from(user)
            .where(userEmailIs(email))
            .limit(1);

        const foundUser = users[0];

        // Compte inconnu ou supprimé : même calcul qu'un vrai compte, pour ne pas le révéler au temps de réponse
        if (!foundUser || foundUser.status === 'DELETED') {
            await verifyAgainstDummy(password);
            throw new Error('Email ou mot de passe incorrect');
        }

        const passwordValid = await verifyPassword(password, foundUser.passwordHash);
        if (!passwordValid) {
            throw new Error('Email ou mot de passe incorrect');
        }

        await this.assertCanSignIn(foundUser);

        const challenge = await MfaService.startIfRequired(foundUser, client);
        if (challenge) return challenge;

        return this.openSession(foundUser, client);
    }

    // Deuxième étape de la connexion : code email ou App Authenticator
    static async verifyMfa(challengeId: string, code: string): Promise<AuthResponse> {
        const { user: foundUser, client } = await MfaService.verify(challengeId, code);
        await this.assertCanSignIn(foundUser);
        return this.openSession(foundUser, client);
    }

    private static async openSession(foundUser: typeof user.$inferSelect, client: SessionClient): Promise<AuthResponse> {
        const refreshTokenValue = await this.createRefreshToken(foundUser.id, client);
        const accessToken = await generateAccessToken({
            userId: foundUser.id,
            email: foundUser.email,
            role: foundUser.role,
            refreshTokenId: refreshTokenValue.id,
            organizationId: foundUser.organizationId || undefined,
        });

        return {
            accessToken,
            refreshToken: refreshTokenValue.jwt,
            user: {
                id: foundUser.id,
                email: foundUser.email,
                firstName: foundUser.firstName,
                lastName: foundUser.lastName,
                role: foundUser.role,
                organizationId: foundUser.organizationId,
            },
        };
    }

    /**
     * Rafraîchit la session : nouvel access token ET nouveau refresh token (rotation).
     * Le refresh token précédent reste accepté 2 minutes (deux onglets qui rafraîchissent en même temps).
     * Au-delà, sa réutilisation signifie qu'il a été copié : la session est fermée.
     */
    static async refreshAccessToken(refreshTokenValue: string): Promise<AuthResponse> {
        const payload = await verifyRefreshToken(refreshTokenValue);
        if (!payload) {
            throw new Error('Le refresh token est invalide ou expiré');
        }

        const tokens = await db
            .select()
            .from(refreshToken)
            .where(eq(refreshToken.id, payload.refreshTokenId))
            .limit(1);

        const token = tokens[0];
        if (!token || token.userId !== payload.userId) {
            throw new Error('Le refresh token n\'existe pas en base');
        }

        if (new Date() > token.expiresAt) {
            throw new Error('Le refresh token a expiré');
        }

        if (token.revokedAt) {
            throw new Error('Le refresh token a été révoqué');
        }

        const isCurrent = await tokenMatches(refreshTokenValue, token.tokenHash);
        if (!isCurrent) {
            const isPrevious = await tokenMatches(refreshTokenValue, token.previousTokenHash);
            const inGrace = !!token.rotatedAt && Date.now() - token.rotatedAt.getTime() < REFRESH_GRACE_MS;
            if (!isPrevious || !inGrace) {
                // Ancien token réutilisé : quelqu'un d'autre l'a peut-être. On ferme la session.
                await db.update(refreshToken).set({ revokedAt: new Date() }).where(eq(refreshToken.id, token.id));
                authCache.invalidateSession(token.id);
                throw new Error('Session expirée. Reconnectez-vous.');
            }
        }

        const users = await db
            .select()
            .from(user)
            .where(eq(user.id, payload.userId))
            .limit(1);

        if (users.length === 0) {
            throw new Error('L\'utilisateur n\'existe pas');
        }

        const foundUser = users[0];

        await this.assertCanSignIn(foundUser);

        // Nouveau refresh token pour la même session ; le token présenté devient « précédent »
        const newRefreshToken = await generateRefreshToken({ userId: foundUser.id, refreshTokenId: token.id });
        const rotated = await db
            .update(refreshToken)
            .set({
                tokenHash: hashToken(newRefreshToken),
                previousTokenHash: hashToken(refreshTokenValue),
                rotatedAt: new Date(),
            })
            .where(and(eq(refreshToken.id, token.id), isNull(refreshToken.revokedAt)))
            .returning({ id: refreshToken.id });
        if (rotated.length === 0) {
            throw new Error('Le refresh token a été révoqué');
        }

        const newAccessToken = await generateAccessToken({
            userId: foundUser.id,
            email: foundUser.email,
            role: foundUser.role,
            refreshTokenId: token.id,
            organizationId: foundUser.organizationId || undefined,
        });

        return {
            accessToken: newAccessToken,
            refreshToken: newRefreshToken,
            user: {
                id: foundUser.id,
                email: foundUser.email,
                firstName: foundUser.firstName,
                lastName: foundUser.lastName,
                role: foundUser.role,
                organizationId: foundUser.organizationId,
            },
        };
    }

    // Une session par connexion : l'appareil (user-agent) et l'IP servent à la lister dans le profil
    private static async createRefreshToken(userId: string, client: SessionClient = {}): Promise<{ id: string; jwt: string }> {
        const tokenId = crypto.randomUUID();
        const expiresAt = new Date();
        expiresAt.setDate(expiresAt.getDate() + 30);

        const refreshTokenValue = await generateRefreshToken({
            userId,
            refreshTokenId: tokenId,
        });

        await db.insert(refreshToken).values({
            id: tokenId,
            userId,
            tokenHash: hashToken(refreshTokenValue),
            expiresAt,
            userAgent: client.userAgent?.slice(0, 500) ?? null,
            ipAddress: client.ipAddress?.slice(0, 45) ?? null,
        });

        return { id: tokenId, jwt: refreshTokenValue };
    }

    // Révoquer un refresh token (logout)
    static async logout(refreshTokenValue: string): Promise<void> {
        const payload = await verifyRefreshToken(refreshTokenValue);
        if (!payload) {
            throw new Error('Le refresh token est invalide ou expiré');
        }

        // Chercher le refresh token en DB
        const tokens = await db
            .select()
            .from(refreshToken)
            .where(eq(refreshToken.id, payload.refreshTokenId))
            .limit(1);

        if (tokens.length === 0) {
            throw new Error('Le refresh token n\'existe pas');
        }
        await db
            .update(refreshToken)
            .set({ revokedAt: new Date() })
            .where(eq(refreshToken.id, payload.refreshTokenId));
        authCache.invalidateSession(payload.refreshTokenId);
    }

    static async logoutByRefreshTokenId(refreshTokenId: string): Promise<void> {
        const tokens = await db
            .select()
            .from(refreshToken)
            .where(eq(refreshToken.id, refreshTokenId))
            .limit(1);

        if (tokens.length === 0) {
            throw new Error('Le refresh token n\'existe pas en base');
        }

        await db
            .update(refreshToken)
            .set({ revokedAt: new Date() })
            .where(eq(refreshToken.id, refreshTokenId));
        authCache.invalidateSession(refreshTokenId);
    }

    // Demande de réinitialisation — toujours 200 pour ne pas révéler l'existence de l'email (techwatch)
    static async forgotPassword(email: string): Promise<void> {
        // 3 emails par heure au plus vers une même adresse. Au-delà, on ne dit rien (même réponse) :
        // la route ne doit révéler ni l'existence du compte ni la limite
        if (rateLimiters.forgotPerEmail.isLimited(email).isLimited) {
            return;
        }

        const users = await db.select().from(user).where(userEmailIs(email)).limit(1);

        if (users.length === 0) {
            return;
        }

        const foundUser = users[0];

        // Un compte bloqué ou supprimé ne peut pas récupérer d'accès
        if (foundUser.status !== 'ACTIVE') {
            return;
        }

        // Invalider les anciens tokens de reset
        await db.delete(passwordResetToken).where(eq(passwordResetToken.userId, foundUser.id));

        const resetTokenId = crypto.randomUUID();
        const expiresAt = new Date();
        expiresAt.setHours(expiresAt.getHours() + 1); // 1h comme JWT_RESET_EXPIRES_IN

        const resetToken = await generateResetToken({
            userId: foundUser.id,
            email: foundUser.email,
            resetTokenId,
            type: 'reset',
        });

        await db.insert(passwordResetToken).values({
            id: resetTokenId,
            userId: foundUser.id,
            tokenHash: hashToken(resetToken),
            expiresAt,
        });

        const baseUrl = foundUser.role === 'ADMIN' ? env.BACKOFFICE_URL : env.FRONTEND_URL;

        const resetLink = `${baseUrl}/reset-password?token=${resetToken}`;
        const emailService = getEmailService();
        if (!emailService) {
            console.warn('Mail service not configured, reset link generated but not sent:', resetLink);
            return;
        }

        try {
            await emailService.sendPasswordResetEmail(foundUser.email, resetLink);
        } catch (e) {
            console.error('Failed to send password reset email:', e);
        }
    }

    static async resetPassword(token: string, newPassword: string): Promise<void> {
        const payload = await verifyResetToken(token);
        if (!payload) {
            throw new Error('Lien invalide ou expiré');
        }

        const tokens = await db
            .select()
            .from(passwordResetToken)
            .where(eq(passwordResetToken.id, payload.resetTokenId))
            .limit(1);

        if (tokens.length === 0) {
            throw new Error('Lien invalide ou expiré');
        }

        const stored = tokens[0];

        if (new Date() > stored.expiresAt) {
            throw new Error('Lien invalide ou expiré');
        }

        // Vérifier que le hash correspond (argon2) — protection si DB leakée
        const hashValid = await tokenMatches(token, stored.tokenHash);
        if (!hashValid) {
            throw new Error('Lien invalide ou expiré');
        }

        const users = await db.select().from(user).where(eq(user.id, payload.userId)).limit(1);

        if (users.length === 0 || users[0].email !== payload.email || users[0].status !== 'ACTIVE') {
            throw new Error('Lien invalide ou expiré');
        }

        const newHash = await hashPassword(newPassword);
        await db.update(user).set({ passwordHash: newHash, updatedAt: new Date() }).where(eq(user.id, payload.userId));

        // Invalider le token utilisé + tous les anciens
        await db.delete(passwordResetToken).where(eq(passwordResetToken.id, payload.resetTokenId));

        // Forcer reconnexion : révoquer tous les refresh tokens de l'utilisateur
        await db.update(refreshToken).set({ revokedAt: new Date() }).where(eq(refreshToken.userId, payload.userId));
        authCache.invalidateUser(payload.userId);
    }
}