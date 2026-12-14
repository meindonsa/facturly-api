import { z } from 'zod';
import { emailField, searchField } from '../../shared/utils/validation.js';

// Créer une organisation (ADMIN) : toujours avec son OWNER, une organisation n'existe pas sans OWNER
export const createOrganizationSchema = z.object({
    name: z.string().trim().min(1, 'Le nom de l\'organisation est requis').max(255),
    email: emailField().optional(),
    phone: z.string().trim().max(50).optional(),
    address: z.string().trim().max(500).optional(),
    owner: z.object({
        email: emailField('Email du propriétaire invalide'),
        firstName: z.string().trim().min(1, 'Le prénom du propriétaire est requis').max(100),
        lastName: z.string().trim().min(1, 'Le nom du propriétaire est requis').max(100),
    }),
});

export type CreateOrganizationRequest = z.infer<typeof createOrganizationSchema>;

// Mettre à jour les infos de l'organisation
export const updateOrganizationInfoSchema = z.object({
    name: z.string().trim().min(1, 'Le nom de l\'organisation est requis').max(255).optional(),
    email: emailField().optional(),
    phone: z.string().trim().max(50).optional(),
    address: z.string().trim().max(500).optional(),
});

export type UpdateOrganizationInfoRequest = z.infer<typeof updateOrganizationInfoSchema>;

// Changer le statut (admin only)
export const updateOrganizationStatusSchema = z.object({
    status: z.enum(['PENDING', 'ACTIVE', 'SUSPENDED', 'INACTIVE'] , {
        message: 'Statut invalide'
    }),
});

export type UpdateOrganizationStatusRequest = z.infer<typeof updateOrganizationStatusSchema>;

// Réponse organisation
export const organizationResponseSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    status: z.enum(['PENDING', 'ACTIVE', 'SUSPENDED', 'INACTIVE', 'DELETED']),
    email: z.email().nullable(),
    phone: z.string().nullable(),
    address: z.string().nullable(),
    logoUrl: z.string().nullable(),
    createdAt: z.date(),
    updatedAt: z.date(),
});

export type OrganizationResponse = z.infer<typeof organizationResponseSchema>;

// Query parameters pour la liste
export const listOrganizationsQuerySchema = z.object({
    page: z.coerce.number().default(1).pipe(z.number().int().positive()),
    limit: z.coerce.number().default(10).pipe(z.number().int().positive().max(100)),
    search: searchField(),
    status: z.enum(['PENDING', 'ACTIVE', 'SUSPENDED', 'INACTIVE', 'DELETED']).optional(), // DELETED pour les statistiques
});

export type ListOrganizationsQuery = z.infer<typeof listOrganizationsQuerySchema>;

// Réponse paginée
export const paginatedOrganizationsSchema = z.object({
    data: z.array(organizationResponseSchema),
    pagination: z.object({
        page: z.number(),
        limit: z.number(),
        total: z.number(),
        totalPages: z.number(),
    }),
});

export type PaginatedOrganizationsResponse = z.infer<typeof paginatedOrganizationsSchema>;