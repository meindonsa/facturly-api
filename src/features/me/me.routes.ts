import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { authGuard, type AuthPayload } from '../../shared/middlewares/auth-guard.js';
import { sendError, sendSuccess } from '../../shared/utils/response.js';
import { changePasswordSchema, confirmAuthenticatorSchema, updateMeSchema, updateMyMfaSchema } from './me.schema.js';
import { MeMfaService } from './me-mfa.service.js';
import { MeService } from './me.service.js';

// Compte de l'utilisateur connecté, quel que soit son rôle.
// Hors de /auth pour ne pas consommer la limite stricte des routes de connexion.
const meRoutes = new Hono<{ Variables: { auth: AuthPayload } }>();

meRoutes.use('*', authGuard);

// GET /me - Mon profil
meRoutes.get('/', async (c) => {
    try {
        const me = await MeService.getMe(c.get('auth').userId);
        if (!me) return sendError(c, 'NOT_FOUND', 'Utilisateur introuvable', 404);
        return sendSuccess(c, me, 200);
    } catch (error) {
        const message = error instanceof Error ? error.message : 'Erreur lors de la récupération du profil';
        return sendError(c, 'GET_ME_FAILED', message, 400);
    }
});

// PATCH /me - Modifier prénom et nom (l'email ne se modifie pas)
meRoutes.patch('/', zValidator('json', updateMeSchema), async (c) => {
    try {
        const me = await MeService.updateMe(c.get('auth').userId, c.req.valid('json'));
        return sendSuccess(c, me, 200);
    } catch (error) {
        const message = error instanceof Error ? error.message : 'Erreur lors de la mise à jour du profil';
        return sendError(c, 'UPDATE_ME_FAILED', message, 400);
    }
});

// PATCH /me/password - Changer son mot de passe (ferme les autres sessions)
meRoutes.patch('/password', zValidator('json', changePasswordSchema), async (c) => {
    try {
        const auth = c.get('auth');
        await MeService.changePassword(auth.userId, auth.refreshTokenId, c.req.valid('json'));
        return sendSuccess(c, { message: 'Mot de passe modifié. Vos autres sessions ont été fermées.' }, 200);
    } catch (error) {
        const message = error instanceof Error ? error.message : 'Erreur lors du changement de mot de passe';
        return sendError(c, 'CHANGE_PASSWORD_FAILED', message, 400);
    }
});

// GET /me/sessions - Mes sessions ouvertes
meRoutes.get('/sessions', async (c) => {
    try {
        const auth = c.get('auth');
        return sendSuccess(c, await MeService.listSessions(auth.userId, auth.refreshTokenId), 200);
    } catch (error) {
        const message = error instanceof Error ? error.message : 'Erreur lors de la récupération des sessions';
        return sendError(c, 'LIST_SESSIONS_FAILED', message, 400);
    }
});

// DELETE /me/sessions - Déconnecter tous les autres appareils
meRoutes.delete('/sessions', async (c) => {
    try {
        const auth = c.get('auth');
        const count = await MeService.revokeOtherSessions(auth.userId, auth.refreshTokenId);
        return sendSuccess(c, { revoked: count }, 200);
    } catch (error) {
        const message = error instanceof Error ? error.message : 'Erreur lors de la déconnexion des appareils';
        return sendError(c, 'REVOKE_SESSIONS_FAILED', message, 400);
    }
});

// DELETE /me/sessions/:id - Déconnecter un appareil
meRoutes.delete('/sessions/:id', async (c) => {
    try {
        const auth = c.get('auth');
        const id = c.req.param('id');
        if (id === auth.refreshTokenId) {
            return sendError(c, 'CURRENT_SESSION', 'Utilisez la déconnexion pour fermer la session en cours', 400);
        }
        const revoked = await MeService.revokeSession(auth.userId, id);
        if (!revoked) return sendError(c, 'NOT_FOUND', 'Session introuvable', 404);
        return sendSuccess(c, { message: 'Appareil déconnecté' }, 200);
    } catch (error) {
        const message = error instanceof Error ? error.message : 'Erreur lors de la déconnexion de l\'appareil';
        return sendError(c, 'REVOKE_SESSION_FAILED', message, 400);
    }
});

// GET /me/mfa - Configuration MFA de la plateforme et mon choix
meRoutes.get('/mfa', async (c) => {
    try {
        return sendSuccess(c, await MeMfaService.get(c.get('auth').userId), 200);
    } catch (error) {
        const message = error instanceof Error ? error.message : 'Erreur lors de la lecture de la MFA';
        return sendError(c, 'GET_MFA_FAILED', message, 400);
    }
});

// PATCH /me/mfa - Choisir ma méthode (null = méthode par défaut)
meRoutes.patch('/mfa', zValidator('json', updateMyMfaSchema), async (c) => {
    try {
        const { method } = c.req.valid('json');
        return sendSuccess(c, await MeMfaService.setMethod(c.get('auth').userId, method), 200);
    } catch (error) {
        const message = error instanceof Error ? error.message : 'Erreur lors du choix de la méthode';
        return sendError(c, 'UPDATE_MFA_FAILED', message, 400);
    }
});

// Pas de « /auth » dans ces chemins : le rate limiter le compterait comme une connexion
// POST /me/mfa/totp/setup - Nouveau secret TOTP et QR code à scanner
meRoutes.post('/mfa/totp/setup', async (c) => {
    try {
        return sendSuccess(c, await MeMfaService.startAuthenticatorSetup(c.get('auth').userId), 200);
    } catch (error) {
        const message = error instanceof Error ? error.message : 'Erreur lors de la configuration';
        return sendError(c, 'AUTHENTICATOR_SETUP_FAILED', message, 400);
    }
});

// POST /me/mfa/totp/confirm - Valider un premier code : l'App Authenticator devient ma méthode
meRoutes.post('/mfa/totp/confirm', zValidator('json', confirmAuthenticatorSchema), async (c) => {
    try {
        const { code } = c.req.valid('json');
        return sendSuccess(c, await MeMfaService.confirmAuthenticator(c.get('auth').userId, code), 200);
    } catch (error) {
        const message = error instanceof Error ? error.message : 'Erreur lors de la confirmation';
        return sendError(c, 'AUTHENTICATOR_CONFIRM_FAILED', message, 400);
    }
});

// DELETE /me/mfa/totp - Retirer l'App Authenticator
meRoutes.delete('/mfa/totp', async (c) => {
    try {
        return sendSuccess(c, await MeMfaService.removeAuthenticator(c.get('auth').userId), 200);
    } catch (error) {
        const message = error instanceof Error ? error.message : 'Erreur lors de la suppression';
        return sendError(c, 'AUTHENTICATOR_REMOVE_FAILED', message, 400);
    }
});

export default meRoutes;
