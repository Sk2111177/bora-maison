# Validation de la Phase 3 — frais, paiements, reçus, multidevise USD/CDF

Résultat : `npm test` → **122 tests, 122 réussis, 0 échec** (88 des phases 1
et 2, qui passent toujours, + 34 nouveaux), sur PostgreSQL 16 réel, sans
simulation de base de données.

## Correspondance avec le cahier de tests (section J)

| # | Scénario | État | Preuve |
|---|---|---|---|
| 3 | Enregistrer des paiements différents dans chaque école | ✅ | `finance.test.ts` : paiements dans l'école A (référence USD) et l'école B (référence CDF), numérotation des reçus indépendante (B commence à `-000001`) |
| 4 | Rapports distincts | ✅ (finances) | journal de caisse, impayés et tableau de bord de B vides de toute donnée de A ; rapports comptables en Phase 4 |
| 5-6 | Accès aux données d'une autre école refusé | ✅ | API : lecture d'un paiement, compte élève, encaissement, annulation, impression, réduction, application des tarifs sur des identifiants de A depuis B → 404 ; en-tête d'école falsifié → 403. Base : `rls.test.ts` § Phase 3 |
| 7 | Paiement en USD | ✅ | 50 USD répartis : 20 sur l'inscription (échéance la plus ancienne) puis 30 sur le minerval |
| 8 | Paiement en CDF | ✅ | 196 035 CDF sur un minerval en USD au taux 2 800,5 → 70,00 USD imputés, frais soldé exactement |
| 9 | Conversion USD ↔ CDF | ✅ | contre-valeur dans la devise de référence de chaque école (A : USD, B : 10 USD → 28 500 CDF) ; calcul en entiers |
| 10 | Taux historiques | ✅ | après un nouveau taux (3 100), le paiement passé garde 2 800,5 et 70,00 USD ; taux non modifiables en base |
| 13 | Annulation et traçabilité | ✅ (paiements) | annulation motivée, interdite à l'auteur, solde rétabli, reçu conservé avec mention ANNULÉ (y compris sur la page de vérification publique) ; aucune suppression possible |
| 14 | Doubles soumissions | ✅ | 2 envois simultanés avec la même `clientRef` → 1 paiement, même reçu ; référence réutilisée avec un autre montant → 409 |
| 11-12, 15 | Dépenses, paie, hors ligne | ⏳ Phases 4, 5, 8 | — |

## Tests API (`test/finance.test.ts`, 30 tests)

**Types de frais et tarifs**
- types proposés chargés une seule fois ; code en double refusé ; B ne voit pas les types de A ;
- montants transmis en chaîne exacte (`"20"` → `"20.00"`) ; refusés : `0`, négatif, 3 décimales, nombre JSON au lieu d'une chaîne, devise `EUR` ;
- caissier : création de tarif refusée (403) ; B ne peut pas créer de tarif sur l'année de A (404) ;
- une inscription crée automatiquement les frais de son niveau (un tarif de P2 ne touche pas un élève de P1) ;
- « Appliquer aux élèves inscrits » rattrape un élève inscrit avant les tarifs, puis 0 au second appel ;
- modifier un tarif ne change pas les frais déjà générés.

**Taux**
- sans taux : paiement en CDF refusé (`RATE_MISSING`), paiement en USD sur des frais en USD accepté sans taux (`fx_usd_cdf` vide) ;
- caissier : saisie refusée (403) ; date future, taux nul ou numérique (non chaîne) refusés ;
- taux de 30 jours → `RATE_STALE` et `usable: false` ;
- taux du jour à 6 décimales, historique conservé, invisible pour B.

**Encaissements et reçus**
- répartition automatique par échéance ; n° `AAAA-NNNNNN` consécutifs ;
- conversion CDF → USD exacte (voir tableau) ; reste à payer à 0 ;
- montant supérieur au reste → 409 `OVERPAYMENT` ; répartition dont la somme diffère du montant → 400 ; date future ou de plus de 60 jours → 400 ;
- **double soumission simultanée** → un seul paiement ;
- **deux caissiers encaissent le même solde au même instant** → exactement 1 accepté, l'autre 409 ; plus rien à payer ensuite (`NO_OUTSTANDING`) ;
- nouveau taux sans effet sur le passé ;
- impressions : ORIGINAL puis DUPLICATA, compteur serveur ;
- vérification publique sans session : uniquement établissement, n°, date, montant, devise, « K. Marie », statut ; jeton inconnu → 404, mal formé → 400.

