# Validation de la Phase 8 — PWA hors ligne, synchronisation, sécurité, déploiement

Résultat : **248 tests automatisés, 248 réussis** (`npm test` dans `apps/api`).
Nouveaux : 24 tests (`test/security.test.ts`). Les 224 tests des phases 1 à 7
passent toujours (un test de la Phase 7 a été ajusté : un mouvement sur
l'article d'une autre école renvoie désormais 404 au lieu de 400).

En plus : un **scénario navigateur de bout en bout** (`scripts/e2e-offline.mjs`,
Chromium piloté par Playwright, application construite en production), exécuté
**3 fois de suite sans échec**, et un **test réel de restauration** de la base
de démonstration complète.

## Correspondance avec le cahier des charges (section H et I)

| Exigence | Où c'est garanti | Preuve |
|---|---|---|
| PWA installable (ordinateurs, téléphones, tablettes) | Manifeste (icônes PNG 192/512 + maskable, raccourci « Saisie hors ligne »), service worker `public/sw.js`, page `/hors-ligne` disponible sans réseau | e2e : page servie hors ligne, page jamais visitée → repli sur `/hors-ligne` |
| Synchronisation sécurisée | Envoi aux mêmes routes que la saisie en ligne (session, CSRF, origine, permissions, RLS) ; aucune route « de synchronisation » privilégiée ; arrêt sur session expirée, MFA exigée, école refusée, limitation de débit | test « paiement hors ligne : enregistré à la synchronisation… », e2e étape 8 |
| Données sensibles protégées sur l'appareil | Chiffrement AES-GCM 256, clé WebCrypto **non exportable** par utilisateur, identifiant utilisateur en données authentifiées ; données préparées minimales (aucun montant, aucune quantité) ; effacement à la déconnexion ; l'API n'est jamais mise en cache | e2e étapes 6 et 10 (aucun nom ni matricule en clair dans IndexedDB ; coffre vide après déconnexion) ; test « caissier : élèves inscrits, sans aucun montant ; économe : articles sans quantité ; audité » |
| Paiement hors ligne non considéré comme encaissé avant confirmation | Statut « En attente — non encaissé » ; bon provisoire marqué « CE N'EST PAS UN REÇU » ; le reçu officiel n'existe qu'après la réponse du serveur, qui revérifie reste à payer, taux, droits | e2e étapes 5 et 8 ; test « saisie trop ancienne, datée dans le futur, sans référence, ou réutilisée : refusée… » (dont `OVERPAYMENT`) |
| Conflits de synchronisation | Le serveur fait foi : refus métier (trop-perçu, stock insuffisant, élève introuvable, saisie trop ancienne) → opération « Refusé — non enregistré » avec le motif, jamais réessayée en boucle | tests `OVERPAYMENT`, `STOCK_INSUFFICIENT`, `OFFLINE_TOO_OLD`, `OFFLINE_CLOCK` |
| Doubles soumissions | Référence client unique + verrou transactionnel ; renvoi tardif d'une opération déjà enregistrée → même paiement (`replayed`) | tests « envois simultanés de la même saisie (double clic, deux onglets) : un seul paiement » (6 envois), « une saisie déjà enregistrée reste reconnue même renvoyée tard », e2e étape 9 (exactement un paiement de plus) |
| Date de saisie hors ligne traçable et non falsifiable a posteriori | Colonne `offline_captured_at` immuable (déclencheur), bornée par une contrainte (≤ création + 10 min), ≤ 7 jours, affichée sur le reçu et dans l'audit | test « en base : l'heure de saisie hors ligne est immuable et jamais postérieure à l'enregistrement » |
| MFA pour les comptes sensibles | Paramètre de sécurité par école ; blocage `SCHOOL_MFA_REQUIRED` des comptes à droits sensibles sans MFA ; le responsable doit avoir lui-même la MFA pour l'exiger | tests « qui l'exige doit avoir activé sa propre MFA », « compte sensible sans MFA : seul le contexte est lisible… », « compte non sensible : aucun changement… », « après activation de sa MFA… » |
| Protection contre l'injection SQL | Requêtes paramétrées ; validation zod | tests « injection dans la recherche, l'identifiant, le filtre d'audit » ; nom malveillant stocké tel quel |
| Contrôle d'accès | Matrice IDOR inter-écoles → 404 ; en-tête d'école forgé → `TENANT_ACCESS_DENIED` ; affectation de masse refusée | tests « IDOR », « mass assignment » |
| Gestion des sessions | Cookie falsifié ou révoqué → 401 ; jeton CSRF d'une autre session refusé ; origine non autorisée refusée | tests correspondants |
| Limitation des tentatives | Limiteur global (429) en plus du verrouillage de compte (Phase 1) | test « 429 » |
| HTTPS, en-têtes | HSTS, CSP, `nosniff`, `X-Frame-Options`, `no-store`, pas de `X-Powered-By` ; démarrage refusé en production avec des secrets par défaut ou sans `ALLOWED_ORIGINS` | tests « en-têtes », « configuration de production dangereuse » |
| Sauvegardes automatiques testées par restauration | Service `backup` (quotidien) + `restore-check` (hebdomadaire) ; `restore-verify.sh` | exécution réelle ci-dessous |
| Analyse des dépendances | `npm audit --omit=dev --audit-level=high` dans la CI | 0 vulnérabilité au moment de la livraison |

