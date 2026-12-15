import { z } from 'zod';
import { emailField, passwordField, currentPasswordField } from '../../shared/utils/validation.js';

// Inscription libre : crée l'organisation et son OWNER.
// Pour rejoindre une organisation existante, c'est l'OWNER qui invite (POST /users/invite).
export const registerUserSchema = z.object({
    email: emailField(),
    password: passwordField(),
    firstName: z.string().trim().min(1, 'Le prénom est requis').max(100),
    lastName: z.string().trim().min(1, 'Le nom est requis').max(100),
    organization: z.object({
        name: z.string().min(1, 'Le nom de l\'organisation est requis').max(255),
        email: emailField('Email d\'organisation invalide').optional(),
        phone: z.string().max(50).optional(),
        address: z.string().max(500).optional(),
    }),
});

export type RegisterUserRequest = z.infer<typeof registerUserSchema>;

export const registerResponseSchema = z.object({
    id: z.uuid(),
    email: z.email(),
    firstName: z.string(),
    lastName: z.string(),
    role: z.enum(['ADMIN', 'OWNER', 'COLLABORATOR']),
    organizationId: z.uuid().nullable(),
});

export type RegisterResponse = z.infer<typeof registerResponseSchema>;

export const loginSchema = z.object({
    email: emailField(),
    password: currentPasswordField(),
});

export type LoginRequest = z.infer<typeof loginSchema>;

export const refreshTokenSchema = z.object({
    refreshToken: z.string().min(1, 'Le refresh token est requis').max(2000),
});

export type RefreshTokenRequest = z.infer<typeof refreshTokenSchema>;

export const authResponseSchema = z.object({
    accessToken: z.string(),
    refreshToken: z.string(),
    user: z.object({
        id: z.uuid(),
        email: z.email(),
        firstName: z.string(),
        lastName: z.string(),
        role: z.enum(['ADMIN', 'OWNER', 'COLLABORATOR']),
        organizationId: z.uuid().nullable(),
    }),
});

export type AuthResponse = z.infer<typeof authResponseSchema>;

export const forgotPasswordSchema = z.object({
    email: emailField(),
});

export type ForgotPasswordRequest = z.infer<typeof forgotPasswordSchema>;

export const resetPasswordSchema = z.object({
    token: z.string().min(1, 'Token requis').max(2000),
    password: passwordField(),
});

export type ResetPasswordRequest = z.infer<typeof resetPasswordSchema>;
// Connexion en deux étapes : réponse quand la MFA est active
export type MfaRequiredResponse = {
    mfaRequired: true;
    challengeId: string;
    method: 'EMAIL' | 'AUTHENTICATOR';
    // Email partiellement masqué (méthode EMAIL)
    emailHint?: string;
    expiresAt: Date;
};

export const verifyMfaSchema = z.object({
    challengeId: z.uuid('Identifiant de vérification invalide'),
    code: z.string().regex(/^\d{6}$/, 'Le code doit contenir 6 chiffres'),
});
export type VerifyMfaRequest = z.infer<typeof verifyMfaSchema>;

export const resendMfaSchema = z.object({
    challengeId: z.uuid('Identifiant de vérification invalide'),
});
