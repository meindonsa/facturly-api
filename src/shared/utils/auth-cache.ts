import { CacheManager } from './cache.js';
import type { AuthPayload } from '../middlewares/auth-guard.js';

/**
 * Cache de l'authentification, par session (id du refresh token lié à l'access token).
 * Évite de relire en base l'utilisateur, son organisation et la session à chaque requête.
 *
 * Seules les authentifications réussies sont gardées. Toute écriture qui change l'accès
 * d'un utilisateur vide ses entrées tout de suite (voir les appels à authCache.invalidate*) ;
 * la durée de vie de 5 min n'est qu'un filet de sécurité (ex. modification manuelle de la base).
 *
 * En mémoire : valable tant que l'API tourne sur une seule instance.
 */
const TTL_MS = 5 * 60_000;
const store = new CacheManager({ ttl: TTL_MS, maxSize: 5000 });

// Incrémenté à chaque invalidation. Une lecture en base commencée avant une invalidation
// n'est pas mise en cache : sinon un utilisateur bloqué pendant la lecture resterait accepté.
let generation = 0;

export const authCache = {
    get(sessionId: string): AuthPayload | null {
        return store.get<AuthPayload>(sessionId);
    },

    /** À appeler avant de lire en base, puis passer la valeur à set(). */
    generation(): number {
        return generation;
    },

    set(payload: AuthPayload, readStartedAt: number): void {
        if (readStartedAt === generation) store.set(payload.refreshTokenId, payload);
    },

    invalidateSession(sessionId: string): void {
        generation++;
        store.delete(sessionId);
    },

    invalidateUser(userId: string): void {
        generation++;
        store.deleteWhere<AuthPayload>((p) => p.userId === userId);
    },

    invalidateOrganization(organizationId: string): void {
        generation++;
        store.deleteWhere<AuthPayload>((p) => p.organizationId === organizationId);
    },

    clear(): void {
        generation++;
        store.invalidate();
    },

    stats() {
        return store.getStats();
    },
};
