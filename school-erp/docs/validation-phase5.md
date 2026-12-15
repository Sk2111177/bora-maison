# Validation de la Phase 5 — ressources humaines et paie

Résultat : **174 tests automatisés, 174 réussis** (`npm test` dans `apps/api`),
dont 19 nouveaux tests API et de calcul (`test/payroll.test.ts`) et 5 nouveaux
tests directement en base (`test/rls.test.ts`, § Phase 5). Les 150 tests des
phases 1 à 4 passent toujours ; deux assertions ont été adaptées : le plan
comptable d'une nouvelle école compte désormais 39 comptes (5 comptes de paie
ajoutés).

Point J.12 du cahier des charges — « Générer une paie et vérifier les
écritures comptables » : couvert par les tests « préparation », « validation »
et « écriture de paie » ci-dessous, et vérifié à l'écran (voir § Vérifications
manuelles).

## Correspondance avec le cahier des charges

| Exigence | Où c'est garanti | Preuve |
|---|---|---|
| Paie générant ses écritures | Validation ⇒ écriture `payroll` (garde différée `NOT_POSTED` en base) ; versement ⇒ écriture `payroll_payment` | tests « écriture de paie : charges au débit… », « versement des nets… », « paie validée sans écriture refusée » (base) |
| Partie double, équilibre | Déclencheurs d'équilibre de la Phase 4 | toutes les écritures de paie testées équilibrées ; balance équilibrée après annulations |
| Séparation des tâches | `validated_by <> created_by` (base) + 403 API ; permissions distinctes préparer / valider / verser | tests « validation : jamais par le préparateur », « le propriétaire qui prépare ne valide pas lui-même », RH sans droit de versement |
| Pas de suppression ; annulation justifiée | Fiches jamais supprimées ; paie validée figée (déclencheurs) ; annulation = contre-passation motivée | tests « paie validée figée », « annulation : impossible si versée ; sinon contre-passation », « bulletins figés ensuite » (base) |
| Historique, pas de recalcul du passé | Éléments de salaire datés et immuables ; bulletins avec copie de la fiche, base et taux appliqués ; taux de change figé sur la paie et l'avance | tests « éléments de salaire datés… », « changement de salaire dans le mois payé refusé » |
| USD et CDF jamais additionnés | Bulletin dans la devise de paie de l'employé ; totaux par devise ; versement par devise de caisse | tests « préparation » (USD et CDF), « versement… change au jour du versement » |
| Multidevise : taux, contre-valeur, écarts | Dette 421 soldée au taux de la paie, caisse au taux du jour, écart en 676/776 | test « versement » : 421 à 2 800, caisse à 2 900, gain de change 776 |
| Confidentialité des salaires | Fiche sans salaires sans `school.payroll.read` ; caissier sans accès | tests « secrétaire consulte sans salaires, caissier exclu » |
| Pas d'auto-attribution | Compte utilisateur lié à la fiche ⇒ ni salaire, ni prime, ni avance pour soi | tests « on ne fixe pas son propre salaire », prime refusée pour soi |
| Isolation entre écoles | RLS sur les 10 nouvelles tables, clés composites | tests en base (lecture, écriture, référence croisée) et API (404) |
| Idempotence | `clientRef` sur avances et versements | test « rejeu » d'une avance |

## Tests API et calcul (`test/payroll.test.ts`, 19 tests)

- **Calcul (sans base)** : prorata et taux arrondis au centime (demi vers le
  haut) ; net jamais négatif ; avance limitée au net disponible.
- **Personnel** : création par le RH (matricule `EMPnnnn`), secrétaire en
  lecture sans salaires, caissier refusé, fin de contrat avant embauche
  refusée ; augmentation = ancien élément clos la veille + nouveau ; date
  antérieure refusée ; devise de paie figée (`PAY_CURRENCY_LOCKED`) ;
  impossible de fixer sa propre rémunération ; suspension motivée.
- **Cotisations** : taux indicatifs chargés par la comptabilité (pas par le
  RH), rechargement sans doublon, compte de dette obligatoire, taux > 100 %
  refusé.
- **Avances** : RH sans droit de décaisser ; caisse d'une autre devise refusée ;
  solde insuffisant refusé ; mensualité > montant refusée ; rejeu idempotent ;
  écriture 4211 / caisse.
