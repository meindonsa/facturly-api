import type { Context } from 'hono';

/**
 * Adresse IP du client, pour la limite de requêtes, les sessions et le journal.
 *
 * Sur Render, les requêtes passent par Cloudflare, qui pose CF-Connecting-IP (et True-Client-IP)
 * avec l'adresse qu'il a vue : le client ne peut pas les falsifier. X-Forwarded-For, lui, garde
 * ce que le client a envoyé (Render ne fait qu'ajouter à la fin) : sa première valeur ne vaut rien.
 * En dernier recours on prend sa DERNIÈRE valeur, ajoutée par le proxy.
 */
export const getClientIp = (c: Context): string => {
    const trusted = c.req.header('cf-connecting-ip') || c.req.header('true-client-ip');
    if (trusted) return trusted.trim().slice(0, 45);

    const forwarded = c.req.header('x-forwarded-for');
    if (forwarded) {
        const last = forwarded.split(',').map((p) => p.trim()).filter(Boolean).pop();
        if (last) return last.slice(0, 45);
    }
    return 'unknown';
};
