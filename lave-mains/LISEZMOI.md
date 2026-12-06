# Lave-mains automatique — 2 postes (école)

Un **ESP32** surveille **2 capteurs à ultrasons**. Quand un enfant met les mains sous un robinet,
la **pompe de ce poste** démarre ; quand il retire les mains, l'eau s'arrête. Les 2 postes sont indépendants.

Programme : `LaveMainsESP32/LaveMainsESP32.ino`

## 1. Matériel

| Élément | Qté | Remarque |
|---|---|---|
| ESP32 DevKit (ESP32-WROOM-32) | 1 | |
| Capteur ultrasons **HC-SR04** | 2 | un par poste (le **HC-SR04P** marche en 3,3 V et évite le pont diviseur) |
| Électropompe **12 V DC** (pompe immergée ou pompe à membrane) | 2 | ~3 à 5 L/min suffit pour un robinet |
| **MOSFET IRLB8721** + diode **1N5819** (ou 1N4007) + résistances 100 Ω et 10 kΩ | 2 de chaque | commande de chaque pompe — *ou* un **module relais 2 canaux** |
| Résistances **1 kΩ** et **2 kΩ** | 2 + 2 | ponts diviseurs pour les ECHO (pas besoin avec HC-SR04P) |
| **Flotteur de niveau** (interrupteur à flotteur) | 2 | n°1 en **bas** du réservoir d'eau propre (niveau bas), n°2 en **haut** du réservoir d'eau sale (niveau plein) |
| LED **rouge** + LED **jaune** + 2 résistances **220 Ω** | 1 de chaque | voyants « eau propre basse » et « eau sale pleine » |
| Alimentation **12 V** (≥ 3 A pour 2 pompes) | 1 | |
| Convertisseur **12 V → 5 V** (ex. LM2596 / mini-buck) | 1 | alimente l'ESP32 (VIN) et les capteurs |
| Boîtier **étanche**, presse-étoupes, tuyaux, réservoir | | |

> ⚠️ **Sécurité près de l'eau et des enfants** : uniquement du **12 V** côté pompes et électronique.
> Le bloc secteur 230 V → 12 V reste **loin des projections**, sur une prise protégée par un **différentiel 30 mA**.
> Toute l'électronique dans un boîtier étanche, au-dessus du niveau de l'eau.

## 2. Câblage

### Capteurs (alimentés en 5 V)
```
HC-SR04 n°1              ESP32
 VCC  ------------------ 5V (VIN)
 GND  ------------------ GND
 TRIG ------------------ GPIO 5
 ECHO --[1kΩ]--+-------- GPIO 18
               |
             [2kΩ]
               |
              GND

HC-SR04 n°2 : pareil avec TRIG -> GPIO 19, ECHO (via pont 1k/2k) -> GPIO 21
```
Le pont diviseur ramène le 5 V de ECHO à 3,3 V : **indispensable** pour ne pas abîmer l'ESP32
(sauf avec un HC-SR04P alimenté en 3,3 V).

### Pompes (une fois par poste)
```
ESP32 GPIO 25 (poste 1) / GPIO 26 (poste 2)
   --[100Ω]-- Grille (G) IRLB8721
                |
             [10kΩ] -> GND
Source (S) -> GND (commun ESP32 + alimentation 12 V)
Drain  (D) -> fil (–) de la pompe
+12 V      -> fil (+) de la pompe
Diode 1N5819 en parallèle sur la pompe : trait (cathode) côté +12 V
```
**Avec un module relais** à la place : IN1 -> GPIO 25, IN2 -> GPIO 26, VCC -> 5 V, GND -> GND ;
le contact du relais coupe le +12 V de chaque pompe. Dans le programme, mettez
`POMPE_ACTIVE_HAUT = false` (la plupart des modules relais s'activent au niveau bas).

### Flotteurs et voyants
```
Flotteur EAU PROPRE (en bas du réservoir propre) : un fil -> GPIO 27, l'autre -> GND
Flotteur EAU SALE   (en haut du réservoir sale)  : un fil -> GPIO 32, l'autre -> GND

GPIO 4  --[220Ω]-- LED ROUGE (+) , (–) -> GND     = eau propre BASSE
GPIO 23 --[220Ω]-- LED JAUNE (+) , (–) -> GND     = eau sale PLEINE
```
(la patte la plus longue de la LED est le +)

| Situation | Pompes | Voyant |
|---|---|---|
| Tout va bien | marchent quand on présente les mains (≤ 15 cm) | éteints |
| Eau propre trop basse | **bloquées** | **rouge allumée** |
| Réservoir d'eau sale plein | **bloquées** (évite le débordement) | **jaune allumée** |

La LED bleue de la carte (GPIO 2) clignote aussi dès que les pompes sont bloquées.
Il suffit de remplir / vider le réservoir : tout redémarre seul.

**Placement du flotteur d'eau sale** : fixez-le à environ **5 cm sous le bord** du réservoir,
pour garder une marge (l'eau d'un lavage en cours continue de couler dans le réservoir).

## 3. Installer le programme
1. IDE Arduino → paquet **esp32 by Espressif** (comme pour BORA), carte **ESP32 Dev Module**.
2. Ouvrez `LaveMainsESP32.ino`, vérifiez les **RÉGLAGES** en haut, téléversez.
3. Moniteur série à **115200** : « Poste 1 : eau OUVERTE », « eau fermee (mains retirees) - 12 lavages »…

## 4. Réglages (en haut du programme)

| Réglage | Par défaut | Rôle |
|---|---|---|
| `DISTANCE_MAX_CM` | 15 | distance de détection des mains ; à ajuster selon la hauteur du capteur au-dessus du lavabo (le fond du lavabo doit être **plus loin** que cette valeur) |
| `CONFIRMATIONS` | 2 | évite les démarrages intempestifs |
| `DELAI_ARRET_MS` | 1500 | l'eau coule encore 1,5 s après le départ des mains |
| `DUREE_MAX_MS` | 30000 | 30 s maximum, puis il faut retirer et remettre les mains |
| `POMPE_ACTIVE_HAUT` | true | `true` = MOSFET ; `false` = module relais classique |
| `UTILISER_FLOTTEUR` | true | `false` seulement pour des essais sans flotteur |
| `FLOTTEUR_FERME_SI_EAU` | true | à inverser si les pompes refusent de démarrer réservoir plein |
| `UTILISER_FLOTTEUR_SALE` | true | `false` seulement pour des essais sans flotteur d'eau sale |
| `FLOTTEUR_SALE_FERME_SI_PLEIN` | true | à inverser si la LED jaune s'allume alors que le réservoir sale est vide |

## 5. Conseils d'installation
- Placez chaque capteur **au-dessus de la zone des mains**, à côté de la sortie d'eau, orienté vers le bas,
  et **à l'abri des éclaboussures** (les gouttes sur le capteur faussent la mesure).
- Écartez les 2 postes d'au moins 40 cm, ou mettez une petite cloison entre eux.
- Mesurez la distance capteur → fond du lavabo (ex. 25 cm) et réglez `DISTANCE_MAX_CM` nettement en dessous (ex. 15).
- Premier essai **sans eau** (pompes débranchées) en regardant le Moniteur série.
