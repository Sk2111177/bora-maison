# BORA Budget — gestion des dépenses, planning et visites (Android)

Application Android hors ligne (toutes les données restent dans le téléphone).

## Les 5 menus (barre du bas)

| Menu | Ce qu'on y fait |
|---|---|
| **Accueil** | Reste du mois, argent disponible, épargne accumulée, courbe du solde jour par jour, 4 tuiles (Revenus / Dépenses / Épargne / Dons — touchez une tuile pour ajouter), dépenses **par personne**, top des dépenses, tâches du jour et prochaines visites. |
| **Opérations** | Liste du mois, filtres par type et par personne. Touchez une ligne pour la modifier ou la supprimer. |
| **Graphiques 📊** | Bougies façon **bourse / Forex** de l'argent disponible (1 bougie = 1 mois), barres entrées/sorties, courbe de l'épargne, % du revenu épargné, anneau de répartition des dépenses, anneau « pour qui je dépense ». Période : 3, 6, 12 mois ou tout. |
| **Planning** | To-do list de la journée : heure facultative, case à cocher, barre de progression, report des tâches non faites au lendemain. |
| **Visites** | Calendrier du mois (point jaune = visite prévue), visites du jour choisi, prochaines visites, amis qui viennent le plus. |

## Types et catégories
- **Revenus** : Salaire, Aides, Bourse, Vente / commerce, Cadeau reçu, Autre revenu
- **Dépenses** : Loyer, Nourriture, Carburant, Études, Forfait internet, Transport, Électricité / eau, Santé, Vêtements, Loisirs, Autre
- **Épargne** : Épargne, Tontine, Projet
- **Dons** : Don, Famille, Lieu de culte, Association, Aide à un proche

Chaque opération a un champ **« Pour qui ? »** : *Moi* ou une des personnes ajoutées dans
**⚙ Paramètres** (en haut à droite) — une personne par ligne. La **monnaie** (FCFA par défaut) se change au même endroit.

Argent disponible = revenus − dépenses − épargne − dons.

## Installer
L'APK est compilé automatiquement par GitHub Actions (workflow « Construire l'APK BORA Budget »)
et publié dans la release **`budget-apk`** du dépôt : téléchargez `BORA-Budget.apk` sur le téléphone et ouvrez-le.
Android 8.0 minimum.
