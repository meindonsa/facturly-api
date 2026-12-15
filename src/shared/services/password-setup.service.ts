import { db } from '../../config/db.js';
import { passwordResetToken } from '../../db/schema/index.js';
import { hashToken } from '../utils/token-hash.js';
import { hashPassword } from '../utils/password.js';
import { generateResetToken } from '../utils/jwt.js';

export const PASSWORD_SETUP_VALIDITY_HOURS = 72;

/**
 * Crée un lien à usage unique pour choisir son mot de passe (invitation, premier admin).
 * Même mécanisme que la réinitialisation : l'écran appelle POST /auth/reset-password { token, password }.
 */
export const createPasswordSetupLink = async (
    target: { id: string; email: string },
    baseUrl: string | undefined
): Promise<string> => {
    const tokenId = crypto.randomUUID();
    const expiresAt = new Date();
    expiresAt.setHours(expiresAt.getHours() + PASSWORD_SETUP_VALIDITY_HOURS);

    const token = await generateResetToken(
        { userId: target.id, email: target.email, resetTokenId: tokenId, type: 'reset' },
        `${PASSWORD_SETUP_VALIDITY_HOURS}h`
    );

    await db.insert(passwordResetToken).values({
        id: tokenId,
        userId: target.id,
        tokenHash: hashToken(token),
        expiresAt,
    });

    return `${baseUrl}/reset-password?token=${token}`;
};

// Mot de passe aléatoire jamais communiqué : le compte reste inaccessible tant que
// l'utilisateur n'a pas choisi le sien via le lien reçu par e-mail
export const unusablePasswordHash = async (): Promise<string> =>
    hashPassword(crypto.randomUUID() + crypto.randomUUID());
