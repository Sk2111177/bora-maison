# Validation de la Phase 2 — élèves, inscriptions, classes, années scolaires

Résultat : `npm test` → **88 tests, 88 réussis, 0 échec** (43 de la Phase 1,
qui passent toujours, + 45 nouveaux), sur PostgreSQL 16 réel, sans simulation
de base de données.

## Correspondance avec le cahier de tests (section J)

| # | Scénario | État | Preuve |
|---|---|---|---|
| 2 | Inscrire des élèves dans chaque établissement | ✅ | `academics.test.ts` : élèves, responsables et inscriptions dans les écoles A et B, matricules indépendants (A-00001 et B-00001) |
| 5-6 | Accès aux données d'une autre école refusé | ✅ | API : lecture, modification, ajout de responsable, inscription d'un élève de B dans une classe de A → 404 ; en-tête d'école falsifié → 403 ; exports sans données étrangères. Base : `rls.test.ts` § Phase 2 |
| 13 | Annulation et traçabilité | ✅ (scolarité) | changement de classe, départ et annulation motivés ; `enrollment_events` en ajout seul ; aucune suppression possible |
| 14 | Doubles soumissions | ✅ (scolarité) | 3 créations simultanées avec la même `clientRef` → 1 seul élève ; inscription rejouée → même inscription. Les paiements suivront en Phase 3 |

## Tests API (`test/academics.test.ts`)

**Années et niveaux**
- création ; la première année devient l'année en cours ; dates renvoyées sans décalage de fuseau ;
- chevauchement refusé (409 `OVERLAP`) ; date de fin avant le début, ou date
  inexistante (30 février), refusées (400) ;
- l'école B peut utiliser le même nom et les mêmes dates ;
- niveaux RDC chargés une seule fois (15, puis 0).

**Classes**
- nom unique par année ;
- niveau ou année d'une autre école refusés ;
- recopie de la structure d'une année vers l'autre.

**Élèves et inscriptions**
- création en une opération : élève, deux responsables, inscription ; noms en majuscules ;
- matricules séquentiels propres à chaque école ;
- frère ou sœur rattaché au même responsable ;
- doublon probable → 409 `POSSIBLE_DUPLICATE` avec la fiche existante, création possible après confirmation ;
- **3 envois simultanés** avec la même référence → un seul élève ;
- **capacité** : classe de 2 places, déjà 1 inscrit, 3 inscriptions simultanées → **exactement 1 acceptée**, les 2 autres `CLASS_FULL` ;
- une seule inscription par élève et par année (`ALREADY_ENROLLED`) ;
- inscription rejouée (même `clientRef`) → même inscription, `replayed: true` ;
- changement de classe : motif obligatoire, refusé vers une autre année (`DIFFERENT_YEAR`), historique « Inscription → Changement de classe » ;
- départ : date antérieure à l'inscription refusée, motif et date enregistrés, statut de l'élève mis à jour, deuxième départ refusé ;
- aucune route de suppression (404) ;
- recherche, filtre par classe, pagination ; tentative d'injection SQL et caractères `%` / `_` traités comme du texte ;
- statistiques par niveau et par sexe (les départs comptés à part) ;
- exports CSV : BOM UTF-8, `;`, cellule `=HYPERLINK(...)` neutralisée par une apostrophe, aucune donnée de l'autre école.

**Sections et classes parallèles** (ajout demandé pendant la validation)
- sections proposées chargées une seule fois ; section personnalisée ; code en double refusé ;
- l'école B ne voit pas les sections de A et peut utiliser le même code ; section d'une autre école refusée sur une classe (404) ;
- création groupée H1 SC A, B, C (capacité commune) ; nouvel envoi B, C, D → seule D est créée, B et C signalées ;
- même lettre autorisée pour un autre groupe (H1 A sans section) ; lettre invalide refusée ;
- « + classe parallèle » : prend la première lettre libre ; deux clics simultanés → E et F, jamais deux fois la même ;
- ordre d'affichage niveau → section → lettre ; lettre en double refusée en modification (409) ;
- la recopie vers l'année suivante conserve section et lettre ;
- enseignant : consultation des sections, création refusée (403).

**Permissions**
- enseignant : consultation autorisée ; création, export et clôture refusés (403) ;
- parent : aucun accès aux listes ni aux fiches d'élèves (403) ;
- secrétaire : crée et inscrit un élève, mais ne crée pas de classe (403).

**Clôture**
- motif obligatoire ; les inscriptions en cours passent à « terminée » (événement `completed`) ;
- année clôturée : création ou modification de classe et nouvelle inscription refusées (409 `YEAR_CLOSED`) ;
- réinscription groupée dans l'année suivante à partir de la classe précédente (l'élève d'une autre école glissé dans la liste est ignoré, `NOT_FOUND`) ;
- réouverture motivée ; clôture et réouverture présentes dans le journal d'audit avec leur motif.

## Tests en base (`test/rls.test.ts`, connexion directe `erp_app`)
- sans contexte : aucune ligne visible dans les 8 nouvelles tables ;
- école A : ne voit que ses lignes ; `UPDATE` / `DELETE` sur les lignes de B → 0 ligne ; `INSERT` au nom de B → refusé ;
- clés composites : élève de B dans une classe de A, classe de A avec un niveau de B, responsable de B rattaché à un élève de A → refusés (23503) ;
- inscription dont l'année n'est pas celle de la classe → refusée ;
- `DELETE` d'élève ou d'inscription → refusé (42501) ; historique non modifiable ;
- élève d'une inscription non modifiable ; année clôturée verrouillée par déclencheur ;
- chevauchement d'années refusé par la base (23P01) ;
- sections isolées par école, non rattachables à une classe d'une autre école ;
- même lettre interdite pour deux classes d'un même niveau et d'une même section ;
- compteurs de matricules indépendants par école.

## Vérifications manuelles
- Interface (Playwright, Chromium) avec les données de démonstration :
  - sections : chargement des sections proposées, création de H1 SC A, B, C depuis le formulaire, puis « + classe parallèle » → H1 SC D ;
  - pages vérifiées : tableau de bord avec graphique des effectifs, liste des élèves, fiche élève et parcours, classe, années et niveaux ;
  - parcours testés : création d'un élève avec responsable et inscription (redirection vers sa fiche), puis alerte de doublon à la seconde saisie identique ;
  - vue enseignant sans boutons de création ni d'export ;
  - affichage mobile 390 px.
- `npm run seed:demo` : 72 élèves fictifs (Les Bâtisseurs, P1–P6) et 40
  (La Colombe, M3–P3), une année précédente clôturée et l'année en cours.
  Relancer la commande ne duplique rien.

## Limites connues (non présentées comme faites)
- Choix du titulaire de classe : prévu dans le schéma et l'API
  (`homeroomMembershipId`), mais pas encore dans l'interface.
- Pas d'import d'élèves depuis un fichier Excel ou CSV.
- Pas de photo d'élève ni de pièces jointes : elles demandent le stockage
  d'objets privé, prévu avec les reçus (Phase 3).
- L'espace parent (lien `guardians.user_id`) arrive en Phase 7 ; le mode hors
  ligne en Phase 8.
- Les changements de classe et les départs se saisissent dans des boîtes de
  dialogue simples du navigateur. Une interface plus soignée reste à faire.
