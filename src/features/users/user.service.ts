import { eq, and, ilike, or, count, isNull } from 'drizzle-orm';
import { db } from '../../config/db.js';
import { user, organization, refreshToken, passwordResetToken } from '../../db/schema/index.js';
import { hashPassword } from '../../shared/utils/password.js';
import { generateResetToken } from '../../shared/utils/jwt.js';
import { getEmailService } from '../../shared/services/email.service.js';
import { env } from '../../config/env.js';
import type { AuthPayload, UserRole } from '../../shared/middlewares/auth-guard.js';
import type { CreateAdminRequest, InviteCollaboratorRequest, UserResponse } from './user.schema.js';

const INVITATION_VALIDITY_HOURS = 72;

type ManagedUser = { id: string; role: UserRole; organizationId: string | null };

/**
 * Qui peut gérer (bloquer, débloquer, supprimer) qui :
 * - l'ADMIN gère tout le monde, sauf lui-même ;
 * - l'OWNER gère les COLLABORATOR de sa propre organisation ;
 * - un COLLABORATOR ne gère personne.
 */
export const canManageUser = (actor: AuthPayload, target: ManagedUser): boolean => {
    if (actor.userId === target.id) return false;
    if (actor.role === 'ADMIN') return true;
    return actor.role === 'OWNER'
        && target.role === 'COLLABORATOR'
        && target.organizationId === actor.organizationId;
};

export class UserService {
    // Créer un nouvel admin
    static async createAdmin(req: CreateAdminRequest): Promise<UserResponse> {
        const { email, password, firstName, lastName } = req;

        // Vérifier que l'email n'existe pas déjà
        const existing = await db
            .select()
            .from(user)
            .where(eq(user.email, email))
            .limit(1);

        if (existing.length > 0) {
            throw new Error('Cet email est déjà utilisé');
        }

        const passwordHash = await hashPassword(password);

        const newUser = await db
            .insert(user)
            .values({
                email,
                passwordHash,
                firstName,
                lastName,
                role: 'ADMIN',
                organizationId: null,
            })
            .returning();

        return this.mapToResponse(newUser[0], null);
    }

    // Récupérer les utilisateurs avec filtres et pagination
    static async listUsers(
        page: number,
        limit: number,
        userRole: UserRole,
        userOrgId: string | undefined,
        search?: string,
        roleFilter?: string,
        organizationIdFilter?: string,
        isActive?: boolean
    ): Promise<{ data: UserResponse[]; total: number }> {
        const conditions: any[] = [];

        if (userRole !== 'ADMIN') {
            conditions.push(eq(user.organizationId, userOrgId!));
        }
        // Pour les ADMINs, si un filtre d'organisation est fourni, l'appliquer
        else if (organizationIdFilter) {
            conditions.push(eq(user.organizationId, organizationIdFilter));
        }

        // Filtrer par rôle
        if (roleFilter) {
            conditions.push(eq(user.role, roleFilter as any));
        }

        // Filtrer par statut actif/inactif
        if (isActive !== undefined) {
            conditions.push(eq(user.isActive, isActive));
        }

        // Recherche
        if (search) {
            conditions.push(
                or(
                    ilike(user.email, `%${search}%`),
                    ilike(user.firstName, `%${search}%`),
                    ilike(user.lastName, `%${search}%`)
                )
            );
        }

        const whereCondition = conditions.length > 0 ? and(...conditions) : undefined;

        // Récupérer le total
        const totalResult = await db
            .select({ count: count() })
            .from(user)
            .where(whereCondition);

        const total = totalResult[0]?.count || 0;

        // Récupérer les utilisateurs avec jointure organisation
        const offset = (page - 1) * limit;
        const users = await db
            .select()
            .from(user)
            .leftJoin(organization, eq(user.organizationId, organization.id))
            .where(whereCondition)
            .orderBy(user.createdAt)
            .limit(limit)
            .offset(offset);

        return {
            data: users.map((u) => this.mapToResponse(u.user, u.organization)),
            total,
        };
    }

