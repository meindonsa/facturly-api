# SECURITY
Ce qui est en place côté sécurité (mis à jour après l'audit du 13/12/2026).

## Authentification et sessions
- JWT HS256 : access token 15 min, refresh token 30 jours (une ligne `refresh_token` par session).
- Rotation du refresh token à chaque `POST /auth/refresh` : le client doit enregistrer le nouveau.
  L'ancien reste accepté 2 minutes (onglets simultanés) ; réutilisé plus tard, il ferme la session.
- Jetons (refresh, liens de réinitialisation) stockés en SHA-256, jamais en clair.
- Mots de passe en Argon2id (64 Mo) ; au plus 2 calculs en parallèle, file de 50, sinon 503.
- Connexion d'un email inconnu : même calcul qu'un vrai compte (pas d'indice au temps de réponse).
- Emails en minuscules ; la recherche par email ignore la casse.
- MFA : 5 essais par vérification, comptés en une seule requête (pas de contournement en parallèle) ;
  3 renvois du code par email au plus. Secret App Authenticator chiffré en base (AES-256-GCM,
  `TOTP_ENCRYPTION_KEY` ou à défaut dérivé de `JWT_ACCESS_SECRET` : ne plus changer cette clé).
- Retirer ou remplacer l'App Authenticator exige le mot de passe.

## Limites
- Par IP (`CF-Connecting-IP` / `True-Client-IP` posés par Cloudflare sur Render, sinon dernière valeur
  de `X-Forwarded-For`) : 10/min sur `/auth/*`, `/me/password` et `/me/mfa/totp/remove`, 60/min ailleurs.
- Par compte : 10 connexions par 15 min, 3 emails « mot de passe oublié » par heure.
- Corps de requête : 100 Ko (logo : 1 Mo). Facture : 200 articles, montant total ≤ 2 000 000 000 FCFA.
- Longueurs des champs alignées sur les colonnes de la base.

## Autorisations
- Rôles ADMIN / OWNER / COLLABORATOR relus en base à chaque requête (cache 5 min vidé à chaque changement).
- Chaque route vérifie l'organisation ; les articles d'une facture sont modifiés seulement s'ils lui appartiennent.
- Logo : envoi de fichier uniquement (contenu vérifié), suppression limitée au dossier `logos/<organisation>/`.

## Réponses et journal
- Erreurs techniques (SQL…) jamais renvoyées au client : « Erreur serveur interne », détail dans les logs.
- En-têtes de sécurité (`secureHeaders` de Hono), CORS en liste blanche.
- Journal en base : erreurs des utilisateurs connectés et des routes de connexion uniquement.
- Injection SQL : toutes les requêtes passent par Drizzle avec paramètres ; ne jamais utiliser `sql.raw`.
