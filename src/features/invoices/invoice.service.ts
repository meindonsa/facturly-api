import {and, count, desc, eq, ilike, inArray, ne, or} from 'drizzle-orm';
import { db } from '../../config/db.js';
import { invoice, invoiceItem, organization } from '../../db/schema/index.js';
import { cache } from '../../shared/utils/cache.js';
import type {CreateInvoiceRequest, InvoiceResponse, UpdateInvoiceRequest} from './invoice.schema.js';

// Les montants sont des entiers 32 bits en base (FCFA)
export const MAX_INVOICE_AMOUNT = 2_000_000_000;
const assertAmountInRange = (amount: number) => {
    if (amount > MAX_INVOICE_AMOUNT) {
        throw new Error('Le montant total de la facture est trop élevé');
    }
};

export class InvoiceService {
    // Générer le numéro de facture au format FAC-YYYYMMDD-XXXX
    private static generateInvoiceNumber(): string {
        const now = new Date();
        const year = now.getFullYear();
        const month = String(now.getMonth() + 1).padStart(2, '0');
        const day = String(now.getDate()).padStart(2, '0');
        const random = String(Math.floor(Math.random() * 10000)).padStart(4, '0');
        return `FAC-${year}${month}${day}-${random}`;
    }

    // Créer une nouvelle facture avec ses items
    static async createInvoice(req: CreateInvoiceRequest): Promise<InvoiceResponse> {
        const { organizationId, clientName, clientEmail, clientPhone, deliveryAmount, clientAddress, items } = req;

        // Vérifier que l'organisation existe
        const orgs = await db
            .select()
            .from(organization)
            .where(eq(organization.id, organizationId))
            .limit(1);

        if (orgs.length === 0) {
            throw new Error('L\'organisation n\'existe pas');
        }

        // Vérifier que l'organisation est active
        if (orgs[0].status !== 'ACTIVE') {
            throw new Error('L\'organisation n\'est pas active');
        }

        // Calculer le montant total
        const totalProduct = items.reduce((sum, item) => sum + item.quantity, 0); // Nombre total d'items
        const totalProductAmount = items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0); // Montant total des produits
        const totalAmount = totalProductAmount + deliveryAmount;
        assertAmountInRange(totalAmount);

        // Générer le numéro de facture
        const invoiceNumber = this.generateInvoiceNumber();

        // Créer la facture
        const newInvoice = await db
            .insert(invoice)
            .values({
                organizationId,
                number: invoiceNumber,
                status: 'DRAFT',
                clientName,
                clientPhone: clientPhone || null,
                clientEmail: clientEmail || null,
                clientAddress: clientAddress || null,
                totalProduct,
                totalProductAmount,
                deliveryAmount,
                totalAmount,
                issueDate: new Date(),
            })
            .returning();

        const createdInvoice = newInvoice[0];

        // Créer les items
        const itemsToInsert = items.map((item) => ({
            invoiceId: createdInvoice.id,
            description: item.description,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            totalPrice: item.quantity * item.unitPrice,
        }));

        const createdItems = await db
            .insert(invoiceItem)
            .values(itemsToInsert)
            .returning();

