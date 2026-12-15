# Validation de la Phase 6 — gestion pédagogique et bulletins

Résultat : **203 tests automatisés, 203 réussis** (`npm test` dans `apps/api`),
dont 24 nouveaux tests API et de calcul (`test/pedagogy.test.ts`) et 5 nouveaux
tests directement en base (`test/rls.test.ts`, § Phase 6). Les 174 tests des
phases 1 à 5 passent toujours.

## Correspondance avec le cahier des charges

| Exigence | Où c'est garanti | Preuve |
|---|---|---|
| Rôles enseignant, préfet des études, responsable pédagogique | Permissions `school.pedagogy.*`, `school.grades.*`, `school.reports.*` ; l'enseignant n'accède qu'aux cours où il est désigné (contrôle serveur sur son appartenance, `NOT_YOUR_COURSE`) | tests « un enseignant ne voit et ne saisit que ses cours », « « mes cours » : cours confiés et état des fiches » |
| Séparation des tâches | `validated_by <> submitted_by` (base) + 403 `SELF_VALIDATE_FORBIDDEN` (API) ; saisie, validation, publication et annulation sont des permissions distinctes | test « séparation des tâches : qui remet une fiche ne la valide pas » ; test en base « validation par soi-même refusée » |
| Pas de suppression ; corrections justifiées | Cotes jamais supprimées ; fiche validée figée ; renvoi et réouverture motivés ; publication jamais supprimée, annulation motivée seulement | tests « renvoi motivé… », « annulation motivée (direction) puis correction et republication » ; test en base « fiche validée : cotes figées, jamais supprimées » |
| Historique, audit | `grade_history` alimenté par déclencheur, en ajout seul ; circuit des fiches dans le journal d'audit | test « … historique complet » ; test en base « historique en ajout seul » |
| Pas de recalcul du passé | Bulletin publié = instantané figé ; une publication fige la période (ni réouverture ni conduite) ; maxima figés dès qu'une fiche existe | tests « une publication fige la période », « maxima figés dès qu'une fiche existe » ; test en base « contenu publié immuable » |
| Cohérence des cotes | Note ≤ maximum, élève de la classe, période ouverte, fiche en brouillon : tout contrôlé en base | tests « cotes bornées par le maximum ; élève d'une autre classe refusé ; tout ou rien », « saisie impossible tant que la période n'est pas ouverte », « période clôturée » |
| Bulletins exacts | Calcul pur en entiers : pourcentage au dixième, absences, totaux de tranche, places ex aequo | tests de calcul sans base ; publication contrôlée (76,7 % / 60 % / 60 % / 30 % ; places 1, 2, 2, 4) |
| Publication seulement si complet | `NOT_READY` en base et dans l'API, avec la liste des fiches manquantes ; classe sans cours ou sans élève refusée | test « publication : fiches validées exigées » ; test en base « publication seulement si tout est validé » |
| Année clôturée en lecture seule | `guard_closed_year` sur les nouvelles tables | test « plus aucune écriture pédagogique » |
| Isolation entre écoles | RLS sur les 9 nouvelles tables, clés composites | tests en base (lecture, écriture, référence croisée) et API (404) |

## Tests API et calcul (`test/pedagogy.test.ts`, 24 tests)

- **Calcul (sans base)** : arrondi au dixième (demi supérieur, en entiers) ;
  colonnes de tranche et total général seulement quand complets ; absence non
  justifiée = 0 comptée, justifiée exclue ; places ex aequo.
- **Organisation** : modèle de cours sans doublon, code unique, réservé aux
  gestionnaires ; barèmes usuels (trimestres au primaire, semestres au
  secondaire) ; cours d'une classe (examen = 2 × période par défaut,
  enseignant, doublon refusé) ; titulaire.
- **Saisie** : cloisonnement par enseignant ; période non ouverte ; maximum,
  élève étranger à la classe, enregistrement tout ou rien ; remise complète
  exigée puis verrouillage ; renvoi motivé, correction, validation,
  historique ; pas d'auto-validation ; maxima figés, enseignant réaffectable,
  cours non supprimable ; conduite réservée au titulaire ; « mes cours ».
- **Bulletins** : aperçu provisoire et vue d'ensemble ; publication refusée
  puis acceptée, instantané vérifié ; période figée ; palmarès CSV ;
  annulation par la direction, réouverture, correction, republication
  (63,3 %) ; période clôturée.
- **Isolation et année clôturée**.

## Tests en base (`test/rls.test.ts` § Phase 6, connexion directe `erp_app`)

- Chaque école ne voit que ses cours, cotes et bulletins ; rien sans contexte.
- Écriture chez une autre école ou visant ses objets refusée (RLS, clés
  composites).
- Fiche validée : cotes figées, jamais supprimées ; historique en ajout seul.
- Cote au-delà du maximum et validation par soi-même refusées.
- Publication seulement si tout est validé ; contenu publié immuable.

## Vérifications manuelles

- `next build` et `tsc --noEmit` du web : sans erreur.
- `npm run seed:demo` sur une base vierge, puis une seconde fois (rien n'est
  dupliqué). La pédagogie de démonstration passe **par les services de
  l'API** (connexion `erp_app`, RLS active) : Bâtisseurs 6 classes, 108
  fiches, 7 publications ; La Colombe 3 classes, 54 fiches, 4 publications.
  Périodes P1, P2 et EX1 ouvertes ; P1 publiée pour toutes les classes, P2
  pour une classe ; une fiche en brouillon et une remise par école, les
  autres validées par une autre personne que l'auteur.
- Navigateur (Playwright), Institut Les Bâtisseurs : l'enseignante voit
  « Mes cours », saisit et remet une fiche de Français ; un cours qui ne lui
  est pas confié affiche « Ce cours ne vous est pas confié » ; une note de 25
  sur 20 ou « 12,345 » est signalée et bloque l'enregistrement ; le préfet
  valide la fiche et consulte l'historique ; aperçu, palmarès et bulletin
  d'un élève corrects, impression ; classe sans cours : « Publication
  impossible : aucun cours… » ; le caissier n'a aucun menu pédagogique ;
  affichage mobile correct. Erreurs console : seulement le 401 attendu avant
  connexion et le 403 attendu sur le cours non confié.

## Limites connues (non présentées comme faites)

- Pas d'emploi du temps ni d'appel quotidien des présences (les absences du
  bulletin sont saisies par période par le titulaire).
- Pas de délibération ni de décision de fin d'année (admis, ajourné,
  redoublant) et pas de passage automatique dans la classe supérieure.
- Un élève qui change de classe en cours d'année : ses cotes restent attachées
  à l'ancienne classe ; elles ne sont pas reportées sur le bulletin de la
  nouvelle.
- Seuil de réussite fixé à 50 % (non paramétrable par école).
- Pas d'espace parent ni élève pour consulter les bulletins (prévu en
  Phase 7).
- Pas de génération PDF côté serveur : les bulletins s'impriment depuis le
  navigateur (enregistrement en PDF possible par l'impression).
- Le titulaire est désigné sur la fiche de la classe (Phase 2), pas dans
  l'écran pédagogique.
- L'instantané publié n'est pas régénéré automatiquement : toute correction
  passe par annulation puis republication.
- Un seul barème par classe ; les maxima d'un cours ne sont plus modifiables
  dès que des cotes existent.
