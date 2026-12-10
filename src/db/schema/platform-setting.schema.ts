import { pgTable, smallint, boolean, timestamp, uuid, check } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { mfaMethodEnum } from './enums.schema.js';
import { user } from './user.schema.js';

// Paramètres globaux de la plateforme : une seule ligne (id = 1), modifiée par un ADMIN
export const platformSetting = pgTable(
    'platform_setting',
    {
        id: smallint('id').primaryKey().default(1),
        maintenanceWebapp: boolean('maintenance_webapp').notNull().default(false),
        maintenanceWebappSince: timestamp('maintenance_webapp_since', { withTimezone: true }),
        maintenanceMobile: boolean('maintenance_mobile').notNull().default(false),
        maintenanceMobileSince: timestamp('maintenance_mobile_since', { withTimezone: true }),
        mfaEnabled: boolean('mfa_enabled').notNull().default(false),
        mfaEmailAllowed: boolean('mfa_email_allowed').notNull().default(true),
        mfaAuthenticatorAllowed: boolean('mfa_authenticator_allowed').notNull().default(true),
        mfaDefaultMethod: mfaMethodEnum('mfa_default_method').notNull().default('EMAIL'),
        updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
        updatedBy: uuid('updated_by').references(() => user.id, { onDelete: 'set null' }),
    },
    (table) => [
        check('platform_setting_single_row', sql`${table.id} = 1`),
        check('platform_setting_one_mfa_method', sql`${table.mfaEmailAllowed} OR ${table.mfaAuthenticatorAllowed}`),
    ]
);
