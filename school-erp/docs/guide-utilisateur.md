# Guide utilisateur — Phases 1 à 8

## Se connecter

1. Ouvrez l'adresse de la plateforme dans un navigateur (ordinateur, tablette ou
   téléphone). Sur téléphone, « Ajouter à l'écran d'accueil » installe
   l'application.
2. Saisissez votre e-mail et votre mot de passe. Si la vérification en deux
   étapes est activée, saisissez le code à 6 chiffres de votre application
   d'authentification.
3. Après 5 erreurs, le compte est bloqué 15 minutes.

Choisissez ensuite l'établissement dans lequel vous travaillez. Si vous
appartenez à plusieurs écoles, vos droits peuvent être différents dans chacune.

## Mon compte

- **Vérification en deux étapes (MFA)** : *Configurer la MFA*, scannez le QR code
  avec Google Authenticator, Microsoft Authenticator ou Aegis, saisissez le code.
  Fortement recommandée pour les propriétaires, directeurs et comptables ;
  obligatoire pour l'équipe de la plateforme.
- **Changer de mot de passe** : 10 caractères minimum, avec au moins trois types
  parmi minuscules, majuscules, chiffres, symboles. Vos autres appareils sont
  déconnectés.
- **Sessions ouvertes** : fermez à distance une session oubliée sur un autre appareil.

## Espace établissement

### Établissement (propriétaire, directeur)
Nom, raison sociale, logo, adresse, téléphone, e-mail, **devise principale**
(USD ou CDF) et fuseau horaire. *Exporter les données* télécharge toutes les
données de l'école (fichier JSON) ; l'export reste possible même si
l'abonnement est suspendu.

### Utilisateurs
- *Ajouter un utilisateur* : e-mail, nom, rôles. Si la personne n'a pas encore de
  compte, donnez un mot de passe initial qu'elle changera. Si elle a déjà un
  compte (dans une autre école), elle est simplement rattachée : son mot de passe
  n'est pas modifié.
- *Rôles* : modifier les rôles d'une personne. Vous ne pouvez pas modifier vos
  propres rôles, ni attribuer des droits que vous ne possédez pas ; seul un
  propriétaire gère le rôle « Propriétaire ».
- *Désactiver* : coupe immédiatement l'accès à **cette** école (l'historique est
  conservé). L'école garde toujours au moins un propriétaire actif.

### Rôles et permissions
Dix rôles sont fournis : Propriétaire, Directeur, Comptable, Caissier,
Secrétaire, Responsable pédagogique, Préfet des études, Enseignant,
Responsable RH, Parent. Sélectionnez un rôle pour voir ou ajuster ses
permissions (consulter, créer, modifier, valider, annuler, exporter), ou créez
un rôle personnalisé. Les permissions des modules financiers, pédagogiques, etc. apparaîtront avec
leurs phases.

### Scolarité (Phase 2)

**Qui fait quoi (rôles par défaut, ajustables)**

| Rôle | Années / niveaux | Classes | Élèves | Inscriptions |
|---|---|---|---|---|
| Propriétaire, Directeur | gérer, clôturer | gérer | gérer, exporter | inscrire, changer de classe, départ, annuler |
| Secrétaire | consulter | consulter | gérer, exporter | inscrire, changer de classe, départ, annuler |
| Responsable pédagogique | consulter | gérer | consulter, exporter | changer de classe |
| Préfet des études | consulter | modifier | consulter, exporter | changer de classe |
| Comptable | consulter | consulter | consulter, exporter | consulter |
| Caissier, Enseignant | consulter | consulter | consulter | consulter |
| Responsable RH, Parent | — | — | — | — |

**Mise en place d'une année (une fois par an)**
1. *Années et niveaux* → *Nouvelle année* (ex. 2026-2027, du 01/09 au 02/07).
   Deux années ne peuvent pas se chevaucher. La première année créée devient
   « en cours » ; *Définir en cours* change l'année affichée par défaut.
