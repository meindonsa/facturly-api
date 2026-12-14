import { createHash, timingSafeEqual } from 'node:crypto';
import { verifyPassword } from './password.js';

/**
 * Empreinte des jetons longs et aléatoires (refresh token, lien de réinitialisation).
 * SHA-256 suffit pour un jeton signé de plusieurs centaines de caractères : impossible à deviner,
 * contrairement à un mot de passe. Argon2 (64 Mo par calcul) reste réservé aux mots de passe et aux codes.
 */
export const hashToken = (token: string): string => 'sha256:' + createHash('sha256').update(token).digest('hex');

export const tokenMatches = async (token: string, stored: string | null | undefined): Promise<boolean> => {
    if (!stored) return false;
    // Jetons émis avant le passage à SHA-256 : hachés avec Argon2
    if (stored.startsWith('$argon2')) return verifyPassword(token, stored);
    const a = Buffer.from(hashToken(token));
    const b = Buffer.from(stored);
    return a.length === b.length && timingSafeEqual(a, b);
};