## Tests d'acceptation de la section J

| # | Test demandé | Preuve automatisée |
|---|---|---|
| 1 | Créer deux établissements indépendants | `api.test.ts` « la plateforme crée l'établissement… », « chaque école reçoit ses 10 rôles par défaut, indépendants » |
| 2 | Inscrire des élèves dans chaque établissement | `academics.test.ts` (inscriptions par école) ; données de démonstration des deux écoles |
| 3 | Enregistrer des paiements différents | `finance.test.ts` « paiement en USD… », « paiement en CDF… » |
| 4 | Rapports distincts | `finance.test.ts` « journal de caisse : totaux par devise… », `accounting.test.ts` « balance équilibrée… » (chaque école ses chiffres) ; `rls.test.ts` |
| 5–6 | Tenter d'accéder aux données d'une autre école ; accès refusé | `api.test.ts` « le propriétaire de A est refusé sur B… », `finance.test.ts` « B ne peut ni lire ni encaisser ni annuler chez A », `security.test.ts` (matrice IDOR), `rls.test.ts` (directement en base) |
| 7 | Paiement en USD | `finance.test.ts` « paiement en USD réparti sur les frais les plus anciens ; reçu numéroté » |
| 8 | Paiement en CDF | `finance.test.ts` « paiement en CDF… » |
| 9 | Devise différente de celle des frais | `finance.test.ts` « paiement en CDF d'un frais en USD… », `accounting.test.ts` « école en CDF : paiement en USD converti… » |
| 10 | Conversions et taux historiques | `finance.test.ts` « un nouveau taux ne recalcule jamais un paiement passé », « taux du jour enregistré, avec historique » |
| 11 | Dépense et mise à jour de la caisse | `accounting.test.ts` « validation par une autre personne : écriture charge / caisse… », « solde insuffisant : validation refusée » |
| 12 | Paie et écritures comptables | `payroll.test.ts` « écriture de paie : charges au débit, net et organismes au crédit, par devise » |
| 13 | Annuler une opération et vérifier la traçabilité | `finance.test.ts` « annulation par un responsable : … reçu visible comme annulé », `accounting.test.ts` « annulation par contre-passation », audit contrôlé dans les tests |
| 14 | Doubles soumissions | `finance.test.ts` « double soumission (même référence client) : un seul paiement, même reçu », « deux caissiers… un seul passe », `security.test.ts` « envois simultanés de la même saisie… », e2e |
| 15 | Interruptions de connexion et synchronisation | `scripts/e2e-offline.mjs` (coupure réseau réelle du navigateur, saisie, retour du réseau, confirmation par le serveur) ; `security.test.ts` (renvois tardifs, refus, bornes de date) |
| 16 | Restauration d'une sauvegarde | `scripts/restore-verify.sh`, exécution réelle ci-dessous |

## Scénario navigateur (`scripts/e2e-offline.mjs`)

1. Connexion du caissier ; installation du service worker, rechargement sous son contrôle.
2. Choix d'un élève ayant un reste à payer en USD.
3. « Préparer cet appareil ».
4. **Coupure du réseau** (mode hors ligne du navigateur) puis rechargement : la page s'affiche.
5. Encaissement de 5 USD enregistré sur l'appareil : « En attente — non encaissé ».
6. Lecture brute d'IndexedDB : aucun nom ni matricule en clair.
7. Ouverture d'une page jamais visitée : repli sur la page hors ligne.
8. **Retour du réseau** : synchronisation automatique, « Confirmé par le serveur », numéro de reçu.
9. Exactement **un** paiement de plus côté serveur ; bouton de synchronisation inactif.
10. Déconnexion : coffre hors ligne vide.
11. Aucune erreur JavaScript pendant tout le scénario.