2. La première fois : *Charger les niveaux RDC* (M1–M3, P1–P6, EB7–EB8,
   H1–H4), ou *Ajouter un niveau* pour vos propres niveaux.
3. Si votre école a des filières (humanités) : *Années et niveaux* → *Sections*
   → *Charger les sections proposées* (Scientifique, Pédagogique, Commerciale et
   gestion, Littéraire, Technique) ou *Ajouter une section*. Ajoutez-en autant
   que nécessaire ; renommez-les en cliquant sur leur nom. Une section ne se
   supprime pas, elle se désactive.
4. *Classes* → *Nouvelles classes* : choisissez le niveau, la section
   (facultative), la capacité, puis cliquez les lettres des classes parallèles
   (A, B, C…). Les noms sont proposés automatiquement (ex. « H1 SC A ») ; les
   lettres déjà utilisées sont barrées. *Donner un autre nom* permet de nommer
   librement une classe (ex. « 1re Scientifique A »).
5. En cours d'année, un effectif qui augmente : bouton *+ Classe parallèle* sur
   la ligne d'une classe → la lettre suivante libre est créée avec le même
   niveau, la même section et la même capacité. Lettre et section restent
   modifiables dans *Modifier* sur la page de la classe.
6. L'année suivante : *Recopier les classes* depuis l'année précédente (sections
   et lettres conservées, sans les élèves).

**Élèves**
- *Élèves* → *Nouvel élève* : nom, postnom, prénom, sexe, naissance,
  responsables et, si vous le souhaitez, classe. Le matricule est attribué
  automatiquement (ex. 2026-00073).
- *Rechercher* sur un responsable déjà enregistré permet de rattacher un frère
  ou une sœur au même parent sans le ressaisir.
- Si un élève de même nom (et même date de naissance) existe, l'application
  vous le signale. Vérifiez la fiche proposée ; si ce n'est pas la même personne,
  *créer quand même*.
- Un double clic ou un renvoi après une coupure réseau ne crée pas de doublon.
- Une fiche élève ne se supprime pas : changez son statut (inactif, transféré…).

**Inscriptions**
- Depuis la fiche d'un élève (*Inscrire*) ou depuis une classe (*Inscrire des
  élèves* : élèves enregistrés non encore inscrits cette année).
- *Réinscrire depuis une classe* : reprend la liste d'une classe de l'année
  précédente ; décochez les redoublants et ceux qui partent.
- Une classe complète refuse toute inscription supplémentaire, même si deux
  personnes inscrivent en même temps.
- *Changer de classe* (même année) et *Départ* exigent un motif. *Annuler*
  sert à corriger une erreur de saisie. Rien n'est effacé : la fiche de l'élève
  montre tout l'historique, avec dates et motifs.

**Fin d'année**
*Clôturer* (motif obligatoire) : les inscriptions en cours deviennent
« terminées » et l'année est verrouillée (plus aucune modification des classes
ni des inscriptions). Une *réouverture* exceptionnelle est possible, motivée et
inscrite au journal d'audit.

**Exports** : *Exporter (CSV)* (liste générale) et *Liste (CSV)* sur une
classe, lisibles directement dans Excel.

### Finances (Phase 3)

**Qui fait quoi (rôles par défaut, ajustables)**

| Rôle | Taux | Tarifs et frais | Réductions | Encaisser | Annuler un paiement | Exports |
|---|---|---|---|---|---|---|
| Propriétaire, Directeur, Comptable | saisir | gérer | accorder, retirer | oui | oui, sauf ses propres paiements | oui |
| Caissier | consulter | consulter | — | oui | non | non |
| Secrétaire | — | consulter | — | non | non | non |

**Avant de commencer (comptable)**
1. *Taux USD/CDF* : saisissez le taux du jour (1 USD = … CDF) et sa source.
   Un taux enregistré n'est jamais modifié : en cas d'erreur, saisissez-en un
   nouveau. Sans taux de moins de 7 jours, les paiements qui demandent une
   conversion sont refusés ; les paiements sans conversion restent possibles.
