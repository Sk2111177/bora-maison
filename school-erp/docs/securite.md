# Sécurité

État au terme de la Phase 8. « ✅ » = implémenté et couvert par un test
automatisé ; « 🔧 » = implémenté, à valider en exploitation ; « ⏳ » = prévu.

## Isolation des établissements

| Mesure | État |
|---|---|
| RLS PostgreSQL sur toutes les tables d'école, rôle d'exécution sans `BYPASSRLS` | ✅ `rls.test.ts` |
| Contexte d'école vérifié côté serveur à chaque requête (appartenance lue en base) | ✅ `api.test.ts` |
| `X-Tenant-Id` du frontend jamais considéré comme une preuve | ✅ |
| Clés étrangères composites interdisant les liens inter-écoles | ✅ |
| Une école ne peut pas modifier son propre statut d'abonnement | ✅ |
| Refus d'accès croisé journalisés (`access.tenant_denied`) | ✅ |
| Accès plateforme aux données d'une école : uniquement via accès support motivé, limité (≤ 4 h), lecture seule, audité et visible par l'école | ✅ |

## Authentification et sessions

| Mesure | État |
|---|---|
| Mots de passe : scrypt (N=2¹⁵, r=8, sel 16 octets), comparaison à temps constant | ✅ |
| Politique : ≥ 10 caractères, 3 types de caractères | ✅ |
| Temps de réponse égalisé si le compte n'existe pas (pas d'énumération) | ✅ |
| Verrouillage du compte après 5 échecs (15 min), limite par IP (30 / 15 min) | ✅ |
| Limitation de débit globale par IP (600 req/min, configurable) | 🔧 mémoire locale ; Redis si plusieurs instances |
| Jeton de session opaque 256 bits, seul son SHA-256 est stocké | ✅ |
| Cookie `httpOnly`, `SameSite=Lax`, `Secure` en production, expiration 12 h | ✅ |
| Protection CSRF (en-tête HMAC lié à la session) + contrôle d'origine | ✅ |
| Révocation : déconnexion, changement de mot de passe (autres sessions), liste et fermeture des sessions | ✅ |
| MFA TOTP (RFC 6238), secret chiffré AES-256-GCM, anti-rejeu | ✅ |
| MFA obligatoire pour toute l'administration centrale | ✅ |
| MFA obligatoire par école pour les comptes ayant des droits sensibles (finances, comptabilité, trésorerie, paie, RH, taux, utilisateurs, rôles, profil, données, toute validation ou annulation) — paramètre « Sécurité » de l'école, activable seulement par un responsable ayant lui-même la MFA ; sans MFA, ces comptes sont bloqués (`SCHOOL_MFA_REQUIRED`) jusqu'à l'activation | ✅ `security.test.ts` |

## Autorisations

| Mesure | État |
|---|---|
| Garde globale « refus par défaut » ; chaque route déclare son périmètre et sa permission | ✅ |
| Permissions granulaires : consulter, créer, modifier, valider, annuler, exporter | ✅ (catalogue Phase 1) |
| Personne ne modifie ses propres rôles ni un rôle qu'il détient | ✅ |
| Anti-escalade : on n'attribue que des droits que l'on possède ; rôle propriétaire géré par un propriétaire | ✅ |
| Toujours au moins un propriétaire actif / un super administrateur | ✅ |
| Validation / annulation par une personne différente de l'auteur (dépenses, paie, écritures, stocks, inventaires…) | ✅ (`SELF_VALIDATE_FORBIDDEN`, `SELF_CANCEL_FORBIDDEN`, `SELF_REVERSAL_FORBIDDEN`) |

## Données et journalisation

| Mesure | État |
|---|---|
| Requêtes 100 % paramétrées (aucune concaténation de valeurs dans le SQL) | ✅ |
| Validation stricte des entrées (zod, champs inconnus refusés) | ✅ |
| Erreurs normalisées, aucune trace ni message SQL renvoyé au client | ✅ |
| Journal d'audit en ajout seul, écrit dans la même transaction que l'opération | ✅ |
| Colonnes secrètes (`password_hash`, `mfa_secret_enc`) illisibles par `erp_app` | ✅ |
| Export sans aucun secret | ✅ |
| En-têtes de sécurité API (helmet, `X-Frame-Options`, `nosniff`, HSTS, `Cache-Control: no-store`) | ✅ `security.test.ts` |
| Politique CSP de l'interface (`default-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'`, `connect-src 'self'`) | 🔧 `script-src` autorise encore `'unsafe-inline'` (scripts d'amorçage Next.js) |
| Démarrage refusé en production si `SESSION_SECRET` / `DATA_ENCRYPTION_KEY` contiennent « change-me » ou si `ALLOWED_ORIGINS` est vide | ✅ |
| Redirection après connexion limitée aux chemins internes (pas de redirection ouverte) | ✅ |
| HTTPS obligatoire (Caddy + Let's Encrypt) | 🔧 profil `tls` de Docker Compose |
| Stockage objet privé pour documents et logos (URLs signées) | ⏳ non réalisé : le logo reste une URL https, aucun document n'est téléversé |
| Chaînage cryptographique du journal d'audit (preuve d'intégrité) | ⏳ |
| Tests de sécurité automatisés : injection SQL, accès direct par identifiant (IDOR) inter-écoles, affectation de masse, CSRF, cookies falsifiés ou révoqués, origine refusée, limitation de débit, corps trop gros / JSON invalide sans fuite d'information | ✅ `security.test.ts` |
| Analyse des dépendances (`npm audit --omit=dev --audit-level=high`) en CI | ✅ workflow GitHub (0 vulnérabilité au moment de la livraison) |
| Test d'intrusion par un tiers indépendant | ⏳ **non réalisé** — recommandé avant la mise en production |

## Hors ligne (PWA)

| Mesure | État |
|---|---|
| Le service worker ne met jamais en cache `/api/*` (aucune donnée métier dans le cache HTTP) | ✅ `e2e-offline.mjs` |
| Données hors ligne chiffrées (AES-GCM 256, clé non exportable par utilisateur, données liées à l'utilisateur) | ✅ vérifié : aucun nom ni matricule en clair dans IndexedDB |
| Données préparées minimales : élèves inscrits sans montants, articles sans quantités ; préparation journalisée (`school.offline.prepared`) | ✅ |
| Effacement des données hors ligne et de la clé à la déconnexion (avertissement s'il reste des opérations non envoyées) | ✅ |
| Opération hors ligne jamais considérée comme encaissée avant confirmation du serveur ; le serveur revérifie droits, reste à payer et stock | ✅ |
| Doubles soumissions : référence client unique + verrou transactionnel ; renvois multiples simultanés → un seul enregistrement | ✅ |
| Date de saisie déclarée par l'appareil bornée (≤ 7 jours, pas dans le futur) et immuable | ✅ |

## Secrets à protéger

- `SESSION_SECRET` : sa fuite permet de forger des jetons CSRF (pas des sessions).
- `DATA_ENCRYPTION_KEY` : déchiffre les secrets MFA. **Sauvegardez-la hors du
  serveur** : sans elle, les MFA devront être réinitialisées après restauration.
- Mots de passe `erp_owner` / `erp_app` / `postgres`.

Ne jamais les committer. `.env`, `.env.test` et `.env.docker` sont ignorés par git.
