# Validation de la Phase 7 — parents, notifications, communiqués, stocks

Résultat : **224 tests automatisés, 224 réussis** (`npm test` dans `apps/api`).
Nouveaux : 16 tests API (`test/parents-stock.test.ts`) et 5 tests directement
en base (`test/rls.test.ts`, § Phase 7). Les 203 tests des phases 1 à 6
passent toujours.

## Correspondance avec le cahier des charges

| Exigence | Où c'est garanti | Preuve |
|---|---|---|
| Le parent ne voit que ses enfants | Lien `guardians.user_id` posé par le secrétariat ; chaque requête de l'espace parent passe par `app_my_students()` (compte connecté, école courante), sinon 404 ; reçus et bulletins vérifiés comme appartenant à l'enfant | tests « liste et fiche de ses enfants ; un autre élève est introuvable », « paiement : … reçu consultable » ; test en base « `app_my_students` » |
| Le tenant transmis par le navigateur n'est pas une preuve | Appartenance et permissions résolues côté serveur ; en-tête d'une autre école → `TENANT_ACCESS_DENIED` | test « liste et fiche de ses enfants… » |
| Permissions granulaires, pas d'élévation | `school.portal.access` (parent), `school.parents.manage`, `school.announcements.*`, `school.stock.*` ; le rôle Parent n'ouvre aucun module de gestion | tests « ouvert par le secrétariat (jamais par le caissier) », « le rôle Parent n'ouvre aucun module de gestion », « le caissier n'y accède pas » |
| Notifications fiables | Créées par des déclencheurs dans la même transaction que le paiement, l'annulation, la publication ou le retrait de bulletin, le passage sous le seuil ; RLS par utilisateur | tests « paiement : notification au parent… annulation notifiée », « bulletins : … publication et retrait notifiés », « stock bas : alerte aux gestionnaires du stock seulement », « chacun ne lit et ne marque que les siennes » ; test en base « notifications : propriété » |
| Pas de suppression ; corrections justifiées | Communiqués immuables, retrait motivé ; mouvements de stock en ajout seul, annulation par mouvement inverse motivé ; inventaire annulé avec motif ; retrait de l'accès parent motivé et audité | tests « retrait motivé, une seule fois », « annulation : motivée, par une autre personne, une seule fois », « motivé ; le compte perd l'espace parent » ; tests en base « règles du stock », « communiqué immuable » |
| Séparation des tâches | Annulation d'un mouvement et validation d'un inventaire par une autre personne (base et API) | tests « annulation… par une autre personne », « inventaire : compté par l'économe, validé par une autre personne » |
| Stock cohérent | Verrou sur l'article, stock jamais négatif, quantité après mouvement calculée par la base, idempotence par référence de soumission | test « entrées et sorties : stock jamais négatif, idempotence, valeur par devise » ; test en base « règles du stock » |
| USD et CDF jamais additionnés | Soldes parent et valeur du stock présentés par devise | tests « paiement… solde », « valeur par devise » (45,00 USD et 280 000,00 CDF séparés) |
| Audit | Ouverture et retrait d'accès, communiqués, articles, mouvements, annulations, inventaires dans le journal d'audit | contrôlé dans les tests API |
| Isolation entre écoles | RLS sur les 6 nouvelles tables, clés composites | tests en base « isolation Phase 7 » et API « isolation : une autre école ne voit ni ne touche les stocks » |

## Tests API (`test/parents-stock.test.ts`, 16 tests)

- **Accès** : ouverture par le secrétariat seulement, une seule fois, e-mail
  exigé, compte créé ou réutilisé ; le rôle Parent ne voit aucun module de
  gestion ; retrait motivé puis réouverture sans recréer le compte.
- **Espace parent** : enfants seulement, autre élève introuvable, autre école
  refusée ; paiement et annulation notifiés, solde par devise, reçu de son
  enfant seulement, caissier masqué ; bulletins publiés seulement, réduits à
  l'enfant (effectif de la classe conservé), publication et retrait notifiés.
- **Notifications** : chacun ne lit et ne marque que les siennes.
- **Communiqués** : audiences parents / personnel / classe, destinataires
  comptés (1, 6 et ceux de la classe), retrait motivé une seule fois, le
  parent ne voit plus un communiqué retiré.
