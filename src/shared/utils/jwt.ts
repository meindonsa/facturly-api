import { SignJWT, jwtVerify } from 'jose';
import { env } from '../../config/env.js';
import type { UserRole } from '../middlewares/auth-guard.js';

type AccessTokenPayload = {
    userId: string;
    email: string;
    role: UserRole;
    refreshTokenId: string;
    organizationId?: string;
};

type RefreshTokenPayload = {
    userId: string;
    refreshTokenId: string;
};

type ResetTokenPayload = {
    userId: string;
    email: string;
    resetTokenId: string;
    type: 'reset';
};

const accessKey = new TextEncoder().encode(env.JWT_ACCESS_SECRET);
const refreshKey = new TextEncoder().encode(env.JWT_REFRESH_SECRET);
const resetKey = new TextEncoder().encode(env.JWT_RESET_SECRET ?? env.JWT_REFRESH_SECRET);

export const generateAccessToken = async (payload: AccessTokenPayload): Promise<string> => {
    return new SignJWT(payload)
        .setProtectedHeader({ alg: 'HS256' })
        .setIssuedAt()
        .setExpirationTime(env.JWT_ACCESS_EXPIRES_IN)
        .sign(accessKey);
};

export const generateRefreshToken = async (payload: RefreshTokenPayload): Promise<string> => {
    return new SignJWT(payload)
        .setProtectedHeader({ alg: 'HS256' })
        .setJti(crypto.randomUUID()) // chaque rotation donne un token différent, même dans la même seconde
        .setIssuedAt()
        .setExpirationTime(env.JWT_REFRESH_EXPIRES_IN)
        .sign(refreshKey);
};

export const verifyAccessToken = async (token: string): Promise<AccessTokenPayload | null> => {
    try {
        const verified = await jwtVerify(token, accessKey, { algorithms: ['HS256'] });
        return verified.payload as AccessTokenPayload;
    } catch {
        return null;
    }
};

export const verifyRefreshToken = async (token: string): Promise<RefreshTokenPayload | null> => {
    try {
        const verified = await jwtVerify(token, refreshKey, { algorithms: ['HS256'] });
        return verified.payload as RefreshTokenPayload;
    } catch {
        return null;
    }
};

export const generateResetToken = async (payload: ResetTokenPayload, expiresIn: string = env.JWT_RESET_EXPIRES_IN): Promise<string> => {
    return new SignJWT(payload)
        .setProtectedHeader({ alg: 'HS256' })
        .setIssuedAt()
        .setExpirationTime(expiresIn)
        .sign(resetKey);
};

export const verifyResetToken = async (token: string): Promise<ResetTokenPayload | null> => {
    try {
        const verified = await jwtVerify(token, resetKey, { algorithms: ['HS256'] });
        const p = verified.payload as ResetTokenPayload;
        if (p.type !== 'reset') return null;
        return p;
    } catch {
        return null;
    }
};