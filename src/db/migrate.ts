import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { db } from '../config/db.js';

/**
 * Applique au démarrage les migrations Drizzle qui ne l'ont pas encore été
 * (suivi dans drizzle.__drizzle_migrations). Sur une base vide, crée toutes les tables.
 * Les fichiers SQL restent dans src/db/migrations, y compris quand l'API tourne depuis dist/.
 */
const findMigrationsFolder = (): string => {
    const candidates = [
        fileURLToPath(new URL('./migrations', import.meta.url)), // src/db/migrations (tsx)
        fileURLToPath(new URL('../../src/db/migrations', import.meta.url)), // depuis dist/db
    ];
    const folder = candidates.find((dir) => existsSync(`${dir}/meta/_journal.json`));
    if (!folder) {
        throw new Error(`Dossier des migrations introuvable (cherché dans : ${candidates.join(', ')})`);
    }
    return folder;
};

export const runMigrations = async (): Promise<void> => {
    const migrationsFolder = findMigrationsFolder();
    await migrate(db, { migrationsFolder });
    console.log('🗄️ Migrations de la base à jour');
};
