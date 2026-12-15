# Installation et déploiement

## 1. Déploiement Docker (recommandé, un serveur)

Prérequis : un serveur Linux (2 vCPU, 4 Go RAM minimum), Docker + plugin
Compose, un nom de domaine pointant vers le serveur (ports 80 et 443 ouverts).

```bash
git clone <dépôt> && cd <dépôt>/school-erp
cp .env.docker.example .env.docker
# Remplacer TOUTES les valeurs (voir commandes openssl dans le fichier).
# Sauvegarder DATA_ENCRYPTION_KEY dans un coffre hors serveur.
chmod 600 .env.docker

docker compose --env-file .env.docker --profile tls --profile backup up -d --build
```

Services lancés :

| Service | Rôle |
|---|---|
| `db` | PostgreSQL 16 ; au premier démarrage, crée les rôles `erp_owner` / `erp_app` et la base |
| `migrate` | applique les migrations puis s'arrête (à chaque démarrage) |
| `api` | API NestJS (non exposée publiquement) |
| `web` | interface Next.js |
| `caddy` (profil `tls`) | HTTPS automatique Let's Encrypt, HSTS |
| `backup` (profil `backup`) | sauvegarde quotidienne dans `./backups` |
| `restore-check` (profil `backup`) | test de restauration hebdomadaire de la dernière sauvegarde (`docker compose logs restore-check \| grep "RESTORE TEST"`) |

> L'API **refuse de démarrer** en production (`Unsafe production configuration`)
> si `SESSION_SECRET` ou `DATA_ENCRYPTION_KEY` contiennent encore « change-me »,
> ou si `ALLOWED_ORIGINS` est vide. Renseigner `ALLOWED_ORIGINS` avec l'adresse
> publique exacte, par exemple `https://ecoles.votre-domaine.com`.

Créer le premier super administrateur :

```bash
docker compose --env-file .env.docker exec api node dist/src/cli/create-platform-admin.js admin@votre-domaine.com "Prénom Nom"
```

Le mot de passe temporaire s'affiche une seule fois. Connexion → *Mon compte* →
activer la MFA → se reconnecter → changer le mot de passe → *Administration
centrale* → créer les établissements.

Mise à jour :

```bash
git pull
docker compose --env-file .env.docker --profile tls --profile backup up -d --build
```

(Les migrations s'appliquent automatiquement ; une migration déjà appliquée et
modifiée bloque le démarrage, par sécurité.)

### Derrière un proxy d'entreprise (build)

Construire les deux images à la main, puis démarrer sans reconstruire :

```bash
docker build --network host --secret id=npm_ca,src=/chemin/ca.crt --build-arg HTTPS_PROXY=http://proxy:port \
  -f deploy/Dockerfile.api -t school-erp-api .
docker build --network host --secret id=npm_ca,src=/chemin/ca.crt --build-arg HTTPS_PROXY=http://proxy:port \
  -f deploy/Dockerfile.web -t school-erp-web .
docker compose --env-file .env.docker --profile tls --profile backup up -d --no-build
```

### Liste de contrôle de mise en production

1. Nom de domaine pointant vers le serveur ; ports 80 et 443 ouverts (profil `tls`).
2. `.env.docker` : tous les secrets générés (`openssl`), `DOMAIN` et
   `ALLOWED_ORIGINS=https://<domaine>` renseignés, `COOKIE_SECURE=true`.
3. `DATA_ENCRYPTION_KEY` et les mots de passe copiés dans un coffre **hors du serveur**.
4. Copie hors site des sauvegardes : `BACKUP_UPLOAD_CMD` (voir `docs/sauvegarde.md`)
   ou synchronisation du dossier `BACKUP_HOST_DIR`.
5. Démarrage avec `--profile tls --profile backup` ; vérifier
   `docker compose ps` (api *healthy*) et
   `docker compose logs backup restore-check`.
6. Créer le super administrateur, activer sa MFA, changer son mot de passe.
7. **Ne pas** charger les données de démonstration.
8. Pour chaque école : créer l'établissement, puis dans *Paramètres →
   Sécurité des comptes*, exiger la MFA des comptes sensibles.
9. Avant la commercialisation : test d'intrusion par un tiers (recommandé).

