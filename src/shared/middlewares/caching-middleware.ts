import { Context, type Next } from 'hono';
import { cache, generateCacheKey } from '../utils/cache.js';
import { authenticate } from '../utils/authenticate.js';

const STATS_TTL_MS = 5 * 60_000;

export const cachingMiddleware = async (c: Context, next: Next) => {
    // Seulement mettre en cache les GET. Une écriture réussie vide le cache de sa ressource
    // (ex. POST /invoices, PATCH /invoices/paid/:id → toutes les entrées GET:/invoices…),
    // pour tous les utilisateurs : un collaborateur doit voir tout de suite la facture créée par un autre.
    if (c.req.method !== 'GET') {
        await next();
        const resource = c.req.path.split('/')[1];
        if (resource && c.res.status < 400) {
            cache.invalidate(`GET:/${resource}`);
            // Les statistiques agrègent toutes les ressources (et les connexions) : toute écriture les vide
            cache.invalidate('GET:/stats');
        }
        return;
    }

    // Profil et sessions de l'utilisateur connecté : toujours lus en base (modifiables à tout moment)
    // Idem pour les paramètres de la plateforme (maintenance, MFA)
    if (c.req.path === '/me' || c.req.path.startsWith('/me/') || c.req.path.startsWith('/settings')) {
        await next();
        return;
    }

    // Permettre de bypass le cache avec un header ou query param
    const bypassCache =
        c.req.header('X-Bypass-Cache') === 'true' ||
        c.req.url.includes('?cache=false');

    if (bypassCache) {
        await next();
        return;
    }

    // Le cache ne sert que des requêtes authentifiées, et chaque utilisateur a ses propres entrées :
    // une réponse n'est jamais servie à un autre compte, ni sans token valide.
    if (!c.req.header('Authorization')) {
        await next();
        return;
    }

    const auth = await authenticate(c.req.header('Authorization'));
    if (!auth.ok) {
        // Laisser la route répondre (authGuard renverra l'erreur adaptée)
        await next();
        return;
    }
    c.set('auth', auth.payload);

    // Générer la clé de cache
    const queryParams = Object.fromEntries(new URL(c.req.url).searchParams);
    const cacheKey = `${generateCacheKey(c.req.path, queryParams)}#user:${auth.payload.userId}`;

    // Vérifier le cache
    const cachedData = cache.get(cacheKey);
    if (cachedData) {
        c.header('X-Cache', 'HIT');
        return c.json(cachedData, 200);
    }

    // ✅ Stocker la réponse avant de la renvoyer
    let responseData: any = null;

    // Intercepter c.json
    const originalJson = c.json.bind(c);
    c.json = function(data: any, init?: any) {
        // Extraire le status code
        const status = typeof init === 'number' ? init : init?.status || 200;

        // Mettre en cache seulement les réponses 200 avec succès
        if (status === 200 && data?.success === true) {
            // Statistiques : 5 min au plus (échéances calculées sur l'heure courante, journaux d'erreurs) ;
            // vidées à chaque écriture réussie, donc une activation ou un blocage s'y voit tout de suite
            cache.set(cacheKey, data, c.req.path.startsWith('/stats') ? STATS_TTL_MS : undefined);
            c.header('X-Cache', 'MISS');
        } else if (status !== 200) {
            c.header('X-Cache', 'BYPASS'); // Ne pas cacher les erreurs
        }

        return originalJson(data, init);
    };

    await next();
};