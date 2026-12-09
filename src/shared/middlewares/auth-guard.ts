import { Context, type Next } from 'hono';
import { authenticate } from '../utils/authenticate.js';

export type UserRole = 'ADMIN' | 'USER';

// Type du payload injecté dans le contexte (rôle et organisation relus en base à chaque requête)
export type AuthPayload = {
    userId: string;
    email: string;
    role: UserRole;
    refreshTokenId: string;
    organizationId?: string;
};

export const authGuard = async (c: Context, next: Next) => {
    // Déjà authentifié plus tôt dans la chaîne (ex. par le middleware de cache)
    if (c.get('auth')) {
        await next();
        return;
    }

    const result = await authenticate(c.req.header('Authorization'));

    if (!result.ok) {
        return c.json({ success: false, error: { code: result.code, message: result.message } }, result.status);
    }

    c.set('auth', result.payload);
    await next();
};
