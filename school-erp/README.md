# School ERP — plateforme SaaS de gestion scolaire multi-établissements

Plateforme permettant à plusieurs écoles indépendantes de partager la même
infrastructure **sans jamais partager leurs données**. Chaque établissement est
un *tenant* autonome, isolé au niveau de la base de données par PostgreSQL
Row-Level Security.

## État d'avancement (honnête)

| Phase | Contenu | État |
|---|---|---|
| **1** | Architecture, authentification, multi-tenancy, gestion des écoles | ✅ **livrée et testée** |
| 2 | Élèves, inscriptions, classes, années scolaires | à faire |
| 3 | Frais, paiements, reçus, multidevise USD/CDF | à faire |
| 4 | Comptabilité en partie double, caisses, dépenses, rapports | à faire |
| 5 | RH et paie | à faire |
| 6 | Pédagogie et bulletins | à faire |
| 7 | Parents, notifications, stocks | à faire |
| 8 | PWA hors ligne, synchronisation, tests de sécurité, déploiement | à faire (manifeste PWA seulement) |

Ce qui fonctionne aujourd'hui (Phase 1) :

- **Administration centrale** : création d'établissements avec leur propriétaire,
  statuts d'abonnement (essai, actif, en attente de paiement, suspendu, expiré,
  résilié) sans suppression de données, export complet d'une école (motif
  obligatoire), accès support **motivé, limité dans le temps, en lecture seule
  et visible par l'école**, journal d'audit global, gestion de l'équipe
  plateforme (5 rôles centraux). MFA obligatoire.
- **Espace école** : fiche de l'établissement (nom, logo, coordonnées, devise
  principale USD/CDF, fuseau), utilisateurs, 10 rôles scolaires par défaut +
  rôles personnalisés, permissions granulaires (consulter, créer, modifier,
  valider, annuler, exporter), journal d'audit, export JSON.
- **Sécurité** : sessions serveur (cookie httpOnly), CSRF, scrypt, TOTP avec
  anti-rejeu, verrouillage après échecs, limitation de débit, séparation des
  responsabilités (personne ne modifie ses propres droits, anti-escalade).
- **Exploitation** : migrations versionnées, Docker Compose (HTTPS automatique
  via Caddy), sauvegarde + **test de restauration automatisé**, CI GitHub Actions.
- **43 tests automatisés** dont l'isolation RLS testée directement en base.

Les modules des phases 2 à 8 **n'existent pas encore** ; l'interface les
signale comme « non disponible ».

## Démarrage rapide (développement)

Prérequis : Node.js ≥ 22.12, PostgreSQL 16.

```bash
cd school-erp
npm install
# 1. Rôles + base (superutilisateur PostgreSQL)
psql -U postgres -v owner_pw='owner_dev_pw' -v app_pw='app_dev_pw' -v db=school_erp -f db/bootstrap.sql
# 2. Configuration
cp .env.example .env      # renseigner mots de passe, SESSION_SECRET, DATA_ENCRYPTION_KEY
# 3. Schéma + données de démonstration
npm run migrate
npm run seed:demo
# 4. Lancer (deux terminaux)
npm run dev:api           # http://localhost:4000/api/v1
npm run dev:web           # http://localhost:3000
```

## Comptes de démonstration (données fictives)

Mot de passe commun : `Demo!2026-erp`

| Compte | Rôle |
|---|---|
| `superadmin@plateforme.demo` | Super administrateur plateforme (MFA : voir ci-dessous) |
| `auditeur@plateforme.demo` | Auditeur plateforme (doit activer sa MFA à la 1re connexion) |
| `proprietaire@batisseurs.demo` | Propriétaire — Institut Les Bâtisseurs (USD) |
| `directeur@batisseurs.demo` | Directeur — Institut Les Bâtisseurs |
| `comptable@batisseurs.demo`, `caissier@batisseurs.demo`, `parent@batisseurs.demo` | Autres rôles |
| `proprietaire@colombe.demo` | Propriétaire — Complexe Scolaire La Colombe (CDF) |
| `comptable@colombe.demo` | Comptable **et** caissier — La Colombe |
| `enseignant.partage@ecoles.demo` | Enseignant aux Bâtisseurs, enseignant + préfet à La Colombe |

MFA du super administrateur de démonstration : ajoutez la clé
`KRUGS4ZANFZSAYJAMRSW233TMVRXEZLU` dans une application d'authentification, ou
affichez le code courant avec `npm run totp -w apps/api -- KRUGS4ZANFZSAYJAMRSW233TMVRXEZLU`.

> ⚠️ Ne jamais charger les données de démonstration en production
> (`seed:demo` refuse de s'exécuter si `NODE_ENV=production`).

## Tests

```bash
psql -U postgres -v owner_pw='owner_dev_pw' -v app_pw='app_dev_pw' -v db=school_erp_test -f db/bootstrap.sql
# .env.test : mêmes variables que .env, bases *_test, NODE_ENV=test
npm test
```

## Documentation

- [Architecture et schéma de la base](docs/architecture.md)
- [Sécurité](docs/securite.md)
- [Installation et déploiement](docs/installation.md)
- [Sauvegarde, restauration, reprise après incident](docs/sauvegarde.md)
- [Guide utilisateur](docs/guide-utilisateur.md)
- [Validation de la Phase 1](docs/validation-phase1.md)

## Structure

```
school-erp/
├── apps/api/        API REST NestJS (monolithe modulaire)
│   ├── src/auth/        sessions, MFA, garde d'accès globale
│   ├── src/tenant/      espace école
│   ├── src/platform/    administration centrale
│   ├── src/cli/         migrate, seed-demo, create-platform-admin, totp
│   └── test/            tests RLS + bout en bout
├── apps/web/        Next.js + Tailwind (PWA installable)
├── db/              bootstrap des rôles + migrations SQL versionnées
├── deploy/          Dockerfiles, Caddy, init PostgreSQL
├── scripts/         backup.sh, restore-verify.sh
└── docs/
```
