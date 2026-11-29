# BORA — Simulation dans Proteus (Arduino UNO)

Proteus ne simule ni l'ESP32 ni le Wi-Fi. Cette version **Arduino UNO** fait la même chose que le vrai système
(4 lampes variables + alarme), mais l'appli est remplacée par le **Virtual Terminal** (vous tapez les ordres)
et par **5 boutons-poussoirs**. Un **écran LCD** affiche l'état des lampes.

Programme : `arduino/BORA_Proteus/BORA_Proteus.ino`

## 1. Obtenir le fichier .hex
**Le plus simple** : téléchargez-le directement (fabriqué par GitHub) :
https://github.com/Sk2111177/bora-maison/releases/download/proteus-hex/BORA_Proteus.hex

**Ou avec l'IDE Arduino** : ouvrez le programme, *Outils > Type de carte > Arduino Uno*,
puis *Croquis > Exporter les binaires compilés*. Le fichier `BORA_Proteus.ino.standard.hex`
(ou `build/.../BORA_Proteus.ino.hex`) apparaît dans le dossier du programme
(*Croquis > Afficher le dossier du croquis*).

## 2. Composants à placer dans Proteus (touche **P** pour les chercher)

| Composant Proteus | Nombre | Rôle |
|---|---|---|
| `ATMEGA328P` | 1 | le cerveau de l'Arduino UNO |
| `LED-YELLOW` (ou LED-RED…) | 4 | les lampes Salon, Balcon, Cuisine, Chambre |
| `RES` (220 Ω) | 4 | une résistance par LED |
| `BUTTON` | 5 | 4 boutons lampes + 1 bouton alarme |
| `BUZZER` | 1 | l'alarme (Proteus joue le son) |
| `LM016L` | 1 | écran LCD 16×2 |
| `VIRTUAL TERMINAL` (menu *Instruments*) | 1 | remplace l'appli : on y tape les ordres |
| `OSCILLOSCOPE` (facultatif, *Instruments*) | 1 | voir la variation de luminosité (PWM) |

> Si vous avez la bibliothèque « Arduino UNO » pour Proteus (ex. *Simulino*), vous pouvez l'utiliser
> à la place de l'ATMEGA328P : mêmes broches D0…D13 / A0…A4.

## 3. Câblage

| Arduino | Broche ATMEGA328P | Brancher sur |
|---|---|---|
| D0 (RX) | 2 (PD0) | **TXD** du Virtual Terminal |
| D1 (TX) | 3 (PD1) | **RXD** du Virtual Terminal |
| D2 | 4 (PD2) | LCD **D7** |
| D3 | 5 (PD3) | Résistance 220 Ω → LED **Salon** → GND |
| D4 | 6 (PD4) | LCD **D5** |
| D5 | 11 (PD5) | Résistance 220 Ω → LED **Balcon** → GND |
| D6 | 12 (PD6) | Résistance 220 Ω → LED **Cuisine** → GND |
| D7 | 13 (PD7) | LCD **D6** |
| D8 | 14 (PB0) | **BUZZER** → GND |
| D9 | 15 (PB1) | Résistance 220 Ω → LED **Chambre** → GND |
| D10 | 16 (PB2) | LCD **D4** |
| D11 | 17 (PB3) | LCD **E** |
| D12 | 18 (PB4) | LCD **RS** |
| A0 | 23 (PC0) | Bouton **Salon** → GND |
| A1 | 24 (PC1) | Bouton **Balcon** → GND |
| A2 | 25 (PC2) | Bouton **Cuisine** → GND |
| A3 | 26 (PC3) | Bouton **Chambre** → GND |
| A4 | 27 (PC4) | Bouton **Alarme** → GND |

LCD LM016L : **VSS** → GND, **VDD** → +5 V (POWER), **VEE** → GND, **RW** → GND, D0–D3 non branchés.
Les boutons n'ont pas besoin de résistance (résistances internes « pull-up » activées dans le programme).
L'alimentation de l'ATMEGA328P est automatique dans Proteus.

## 4. Charger le programme
1. Double-cliquez sur l'**ATMEGA328P**.
2. **Program File** → choisissez `BORA_Proteus.hex`.
3. **Clock Frequency** → `16MHz` (important, sinon le terminal affiche des caractères bizarres).
4. **CKDIV8** → *Unprogrammed* · **CKSEL Fuses** → *(1111) Ext. Crystal High Freq.* · OK.
5. Double-cliquez sur le **Virtual Terminal** → **Baud Rate** `9600`, 8 bits, pas de parité, 1 stop.

## 5. Lancer et tester
Cliquez ▶ (en bas à gauche). L'écran LCD affiche « BORA Maison », puis l'état des 4 lampes.
Cliquez **dans la fenêtre du Virtual Terminal** et tapez (sans accents), puis **Entrée** :

| Tapez | Résultat |
|---|---|
| `allume salon` | LED Salon allumée, LCD « Sal 100% » |
| `eteins cuisine` | LED Cuisine éteinte |
| `allume tout` / `eteins tout` | Les 4 LED |
| `salon 30` ou `mets salon a 30` | Salon à 30 % |
| `baisse chambre` / `augmente balcon` | –25 % / +25 % |
| `alarme` / `arrete alarme` | Buzzer qui sonne / s'arrête, LCD « !! ALARME !! » |
| `etat` ou `?` | Liste l'état de toutes les lampes |
| `L1:75` · `A:1` · `A:0` | Mêmes ordres que l'appli envoie à l'ESP32 |
| `aide` | Rappel des commandes |

Les **boutons** : un appui allume la lampe, un autre l'éteint ; le 5e bouton déclenche/arrête l'alarme.

> Pour voir ce que vous tapez : clic droit sur le Virtual Terminal → **Echo Typed Characters**.
> Si le terminal ne s'affiche pas : menu *Debug > Virtual Terminal*.

**Luminosité** : les LED de Proteus montrent surtout allumé/éteint. Pour voir la variation, branchez
l'**oscilloscope** sur D3 : à 30 % les impulsions sont courtes, à 100 % le signal est continu.
