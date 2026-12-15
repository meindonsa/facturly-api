import { sql } from 'drizzle-orm';
import { user } from '../../db/schema/index.js';

// Recherche d'un compte par email sans tenir compte de la casse (« A@x.com » = « a@x.com »)
export const userEmailIs = (email: string) => sql`lower(${user.email}) = lower(${email})`;
