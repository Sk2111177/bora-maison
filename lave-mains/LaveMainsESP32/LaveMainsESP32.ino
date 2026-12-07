/*
  LAVE-MAINS AUTOMATIQUE — 2 postes (école)
  ESP32 + 2 capteurs ultrasons HC-SR04 + 2 électropompes 12 V

  Fonctionnement :
    - L'enfant met les mains sous le robinet -> le capteur le détecte -> la pompe de CE poste démarre.
    - Il retire les mains -> l'eau s'arrête après 1,5 s.
    - Sécurité : 20 s maximum d'affilée ; pour relancer, retirer les mains puis les remettre.
    - Sécurité : si le réservoir d'EAU PROPRE est vide (flotteur), les pompes s'arrêtent
      (elles ne tournent jamais à sec) et le BUZZER sonne jusqu'au remplissage.
    - Sécurité : si le réservoir d'EAU SALE est plein (capteur « Water Sensor »), les pompes s'arrêtent
      (sinon il déborderait) et la LED JAUNE s'allume.

  Câblage (détails dans LISEZMOI.md) :
    Poste 1 : HC-SR04 TRIG -> GPIO 5    ECHO -> GPIO 18    Pompe 1 -> GPIO 25
    Poste 2 : HC-SR04 TRIG -> GPIO 19   ECHO -> GPIO 21    Pompe 2 -> GPIO 26
    (capteurs alimentés en 3,3 V : pas de pont diviseur ; en 5 V : pont 1k/2k obligatoire sur ECHO)
    Flotteur eau propre (niveau bas) : GPIO 27 <-> GND    Buzzer "eau propre vide" : GPIO 4 (+), GND (-)
    Capteur d'eau "Water Sensor" (réservoir sale) : S -> GPIO 32, + -> GPIO 33, - -> GND
                                                    LED jaune "eau sale pleine"  : GPIO 23
    LED bleue de la carte (GPIO 2) : clignote dès qu'un réservoir bloque les pompes.

  Carte dans l'IDE Arduino : "ESP32 Dev Module".
*/

// ================= RÉGLAGES (à adapter sur place) =================
const int   DISTANCE_MIN_CM   = 2;      // plus près = mesure non fiable, ignorée
const int   DISTANCE_MAX_CM   = 15;     // mains détectées à 15 cm ou moins
const int   CONFIRMATIONS     = 2;      // nb de mesures de suite avant d'ouvrir l'eau
const unsigned long DELAI_ARRET_MS = 1500;   // l'eau coule encore 1,5 s après le départ des mains
const unsigned long DUREE_MAX_MS   = 20000;  // 20 s maximum d'affilée
const unsigned long PAUSE_MESURE_MS = 60;    // pause entre deux mesures (capteurs à tour de rôle)

// Module relais : la plupart s'activent avec un niveau BAS (LOW).
// MOSFET : niveau HAUT (HIGH). Mettez true pour un MOSFET ou un relais "actif HAUT".
const bool POMPE_ACTIVE_HAUT = true;

// Flotteur de niveau. Mettez false si vous n'en installez pas (déconseillé : la pompe peut tourner à sec).
// Mettez false seulement pour des essais sans flotteur (sinon, flotteur absent = « vide » = buzzer).
const bool UTILISER_FLOTTEUR = true;
// true = le contact du flotteur est FERMÉ quand il y a de l'eau (cas le plus courant)
const bool FLOTTEUR_FERME_SI_EAU = true;

// Capteur d'eau rouge « Water Sensor » dans le réservoir d'EAU SALE, fixé en HAUT
// (le bas des pistes environ 5 cm sous le bord). Mettez false pour des essais sans lui.
const bool UTILISER_CAPTEUR_SALE = true;
// Valeur lue (0..4095) à partir de laquelle on considère le réservoir PLEIN.
// Le Moniteur série affiche la valeur toutes les 3 s : notez-la à sec puis pistes dans l'eau,
// et mettez un seuil entre les deux (sec ≈ 0, mouillé ≈ 1500 à 2500 selon l'eau).
const int SEUIL_EAU_SALE = 800;
// Le réservoir redevient « OK » seulement sous ce seuil-ci (évite de clignoter à la limite).
const int SEUIL_EAU_SALE_OK = 400;
// Buzzer ACTIF (il sonne tout seul quand on l'alimente, souvent avec un autocollant) : true.
// Buzzer PASSIF (il ne fait qu'un petit « clic » sur une pile) : false.
const bool BUZZER_ACTIF = true;
const unsigned long BIP_MS   = 300;    // durée d'un bip
const unsigned long PAUSE_MS = 700;    // silence entre deux bips
// ================================================================

