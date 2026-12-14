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
- clés d'idempotence uniques par école pour les paiements ; paiements hors
  ligne en statut « en attente » jusqu'à confirmation du serveur.