## Restauration réelle (J16)

Sauvegarde de la base de démonstration complète (toutes les phases, migration
`0010`) puis restauration dans une base temporaire :

```
backup ok: …/school_erp-20261215T044623Z.dump (712K)
school_erp-20261215T044623Z.dump: OK
restored into restore_check_20261215044654
row counts identical to source
RLS enabled on all tenant tables
erp_app without context sees 0 tenants
schema version: 0010_offline_security.sql
RESTORE TEST PASSED
```

## Pile Docker de production (vérifiée de bout en bout)

Images `school-erp-api` et `school-erp-web` construites, puis
`docker compose --profile backup up` avec des secrets générés :

- `migrate` applique les 10 migrations puis s'arrête ; `api` démarre en mode
  production et passe son contrôle de santé ; `web` répond.
- Création du premier super administrateur (`create-platform-admin.js`).
- Sauvegarde dans le conteneur `backup` puis `restore-verify.sh` dans le
  conteneur `restore-check` : `RESTORE TEST PASSED`.
- Démarrage **refusé** avec les secrets du fichier d'exemple, avec un secret
  « change-me » et avec `ALLOWED_ORIGINS` vide.
- Données de démonstration chargées dans cette pile d'essai jetable, puis :
  - scénario hors ligne `e2e-offline.mjs` **réussi** contre les images de
    production (service worker, CSP, chiffrement, synchronisation) ;
  - parcours automatique de **390 pages** avec 6 rôles (propriétaire,
    caissier, comptable, enseignante, parent, économe) : aucune erreur
    JavaScript, aucun blocage CSP, aucune erreur serveur.
- Correction apportée : `backup` et `restore-check` attendent désormais la fin
  des migrations (la toute première sauvegarde était sinon presque vide).

La CI GitHub (tests + `npm audit`) est **verte** sur la pull request.

## Vérifications manuelles

- `tsc --noEmit` et `next build` du web sans erreur ; en-tête CSP présent.
- `npm audit` (racine du projet) : 0 vulnérabilité.
- Captures d'écran mobiles de la page « Saisie hors ligne » (en attente puis confirmé).

## Limites connues (à lire avant la mise en production)

- **Périmètre hors ligne** : seuls les **encaissements** et les **mouvements de
  stock** peuvent être saisis hors ligne. Aucune consultation de données
  (soldes, fiches, rapports) n'est disponible sans réseau, volontairement :
  rien de sensible n'est stocké sur l'appareil.
- **Reste à payer et stock inconnus hors ligne** : un dépassement n'est
  détecté qu'à la synchronisation (l'opération est alors refusée, avec motif).
- **Protection sur l'appareil** : la clé de chiffrement est non exportable mais
  vit dans le même profil de navigateur. Elle protège contre une lecture
  occasionnelle des fichiers, pas contre un appareil compromis ou un profil
  partagé ouvert. Recommander un verrouillage de l'appareil et des sessions
  système distinctes.
- **Horloge de l'appareil** : la date de saisie hors ligne est une
  **déclaration** ; elle est bornée (pas dans le futur, ≤ 7 jours) et tracée,
  mais pas prouvée. Le paiement est daté du jour de saisie choisi par le caissier.
- **CSP** : `script-src` autorise encore `'unsafe-inline'` (scripts d'amorçage
  de Next.js) ; passer à des nonces est une amélioration prévue.
- **Limiteur de débit** en mémoire, par instance : à déplacer sur Redis si
  plusieurs instances de l'API.
- **Aucun test d'intrusion par un tiers** n'a été réalisé : recommandé avant
  la commercialisation.
- **Navigateurs réels** : testé sur Chromium (ordinateur et format mobile).
  Safari iOS, Firefox et les installations PWA sur appareils physiques n'ont
  pas été testés ici. Le profil `tls` (Caddy, certificat Let's Encrypt)
  nécessite un vrai nom de domaine et n'a pas pu être essayé.
- Aucun SMS ni e-mail n'est envoyé (aucun fournisseur configuré) ; pas de
  stockage objet pour les documents (logo par URL https).
