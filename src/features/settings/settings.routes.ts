import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { authGuard, type AuthPayload } from '../../shared/middlewares/auth-guard.js';
import { sendError, sendSuccess } from '../../shared/utils/response.js';
import { updateSettingsSchema } from './settings.schema.js';
import { SettingsService } from './settings.service.js';

const settingsRoutes = new Hono<{ Variables: { auth: AuthPayload } }>();

// GET /settings/public - État de maintenance, sans authentification (webapp et mobile)
settingsRoutes.get('/public', async (c) => {
    try {
        return sendSuccess(c, await SettingsService.getPublic(), 200);
    } catch (error) {
        const message = error instanceof Error ? error.message : 'Erreur lors de la lecture des paramètres';
        return sendError(c, 'GET_PUBLIC_SETTINGS_FAILED', message, 400);
    }
});

// GET /settings - Paramètres de la plateforme (ADMIN)
settingsRoutes.get('/', authGuard, async (c) => {
    if (c.get('auth').role !== 'ADMIN') {
        return sendError(c, 'FORBIDDEN', 'Réservé aux administrateurs', 403);
    }
    try {
        return sendSuccess(c, await SettingsService.get(), 200);
    } catch (error) {
        const message = error instanceof Error ? error.message : 'Erreur lors de la lecture des paramètres';
        return sendError(c, 'GET_SETTINGS_FAILED', message, 400);
    }
});

// PATCH /settings - Modifier maintenance et MFA (ADMIN)
settingsRoutes.patch('/', authGuard, zValidator('json', updateSettingsSchema), async (c) => {
    const auth = c.get('auth');
    if (auth.role !== 'ADMIN') {
        return sendError(c, 'FORBIDDEN', 'Réservé aux administrateurs', 403);
    }
    try {
        return sendSuccess(c, await SettingsService.update(c.req.valid('json'), auth.userId), 200);
    } catch (error) {
        const message = error instanceof Error ? error.message : 'Erreur lors de la mise à jour des paramètres';
        return sendError(c, 'UPDATE_SETTINGS_FAILED', message, 400);
    }
});

export default settingsRoutes;
