# Architecture technique

## Vue d'ensemble

```mermaid
flowchart LR
  B[Navigateur / PWA<br/>ordinateur, iPhone, Android] -- HTTPS --> C[Caddy<br/>TLS automatique]
  C --> W[Next.js<br/>interface + relais /api/*]
  W -- HTTP interne --> A[API NestJS<br/>monolithe modulaire]
  A -- rôle erp_app<br/>NOBYPASSRLS --> P[(PostgreSQL 16<br/>Row-Level Security)]
  M[migrate / seed<br/>rôle erp_owner] --> P
  S[backup.sh] -- pg_dump --> F[(Sauvegardes<br/>+ copie hors site)]
```

- **Monolithe modulaire** : une seule API, découpée en modules (`auth`, `tenant`,
  `platform`, puis `students`, `finance`, `accounting`… dans les phases suivantes).
  Pas de microservices tant que le besoin n'est pas démontré.
- **Même origine** : le navigateur ne parle qu'au serveur Next.js, qui relaie
  `/api/*` vers l'API. Le cookie de session est donc *first-party*, `httpOnly`,
  `SameSite=Lax`, sans CORS.
- **Redis** : non utilisé en Phase 1 (le limiteur de débit est en mémoire, la
  limitation des tentatives de connexion est en base). Il sera introduit quand
  l'API tournera sur plusieurs instances ou pour les tâches asynchrones
  (notifications, rapports lourds).

## Multi-tenancy

### Principe

1. Toute table propre à une école porte `tenant_id NOT NULL`.
2. La RLS est activée sur ces tables ; la politique compare `tenant_id` à
   `app_tenant_id()`, une variable de transaction posée par l'API.
3. L'API pose cette variable **seulement après avoir lu en base** une
   appartenance active (`memberships`) de l'utilisateur à cette école. L'en-tête
   `X-Tenant-Id` envoyé par le navigateur n'est qu'une *intention*, jamais une
   preuve.
4. L'API se connecte avec `erp_app`, un rôle **sans** `BYPASSRLS` ni
   superutilisateur : même un bug applicatif ne peut pas lire les données d'une
   autre école.
5. Les références internes à une école utilisent des **clés étrangères
   composites** `(id, tenant_id)` : impossible de rattacher le rôle d'une école B
   à un utilisateur de l'école A, même avec un `tenant_id` correct.

### Contexte d'une requête

```
Requête  ──►  AccessGuard (global, refus par défaut)
              1. cookie erp_sid → SHA-256 → auth_resolve_session()
              2. écriture ? → vérifie X-CSRF-Token (HMAC de l'id de session)
              3. périmètre tenant : SELECT memberships WHERE tenant_id=$1 AND user_id=app_user_id()
                   (ou accès support valide → lecture seule, chaque lecture auditée)
                 périmètre platform : rôle plateforme réel + MFA vérifiée
              4. charge les permissions effectives depuis la base
              5. compare à @RequirePermission(...)
          ──►  Service : db.tx(ctx, ...)
              BEGIN;
              SELECT set_config('app.user_id', …, true),
                     set_config('app.tenant_id', …, true),
                     set_config('app.scope', …, true);   -- SET LOCAL : effacé au COMMIT
              … requêtes paramétrées …
              INSERT INTO audit_log …                    -- même transaction
              COMMIT;
```

Le contexte est **local à la transaction** : il ne peut pas « fuir » vers une
autre requête qui réutiliserait la même connexion du pool.

### Administration centrale

- `app_is_platform()` n'est vrai que si l'API a ouvert le périmètre plateforme
  **et** que l'utilisateur possède réellement un rôle plateforme en base.
- La plateforme gère la table `tenants` (création, statut). Elle n'a **aucun
  accès implicite** aux données internes des écoles : pour les consulter, un
  membre de l'équipe ouvre un *accès support* (motif obligatoire, 4 h maximum,
  lecture seule), enregistré dans le journal de l'école.
- Seuls les changements de `status`, `status_reason`, `trial_ends_at` et `slug`
  sont réservés à la plateforme (déclencheur `tenants_guard`).

### Fonctions `SECURITY DEFINER` (contournements volontaires et bornés)

| Fonction | Raison |
|---|---|
| `auth_get_credentials_by_email` | vérifier un mot de passe avant tout contexte |
| `auth_get_own_credentials` | secrets de l'utilisateur courant uniquement |
| `auth_record_login`, `auth_recent_failures` | compteur d'échecs, verrouillage, limitation |
| `auth_consume_totp_step` | anti-rejeu des codes TOTP |
| `auth_resolve_session` | retrouver une session par l'empreinte de son jeton |
| `audit_auth_event` | journaliser les événements de connexion |
| `app_find_or_create_user` | rattacher un compte global existant sans le modifier |
| `app_is_platform` | lire `platform_user_roles` sans récursion de politique |

## Schéma de la base (Phase 1)

