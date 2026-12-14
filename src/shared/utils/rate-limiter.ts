// Store en mémoire simple (pour un déploiement single-instance)
// Pour la production avec plusieurs instances, utiliser Redis
interface RateLimitEntry {
    count: number;
    resetTime: number;
}

const store = new Map<string, RateLimitEntry>();

// Au-delà, on purge les entrées expirées ; si ça ne suffit pas, on retire les plus anciennes.
// Empêche de faire grossir la mémoire en inventant des clés (IP, emails…) à l'infini.
const MAX_KEYS = 100_000;

const purgeExpired = () => {
    const now = Date.now();
    for (const [key, entry] of store) {
        if (entry.resetTime < now) store.delete(key);
    }
};

// Nettoyer les anciennes entrées toutes les minutes
setInterval(purgeExpired, 60000).unref();

export interface RateLimitConfig {
    windowMs: number; // Fenêtre de temps en ms
    maxRequests: number; // Nombre max de requêtes
    keyGenerator?: (identifier: string) => string; // Personnaliser la clé
}

export class RateLimiter {
    private config: RateLimitConfig;

    constructor(config: RateLimitConfig) {
        this.config = {
            keyGenerator: (identifier) => identifier,
            ...config,
        };
    }

    get maxRequests(): number {
        return this.config.maxRequests;
    }

    isLimited(identifier: string): { isLimited: boolean; remaining: number; resetTime: number } {
        const key = this.config.keyGenerator!(identifier);
        const now = Date.now();

        let entry = store.get(key);
        if (!entry || entry.resetTime < now) {
            if (!entry && store.size >= MAX_KEYS) {
                purgeExpired();
                // Toujours plein : retirer les plus anciennes (ordre d'insertion de la Map)
                for (const oldest of store.keys()) {
                    if (store.size < MAX_KEYS) break;
                    store.delete(oldest);
                }
            }
            entry = { count: 0, resetTime: now + this.config.windowMs };
            store.set(key, entry);
        }

        entry.count++;

        return {
            isLimited: entry.count > this.config.maxRequests,
            remaining: Math.max(0, this.config.maxRequests - entry.count),
            resetTime: entry.resetTime,
        };
    }
}

/** Erreur levée par un service quand une limite est atteinte (renvoyée en 429 par les routes) */
export class RateLimitError extends Error {
    readonly expose = true; // message destiné à l'utilisateur (voir publicErrorMessage)
    readonly status = 429;
    constructor(public retryAfterSeconds: number, message = `Trop de tentatives. Réessayez dans ${Math.ceil(retryAfterSeconds / 60)} min.`) {
        super(message);
        this.name = 'RateLimitError';
    }
}

/** Compte une tentative et lève RateLimitError si la limite est dépassée */
export const consume = (limiter: RateLimiter, identifier: string): void => {
    const result = limiter.isLimited(identifier);
    if (result.isLimited) {
        throw new RateLimitError(Math.max(1, Math.ceil((result.resetTime - Date.now()) / 1000)));
    }
};

// Instances prédéfinies avec différentes limites
// Chaque limite a son propre compteur (préfixe de clé) : les requêtes ordinaires ne consomment pas la limite des connexions
export const rateLimiters = {
    // Connexion, inscription, mot de passe oublié, MFA, changement de mot de passe : 10 par minute et par IP
    auth: new RateLimiter({
        windowMs: 60000,
        maxRequests: 10,
        keyGenerator: (id) => `auth:${id}`,
    }),

    // API générale : 60 par minute
    api: new RateLimiter({
        windowMs: 60000,
        maxRequests: 60,
        keyGenerator: (id) => `api:${id}`,
    }),

    // Connexions sur un même compte, quelle que soit l'IP : 10 par 15 minutes (brute force distribué)
    loginPerEmail: new RateLimiter({
        windowMs: 15 * 60000,
        maxRequests: 10,
        keyGenerator: (email) => `login-email:${email}`,
    }),

    // Emails « mot de passe oublié » vers une même adresse : 3 par heure
    forgotPerEmail: new RateLimiter({
        windowMs: 60 * 60000,
        maxRequests: 3,
        keyGenerator: (email) => `forgot-email:${email}`,
    }),

    // Renvois du code MFA par email pour une même vérification : 3 par 10 minutes (sa durée de vie)
    mfaResend: new RateLimiter({
        windowMs: 10 * 60000,
        maxRequests: 3,
        keyGenerator: (challengeId) => `mfa-resend:${challengeId}`,
    }),
};
