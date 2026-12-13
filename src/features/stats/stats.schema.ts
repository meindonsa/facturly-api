import { z } from 'zod';

// Fuseau IANA envoyé par le navigateur (ex. Africa/Libreville) : sert à ranger les dates par mois, jour et heure
const isValidTimeZone = (tz: string): boolean => {
    try {
        new Intl.DateTimeFormat('en-US', { timeZone: tz });
        return true;
    } catch {
        return false;
    }
};

const timeZoneSchema = z
    .string()
    .max(64)
    .default('UTC')
    .refine(isValidTimeZone, { message: 'Fuseau horaire inconnu' });

export const statsQuerySchema = z.object({
    tz: timeZoneSchema,
});

export const revenueQuerySchema = z.object({
    tz: timeZoneSchema,
    year: z.coerce.number().int().min(2000).max(2100).optional(),
    organizationId: z.uuid({ message: 'organizationId doit être un UUID' }).optional(),
});

// Tableau de bord de la webapp : statistiques de sa propre organisation (OWNER, COLLABORATOR)
export const organizationStatsQuerySchema = z.object({
    tz: timeZoneSchema,
    year: z.coerce.number().int().min(2000).max(2100).optional(),
});

export type OrganizationStatsQuery = z.infer<typeof organizationStatsQuerySchema>;
export type StatsQuery = z.infer<typeof statsQuerySchema>;
export type RevenueQuery = z.infer<typeof revenueQuerySchema>;
