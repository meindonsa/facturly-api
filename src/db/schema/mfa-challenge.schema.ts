import { pgTable, uuid, varchar, timestamp, smallint } from 'drizzle-orm/pg-core';
import { mfaMethodEnum } from './enums.schema.js';
import { user } from './user.schema.js';

// Étape MFA d'une connexion : créée après un mot de passe correct, consommée par un code valide
export const mfaChallenge = pgTable('mfa_challenge', {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
        .notNull()
        .references(() => user.id, { onDelete: 'cascade' }),
    method: mfaMethodEnum('method').notNull(),
    // Hash du code email (argon2), null pour l'App Authenticator
    codeHash: varchar('code_hash', { length: 255 }),
    attempts: smallint('attempts').notNull().default(0),
    userAgent: varchar('user_agent', { length: 500 }),
    ipAddress: varchar('ip_address', { length: 45 }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
