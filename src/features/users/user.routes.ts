import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { authGuard, type AuthPayload } from '../../shared/middlewares/auth-guard.js';
import { UserService, canManageUser } from './user.service.js';
import { createAdminSchema, inviteCollaboratorSchema, listUsersQuerySchema } from './user.schema.js';
import { sendSuccess, sendError, sendCaughtError } from '../../shared/utils/response.js';

const userRoutes = new Hono<{ Variables: { auth: any } }>();

// POST /users/admin - Créer un admin (admin only)
userRoutes.post(
    '/admin',
    authGuard,
    zValidator('json', createAdminSchema),
    async (c) => {
        try {
            const auth = c.get('auth');

            if (auth.role !== 'ADMIN') {
                return sendError(c, 'FORBIDDEN', 'Seuls les administrateurs peuvent créer un admin', 403);
            }

            const payload = c.req.valid('json');
            const newUser = await UserService.createAdmin(payload);
            return sendSuccess(c, newUser, 201);
        } catch (error) {
            return sendCaughtError(c, error, 'CREATE_ADMIN_FAILED', 'Erreur lors de la création', 400);
        }
    }
);

// GET /users - Récupérer les utilisateurs
userRoutes.get(
    '/',
    authGuard,
    zValidator('query', listUsersQuerySchema),
    async (c) => {
        try {
            const auth = c.get('auth');
            const { page, limit, search, role, organizationId, isActive, status } = c.req.valid('query');

            const { data, total } = await UserService.listUsers(
                page,
                limit,
                auth.role,
                auth.organizationId,
                search,
                role,
                organizationId,
                isActive,
                status
            );

            const totalPages = Math.ceil(total / limit);

            return sendSuccess(c, {
                data,
                pagination: {
                    page,
                    limit,
                    total,
                    totalPages,
                },
            }, 200);
        } catch (error) {
            return sendCaughtError(c, error, 'LIST_USERS_FAILED', 'Erreur lors de la récupération', 400);
        }
    }
);

// POST /users/invite - Inviter un collaborateur dans son organisation (OWNER uniquement)
userRoutes.post(
    '/invite',
    authGuard,
    zValidator('json', inviteCollaboratorSchema),
    async (c) => {
        try {
            const auth = c.get('auth') as AuthPayload;

            if (auth.role !== 'OWNER' || !auth.organizationId) {
                return sendError(c, 'FORBIDDEN', 'Seul le propriétaire de l\'organisation peut inviter un collaborateur', 403);
            }

            const payload = c.req.valid('json');
            const invited = await UserService.inviteCollaborator(auth.organizationId, payload);
            return sendSuccess(c, invited, 201);
        } catch (error) {
            return sendCaughtError(c, error, 'INVITE_USER_FAILED', 'Erreur lors de l\'invitation', 400);
        }
    }
);

// Bloquer / débloquer : ADMIN pour tous, OWNER pour les collaborateurs de son organisation
const setActiveHandler = (isActive: boolean, errorCode: string) => async (c: any) => {
    try {
        const auth = c.get('auth') as AuthPayload;
        const userId = c.req.param('id');

        if (!userId) {
            return sendError(c, 'INVALID_ID', 'ID utilisateur invalide', 400);
        }

        const target = await UserService.findManagedUser(userId);
        if (!target) {
            return sendError(c, 'NOT_FOUND', 'L\'utilisateur n\'existe pas', 404);
        }

        if (!canManageUser(auth, target)) {
            return sendError(c, 'FORBIDDEN', 'Vous ne pouvez pas modifier cet utilisateur', 403);
        }

        const updated = await UserService.setUserStatus(userId, isActive ? 'ACTIVE' : 'BLOCKED');
        return sendSuccess(c, updated, 200);
    } catch (error) {
        return sendCaughtError(c, error, errorCode, 'Erreur lors de la mise à jour', 400);
    }
};

// PATCH /users/deactivate/:id - Bloquer un utilisateur
userRoutes.patch('/deactivate/:id', authGuard, setActiveHandler(false, 'DEACTIVATE_USER_FAILED'));

// PATCH /users/activate/:id - Débloquer un utilisateur
userRoutes.patch('/activate/:id', authGuard, setActiveHandler(true, 'ACTIVATE_USER_FAILED'));

// DELETE /users/:id - Supprimer (logiquement) un utilisateur (ADMIN, ou OWNER pour ses collaborateurs)
userRoutes.delete(
    '/:id',
    authGuard,
    async (c) => {
        try {
            const auth = c.get('auth') as AuthPayload;
            const userId = c.req.param('id');

            if (!userId) {
                return sendError(c, 'INVALID_ID', 'ID utilisateur invalide', 400);
            }

            const target = await UserService.findManagedUser(userId);
            if (!target) {
                return sendError(c, 'NOT_FOUND', 'L\'utilisateur n\'existe pas', 404);
            }

            if (!canManageUser(auth, target)) {
                return sendError(c, 'FORBIDDEN', 'Vous ne pouvez pas supprimer cet utilisateur', 403);
            }

            // Une organisation ne peut pas exister sans OWNER : on supprime l'organisation, pas son OWNER
            if (target.role === 'OWNER') {
                return sendError(c, 'FORBIDDEN', 'Le propriétaire ne peut pas être supprimé seul : supprimez l\'organisation', 403);
            }

            // Suppression logique : le compte passe à DELETED, ses données restent pour les statistiques
            await UserService.setUserStatus(userId, 'DELETED');
            return sendSuccess(c, { message: 'L\'utilisateur a été supprimé avec succès' }, 200);
        } catch (error) {
            return sendCaughtError(c, error, 'DELETE_USER_FAILED', 'Erreur lors de la suppression', 400);
        }
    }
);

export default userRoutes;