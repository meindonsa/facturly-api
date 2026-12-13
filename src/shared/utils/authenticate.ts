import { and, eq, isNull } from 'drizzle-orm';
import { db } from '../../config/db.js';
import { user, refreshToken, organization } from '../../db/schema/index.js';
import { verifyAccessToken } from './jwt.js';
import { authCache } from './auth-cache.js';
import type { AuthPayload } from '../middlewares/auth-guard.js';

export type AuthResult =
    | { ok: true; payload: AuthPayload }
    | { ok: false; status: 401 | 403; code: string; message: string };

/**
 * Authentifie une requête à partir du header Authorization.
 * Vérifie la signature du JWT, puis en base : l'utilisateur existe, il est actif,
 * et la session (refresh token) liée au token n'a pas été révoquée.
 * Le rôle et l'organisation renvoyés viennent de la base, pas du token.
 * Le résultat est gardé en mémoire (auth-cache.ts) : tant que rien ne change, une requête
 * authentifiée ne touche pas la base.
 */
export const authenticate = async (authHeader: string | undefined): Promise<AuthResult> => {
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return { ok: false, status: 401, code: 'MISSING_TOKEN', message: 'Token manquant' };
    }

    const payload = await verifyAccessToken(authHeader.slice(7));
    if (!payload) {
        return { ok: false, status: 401, code: 'INVALID_TOKEN', message: 'Token invalide ou expiré' };
    }

    const cached = authCache.get(payload.refreshTokenId);
    if (cached && cached.userId === payload.userId) {
        return { ok: true, payload: cached };
    }

    const readStartedAt = authCache.generation();
    const users = await db
        .select({
            id: user.id,
            email: user.email,
            role: user.role,
            organizationId: user.organizationId,
            status: user.status,
            organizationStatus: organization.status,
        })
        .from(user)
        .leftJoin(organization, eq(user.organizationId, organization.id))
        .where(eq(user.id, payload.userId))
        .limit(1);

    if (users.length === 0 || users[0].status === 'DELETED') {
        return { ok: false, status: 401, code: 'INVALID_TOKEN', message: 'Token invalide ou expiré' };
    }

    const found = users[0];
    if (found.status === 'BLOCKED') {
        return { ok: false, status: 403, code: 'USER_DISABLED', message: 'Votre compte est désactivé' };
    }
    if (found.organizationStatus === 'DELETED') {
        return { ok: false, status: 403, code: 'ORGANIZATION_DELETED', message: 'Votre organisation a été supprimée' };
    }

    const sessions = await db
        .select({ id: refreshToken.id })
        .from(refreshToken)
        .where(and(eq(refreshToken.id, payload.refreshTokenId), isNull(refreshToken.revokedAt)))
        .limit(1);

    if (sessions.length === 0) {
        return { ok: false, status: 401, code: 'INVALID_TOKEN', message: 'Session expirée ou révoquée' };
    }

    const authPayload: AuthPayload = {
        userId: found.id,
        email: found.email,
        role: found.role,
        refreshTokenId: payload.refreshTokenId,
        organizationId: found.organizationId ?? undefined,
    };
    authCache.set(authPayload, readStartedAt);
    return { ok: true, payload: authPayload };
};
