import { AwsClient } from 'aws4fetch';
import { env } from '../../config/env.js';

// Stockage d'objets Cloudflare R2 via son API compatible S3 (requêtes signées SigV4)
const configured = !!(env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY && env.R2_BUCKET && env.R2_PUBLIC_URL && (env.R2_ACCOUNT_ID || env.R2_ENDPOINT));

const client = configured
    ? new AwsClient({ accessKeyId: env.R2_ACCESS_KEY_ID!, secretAccessKey: env.R2_SECRET_ACCESS_KEY!, service: 's3', region: 'auto' })
    : null;

const endpoint = (env.R2_ENDPOINT ?? `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`).replace(/\/$/, '');
const publicBase = (env.R2_PUBLIC_URL ?? '').replace(/\/$/, '');
const objectUrl = (key: string) => `${endpoint}/${env.R2_BUCKET}/${key.split('/').map(encodeURIComponent).join('/')}`;

export const storage = {
    isConfigured: (): boolean => configured,

    /** Envoie un fichier et renvoie son adresse publique */
    async put(key: string, body: Uint8Array, contentType: string): Promise<string> {
        if (!client) throw new Error('Le stockage des fichiers n\'est pas configuré');
        const res = await client.fetch(objectUrl(key), {
            method: 'PUT',
            body: Buffer.from(body),
            headers: {
                'Content-Type': contentType,
                // Chaque envoi a une clé unique : le fichier ne change jamais à cette adresse
                'Cache-Control': 'public, max-age=31536000, immutable',
            },
        });
        if (!res.ok) throw new Error(`Échec de l'envoi du fichier (${res.status})`);
        return `${publicBase}/${key}`;
    },

    /**
     * Supprime un fichier à partir de son adresse publique, seulement s'il est sous `prefix`
     * (le dossier de l'organisation, ex. logos/<id>/). Ignore toute autre adresse : un logo ne doit
     * jamais pouvoir faire supprimer le fichier d'une autre organisation.
     */
    async removeByUrl(url: string | null | undefined, prefix: string): Promise<void> {
        if (!client || !url || !publicBase || !url.startsWith(`${publicBase}/`)) return;
        const key = decodeURIComponent(url.slice(publicBase.length + 1));
        if (!key.startsWith(prefix) || key.split('/').some((part) => part === '' || part === '.' || part === '..')) return;
        const res = await client.fetch(objectUrl(key), { method: 'DELETE' });
        if (!res.ok && res.status !== 404) console.error(`Suppression du fichier ${key} impossible (${res.status})`);
    },
};

// Signatures des formats d'image acceptés : on se fie au contenu du fichier, jamais à son nom ni au type annoncé
const IMAGE_TYPES = [
    { mime: 'image/png', ext: 'png', test: (b: Uint8Array) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
    { mime: 'image/jpeg', ext: 'jpg', test: (b: Uint8Array) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
    {
        mime: 'image/webp',
        ext: 'webp',
        test: (b: Uint8Array) => String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WEBP',
    },
] as const;

export const detectImage = (bytes: Uint8Array) => IMAGE_TYPES.find((t) => bytes.length > 12 && t.test(bytes)) ?? null;
