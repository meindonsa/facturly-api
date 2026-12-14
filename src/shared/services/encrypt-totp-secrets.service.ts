import { eq, isNotNull, or } from 'drizzle-orm';
import { db } from '../../config/db.js';
import { user } from '../../db/schema/index.js';
import { encryptSecret, isEncrypted } from '../utils/secret-box.js';

/** Au démarrage : chiffre les secrets App Authenticator encore enregistrés en clair */
export const encryptLegacyTotpSecrets = async (): Promise<void> => {
    const rows = await db
        .select({ id: user.id, totpSecret: user.totpSecret, totpPendingSecret: user.totpPendingSecret })
        .from(user)
        .where(or(isNotNull(user.totpSecret), isNotNull(user.totpPendingSecret)));

    let count = 0;
    for (const r of rows) {
        const updates: { totpSecret?: string; totpPendingSecret?: string } = {};
        if (r.totpSecret && !isEncrypted(r.totpSecret)) updates.totpSecret = encryptSecret(r.totpSecret);
        if (r.totpPendingSecret && !isEncrypted(r.totpPendingSecret)) updates.totpPendingSecret = encryptSecret(r.totpPendingSecret);
        if (Object.keys(updates).length > 0) {
            await db.update(user).set(updates).where(eq(user.id, r.id));
            count++;
        }
    }
    if (count > 0) console.log(`🔐 Secrets App Authenticator chiffrés : ${count}`);
};
