# BORA Maison — Android + ESP32 en Wi-Fi (4 lampes, luminosité, alarme, assistant vocal « BORA »)

## 1. Ce qu'il faut acheter

| Élément | Quantité | Remarque |
|---|---|---|
| Carte **ESP32** (ESP32 DevKit / « ESP32-WROOM-32 ») | 1 | remplace l'Arduino **et** le HC-05 |
| **Option A – lampes LED 12 V** : MOSFET **IRLB8721** (ou IRLZ44N) + résistances 100 Ω et 10 kΩ | 4 de chaque | + alimentation 12 V et un petit convertisseur 12 V → 5 V pour l'ESP32 |
| **Option B – lampes 220 V** : module « AC Light Dimmer 4 canaux » (RobotDyn) | 1 | ampoules **dimmables** obligatoires |
| **Alarme** : buzzer actif 5 V + transistor 2N2222 + résistance 1 kΩ, **ou** module relais 1 canal + sirène 12 V | 1 | |

> ⚠️ Un **relais** ne permet que ON/OFF : il ne peut pas baisser la luminosité.
> L'ESP32 sort du **3,3 V** (et non 5 V) : prenez un MOSFET qui conduit bien à 3,3 V (IRLB8721 conseillé).

## 2. Câblage

```
Lampes (sorties PWM de l'ESP32)
 GPIO32 -> Salon   GPIO26 -> Balcon   GPIO33 -> Cuisine   GPIO25 -> Chambre
 GPIO13 -> Alarme
```

**Alarme (buzzer)**, avec un MOSFET comme pour les lampes :
```
GPIO13 --[100Ω]-- Grille (G) du MOSFET, [10kΩ] de G vers GND
Source (S) -> GND
Drain  (D) -> (–) du buzzer ; (+) du buzzer -> 5V (VIN)
```
(ou avec un transistor 2N2222 : GPIO13 --[1kΩ]-- Base, Émetteur -> GND, Collecteur -> (–) du buzzer)
Pour une vraie **sirène 12 V** : GPIO13 -> entrée IN d'un module relais (compatible 3,3 V) ;
le relais coupe le +12 V de la sirène. L'alarme s'arrête seule au bout de 2 minutes
(modifiable : `DUREE_ALARME` dans le programme).

**Option A (LED 12 V)**, pour chaque lampe :

![Schéma MOSFET](esp32/schema_mosfet.png)

**Montage validé (petites lampes 12 V ≤ 3 W) : transistor SS8050 seul**, sans MOSFET :
```
+12 V ── (+) lampe (–) ── C [SS8050]      (face plate vers vous : E – B – C)
GPIO ──[1 kΩ]── B ──[10 kΩ]── GND
E ── GND
Alimentation ESP32 : +12 V -> IN [L7805 sur radiateur] OUT -> broche 5V/VIN (+ 470 µF), GND commun
```
`SORTIES_INVERSEES = false`. ⚠️ Un seul réseau de masse : adaptateur (–), L7805 (milieu), GND ESP32,
émetteurs, résistances 10 kΩ. Vérifiez au multimètre que chaque point « GND » de la plaque est bien relié aux autres.

MOSFET **non « logic level »** (RFP50N06, IRFZ44N, IRF540N) : ajoutez un transistor 2N2222 et mettez
`SORTIES_INVERSEES = true` dans le programme :

![Schéma MOSFET + transistor](esp32/schema_mosfet_transistor.png)

```
ESP32 GPIO --[100Ω]-- Grille (G) du MOSFET
                       |
                     [10kΩ] vers GND
Source (S)  -> GND (commun ESP32 + alim 12 V)
Drain  (D)  -> (–) de la lampe LED ; (+) de la lampe -> +12 V
ESP32 alimentée par USB ou par un convertisseur 12 V -> 5 V sur la broche VIN/5V
```
Programme : `esp32/LampesESP32/LampesESP32.ino`

**Option B (220 V)** : Z-C du module -> **GPIO33**, PWM1..4 -> GPIO25, 26, 27, 14, VCC -> 3V3.
Bibliothèque **RBDdimmer** + paquet ESP32 en **version 2.0.17** (voir en tête du programme).
Programme : `esp32/LampesESP32_220V/LampesESP32_220V.ino`
⚠️ **Le 220 V peut tuer : faites faire la partie secteur par un électricien.**

## 3. Programmer l'ESP32
1. IDE Arduino → *Fichier > Préférences* → « URL de gestionnaire de cartes » :
   `https://espressif.github.io/arduino-esp32/package_esp32_index.json`
