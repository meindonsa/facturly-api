import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { authGuard, type AuthPayload } from '../../shared/middlewares/auth-guard.js';
import { sendError, sendSuccess } from '../../shared/utils/response.js';
import { StatsService } from './stats.service.js';
import { revenueQuerySchema, statsQuerySchema } from './stats.schema.js';

const statsRoutes = new Hono<{ Variables: { auth: AuthPayload } }>();

// GET /stats - Indicateurs du tableau de bord du backoffice (ADMIN)
statsRoutes.get('/', authGuard, zValidator('query', statsQuerySchema), async (c) => {
    if (c.get('auth').role !== 'ADMIN') {
        return sendError(c, 'FORBIDDEN', 'Seuls les administrateurs peuvent consulter les statistiques', 403);
    }
    try {
        return sendSuccess(c, await StatsService.overview(c.req.valid('query').tz), 200);
    } catch (error) {
        const message = error instanceof Error ? error.message : 'Erreur lors du calcul des statistiques';
        return sendError(c, 'STATS_FAILED', message, 400);
    }
});

// GET /stats/revenue - Chiffre d'affaires mensuel (factures payées), filtrable par année et organisation (ADMIN)
statsRoutes.get('/revenue', authGuard, zValidator('query', revenueQuerySchema), async (c) => {
    if (c.get('auth').role !== 'ADMIN') {
        return sendError(c, 'FORBIDDEN', 'Seuls les administrateurs peuvent consulter les statistiques', 403);
    }
    try {
        return sendSuccess(c, await StatsService.revenue(c.req.valid('query')), 200);
    } catch (error) {
        const message = error instanceof Error ? error.message : 'Erreur lors du calcul du chiffre d\'affaires';
        return sendError(c, 'STATS_REVENUE_FAILED', message, 400);
    }
});

export default statsRoutes;
