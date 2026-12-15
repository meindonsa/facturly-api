import { generateSecret, generateURI, verify } from 'otplib';
import QRCode from 'qrcode';
import { decryptSecret } from './secret-box.js';

const ISSUER = 'Facturly';

export const createTotpSecret = (): string => generateSecret();

export const totpUri = (email: string, secret: string): string =>
    generateURI({ issuer: ISSUER, label: email, secret });

export const totpQrCode = (uri: string): Promise<string> => QRCode.toDataURL(uri, { margin: 1, width: 240 });

// Tolère un pas de 30 s d'écart d'horloge avant et après
// storedSecret : valeur en base (chiffrée)
export const verifyTotp = async (storedSecret: string, code: string): Promise<boolean> => {
    try {
        const secret = decryptSecret(storedSecret);
        const result = await verify({ secret, token: code, epochTolerance: 30 });
        return result.valid;
    } catch {
        return false;
    }
};
