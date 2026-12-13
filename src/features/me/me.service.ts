import { and, desc, eq, gt, isNull, ne } from 'drizzle-orm';
import { db } from '../../config/db.js';
import { authCache } from '../../shared/utils/auth-cache.js';
import { organization, refreshToken, user } from '../../db/schema/index.js';
import { hashPassword, verifyPassword } from '../../shared/utils/password.js';
import type { ChangePasswordRequest, MeResponse, SessionResponse, UpdateMeRequest } from './me.schema.js';

export class MeService {
    static async getMe(userId: string): Promise<MeResponse | null> {
        const rows = await db
            .select({
                id: user.id,
                email: user.email,
                firstName: user.firstName,
                lastName: user.lastName,
                role: user.role,
                createdAt: user.createdAt,
                organizationId: organization.id,
                organizationName: organization.name,
            })
            .from(user)
            .leftJoin(organization, eq(user.organizationId, organization.id))
            .where(eq(user.id, userId))
            .limit(1);

        const u = rows[0];
        if (!u) return null;
        return {
            id: u.id,
            email: u.email,
            firstName: u.firstName,
            lastName: u.lastName,
            fullName: `${u.firstName} ${u.lastName}`,
            role: u.role,
            organization: u.organizationId ? { id: u.organizationId, name: u.organizationName as string } : null,
            createdAt: u.createdAt,
        };
    }

    static async updateMe(userId: string, req: UpdateMeRequest): Promise<MeResponse> {
        await db
            .update(user)
            .set({
                ...(req.firstName !== undefined && { firstName: req.firstName }),
                ...(req.lastName !== undefined && { lastName: req.lastName }),
                updatedAt: new Date(),
            })
            .where(eq(user.id, userId));
        return (await this.getMe(userId)) as MeResponse;
    }

    /**
     * Change le mot de passe après vérification de l'actuel.
     * Les autres sessions sont fermées ; celle qui fait la demande reste ouverte.
     */
    static async changePassword(userId: string, currentSessionId: string, req: ChangePasswordRequest): Promise<void> {
        const rows = await db.select({ passwordHash: user.passwordHash }).from(user).where(eq(user.id, userId)).limit(1);
        if (!rows[0] || !(await verifyPassword(req.currentPassword, rows[0].passwordHash))) {
            throw new Error('Mot de passe actuel incorrect');
        }
        if (req.currentPassword === req.newPassword) {
            throw new Error('Le nouveau mot de passe doit être différent de l\'actuel');
        }

        await db
            .update(user)
            .set({ passwordHash: await hashPassword(req.newPassword), updatedAt: new Date() })
            .where(eq(user.id, userId));

        await this.revokeOtherSessions(userId, currentSessionId);
    }

    // Sessions ouvertes : ni révoquées ni expirées, la plus récente d'abord
    static async listSessions(userId: string, currentSessionId: string): Promise<SessionResponse[]> {
        const rows = await db
            .select({
                id: refreshToken.id,
                userAgent: refreshToken.userAgent,
                ipAddress: refreshToken.ipAddress,
                createdAt: refreshToken.createdAt,
                expiresAt: refreshToken.expiresAt,
            })
            .from(refreshToken)
            .where(
                and(
                    eq(refreshToken.userId, userId),
                    isNull(refreshToken.revokedAt),
                    gt(refreshToken.expiresAt, new Date()),
                ),
            )
            .orderBy(desc(refreshToken.createdAt));

        return rows.map((r) => ({ ...r, current: r.id === currentSessionId }));
    }

    // Ferme une session de l'utilisateur (renvoie false si elle n'est pas à lui ou déjà fermée)
    static async revokeSession(userId: string, sessionId: string): Promise<boolean> {
        const updated = await db
            .update(refreshToken)
            .set({ revokedAt: new Date() })
            .where(and(eq(refreshToken.id, sessionId), eq(refreshToken.userId, userId), isNull(refreshToken.revokedAt)))
            .returning({ id: refreshToken.id });
        authCache.invalidateSession(sessionId);
        return updated.length > 0;
    }

    // Ferme toutes les sessions sauf celle de la requête en cours ; renvoie le nombre fermé
    static async revokeOtherSessions(userId: string, currentSessionId: string): Promise<number> {
        const updated = await db
            .update(refreshToken)
            .set({ revokedAt: new Date() })
            .where(
                and(
                    eq(refreshToken.userId, userId),
                    ne(refreshToken.id, currentSessionId),
                    isNull(refreshToken.revokedAt),
                ),
            )
            .returning({ id: refreshToken.id });
        for (const { id } of updated) authCache.invalidateSession(id);
        return updated.length;
    }
}
