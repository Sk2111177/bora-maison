# Validation de la Phase 4 — comptabilité en partie double, caisses, dépenses, rapports

Résultat : **150 tests automatisés, 150 réussis** (`npm test` dans `apps/api`),
dont 21 nouveaux tests API (`test/accounting.test.ts`) et 7 nouveaux tests
directement en base (`test/rls.test.ts`, § Phase 4). Les 122 tests des phases
1 à 3 passent toujours ; un seul a été adapté : l'insertion directe d'un
paiement en SQL doit désormais passer son écriture (règle « paiement ⇒
écriture » imposée par la base).

## Correspondance avec le cahier des charges

| Exigence | Où c'est garanti | Preuve |
|---|---|---|
| Comptabilité en partie double | Déclencheurs différés d'équilibre (base) | tests « écriture déséquilibrée refusée par la base », « balance équilibrée » |
| Chaque paiement / annulation comptabilisé | `acc_post_payment`, `acc_post_payment_cancel` + garde différée `NOT_POSTED` | tests « paiement en espèces USD… », « annulation d'un paiement… », « paiement sans écriture refusé » |
| Pas de suppression des opérations validées | Écritures, lignes, arrêtés en ajout seul ; pas de `DELETE` accordé | test « écritures en ajout seul » |
| Annulation par contre-écriture justifiée | `reversal_of` unique + motif | tests annulation paiement, dépense, virement, contre-passation manuelle (une seule fois) |
| Montant et devise d'origine, taux, contre-valeur | Colonnes de `journal_lines` | tests « paiement USD d'un frais en CDF », « école en CDF : paiement en USD converti » |
| USD et CDF jamais additionnés directement | Caisses mono-devise (base) ; totaux par devise | test « caisse USD ne reçoit pas de ligne en CDF » ; écran Trésorerie |
| Historique des taux, pas de recalcul | Taux et contre-valeur figés dans chaque ligne / dépense | test « dépense en CDF sur école USD : taux du jour figé » |
| Séparation des tâches | `decided_by <> requested_by` (base) + 403 API ; permissions par rôle | tests « on ne valide jamais sa propre demande », « caissier : ni valider ni annuler », virement/écriture manuelle refusés au caissier |
| Isolation entre écoles | RLS sur les 7 nouvelles tables, clés composites | tests « chaque école ne voit que son plan comptable… », « impossible d'écrire dans la comptabilité d'une autre école », test API d'isolation (404 / 403) |
| Idempotence | `clientRef` sur dépenses et virements | test « rejeu idempotent » d'une dépense |

## Tests API (`test/accounting.test.ts`, 21 tests)

- **Plan comptable** : 34 comptes créés pour chaque nouvelle école ;
  inscription → 7061, minerval → 7062, autres → 7068 par défaut ; création de
  compte (nature cohérente avec la classe, doublon refusé, caissier refusé) ;
  compte système non désactivable.
- **Encaissements** : espèces USD → `5711 D 20 / 7061 C 20` ; mobile money
  USD pour un frais en CDF → `5551 D 5 / 7068 C 5` ; caisse choisie à
  l'encaissement (devise contrôlée) ; annulation → contre-passation liée,
  motif recopié, solde rétabli, contre-passation directe refusée
  (`SOURCE_MANAGED`) ; école en CDF payée en USD → `5711 D 10 USD [28 000 CDF]`.
- **Dépenses** : demande par le caissier, rejeu idempotent, aucune sortie
  d'argent avant validation ; compte de produit ou date future refusés ;
  validation par le comptable → `6047 D / 5711 C` ; auto-validation refusée
  (403 `SELF_VALIDATE_FORBIDDEN`) ; rejet avec motif obligatoire ; solde
  insuffisant → 409 `INSUFFICIENT_FUNDS` et dépense toujours en attente ;
  dépense en CDF sur école USD (14 000 CDF = 5,00 USD au taux 2 800), puis
  annulation → solde de la caisse CDF rétabli.
- **Trésorerie** : change de 10 USD contre 29 000 CDF →
  `5712 D 29 000 CDF [10,36] / 5711 C 10 / 776 C 0,36` (gain de change) ;
  virement refusé si solde insuffisant, si même compte, si compte non
  trésorerie, si montant reçu manquant pour un change ; annulation de
  virement unique ; arrêté juste (aucune écriture), écart sans justification
  refusé, manquant `6581 D / 5711 C 0,50`, excédent `5712 D / 7581 C`.
- **Écritures manuelles et états** : déséquilibre refusé (`UNBALANCED`),
  compte de trésorerie dans une autre devise refusé, caissier refusé ;
  contre-passation unique ; écriture en CDF dont les contre-valeurs arrondies
  diffèrent de 0,01 USD → écart en 776 ; balance équilibrée, grand livre égal
  au solde de caisse, compte de résultat attendu compte par compte ; export
  CSV ; isolation complète entre écoles ; en-tête `X-Tenant-Id` falsifié
  refusé.
