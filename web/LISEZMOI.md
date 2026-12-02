# HVN GESTION — version web (iPhone, Android, ordinateur)

Adresse : **https://sk2111177.github.io/bora-maison/**

Sur iPhone : ouvrir l'adresse dans **Safari** → bouton **Partager** → **« Sur l'écran d'accueil »** → **Ajouter**.
L'appli s'ouvre alors en plein écran, avec son icône, et marche même sans internet.

## Contenu
Compte (e-mail ou numéro + mot de passe, code de secours), budget (revenus, dépenses, épargne, dons, $ ⇄ FC),
comptes Espèces / M-Pesa / Orange Money / Airtel Money, transferts, import de SMS (copier-coller),
graphiques (bougies, barres, anneaux), **Mon entreprise** (ventes de gaz, stock, caisse, bénéfices, évolution),
planning, visites, sauvegarde / restauration, export Excel, 6 thèmes, français / anglais.

Pas encore dans la version web : Trading Premium, budgets, objectifs, dettes, rappels par notification.

## Données
Tout reste dans le navigateur du téléphone (rien n'est envoyé). Les **sauvegardes sont compatibles avec
l'appli Android** : sauvegarder sur Android, puis « Restaurer une sauvegarde » sur l'iPhone (compte et mot de passe repris).

## Développement
Fichiers simples, sans compilation : `index.html`, `style.css`, `js/*.js`, `sw.js` (hors ligne).
Traductions : `python3 web/tools/gen_i18n.py` reprend les traductions anglaises de l'appli Android
(`I18nEn.kt`) et y ajoute `web/i18n-web-en.json`, puis écrit `js/i18n.js`.
Publication automatique par GitHub Actions (`.github/workflows/web.yml`) sur la branche `gh-pages`.
