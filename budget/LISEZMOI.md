# HVN GESTION — budget, Mobile Money, planning et visites (Android)

Application Android hors ligne (toutes les données restent dans le téléphone).

## Les 5 menus (barre du bas)

| Menu | Ce qu'on y fait |
|---|---|
| **Accueil** | Reste du mois, argent disponible, épargne accumulée, courbe du solde jour par jour, 4 tuiles (Revenus / Dépenses / Épargne / Dons — touchez une tuile pour ajouter), dépenses **par personne**, top des dépenses, tâches du jour et prochaines visites. |
| **Opérations** | Liste du mois, filtres par type et par personne. Touchez une ligne pour la modifier ou la supprimer. |
| **Graphiques 📊** | Bougies façon **bourse / Forex** de l'argent disponible (1 bougie = 1 mois), barres entrées/sorties, courbe de l'épargne, % du revenu épargné, anneau de répartition des dépenses, anneau « pour qui je dépense ». Période : 3, 6, 12 mois ou tout. |
| **Planning** | To-do list de la journée : heure facultative, case à cocher, barre de progression, report des tâches non faites au lendemain. |
| **Visites** | Calendrier du mois (point jaune = visite prévue), visites du jour choisi, prochaines visites, amis qui viennent le plus. |

## Version 4 — Mobile Money, anglais, publication
- **📱 Comptes** (menu ⋮ > Mes comptes) : Espèces, M-Pesa, Orange Money, Airtel Money (+ banque, autres).
  Solde de départ, solde actuel, entrées/sorties du mois. Chaque opération indique le compte utilisé.
- **⇄ Transferts** entre comptes (retrait chez un agent, dépôt…) avec **frais** comptés comme dépense.
- **📩 Import de SMS** : dans Messages, *Partager → HVN GESTION* (ou copier puis « Coller un SMS »).
  L'appli détecte l'opérateur, le montant ($ ou FC), les frais, reçu/envoyé/retrait/dépôt — puis vous vérifiez.
  Aucune permission SMS n'est demandée.
- **🌐 Langue** : français ou anglais (menu ⋮ > Langue / Language).
- **👋 Premier lancement** : langue, monnaie, taux, soldes de départ.
- **💾 Rappel de sauvegarde** mensuel + date de la dernière sauvegarde.
- **ℹ️ À propos** : version, confidentialité, astuces. Voir aussi `CONFIDENTIALITE.md` et `PLAY-STORE.md`.
- APK signé avec une **clé de test fixe** : les prochaines versions s'installent par-dessus sans perte.

## Dollar ⇄ franc congolais (version 3)
- Taux par défaut : **1 $ = 2 400 FC**, modifiable (menu ⋮ > 💱, Paramètres, ou directement dans la saisie).
- À chaque saisie (opération ou dette) : choisir **FC** ou **$ Dollar**. Un montant en dollars est converti en FC au taux du jour ;
  il garde ce taux même si vous changez le taux plus tard. Le montant en $ reste affiché (💵).
- Accueil : équivalents en dollars. Page **Convertisseur** : calculatrice dans les deux sens, tableau rapide, « mon argent en dollars ».
- Export Excel : une colonne en FC et une colonne en $.

## Couleurs
Menu ⋮ > 🎨 **Couleurs de l'appli** : Noir et or (HVN, par défaut), Bleu nuit (Forex), Vert forêt, Violet royal, Bordeaux, Bleu océan.

## Menu ⋮ (en haut à droite) — version 2

| Fonction | Inspirée de | Ce qu'elle fait |
|---|---|---|
| 🔎 **Recherche** | toutes | Retrouver une opération par catégorie, note, personne ou montant, sur tous les mois. |
| 🎯 **Budgets** | Money Lover, YNAB | Plafond par mois (global et par catégorie). Barre verte → jaune (80 %) → rouge, alerte à chaque saisie. |
| 🐷 **Objectifs d'épargne** | Spendee, Money Lover | Moto, scolarité, fonds d'urgence… avec « mettez X par mois jusqu'à la date ». Bouton « + Verser ». |
| 🤝 **Dettes et prêts** | Money Lover | Qui me doit / à qui je dois, date de remboursement, retards signalés. |
| 🔁 **Opérations automatiques** | Wallet, Bankin' | Loyer, forfait, salaire, aides ajoutés tout seuls chaque mois (case « Répéter chaque mois »). |
| 🔔 **Rappels** | Monefy, Fortune City | Notification du soir « as-tu noté tes dépenses ? », visites (veille + jour J), tâches à l'heure prévue. |
| 💾 **Sauvegarde et export** | toutes | Sauvegarder / restaurer toutes les données (fichier .json), export Excel (.csv). |
| 🔒 **Code de verrouillage** | Monefy | Code demandé à chaque ouverture de l'appli. |

Autres améliorations : **prévision de fin de mois** sur l'accueil (Bankin'), montants rapides (+500, +1 000…),
**« Annuler »** après une suppression, **appui long** sur une opération = la copier à aujourd'hui,
la page garde sa position quand on modifie quelque chose, bouton retour du téléphone géré.

## Types et catégories
- **Revenus** : Salaire, Aides, Bourse, Vente / commerce, Cadeau reçu, Autre revenu
- **Dépenses** : Loyer, Nourriture, Carburant, Études, Forfait internet, Transport, Électricité / eau, Santé, Vêtements, Loisirs, Autre
- **Épargne** : Épargne, Tontine, Projet
- **Dons** : Don, Famille, Lieu de culte, Association, Aide à un proche

Chaque opération a un champ **« Pour qui ? »** : *Moi* ou une des personnes ajoutées dans
**⚙ Paramètres** (en haut à droite) — une personne par ligne. La **monnaie** (FC, franc congolais, par défaut) se change au même endroit.

Argent disponible = revenus − dépenses − épargne − dons.

## Installer
L'APK est compilé automatiquement par GitHub Actions (workflow « Construire l'APK HVN GESTION »)
et publié dans la release **`budget-apk`** du dépôt : téléchargez `HVN-GESTION.apk` sur le téléphone et ouvrez-le.
Android 8.0 minimum.