- **Verrous** : changement de devise de référence après paiement → 409
  `BASE_CURRENCY_LOCKED` ; clôture : jour courant refusé, caissier refusé,
  dépense en attente bloquante, écriture et **encaissement antidaté** dans la
  période → 409 `PERIOD_LOCKED`, retour en arrière refusé
  (`LOCK_BACKWARDS`) ; contrôle global : aucune écriture déséquilibrée, aucun
  paiement sans écriture.

## Tests en base (`test/rls.test.ts` § Phase 4, connexion directe `erp_app`)

1. Chaque école ne voit que ses lignes dans les 7 tables ; sans contexte, rien.
2. Insertion pour une autre école refusée ; ligne de A sur un compte de B
   refusée (clé composite) ; `acc_create_entry` pour une autre école refusé.
3. `UPDATE` / `DELETE` sur écritures et lignes refusés ; devise d'un compte
   immuable.
4. Écriture déséquilibrée et écriture à une seule ligne refusées
   (`SET CONSTRAINTS ALL IMMEDIATE` → HINT `UNBALANCED`).
5. Ligne en CDF sur une caisse USD refusée (`CURRENCY_MISMATCH`).
6. Paiement inséré sans écriture refusé (`NOT_POSTED`).
7. Écriture dans une période clôturée refusée (`PERIOD_LOCKED`).

## Vérifications manuelles

- Migration appliquée sur la base de développement existante : plan
  comptable créé pour les 2 écoles et **reprise des écritures de tous les
  paiements déjà enregistrés** (235 et 134 écritures), toutes équilibrées.
- `npm run seed:demo` sur une base vierge, puis une seconde fois (aucun
  doublon) : par école, 11 dépenses (7 validées, 1 annulée, 1 rejetée,
  2 en attente), 1 dépôt en banque, 1 change USD → CDF (avec perte de change),
  2 arrêtés de caisse (un juste, un manquant de 1 USD justifié) ; 0 écriture
  déséquilibrée, **0 solde de caisse négatif à aucun moment** (solde
  progressif contrôlé en SQL).
- Interface (Playwright, Chromium), comptes de démonstration :
  - comptable : Trésorerie (soldes par devise, mouvements), Dépenses
    (validation d'une demande du caissier), Comptabilité — journal, grand
    livre (ouvert depuis la balance), balance « équilibrée », compte de
    résultat avec graphique, plan comptable, écriture manuelle, clôture ;
    affichage mobile 390 px ;
  - caissier : menu sans « Comptabilité », aucun bouton Valider / Annuler sur
    les dépenses, pas de formulaire de virement, formulaire d'arrêté de caisse
    présent ;
  - aucune erreur JavaScript (seule erreur console : la vérification de
    session de la page de connexion, avant authentification — comportement
    existant).
- `next build` et `tsc --noEmit` (web) sans erreur.

## Limites connues (non présentées comme faites)

- **Comptabilité de trésorerie pour les frais scolaires** : un frais est
  constaté en produit au moment de l'encaissement, pas lors de sa facturation.
  Les créances (frais dus non payés) sont suivies dans le module Finances
  (« Impayés »), pas en classe 4. Les réductions ne produisent donc pas
  d'écriture.
- Pas de clôture d'exercice automatisée (report à nouveau, bilan
  d'ouverture), ni de bilan (actif / passif) : seuls journal, grand livre,
  balance et compte de résultat sont fournis.
- Pas de rapprochement bancaire (relevé importé), pas de pièces jointes
  (scan des factures) sur les dépenses.
- L'annulation d'un paiement n'exige pas que l'argent soit encore en caisse :
  une caisse peut donc devenir négative après coup ; elle apparaît alors en
  rouge dans la Trésorerie. Les dépenses et virements, eux, sont refusés si le
  solde est insuffisant.
- Le contrôle de solde porte sur le solde **actuel** du compte, pas sur le
  solde à la date (éventuellement passée) de la dépense.
- Pas de paie (Phase 5), pas de fournisseurs suivis individuellement
  (compte 401 global), pas de budgets.
- Les montants du compte de résultat et de la balance sont en devise de
  référence uniquement (les caisses gardent leur solde dans leur devise).
- La base de développement existante contient des paiements de l'ancien jeu
  de démonstration (numérotation non chronologique) : leurs écritures
  reprennent cet ordre. Une base recréée avec `seed:demo` n'a pas ce défaut.
- Motifs (annulation, rejet, contre-passation) saisis dans des boîtes de
  dialogue simples du navigateur.
