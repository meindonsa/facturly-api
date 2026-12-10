import { Context, type Next } from 'hono';
import { SettingsService } from '../../features/settings/settings.service.js';
import { sendError } from '../utils/response.js';

// La webapp et l'application mobile s'identifient avec l'en-tête X-Client-App.
// Le backoffice ne l'envoie pas : il n'est jamais bloqué par la maintenance.
const ALWAYS_OPEN = ['/health', '/settings/public'];

export const maintenanceMiddleware = async (c: Context, next: Next) => {
    const client = c.req.header('x-client-app')?.toLowerCase();
    if ((client !== 'webapp' && client !== 'mobile') || ALWAYS_OPEN.includes(c.req.path)) {
        await next();
        return;
    }

    const settings = await SettingsService.get();
    if (settings.maintenance[client].enabled) {
        return sendError(c, 'MAINTENANCE', 'Le service est en maintenance. Réessayez plus tard.', 503);
    }
    await next();
};
