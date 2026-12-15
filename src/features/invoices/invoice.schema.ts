import { z } from 'zod';
import { emailField, searchField } from '../../shared/utils/validation.js';

// Limites : une facture tient sur quelques pages, et le total reste un entier 32 bits en base
const MAX_ITEMS = 200;
const MAX_QUANTITY = 1_000_000;
const MAX_UNIT_PRICE = 1_000_000_000; // FCFA

// Créer un item de facture
export const createInvoiceItemSchema = z.object({
    description: z.string().trim().min(1, 'La description est requise').max(500, 'Description trop longue (500 caractères au plus)'),
    quantity: z.number().int().positive('La quantité doit être positive').max(MAX_QUANTITY, 'Quantité trop élevée'),
    unitPrice: z.number().int().nonnegative('Le prix unitaire doit être positif').max(MAX_UNIT_PRICE, 'Prix unitaire trop élevé'), // FCFA
});

export type CreateInvoiceItemRequest = z.infer<typeof createInvoiceItemSchema>;

// Créer une facture
export const createInvoiceSchema = z.object({
    organizationId: z.uuid('ID d\'organisation invalide'),
    clientName: z.string().trim().min(1, 'Le nom du client est requis').max(255),
    clientEmail: emailField().optional(),
    deliveryAmount: z.number().int().nonnegative('Les frais de livraison doivent être positifs').max(MAX_UNIT_PRICE, 'Frais de livraison trop élevés').default(0),
    clientPhone: z.string().trim().max(255).optional(),
    clientAddress: z.string().trim().max(500).optional(),
    items: z.array(createInvoiceItemSchema).min(1, 'Au moins un item est requis').max(MAX_ITEMS, `${MAX_ITEMS} articles au plus par facture`),
});

export type CreateInvoiceRequest = z.infer<typeof createInvoiceSchema>;

// Réponse item
export const invoiceItemResponseSchema = z.object({
    id: z.uuid(),
    invoiceId: z.uuid(),
    description: z.string(),
    quantity: z.number(),
    unitPrice: z.number(),
    totalPrice: z.number(),
    createdAt: z.date(),
});

export type InvoiceItemResponse = z.infer<typeof invoiceItemResponseSchema>;

// Réponse facture
export const invoiceResponseSchema = z.object({
    id: z.uuid(),
    organizationId: z.uuid(),
    number: z.string(),
    status: z.enum(['DRAFT', 'PAID', 'CANCELLED', 'DELETED']),
    clientName: z.string(),
    clientEmail: z.email().nullable(),
    clientAddress: z.string().nullable(),
    clientPhone: z.string().nullable(),
    totalProduct: z.number(), // ✅ Ajouter
    totalProductAmount: z.number(), // ✅ Ajouter
    deliveryAmount: z.number(), // ✅ Ajouter
    totalAmount: z.number(),
    issueDate: z.date(),
    paidAt: z.date().nullable(),
    items: z.array(invoiceItemResponseSchema),
    createdAt: z.date(),
    updatedAt: z.date(),
});

export type InvoiceResponse = z.infer<typeof invoiceResponseSchema>;

// Mettre à jour un item (avec ou sans ID)
export const updateInvoiceItemSchema = z.object({
    id: z.uuid().optional(), // Si présent = mise à jour, sinon = création
    description: z.string().trim().min(1, 'La description est requise').max(500, 'Description trop longue (500 caractères au plus)'),
    quantity: z.number().int().positive('La quantité doit être positive').max(MAX_QUANTITY, 'Quantité trop élevée'),
    unitPrice: z.number().int().nonnegative('Le prix unitaire doit être positif').max(MAX_UNIT_PRICE, 'Prix unitaire trop élevé'),
});

export type UpdateInvoiceItemRequest = z.infer<typeof updateInvoiceItemSchema>;

// Mettre à jour une facture (items + montant livraison)
export const updateInvoiceSchema = z.object({
    clientName: z.string().trim().min(1, 'Le nom du client est requis').max(255).optional(),
    clientEmail: emailField().optional(),
    clientPhone: z.string().trim().max(255).optional(),
    clientAddress: z.string().trim().max(500).optional(),
    deliveryAmount: z.number().int().nonnegative('Les frais de livraison doivent être positifs').max(MAX_UNIT_PRICE, 'Frais de livraison trop élevés').optional(),
    items: z.array(updateInvoiceItemSchema).min(1, 'Au moins un item est requis').max(MAX_ITEMS, `${MAX_ITEMS} articles au plus par facture`),
    deleteItemIds: z.array(z.uuid()).max(MAX_ITEMS).optional().default([]), // IDs des items à supprimer
});

export type UpdateInvoiceRequest = z.infer<typeof updateInvoiceSchema>;


// Marquer comme payée
export const markInvoiceAsPaidSchema = z.object({
    // Vide, juste pour confirmer l'action
});

export type MarkInvoiceAsPaidRequest = z.infer<typeof markInvoiceAsPaidSchema>;

// Annuler une facture
export const cancelInvoiceSchema = z.object({
    // Vide, juste pour confirmer l'action
});

export type CancelInvoiceRequest = z.infer<typeof cancelInvoiceSchema>;


// Query parameters pour la liste
export const listInvoicesQuerySchema = z.object({
    page: z.coerce.number().default(1).pipe(z.number().int().positive()),
    limit: z.coerce.number().default(10).pipe(z.number().int().positive().max(100)),
    search: searchField(), // Recherche par numéro ou nom client
    status: z.enum(['DRAFT', 'PAID', 'CANCELLED']).optional(), // Filtrer par statut
    organizationId: z.uuid().optional(), // Pour les admins (récupérer les invoices d'une org spécifique)
});

export type ListInvoicesQuery = z.infer<typeof listInvoicesQuerySchema>;

// Réponse paginée
export const paginatedInvoicesSchema = z.object({
    data: z.array(invoiceResponseSchema),
    pagination: z.object({
        page: z.number(),
        limit: z.number(),
        total: z.number(),
        totalPages: z.number(),
    }),
});

export type PaginatedInvoicesResponse = z.infer<typeof paginatedInvoicesSchema>;