# Validation de la Phase 1

Résultat : `npm test` → **43 tests, 43 réussis, 0 échec** (PostgreSQL 16 réel,
aucune simulation de base de données).

## Correspondance avec le cahier de tests (section J)

| # | Scénario | Phase 1 | Preuve |
|---|---|---|---|
| 1 | Créer deux établissements indépendants | ✅ | `api.test.ts` § 1 (via l'administration centrale, devises USD et CDF) |
| 2 | Inscrire des élèves dans chaque établissement | ⏳ Phase 2 | — (en Phase 1 : ajout d'utilisateurs dans chaque école, § 2-6) |
| 3 | Enregistrer des paiements différents | ⏳ Phase 3 | — |
| 4 | Rapports distincts | ✅ partiel | journaux d'audit et exports distincts par école ; rapports financiers en Phase 4 |
| 5 | Tenter d'accéder aux données d'une autre école | ✅ | API : 6 routes testées avec l'identifiant de l'autre école, actions sur des identifiants d'utilisateurs/rôles étrangers ; base : `rls.test.ts` |
| 6 | Vérifier que l'accès est refusé | ✅ | 403 `TENANT_ACCESS_DENIED`, 0 ligne visible/modifiée en base, refus journalisé |
| 7-10 | Paiements USD/CDF, conversions, taux historiques | ⏳ Phase 3 | type `currency_code` et devise principale par école déjà en place |
| 11 | Dépense et mise à jour de caisse | ⏳ Phase 4 | — |
| 12 | Paie et écritures comptables | ⏳ Phase 5 | — |
| 13 | Annuler une opération, traçabilité | ✅ partiel | audit en ajout seul (même le propriétaire du schéma ne peut ni modifier ni supprimer) ; contre-écritures en Phase 4 |
| 14 | Doubles soumissions | ⏳ Phase 3 | clés d'idempotence avec les paiements |
| 15 | Interruptions de connexion, synchronisation | ⏳ Phase 8 | — |
| 16 | Restauration d'une sauvegarde | ✅ | `scripts/restore-verify.sh` exécuté (voir `sauvegarde.md`) |

## Tests d'isolation en base (`test/rls.test.ts`, connexion directe `erp_app`)

- le rôle d'exécution n'est ni superutilisateur ni `BYPASSRLS` ;
- sans contexte : aucune ligne visible dans aucune table ;
- école A : ne voit que ses lignes (7 tables vérifiées) ;
- école A : `UPDATE`/`DELETE` sur les lignes de B → 0 ligne touchée ;
- école A : `INSERT` au nom de B → refusé (42501) ;
- liaison d'un rôle de B à une appartenance de A → refusée (clé composite, 23503) ;
- une école ne peut pas changer son statut ;
- périmètre « platform » forgé par un utilisateur sans rôle plateforme → inopérant ;
- colonnes `password_hash` et `mfa_secret_enc` illisibles ;
- `audit_log` : `UPDATE`/`DELETE`/`TRUNCATE` refusés, y compris au propriétaire ;
- `login_attempts` illisible ; sessions d'autrui invisibles.

## Tests de bout en bout (`test/api.test.ts`)

Création des écoles et rôles indépendants · slug en double · utilisateurs
distincts · refus croisé sur toutes les routes · identifiants d'école invalides
ou injectés · actions sur des ressources d'une autre école · audit et export
distincts, sans secrets · journalisation des refus · utilisateur multi-écoles
avec rôles différents et compte existant non modifiable · permissions
granulaires · interdiction de modifier ses propres rôles · anti-escalade
(rôle propriétaire, droits non détenus, désactivation d'un propriétaire par un
directeur) · dernier propriétaire protégé · rôles personnalisés · perte d'accès
immédiate d'un membre désactivé · plateforme interdite aux écoles · MFA
obligatoire, activation, anti-rejeu · accès support motivé, en lecture seule,
par école, audité, révocable · suspension sans perte de données (lecture et
export maintenus) · export plateforme motivé et audité · auditeur en lecture
seule · sessions forgées · CSRF · cookie httpOnly/SameSite · déconnexion ·
changement de mot de passe et révocation · verrouillage et non-énumération ·
erreurs sans détails internes.

## Vérifications manuelles effectuées

- Interface web parcourue avec un navigateur automatisé (connexion directeur,
  utilisateurs, rôles ; connexion super administrateur avec code TOTP, liste et
  fiche des établissements ; page de connexion sur iPhone 13 émulé).
- Images Docker construites et pile `docker compose` démarrée : base initialisée,
  migrations appliquées, API et interface opérationnelles, connexion réussie.
- Sauvegarde puis restauration vérifiée.

## Non vérifié à ce stade

- Le profil `tls` (Caddy / Let's Encrypt) : nécessite un vrai nom de domaine.
- Comportement sur appareils physiques iOS/Android (émulation seulement).
- Tests de charge (centaines d'établissements) et tests d'intrusion externes.
