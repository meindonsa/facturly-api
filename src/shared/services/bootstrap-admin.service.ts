import { eq } from 'drizzle-orm';
import { db } from '../../config/db.js';
import { env } from '../../config/env.js';
import { user } from '../../db/schema/index.js';
import { hashPassword } from '../utils/password.js';

/**
 * Crée le premier ADMIN au démarrage s'il n'existe encore aucun ADMIN.
 * Les identifiants viennent de INITIAL_ADMIN_EMAIL / INITIAL_ADMIN_PASSWORD.
 * Les ADMIN suivants sont créés par un ADMIN via POST /users/admin.
 */
export const ensureInitialAdmin = async (): Promise<void> => {
    const admins = await db.select({ id: user.id }).from(user).where(eq(user.role, 'ADMIN')).limit(1);
    if (admins.length > 0) return;

    if (!env.INITIAL_ADMIN_EMAIL || !env.INITIAL_ADMIN_PASSWORD) {
        console.warn('⚠️ Aucun ADMIN en base et INITIAL_ADMIN_EMAIL / INITIAL_ADMIN_PASSWORD non renseignés : premier admin non créé');
        return;
    }

    const existing = await db.select({ id: user.id }).from(user).where(eq(user.email, env.INITIAL_ADMIN_EMAIL)).limit(1);
    if (existing.length > 0) {
        console.warn(`⚠️ ${env.INITIAL_ADMIN_EMAIL} existe déjà avec un autre rôle : premier admin non créé`);
        return;
    }

    await db.insert(user).values({
        email: env.INITIAL_ADMIN_EMAIL,
        passwordHash: await hashPassword(env.INITIAL_ADMIN_PASSWORD),
        firstName: env.INITIAL_ADMIN_FIRST_NAME,
        lastName: env.INITIAL_ADMIN_LAST_NAME,
        role: 'ADMIN',
        organizationId: null,
    });

    console.log(`👤 Premier ADMIN créé : ${env.INITIAL_ADMIN_EMAIL}`);
};