const uint8_t PIN_FLOTTEUR      = 27;   // eau propre
const uint8_t PIN_CAPTEUR_SALE  = 32;   // S du capteur d'eau (entrée analogique ADC1)
const uint8_t PIN_ALIM_CAPTEUR  = 33;   // + du capteur : alimenté seulement pendant la mesure
const uint8_t PIN_VOYANT        = 2;    // LED bleue de la carte
const uint8_t PIN_BUZZER        = 4;    // buzzer : eau propre vide
const uint8_t PIN_LED_SALE      = 23;   // LED jaune : eau sale pleine

struct Poste {
  const char* nom;
  uint8_t trig, echo, pompe;
  bool eauOuverte;
  bool bloque;               // après 20 s : attendre que les mains partent
  int detections;
  unsigned long debut, dernierVu, absentDepuis;
  unsigned long lavages;     // compteur pour les statistiques
};

Poste postes[2] = {
  {"Poste 1", 5, 18, 25, false, false, 0, 0, 0, 0, 0},
  {"Poste 2", 19, 21, 26, false, false, 0, 0, 0, 0, 0},
};

uint8_t posteSuivant = 0;
unsigned long derniereMesure = 0, dernierClignote = 0;
bool propreBasPrecedent = false, salePleinPrecedent = false;

// ----------------------------------------------------------------
/** Petit anti-rebond : l'eau qui bouge fait sautiller les flotteurs. */
struct Flotteur { uint8_t pin; bool etat; bool brut; unsigned long depuis; };
Flotteur fPropre = {PIN_FLOTTEUR, false, false, 0};
const unsigned long ANTI_REBOND_MS = 500;

/** Renvoie true si le contact du flotteur est fermé (stable depuis 0,5 s). */
bool contactFerme(Flotteur& f) {
  bool b = (digitalRead(f.pin) == LOW);   // INPUT_PULLUP : fermé = LOW
  if (b != f.brut) { f.brut = b; f.depuis = millis(); }
  if (millis() - f.depuis >= ANTI_REBOND_MS) f.etat = f.brut;
  return f.etat;
}

/** Bips intermittents tant que l'eau propre manque, silence sinon. */
bool buzzerEnMarche = false;
void buzzer(bool on) {
  if (on == buzzerEnMarche) return;
  buzzerEnMarche = on;
  if (BUZZER_ACTIF) digitalWrite(PIN_BUZZER, on ? HIGH : LOW);
  else if (on) tone(PIN_BUZZER, 2000);
  else noTone(PIN_BUZZER);
}
void sonnerBuzzer(bool alerte) {
  if (!alerte) { buzzer(false); return; }
  buzzer(millis() % (BIP_MS + PAUSE_MS) < BIP_MS);
}

void commanderPompe(Poste& p, bool marche) {
  bool niveau = POMPE_ACTIVE_HAUT ? marche : !marche;
  digitalWrite(p.pompe, niveau ? HIGH : LOW);
}

/** Mesure la distance en cm (-1 si rien devant le capteur). */
int mesurerCm(const Poste& p) {
  digitalWrite(p.trig, LOW);
  delayMicroseconds(2);
  digitalWrite(p.trig, HIGH);
  delayMicroseconds(10);
  digitalWrite(p.trig, LOW);
  unsigned long duree = pulseIn(p.echo, HIGH, 25000UL);   // 25 ms max (~4 m)
  if (duree == 0) return -1;
  return (int)(duree / 58UL);
}

/** Réservoir d'eau propre suffisamment rempli ? */
bool eauPropreOk() {
  if (!UTILISER_FLOTTEUR) return true;
  bool ferme = contactFerme(fPropre);
  return FLOTTEUR_FERME_SI_EAU ? ferme : !ferme;
}

/*
  Réservoir d'eau sale plein ?
  Le capteur n'est alimenté que quelques millisecondes par seconde : sinon le courant
  permanent dans l'eau ronge ses pistes (électrolyse) en quelques semaines.
  Il faut 2 lectures « plein » de suite pour bloquer (les vagues ne déclenchent rien).
*/
bool salePleinEtat = false;
int  valeurSale = 0, lecturesPleines = 0;
unsigned long derniereLectureSale = 0, dernierAffichageSale = 0;

bool eauSalePleine() {
  if (!UTILISER_CAPTEUR_SALE) return false;
  unsigned long t = millis();
  if (t - derniereLectureSale >= 500) {
    derniereLectureSale = t;
    digitalWrite(PIN_ALIM_CAPTEUR, HIGH);
    delay(10);
    long somme = 0;
    for (int i = 0; i < 4; i++) somme += analogRead(PIN_CAPTEUR_SALE);
    digitalWrite(PIN_ALIM_CAPTEUR, LOW);
    valeurSale = somme / 4;

    if (!salePleinEtat) {
      lecturesPleines = (valeurSale >= SEUIL_EAU_SALE) ? lecturesPleines + 1 : 0;
      if (lecturesPleines >= 2) salePleinEtat = true;
    } else if (valeurSale < SEUIL_EAU_SALE_OK) {
      salePleinEtat = false;
      lecturesPleines = 0;
    }
  }
  if (t - dernierAffichageSale >= 3000) {
    dernierAffichageSale = t;
    Serial.printf("Capteur eau sale : %d (plein a partir de %d)\n", valeurSale, SEUIL_EAU_SALE);
  }
  return salePleinEtat;
}