2. *Frais et tarifs* : « Charger les types proposés » (inscription, minerval,
   bulletin, examen, uniforme), puis « Nouveau tarif » : libellé imprimé sur le
   reçu, montant, devise (USD ou CDF), échéance, et éventuellement un niveau
   et/ou une section. Exemple : « Minerval 1er trimestre », 80 USD, 1re primaire,
   échéance au 15 octobre.
3. Les élèves inscrits **après** la création d'un tarif reçoivent les frais
   automatiquement. Pour les élèves déjà inscrits : « Appliquer aux élèves
   inscrits » (aucun doublon possible).

Modifier le montant d'un tarif ne change pas les frais déjà attribués : seuls
les élèves inscrits ensuite reçoivent le nouveau montant.

**Encaisser (caissier)**
1. *Encaisser* → rechercher l'élève (nom ou matricule) → *Choisir*. Les frais
   restant dus s'affichent, avec leur équivalent dans la devise choisie.
2. Choisir la devise reçue, saisir le montant (ou « Remplir avec le reste à
   payer »), le mode (espèces, mobile money, virement, chèque) et la référence.
3. « Affecter à » : *Automatique* solde d'abord les frais les plus anciens dans
   la même devise ; ou choisissez un frais précis.
4. L'aperçu indique la contre-valeur et le taux. *Enregistrer et imprimer le
   reçu* → confirmation → page du reçu → *Imprimer le reçu*.

Un montant supérieur au reste à payer est refusé : encaissez seulement ce qui
est dû. Un double clic ou une connexion qui coupe pendant l'envoi ne crée pas
deux paiements.

**Le reçu** porte un numéro unique et sans trou (`2026-000123`), le taux
appliqué si une conversion a eu lieu, la répartition sur les frais et un
QR code. La première impression est marquée **ORIGINAL**, les suivantes
**DUPLICATA**. Le QR code ouvre une page publique qui confirme, sans
connexion, que le reçu existe, son montant et s'il a été annulé : un reçu
modifié à la main ou fabriqué ne passe pas ce contrôle.

