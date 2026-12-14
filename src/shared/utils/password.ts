import { hash, verify } from 'argon2';

/**
 * Chaque calcul Argon2 prend 64 Mo et un des 4 fils de calcul de Node (partagés avec le reste de l'API).
 * On en limite le nombre en parallèle, avec une file d'attente bornée : au-delà, la requête est refusée
 * (503) plutôt que de saturer la mémoire et de bloquer toute l'API.
 */
const MAX_CONCURRENT = 2;
const MAX_QUEUE = 50;
let running = 0;
const queue: Array<() => void> = [];

export class ServerBusyError extends Error {
    readonly expose = true; // message destiné à l'utilisateur (voir publicErrorMessage)
    readonly status = 503;
    readonly retryAfterSeconds = 5;
    constructor() {
        super('Le service est très sollicité. Réessayez dans quelques secondes.');
        this.name = 'ServerBusyError';
    }
}

const withSlot = async <T>(task: () => Promise<T>): Promise<T> => {
    if (running >= MAX_CONCURRENT) {
        if (queue.length >= MAX_QUEUE) throw new ServerBusyError();
        // La place est transmise directement par la tâche qui se termine (running ne change pas)
        await new Promise<void>((resolve) => queue.push(resolve));
    } else {
        running++;
    }
    try {
        return await task();
    } finally {
        const nextTask = queue.shift();
        if (nextTask) nextTask();
        else running--;
    }
};

const OPTIONS = {
    type: 2 as const, // argon2id
    memoryCost: 65536, // 64 MB
    timeCost: 3,
    parallelism: 4,
};

export const hashPassword = async (password: string): Promise<string> => {
    return withSlot(() => hash(password, OPTIONS));
};

export const verifyPassword = async (password: string, passwordHash: string): Promise<boolean> => {
    return withSlot(async () => {
        try {
            return await verify(passwordHash, password);
        } catch {
            return false;
        }
    });
};

// Hash d'un mot de passe que personne ne connaît : la connexion d'un email inconnu fait le même calcul
// qu'un compte existant, pour qu'on ne puisse pas deviner les comptes au temps de réponse
let dummyHash: Promise<string> | null = null;
export const verifyAgainstDummy = async (password: string): Promise<false> => {
    dummyHash ??= hash(crypto.randomUUID(), OPTIONS);
    await verifyPassword(password, await dummyHash);
    return false;
};