void ouvrirEau(Poste& p) {
  p.eauOuverte = true;
  p.debut = millis();
  commanderPompe(p, true);
  Serial.printf("%s : eau OUVERTE\n", p.nom);
}

void fermerEau(Poste& p, const char* raison) {
  p.eauOuverte = false;
  commanderPompe(p, false);
  p.lavages++;
  Serial.printf("%s : eau fermee (%s) - %lu lavages\n", p.nom, raison, p.lavages);
}

void gererPoste(Poste& p, bool eauDispo) {
  unsigned long maintenant = millis();
  int cm = mesurerCm(p);
  bool mains = (cm >= DISTANCE_MIN_CM && cm <= DISTANCE_MAX_CM);

  if (mains) {
    p.detections++;
    p.dernierVu = maintenant;
    p.absentDepuis = 0;
  } else {
    p.detections = 0;
    if (p.absentDepuis == 0) p.absentDepuis = maintenant;
  }

  // Après le temps maximum : on attend que les mains partent vraiment avant d'autoriser un nouveau lavage
  if (p.bloque && !mains && maintenant - p.absentDepuis > DELAI_ARRET_MS) {
    p.bloque = false;
    Serial.printf("%s : de nouveau pret\n", p.nom);
  }

  if (!p.eauOuverte) {
    if (!p.bloque && eauDispo && p.detections >= CONFIRMATIONS) ouvrirEau(p);
    return;
  }

  // L'eau coule : faut-il l'arrêter ?
  if (!eauDispo) {
    fermerEau(p, "reservoir bloque");
  } else if (maintenant - p.debut > DUREE_MAX_MS) {
    fermerEau(p, "temps maximum");
    p.bloque = true;
    p.absentDepuis = mains ? 0 : maintenant;
  } else if (maintenant - p.dernierVu > DELAI_ARRET_MS) {
    fermerEau(p, "mains retirees");
  }
}

// ----------------------------------------------------------------
void setup() {
  Serial.begin(115200);
  for (auto& p : postes) {
    pinMode(p.trig, OUTPUT);
    digitalWrite(p.trig, LOW);
    pinMode(p.echo, INPUT);
    pinMode(p.pompe, OUTPUT);
    commanderPompe(p, false);          // pompes à l'arrêt au démarrage
  }
  pinMode(PIN_FLOTTEUR, INPUT_PULLUP);
  pinMode(PIN_ALIM_CAPTEUR, OUTPUT);
  digitalWrite(PIN_ALIM_CAPTEUR, LOW);
  analogReadResolution(12);                          // 0..4095
  analogSetPinAttenuation(PIN_CAPTEUR_SALE, ADC_11db); // mesure jusqu'à ~3,3 V
  pinMode(PIN_VOYANT, OUTPUT);
  pinMode(PIN_BUZZER, OUTPUT);
  digitalWrite(PIN_BUZZER, LOW);
  pinMode(PIN_LED_SALE, OUTPUT);
  // Lecture initiale des flotteurs sans attendre l'anti-rebond
  fPropre.brut = fPropre.etat = (digitalRead(PIN_FLOTTEUR) == LOW);
  Serial.println("=== Lave-mains automatique : pret ===");
}

void loop() {
  bool propreBas  = !eauPropreOk();
  bool salePlein  = eauSalePleine();
  bool eauDispo   = !propreBas && !salePlein;   // les pompes ne marchent que si tout va bien

  // Buzzer = eau propre vide ; LED jaune fixe = eau sale pleine
  sonnerBuzzer(propreBas);
  digitalWrite(PIN_LED_SALE,   salePlein ? HIGH : LOW);

  // LED bleue de la carte : clignote si les pompes sont bloquées
  if (!eauDispo) {
    if (millis() - dernierClignote > 300) {
      dernierClignote = millis();
      digitalWrite(PIN_VOYANT, !digitalRead(PIN_VOYANT));
    }
  } else {
    digitalWrite(PIN_VOYANT, LOW);
  }
  if (propreBas != propreBasPrecedent) {
    propreBasPrecedent = propreBas;
    Serial.println(propreBas ? "Eau propre VIDE : pompes bloquees, buzzer" : "Eau propre : OK");
  }
  if (salePlein != salePleinPrecedent) {
    salePleinPrecedent = salePlein;
    Serial.println(salePlein ? "Eau sale PLEINE : videz le reservoir, pompes bloquees (LED jaune)"
                             : "Eau sale : OK");
  }

  // Un capteur à la fois, chacun son tour (évite que les ultrasons se brouillent)
  if (millis() - derniereMesure >= PAUSE_MESURE_MS) {
    derniereMesure = millis();
    gererPoste(postes[posteSuivant], eauDispo);
    posteSuivant = 1 - posteSuivant;
  }
}