**Annulations, réductions, séparation des tâches**
- caissier : annulation refusée (403) ; motif vide refusé ;
- le comptable ne peut pas annuler un paiement qu'il a lui-même encaissé (403 `SELF_CANCEL_FORBIDDEN`), le propriétaire le peut ;
- annulation : solde rétabli, deuxième annulation refusée, page publique « annulé » ;
- réductions : caissier refusé ; au-delà du reste → 409 `REDUCTION_TOO_HIGH` ; réduction puis retrait, soldes recalculés ;
- frais avec paiement : annulation refusée (`CHARGE_HAS_PAYMENTS`) ; frais ponctuel sans paiement annulé par le comptable, refusé au caissier.

**Rapports**
- journal du jour : 6 lignes dont 2 annulées exclues des totaux ; totaux USD et CDF séparés, par mode ; période inversée refusée ;
- export CSV : refusé au caissier ; BOM UTF-8, en-têtes, ligne annulée avec motif ;
- impayés par élève et par devise ; filtre « échéances dépassées » ;
- tableau de bord : facturé, reste à payer, taux en vigueur, 30 jours × 2 devises ;
- secrétaire : consulte le compte d'un élève mais n'encaisse pas ; enseignant : aucun accès aux finances (403).

**Isolation et immuabilité**
- voir tableau ci-dessus (# 5-6) ;
- même avec le rôle propriétaire du schéma : modifier le montant d'un paiement, « désannuler » un paiement, modifier une répartition ou le montant d'un frais → refusé par les déclencheurs.

## Tests en base (`test/rls.test.ts` § Phase 3, connexion directe `erp_app`)
- sans contexte : aucune ligne visible dans les taux, types de frais, frais dus, paiements, répartitions, ni dans la vue des soldes ;
- école A : ne voit que ses lignes ; solde calculé par la vue (100 − 40 = 60) ;
- paiement au nom de B → refusé (RLS) ; répartition d'un paiement de A sur un frais de B → refusée (clé composite) ;
- `DELETE` refusé sur les 7 tables ; modification d'un paiement ou d'un taux refusée ;
- `public_verify_receipt` : fonctionne sans contexte d'école, seulement avec le jeton exact.

## Vérifications manuelles
- Interface (Playwright, Chromium) avec les données de démonstration, connecté en caissier puis en comptable :
  - tableau de bord finances (cartes par devise, 2 graphiques de 30 jours) ;
  - encaissement complet : recherche « KAHINDO », choix de l'élève, paiement en CDF d'un frais en USD avec aperçu de la contre-valeur, confirmation, redirection vers le reçu, impression → mention ORIGINAL, QR code présent ;
  - page publique `/verifier/…` ouverte dans un navigateur sans session (mobile 390 px) : « Reçu authentique et valide » ;
  - le caissier ne voit pas le bouton « Annuler le paiement » ;
  - journal de caisse, impayés, taux, tarifs, carte « Compte de l'élève », tableau de bord sur mobile ;
  - aucune erreur JavaScript dans la console.
- `npm run seed:demo` sur une base vierge : 23 taux par école sur 66 jours, tarifs (inscription, 3 trimestres de minerval par niveau, bulletin en CDF), 166 paiements (Les Bâtisseurs) et 90 (La Colombe, devise de référence CDF), un paiement annulé et une réduction par école. Les familles paient dans l'ordre des échéances, les reçus sont chronologiques, aucun solde négatif. Relancer la commande ne duplique rien.

## Limites connues (non présentées comme faites)
- **Pas encore d'écritures comptables** : paiements et annulations ne
  produisent pas d'écriture en partie double. C'est l'objet de la Phase 4
  (caisses, plan comptable, rapprochements).
- Pas de trop-perçu ni d'avance : un montant supérieur au reste à payer est
  refusé, et l'on ne peut pas payer un frais qui n'existe pas encore.
- Pas de remboursement : on annule le paiement (avec motif) puis on
  ressaisit le bon.
- Un changement de classe ou un départ ne modifie pas automatiquement les
  frais : le comptable ajuste à la main (réduction ou annulation motivée).
- Reçu imprimé par le navigateur (format A4 / A5 selon l'imprimante) : pas de
  PDF généré par le serveur, pas d'envoi par SMS ou e-mail (Phase 7).
- Une seule paire de devises (USD/CDF), taux saisi à la main (pas de
  récupération automatique auprès de la Banque centrale).
- Encaissement hors ligne : Phase 8.
- Les réductions, l'ajout d'un frais ponctuel et les motifs se saisissent dans
  des boîtes de dialogue simples du navigateur.