```mermaid
erDiagram
  tenants ||--o{ memberships : "a"
  users ||--o{ memberships : "appartient"
  tenants ||--o{ roles : "définit"
  roles ||--o{ role_permissions : ""
  permissions ||--o{ role_permissions : ""
  memberships ||--o{ membership_roles : ""
  roles ||--o{ membership_roles : ""
  users ||--o{ platform_user_roles : ""
  role_templates ||--o{ platform_user_roles : ""
  role_templates ||--o{ role_template_permissions : ""
  permissions ||--o{ role_template_permissions : ""
  users ||--o{ sessions : ""
  tenants ||--o{ support_sessions : ""
  tenants ||--o{ audit_log : ""

  tenants { uuid id PK; citext slug UK; text name; currency_code base_currency; tenant_status status; timestamptz trial_ends_at }
  users { uuid id PK; citext email UK; text full_name; text password_hash "illisible par erp_app"; text mfa_secret_enc "AES-256-GCM"; bool mfa_enabled }
  memberships { uuid id PK; uuid tenant_id FK; uuid user_id FK; text status "active|disabled" }
  roles { uuid id PK; uuid tenant_id FK; text code; bool is_system }
  role_permissions { uuid tenant_id; uuid role_id "FK (role_id, tenant_id)"; text permission_code FK }
  membership_roles { uuid tenant_id; uuid membership_id "FK composite"; uuid role_id "FK composite" }
  permissions { text code PK; text scope "school|platform"; text action }
  sessions { uuid id PK; uuid user_id FK; bytea token_hash UK; bool mfa_verified; timestamptz expires_at }
  support_sessions { uuid id PK; uuid tenant_id FK; uuid platform_user_id FK; text reason; timestamptz expires_at }
  audit_log { bigint id PK; uuid tenant_id; uuid actor_user_id; text scope; text action; text reason; jsonb details }
```

| Table | Propre à une école | RLS | Notes |
|---|---|---|---|
| `tenants` | — | ✅ | école courante, écoles dont on est membre, ou plateforme |
| `users` | identité globale | ✅ | soi-même, membres de l'école courante, plateforme ; colonnes secrètes non accordées |
| `memberships`, `roles`, `role_permissions`, `membership_roles` | ✅ | ✅ | `tenant_id = app_tenant_id()` |
| `sessions` | — | ✅ | ses propres sessions uniquement |
| `support_sessions` | ✅ | ✅ | visible par l'école concernée |
| `audit_log` | ✅ / global | ✅ | ajout seul (déclencheurs bloquant UPDATE/DELETE/TRUNCATE, même pour le propriétaire) |
| `login_attempts` | — | ✅ sans politique | inaccessible à `erp_app` ; via fonctions uniquement |
| `permissions`, `role_templates`, `role_template_permissions` | catalogue | — | lecture seule pour `erp_app` |

Types : `currency_code` = `USD | CDF` ; `tenant_status` = `trial | active |
past_due | suspended | expired | cancelled`.

## Schéma de la base (Phase 2 — scolarité, migrations `0003_academics.sql` et `0004_sections_divisions.sql`)

```mermaid
erDiagram
  academic_years ||--o{ classes : "contient"
  levels ||--o{ classes : "niveau"
  sections ||--o{ classes : "section (facultative)"
  classes ||--o{ enrollments : "accueille"
  academic_years ||--o{ enrollments : ""
  students ||--o{ enrollments : "parcours"
  enrollments ||--o{ enrollment_events : "historique"
  students ||--o{ student_guardians : ""
  guardians ||--o{ student_guardians : ""

  academic_years { uuid id PK; text name UK; date starts_on; date ends_on; text status "planned|open|closed"; bool is_current }
  levels { uuid id PK; text code UK; text name; text cycle; int sort_order }
  sections { uuid id PK; text code UK; text name; bool is_active }
  classes { uuid id PK; uuid academic_year_id "FK composite"; uuid level_id "FK composite"; uuid section_id "FK composite"; text division "A…ZZ"; text name; int capacity; uuid homeroom_membership_id }
  students { uuid id PK; text matricule UK; text last_name; text post_name; text first_name; char gender; date birth_date; text status; uuid client_ref UK }
  guardians { uuid id PK; text full_name; text phone; uuid user_id "compte de l'espace parent" }
  student_guardians { uuid student_id; uuid guardian_id; text relationship; bool is_primary }
  enrollments { uuid id PK; uuid student_id; uuid academic_year_id; uuid class_id "FK (class, année, école)"; text kind; text status; date enrolled_on; date left_on; text leave_reason; uuid client_ref UK }
  enrollment_events { bigint id PK; uuid enrollment_id; text event; uuid from_class_id; uuid to_class_id; text reason }
```

