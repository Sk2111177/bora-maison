# Publier HVN GESTION sur le Google Play Store

## 1. Ce qu'il faut
- Un **compte développeur Google Play** : https://play.google.com/console (25 $ une seule fois, pièce d'identité demandée).
- Une **clé de publication** (« upload key ») — à créer une fois, à **ne jamais perdre ni partager**.
- La **politique de confidentialité** : fichier `CONFIDENTIALITE.md` (il faut une adresse web publique :
  ce fichier sur GitHub si le dépôt est public, ou une page Google Sites / Notion).

## 2. Créer la clé de publication (sur un ordinateur avec Java ou Android Studio)
```
keytool -genkeypair -keystore hvn-upload.keystore -alias hvn-upload -keyalg RSA -keysize 2048 -validity 10000
```
Notez les mots de passe. Gardez `hvn-upload.keystore` en **deux endroits sûrs** (clé USB + Drive privé).

## 3. Donner la clé à GitHub (secrets)
Dépôt GitHub → *Settings* → *Secrets and variables* → *Actions* → *New repository secret* :

| Nom | Valeur |
|---|---|
| `HVN_KEYSTORE_BASE64` | le fichier encodé : `base64 -w0 hvn-upload.keystore` (Linux/Mac) ou `certutil -encode` (Windows, sans les lignes BEGIN/END) |
| `HVN_KEYSTORE_PASSWORD` | mot de passe du fichier |
| `HVN_KEY_ALIAS` | `hvn-upload` |
| `HVN_KEY_PASSWORD` | mot de passe de la clé |

À la compilation suivante, l'onglet **Actions** contiendra `HVN-GESTION-playstore.aab` : c'est ce fichier
qu'on envoie sur la Play Console. Activez **« Signature d'application par Google Play »** (proposé par défaut) :
si la clé de publication est perdue, Google peut la remplacer.

> La clé `app/hvn-test.keystore` du dépôt est une clé de **test** publique : elle sert seulement aux APK
> d'essai. Ne l'utilisez jamais pour le Play Store.

## 4. Avant de publier
- Monter `versionCode` (+1 à chaque envoi) et `versionName` dans `app/build.gradle.kts`.
- `applicationId` est `com.bora.budget` : il ne pourra plus changer après la première publication.
  Si vous voulez `com.hvn.gestion` (par exemple), il faut le changer **avant** la première publication.
- Tester sur plusieurs téléphones (petit écran, Android 8 à 15).

## 5. Fiche Play Store (à copier)

**Nom** : HVN GESTION — Budget & Mobile Money

**Description courte (FR)** : Budget en FC et en $, M-Pesa, Orange Money, Airtel Money, épargne et planning.

**Short description (EN)** : Budget in FC & $, M-Pesa, Orange & Airtel Money, savings and planning.

**Description complète (FR)** :
HVN GESTION vous aide à maîtriser votre argent, en francs congolais et en dollars.
• Revenus, dépenses, épargne, dons — loyer, nourriture, carburant, études, forfaits…
• Comptes Espèces, M-Pesa, Orange Money, Airtel Money : soldes, transferts, frais
• Import des SMS Mobile Money en un geste (Partager → HVN GESTION)
• Conversion $ ⇄ FC avec votre propre taux
• Graphiques façon bourse, budgets avec alertes, objectifs d'épargne, prévision de fin de mois
• Dettes et prêts, opérations automatiques (loyer, salaire…)
• Planning de la journée et calendrier des visites, avec rappels
• Fonctionne sans internet, données uniquement sur votre téléphone, code de verrouillage
• Français et anglais, 6 thèmes de couleurs

**Catégorie** : Finance · **Classification** : Tout public · **Publicités** : non · **Données collectées** : aucune.

**Captures d'écran** : 4 à 8 captures (Accueil, Graphiques, Comptes, Planning, Visites) — format téléphone.
