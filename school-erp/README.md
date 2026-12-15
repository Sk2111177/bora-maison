# School ERP — plateforme SaaS de gestion scolaire multi-établissements

Plateforme permettant à plusieurs écoles indépendantes de partager la même
infrastructure **sans jamais partager leurs données**. Chaque établissement est
un *tenant* autonome, isolé au niveau de la base de données par PostgreSQL
Row-Level Security.

## État d'avancement (honnête)

| Phase | Contenu | État |
|---|---|---|
| **1** | Architecture, authentification, multi-tenancy, gestion des écoles | ✅ **livrée et testée** |
| **2** | Élèves, inscriptions, classes, années scolaires | ✅ **livrée et testée** |
| **3** | Frais, paiements, reçus, multidevise USD/CDF | ✅ **livrée et testée** |
| **4** | Comptabilité en partie double, caisses, dépenses, rapports | ✅ **livrée et testée** |
| **5** | Ressources humaines et paie | ✅ **livrée et testée** |
| **6** | Pédagogie et bulletins | ✅ **livrée et testée** |
| **7** | Parents, notifications, stocks | ✅ **livrée et testée** |
| **8** | PWA hors ligne, synchronisation, tests de sécurité, déploiement | ✅ **livrée et testée** (limites : [validation Phase 8](docs/validation-phase8.md)) |

Ce qui fonctionne aujourd'hui (Phases 1 à 8) :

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
- **Scolarité (Phase 2)** : années scolaires (sans chevauchement, une seule en
  cours, clôture qui verrouille l'année, réouverture motivée), niveaux (modèle
  RDC M1→H4 chargeable), sections (filières) ajoutées librement, classes
  parallèles A, B, C… créées d'un coup ou une par une (« + classe parallèle »),
  capacité contrôlée même en cas d'inscriptions simultanées, recopie d'une année
  à l'autre, fiches élèves (matricule
  automatique par école, détection des doublons, recherche paginée), parents /
  responsables partagés entre frères et sœurs, inscriptions, réinscriptions
  groupées, changements de classe et départs **motivés avec historique
  conservé** (aucune suppression), statistiques d'effectifs (graphique filles /
  garçons par niveau), exports CSV compatibles Excel protégés contre
  l'injection de formules, double soumission sans doublon (référence client).
