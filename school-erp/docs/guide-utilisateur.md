# Guide utilisateur — Phase 1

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
un rôle personnalisé. Les permissions des modules financiers, pédagogiques, etc.
apparaîtront avec leurs phases.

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
