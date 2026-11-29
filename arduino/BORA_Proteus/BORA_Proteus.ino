/*
  BORA Maison — version ARDUINO UNO pour SIMULATION PROTEUS
  (Proteus ne simule pas l'ESP32 ni le Wi-Fi : on remplace l'appli par le Virtual Terminal
   et par des boutons-poussoirs. Le reste est identique : 4 lampes variables + alarme.)

  Câblage (voir LISEZMOI-PROTEUS.md) :
    Lampes (PWM)  : D3 Salon, D5 Balcon, D6 Cuisine, D9 Chambre  -> LED + résistance 220 Ω
    Alarme        : D8 -> BUZZER (actif)
    Boutons       : A0 Salon, A1 Balcon, A2 Cuisine, A3 Chambre, A4 Alarme  (vers GND)
    LCD 16x2 (LM016L) : RS D12, E D11, D4 D10, D5 D4, D6 D7, D7 D2, RW -> GND
    Virtual Terminal  : RXD <- TX (D1), TXD -> RX (D0), 9600 bauds

  Commandes à taper dans le Virtual Terminal (sans accents), puis Entrée :
    allume salon        eteins cuisine       allume tout        eteins tout
    baisse chambre      augmente balcon      salon 30           mets cuisine a 50
    alarme              arrete alarme        etat  (ou ?)
    Protocole de l'appli : L1:75  (lampe 1 à 75 %)   A:1 / A:0  (alarme)
*/
#include <LiquidCrystal.h>

LiquidCrystal lcd(12, 11, 10, 4, 7, 2);

const char* NOMS[4] = {"Salon", "Balcon", "Cuisine", "Chambre"};
const char* MOTS[4] = {"salon", "balcon", "cuisine", "chambre"};
const char* ABR[4]  = {"Sal", "Bal", "Cui", "Cha"};
const uint8_t PINS[4] = {3, 5, 6, 9};
const uint8_t BTN[5]  = {A0, A1, A2, A3, A4};      // 4 lampes + alarme
const uint8_t PIN_ALARME = 8;
const unsigned long DUREE_ALARME = 120000;          // arrêt auto après 2 min

uint8_t niveau[4]  = {0, 0, 0, 0};
uint8_t dernier[4] = {100, 100, 100, 100};          // niveau rétabli par "allume"
bool alarme = false, alarmeSortie = false;
unsigned long debutAlarme = 0, dernierBip = 0, dernierClignote = 0;
bool etatBtn[5] = {true, true, true, true, true};
unsigned long dernierAppui[5] = {0, 0, 0, 0, 0};

char ligne[48];
uint8_t len = 0;

// ---------------- Affichage ----------------
void afficherLCD() {
  char l1[17], l2[17];
  // 16 caractères exactement : "Sal 100% Bal 75%"
  snprintf(l1, sizeof(l1), "%s%4d%% %s%3d%%", ABR[0], niveau[0], ABR[1], niveau[1]);
  snprintf(l2, sizeof(l2), "%s%4d%% %s%3d%%", ABR[2], niveau[2], ABR[3], niveau[3]);
  lcd.setCursor(0, 0); lcd.print(l1);
  lcd.setCursor(0, 1);
  if (alarme && (millis() / 500) % 2) lcd.print("!!  ALARME  !!  ");
  else lcd.print(l2);
}

void envoyerEtat(uint8_t i) {
  Serial.print(NOMS[i]); Serial.print(" = "); Serial.print(niveau[i]); Serial.print(" %   (L");
  Serial.print(i + 1); Serial.print(':'); Serial.print(niveau[i]); Serial.println(')');
}

// ---------------- Actions ----------------
uint8_t versPwm(uint8_t pct) {          // correction gamma
  return (uint8_t)((uint16_t)pct * pct * 255UL / 10000UL);
}

void reglerLampe(uint8_t i, int v) {
  if (v < 0) v = 0;
  if (v > 100) v = 100;
  niveau[i] = v;
  if (v > 0) dernier[i] = v;
  analogWrite(PINS[i], versPwm(v));
  envoyerEtat(i);
  afficherLCD();
}

void reglerAlarme(bool on) {
  alarme = on;
  alarmeSortie = on;
  debutAlarme = dernierBip = millis();
  digitalWrite(PIN_ALARME, on ? HIGH : LOW);
  Serial.println(on ? F("ALARME DECLENCHEE !  (A:1)") : F("Alarme arretee  (A:0)"));
  afficherLCD();
}

void gererAlarme() {
  if (!alarme) return;
  if (millis() - debutAlarme > DUREE_ALARME) { reglerAlarme(false); return; }
  if (millis() - dernierBip >= 400) {          // son intermittent
    dernierBip = millis();
    alarmeSortie = !alarmeSortie;
    digitalWrite(PIN_ALARME, alarmeSortie ? HIGH : LOW);
  }
  if (millis() - dernierClignote >= 500) { dernierClignote = millis(); afficherLCD(); }
}

