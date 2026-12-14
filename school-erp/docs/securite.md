# Sécurité

État au terme de la Phase 1. « ✅ » = implémenté et couvert par un test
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
| MFA obligatoire pour certains rôles d'école (propriétaire, comptable) | ⏳ paramètre par école (Phase 4, avec les opérations financières) |

## Autorisations

| Mesure | État |
|---|---|
| Garde globale « refus par défaut » ; chaque route déclare son périmètre et sa permission | ✅ |
| Permissions granulaires : consulter, créer, modifier, valider, annuler, exporter | ✅ (catalogue Phase 1) |
| Personne ne modifie ses propres rôles ni un rôle qu'il détient | ✅ |
| Anti-escalade : on n'attribue que des droits que l'on possède ; rôle propriétaire géré par un propriétaire | ✅ |
| Toujours au moins un propriétaire actif / un super administrateur | ✅ |
| Validation par une personne différente de l'auteur (paiements, dépenses, paie) | ⏳ Phases 3-5 (permission `validate` distincte + contrôle auteur ≠ validateur) |

## Données et journalisation

| Mesure | État |
|---|---|
| Requêtes 100 % paramétrées (aucune concaténation de valeurs dans le SQL) | ✅ |
| Validation stricte des entrées (zod, champs inconnus refusés) | ✅ |
| Erreurs normalisées, aucune trace ni message SQL renvoyé au client | ✅ |
| Journal d'audit en ajout seul, écrit dans la même transaction que l'opération | ✅ |
| Colonnes secrètes (`password_hash`, `mfa_secret_enc`) illisibles par `erp_app` | ✅ |
| Export sans aucun secret | ✅ |
| En-têtes de sécurité (helmet, `X-Frame-Options`, `nosniff`, HSTS via Caddy) | 🔧 |
| HTTPS obligatoire (Caddy + Let's Encrypt) | 🔧 profil `tls` de Docker Compose |
| Stockage objet privé pour documents et logos (URLs signées) | ⏳ Phase 2 (en Phase 1, le logo est une URL https) |
| Chaînage cryptographique du journal d'audit (preuve d'intégrité) | ⏳ |
| Tests d'intrusion externes, analyse de dépendances en CI | ⏳ Phase 8 |

## Secrets à protéger

- `SESSION_SECRET` : sa fuite permet de forger des jetons CSRF (pas des sessions).
- `DATA_ENCRYPTION_KEY` : déchiffre les secrets MFA. **Sauvegardez-la hors du
  serveur** : sans elle, les MFA devront être réinitialisées après restauration.
- Mots de passe `erp_owner` / `erp_app` / `postgres`.

Ne jamais les committer. `.env`, `.env.test` et `.env.docker` sont ignorés par git.