**Annuler un paiement** (erreur d'élève, chèque impayé…) : depuis le reçu,
*Annuler le paiement*, motif obligatoire. Seule une personne autorisée **autre
que celle qui a encaissé** peut le faire. Le reçu reste consultable avec la
mention ANNULÉ et le solde de l'élève est rétabli. Rien n'est jamais supprimé.

**Fiche élève → Compte de l'élève** : frais, réductions, paiements et reste à
payer, séparés par devise. Depuis cette carte : *Encaisser*, *Réduction*
(montant et motif, au plus le reste à payer), *Annuler* un frais qui n'a reçu
aucun paiement, *Ajouter un frais* ponctuel (sortie, uniforme…).

**Suivi**
- *Finances* : encaissé aujourd'hui et ce mois, facturé, payé, reste à payer
  et part échue, par devise, et graphique des 30 derniers jours.
- *Journal de caisse* : paiements d'un jour ou d'une période, par caissier ;
  totaux par devise et par mode de paiement ; les paiements annulés sont
  listés mais exclus des totaux. Export CSV.
- *Impayés* : reste à payer par élève et par devise, filtrable par classe et
  par échéance dépassée, avec un lien direct vers l'encaissement. Export CSV.

Les montants en USD et en CDF ne sont **jamais additionnés** : chaque total
est affiché dans sa devise.

### Comptabilité, trésorerie et dépenses (Phase 4)

Tout encaissement, dépense validée, virement et écart de caisse est
**comptabilisé automatiquement** en partie double : il n'y a rien à ressaisir.
Les écritures ne se modifient ni ne se suppriment ; une erreur se corrige par
une **contre-passation** (écriture inverse, avec motif).

**Trésorerie** (*Trésorerie*)
- Solde de chaque caisse, compte bancaire et compte mobile money, **dans sa
  devise** ; total par devise (USD et CDF jamais additionnés) ; entrées et
  sorties du jour ; bouton « Mouvements » pour le détail du mois.
- *Virement / change* (directeur, comptable) : d'un compte vers un autre. Si
  les devises diffèrent (ex. 50 USD changés au marché), indiquez le montant
  **réellement obtenu** : l'écart avec le taux du jour est comptabilisé en
  gain ou perte de change. Refusé si le solde est insuffisant.
- *Arrêté de caisse* (caissier compris) : comptez l'argent et saisissez le
  total. En cas d'écart, une justification est obligatoire ; le manquant
  (compte 6581) ou l'excédent (compte 7581) est comptabilisé et reste visible.

**Encaissement** : s'il existe plusieurs caisses pour le mode et la devise
choisis (ex. une caisse secondaire), le formulaire propose de choisir celle
qui reçoit l'argent ; sinon c'est la caisse par défaut.

**Dépenses** (*Dépenses*)
1. Le caissier (ou un autre utilisateur autorisé) saisit la demande : nature
   (compte de charge), caisse qui paiera, montant (dans la devise de la
   caisse), bénéficiaire, référence de la facture.
2. Une **autre personne** (directeur, comptable) la valide ou la rejette avec
   un motif. On ne peut jamais valider sa propre demande. À la validation, le
   solde de la caisse est vérifié, l'argent sort et l'écriture est passée ;
   pour une dépense en CDF dans une école en USD (ou l'inverse), le taux du
   jour est figé.
3. Une dépense validée peut être **annulée** avec un motif : l'argent revient
   en caisse par contre-passation.

**Comptabilité** (*Comptabilité*, directeur et comptable)
- *Journal* : toutes les écritures d'une période, filtrables par journal
  (CA caisse, BQ banque, MM mobile money, OD opérations diverses) ; chaque
  ligne montre le montant d'origine et le taux. Export CSV.
- *Grand livre* : mouvements d'un compte avec solde progressif (et, pour une
  caisse, solde dans sa devise).
- *Balance* : soldes initiaux, mouvements et soldes finaux de tous les
  comptes ; l'équilibre est vérifié et affiché. Export CSV, impression.
- *Compte de résultat* : produits, charges, excédent ou perte, graphique
  mensuel. Les frais scolaires sont des produits **au moment de
  l'encaissement** ; les frais dus non payés restent dans « Impayés ».
- *Plan comptable* : comptes par classe ; ajout d'un compte (ex. 5713 Caisse
  secondaire USD), désactivation, choix de la caisse par défaut. Dans
  *Frais et tarifs*, chaque type de frais peut être relié à son compte de
  produits.
- *Écriture manuelle* : pour ce qui ne passe pas par les autres écrans
  (apport du promoteur, dette fournisseur…) ; une seule devise par écriture,
  qui doit être équilibrée. Contre-passation possible depuis le journal.
- *Clôture* : bloque toute écriture jusqu'à une date (incluse), y compris les
  encaissements antidatés. **Irréversible** : la date ne peut qu'avancer. Les
  dépenses en attente de la période doivent être traitées avant.

La devise de référence de l'établissement ne peut plus être changée une fois
le premier paiement enregistré.

### Personnel et paie (Phase 5)

**Personnel.** Le registre liste enseignants, administratifs et personnel
d'appui (recherche, filtre par service et statut, export CSV). Une fiche
n'est jamais supprimée : *Suspendre* (motif obligatoire ; une personne
suspendue n'est pas payée) ou *Enregistrer un départ* (dernier jour et motif ;
le dernier mois est payé au prorata, la fiche est ensuite figée). La devise de
paie (USD ou CDF) se choisit à la création et ne change plus dès le premier
élément de salaire. Un compte utilisateur peut être lié à la fiche.

