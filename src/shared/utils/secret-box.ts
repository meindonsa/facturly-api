import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { env } from '../../config/env.js';

/**
 * Chiffrement des secrets stockés en base (secret de l'App Authenticator) : AES-256-GCM.
 * Clé : TOTP_ENCRYPTION_KEY, ou à défaut dérivée de JWT_ACCESS_SECRET.
 * ⚠️ Changer la clé (ou JWT_ACCESS_SECRET sans TOTP_ENCRYPTION_KEY) rend les secrets illisibles :
 * chaque utilisateur devra reconfigurer son App Authenticator.
 */
const PREFIX = 'enc:v1:';
const key = createHash('sha256')
    .update(`facturly-totp:${env.TOTP_ENCRYPTION_KEY ?? env.JWT_ACCESS_SECRET}`)
    .digest();

export const isEncrypted = (value: string): boolean => value.startsWith(PREFIX);

export const encryptSecret = (plain: string): string => {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return PREFIX + [iv, cipher.getAuthTag(), ct].map((b) => b.toString('base64url')).join(':');
};

/** Valeur en clair d'un secret ; une valeur enregistrée avant le chiffrement est renvoyée telle quelle */
export const decryptSecret = (stored: string): string => {
    if (!isEncrypted(stored)) return stored;
    const [iv, tag, ct] = stored.slice(PREFIX.length).split(':').map((p) => Buffer.from(p, 'base64url'));
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
};