Toutes ces tables ont `tenant_id`, la RLS `tenant_id = app_tenant_id()` et des
clés étrangères composites incluant `tenant_id`. Règles garanties **par la base**
(pas seulement par l'API) :

| Règle | Mécanisme |
|---|---|
| Deux années d'une école ne se chevauchent pas | contrainte d'exclusion GiST sur `daterange` |
| Une seule année en cours ; une année clôturée n'est pas « en cours » | index unique partiel + `CHECK` |
| L'année d'une inscription est celle de sa classe | FK `(class_id, academic_year_id, tenant_id)` → `classes` |
| Une seule inscription non annulée par élève et par année | index unique partiel `enrollments_one_per_year` |
| Rien ne s'écrit dans une année clôturée (classes, inscriptions) | déclencheur `guard_closed_year` (→ 409 `YEAR_CLOSED`) |
| Une inscription ne change ni d'élève ni d'année | déclencheurs |
| Départ / annulation : motif obligatoire, date de départ ≥ date d'inscription | `CHECK` |
| Historique des inscriptions non modifiable | déclencheur `append_only` sur `enrollment_events` |
| Pas de suppression d'élève, de classe ni d'inscription | `DELETE` non accordé à `erp_app` |
| Pas deux fois la même lettre pour un niveau + section dans une année | index unique `classes_division_unique` (migration `0004`) |
| Matricule séquentiel propre à chaque école | `tenant_counters` + `app_next_counter()` sous RLS |

Concurrence et doubles soumissions : la classe est verrouillée (`SELECT … FOR
UPDATE`) pendant une inscription, ce qui empêche de dépasser la capacité ; une
`client_ref` (UUID généré par le navigateur pour chaque formulaire) associée à
un verrou consultatif transactionnel garantit qu'un renvoi rejoue la première
création au lieu d'en créer une seconde.

## Schéma de la base (Phase 3 — finances, migration `0005_fees_payments.sql`)

| Table | Rôle | Modifiable ? |
|---|---|---|
| `exchange_rates` | taux USD→CDF datés, avec source et auteur | **ajout seul** (déclencheur `append_only`, pas de droit `UPDATE`) |
| `fee_types` | types de frais (inscription, minerval…) | nom, ordre, activation |
| `fee_schedules` | tarif d'une année : type, niveau et/ou section facultatifs, montant, devise, échéance | libellé, montant, échéance, activation (année non clôturée) ; ne touche jamais les frais déjà générés |
| `student_charges` | frais dû par un élève (copie du tarif) | montant, devise et élève **immuables** (déclencheur) ; annulation motivée et définitive |
| `charge_reductions` | réduction ou exonération motivée sur un frais | annulation seulement |
| `payments` | paiement : montant et devise d'origine, mode, référence, **conversion figée** (`reference_currency`, `amount_reference`, `fx_usd_cdf`, `fx_rate_id`, `fx_rate_date`, `fx_rate_source`), n° de reçu, jeton de vérification | seuls les champs d'annulation et le compteur d'impressions changent (déclencheur) ; annulation définitive |
| `payment_allocations` | répartition d'un paiement sur des frais : `amount` (devise du paiement) et `applied_amount` (devise du frais) | **ajout seul** |
| vue `charge_balances` | solde de chaque frais dans **sa** devise (`security_invoker` : la RLS de l'appelant s'applique) | — |

Aucune de ces tables n'a de droit `DELETE` pour `erp_app`.

### Conversion USD / CDF

- Convention : `1 USD = fx_usd_cdf CDF`, 6 décimales (`numeric(18,6)`).
- Calcul en entiers (`apps/api/src/finance/money.ts`) : montants en centimes,
  taux en millionièmes, arrondi au plus proche (demi vers le haut). Aucun
  nombre flottant.
- Taux utilisé : le plus récent dont la date est ≤ date du paiement. Absent →
  409 `RATE_MISSING` ; plus de 7 jours → 409 `RATE_STALE`. Le taux n'est
  demandé que si une conversion a réellement lieu.
- Quand le paiement couvre exactement le reste d'un frais dans une autre
  devise, le frais est soldé à l'identique (pas de centime résiduel dû à
  l'arrondi).
- Un nouveau taux ne recalcule jamais un paiement : la conversion est copiée
  dans la ligne `payments`.
- Contrainte en base : sans taux, le paiement est forcément dans la devise de
  référence et `amount_reference = amount`.

### Encaissement (une transaction)

1. Référence client (`clientRef`) : verrou consultatif ; si elle existe déjà,
   même paiement renvoyé (`replayed: true`), ou 409 `CLIENT_REF_REUSED` si le
   contenu diffère.
2. Verrou `FOR UPDATE` sur les frais ouverts de l'élève : deux caissiers ne
   peuvent pas encaisser deux fois le même solde.
3. Répartition : choisie, ou automatique (frais dans la devise du paiement
   d'abord, puis les autres, chacun du plus ancien au plus récent). Montant
   supérieur au reste → 409 `OVERPAYMENT` (pas de trop-perçu silencieux).
4. Numéro de reçu `AAAA-000123` tiré du compteur de l'école `receipt:AAAA`
   dans la même transaction : pas de trou, pas de doublon.
5. Jeton de vérification aléatoire (18 octets) pour le QR code.
6. Paiement, répartition et audit enregistrés ensemble.

La vérification publique passe par la fonction `public_verify_receipt(jeton)`
(`SECURITY DEFINER`) qui ne renvoie que l'établissement, le n° de reçu, la
date, le montant, l'initiale du nom et le prénom de l'élève, et le statut.

### Séparation des tâches

| Action | Permission | Rôles par défaut |
|---|---|---|
| Saisir un taux | `school.rates.create` | propriétaire, directeur, comptable |
| Créer / modifier des tarifs, ajouter un frais | `school.fees.create` / `update` | propriétaire, directeur, comptable |
| Accorder ou retirer une réduction | `school.fees.validate` | propriétaire, directeur, comptable |
| Annuler un frais (sans paiement) | `school.fees.cancel` | propriétaire, directeur, comptable |
| Encaisser, imprimer un reçu | `school.payments.create` | + caissier |
| Annuler un paiement | `school.payments.cancel` **et** ne pas en être l'auteur | propriétaire, directeur, comptable |
| Exporter journal et impayés | `school.payments.export` | propriétaire, directeur, comptable |

## Schéma de la base (Phase 4 — comptabilité, migration `0006_accounting.sql`)

| Table | Rôle |
|---|---|
| `ledger_accounts` | Plan comptable de l'école : numéro (unique par école), intitulé, classe (1er chiffre), nature (actif, passif, capitaux, produit, charge). Les comptes de **trésorerie** (classe 5) ont un type (caisse, banque, mobile money) et **une seule devise**. Rôles système : `fees_income` (7068), `fx_gain` (776), `fx_loss` (676), `cash_over` (7581), `cash_short` (6581). Numéro, nature et devise immuables ; jamais supprimé (désactivation). |
| `journal_entries` | Écriture : numéro `AAAA-NNNNNN` sans trou par école et par année, date, journal (CA, BQ, MM, VI, OD), libellé, devise de référence, origine (`payment`, `expense`, `transfer`, `cash_count`, `manual` et leurs annulations), lien vers l'écriture contre-passée (une seule contre-passation par écriture), motif. **Ajout seul.** |
| `journal_lines` | Lignes : compte, débit **ou** crédit dans la devise d'origine, taux USD/CDF, débit/crédit en devise de référence. **Ajout seul.** |
| `accounting_settings` | Date de clôture (`locked_until`) : aucune écriture datée de cette période. |
| `expenses` | Dépenses : demande (`pending`) → validation / rejet par **une autre personne** (contrainte en base `decided_by <> requested_by`) → annulation éventuelle par contre-passation. Contre-valeur et taux figés à la validation. Transitions contrôlées par déclencheur. |
| `treasury_transfers` | Virements entre comptes de trésorerie, y compris change : montant envoyé et montant réellement reçu, chacun dans sa devise. |
| `cash_counts` | Arrêtés de caisse : solde théorique, montant compté, écart (colonne calculée), justification obligatoire si écart, écriture associée. Ajout seul. |

Colonnes ajoutées : `payments.treasury_account_id` (caisse choisie à
l'encaissement, immuable) et `fee_types.revenue_account_id` (inscription →
7061, minerval → 7062, sinon 7068).

### Garanties apportées par la base (pas seulement par l'API)

- **Équilibre** : déclencheurs de contrainte `DEFERRABLE INITIALLY DEFERRED`
  sur `journal_entries` et `journal_lines` ; à la validation de la transaction,
  chaque écriture a au moins 2 lignes et `Σ débit_réf = Σ crédit_réf > 0`,
  sinon `COMMIT` échoue (HINT `UNBALANCED`).
- **Paiement ⇒ écriture** : déclencheur différé sur `payments` : un paiement
  sans écriture `payment`, ou annulé sans écriture `payment_cancel`, fait
  échouer la transaction (HINT `NOT_POSTED`).
- **Devise des caisses** : une ligne sur un compte de trésorerie doit être dans
  la devise du compte (HINT `CURRENCY_MISMATCH`) ; une ligne dans la devise de
  référence a des montants identiques ; une ligne convertie garde son taux.
- **Clôture** : `INSERT` d'une écriture datée ≤ `locked_until` refusé (HINT
  `PERIOD_LOCKED`) — encaissements antidatés compris.
- **Devise de référence** figée dès qu'il existe un paiement ou une écriture
  (déclencheur `SECURITY DEFINER` sur `tenants`, HINT `BASE_CURRENCY_LOCKED`).
- Le filtre d'erreurs de l'API traduit ces HINT en réponses 400 / 409 lisibles.

### Fonctions SQL

- `acc_create_entry(tenant, date, journal, libellé, origine, id_origine,
  contre-passée, motif, utilisateur, lignes jsonb)` : numérote et insère.
- `acc_reverse_entry(...)` : recopie les lignes en inversant débit et crédit.
- `acc_post_payment(paiement)` : débit de la caisse (contre-valeur figée du
  paiement), crédit du compte de produits de chaque frais réglé (même taux) ;
  l'écart d'arrondi éventuel va en 776 ou 676. Caisse : celle choisie, sinon
  la caisse par défaut du mode (espèces / autre → caisse, mobile money →
  mobile money, virement / chèque → banque) et de la devise.
- `acc_post_payment_cancel(paiement)` : contre-passation datée du jour de
  l'annulation.
- `app_seed_tenant_accounts(tenant)` : plan comptable par défaut, appelé par
  `app_seed_tenant_roles` à la création de chaque école. La migration a créé
  le plan des écoles existantes et **les écritures de tous les paiements déjà
  enregistrés** (reprise).

### Conversions

Les états sont en devise de référence. Une écriture dans l'autre devise est
convertie ligne par ligne au taux de sa date (même règle d'arrondi que
`money.ts`) ; la différence d'arrondi entre débits et crédits convertis est
passée en 776 / 676. Un change USD ↔ CDF enregistre le montant réellement
obtenu : l'écart avec le taux du jour est un gain ou une perte de change.

### Contrôles applicatifs

- Dépense validée, virement, annulation d'un virement : **solde suffisant**
  sur la caisse qui paie, vérifié après verrouillage de la ligne du compte
  (`SELECT … FOR UPDATE`) : deux validations simultanées ne peuvent pas vider
  deux fois la même caisse. Les virements verrouillent les deux comptes dans
  un ordre fixe (pas d'interblocage).
- Idempotence (`clientRef`) des dépenses et des virements, comme les
  paiements (verrous consultatifs, espaces 5 et 6).
- Seules les écritures manuelles se contre-passent directement ; les autres
  se corrigent depuis leur opération d'origine (`SOURCE_MANAGED`).

### Permissions

| Action | Permission | Rôles par défaut |
|---|---|---|
| Consulter journal, grand livre, balance, résultat, plan | `school.accounting.read` | propriétaire, directeur, comptable |
| Écritures manuelles et contre-passations | `school.accounting.create` | idem |
| Plan comptable, caisses par défaut, clôture | `school.accounting.manage` | idem |
| Exports comptables | `school.accounting.export` | idem |
| Soldes et mouvements des caisses | `school.treasury.read` | + caissier |
| Virements et change | `school.treasury.transfer` | propriétaire, directeur, comptable |
| Arrêté de caisse | `school.treasury.count` | + caissier |
| Consulter / demander une dépense | `school.expenses.read` / `.create` | + caissier |
| Valider ou rejeter (jamais sa propre demande) | `school.expenses.validate` | propriétaire, directeur, comptable |
| Annuler une dépense validée | `school.expenses.cancel` | propriétaire, directeur, comptable |

## Schéma de la base (Phase 5 — personnel et paie, migration `0007_hr_payroll.sql`)

| Table | Rôle | Règles garanties par la base |
|---|---|---|
| `employees` | Registre du personnel (matricule `EMPnnnn`, fonction, service, contrat, devise de paie, mode de paiement, compte utilisateur lié facultatif) | jamais supprimée ; `status = 'left'` ⇔ date de sortie + motif ; matricule immuable ; devise de paie figée dès qu'un élément de salaire existe (`PAY_CURRENCY_LOCKED`) ; un compte utilisateur lié à une seule fiche |
| `employee_pay_components` | Éléments récurrents datés (salaire de base, indemnités, IPR fixe, retenues) | jamais modifiés : seule la date de fin peut être posée, une fois ; pas de chevauchement pour un même code (`EXCLUDE` gist sur `daterange`) ; devise = devise de paie |
| `payroll_rules` | Cotisations en % de la base soumise (part salariale ou patronale) et leur compte de dette | code unique par école ; taux 0–100 % ; compte de dette de l'école |
| `salary_advances` | Avances versées (montant, mensualité, caisse, taux du jour figé) | immuables sauf annulation motivée, une fois ; `clientRef` |
| `payroll_runs` | Une paie par mois (brouillon → validée / annulée) | une seule paie non annulée par mois ; `validated_by <> created_by` ; une paie validée est figée et ne peut qu'être annulée ; à la validation de la transaction : bulletins cohérents avec leurs lignes (`PAYSLIP_INCONSISTENT`) et écriture `payroll` présente (`NOT_POSTED`) ; annulation d'une paie validée ⇒ contre-passation présente |
| `payslips`, `payslip_lines` | Bulletins (copie de la fiche, jours rémunérés, brut, base soumise, retenues, net, charges patronales) et leurs lignes (gain, retenue, charge patronale ; base et taux appliqués ; compte ; avance retenue) | `net = brut − retenues ≥ 0` ; modifiables **uniquement** tant que la paie est en brouillon (déclencheur) |
| `payroll_adjustments` | Primes et retenues ponctuelles du mois | brouillon seulement |
| `payroll_payments`, `payroll_payment_items` | Versements des nets par lot depuis une caisse | lignes en ajout seul ; annulation motivée, une fois |

Nouveaux comptes (ajoutés au plan de chaque école) : 4211 Personnel, avances
et acomptes ; 4231 Retenues diverses ; 431 CNSS ; 433 Autres organismes
sociaux ; 6641 Charges sociales patronales. Rôles système : `salaries` (6611),
`social_charges` (6641), `payroll_payable` (421), `staff_advances` (4211),
`payroll_deductions` (4231), `payroll_tax` (447). Nouveau journal `PA` (paie).

Écritures :

| Opération | Débit | Crédit | Taux |
|---|---|---|---|
| Avance | 4211 | caisse | du jour de l'avance (figé sur l'avance) |
| Validation de la paie (datée du jour de validation) | 6611 brut, 6641 charges patronales | 421 net, compte de chaque cotisation (431, 433…), 447 IPR, 4231 retenues, 4211 avances retenues | du jour ; avances au taux de leur octroi, écart en 676/776 |
| Versement des nets | 421 (au taux de la paie) | caisse (au taux du jour) | écart de change en 676/776 |
| Annulation (paie, versement, avance) | contre-passation datée du jour, motif obligatoire | | |

Le calcul d'un bulletin est une fonction pure (`apps/api/src/hr/payroll-calc.ts`,
centimes BigInt) : prorata calendaire des jours de présence pour les gains
récurrents, primes / absences, cotisations sur la base soumise, retenues
fixes, puis avances (mensualité limitée au reste dû et au net disponible).
La validation **recalcule** tous les bulletins et refuse
(`RECOMPUTE_REQUIRED`) s'ils ne correspondent plus aux données (salaire,
taux ou avance modifiés après le calcul).