2. *Outils > Type de carte > Gestionnaire de cartes* → installez **esp32 by Espressif**.
3. Ouvrez le programme. En haut, `AVEC_BOX = false` (maison **sans box**) : l'ESP32 crée aussitôt son
   propre Wi-Fi **« BORA-Maison »**. **Changez le mot de passe** `AP_MDP` (8 caractères minimum).
   *(S'il y a un jour une box : mettez `AVEC_BOX = true` et renseignez nom / mot de passe / IP de la box.)*
4. Carte « **ESP32 Dev Module** », bon port COM → Téléverser
   (si « Connecting.... » bloque, maintenez le bouton **BOOT** de l'ESP32).
5. Moniteur série à **115200 bauds** : « Réseau Wi-Fi "BORA-Maison" créé. Adresse : 192.168.4.1 ».
6. **Test sans l'appli** : connectez le téléphone au Wi-Fi « BORA-Maison », ouvrez Chrome à l'adresse
   `http://192.168.4.1` → une petite page avec ON/OFF et curseurs apparaît.

## 4. Installer l'application Android
1. Installez **Android Studio** (gratuit) : https://developer.android.com/studio
2. *File > Open* → choisissez le dossier `android`. Attendez la fin de la synchronisation Gradle.
3. Sur le téléphone : activez les *Options pour les développeurs* + *Débogage USB*, branchez-le.
4. Cliquez ▶ **Run**. (Ou *Build > Build APK(s)* pour obtenir un fichier .apk à installer.)

## 5. Utilisation
1. Connectez le téléphone au Wi-Fi **« BORA-Maison »** (mot de passe choisi dans le programme).
   Android dit « Pas d'accès Internet » → choisissez **Rester connecté** / **Oui** (et cochez « Ne plus demander »).
   Plusieurs téléphones peuvent se connecter en même temps.
2. Ouvrez l'appli : elle trouve l'ESP32 toute seule (adresse `192.168.4.1`, déjà réglée).
   Le haut de l'écran affiche « Connecté : réseau BORA-Maison ».
3. Boutons **ON / OFF** et curseur de **luminosité** pour chaque pièce.
4. L'assistant s'appelle **BORA**. Deux façons de lui parler :
   - **Bouton « Parler à BORA »** : appuyez puis parlez. Vous pouvez dire « BORA » ou non.
   - **Interrupteur « Mains libres »** : le téléphone écoute en permanence (l'appli doit rester ouverte,
     l'écran reste allumé ; idéal pour un vieux téléphone posé sur un support et branché au chargeur).
     Là, il faut **commencer par « BORA »** pour que la télé ou les conversations ne déclenchent rien.
     Vous pouvez aussi dire juste « BORA » → il répond « Oui ? » → donnez l'ordre dans les 8 secondes.
5. BORA **répond à voix haute** (« J'allume le salon », « Alarme déclenchée ! »…).

BORA comprend **plusieurs façons de dire la même chose**. Exemples :

| Vous dites (avec ou sans « BORA ») | Résultat |
|---|---|
| « Allume le salon » · « Mets la lumière au salon » · « Allume la lampe du salon » · « Allume au salon » · « Éclaire le salon » · « Lumière au salon » · « Il fait noir dans le salon » | Salon allumé |
| « Le salon » (juste la pièce) | Allume le salon s'il est éteint, l'éteint s'il est allumé |
| « Éteins la cuisine » · « Coupe la lumière de la cuisine » · « Ferme la lampe de la cuisine » · « Je ne veux plus de lumière dans la cuisine » | Cuisine éteinte |
| « Allume tout » · « Éteins toutes les lumières » | Les 4 lampes |
| « Allume tout **sauf** la chambre » | Salon, balcon, cuisine |
| « Baisse un peu le salon » · « C'est trop fort dans le salon » | Salon –25 % |
| « Plus de lumière dans la chambre » · « Il fait trop sombre dans la chambre » | Chambre +25 % |
| « Mets la chambre à 30 % » · « Cuisine à la moitié » · « Salon au max » · « Chambre en veilleuse » | Niveau précis |
| « Allume la lumière » (sans dire la pièce) | BORA demande : « Quelle lampe dois-je allumer ? » → répondez « le salon », « tout »… |
| « Allume le salon » … puis « **Et la cuisine aussi** » | BORA refait le même ordre pour la cuisine |
| « Qu'est-ce qui est allumé ? » · « Est-ce que la cuisine est allumée ? » | BORA vous répond |
| « Bonne nuit » · « Je pars » | Éteint tout |
| « Je suis rentré » | Allume le salon |
| « Fais sonner l'alarme » / « Arrête l'alarme » | Alarme |
| « Bonjour » · « Merci » · « Quelle heure est-il ? » · « Qui es-tu ? » · « Que sais-tu faire ? » | Petite conversation |

La voix utilise l'application **Google** du téléphone (déjà présente sur la plupart des Android).
Pour la reconnaissance hors-ligne : *Paramètres Google > Voix > Reconnaissance vocale hors connexion > Français*.

## 6. Apparence
Bouton **🎨** en haut de l'écran : choisissez une couleur (Bleu nuit, Bleu océan, Noir, Violet,
Vert forêt, Bordeaux) ou **une photo de votre galerie** comme fond. Le choix est mémorisé.

## 7. Utilisation hors ligne (sans Internet)
- **Lampes, boutons, curseurs, alarme** : fonctionnent **sans Internet**. Tout passe par le Wi-Fi
  de la maison entre le téléphone et l'ESP32 ; la box n'a pas besoin d'être reliée à Internet.
- **Sans box du tout** (coupure de courant de la box, maison sans box…) : au démarrage, si l'ESP32
  ne trouve pas la box, il crée son **propre Wi-Fi « BORA-Maison »** (mot de passe `bora1234`).
  Connectez le téléphone à ce Wi-Fi ; l'appli le trouve toute seule (adresse `192.168.4.1`).
  Si Android dit « Pas d'accès Internet, rester connecté ? » → répondez **Oui**.
  Quand la box remarche, redémarrez l'ESP32 (bouton **EN**) pour qu'il la rejoigne.
- **Commande vocale hors ligne** : téléchargez une fois le français hors ligne, avec Internet :
  *Paramètres du téléphone > Google > Paramètres des applis Google > Recherche, Assistant et Voix >
  Voix > Reconnaissance vocale hors connexion > Français*.
  (Selon le téléphone : *Paramètres > Système > Langue > Reconnaissance vocale*.)
  Interrupteur **« Voix sans Internet »** (activé par défaut) : la voix est reconnue **sur le téléphone**,
  jamais envoyée sur Internet — idéal quand le réseau est instable. Sur Android 12 et plus, l'appli
  utilise en priorité le moteur « sur l'appareil » d'Android.
  Si vous le désactivez, l'appli utilise Internet quand il y en a, et repasse **toute seule** en
  hors ligne pendant 10 minutes dès que le réseau lâche.
  Test : mettez le téléphone en **mode avion** et dites « BORA, allume le salon ». Si l'écran affiche
  « le français n'est pas téléchargé », faites le téléchargement ci-dessus.
- **La voix de BORA** (réponses parlées) fonctionne déjà hors ligne sur la plupart des téléphones.
  Sinon : *Paramètres > Synthèse vocale > Moteur Google > Installer les données vocales > Français*.

## 8. iPhone, iPad, ordinateur : l'appli web BORA
L'APK ne s'installe que sur Android. Sur **iPhone** (ou tout autre appareil), l'ESP32 fournit une **appli web** :
1. Connectez l'iPhone au Wi-Fi **« BORA-Maison »** (« Pas d'accès Internet » → rester connecté).
2. Ouvrez **Safari** à l'adresse **`http://192.168.4.1`**.
3. Bouton **Partager** (carré avec flèche) → **« Sur l'écran d'accueil »** → l'icône **BORA** apparaît comme une appli.

Vous y trouvez : ON/OFF et curseurs des 4 lampes, Tout allumer/éteindre, l'alarme, et **« Parler à BORA »** :
tapez une phrase, ou touchez le champ puis le **🎤 du clavier de l'iPhone** pour dicter, puis **OK**.
BORA comprend les mêmes phrases que l'appli Android et répond à voix haute (case « Réponses parlées »).
L'affichage se met à jour tout seul toutes les 4 secondes (si quelqu'un d'autre change une lampe).

**Mode mains libres (iPhone)** : cochez **🎙️ Mains libres**, autorisez le micro, puis parlez sans toucher
le téléphone : « BORA, allume le salon », « BORA » → « Oui ? » → « éteins tout », « et la cuisine aussi »…
L'écran reste allumé ; la page doit rester ouverte au premier plan. À ouvrir **dans Safari**
(pas dans le navigateur intégré d'une autre appli, qui bloque souvent le micro).
Si le micro est refusé : *Réglages > Safari > Micro > Autoriser* (ou *Demander*).

> Pour modifier la page : éditez `esp32/web/index.html`, puis lancez `python3 esp32/web/generer.py`
> (recopie la page dans les programmes ESP32) avant de téléverser.

## 9. Ajouter des mots
Fichier `android/app/src/main/java/com/maison/lampes/VoiceParser.kt` :
listes `lampWords` (noms des pièces), les verbes (`baisse`, `eteins`, `allume`…) et `wakeRegex`
(les façons dont Google peut écrire « BORA » : bora, borah, borra… ajoutez-en si besoin).

## 10. Dépannage
- « ESP32 injoignable » : vérifiez que le téléphone est sur le même Wi-Fi (pas en 4G) et que l'adresse est bonne.
- L'ESP32 ne se connecte qu'au Wi-Fi **2,4 GHz** (pas au 5 GHz).
- `lampes.local` fonctionne sur PC et iPhone, mais pas sur tous les Android : utilisez plutôt l'adresse IP.
- BORA ne réagit pas en mains libres : regardez ce qui s'affiche en bas de l'écran. Si Google écrit
  « BORA » autrement (ex. « Dora »), ajoutez ce mot dans `wakeRegex` (fichier `VoiceParser.kt`).
- Sur certains téléphones, un petit « bip » est émis à chaque relance de l'écoute en mains libres :
  baissez le volume « Notifications » / « Système » du téléphone.