- **Stocks** : articles (code unique), entrées et sorties (stock jamais
  négatif, idempotence, valeur par devise), annulation (motif, autre personne,
  une fois ; ajustements non annulables), alerte de stock bas, inventaire
  (écart −2, stock théorique figé à 8), journal et exports CSV, article
  désactivé et unité figée, isolation.

## Tests en base (`test/rls.test.ts` § Phase 7, connexion directe `erp_app`)

- Chaque école ne voit que ses communiqués, articles, mouvements, inventaires.
- Notifications : un utilisateur ne voit ni ne marque celles d'un autre ; seul
  `read_at` est modifiable.
- `app_my_students()` ne renvoie que les enfants du compte connecté.
- Stock : sortie au-delà du stock refusée, mouvements jamais modifiés ni
  supprimés, annulation unique et par une autre personne, ajustement hors
  inventaire refusé.
- Communiqué : contenu immuable, retrait motivé, jamais supprimé.

## Vérifications manuelles

- `tsc --noEmit` et `next build` du web : sans erreur.
- Migration `0009` appliquée sur la base de développement existante, puis
  `npm run seed:demo` sur une base vierge (les 9 migrations, toutes les
  phases). Les données de la Phase 7 passent **par les services de l'API**
  (connexion `erp_app`, RLS active) : par école, un compte parent relié au
  responsable qui a le plus d'enfants inscrits (trois aux Bâtisseurs), deux
  communiqués (toute l'école ; la classe d'un enfant du parent), 6 articles,
  17 mouvements dont une sortie en double annulée par le comptable, un
  inventaire compté par l'économe et validé par le comptable, une alerte de
  stock bas.
- Navigateur (Playwright), Institut Les Bâtisseurs :
  - parent, sur mobile : redirigé vers « Mes enfants », trois enfants avec
    soldes par devise, scolarité, frais et reçus, bulletin, communiqués,
    notifications ; la page *Stocks* répond « Permission insuffisante » ;
  - économe : état des stocks (2 articles sous le seuil, valeur en USD),
    fiche d'article, journal, nouvel inventaire (quantité invalide signalée,
    enregistrement bloqué), notifications d'alerte ;
  - comptable : validation de l'inventaire, écart affiché ;
  - secrétaire : communiqués avec aperçu du nombre de destinataires, ouverture
    de l'espace parent depuis la fiche de l'élève ; pas de menu *Stocks*.
  - Erreurs console : seulement le 401 attendu avant connexion et le 403
    attendu du parent sur *Stocks*.

## Limites connues (non présentées comme faites)

- **Aucun SMS ni e-mail** : les notifications existent seulement dans
  l'application. Aucun fournisseur d'envoi n'est configuré ; le mot de passe
  initial d'un parent lui est communiqué par l'école.
- Pas d'inscription autonome d'un parent ni de réinitialisation de mot de
  passe par e-mail ; pas d'espace élève.
- Pas de paiement en ligne depuis l'espace parent ; le reçu affiché est une
  copie en ligne, pas un PDF généré par le serveur.
- Le cloisonnement « ses enfants seulement » est appliqué par l'API
  (`app_my_students()` à chaque requête) ; la RLS reste cloisonnée par école
  pour ces tables (seules les notifications sont cloisonnées par utilisateur
  dans la base).
- Les notifications ne sont pas dans l'export de l'école (données
  personnelles) ; pas de purge automatique des anciennes notifications.
- Les paiements et bulletins antérieurs à la migration `0009` n'ont pas
  produit de notification.
- Communiqués : texte seul, sans pièce jointe, sans programmation ni accusé de
  lecture ; ils ne sont pas modifiables (retrait puis nouvelle publication).
- Stocks : un seul magasin par école, pas de transfert entre sites, pas de
  bons de commande ni de fournisseurs gérés, pas de valorisation comptable
  (CMUP, FIFO) ni d'écriture comptable de consommation : les achats se
  comptabilisent dans *Dépenses*. La valeur affichée est une estimation au
  dernier prix d'achat. Le lien entre une entrée et une dépense validée existe
  dans l'API mais n'est pas proposé dans l'interface.
- Les mouvements se saisissent jusqu'à 60 jours en arrière ; pas de vente
  d'uniformes ou de manuels aux élèves reliée aux frais.
