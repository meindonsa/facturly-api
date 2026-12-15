import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { authGuard, type AuthPayload } from '../../shared/middlewares/auth-guard.js';
import { sendError, sendSuccess, sendCaughtError } from '../../shared/utils/response.js';
import { changePasswordSchema, confirmAuthenticatorSchema, removeAuthenticatorSchema, setupAuthenticatorSchema, updateMeSchema, updateMyMfaSchema } from './me.schema.js';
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
        return sendCaughtError(c, error, 'GET_ME_FAILED', 'Erreur lors de la récupération du profil', 400);
    }
});

// PATCH /me - Modifier prénom et nom (l'email ne se modifie pas)
meRoutes.patch('/', zValidator('json', updateMeSchema), async (c) => {
    try {
        const me = await MeService.updateMe(c.get('auth').userId, c.req.valid('json'));
        return sendSuccess(c, me, 200);
    } catch (error) {
        return sendCaughtError(c, error, 'UPDATE_ME_FAILED', 'Erreur lors de la mise à jour du profil', 400);
    }
});

// PATCH /me/password - Changer son mot de passe (ferme les autres sessions)
meRoutes.patch('/password', zValidator('json', changePasswordSchema), async (c) => {
    try {
        const auth = c.get('auth');
        await MeService.changePassword(auth.userId, auth.refreshTokenId, c.req.valid('json'));
        return sendSuccess(c, { message: 'Mot de passe modifié. Vos autres sessions ont été fermées.' }, 200);
    } catch (error) {
        return sendCaughtError(c, error, 'CHANGE_PASSWORD_FAILED', 'Erreur lors du changement de mot de passe', 400);
    }
});

// GET /me/sessions - Mes sessions ouvertes
meRoutes.get('/sessions', async (c) => {
    try {
        const auth = c.get('auth');
        return sendSuccess(c, await MeService.listSessions(auth.userId, auth.refreshTokenId), 200);
    } catch (error) {
        return sendCaughtError(c, error, 'LIST_SESSIONS_FAILED', 'Erreur lors de la récupération des sessions', 400);
    }
});

// DELETE /me/sessions - Déconnecter tous les autres appareils
meRoutes.delete('/sessions', async (c) => {
    try {
        const auth = c.get('auth');
        const count = await MeService.revokeOtherSessions(auth.userId, auth.refreshTokenId);
        return sendSuccess(c, { revoked: count }, 200);
    } catch (error) {
        return sendCaughtError(c, error, 'REVOKE_SESSIONS_FAILED', 'Erreur lors de la déconnexion des appareils', 400);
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
        return sendCaughtError(c, error, 'REVOKE_SESSION_FAILED', 'Erreur lors de la déconnexion de l\'appareil', 400);
    }
});

// GET /me/mfa - Configuration MFA de la plateforme et mon choix
meRoutes.get('/mfa', async (c) => {
    try {
        return sendSuccess(c, await MeMfaService.get(c.get('auth').userId), 200);
    } catch (error) {
        return sendCaughtError(c, error, 'GET_MFA_FAILED', 'Erreur lors de la lecture de la MFA', 400);
    }
});

// PATCH /me/mfa - Choisir ma méthode (null = méthode par défaut)
meRoutes.patch('/mfa', zValidator('json', updateMyMfaSchema), async (c) => {
    try {
        const { method } = c.req.valid('json');
        return sendSuccess(c, await MeMfaService.setMethod(c.get('auth').userId, method), 200);
    } catch (error) {
        return sendCaughtError(c, error, 'UPDATE_MFA_FAILED', 'Erreur lors du choix de la méthode', 400);
    }
});

// Pas de « /auth » dans ces chemins : le rate limiter le compterait comme une connexion
// POST /me/mfa/totp/setup - Nouveau secret TOTP et QR code à scanner.
// Remplacer une App Authenticator déjà configurée (changer de téléphone) exige le mot de passe : { password }
meRoutes.post('/mfa/totp/setup', async (c) => {
    try {
        const body = setupAuthenticatorSchema.safeParse(await c.req.json().catch(() => ({})));
        const password = body.success ? body.data.password : undefined;
        return sendSuccess(c, await MeMfaService.startAuthenticatorSetup(c.get('auth').userId, password), 200);
    } catch (error) {
        return sendCaughtError(c, error, 'AUTHENTICATOR_SETUP_FAILED', 'Erreur lors de la configuration', 400);
    }
});

// POST /me/mfa/totp/confirm - Valider un premier code : l'App Authenticator devient ma méthode
meRoutes.post('/mfa/totp/confirm', zValidator('json', confirmAuthenticatorSchema), async (c) => {
    try {
        const { code } = c.req.valid('json');
        return sendSuccess(c, await MeMfaService.confirmAuthenticator(c.get('auth').userId, code), 200);
    } catch (error) {
        return sendCaughtError(c, error, 'AUTHENTICATOR_CONFIRM_FAILED', 'Erreur lors de la confirmation', 400);
    }
});

// POST /me/mfa/totp/remove - Retirer l'App Authenticator (mot de passe exigé : une session volée
// ne doit pas suffire à retirer la double authentification)
meRoutes.post('/mfa/totp/remove', zValidator('json', removeAuthenticatorSchema), async (c) => {
    try {
        const { password } = c.req.valid('json');
        return sendSuccess(c, await MeMfaService.removeAuthenticator(c.get('auth').userId, password), 200);
    } catch (error) {
        return sendCaughtError(c, error, 'AUTHENTICATOR_REMOVE_FAILED', 'Erreur lors de la suppression', 400);
    }
});

export default meRoutes;
