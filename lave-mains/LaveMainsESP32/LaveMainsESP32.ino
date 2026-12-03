/*
  LAVE-MAINS AUTOMATIQUE — 2 postes (école)
  ESP32 + 2 capteurs ultrasons HC-SR04 + 2 électropompes 12 V

  Fonctionnement :
    - L'enfant met les mains sous le robinet -> le capteur le détecte -> la pompe de CE poste démarre.
    - Il retire les mains -> l'eau s'arrête après 1,5 s.
    - Sécurité : 30 s maximum d'affilée ; pour relancer, retirer les mains puis les remettre.
    - Sécurité : si le réservoir est vide (flotteur), les pompes ne démarrent pas et le voyant clignote.

  Câblage (détails dans LISEZMOI.md) :
    Poste 1 : HC-SR04 TRIG -> GPIO 5    ECHO -> pont diviseur -> GPIO 18    Pompe 1 -> GPIO 25
    Poste 2 : HC-SR04 TRIG -> GPIO 19   ECHO -> pont diviseur -> GPIO 21    Pompe 2 -> GPIO 26
    Flotteur du réservoir : GPIO 27 <-> GND        Voyant "réservoir vide" : GPIO 2 (LED de la carte)

  Carte dans l'IDE Arduino : "ESP32 Dev Module".
*/

// ================= RÉGLAGES (à adapter sur place) =================
const int   DISTANCE_MIN_CM   = 2;      // plus près = mesure non fiable, ignorée
const int   DISTANCE_MAX_CM   = 15;     // mains détectées si plus près que ça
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
// ================================================================

const uint8_t PIN_FLOTTEUR = 27;
const uint8_t PIN_VOYANT   = 2;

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
bool reservoirVidePrecedent = false;

// ----------------------------------------------------------------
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

bool reservoirOk() {
  if (!UTILISER_FLOTTEUR) return true;
  bool contactFerme = (digitalRead(PIN_FLOTTEUR) == LOW);   // INPUT_PULLUP : fermé = LOW
  return FLOTTEUR_FERME_SI_EAU ? contactFerme : !contactFerme;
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
    fermerEau(p, "reservoir vide");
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
  pinMode(PIN_VOYANT, OUTPUT);
  Serial.println("=== Lave-mains automatique : pret ===");
}

void loop() {
  bool eauDispo = reservoirOk();

  // Voyant : clignote si le réservoir est vide
  if (!eauDispo) {
    if (millis() - dernierClignote > 300) {
      dernierClignote = millis();
      digitalWrite(PIN_VOYANT, !digitalRead(PIN_VOYANT));
    }
  } else {
    digitalWrite(PIN_VOYANT, LOW);
  }
  if (eauDispo != !reservoirVidePrecedent) {
    reservoirVidePrecedent = !eauDispo;
    Serial.println(eauDispo ? "Reservoir : OK" : "Reservoir VIDE : pompes bloquees");
  }

  // Un capteur à la fois, chacun son tour (évite que les ultrasons se brouillent)
  if (millis() - derniereMesure >= PAUSE_MESURE_MS) {
    derniereMesure = millis();
    gererPoste(postes[posteSuivant], eauDispo);
    posteSuivant = 1 - posteSuivant;
  }
}
