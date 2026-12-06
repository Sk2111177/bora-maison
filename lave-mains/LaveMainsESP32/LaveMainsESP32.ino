/*
  LAVE-MAINS AUTOMATIQUE — 2 postes (école)
  ESP32 + 2 capteurs ultrasons HC-SR04 + 2 électropompes 12 V

  Fonctionnement :
    - L'enfant met les mains sous le robinet -> le capteur le détecte -> la pompe de CE poste démarre.
    - Il retire les mains -> l'eau s'arrête après 1,5 s.
    - Sécurité : 30 s maximum d'affilée ; pour relancer, retirer les mains puis les remettre.
    - Sécurité : si le réservoir d'EAU PROPRE est bas (flotteur 1), les pompes s'arrêtent
      et la LED ROUGE s'allume.
    - Sécurité : si le réservoir d'EAU SALE est plein (flotteur 2), les pompes s'arrêtent
      (sinon il déborderait) et la LED JAUNE s'allume.

  Câblage (détails dans LISEZMOI.md) :
    Poste 1 : HC-SR04 TRIG -> GPIO 5    ECHO -> pont diviseur -> GPIO 18    Pompe 1 -> GPIO 25
    Poste 2 : HC-SR04 TRIG -> GPIO 19   ECHO -> pont diviseur -> GPIO 21    Pompe 2 -> GPIO 26
    Flotteur eau propre (niveau bas) : GPIO 27 <-> GND    LED rouge "eau propre basse" : GPIO 4
    Flotteur eau sale (niveau haut)  : GPIO 32 <-> GND    LED jaune "eau sale pleine"  : GPIO 23
    LED bleue de la carte (GPIO 2) : clignote dès qu'un réservoir bloque les pompes.

  Carte dans l'IDE Arduino : "ESP32 Dev Module".
*/

// ================= RÉGLAGES (à adapter sur place) =================
const int   DISTANCE_MIN_CM   = 2;      // plus près = mesure non fiable, ignorée
const int   DISTANCE_MAX_CM   = 15;     // mains détectées à 15 cm ou moins
const int   CONFIRMATIONS     = 2;      // nb de mesures de suite avant d'ouvrir l'eau
const unsigned long DELAI_ARRET_MS = 1500;   // l'eau coule encore 1,5 s après le départ des mains
const unsigned long DUREE_MAX_MS   = 30000;  // 30 s maximum d'affilée
const unsigned long PAUSE_MESURE_MS = 60;    // pause entre deux mesures (capteurs à tour de rôle)

// Module relais : la plupart s'activent avec un niveau BAS (LOW).
// MOSFET : niveau HAUT (HIGH). Mettez true pour un MOSFET ou un relais "actif HAUT".
const bool POMPE_ACTIVE_HAUT = true;

// Flotteur de niveau. Mettez false si vous n'en installez pas (déconseillé : la pompe peut tourner à sec).
const bool UTILISER_FLOTTEUR = true;
// true = le contact du flotteur est FERMÉ quand il y a de l'eau (cas le plus courant)
const bool FLOTTEUR_FERME_SI_EAU = true;

// Flotteur du réservoir d'EAU SALE, placé en HAUT du réservoir (près du bord).
// Mettez false pour des essais sans ce flotteur.
const bool UTILISER_FLOTTEUR_SALE = true;
// true = le contact se FERME quand l'eau sale atteint le flotteur (réservoir plein).
// Si les pompes refusent de démarrer alors que le réservoir sale est vide, mettez false.
const bool FLOTTEUR_SALE_FERME_SI_PLEIN = true;
// ================================================================

const uint8_t PIN_FLOTTEUR      = 27;   // eau propre
const uint8_t PIN_FLOTTEUR_SALE = 32;   // eau sale
const uint8_t PIN_VOYANT        = 2;    // LED bleue de la carte
const uint8_t PIN_LED_PROPRE    = 4;    // LED rouge : eau propre basse
const uint8_t PIN_LED_SALE      = 23;   // LED jaune : eau sale pleine

struct Poste {
  const char* nom;
  uint8_t trig, echo, pompe;
  bool eauOuverte;
  bool bloque;               // après 30 s : attendre que les mains partent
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
Flotteur fSale   = {PIN_FLOTTEUR_SALE, false, false, 0};
const unsigned long ANTI_REBOND_MS = 500;

/** Renvoie true si le contact du flotteur est fermé (stable depuis 0,5 s). */
bool contactFerme(Flotteur& f) {
  bool b = (digitalRead(f.pin) == LOW);   // INPUT_PULLUP : fermé = LOW
  if (b != f.brut) { f.brut = b; f.depuis = millis(); }
  if (millis() - f.depuis >= ANTI_REBOND_MS) f.etat = f.brut;
  return f.etat;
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

/** Réservoir d'eau sale plein ? */
bool eauSalePleine() {
  if (!UTILISER_FLOTTEUR_SALE) return false;
  bool ferme = contactFerme(fSale);
  return FLOTTEUR_SALE_FERME_SI_PLEIN ? ferme : !ferme;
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
  pinMode(PIN_FLOTTEUR_SALE, INPUT_PULLUP);
  pinMode(PIN_VOYANT, OUTPUT);
  pinMode(PIN_LED_PROPRE, OUTPUT);
  pinMode(PIN_LED_SALE, OUTPUT);
  // Lecture initiale des flotteurs sans attendre l'anti-rebond
  fPropre.brut = fPropre.etat = (digitalRead(PIN_FLOTTEUR) == LOW);
  fSale.brut   = fSale.etat   = (digitalRead(PIN_FLOTTEUR_SALE) == LOW);
  Serial.println("=== Lave-mains automatique : pret ===");
}

void loop() {
  bool propreBas  = !eauPropreOk();
  bool salePlein  = eauSalePleine();
  bool eauDispo   = !propreBas && !salePlein;   // les pompes ne marchent que si tout va bien

  // Voyants fixes : rouge = eau propre basse, jaune = eau sale pleine
  digitalWrite(PIN_LED_PROPRE, propreBas ? HIGH : LOW);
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
    Serial.println(propreBas ? "Eau propre BASSE : pompes bloquees (LED rouge)" : "Eau propre : OK");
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
