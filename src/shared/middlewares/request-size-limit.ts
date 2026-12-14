import type { Context, Next } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { sendError } from '../utils/response.js';

// Taille maximale d'une requête : 100 Ko suffisent largement pour une facture de 200 articles.
// L'envoi de logo (POST /organizations/:id/logo) a sa propre limite de 1 Mo sur sa route.
const MAX_BYTES = 100 * 1024;
const LOGO_UPLOAD = /^\/organizations\/[^/]+\/logo$/;

const limit = bodyLimit({
    maxSize: MAX_BYTES,
    onError: (c) => sendError(c, 'PAYLOAD_TOO_LARGE', 'La requête est trop volumineuse', 413),
});

export const requestSizeLimit = async (c: Context, next: Next) => {
    if (c.req.method === 'POST' && LOGO_UPLOAD.test(c.req.path)) {
        await next();
        return;
    }
    return limit(c, next);
};
