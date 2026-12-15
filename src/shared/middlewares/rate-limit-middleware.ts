import { Context, type Next } from 'hono';
import { rateLimiters } from '../utils/rate-limiter.js';
import { sendError } from '../utils/response.js';
import { getClientIp } from '../utils/client-ip.js';

// Routes qui vérifient un mot de passe ou un code : limite stricte.
// /auth/refresh et /auth/logout restent sur la limite générale (appelés souvent, sans secret à deviner).
const STRICT_PATHS = ['/me/password', '/me/mfa/totp/remove'];

function getLimiterForRoute(path: string) {
    if (path === '/auth/refresh' || path === '/auth/logout') return rateLimiters.api;
    if (path === '/auth' || path.startsWith('/auth/') || STRICT_PATHS.includes(path)) return rateLimiters.auth;
    return rateLimiters.api;
}

export const rateLimitMiddleware = async (c: Context, next: Next) => {
    const limiter = getLimiterForRoute(c.req.path);
    // Ce middleware passe avant l'authentification : on limite par adresse IP (voir client-ip.ts)
    const result = limiter.isLimited(`ip:${getClientIp(c)}`);

    c.header('X-RateLimit-Limit', limiter.maxRequests.toString());
    c.header('X-RateLimit-Remaining', result.remaining.toString());
    c.header('X-RateLimit-Reset', Math.ceil(result.resetTime / 1000).toString());

    if (result.isLimited) {
        const retryAfter = Math.ceil((result.resetTime - Date.now()) / 1000);
        c.header('Retry-After', retryAfter.toString());

        return sendError(
            c,
            'RATE_LIMIT_EXCEEDED',
            `Trop de requêtes. Réessayez dans ${retryAfter}s`,
            429
        );
    }

    await next();
};
