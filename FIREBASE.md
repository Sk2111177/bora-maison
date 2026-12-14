# HVN GESTION — mise en place du compte en ligne (Firebase)

Une seule base Firebase sert à l'appli **Android** et à la **version web (iPhone)**.
Offre gratuite « Spark » : aucune carte bancaire, aucune mise en pause.

## 1. Créer le projet
1. Ouvrir **https://console.firebase.google.com** (compte Google) → **Créer un projet**.
2. Nom : `hvn-gestion` → Continuer. **Google Analytics : désactivé** → Créer le projet.

## 2. Activer la connexion par e-mail
**Créer (Build) > Authentication > Commencer > Méthode de connexion > E-mail/Mot de passe** → activer le
premier interrupteur (pas le « lien par e-mail ») → **Enregistrer**.
Conseillé : **Authentication > Modèles** → langue **Français** (e-mails « mot de passe oublié » en français).

## 3. Créer la base de données
**Créer > Firestore Database > Créer une base de données** → édition **Standard** → emplacement au choix
(ex. `europe-west1`) → **Démarrer en mode production** → Créer.
Puis onglet **Règles**, remplacer tout le texte par ceci, et **Publier** :

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    // Chaque personne ne peut lire et écrire QUE ses propres données.
    match /users/{userId} {
      allow read, write: if request.auth != null && request.auth.uid == userId;
    }
  }
}
```

## 4. Récupérer les deux identifiants
**⚙ Paramètres du projet > Général > Vos applications > icône Web `</>`** → surnom `HVN web` → Enregistrer
(pas besoin de Firebase Hosting). Dans le bloc `firebaseConfig` affiché, noter :
- `apiKey` (commence par `AIza…`)
- `projectId` (ex. `hvn-gestion-1a2b3`)

Ces deux valeurs sont **publiques** (elles sont visibles dans toute appli Firebase) : la sécurité vient des
règles de l'étape 3. Elles se mettent dans :
- `web/js/cloud.js` → `CLOUD_CONFIG = { apiKey: '…', projectId: '…' }`
- `budget/app/src/main/java/com/bora/budget/Cloud.kt` → `CloudConfig.API_KEY` et `PROJECT_ID`

## Fonctionnement
- Données de chaque compte : document `users/{uid}` (champ `data` = la même sauvegarde JSON que l'export).
- Envoi automatique ~3 s après chaque modification ; hors ligne, envoi au retour d'internet.
- Si deux appareils ont modifié les données en même temps, l'appli demande lesquelles garder.
- Déconnexion : les données restent en ligne et sont effacées du téléphone.
- Connexion par numéro : il devient un identifiant interne `243XXXXXXXXX@tel.hvn-gestion.app`
  (pas de SMS, donc gratuit ; mais pas de « mot de passe oublié » par e-mail pour ces comptes).