**Rémunération** (sur la fiche, avec la permission paie) : salaire de base,
indemnités (transport, logement… soumises ou non aux cotisations), retenues
fixes. Pour une augmentation, saisissez le nouveau montant et sa date d'effet :
l'ancien élément est clos la veille et reste dans l'historique. On ne peut pas
modifier un mois dont la paie est déjà validée, ni sa propre rémunération.
L'**IPR** n'est pas calculé automatiquement : saisissez la retenue mensuelle
calculée selon le barème en vigueur (case « Impôt retenu à la source »).

**Avances.** Depuis la fiche, *Accorder une avance* : montant, mensualité,
caisse (dans la devise de paie). L'argent sort de la caisse (solde contrôlé)
et l'avance est retenue automatiquement sur les paies suivantes. Annulable
tant qu'aucune paie ne l'a retenue.

**Paie du mois** (menu *Paie*) :
1. le responsable RH choisit le mois et clique *Calculer les bulletins* ;
2. il ajoute si besoin des primes, retenues pour absence ou autres retenues ;
   chaque ajout recalcule le bulletin ; *Recalculer* après un changement de
   salaire ou de taux ;
3. une **autre personne** (comptable, directeur) relit et *Valide la paie* :
   l'écriture des salaires et des cotisations est passée, les bulletins sont
   figés ;
4. *Verser les salaires* : choisissez la caisse ou le compte (une devise à la
   fois) ; le solde est contrôlé et l'écriture passée ;
5. une paie validée s'annule (motif) tant qu'aucun salaire n'a été versé ;
   annulez d'abord les versements si nécessaire. Une nouvelle paie du mois
   peut alors être préparée.

Chaque bulletin s'imprime (*Paie* → mois → nom de l'employé → *Imprimer*).
Les exports *Journal de paie* et *Cotisations* donnent les montants à
reverser à la CNSS, l'INPP, l'ONEM et l'État. Onglet *Cotisations* : taux en
pourcentage (les taux proposés sont indicatifs, à vérifier), modifiables par
la comptabilité ; un changement ne touche que les paies calculées ensuite.

### Pédagogie et bulletins (Phase 6)

**Mise en place** (menu *Pédagogie*, préfet ou direction) :
1. onglet *Cours* : *Charger les cours usuels* (15 cours) puis ajoutez ou
   renommez vos cours ;
2. onglet *Barèmes* : *Créer les barèmes usuels* — trimestres au primaire
   (P1, P2, EX1… 9 colonnes), semestres au secondaire (6 colonnes) ; les
   classes sont rattachées selon leur cycle, ou une à une sur la fiche de la
   classe ;
