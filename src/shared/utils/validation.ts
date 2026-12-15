import { z } from 'zod';

// Champs communs des schémas : les longueurs suivent celles des colonnes en base,
// pour qu'une saisie trop longue soit refusée proprement au lieu de faire échouer la requête SQL.

// Email : espaces retirés et minuscules, pour qu'« A@x.com » et « a@x.com » soient le même compte
export const emailField = (message = 'Email invalide') =>
    z.string().trim().toLowerCase().pipe(z.email(message).max(255, 'Email trop long'));

// Mot de passe : 128 caractères au plus (évite d'envoyer des Mo à Argon2)
export const passwordField = (message = 'Le mot de passe doit faire au moins 8 caractères') =>
    z.string().min(8, message).max(128, 'Le mot de passe ne doit pas dépasser 128 caractères');

// Mot de passe saisi pour se connecter ou confirmer une action (pas de règle de longueur minimale)
export const currentPasswordField = (message = 'Le mot de passe est requis') =>
    z.string().min(1, message).max(128, 'Mot de passe incorrect');

// Recherche dans les listes
export const searchField = () => z.string().trim().max(100, 'Recherche trop longue').optional();

// Identifiant dans l'URL (ex. /invoices/:id)
export const uuidParam = z.uuid('Identifiant invalide');
