import { generateSecret, generateURI, verify } from 'otplib';
import QRCode from 'qrcode';

const ISSUER = 'Facturly';

export const createTotpSecret = (): string => generateSecret();

export const totpUri = (email: string, secret: string): string =>
    generateURI({ issuer: ISSUER, label: email, secret });

export const totpQrCode = (uri: string): Promise<string> => QRCode.toDataURL(uri, { margin: 1, width: 240 });

// Tolère un pas de 30 s d'écart d'horloge avant et après
export const verifyTotp = async (secret: string, code: string): Promise<boolean> => {
    try {
        const result = await verify({ secret, token: code, epochTolerance: 30 });
        return result.valid;
    } catch {
        return false;
    }
};
