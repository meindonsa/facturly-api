import { z } from 'zod';
import { emailField, searchField } from '../../shared/utils/validation.js';

// Créer un admin : il reçoit un e-mail avec un lien pour choisir son mot de passe
export const createAdminSchema = z.object({
    email: emailField(),
    firstName: z.string().trim().min(1, 'Le prénom est requis').max(100),
    lastName: z.string().trim().min(1, 'Le nom est requis').max(100),
});

export type CreateAdminRequest = z.infer<typeof createAdminSchema>;

// Inviter un collaborateur dans son organisation (OWNER uniquement)
export const inviteCollaboratorSchema = z.object({
    email: emailField(),
    firstName: z.string().trim().min(1, 'Le prénom est requis').max(100),
    lastName: z.string().trim().min(1, 'Le nom est requis').max(100),
});

export type InviteCollaboratorRequest = z.infer<typeof inviteCollaboratorSchema>;

// Query parameters pour la liste
export const listUsersQuerySchema = z.object({
    page: z.coerce.number().default(1).pipe(z.number().int().positive()),
    limit: z.coerce.number().default(10).pipe(z.number().int().positive().max(100)),
    search: searchField(), // Recherche par email, firstName ou lastName
    role: z.enum(['ADMIN', 'OWNER', 'COLLABORATOR']).optional(), // Filtrer par rôle
    organizationId: z.uuid().optional(), // Filtrer par organisation (admins only)
    isActive: z.enum(['true', 'false']).transform(v => v === 'true').optional(), // Filtrer actifs/bloqués
    status: z.enum(['ACTIVE', 'BLOCKED', 'DELETED']).optional(), // DELETED : ADMIN uniquement (statistiques)
});

export type ListUsersQuery = z.infer<typeof listUsersQuerySchema>;

// Réponse utilisateur (pour les USERs, inclure l'organisation)
export const userResponseSchema = z.object({
    id: z.uuid(),
    email: z.email(),
    firstName: z.string(),
    lastName: z.string(),
    fullName: z.string(),
    role: z.enum(['ADMIN', 'OWNER', 'COLLABORATOR']),
    organization: z.object({
        id: z.uuid(),
        name: z.string(),
    }).nullable(), // null pour les ADMINs
    isActive: z.boolean(), // status === 'ACTIVE'
    status: z.enum(['ACTIVE', 'BLOCKED', 'DELETED']),
    createdAt: z.date(),
    updatedAt: z.date(),
});

export type UserResponse = z.infer<typeof userResponseSchema>;

// Réponse paginée
export const paginatedUsersSchema = z.object({
    data: z.array(userResponseSchema),
    pagination: z.object({
        page: z.number(),
        limit: z.number(),
        total: z.number(),
        totalPages: z.number(),
    }),
});

export type PaginatedUsersResponse = z.infer<typeof paginatedUsersSchema>;