3. onglet *Classes* → une classe : ajoutez les cours du programme avec leurs
   maxima (examen = 2 × période par défaut) et l'enseignant ; *Recopier le
   programme d'une autre classe*. Une fois des cotes saisies, maxima et cours
   ne changent plus (l'enseignant peut toujours être remplacé) ;
4. ouvrez la période à coter (onglet *Barèmes*, *Ouvrir*) ; clôturez-la à la
   fin.

**Saisie** (menu *Mes cours*, enseignant) : l'enseignant ne voit que les
cours qui lui sont confiés. Il saisit une note (virgule acceptée, au demi-point
près ou plus fin), ou choisit une absence « Justifiée » (exclue du calcul) ou « Non
justifiée » (comptée 0). Une note supérieure au maximum est refusée.
*Enregistrer* peut se faire en plusieurs fois ; *Remettre la fiche* exige une
cote pour chaque élève et verrouille la fiche.

**Validation** (préfet) : la fiche remise est relue puis *Validée*, ou
*Renvoyée à l'enseignant* avec un motif. Celui qui a remis une fiche ne peut pas la valider.
Une fiche validée peut être *Rouverte* avec un motif tant que les bulletins de
la période ne sont pas publiés. L'onglet *Historique* montre chaque cote saisie
ou modifiée (avant / après, par qui, quand).

**Conduite** : le titulaire (désigné sur la fiche de la classe) saisit
conduite, absences et appréciation de chaque élève par période (*Mes cours* →
« Classes dont vous êtes titulaire »).

**Bulletins** (menu *Bulletins*) : l'aperçu est marqué « PROVISOIRE » et
indique les fiches manquantes. *Publier les bulletins* n'est possible que lorsque toutes les
fiches jusqu'à la période choisie sont validées ; les bulletins publiés sont
figés (totaux, pourcentages, places). Vue *Palmarès* (classement de la classe)
ou *Bulletins* (un par élève, *Imprimer* : un bulletin par page) ; export CSV
du palmarès. Pour corriger après publication : la direction utilise *Annuler la
publication* (motif), le préfet rouvre la fiche, la corrige, la fait valider,
puis republie ; l'ancienne version reste consultable, marquée « ANNULÉ ».

### Parents, communiqués, notifications (Phase 7)

**Ouvrir l'espace parent** (secrétariat, direction) : fiche de l'élève →
*Parents / responsables* → *Ouvrir l'espace parent* sous le responsable.
Indiquez son e-mail de connexion ; s'il n'a pas encore de compte, fixez un mot
de passe initial (10 caractères au moins, trois types de caractères) et
communiquez-le-lui en main propre. Un responsable de plusieurs élèves voit tous
ses enfants avec le même compte. *Retirer* (avec un motif) coupe l'accès.

**Espace parent** (menu *Mes enfants*) : pour chaque enfant, la classe, le
solde restant **par devise**, le nombre de bulletins. Sur la fiche d'un enfant :
*Scolarité* (parcours), *Frais et paiements* (frais, paiements, copie en ligne
de chaque reçu avec son QR code de vérification), *Bulletins* (seulement les
bulletins publiés, réduits à l'enfant, imprimables). L'onglet *Communiqués*
liste ceux qui concernent l'école, les parents ou la classe de ses enfants.
Un parent ne voit jamais les autres élèves ni aucun module de gestion.

**Notifications** (menu *Notifications*, nombre de non lues) : paiement reçu
ou annulé, bulletin publié ou retiré (parents), communiqué, stock sous le seuil
(gestionnaires du stock). Cliquer ouvre la page concernée et marque la
notification lue ; *Tout marquer comme lu*. Les notifications restent **dans
l'application** : aucun SMS ni e-mail n'est envoyé.

**Communiqués** (menu *Communiqués*) : titre, message, destinataires (toute
l'école, tous les parents, le personnel, ou les parents d'une classe) ; le
nombre de destinataires ayant un compte s'affiche avant de publier. Un
communiqué publié ne se modifie pas : pour corriger, *Retirer* (motif) puis
publier un nouveau communiqué.

### Stocks (Phase 7)

**Articles** (menu *Stocks*, économe) : *Nouvel article* — code, nom,
catégorie, unité (boîte, pièce, rame…), seuil d'alerte. Le tableau montre le
stock, le dernier coût d'achat et le badge « Stock bas ». La valeur estimée
est donnée **par devise** (jamais additionnée). L'unité ne change plus après
le premier mouvement ; un article inutilisé se *désactive*.

**Entrées et sorties** (fiche de l'article) : entrée = achat (coût unitaire et
devise, fournisseur, n° de facture), don ou retour ; sortie = remise (à qui :
classe, enseignant, service — obligatoire), perte ou casse (motif
obligatoire). Une sortie supérieure au stock est refusée. Un double clic ou
une connexion qui coupe n'enregistre jamais deux fois le même mouvement.
L'achat lui-même se comptabilise dans *Dépenses* : le module stock ne passe
aucune écriture comptable.

**Corriger une erreur** : *Annuler* le mouvement (motif). L'annulation est
faite par **une autre personne** que celle qui l'a saisi (comptable ou
direction) ; le mouvement reste visible, grisé, avec son annulation.

**Inventaire** (*Stocks* → *Inventaires*) : l'économe *Commence un
inventaire*, saisit les quantités réellement comptées (laisser vide un article
non compté) et *Enregistre* autant de fois que nécessaire. Le comptable ou la
direction *Valide l'inventaire* : chaque écart devient un ajustement daté et
tracé ; celui qui a compté ne peut pas valider. Un inventaire peut être
*annulé* (motif) tant qu'il n'est pas validé.

**Mouvements** (*Stocks* → *Mouvements*) : journal filtré par période et type,
export CSV ; *Exporter (CSV)* sur la page *Stocks* donne l'état des stocks.

### Saisie hors ligne (Phase 8)
Pour les caissiers et les économes, quand la connexion est instable.

1. **En ligne**, ouvrir *Saisie hors ligne* (menu de l'école, ou raccourci de
   l'application installée) puis **« Préparer : nom de l'école »**. L'appareil
   reçoit la liste des élèves inscrits (sans aucun montant) et des articles
   (sans quantités), chiffrée. À refaire au moins chaque semaine.
2. **Sans réseau**, ouvrir la même page (un bandeau « Hors ligne » apparaît
   sur les autres pages), choisir l'élève, saisir montant, devise et mode, puis
   *Enregistrer sur l'appareil*. Un **bon de saisie provisoire** peut être
   imprimé : **ce n'est pas un reçu**, l'argent n'est pas encore encaissé.
3. **Au retour du réseau**, la synchronisation est automatique (ou *Synchroniser
   maintenant*). Chaque opération devient « Confirmé par le serveur » avec son
   **numéro de reçu officiel**, à remettre au payeur, ou « Refusé — non
   enregistré » avec le motif (par exemple montant supérieur au reste à payer).
   Le reçu officiel indique « saisi hors ligne le … ».

Une opération ne peut pas être envoyée deux fois. Les saisies de plus de 7 jours
sont refusées. La **déconnexion efface** toutes les données hors ligne de
l'appareil ; s'il reste des opérations non envoyées, une confirmation est
demandée (elles seraient perdues).

### Sécurité de l'école (MFA obligatoire)
*Paramètres* → *Sécurité des comptes* : le propriétaire peut **exiger la MFA** pour tous
les comptes ayant des droits sensibles (finances, comptabilité, paie,
utilisateurs, validations, annulations…). Il doit l'avoir activée lui-même. La
liste montre qui ne l'a pas encore. Un compte concerné sans MFA voit un
message et ne peut plus travailler dans l'école jusqu'à l'activation dans
*Mon compte*. Les enseignants et parents en lecture ne sont pas concernés.

### Installer l'application
Ordinateur (Chrome, Edge) : icône *Installer* de la barre d'adresse.
Android : menu ⋮ → *Installer l'application*. iPhone / iPad (Safari) :
*Partager* → *Sur l'écran d'accueil*.

### Journal d'audit
Historique non modifiable de toutes les opérations : qui, quand, quoi, depuis
quelle adresse. Les consultations par le support de la plateforme y figurent
avec leur motif.

### Abonnement suspendu ou expiré
Un bandeau l'indique. Les données restent intactes, consultables et
exportables ; aucune modification n'est possible jusqu'à la réactivation.

## Administration centrale (équipe de la plateforme)

Accessible uniquement avec la MFA activée.

- **Établissements** : liste, recherche, répartition par statut, création
  (nom, identifiant, devise, durée d'essai, propriétaire).
- **Fiche d'un établissement** : changer le statut (motif obligatoire ; aucune
  donnée n'est supprimée), exporter les données (motif obligatoire), ouvrir un
  **accès support** : motif obligatoire, durée de 15 min à 4 h, lecture seule,
  visible par l'établissement.
- **Journal d'audit global** : filtrable par origine (plateforme, support,
  connexions, écoles).
- **Équipe plateforme** : attribuer ou retirer les rôles Super administrateur,
  Administrateur technique, Responsable commercial, Support technique, Auditeur.