| Permission | Usage | Rôles par défaut |
|---|---|---|
| `school.hr.read` | Registre du personnel (sans salaires) | propriétaire, directeur, responsable RH, comptable, secrétaire |
| `school.hr.create` / `.update` / `.export` | Fiches, suspensions, départs, export | propriétaire, directeur, responsable RH |
| `school.payroll.read` | Salaires, paies, bulletins, avances | propriétaire, directeur, responsable RH, comptable |
| `school.payroll.prepare` | Éléments de salaire, préparation, primes et retenues | propriétaire, directeur, responsable RH |
| `school.payroll.validate` | Valider une paie (jamais la sienne), régler les cotisations | propriétaire, directeur, comptable |
| `school.payroll.pay` | Verser les nets, accorder une avance | propriétaire, directeur, comptable |
| `school.payroll.cancel` | Annuler paie, versement, avance | propriétaire, directeur, comptable |
| `school.payroll.export` | Journal de paie, état des cotisations | propriétaire, directeur, responsable RH, comptable |

Le caissier n'a aucun accès au personnel ni à la paie. Personne ne peut fixer
sa propre rémunération, s'accorder une avance ou s'ajouter une prime
(`SELF_EDIT_FORBIDDEN`, via le compte utilisateur lié à la fiche).

## Schéma de la base (Phase 6 — pédagogie et bulletins, migration `0008_pedagogy_report_cards.sql`)

