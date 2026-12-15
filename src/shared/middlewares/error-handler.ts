import { Context, type Next } from 'hono';
import { sendError } from '../utils/response.js';

// Erreur non prévue : le détail reste dans les logs du serveur, le client reçoit un message générique
export const handleUnexpectedError = (error: unknown, c: Context) => {
    console.error('🔴 Erreur non capturée :', error);
    return sendError(c, 'INTERNAL_ERROR', 'Erreur serveur interne', 500);
};

export const errorHandler = async (c: Context, next: Next) => {
    try {
        await next();
    } catch (error) {
        return handleUnexpectedError(error, c);
    }
};
