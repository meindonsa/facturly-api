import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';
import { authGuard } from '../../shared/middlewares/auth-guard.js';
import { OrganizationService } from './organization.service.js';
import {
    createOrganizationSchema, listOrganizationsQuerySchema,
    updateOrganizationInfoSchema,
    updateOrganizationStatusSchema,
} from './organization.schema.js';
import { sendSuccess, sendError } from '../../shared/utils/response.js';
import { bodyLimit } from 'hono/body-limit';
import { randomUUID } from 'node:crypto';
import { detectImage, storage } from '../../shared/utils/storage.js';

const LOGO_MAX_BYTES = 1024 * 1024; // 1 Mo

const organizationRoutes = new Hono<{ Variables: { auth: any } }>();

// POST /organizations - Créer une nouvelle organisation (admin only)
organizationRoutes.post(
    '/',
    authGuard,
    zValidator('json', createOrganizationSchema),
    async (c) => {
        try {
            const auth = c.get('auth');

            // Vérifier que c'est un ADMIN
            if (auth.role !== 'ADMIN') {
                return sendError(c, 'FORBIDDEN', 'Seuls les administrateurs peuvent créer une organisation', 403);
            }

            const payload = c.req.valid('json');
            const org = await OrganizationService.createOrganization(payload);
            return sendSuccess(c, org, 201);
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Erreur lors de la création';
            return sendError(c, 'CREATE_ORGANIZATION_FAILED', message, 400);
        }
    }
);

// GET /organizations/:id - Récupérer une organisation
organizationRoutes.get(
    '/:id',
    authGuard,
    async (c) => {
        try {
            const orgId: string | undefined = c.req.param('id');
            if(!orgId || orgId.trim().length ==0) {
                return sendError(c, 'NOT_FOUND', 'Organisation introuvable', 404);
            }

            // Un membre ne voit que sa propre organisation
            const auth = c.get('auth');
            if (auth.role !== 'ADMIN' && auth.organizationId !== orgId) {
                return sendError(c, 'FORBIDDEN', 'Vous n\'avez pas accès à cette organisation', 403);
            }
            const org = await OrganizationService.getOrganization(orgId);

            if (!org) {
                return sendError(c, 'NOT_FOUND', 'Organisation introuvable', 404);
            }

            return sendSuccess(c, org, 200);
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Erreur lors de la récupération';
            return sendError(c, 'GET_ORGANIZATION_FAILED', message, 400);
        }
    }
);

// PATCH /organizations/:id/info - Mettre à jour les infos
organizationRoutes.patch(
    '/:id/info',
    authGuard,
    zValidator('json', updateOrganizationInfoSchema),
    async (c) => {
        try {
            const auth = c.get('auth');
            const orgId = c.req.param('id');
            const payload = c.req.valid('json');

            // Seul l'OWNER de cette organisation peut modifier ses infos et son logo
            if (auth.role !== 'OWNER' || auth.organizationId !== orgId) {
                return sendError(c, 'FORBIDDEN', 'Vous n\'avez pas accès à cette organisation', 403);
            }

            const org = await OrganizationService.updateOrganizationInfo(orgId, payload);
            return sendSuccess(c, org, 200);
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Erreur lors de la mise à jour';
            return sendError(c, 'UPDATE_ORGANIZATION_FAILED', message, 400);
        }
    }
);

// PATCH /organizations/:id/status - Changer le statut (admin only)
organizationRoutes.patch(
    '/:id/status',
    authGuard,
    zValidator('json', updateOrganizationStatusSchema),
    async (c) => {
        try {
            const auth = c.get('auth');

            // Seul un ADMIN peut changer le statut
            if (auth.role !== 'ADMIN') {
                return sendError(c, 'FORBIDDEN', 'Seuls les administrateurs peuvent changer le statut', 403);
            }

            const orgId = c.req.param('id');
            const payload = c.req.valid('json');
            const org = await OrganizationService.updateOrganizationStatus(orgId, payload);
            return sendSuccess(c, org, 200);
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Erreur lors de la mise à jour du statut';
            return sendError(c, 'UPDATE_STATUS_FAILED', message, 400);
        }
    }
);