| Table | Rôle | Règles garanties par la base |
|---|---|---|
| `subjects` | Catalogue des cours de l'école (code, intitulé, domaine, ordre) | code unique par école ; désactivable, jamais supprimé |
| `grading_schemes` | Barème d'une année (libellé de tranche : Trimestre, Semestre, Période) | année clôturée ⇒ plus de modification |
| `evaluation_periods` | Périodes et examens du barème (code, type période/examen, tranche 1–4, ordre, statut prévue/ouverte/clôturée) | ordre unique par barème ; structure figée dès qu'une fiche existe (`GRADES_EXIST`) |
| `classes.grading_scheme_id` | Barème suivi par la classe | clé composite `(barème, année, école)` : le barème est de la même année |
| `class_courses` | Programme d'une classe : cours, maximum par période et à l'examen, enseignant désigné | un cours par classe ; maxima, classe et cours figés et suppression interdite dès qu'une fiche existe |
| `grade_sheets` | Fiche de cotes d'un cours pour une période (brouillon → remise → validée) | une fiche par cours et période ; période du barème de la classe (`SCHEME_MISMATCH`) ; validation seulement si tous les élèves inscrits ont une cote ou une absence (`SHEET_INCOMPLETE`) ; `validated_by <> submitted_by` ; retour en brouillon motivé (`REASON_REQUIRED`) ; réouverture interdite après publication (`PUBLISHED`) ; toute autre transition refusée (`SHEET_STATE`) |
| `grades` | Cote d'un élève : note ou absence justifiée / non justifiée | jamais supprimée ; modifiable seulement sur une fiche en brouillon (`SHEET_LOCKED`) d'une période ouverte (`PERIOD_NOT_OPEN`) ; note ≤ maximum (`SCORE_ABOVE_MAX`) ; élève inscrit dans la classe (`NOT_IN_CLASS`) ; auteur posé par la base |
| `grade_history` | Historique de chaque saisie et modification de cote | alimenté par déclencheur ; ajout seul |
| `conduct_marks` | Conduite (E, TB, B, AB, M, MA), absences et appréciation par élève et période | période ouverte et non publiée |
| `report_publications` | Bulletins publiés d'une classe jusqu'à une période : instantané JSON figé | une seule publication active par classe et période ; publication refusée tant qu'une fiche jusqu'à cette période n'est pas validée (`NOT_READY`) ; contenu immuable ; seule évolution : annulation motivée ; jamais supprimée |

