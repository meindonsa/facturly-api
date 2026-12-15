import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { AuthService } from './auth.service.js';
import {
    registerUserSchema,
    loginSchema,
    refreshTokenSchema,
    forgotPasswordSchema,
    resetPasswordSchema,
    verifyMfaSchema,
    resendMfaSchema,
} from './auth.schema.js';
import { MfaService } from './mfa.service.js';
import { getClientIp } from '../../shared/utils/client-ip.js';
import { sendSuccess, sendError, sendCaughtError } from '../../shared/utils/response.js';
import {authGuard, type AuthPayload} from "../../shared/middlewares/auth-guard.js";

const authRoutes = new Hono<{Variables: {auth: AuthPayload}}>();

// POST /auth/register - Créer un nouvel USER
authRoutes.post(
    '/register',
    zValidator('json', registerUserSchema),
    async (c) => {
        try {
            const payload = c.req.valid('json');
            const response = await AuthService.registerUser(payload);
            return sendSuccess(c, response, 201);
        } catch (error) {
            return sendCaughtError(c, error, 'REGISTER_USER_FAILED', 'Erreur lors de l\'inscription de l\'utilisateur', 406);
        }
    }
);

// POST /auth/login - Connexion (reste identique)
authRoutes.post(
    '/login',
    zValidator('json', loginSchema),
    async (c) => {
        try {
            const payload = c.req.valid('json');
            const response = await AuthService.login(payload, {
                userAgent: c.req.header('user-agent'),
                ipAddress: getClientIp(c),
            });
            return sendSuccess(c, response, 200);
        } catch (error) {
            return sendCaughtError(c, error, 'LOGIN_FAILED', 'Erreur lors de la connexion', 406);
        }
    }
);

// POST /auth/mfa/verify - Deuxième étape de la connexion (code à 6 chiffres)
authRoutes.post(
    '/mfa/verify',
    zValidator('json', verifyMfaSchema),
    async (c) => {
        try {
            const { challengeId, code } = c.req.valid('json');
            return sendSuccess(c, await AuthService.verifyMfa(challengeId, code), 200);
        } catch (error) {
            return sendCaughtError(c, error, 'MFA_VERIFY_FAILED', 'Erreur lors de la vérification', 406);
        }
    }
);

// POST /auth/mfa/resend - Renvoyer le code par email
authRoutes.post(
    '/mfa/resend',
    zValidator('json', resendMfaSchema),
    async (c) => {
        try {
            const { challengeId } = c.req.valid('json');
            return sendSuccess(c, await MfaService.resend(challengeId), 200);
        } catch (error) {
            return sendCaughtError(c, error, 'MFA_RESEND_FAILED', 'Erreur lors du renvoi du code', 406);
        }
    }
);

// POST /auth/refresh - Rafraîchir l'access token (reste identique)
authRoutes.post(
    '/refresh',
    zValidator('json', refreshTokenSchema),
    async (c) => {
        try {
            const payload = c.req.valid('json');
            const response = await AuthService.refreshAccessToken(payload.refreshToken);
            return sendSuccess(c, response, 200);
        } catch (error) {
            return sendCaughtError(c, error, 'REFRESH_FAILED', 'Erreur lors du rafraîchissement', 406);
        }
    }
);

authRoutes.post(
    '/logout',
    authGuard,
    async (c) => {
        try {
            const auth: any = c.get('auth') as any;
            await AuthService.logoutByRefreshTokenId(auth.refreshTokenId);
            return sendSuccess(c, { message: 'Vous avez été déconnecté avec succès' }, 200);
        } catch (error) {
            return sendCaughtError(c, error, 'LOGOUT_FAILED', 'Erreur lors de la déconnexion', 406);
        }
    }
);

// POST /auth/forgot-password — inspiré de techwatch (réponse 200 même si email inexistant)
authRoutes.post(
    '/forgot-password',
    zValidator('json', forgotPasswordSchema),
    async (c) => {
        try {
            const { email } = c.req.valid('json');
            await AuthService.forgotPassword(email);
            return sendSuccess(c, { message: 'Si un compte existe, un lien a été envoyé' }, 200);
        } catch (error) {
            return sendCaughtError(c, error, 'FORGOT_PASSWORD_FAILED', 'Erreur lors de la demande', 406);
        }
    }
);

// POST /auth/reset-password — vérifie JWT + hash, invalide les refresh tokens
authRoutes.post(
    '/reset-password',
    zValidator('json', resetPasswordSchema),
    async (c) => {
        try {
            const { token, password } = c.req.valid('json');
            await AuthService.resetPassword(token, password);
            return sendSuccess(c, { message: 'Mot de passe mis à jour avec succès' }, 200);
        } catch (error) {
            return sendCaughtError(c, error, 'RESET_PASSWORD_FAILED', 'Erreur lors de la réinitialisation', 406);
        }
    }
);

export default authRoutes;