// POST /organizations/:id/logo - Envoyer un logo (multipart, champ « file » : PNG, JPG ou WebP, 1 Mo max). OWNER uniquement
organizationRoutes.post(
    '/:id/logo',
    authGuard,
    bodyLimit({
        maxSize: LOGO_MAX_BYTES + 64 * 1024, // marge pour l'enveloppe multipart
        onError: (c) => sendError(c, 'FILE_TOO_LARGE', 'Le logo ne doit pas dépasser 1 Mo', 413),
    }),
    async (c) => {
        try {
            const auth = c.get('auth');
            const orgId = c.req.param('id');
            if (auth.role !== 'OWNER' || auth.organizationId !== orgId) {
                return sendError(c, 'FORBIDDEN', 'Vous n\'avez pas accès à cette organisation', 403);
            }
            if (!storage.isConfigured()) {
                return sendError(c, 'STORAGE_NOT_CONFIGURED', 'L\'envoi de logo n\'est pas encore disponible', 503);
            }

            const body = await c.req.parseBody();
            const file = body['file'];
            if (!(file instanceof File)) {
                return sendError(c, 'FILE_REQUIRED', 'Choisissez une image', 400);
            }
            if (file.size > LOGO_MAX_BYTES) {
                return sendError(c, 'FILE_TOO_LARGE', 'Le logo ne doit pas dépasser 1 Mo', 413);
            }
            const bytes = new Uint8Array(await file.arrayBuffer());
            const type = detectImage(bytes);
            if (!type) {
                return sendError(c, 'INVALID_IMAGE', 'Format non accepté : utilisez une image PNG, JPG ou WebP', 400);
            }

            const current = await OrganizationService.getOrganization(orgId);
            if (!current) return sendError(c, 'NOT_FOUND', 'L\'organisation n\'existe pas', 404);

            const url = await storage.put(`logos/${orgId}/${randomUUID()}.${type.ext}`, bytes, type.mime);
            const org = await OrganizationService.updateOrganizationLogo(orgId, url);
            // L'ancien fichier n'est plus référencé : on le supprime (sans bloquer en cas d'échec)
            await storage.removeByUrl(current.logoUrl).catch((e) => console.error('Suppression de l\'ancien logo :', e));
            return sendSuccess(c, org, 200);
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Erreur lors de l\'envoi du logo';
            return sendError(c, 'UPLOAD_LOGO_FAILED', message, 400);
        }
    }
);

// DELETE /organizations/:id/logo - Retirer le logo. OWNER uniquement
organizationRoutes.delete('/:id/logo', authGuard, async (c) => {
    try {
        const auth = c.get('auth');
        const orgId = c.req.param('id');
        if (!orgId || auth.role !== 'OWNER' || auth.organizationId !== orgId) {
            return sendError(c, 'FORBIDDEN', 'Vous n\'avez pas accès à cette organisation', 403);
        }
        const current = await OrganizationService.getOrganization(orgId);
        if (!current) return sendError(c, 'NOT_FOUND', 'L\'organisation n\'existe pas', 404);
        const org = await OrganizationService.updateOrganizationLogo(orgId, null);
        await storage.removeByUrl(current.logoUrl).catch((e) => console.error('Suppression du logo :', e));
        return sendSuccess(c, org, 200);
    } catch (error) {
        const message = error instanceof Error ? error.message : 'Erreur lors de la suppression du logo';
        return sendError(c, 'DELETE_LOGO_FAILED', message, 400);
    }
});

// PATCH /organizations/:id/logo - Mettre à jour le logo (URL)
organizationRoutes.patch(
    '/:id/logo',
    authGuard,
    zValidator('json', z.object({ logoUrl: z.url('L\'URL du logo est invalide') })),
    async (c) => {
        try {
            const auth = c.get('auth');
            const orgId = c.req.param('id');
            const { logoUrl } = c.req.valid('json');

            // Seul l'OWNER de cette organisation peut modifier ses infos et son logo
            if (auth.role !== 'OWNER' || auth.organizationId !== orgId) {
                return sendError(c, 'FORBIDDEN', 'Vous n\'avez pas accès à cette organisation', 403);
            }

            const org = await OrganizationService.updateOrganizationLogo(orgId, logoUrl);
            return sendSuccess(c, org, 200);
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Erreur lors de la mise à jour du logo';
            return sendError(c, 'UPDATE_LOGO_FAILED', message, 400);
        }
    }
);

organizationRoutes.get(
    '/',
    authGuard,
    zValidator('query', listOrganizationsQuerySchema),
    async (c) => {
        try {
            const auth = c.get('auth');
            if (auth.role !== "ADMIN") {
                return sendError(c, 'FORBIDDEN', "Seuls les administrateurs peuvent effectuer cette action", 403);
            }
            const { page, limit, search, status } = c.req.valid('query');
            const { data, total } = await OrganizationService.listOrganizations(page, limit, search, status);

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
            const message = error instanceof Error ? error.message : 'Erreur lors de la récupération';
            return sendError(c, 'LIST_ORGANIZATIONS_FAILED', message, 400);
        }
    }
);

// DELETE /organizations/:id - Supprimer (logiquement) une organisation : statut DELETED (ADMIN)
organizationRoutes.delete(
    '/:id',
    authGuard,
    async (c) => {
        try {
            const auth = c.get('auth');
            if (auth.role !== 'ADMIN') {
                return sendError(c, 'FORBIDDEN', 'Seuls les administrateurs peuvent supprimer une organisation', 403);
            }
            await OrganizationService.deleteOrganization(c.req.param('id') as string);
            return sendSuccess(c, { message: 'L\'organisation a été supprimée avec succès' }, 200);
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Erreur lors de la suppression';
            return sendError(c, 'DELETE_ORGANIZATION_FAILED', message, 400);
        }
    }
);

export default organizationRoutes;