Verrou applicatif `pg_advisory_xact_lock(10, …)` sur la classe pendant la
publication. Le calcul (`apps/api/src/pedagogy/report-calc.ts`) est une
fonction pure en entiers (centièmes) : pourcentage arrondi au dixième (demi
supérieur) ; absence non justifiée = 0 comptée dans le maximum, absence
justifiée exclue du calcul ; colonnes de tranche (« TOT TRIM n ») seulement
quand la tranche est complète, « TOTAL GÉNÉRAL » quand toutes les périodes
sont incluses ; places ex aequo (1, 2, 2, 4) comparées par produit en croix ;
seuil de réussite 50 %.

| Permission | Usage | Rôles par défaut |
|---|---|---|
| `school.pedagogy.read` | Consulter cours, barèmes, programmes | direction, responsable pédagogique, préfet, enseignant, secrétaire |
| `school.pedagogy.manage` | Catalogue, barèmes, programmes, enseignants désignés | propriétaire, directeur, responsable pédagogique, préfet |
| `school.grades.read` | Voir toutes les fiches | propriétaire, directeur, responsable pédagogique, préfet |
| `school.grades.enter` | Saisir et remettre les cotes **de ses cours** ; conduite de sa classe (titulaire) | idem + enseignant |
| `school.grades.validate` | Ouvrir/clôturer les périodes ; valider, renvoyer, rouvrir une fiche (jamais celle qu'on a remise) | propriétaire, directeur, responsable pédagogique, préfet |
| `school.grades.export` | Palmarès CSV | propriétaire, directeur, responsable pédagogique, préfet |
| `school.reports.read` / `.publish` | Consulter / publier les bulletins | lecture : + secrétaire ; publication : direction, responsable pédagogique, préfet |
| `school.reports.cancel` | Annuler une publication | propriétaire, directeur |

Un enseignant n'accède qu'aux cours où il est désigné (`NOT_YOUR_COURSE`),
contrôlé côté serveur à partir de son appartenance à l'école, jamais d'un
identifiant transmis par le navigateur.

## Schéma de la base (Phase 7 — parents, notifications, stocks, migration `0009_parents_notifications_stock.sql`)

| Table / fonction | Rôle | Règles garanties par la base |
|---|---|---|
| `guardians.user_id` | Compte de l'espace parent d'un responsable | posé et retiré par l'API (secrétariat), audité ; un compte peut être relié à plusieurs responsables |
| `app_my_students()` | Élèves dont le compte connecté est responsable, dans l'école courante | lit `app_user_id()` et `app_tenant_id()` posés par l'API ; jamais un identifiant transmis par le navigateur |
| `notifications` | Notifications dans l'application (paiement, annulation, bulletin, retrait, communiqué, stock bas) | RLS **par utilisateur** : lecture et marquage seulement de ses propres notifications ; `erp_app` ne peut modifier que `read_at` ; lien interne seulement (pas de schéma d'URL) |
| déclencheurs `notify_payment`, `notify_report` | Créent les notifications des parents lors d'un paiement, d'une annulation, d'une publication ou d'une annulation de bulletin | dans la même transaction que l'opération : pas de notification sans opération, pas d'opération sans notification |
| `announcements` | Communiqués (toute l'école, parents, personnel, parents d'une classe) | jamais supprimés ; publiés directement ; contenu immuable (`ANNOUNCEMENT_IMMUTABLE`) ; retrait motivé, une seule fois (`ALREADY_WITHDRAWN`) |
| `stock_items` | Articles (code, unité, seuil d'alerte, actif) | code unique par école ; unité figée dès le premier mouvement (API, `UNIT_LOCKED`) ; désactivation, jamais suppression |
| `stock_movements` | Entrées, sorties, ajustements d'inventaire, annulations ; quantité signée | **ajout seul** ; l'article est verrouillé à chaque mouvement et un stock négatif est refusé (`STOCK_INSUFFICIENT`) ; `qty_after` calculé par la base ; coût et devise ensemble, à l'entrée seulement ; annulation = mouvement inverse exact, d'une entrée ou d'une sortie seulement (`NOT_REVERSIBLE`), une seule fois, **par une autre personne** (`SELF_REVERSAL_FORBIDDEN`), motivée ; ajustement seulement depuis un inventaire en cours ; article désactivé : ni entrée ni sortie (`ITEM_INACTIVE`) ; auteur posé par la base |
| `stock_counts`, `stock_count_lines` | Inventaires (en cours → validé ou annulé) et quantités comptées | jamais supprimés ; validation **par une autre personne** que celle qui a compté (`SELF_VALIDATE_FORBIDDEN`) ; lignes modifiables seulement en cours ; annulation motivée ; inventaire clos figé (`COUNT_STATE`) |
| déclencheur `stock_movements_alert` | Notifie les détenteurs de `school.stock.manage` quand un article passe sous son seuil | seulement au franchissement du seuil |

Verrou applicatif `pg_advisory_xact_lock(hashtextextended(client_ref, 11))`
pour l'idempotence des mouvements (même référence de soumission ⇒ même
mouvement, `replayed: true`). À la validation d'un inventaire, chaque article
compté est verrouillé, son stock théorique figé dans la ligne, et l'écart
inscrit comme mouvement d'ajustement daté du jour de l'inventaire.

