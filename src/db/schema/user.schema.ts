import { pgTable, uuid, varchar, timestamp, check } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { mfaMethodEnum, userRoleEnum, userStatusEnum } from './enums.schema.js';
import { organization } from './organization.schema.js';

export const user = pgTable(
    'user',
    {
        id: uuid('id').defaultRandom().primaryKey(),
        email: varchar('email', { length: 255 }).notNull().unique(),
        passwordHash: varchar('password_hash', { length: 255 }).notNull(),
        firstName: varchar('first_name', { length: 100 }).notNull(),
        lastName: varchar('last_name', { length: 100 }).notNull(),
        role: userRoleEnum('role').notNull().default('COLLABORATOR'),
        // Nullable uniquement pour un ADMIN (OWNER et COLLABORATOR ont toujours une organisation)
        organizationId: uuid('organization_id').references(() => organization.id, {
            onDelete: 'cascade',
        }),
        // Les données ne sont jamais supprimées : DELETED est une suppression logique
        status: userStatusEnum('status').notNull().default('ACTIVE'),
        // MFA : méthode choisie (null = méthode par défaut de la plateforme)
        mfaMethod: mfaMethodEnum('mfa_method'),
        // Secret TOTP confirmé (base32) et secret en attente de confirmation
        totpSecret: varchar('totp_secret', { length: 128 }),
        totpPendingSecret: varchar('totp_pending_secret', { length: 128 }),
        totpConfirmedAt: timestamp('totp_confirmed_at', { withTimezone: true }),
        createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    },
    (table) => [
        check(
            'user_role_organization_check',
            sql`(role = 'ADMIN' AND organization_id IS NULL) OR (role IN ('OWNER', 'COLLABORATOR') AND organization_id IS NOT NULL)`
        ),
    ]
);