## 2. Installation manuelle

1. PostgreSQL 16 :
   `psql -U postgres -v owner_pw='…' -v app_pw='…' -v db=school_erp -f db/bootstrap.sql`
2. `npm ci` puis `cp .env.example .env` et compléter.
3. `npm run migrate`
4. `npm run build`
5. API : `node apps/api/dist/src/main.js` (port 4000, ne pas exposer publiquement).
6. Web : `API_INTERNAL_URL=http://127.0.0.1:4000 npm run build -w apps/web` puis
   `node apps/web/.next/standalone/apps/web/server.js` (copier `.next/static` et
   `public` à côté, comme dans `deploy/Dockerfile.web`).
7. Reverse proxy HTTPS (Caddy, Nginx) vers le port 3000. Régler
   `TRUST_PROXY_HOPS` sur le nombre de proxys devant l'API (2 avec Caddy → Next).
8. Gérer les processus avec systemd ; planifier `scripts/backup.sh` (cron,
   quotidien) et `scripts/restore-verify.sh` (cron, hebdomadaire).

## 3. Variables d'environnement de l'API

| Variable | Défaut | Description |
|---|---|---|
| `DATABASE_URL` | — | connexion `erp_app` (exécution) |
| `DATABASE_OWNER_URL` | — | connexion `erp_owner` (migrations, seed, CLI) |
| `SESSION_SECRET` | — | ≥ 32 caractères (HMAC CSRF) |
| `DATA_ENCRYPTION_KEY` | — | 32 octets en base64 (chiffrement MFA) |
| `SESSION_TTL_HOURS` | 12 | durée de vie des sessions |
| `COOKIE_SECURE` | true en production | cookie réservé à HTTPS |
| `TRUST_PROXY_HOPS` | 1 | proxys de confiance (IP client réelle) |
| `PLATFORM_MFA_REQUIRED` | true | MFA obligatoire pour la plateforme |
| `LOGIN_MAX_FAILURES_PER_ACCOUNT` / `LOGIN_LOCK_MINUTES` | 5 / 15 | verrouillage |
| `LOGIN_MAX_FAILURES_PER_IP` / `LOGIN_WINDOW_MINUTES` | 30 / 15 | limitation par IP |
| `RATE_LIMIT_PER_MINUTE` | 600 | requêtes par IP et par minute |
| `ALLOWED_ORIGINS` | vide | origines autorisées pour les écritures — **obligatoire en production** |
| `DATABASE_POOL_MAX` | 20 | connexions PostgreSQL |

## 4. Installer l'application sur les appareils (PWA)

L'application doit être servie en **HTTPS** (profil `tls`) pour être
installable et pour que la saisie hors ligne fonctionne (service worker et
chiffrement WebCrypto exigent un contexte sécurisé ; `localhost` est accepté
pour les essais).

| Appareil | Procédure |
|---|---|
| Windows, Linux, macOS (Chrome, Edge) | icône « Installer » dans la barre d'adresse, ou menu ⋮ → *Installer School ERP* |
| macOS (Safari 17+) | menu *Fichier* → *Ajouter au Dock* |
| Android (Chrome) | menu ⋮ → *Installer l'application* / *Ajouter à l'écran d'accueil* |
| iPhone, iPad (Safari) | bouton *Partager* → *Sur l'écran d'accueil* |

Pour la saisie hors ligne, chaque caissier ou économe doit **une fois en ligne**
ouvrir *Saisie hors ligne* et « Préparer cet appareil » (à refaire au moins
chaque semaine). Recommander un **verrouillage de l'appareil** (code, empreinte)
et des comptes système distincts : les données hors ligne sont chiffrées, mais
la clé reste dans le même profil de navigateur.

Après une mise à jour, les appareils récupèrent la nouvelle version au
rechargement suivant (le service worker est servi sans cache).

## 5. Montée en charge

Plusieurs centaines d'établissements tiennent dans une seule base PostgreSQL
grâce aux index `tenant_id`. Étapes suivantes, sans réécriture : plusieurs
instances de l'API derrière le proxy (limiteur de débit à passer sur Redis),
PgBouncer en mode transaction (compatible : le contexte est posé par
`SET LOCAL` dans chaque transaction), réplica en lecture pour les rapports.
