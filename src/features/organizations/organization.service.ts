import { userEmailIs } from '../../shared/utils/email-match.js';
import { eq, or, ilike, count, and, ne } from 'drizzle-orm';
import { db, } from '../../config/db.js';
import { authCache } from '../../shared/utils/auth-cache.js';
import { organization, user } from '../../db/schema/index.js';
import { env } from '../../config/env.js';
import { getEmailService } from '../../shared/services/email.service.js';
import { createPasswordSetupLink, unusablePasswordHash } from '../../shared/services/password-setup.service.js';

type OrganizationStatus = 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'INACTIVE' | 'DELETED';
type OwnerSummary = { id: string; email: string; firstName: string; lastName: string };
import { cache } from '../../shared/utils/cache.js';
import type {
    CreateOrganizationRequest,

    UpdateOrganizationInfoRequest,
    UpdateOrganizationStatusRequest,
    OrganizationResponse,
} from './organization.schema.js';

export class OrganizationService {

    // Créer une organisation et son OWNER (ADMIN). L'OWNER reçoit un lien pour choisir son mot de passe.
    static async createOrganization(req: CreateOrganizationRequest): Promise<OrganizationResponse & { owner: OwnerSummary }> {
        const existing = await db.select({ id: user.id }).from(user).where(userEmailIs(req.owner.email)).limit(1);
        if (existing.length > 0) {
            throw new Error('Cet email est déjà utilisé');
        }

        const passwordHash = await unusablePasswordHash();

        const { org, owner } = await db.transaction(async (tx) => {
            const [org] = await tx
                .insert(organization)
                .values({
                    name: req.name,
                    email: req.email || null,
                    phone: req.phone || null,
                    address: req.address || null,
                    status: 'PENDING',
                })
                .returning();

            const [owner] = await tx
                .insert(user)
                .values({
                    email: req.owner.email,
                    passwordHash,
                    firstName: req.owner.firstName,
                    lastName: req.owner.lastName,
                    role: 'OWNER',
                    organizationId: org.id,
                })
                .returning();

            return { org, owner };
        });

        cache.invalidate('/organizations');
        cache.invalidate('/users');

        const link = await createPasswordSetupLink(owner, env.FRONTEND_URL);
        const emailService = getEmailService();
        if (!emailService) {
            console.warn('Mail service not configured, owner setup link generated but not sent:', link);
        } else {
            try {
                await emailService.sendOwnerSetupEmail(owner.email, org.name, link);
            } catch (e) {
                console.error('Failed to send owner setup email:', e);
            }
        }

        return {
            ...this.mapToResponse(org),
            owner: { id: owner.id, email: owner.email, firstName: owner.firstName, lastName: owner.lastName },
        };
    }

    // Supprimer une organisation (ADMIN) : suppression logique, statut DELETED.
    // Ses données restent pour les statistiques ; ses membres ne peuvent plus se connecter.
    static async deleteOrganization(orgId: string): Promise<void> {
        const updated = await db
            .update(organization)
            .set({ status: 'DELETED', updatedAt: new Date() })
            .where(and(eq(organization.id, orgId), ne(organization.status, 'DELETED')))
            .returning({ id: organization.id });
        if (updated.length === 0) {
            throw new Error('L\'organisation n\'existe pas');
        }
        authCache.invalidateOrganization(orgId);
        cache.invalidate('/organizations');
        cache.invalidate('/users');
        cache.invalidate('/invoices');
        cache.invalidate('/subscriptions');
    }

    // Récupérer une organisation par ID
    static async getOrganization(orgId: string): Promise<OrganizationResponse | null> {
        const orgs = await db
            .select()
            .from(organization)
            .where(eq(organization.id, orgId))
            .limit(1);

        if (orgs.length === 0) {
            return null;
        }

        return this.mapToResponse(orgs[0]);
    }

    // Mettre à jour les infos de l'organisation
    static async updateOrganizationInfo(
        orgId: string,
        req: UpdateOrganizationInfoRequest
    ): Promise<OrganizationResponse> {
        const updates: Record<string, any> = {};

        if (req.name !== undefined) updates.name = req.name;
        if (req.email !== undefined) updates.email = req.email || null;
        if (req.phone !== undefined) updates.phone = req.phone || null;
        if (req.address !== undefined) updates.address = req.address || null;
        updates.updatedAt = new Date();

        const updated = await db
            .update(organization)
            .set(updates)
            .where(eq(organization.id, orgId))
            .returning();

        if (updated.length === 0) {
            throw new Error('L\'organisation n\'existe pas');
        }

        cache.invalidate('/organizations');
        return this.mapToResponse(updated[0]);
    }

    // Changer le statut (admin only)
    static async updateOrganizationStatus(
        orgId: string,
        req: UpdateOrganizationStatusRequest
    ): Promise<OrganizationResponse> {
        const updated = await db
            .update(organization)
            .set({ status: req.status as any, updatedAt: new Date() })
            // Une organisation supprimée ne change plus de statut
            .where(and(eq(organization.id, orgId), ne(organization.status, 'DELETED')))
            .returning();

        if (updated.length === 0) {
            throw new Error('L\'organisation n\'existe pas');
        }

        authCache.invalidateOrganization(orgId);
        cache.invalidate('/organizations');
        cache.invalidate('/subscriptions');
        return this.mapToResponse(updated[0]);
    }

    // Mettre à jour le logo : adresse publique du fichier dans R2 (null pour le retirer)
    static async updateOrganizationLogo(orgId: string, logoUrl: string | null): Promise<OrganizationResponse> {
        const updated = await db
            .update(organization)
            .set({ logoUrl, updatedAt: new Date() })
            .where(eq(organization.id, orgId))
            .returning();

        if (updated.length === 0) {
            throw new Error('L\'organisation n\'existe pas');
        }

        cache.invalidate('/organizations');
        return this.mapToResponse(updated[0]);
    }

    private static mapToResponse(org: any): OrganizationResponse {
        return {
            id: org.id,
            name: org.name,
            status: org.status,
            email: org.email,
            phone: org.phone,
            address: org.address,
            logoUrl: org.logoUrl || null,
            createdAt: org.createdAt,
            updatedAt: org.updatedAt,
        };
    }

    static async listOrganizations(page: number, limit: number, search?: string, status?: OrganizationStatus): Promise<{ data: OrganizationResponse[]; total: number }> {
        // Les organisations supprimées sont exclues, sauf si on les demande explicitement (statistiques)
        const conditions = [status ? eq(organization.status, status) : ne(organization.status, 'DELETED')];
        if (search) {
            conditions.push(or(
                ilike(organization.name, `%${search}%`),
                ilike(organization.email, `%${search}%`)
            )!);
        }
        const whereCondition = and(...conditions);

        // Récupérer le total
        const totalResult = await db
            .select({ count: count() })
            .from(organization)
            .where(whereCondition);

        const total = totalResult[0]?.count || 0;

        // Appliquer pagination
        const offset = (page - 1) * limit;
        const orgs = await db
            .select()
            .from(organization)
            .where(whereCondition)
            .limit(limit)
            .offset(offset);

        return {
            data: orgs.map((org) => this.mapToResponse(org)),
            total,
        };
    }
}