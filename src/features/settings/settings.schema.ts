import { z } from 'zod';

export const mfaMethodSchema = z.enum(['EMAIL', 'AUTHENTICATOR'], { message: 'Méthode MFA invalide' });
export type MfaMethod = z.infer<typeof mfaMethodSchema>;

// PATCH /settings : chaque champ est optionnel, seuls ceux envoyés changent
export const updateSettingsSchema = z
    .object({
        maintenance: z
            .object({
                webapp: z.boolean().optional(),
                mobile: z.boolean().optional(),
            })
            .optional(),
        mfa: z
            .object({
                enabled: z.boolean().optional(),
                methods: z
                    .object({
                        EMAIL: z.boolean().optional(),
                        AUTHENTICATOR: z.boolean().optional(),
                    })
                    .optional(),
                defaultMethod: mfaMethodSchema.optional(),
            })
            .optional(),
    })
    .strict();
export type UpdateSettingsRequest = z.infer<typeof updateSettingsSchema>;

export type PlatformSettings = {
    maintenance: {
        webapp: { enabled: boolean; since: Date | null };
        mobile: { enabled: boolean; since: Date | null };
    };
    mfa: {
        enabled: boolean;
        methods: Record<MfaMethod, boolean>;
        defaultMethod: MfaMethod;
    };
    updatedAt: Date;
};
