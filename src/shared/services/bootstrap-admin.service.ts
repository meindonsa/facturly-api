import { userEmailIs } from '../utils/email-match.js';
import { eq } from 'drizzle-orm';
import { db } from '../../config/db.js';
import { env } from '../../config/env.js';
import { user } from '../../db/schema/index.js';
import { getEmailService } from './email.service.js';
import { createPasswordSetupLink, unusablePasswordHash } from './password-setup.service.js';

/**
 * Crée le premier ADMIN au démarrage s'il n'existe encore aucun ADMIN.
 * Son mot de passe est aléatoire et jamais communiqué : il reçoit un e-mail avec un lien
 * (valable 72 h) pour choisir le sien. Sans ça, il ne peut pas accéder au backoffice.
 * Si le lien expire, il passe par « Mot de passe oublié » sur le backoffice.
 * Les ADMIN suivants sont créés par un ADMIN via POST /users/admin.
 */
export const ensureInitialAdmin = async (): Promise<void> => {
    const admins = await db.select({ id: user.id }).from(user).where(eq(user.role, 'ADMIN')).limit(1);
    if (admins.length > 0) return;

    if (!env.INITIAL_ADMIN_EMAIL) {
        console.warn('⚠️ Aucun ADMIN en base et INITIAL_ADMIN_EMAIL non renseigné : premier admin non créé');
        return;
    }

    const existing = await db.select({ id: user.id }).from(user).where(userEmailIs(env.INITIAL_ADMIN_EMAIL)).limit(1);
    if (existing.length > 0) {
        console.warn(`⚠️ ${env.INITIAL_ADMIN_EMAIL} existe déjà avec un autre rôle : premier admin non créé`);
        return;
    }

    const [admin] = await db
        .insert(user)
        .values({
            email: env.INITIAL_ADMIN_EMAIL.toLowerCase(),
            passwordHash: await unusablePasswordHash(),
            firstName: env.INITIAL_ADMIN_FIRST_NAME,
            lastName: env.INITIAL_ADMIN_LAST_NAME,
            role: 'ADMIN',
            organizationId: null,
        })
        .returning();

    console.log(`👤 Premier ADMIN créé : ${admin.email}`);

    const link = await createPasswordSetupLink(admin, env.BACKOFFICE_URL);
    const emailService = getEmailService();
    if (!emailService) {
        console.warn('Mail service not configured, admin setup link generated but not sent:', link);
        return;
    }

    try {
        await emailService.sendAdminSetupEmail(admin.email, link);
        console.log(`📧 Lien de création du mot de passe envoyé à ${admin.email}`);
    } catch (e) {
        console.error('Failed to send admin setup email (utiliser « Mot de passe oublié » sur le backoffice) :', e);
    }
};