L'espace parent est cloisonné **dans l'API** (`app_my_students()` à chaque
requête, 404 sinon) ; la RLS reste, comme pour le reste du personnel,
cloisonnée par école. Les notifications sont, elles, cloisonnées par
utilisateur dans la base.

| Permission | Usage | Rôles par défaut |
|---|---|---|
| `school.portal.access` | Espace parent (ses enfants seulement) | parent |
| `school.parents.manage` | Ouvrir et retirer l'espace parent d'un responsable | propriétaire, directeur, secrétaire |
| `school.announcements.read` / `.publish` | Lire / publier et retirer les communiqués | lecture : tout le personnel ; publication : propriétaire, directeur, secrétaire, responsable pédagogique, préfet |
| `school.stock.read` / `.export` | Consulter, exporter | propriétaire, directeur, économe, comptable |
| `school.stock.manage` / `.move` / `.count` | Articles / mouvements / inventaires (reçoit les alertes) | propriétaire, directeur, économe |
| `school.stock.validate` | Annuler un mouvement, valider un inventaire (jamais les siens) | propriétaire, directeur, comptable |

`school.portal.access` est attribuable par un propriétaire qui ne la détient
pas (elle ne donne accès qu'à ses propres enfants : pas d'élévation de
privilège). Les notifications ne figurent pas dans l'export de l'école
(données personnelles de chaque utilisateur).

