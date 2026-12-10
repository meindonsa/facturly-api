import { z } from 'zod';

// Modifier son profil : prénom et nom uniquement, l'email ne change pas
export const updateMeSchema = z
    .object({
        firstName: z.string().trim().min(1, 'Le prénom est requis').max(100).optional(),
        lastName: z.string().trim().min(1, 'Le nom est requis').max(100).optional(),
    })
    .refine((v) => v.firstName !== undefined || v.lastName !== undefined, {
        message: 'Rien à modifier',
    });

export type UpdateMeRequest = z.infer<typeof updateMeSchema>;

// Changer son mot de passe en étant connecté
export const changePasswordSchema = z.object({
    currentPassword: z.string().min(1, 'Le mot de passe actuel est requis'),
    newPassword: z.string().min(8, 'Le nouveau mot de passe doit faire au moins 8 caractères'),
});

export type ChangePasswordRequest = z.infer<typeof changePasswordSchema>;

export type MeResponse = {
    id: string;
    email: string;
    firstName: string;
    lastName: string;
    fullName: string;
    role: 'ADMIN' | 'OWNER' | 'COLLABORATOR';
    organization: { id: string; name: string } | null;
    createdAt: Date;
};

export type SessionResponse = {
    id: string;
    userAgent: string | null;
    ipAddress: string | null;
    createdAt: Date;
    expiresAt: Date;
    current: boolean; // session de la requête en cours
};

// Choisir sa méthode MFA (null = méthode par défaut de la plateforme)
export const updateMyMfaSchema = z.object({
    method: z.enum(['EMAIL', 'AUTHENTICATOR'], { message: 'Méthode MFA invalide' }).nullable(),
});
export type UpdateMyMfaRequest = z.infer<typeof updateMyMfaSchema>;

export const confirmAuthenticatorSchema = z.object({
    code: z.string().regex(/^\d{6}$/, 'Le code doit contenir 6 chiffres'),
});