        cache.invalidate('/invoices');
        return this.mapToResponse(createdInvoice, createdItems);
    }

    // Mettre à jour une facture (tous les champs)
    static async updateInvoice(
        invoiceId: string,
        req: UpdateInvoiceRequest
    ): Promise<InvoiceResponse> {
        const {
            clientName,
            clientEmail,
            clientPhone,
            clientAddress,
            deliveryAmount,
            items,
            deleteItemIds = []
        } = req;

        // Récupérer la facture
        const invoices = await db
            .select()
            .from(invoice)
            .where(and(eq(invoice.id, invoiceId), ne(invoice.status, 'DELETED')))
            .limit(1);

        if (invoices.length === 0) {
            throw new Error('La facture n\'existe pas');
        }

        const inv = invoices[0];

        // Vérifier que c'est en DRAFT
        if (inv.status !== 'DRAFT') {
            throw new Error('Seules les factures en DRAFT peuvent être modifiées');
        }

        // Les articles modifiés ou retirés doivent appartenir à CETTE facture :
        // sans ce contrôle, un identifiant d'article d'une autre organisation serait accepté
        const ownItems = await db
            .select({ id: invoiceItem.id })
            .from(invoiceItem)
            .where(eq(invoiceItem.invoiceId, invoiceId));
        const ownIds = new Set(ownItems.map((i) => i.id));
        const foreign = [...deleteItemIds, ...items.flatMap((i) => (i.id ? [i.id] : []))].filter((id) => !ownIds.has(id));
        if (foreign.length > 0) {
            throw new Error('Un article ne fait pas partie de cette facture');
        }
        for (const item of items) assertAmountInRange(item.quantity * item.unitPrice);

        // Tout ou rien : un montant trop élevé annule aussi les changements d'articles
        const { updated, updatedItems } = await db.transaction(async (tx) => {
            // Retirer les articles demandés (seulement ceux de cette facture)
            if (deleteItemIds.length > 0) {
                await tx
                    .delete(invoiceItem)
                    .where(and(eq(invoiceItem.invoiceId, invoiceId), inArray(invoiceItem.id, deleteItemIds)));
            }

            // Ajouter ou mettre à jour les articles
            for (const item of items) {
                const values = {
                    description: item.description,
                    quantity: item.quantity,
                    unitPrice: item.unitPrice,
                    totalPrice: item.quantity * item.unitPrice,
                };
                if (item.id) {
                    await tx
                        .update(invoiceItem)
                        .set(values)
                        .where(and(eq(invoiceItem.id, item.id), eq(invoiceItem.invoiceId, invoiceId)));
                } else {
                    await tx.insert(invoiceItem).values({ invoiceId, ...values });
                }
            }

            // Récupérer tous les items mis à jour
            const updatedItems = await tx
                .select()
                .from(invoiceItem)
                .where(eq(invoiceItem.invoiceId, invoiceId));

            // Recalculer les montants
            const totalProduct = updatedItems.reduce((sum, item) => sum + item.quantity, 0);
            const totalProductAmount = updatedItems.reduce((sum, item) => sum + item.totalPrice, 0);
            const newDeliveryAmount = deliveryAmount !== undefined ? deliveryAmount : inv.deliveryAmount;
            const totalAmount = totalProductAmount + newDeliveryAmount;
            assertAmountInRange(totalAmount);

            // Mettre à jour les infos de la facture
            const updates: Record<string, any> = {
                totalProduct,
                totalProductAmount,
                deliveryAmount: newDeliveryAmount,
                totalAmount,
                updatedAt: new Date(),
            };

            // Ajouter les champs optionnels s'ils sont fournis
            if (clientName !== undefined) updates.clientName = clientName;
            if (clientPhone !== undefined) updates.clientPhone = clientPhone || null;
            if (clientEmail !== undefined) updates.clientEmail = clientEmail || null;
            if (clientAddress !== undefined) updates.clientAddress = clientAddress || null;

            const updated = await tx
                .update(invoice)
                .set(updates)
                .where(eq(invoice.id, invoiceId))
                .returning();

            return { updated, updatedItems };
        });

        cache.invalidate('/invoices');
        return this.mapToResponse(updated[0], updatedItems);
    }

    // Mapper une facture et ses items vers une réponse typée
    private static mapToResponse(inv: any, items: any[]): InvoiceResponse {
        return {
            id: inv.id,
            organizationId: inv.organizationId,
            number: inv.number,
            status: inv.status,
            clientName: inv.clientName,
            clientPhone: inv.clientPhone,
            clientEmail: inv.clientEmail,
            clientAddress: inv.clientAddress,
            totalProduct: inv.totalProduct, // ✅ Ajouter
            totalProductAmount: inv.totalProductAmount, // ✅ Ajouter
            deliveryAmount: inv.deliveryAmount, // ✅ Ajouter
            totalAmount: inv.totalAmount,
            issueDate: inv.issueDate,
            paidAt: inv.paidAt,
            items: items.map((item) => ({
                id: item.id,
                invoiceId: item.invoiceId,
                description: item.description,
                quantity: item.quantity,
                unitPrice: item.unitPrice,
                totalPrice: item.totalPrice,
                createdAt: item.createdAt,
            })),
            createdAt: inv.createdAt,
            updatedAt: inv.updatedAt,
        };
    }

    static async markAsPaid(invoiceId: string): Promise<InvoiceResponse> {
        // Récupérer la facture
        const invoices = await db
            .select()
            .from(invoice)
            .where(and(eq(invoice.id, invoiceId), ne(invoice.status, 'DELETED')))
            .limit(1);

        if (invoices.length === 0) {
            throw new Error('La facture n\'existe pas');
        }

        const inv = invoices[0];

        // Vérifier que ce n'est pas déjà payée
        if (inv.status === 'PAID') {
            throw new Error('Cette facture est déjà payée');
        }

        // Vérifier que ce n'est pas annulée
        if (inv.status === 'CANCELLED') {
            throw new Error('Une facture annulée ne peut pas être payée');
        }

        // Mettre à jour le statut et la date de paiement
        const updated = await db
            .update(invoice)
            .set({
                status: 'PAID' as any,
                paidAt: new Date(),
                updatedAt: new Date(),
            })
            .where(eq(invoice.id, invoiceId))
            .returning();

        // Récupérer les items
        const items = await db
            .select()
            .from(invoiceItem)
            .where(eq(invoiceItem.invoiceId, invoiceId));

        cache.invalidate('/invoices');
        return this.mapToResponse(updated[0], items);
    }

    // Annuler une facture
    static async cancel(invoiceId: string): Promise<InvoiceResponse> {
        // Récupérer la facture
        const invoices = await db
            .select()
            .from(invoice)
            .where(and(eq(invoice.id, invoiceId), ne(invoice.status, 'DELETED')))
            .limit(1);

        if (invoices.length === 0) {
            throw new Error('La facture n\'existe pas');
        }

        const inv = invoices[0];

        // Vérifier que ce n'est pas déjà payée
        if (inv.status === 'PAID') {
            throw new Error('Une facture payée ne peut pas être annulée');
        }

        // Vérifier que ce n'est pas déjà annulée
        if (inv.status === 'CANCELLED') {
            throw new Error('Cette facture est déjà annulée');
        }

        // Mettre à jour le statut
        const updated = await db
            .update(invoice)
            .set({
                status: 'CANCELLED' as any,
                updatedAt: new Date(),
            })
            .where(eq(invoice.id, invoiceId))
            .returning();

        // Récupérer les items
        const items = await db
            .select()
            .from(invoiceItem)
            .where(eq(invoiceItem.invoiceId, invoiceId));

        cache.invalidate('/invoices');
        return this.mapToResponse(updated[0], items);
    }

    // Récupérer une facture par ID
    static async getInvoice(invoiceId: string): Promise<InvoiceResponse | null> {
        const invoices = await db
            .select()
            .from(invoice)
            .where(and(eq(invoice.id, invoiceId), ne(invoice.status, 'DELETED')))
            .limit(1);

        if (invoices.length === 0) {
            return null;
        }

        const items = await db
            .select()
            .from(invoiceItem)
            .where(eq(invoiceItem.invoiceId, invoiceId));

        return this.mapToResponse(invoices[0], items);
    }

    static async listInvoices(
        page: number,
        limit: number,
        organizationId: string | null, // null pour admin sans filtre org
        search?: string,
        status?: string,
        filterOrgId?: string // Pour les admins qui filtrent une org spécifique
    ): Promise<{ data: InvoiceResponse[]; total: number }> {
        // Construire les conditions WHERE
        // Les factures supprimées ne sont jamais listées
        const conditions: any[] = [ne(invoice.status, 'DELETED')];

        // Filtrer par organisation (sauf pour les admins sans restriction)
        if (organizationId) {
            // C'est un USER, filtrer par son organisation
            conditions.push(eq(invoice.organizationId, organizationId));
        } else if (filterOrgId) {
            // C'est un ADMIN qui demande les invoices d'une org spécifique
            conditions.push(eq(invoice.organizationId, filterOrgId));
        }
        // Sinon c'est un ADMIN sans filtre d'org, on retourne tous les invoices

        // Recherche par numéro ou nom client
        if (search) {
            conditions.push(
                or(
                    ilike(invoice.number, `%${search}%`),
                    ilike(invoice.clientName, `%${search}%`)
                )
            );
        }

        // Filtrer par statut
        if (status) {
            conditions.push(eq(invoice.status, status as any));
        }

        const whereCondition = conditions.length > 0 ? and(...conditions) : undefined;

        // Récupérer le total
        const totalResult = await db
            .select({ count: count() })
            .from(invoice)
            .where(whereCondition);

        const total = totalResult[0]?.count || 0;

        // Appliquer pagination
        const offset = (page - 1) * limit;
        const invoices = await db
            .select()
            .from(invoice)
            .where(whereCondition)
            .orderBy(desc(invoice.createdAt), desc(invoice.number)) // Plus récentes d'abord
            .limit(limit)
            .offset(offset);

        // Récupérer les items pour chaque facture
        const data: InvoiceResponse[] = [];
        for (const inv of invoices) {
            const items = await db
                .select()
                .from(invoiceItem)
                .where(eq(invoiceItem.invoiceId, inv.id));
            data.push(this.mapToResponse(inv, items));
        }

        return { data, total };
    }

    // Supprimer (logiquement) une facture : seulement DRAFT ou CANCELLED
    static async deleteInvoice(invoiceId: string): Promise<void> {
        // Récupérer la facture
        const invoices = await db
            .select()
            .from(invoice)
            .where(and(eq(invoice.id, invoiceId), ne(invoice.status, 'DELETED')))
            .limit(1);

        if (invoices.length === 0) {
            throw new Error('La facture n\'existe pas');
        }

        const inv = invoices[0];

        // Vérifier que le statut permet la suppression
        if (inv.status !== 'DRAFT' && inv.status !== 'CANCELLED') {
            throw new Error('Seules les factures en DRAFT ou CANCELLED peuvent être supprimées');
        }

        // Suppression logique : la facture et ses articles restent en base pour les statistiques
        await db
            .update(invoice)
            .set({ status: 'DELETED', updatedAt: new Date() })
            .where(eq(invoice.id, invoiceId));
        cache.invalidate('/invoices');
    }
}