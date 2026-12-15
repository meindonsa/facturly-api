import { Context } from 'hono';

type ApiResponse<T> = {
    success: boolean;
    data?: T;
    error?: {
        code: string;
        message: string;
    };
    timestamp: string;
};

export const sendSuccess = <T>(c: Context, data: T, status: number = 200) => {
    return c.json<ApiResponse<T>>(
        {
            success: true,
            data,
            timestamp: new Date().toISOString(),
        },
        status as any // ✅ Cast en any pour éviter le problème de typage Hono
    );
};

export const sendError = (c: Context, code: string, message: string, status: number = 400) => {
    return c.json<ApiResponse<null>>(
        {
            success: false,
            error: {
                code,
                message,
            },
            timestamp: new Date().toISOString(),
        },
        status as any // ✅ Cast en any
    );
};
/**
 * Message d'erreur à renvoyer au client.
 * Les erreurs métier (throw new Error('La facture n\'existe pas')) sont renvoyées telles quelles ;
 * les erreurs techniques (base de données, réseau…) sont remplacées par un message générique,
 * car elles contiennent la requête SQL, ses paramètres ou des détails internes.
 * Le détail reste dans les logs du serveur.
 */
export const publicErrorMessage = (error: unknown, fallback: string): string => {
    if (!(error instanceof Error)) return fallback;
    if (isTechnicalError(error)) {
        // Identifiant mal formé dans l'URL (ex. /invoices/abc) : Postgres 22P02
        if (pgCode(error) === '22P02') return 'Identifiant invalide';
        console.error('🔴 Erreur technique :', error);
        return 'Erreur serveur interne';
    }
    return error.message;
};

const pgCode = (error: Error): string | undefined => {
    const own = (error as any).code;
    const cause = (error as any).cause?.code;
    return typeof own === 'string' ? own : typeof cause === 'string' ? cause : undefined;
};

const isTechnicalError = (error: Error): boolean =>
    !(error as any).expose && (error.name === 'DrizzleQueryError' ||
    error.name === 'PostgresError' ||
    error.message.startsWith('Failed query') ||
    !!(error as any).cause ||
    typeof (error as any).code === 'string' ||
    error.name !== 'Error'); // TypeError, RangeError… : bugs, jamais des messages destinés à l'utilisateur

/**
 * Réponse d'erreur d'une route : une limite atteinte (RateLimitError, ServerBusyError) garde son statut
 * (429 ou 503) ; les autres erreurs prennent le statut donné, avec un message sans détail technique.
 */
export const sendCaughtError = (c: Context, error: unknown, code: string, fallback: string, status: number) => {
    const limited = error as { status?: number; retryAfterSeconds?: number; expose?: boolean };
    if (limited?.expose && limited.status) {
        if (limited.retryAfterSeconds) c.header('Retry-After', String(limited.retryAfterSeconds));
        const limitCode = limited.status === 429 ? 'RATE_LIMIT_EXCEEDED' : 'SERVER_BUSY';
        return sendError(c, limitCode, (error as Error).message, limited.status);
    }
    return sendError(c, code, publicErrorMessage(error, fallback), status);
};
