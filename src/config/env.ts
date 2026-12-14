import 'dotenv/config';
import { z } from 'zod';

// Validation stricte des variables d'environnement : le serveur ne démarre pas si une est manquante ou invalide
const envSchema = z.object({
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
    PORT: z.coerce.number().default(3000),

    // Connexion Postgres (Neon)
    NEON_DATABASE_URL: z.url(),

    // Secrets JWT — access courte durée, refresh longue durée, reset 1h
    JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET doit faire au moins 32 caractères'),
    JWT_REFRESH_SECRET: z.string().min(32, 'JWT_REFRESH_SECRET doit faire au moins 32 caractères'),
    JWT_RESET_SECRET: z.string().min(32, 'JWT_RESET_SECRET doit faire au moins 32 caractères').optional(),
    JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
    JWT_REFRESH_EXPIRES_IN: z.string().default('30d'),
    JWT_RESET_EXPIRES_IN: z.string().default('1h'),
    // Chiffrement des secrets App Authenticator en base (à défaut : dérivé de JWT_ACCESS_SECRET). Ne plus la changer ensuite.
    TOTP_ENCRYPTION_KEY: z.string().min(32, 'TOTP_ENCRYPTION_KEY doit faire au moins 32 caractères').optional(),
    MAIL_APP: z.string().default('techwatch'),
    ALLOWED_ORIGINS: z.string().optional(), // ✅ Ajouter (format : "https://domain1.com,https://domain2.com")

    // Premier ADMIN créé au démarrage s'il n'en existe aucun
    INITIAL_ADMIN_EMAIL: z.email().optional(),
    INITIAL_ADMIN_FIRST_NAME: z.string().default('Admin'),
    INITIAL_ADMIN_LAST_NAME: z.string().default('Facturly'),

    // Frontend pour lien reset
    FRONTEND_URL: z.url().optional(),
    BACKOFFICE_URL: z.url().optional(),

    // Stockage des logos : Cloudflare R2 (compatible S3). Sans ces variables, l'envoi de logo est désactivé
    R2_ACCOUNT_ID: z.string().optional(),
    R2_ACCESS_KEY_ID: z.string().optional(),
    R2_SECRET_ACCESS_KEY: z.string().optional(),
    R2_BUCKET: z.string().optional(),
    R2_PUBLIC_URL: z.url().optional(), // domaine public du compartiment, sans / final
    R2_ENDPOINT: z.url().optional(), // pour les tests locaux uniquement (par défaut : https://<compte>.r2.cloudflarestorage.com)

    // Mail Service (notisend) — optionnel en dev/test
    MAIL_SERVICE_URL: z.url().optional(),
    MAIL_API_KEY: z.string().optional(),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
    // On affiche clairement les variables manquantes/invalides et on arrête le process
    console.error('❌ Variables d\'environnement invalides :');
    console.error(z.treeifyError(parsed.error));
    process.exit(1);
}

export const env = parsed.data;