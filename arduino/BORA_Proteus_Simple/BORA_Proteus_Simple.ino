/*
  BORA Maison — VERSION SIMPLE pour Proteus (carte ARDUINO UNO R3)
  Sans écran LCD. Fonctionne avec les boutons seuls ; le Virtual Terminal est facultatif.

  Câblage (repères écrits sur la carte Arduino) :
    3 -> 220 Ω -> LED Salon   -> GND        A0 -> bouton Salon   -> GND
    5 -> 220 Ω -> LED Balcon  -> GND        A1 -> bouton Balcon  -> GND
    6 -> 220 Ω -> LED Cuisine -> GND        A2 -> bouton Cuisine -> GND
    9 -> 220 Ω -> LED Chambre -> GND        A3 -> bouton Chambre -> GND
    8 -> BUZZER -> GND                      A4 -> bouton Alarme  -> GND
    (facultatif) 0 (RX) <- TXD du Virtual Terminal, 1 (TX) -> RXD du Virtual Terminal, 9600 bauds

  Boutons :
    appui court  -> allume / éteint la lampe
    appui long   -> baisse la lumière par paliers : 100 -> 75 -> 50 -> 25 -> 100 %...
    bouton A4    -> déclenche / arrête l'alarme

  Virtual Terminal (sans accents, puis Entrée) :
    allume salon | eteins tout | salon 30 | baisse chambre | alarme | arrete alarme | etat
*/

const char* NOMS[4] = {"Salon", "Balcon", "Cuisine", "Chambre"};
const char* MOTS[4] = {"salon", "balcon", "cuisine", "chambre"};
const uint8_t LAMPE[4]  = {3, 5, 6, 9};
const uint8_t BOUTON[5] = {A0, A1, A2, A3, A4};
const uint8_t BUZZER = 8;

int niveau[4]  = {0, 0, 0, 0};
int dernier[4] = {100, 100, 100, 100};
bool alarme = false;
unsigned long debutAlarme = 0, dernierBip = 0;

bool appuye[5] = {false, false, false, false, false};
unsigned long debutAppui[5], dernierPalier[5];
bool appuiLong[5];

char ligne[40];
byte len = 0;

// ----- Lampes -----
void reglerLampe(byte i, int v) {
  v = constrain(v, 0, 100);
  niveau[i] = v;
  if (v > 0) dernier[i] = v;
  analogWrite(LAMPE[i], map(v, 0, 100, 0, 255));
  Serial.print(NOMS[i]); Serial.print(" = "); Serial.print(v); Serial.println(" %");
}

// ----- Alarme -----
void reglerAlarme(bool on) {
  alarme = on;
  debutAlarme = dernierBip = millis();
  digitalWrite(BUZZER, on);
  Serial.println(on ? "ALARME !" : "Alarme arretee");
}

void gererAlarme() {
  if (!alarme) return;
  if (millis() - debutAlarme > 120000UL) { reglerAlarme(false); return; }   // 2 minutes max
  if (millis() - dernierBip > 400) {
    dernierBip = millis();
    digitalWrite(BUZZER, !digitalRead(BUZZER));                               // bip-bip
  }
}

// ----- Boutons -----
void lireBoutons() {
  for (byte b = 0; b < 5; b++) {
    bool bas = (digitalRead(BOUTON[b]) == LOW);
    unsigned long t = millis();

    if (bas && !appuye[b]) {                    // on vient d'appuyer
      appuye[b] = true; appuiLong[b] = false;
      debutAppui[b] = dernierPalier[b] = t;
    }
    else if (bas && appuye[b] && b < 4 && t - debutAppui[b] > 600 && t - dernierPalier[b] > 600) {
      appuiLong[b] = true;                      // bouton maintenu : on baisse par paliers
      dernierPalier[b] = t;
      int v = niveau[b] - 25;
      reglerLampe(b, v <= 0 ? 100 : v);
    }
    else if (!bas && appuye[b]) {               // on relâche
      appuye[b] = false;
      if (t - debutAppui[b] > 30 && !appuiLong[b]) {   // appui court
        if (b < 4) reglerLampe(b, niveau[b] > 0 ? 0 : dernier[b]);
        else reglerAlarme(!alarme);
      }
    }
  }
}

// ----- Virtual Terminal -----
void traiter(char* t) {
  for (char* p = t; *p; p++) *p = tolower(*p);

  if (strstr(t, "etat") || t[0] == '?') {
    for (byte i = 0; i < 4; i++) { Serial.print(NOMS[i]); Serial.print(" = "); Serial.print(niveau[i]); Serial.println(" %"); }
    Serial.println(alarme ? "Alarme : EN MARCHE" : "Alarme : arretee");
    return;
  }
  if (strstr(t, "alarme")) {
    reglerAlarme(!(strstr(t, "arret") || strstr(t, "stop") || strstr(t, "coupe") || strstr(t, "etein")));
    return;
  }

  bool tout = strstr(t, "tout");
  int nombre = -1;
  for (char* p = t; *p; p++) if (isdigit(*p)) { nombre = atoi(p); break; }

  bool trouve = false;
  for (byte i = 0; i < 4; i++) {
    if (!tout && !strstr(t, MOTS[i])) continue;
    trouve = true;
    if (strstr(t, "etein") || strstr(t, "coupe")) reglerLampe(i, 0);
    else if (nombre >= 0)                          reglerLampe(i, nombre);
    else if (strstr(t, "baisse"))                  reglerLampe(i, max(niveau[i] - 25, 10));
    else if (strstr(t, "augmente"))                reglerLampe(i, niveau[i] + 25);
    else                                           reglerLampe(i, dernier[i]);
  }
  if (!trouve) Serial.println("Pas compris. Ex : allume salon, eteins tout, salon 30, alarme");
}

void lireTerminal() {
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\r' || c == '\n') {
      if (len) { ligne[len] = 0; traiter(ligne); len = 0; }
    } else if (len < sizeof(ligne) - 1) ligne[len++] = c;
  }
}

void setup() {
  Serial.begin(9600);
  for (byte i = 0; i < 4; i++) pinMode(LAMPE[i], OUTPUT);
  for (byte b = 0; b < 5; b++) pinMode(BOUTON[b], INPUT_PULLUP);
  pinMode(BUZZER, OUTPUT);
  Serial.println("=== BORA Maison - simulation ===");
  Serial.println("Ex : allume salon | eteins tout | salon 30 | alarme | etat");
}

void loop() {
  lireBoutons();
  lireTerminal();
  gererAlarme();
}