// ---------------- Boutons ----------------
void lireBoutons() {
  for (uint8_t b = 0; b < 5; b++) {
    bool e = digitalRead(BTN[b]);              // HIGH = relâché (pull-up)
    if (e != etatBtn[b] && millis() - dernierAppui[b] > 40) {
      dernierAppui[b] = millis();
      etatBtn[b] = e;
      if (e == LOW) {                          // appui
        if (b < 4) reglerLampe(b, niveau[b] > 0 ? 0 : dernier[b]);
        else reglerAlarme(!alarme);
      }
    }
  }
}

// ---------------- Commandes texte ----------------
bool contient(const char* t, const char* mot) { return strstr(t, mot) != NULL; }

int nombreDans(const char* t) {
  for (const char* p = t; *p; p++)
    if (*p >= '0' && *p <= '9') return constrain(atoi(p), 0, 100);
  return -1;
}

void aide() {
  Serial.println(F("Commandes : allume salon | eteins tout | baisse chambre | augmente balcon"));
  Serial.println(F("            salon 30 | alarme | arrete alarme | etat | L1:75 | A:1"));
}

void traiter(char* t) {
  for (char* p = t; *p; p++) *p = tolower(*p);
  Serial.print(F("> ")); Serial.println(t);

  // Protocole de l'appli : L1:75 / A:1 / ?
  if (t[0] == 'l' && t[1] >= '1' && t[1] <= '4' && t[2] == ':') { reglerLampe(t[1] - '1', atoi(t + 3)); return; }
  if (t[0] == 'a' && t[1] == ':') { reglerAlarme(t[2] == '1'); return; }
  if (t[0] == '?' || contient(t, "etat")) {
    for (uint8_t i = 0; i < 4; i++) envoyerEtat(i);
    Serial.println(alarme ? F("Alarme : EN MARCHE") : F("Alarme : arretee"));
    return;
  }
  if (contient(t, "aide") || contient(t, "help")) { aide(); return; }

  // Alarme
  if (contient(t, "alarme") || contient(t, "sirene")) {
    bool stop = contient(t, "arret") || contient(t, "stop") || contient(t, "coupe") || contient(t, "etein");
    reglerAlarme(!stop);
    return;
  }

  // Quelles lampes ?
  bool choix[4] = {false, false, false, false};
  bool une = false;
  bool tout = contient(t, "tout");
  for (uint8_t i = 0; i < 4; i++) if (tout || contient(t, MOTS[i])) { choix[i] = true; une = true; }
  if (!une) { Serial.println(F("Piece non comprise. Tapez 'aide'.")); return; }

  int n = nombreDans(t);
  bool eteindre = contient(t, "etein") || contient(t, "coupe") || contient(t, "ferme") || contient(t, "off");
  bool baisser  = contient(t, "baisse") || contient(t, "diminue") || contient(t, "moins");
  bool monter   = contient(t, "augmente") || contient(t, "monte") || contient(t, "plus");
  bool allumer  = contient(t, "allume") || contient(t, "met") || contient(t, "lumiere") || contient(t, " on");

  for (uint8_t i = 0; i < 4; i++) {
    if (!choix[i]) continue;
    if (eteindre)      reglerLampe(i, 0);
    else if (n >= 0)   reglerLampe(i, n);
    else if (baisser)  reglerLampe(i, niveau[i] > 35 ? niveau[i] - 25 : (niveau[i] > 0 ? 10 : 0));
    else if (monter)   reglerLampe(i, niveau[i] + 25);
    else if (allumer)  reglerLampe(i, dernier[i]);
    else               reglerLampe(i, niveau[i] > 0 ? 0 : dernier[i]);   // juste la pièce : bascule
  }
}

void lireSerie() {
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\n' || c == '\r') {
      if (len > 0) { ligne[len] = 0; traiter(ligne); len = 0; }
    } else if (len < sizeof(ligne) - 1) {
      ligne[len++] = c;
    }
  }
}

void setup() {
  Serial.begin(9600);
  for (uint8_t i = 0; i < 4; i++) { pinMode(PINS[i], OUTPUT); analogWrite(PINS[i], 0); }
  for (uint8_t b = 0; b < 5; b++) pinMode(BTN[b], INPUT_PULLUP);
  pinMode(PIN_ALARME, OUTPUT);
  digitalWrite(PIN_ALARME, LOW);

  lcd.begin(16, 2);
  lcd.print(" BORA  Maison ");
  lcd.setCursor(0, 1); lcd.print("  Pret !");
  delay(1200);
  lcd.clear();
  afficherLCD();

  Serial.println(F("=== BORA Maison (simulation Proteus) ==="));
  aide();
}

void loop() {
  lireSerie();
  lireBoutons();
  gererAlarme();
}