- **Finances (Phase 3)** : taux USD/CDF historisés (jamais modifiés, refus
  d'encaisser avec un taux absent ou de plus de 7 jours), types de frais et
  tarifs par année, niveau et section, frais dus générés à l'inscription,
  réductions motivées, encaissement en USD ou en CDF avec **conversion figée
  au moment du paiement** (montant et devise d'origine, taux, date et source du
  taux, contre-valeur dans la devise de référence), répartition automatique ou
  choisie, **reçus numérotés sans trou** avec QR code de vérification publique
  et mention ORIGINAL / DUPLICATA, annulation motivée **interdite à l'auteur du
  paiement**, journal de caisse, impayés, tableau de bord par devise, exports
  CSV. Montants calculés en entiers (jamais de flottant), USD et CDF jamais
  additionnés.
- **Comptabilité (Phase 4)** : plan comptable par école (inspiré du SYSCOHADA,
  34 comptes dont 6 comptes de trésorerie USD/CDF : caisse, banque, mobile
  money), **chaque encaissement, annulation, dépense, virement et écart de
  caisse produit automatiquement une écriture en partie double**, dont
  l'équilibre est vérifié **par la base** à la validation de la transaction
  (impossible d'enregistrer une écriture bancale ou un paiement sans écriture).
  Écritures en ajout seul, corrigées par contre-passation motivée. Chaque
  ligne garde montant, devise et taux d'origine ; les écarts d'arrondi et de
  change vont en 676 / 776. Dépenses demandées puis **validées par une autre
  personne**, avec contrôle du solde de la caisse ; virements et opérations de
  change entre caisses ; arrêtés de caisse avec écart justifié et
  comptabilisé ; écritures manuelles (OD) ; journal, grand livre, balance,
  compte de résultat (graphique mensuel), exports CSV ; clôture des périodes
  (irréversible) ; devise de référence figée dès le premier paiement.
- **Personnel et paie (Phase 5)** : registre du personnel (fiches jamais
  supprimées, départ daté et motivé, suspension), **éléments de salaire datés
  et jamais modifiés** (une augmentation clôt l'ancien montant, l'historique
  reste exact), devise de paie USD ou CDF par employé. Paie mensuelle
  **préparée par une personne et validée par une autre** ; prorata des
  entrées/sorties en cours de mois, primes et retenues ponctuelles, cotisations
  en pourcentage paramétrables (CNSS, INPP, ONEM — taux indicatifs à vérifier),
  IPR saisi en retenue fixe, **avances sur salaire** versées depuis une caisse
  et retenues automatiquement. La validation passe l'écriture (6611/6641 au
  débit ; 421, 431, 433, 447, 4211 au crédit) ; les nets sont versés depuis une
  caisse ou un compte, avec contrôle du solde et écart de change au jour du
  versement. Bulletin imprimable, journal de paie et état des cotisations en
  CSV, masse salariale par devise. Les salaires ne sont visibles qu'avec la
  permission paie ; personne ne fixe sa propre rémunération.
- **Pédagogie et bulletins (Phase 6)** : catalogue des cours propre à chaque
  école, programme de chaque classe (maxima par période et à l'examen,
  enseignant désigné), barèmes par année (trimestres au primaire, semestres au
  secondaire, ou barème personnalisé) avec ouverture et clôture des périodes
  par le préfet. Chaque enseignant ne voit et ne cote **que ses cours** ; une
  cote ne dépasse jamais le maximum (contrôlé en base) ; absence justifiée
  (exclue du calcul) ou non justifiée (0). Circuit des fiches : brouillon →
  remise → **validée par une autre personne** (verrouillée) ; renvoi et
  réouverture motivés ; **historique automatique** de chaque changement de
  cote. Conduite, absences et appréciation saisies par le titulaire.
  **Bulletins** calculés par le serveur (totaux, pourcentages au dixième,
  places ex aequo, totaux de trimestre/semestre et total général),
  **publiés seulement quand toutes les fiches sont validées**, sous forme
  d'instantané figé ; correction = annulation motivée puis republication
  (l'ancienne version reste consultable, marquée « ANNULÉ »). Palmarès,
  bulletins imprimables (un par page), export CSV.
- **Parents, notifications, stocks (Phase 7)** : **espace parent** ouvert par
  le secrétariat pour un responsable (compte créé ou existant, retrait motivé) ;
  le parent ne voit **que ses enfants** (contrôle serveur à partir de son
  compte) : scolarité, frais et solde par devise, reçus (copie en ligne),
  bulletins publiés réduits à son enfant, communiqués. **Notifications dans
  l'application** créées par la base elle-même : paiement reçu ou annulé,
  bulletin publié ou retiré, communiqué, stock sous le seuil ; chacun ne lit
  que les siennes. **Communiqués** à toute l'école, aux parents, au personnel
  ou aux parents d'une classe, avec aperçu du nombre de destinataires ;
  immuables, retrait motivé. **Stocks** (rôle *Économe*) : articles, entrées
  (achat, don, retour) avec coût unitaire et devise, sorties (remise, perte
  motivée), niveau = somme des mouvements, **jamais négatif** (contrôlé en
  base sous verrou), saisie idempotente, annulation motivée **par une autre
  personne**, inventaire compté par l'économe et **validé par une autre
  personne** (écarts → ajustements), alerte de stock bas, valeur estimée par
  devise, exports CSV. Aucun SMS ni e-mail n'est envoyé (aucun fournisseur
  configuré).
- **PWA, hors ligne, sécurité (Phase 8)** : application **installable**
  (Windows, macOS, Linux, Android, iPhone/iPad) avec un service worker qui ne
  met **jamais** en cache les réponses de l'API. **Saisie hors ligne** des
  encaissements et des mouvements de stock (page « Saisie hors ligne ») :
  l'appareil est préparé en ligne (liste des élèves inscrits **sans aucun
  montant** et des articles **sans quantités**), les données sont **chiffrées
  sur l'appareil** (AES-GCM, clé non exportable propre à l'utilisateur) et
  **effacées à la déconnexion**. Une opération hors ligne **n'est pas
  encaissée** : elle le devient quand le serveur la confirme et lui donne un
  numéro de reçu ; le serveur revérifie tout (droits, reste à payer, stock).
  Synchronisation idempotente (aucun doublon même en cas de renvois multiples),
  refus motivés visibles, saisie plus vieille que 7 jours refusée. **MFA
  obligatoire par école** pour les comptes ayant des droits sensibles
  (finances, comptabilité, paie, utilisateurs…). En-têtes de sécurité et CSP,
  refus de démarrer en production avec des secrets par défaut, analyse des
  dépendances en CI, **test de restauration des sauvegardes** automatisé.
