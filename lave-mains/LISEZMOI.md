# Lave-mains automatique — 2 postes (école)

Un **ESP32** surveille **2 capteurs à ultrasons**. Quand un enfant met les mains sous un robinet,
la **pompe de ce poste** démarre ; quand il retire les mains, l'eau s'arrête. Les 2 postes sont indépendants.

Programme : `LaveMainsESP32/LaveMainsESP32.ino`

## 1. Matériel

| Élément | Qté | Remarque |
|---|---|---|
| ESP32 DevKit (ESP32-WROOM-32, USB-C) | 1 | |
| Capteur ultrasons **HC-SR04** (modèle bleu à broches Trig/RX/SCL, Echo/TX/SDA) | 2 | un par poste ; ce modèle fonctionne en **3,3 V** → pas de pont diviseur |
| Électropompe **12 V DC** (pompe immergée ou pompe à membrane) | 2 | ~3 à 5 L/min suffit pour un robinet |
| **MOSFET IRLB8721** + diode **1N5819** (ou 1N4007) + résistances 100 Ω et 10 kΩ | 2 de chaque | commande de chaque pompe — *ou* un **module relais 2 canaux** |
| Résistances **1 kΩ** et **2 kΩ** | 2 + 2 | *seulement* si les capteurs ultrasons sont alimentés en 5 V |
| **Capteur d'eau « Water Sensor »** (plaque rouge, broches S + −) | 1 | en **haut** du réservoir d'**eau sale** : bloque les pompes quand il est plein |
| **Flotteur de niveau** (interrupteur à flotteur) | 1 | en bas du réservoir d'**eau propre** : fait sonner le buzzer quand l'eau est finie |
| **Buzzer** 3,3–5 V (actif de préférence) | 1 | alarme « eau propre finie » |
| LED **jaune** + résistance **220 Ω** | 1 | voyant « eau sale pleine » |
| Alimentation **12 V** (≥ 3 A pour 2 pompes) | 1 | |
| Convertisseur **12 V → 5 V** (ex. LM2596 / mini-buck) | 1 | alimente l'ESP32 (VIN) et les capteurs |
| Boîtier **étanche**, presse-étoupes, tuyaux, réservoir | | |

> ⚠️ **Sécurité près de l'eau et des enfants** : uniquement du **12 V** côté pompes et électronique.
> Le bloc secteur 230 V → 12 V reste **loin des projections**, sur une prise protégée par un **différentiel 30 mA**.
> Toute l'électronique dans un boîtier étanche, au-dessus du niveau de l'eau.

## 2. Câblage

### Capteurs ultrasons (alimentés en 3,3 V)
```
HC-SR04 n°1                 ESP32
 Vcc            ----------- 3V3
 Trig/RX/SCL    ----------- GPIO 5
 Echo/TX/SDA    ----------- GPIO 18
 Gnd            ----------- GND

HC-SR04 n°2 : pareil avec Trig -> GPIO 19, Echo -> GPIO 21
```
Votre modèle de HC-SR04 accepte le 3,3 V : l'ECHO sort alors en 3,3 V, sans danger pour l'ESP32.
⚠️ **Si vous l'alimentez en 5 V** (VIN), ajoutez obligatoirement le pont diviseur sur ECHO :
`ECHO --[1kΩ]--+-- GPIO 18` et `+--[2kΩ]-- GND`.
Laissez le petit plot « I/O » au dos tel quel (mode Trig/Echo, celui par défaut).

### Capteur d'eau du réservoir d'eau sale (« Water Sensor » rouge)
```
Water Sensor            ESP32
 S  (signal) ---------- GPIO 32
 +  (alimentation) ---- GPIO 33   (l'ESP32 l'alimente seulement pendant la mesure)
 -  ------------------- GND
```
- Fixez la plaque **verticalement**, pistes vers le bas, le **bas des pistes à ~5 cm sous le bord**
  du réservoir : quand l'eau sale touche les pistes, les pompes s'arrêtent et la LED jaune s'allume.
- La partie avec les composants et les broches doit rester **au sec** (seules les pistes vont dans l'eau) ;
  protégez les soudures avec de la colle chaude ou du vernis.
- Il n'est alimenté qu'un instant toutes les 0,5 s : cela évite que l'eau ronge ses pistes.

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

GPIO 4  ----------- BUZZER (+) , (–) -> GND       = eau propre FINIE
GPIO 23 --[220Ω]-- LED JAUNE (+) , (–) -> GND     = eau sale PLEINE
```
(la patte la plus longue de la LED est le +)

| Situation | Pompes | Voyant |
|---|---|---|
| Tout va bien | marchent quand on présente les mains (≤ 15 cm) | éteints |
| Eau propre finie | **bloquées** (jamais à sec) | **buzzer** : bips jusqu'au remplissage |
| Réservoir d'eau sale plein | **bloquées** (évite le débordement) | **jaune allumée** |

La LED bleue de la carte (GPIO 2) clignote aussi dès que les pompes sont bloquées.
Il suffit de remplir / vider le réservoir : tout redémarre seul.

**Réglage du capteur d'eau sale** : ouvrez le Moniteur série (115200). Toutes les 3 s s'affiche
`Capteur eau sale : 0 (plein a partir de 800)`. Notez la valeur à sec, puis pistes trempées dans l'eau,
et réglez `SEUIL_EAU_SALE` entre les deux (et `SEUIL_EAU_SALE_OK` un peu en dessous).

**Flotteur d'eau propre** : le contact doit être **fermé quand il y a de l'eau**. Si le buzzer sonne alors
que le réservoir est plein, retournez le flotteur sur sa tige, ou mettez `FLOTTEUR_FERME_SI_EAU = false`.
Pour des essais sans flotteur, mettez `UTILISER_FLOTTEUR = false` (sinon le buzzer sonne).

**Buzzer** : un buzzer *actif* sonne seul (`BUZZER_ACTIF = true`). S'il ne fait qu'un petit clic,
c'est un buzzer *passif* : mettez `BUZZER_ACTIF = false`.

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
| `DUREE_MAX_MS` | 20000 | 20 s maximum, puis il faut retirer et remettre les mains |
| `POMPE_ACTIVE_HAUT` | true | `true` = MOSFET ; `false` = module relais classique |
| `UTILISER_FLOTTEUR` | true | `false` seulement pour des essais sans flotteur |
| `BUZZER_ACTIF` | true | `false` pour un buzzer passif |
| `BIP_MS` / `PAUSE_MS` | 300 / 700 | rythme des bips |
| `FLOTTEUR_FERME_SI_EAU` | true | à inverser si les pompes refusent de démarrer réservoir plein |
| `UTILISER_CAPTEUR_SALE` | true | `false` seulement pour des essais sans le capteur d'eau sale |
| `SEUIL_EAU_SALE` | 800 | valeur (0–4095) à partir de laquelle le réservoir sale est « plein » |
| `SEUIL_EAU_SALE_OK` | 400 | sous cette valeur, le réservoir redevient « OK » |

## 5. Conseils d'installation
- Placez chaque capteur **au-dessus de la zone des mains**, à côté de la sortie d'eau, orienté vers le bas,
  et **à l'abri des éclaboussures** (les gouttes sur le capteur faussent la mesure).
- Écartez les 2 postes d'au moins 40 cm, ou mettez une petite cloison entre eux.
- Mesurez la distance capteur → fond du lavabo (ex. 25 cm) et réglez `DISTANCE_MAX_CM` nettement en dessous (ex. 15).
- Premier essai **sans eau** (pompes débranchées) en regardant le Moniteur série.
