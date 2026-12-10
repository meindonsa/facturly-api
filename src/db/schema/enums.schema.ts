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
    'DELETED', // suppression logique : conservée pour les statistiques, plus aucune action possible
]);

export const invoiceStatusEnum = pgEnum('invoice_status', [
    'DRAFT',
    'PAID',
    'CANCELLED',
    'DELETED', // suppression logique : exclue des listes, conservée pour les statistiques
]);

// Statut d'un utilisateur : BLOCKED = bloqué par un ADMIN ou son OWNER, DELETED = suppression logique
export const userStatusEnum = pgEnum('user_status', ['ACTIVE', 'BLOCKED', 'DELETED']);

// Niveau de sévérité pour la table de logs
export const logLevelEnum = pgEnum('log_level', ['INFO', 'WARNING', 'ERROR', 'CRITICAL']);
// Méthodes de MFA : code envoyé par email ou application TOTP (App Authenticator)
export const mfaMethodEnum = pgEnum('mfa_method', ['EMAIL', 'AUTHENTICATOR']);
