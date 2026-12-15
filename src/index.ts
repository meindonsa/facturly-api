import { serve } from '@hono/node-server'
import { Hono } from 'hono'
import {env} from "./config/env.js";
import {closeDb} from "./config/db.js";
import authRoutes from "./features/auth/auth.routes.js";
import meRoutes from './features/me/me.routes.js';
import organizationRoutes from "./features/organizations/organization.routes.js";
import invoiceRoutes from "./features/invoices/invoice.routes.js";
import subscriptionRoutes from "./features/subscriptions/subscription.routes.js";
import userRoutes from "./features/users/user.routes.js";
import logRoutes from "./features/logs/log.routes.js";
import settingsRoutes from "./features/settings/settings.routes.js";
import statsRoutes from "./features/stats/stats.routes.js";
import {maintenanceMiddleware} from "./shared/middlewares/maintenance-middleware.js";
import {loggingMiddleware} from "./shared/middlewares/logging-middleware.js";
import {errorHandler, handleUnexpectedError} from "./shared/middlewares/error-handler.js";
import {requestSizeLimit} from "./shared/middlewares/request-size-limit.js";
import {secureHeaders} from 'hono/secure-headers';
import {encryptLegacyTotpSecrets} from "./shared/services/encrypt-totp-secrets.service.js";
import {rateLimitMiddleware} from "./shared/middlewares/rate-limit-middleware.js";
import {cachingMiddleware} from "./shared/middlewares/caching-middleware.js";
import cacheRoutes from "./features/cache/cache.routes.js";
import {corsMiddleware} from "./shared/middlewares/cors-middleware.js";
import {ensureInitialAdmin} from "./shared/services/bootstrap-admin.service.js";
import {runMigrations} from "./db/migrate.js";
import {startCron, stopCron} from "./shared/services/cron.service.js";
const app = new Hono()

// Middlewares globaux
app.onError(handleUnexpectedError);
app.use('*', corsMiddleware);
app.use('*', errorHandler)
// En-têtes de sécurité (nosniff, HSTS, pas d'affichage dans une iframe…). Pas de politique d'origine
// des ressources : les logos sont servis par R2, pas par l'API.
app.use('*', secureHeaders({ crossOriginResourcePolicy: false, crossOriginOpenerPolicy: false }));
app.use('*', rateLimitMiddleware);
app.use('*', requestSizeLimit);
app.use('*', maintenanceMiddleware);
app.use('*', cachingMiddleware);
app.use('*', loggingMiddleware);

app.get('/health', (c) => {
    return c.json({ status: 'ok', timestamp: new Date().toISOString() });
});

app.get('/', (c) => {
    return c.text('Facturly Backend API');
});

app.route('/logs', logRoutes);
app.route('/auth', authRoutes);
app.route('/me', meRoutes);
app.route('/users', userRoutes);
app.route('/cache', cacheRoutes);
app.route('/invoices', invoiceRoutes);
app.route('/subscriptions', subscriptionRoutes);
app.route('/organizations', organizationRoutes);
app.route('/settings', settingsRoutes);
app.route('/stats', statsRoutes);

await runMigrations();
await ensureInitialAdmin();
await encryptLegacyTotpSecrets();
startCron();

serve({
  fetch: app.fetch,
  port: env.PORT
}, (info) => {
  console.log(`✅ Serveur démarré sur http://localhost:${info.port}`);
  console.log(`📊 Environnement : ${env.NODE_ENV}`);
  console.log(`🗄️ Base de données connectée`);
})

process.on('SIGTERM', async () => {
  console.log('⏹️ SIGTERM reçu, fermeture propre...');
  stopCron();
  await closeDb();
  process.exit(0);
});