- **Paie mensuelle** : calcul vérifié au centime (brut 550, base soumise 500,
  CNSS 25, IPR 30, avance 100, net 395, charges patronales 71 ; employée en
  CDF embauchée le 11 : prorata) ; mois futur refusé ; doublon refusé ; prime
  ajoutée et bulletin recalculé ; absence supérieure au brut refusée ;
  validation par le préparateur refusée ; taux modifié après calcul ⇒
  `RECOMPUTE_REQUIRED` puis recalcul ; écriture contrôlée ligne à ligne
  (6611 USD et CDF, 6641, 421, 431 = 26 + 67,60, 447, 4211) ; paie figée ;
  avance déjà retenue non annulable ; versement USD puis CDF après hausse du
  taux (écart de change) ; paie versée non annulable ; annulation des
  versements puis de la paie (avance rétablie) ; nouvelle paie du mois ;
  balance équilibrée ; exports CSV, refus à la secrétaire.
- **Départ et isolation** : départ motivé, éléments clos à la date, fiche
  figée ; une autre école ne voit ni le personnel, ni les paies, ni les
  bulletins et ne peut agir dessus ; école en CDF : le propriétaire qui
  prépare ne valide pas.

## Tests en base (`test/rls.test.ts` § Phase 5, connexion directe `erp_app`)

- Isolation des 10 tables ; rien sans contexte d'école.
- Écriture chez une autre école refusée (RLS) ; élément de salaire pointant
  vers l'employé d'une autre école refusé (clé composite).
- Élément de salaire non modifiable, sans chevauchement (`23P01`), dans la
  devise de paie ; devise de paie figée ; sortie sans date ni motif refusée.
- Paie validée par son préparateur refusée ; validée sans écriture refusée
  (`NOT_POSTED`) ; bulletin incohérent refusé (`PAYSLIP_INCONSISTENT`) ;
  bulletin d'une paie validée non modifiable.
- Une seule paie active par mois.

## Vérifications manuelles

- `next build` et `tsc --noEmit` du web : sans erreur.
- `npm run seed:demo` sur une base vierge, puis une seconde fois (rien n'est
  dupliqué). La paie de démonstration passe **par les services de l'API**
  (connexion `erp_app`, RLS active) : 8 employés aux Bâtisseurs, 6 à La
  Colombe ; une augmentation, un départ en cours de mois (prorata), une
  avance retenue, une prime ; paies M-2 et M-1 validées (versées selon les
  fonds disponibles en démonstration), mois courant en brouillon. Contrôles :
  0 écriture déséquilibrée, aucun solde de caisse négatif.
- Navigateur (Playwright), Institut Les Bâtisseurs : le RH voit Personnel et
  Paie, ouvre une fiche, recalcule le brouillon, ne voit pas « Valider » ; le
  comptable valide (message « Paie validée et comptabilisée »), tente un
  versement refusé pour solde insuffisant (message clair), ouvre le bulletin
  imprimable ; balance toujours équilibrée ; le caissier n'a ni Personnel ni
  Paie dans le menu ; affichage mobile (390 px) correct. Seule erreur console :
  le 401 attendu de la sonde `/auth/me` avant connexion.

## Limites connues (non présentées comme faites)

- **IPR** : le barème progressif n'est pas calculé ; l'IPR est une retenue
  fixe saisie par employé.
- **Taux de cotisation** : les taux proposés (CNSS 5 % / 13 %, INPP 1 %,
  ONEM 0,2 %) sont indicatifs ; pas de plafond de cotisation, pas de taux
  différencié selon la taille de l'école. L'école doit les vérifier.
- **Reversement des cotisations** aux organismes : pas d'écran dédié ; il se
  saisit en écriture manuelle (ou dépense) depuis l'état des cotisations.
- **Date de l'écriture de paie** = jour de la validation (pas le dernier jour
  du mois) ; une paie validée en retard est donc comptabilisée à la date de
  validation.
- **Un seul montant par élément et par mois** : si un salaire change en cours
  de mois, la version la plus récente s'applique au mois entier (pas de
  prorata entre deux montants).
- **Personnes suspendues** : exclues entièrement de la paie, sans prorata des
  jours travaillés avant la suspension (ajouter une prime ponctuelle si
  nécessaire).
- Pas de gestion des congés, présences, heures, ni de contrats/documents
  scannés ; pas de bulletin consultable par l'employé lui-même (prévu avec
  les espaces personnels).
- Versement par lot : tous les bulletins dus d'une devise, ou une liste
  choisie via l'API ; l'écran verse tout ce qui reste dû dans la devise de la
  caisse choisie.
- Comme pour les dépenses, le contrôle de solde porte sur le solde courant de
  la caisse, pas sur le solde à la date saisie.