## Phase 8 — hors ligne, sécurité (migration `0010_offline_security.sql`)

| Élément | Rôle |
|---|---|
| `payments.offline_captured_at`, `stock_movements.offline_captured_at` | Date déclarée de saisie hors ligne ; immuable, contrainte `≤ created_at + 10 min` ; l'API exige ≤ 7 jours et pas dans le futur (horloge de la base) |
| `tenants.mfa_required` (+ `_changed_at`, `_changed_by`) | Politique MFA de l'école |

```
Navigateur (PWA)                                    Serveur
┌───────────────────────────────┐
│ sw.js : coquille statique,    │   jamais /api/*
│ pages en réseau d'abord       │
│ IndexedDB « school-erp-offline »│
│  ├ keys  : CryptoKey AES-GCM  │   GET /school/offline/directory
│  │         non exportable/user│ ◄──── (élèves inscrits sans montant,
│  └ vault : répertoire + file  │        articles sans quantité ; audité)
│    d'opérations, chiffrés     │
│ syncPending() séquentiel ─────┼──► POST /school/payments
│   { clientRef, capturedOfflineAt, … }  POST /school/stock/movements
└───────────────────────────────┘   (mêmes contrôles qu'en ligne : session,
                                     CSRF, permissions, RLS, idempotence)
```

États d'une opération sur l'appareil : `pending` (non encaissée) →
`synced` (numéro de reçu / mouvement confirmé) ou `rejected` (refus métier,
motif conservé). Une erreur réseau, 5xx, 401, CSRF, MFA exigée, école refusée
ou limitation de débit **arrête** la synchronisation sans rien marquer : elle
reprendra plus tard avec la même `clientRef`, donc sans doublon.

Politique MFA : une permission est « sensible » si son action est `validate`
ou `cancel`, ou si son domaine (paiements, frais, dépenses, comptabilité,
trésorerie, paie, RH, taux, utilisateurs, rôles, profil, données) n'est pas en
lecture seule. La garde d'accès bloque alors les comptes sans MFA vérifiée
(`SCHOOL_MFA_REQUIRED`), sauf `GET /school/context` qui renvoie
`mfaBlocked: true` pour que l'interface explique quoi faire.

## Règles pour les phases suivantes

Toute nouvelle table propre à une école doit :

1. avoir `tenant_id uuid NOT NULL REFERENCES tenants(id)` et `UNIQUE (id, tenant_id)` ;
2. référencer les autres tables de l'école par clé composite `(x_id, tenant_id)` ;
3. `ENABLE ROW LEVEL SECURITY` + politique `tenant_id = app_tenant_id()` ;
4. n'accorder à `erp_app` que les droits nécessaires (pas de `DELETE` sur les
   opérations validées : annulation par contre-écriture) ;
5. être ajoutée à `exportTenantData()` ;
6. être couverte par un test d'isolation dans `test/rls.test.ts`.

Finances (phases 3-4) — principes déjà arrêtés :

- montants en `numeric(18,2)` (jamais de flottant) ; chaque transaction stocke
  montant et devise d'origine, taux appliqué, montant converti, devise de
  référence, date et source du taux ;
- taux de change historisés, jamais recalculés a posteriori ; aucun
  agrégat ne mélange USD et CDF sans conversion explicite ;
- écritures en partie double équilibrées (contrainte vérifiée en base) ;
- clés d'idempotence uniques par école pour les paiements (fait en Phase 3) ;
  paiements hors ligne en statut « en attente » sur l'appareil jusqu'à
  confirmation du serveur (fait en Phase 8).
- chaque paiement valide et chaque annulation produisent une écriture
  équilibrée (fait en Phase 4, contrôlé par la base).
