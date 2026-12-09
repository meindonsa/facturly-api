import { pgEnum } from 'drizzle-orm/pg-core';

// ADMIN : administrateur de la plateforme, sans organisation.
// OWNER : propriétaire d'une organisation. COLLABORATOR : membre simple d'une organisation.
export const userRoleEnum = pgEnum('user_role', ['ADMIN', 'OWNER', 'COLLABORATOR']);

// Tant qu'une organisation n'est pas ACTIVE, ses users ne peuvent rien faire
export const organizationStatusEnum = pgEnum('organization_status', [
    'PENDING',
    'ACTIVE',
    'SUSPENDED',
    'INACTIVE',
]);

export const invoiceStatusEnum = pgEnum('invoice_status', [
    'DRAFT',
    'PAID',
    'CANCELLED',
]);

// Niveau de sévérité pour la table de logs
export const logLevelEnum = pgEnum('log_level', ['INFO', 'WARNING', 'ERROR', 'CRITICAL']);