- **248 tests automatisés** (dont l'isolation RLS testée directement en base
  et 24 tests de sécurité : injection SQL, accès croisés, CSRF, sessions
  falsifiées, débit, entrées malformées) + un scénario navigateur hors ligne
  de bout en bout (`scripts/e2e-offline.mjs`), rejoué aussi sur les images
  Docker de production.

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
| `comptable@batisseurs.demo` | Comptable — taux, tarifs, réductions, annulations, exports |
| `caissier@batisseurs.demo` | Caissier — encaissements et reçus (ne peut pas annuler) |
| `rh@batisseurs.demo` | Responsable RH — personnel, salaires, préparation de la paie |
| `prefet@batisseurs.demo` | Préfet des études — programmes, ouverture des périodes, validation des fiches, publication des bulletins |
| `enseignante@batisseurs.demo` | Enseignante — Français et Sciences dans les classes du primaire (« Mes cours ») |
| `secretaire@batisseurs.demo` | Secrétaire — élèves, ouverture des espaces parents, communiqués |
| `econome@batisseurs.demo` | Économe — stocks : articles, entrées, sorties, inventaires (validés par le comptable) |
| `parent@batisseurs.demo` | Parent — espace parent relié à un responsable de trois enfants inscrits |
| `proprietaire@colombe.demo` | Propriétaire — Complexe Scolaire La Colombe (CDF) |
| `comptable@colombe.demo` | Comptable **et** caissier — La Colombe |
| `econome@colombe.demo` | Économe — La Colombe |
| `parent@colombe.demo` | Parent — La Colombe |
| `rh@colombe.demo` | Responsable RH — La Colombe (la paie y est validée par la directrice) |
| `enseignant.partage@ecoles.demo` | Enseignant de mathématiques aux Bâtisseurs, enseignant + préfet à La Colombe |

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

Scénario navigateur hors ligne (application construite et lancée avec
`next start`, API démarrée, données de démonstration) :

```bash
BASE_URL=http://localhost:3000 EMAIL=caissier@batisseurs.demo PASSWORD='Demo!2026-erp' \
  node scripts/e2e-offline.mjs
```

## Documentation

- [Architecture et schéma de la base](docs/architecture.md)
- [Sécurité](docs/securite.md)
- [Installation et déploiement](docs/installation.md)
- [Sauvegarde, restauration, reprise après incident](docs/sauvegarde.md)
- [Guide utilisateur](docs/guide-utilisateur.md)
- [Validation de la Phase 1](docs/validation-phase1.md)
- [Validation de la Phase 2](docs/validation-phase2.md)
- [Validation de la Phase 3](docs/validation-phase3.md)
- [Validation de la Phase 4](docs/validation-phase4.md)
- [Validation de la Phase 5](docs/validation-phase5.md)
- [Validation de la Phase 6](docs/validation-phase6.md)
- [Validation de la Phase 7](docs/validation-phase7.md)
- [Validation de la Phase 8](docs/validation-phase8.md)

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