    // Récupérer un utilisateur (pour les contrôles de droits)
    static async findManagedUser(userId: string): Promise<ManagedUser | null> {
        const users = await db
            .select({ id: user.id, role: user.role, organizationId: user.organizationId })
            .from(user)
            .where(eq(user.id, userId))
            .limit(1);
        return users[0] ?? null;
    }

    // Inviter un COLLABORATOR dans l'organisation de l'OWNER : le compte est créé
    // sans mot de passe utilisable et un lien permet d'en choisir un (72 h)
    static async inviteCollaborator(organizationId: string, req: InviteCollaboratorRequest): Promise<UserResponse> {
        const { email, firstName, lastName } = req;

        const orgs = await db.select().from(organization).where(eq(organization.id, organizationId)).limit(1);
        if (orgs.length === 0) {
            throw new Error('L\'organisation n\'existe pas');
        }

        const existing = await db.select({ id: user.id }).from(user).where(eq(user.email, email)).limit(1);
        if (existing.length > 0) {
            throw new Error('Cet email est déjà utilisé');
        }

        // Mot de passe aléatoire jamais communiqué : le collaborateur choisit le sien via le lien
        const passwordHash = await hashPassword(crypto.randomUUID() + crypto.randomUUID());

        const [created] = await db
            .insert(user)
            .values({ email, passwordHash, firstName, lastName, role: 'COLLABORATOR', organizationId })
            .returning();

        const inviteId = crypto.randomUUID();
        const expiresAt = new Date();
        expiresAt.setHours(expiresAt.getHours() + INVITATION_VALIDITY_HOURS);

        const inviteToken = await generateResetToken(
            { userId: created.id, email: created.email, resetTokenId: inviteId, type: 'reset' },
            `${INVITATION_VALIDITY_HOURS}h`
        );

        await db.insert(passwordResetToken).values({
            id: inviteId,
            userId: created.id,
            tokenHash: await hashPassword(inviteToken),
            expiresAt,
        });

        // Même écran que la réinitialisation : POST /auth/reset-password { token, password }
        const inviteLink = `${env.FRONTEND_URL}/reset-password?token=${inviteToken}`;
        const emailService = getEmailService();
        if (!emailService) {
            console.warn('Mail service not configured, invitation link generated but not sent:', inviteLink);
        } else {
            try {
                await emailService.sendInvitationEmail(created.email, orgs[0].name, inviteLink);
            } catch (e) {
                console.error('Failed to send invitation email:', e);
            }
        }

        return this.mapToResponse(created, orgs[0]);
    }

    // Bloquer ou débloquer un utilisateur
    static async setUserActive(userId: string, isActive: boolean): Promise<UserResponse> {
        const updated = await db
            .update(user)
            .set({ isActive, updatedAt: new Date() })
            .where(eq(user.id, userId))
            .returning();

        if (updated.length === 0) {
            throw new Error('L\'utilisateur n\'existe pas');
        }

        if (!isActive) {
            // Un utilisateur bloqué perd toutes ses sessions
            await db
                .update(refreshToken)
                .set({ revokedAt: new Date() })
                .where(and(eq(refreshToken.userId, userId), isNull(refreshToken.revokedAt)));
        }

        if (updated[0].organizationId) {
            const orgs = await db
                .select()
                .from(organization)
                .where(eq(organization.id, updated[0].organizationId))
                .limit(1);
            return this.mapToResponse(updated[0], orgs[0] || null);
        }

        return this.mapToResponse(updated[0], null);
    }

    // Supprimer complètement un utilisateur
    static async deleteUser(userId: string): Promise<void> {
        const deleted = await db.delete(user).where(eq(user.id, userId)).returning({ id: user.id });
        if (deleted.length === 0) {
            throw new Error('L\'utilisateur n\'existe pas');
        }
    }

    // Mapper une row vers une réponse typée
    private static mapToResponse(usr: any, org: any): UserResponse {
        return {
            id: usr.id,
            email: usr.email,
            firstName: usr.firstName,
            lastName: usr.lastName,
            fullName: `${usr.firstName} ${usr.lastName}`,
            role: usr.role,
            organization: org ? { id: org.id, name: org.name } : null,
            isActive: usr.isActive,
            createdAt: usr.createdAt,
            updatedAt: usr.updatedAt,
        };
    }
}