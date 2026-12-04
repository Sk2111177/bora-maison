/*
  BORA Maison — ESP32 Wi-Fi, VERSION 220 V avec gradateur TRIAC
  Module : "RobotDyn AC Light Dimmer 4 canaux" (compatible 3,3 V).
  Bibliothèque : RBDdimmer (RobotDyn). ATTENTION : elle fonctionne avec le paquet
  "esp32 by Espressif" en version 2.0.17 (Outils > Type de carte > Gestionnaire de cartes).
  Ampoules : incandescentes, halogènes ou LED marquées "DIMMABLE" uniquement.

  !!! DANGER 220 V : faites le câblage secteur par un électricien. !!!

  Sans box : réseau Wi-Fi "BORA-Maison" (mot de passe bora1234), adresse 192.168.4.1.
  Même fonctionnement que la version LED : /set?l=1&v=75, /alarme?on=1, /etat.
  Alarme : buzzer actif ou relais de sirène sur GPIO 13.

  Câblage : Dimmer Z-C -> GPIO 33
            Dimmer PWM1..4 -> GPIO 25, 26, 27, 14     VCC -> 3V3, GND -> GND
*/
#include <WiFi.h>
#include <WebServer.h>
#include <ESPmDNS.h>
#include <Preferences.h>
#include <RBDdimmer.h>

// ======== À MODIFIER ========
// Maison SANS box : laissez false -> l'ESP32 crée tout de suite son Wi-Fi "BORA-Maison"
// (adresse 192.168.4.1). Mettez true seulement si une box Wi-Fi est installée un jour.
const bool AVEC_BOX = false;
// Nom / mot de passe de la box (ignorés si AVEC_BOX = false)
const char* WIFI_NOM  = "NomDeVotreWiFi";
const char* WIFI_MDP  = "MotDePasseWiFi";
const char* NOM_RESEAU = "lampes";
const bool IP_FIXE = true;
IPAddress ip(192, 168, 1, 50), passerelle(192, 168, 1, 1), masque(255, 255, 255, 0), dns(192, 168, 1, 1);
// Sans box (ou box en panne) : l'ESP32 crée son propre Wi-Fi
const char* AP_NOM = "BORA-Maison";
const char* AP_MDP = "bora1234";               // CHANGEZ-LE ! 8 caractères minimum
// ============================

#define ZERO_CROSS 33
const char* NOMS[4] = {"Salon", "Balcon", "Cuisine", "Chambre"};
dimmerLamp d0(25, ZERO_CROSS), d1(26, ZERO_CROSS), d2(27, ZERO_CROSS), d3(14, ZERO_CROSS);
dimmerLamp* dim[4] = {&d0, &d1, &d2, &d3};
uint8_t niveau[4] = {0, 0, 0, 0};

WebServer serveur(80);
Preferences prefs;
unsigned long dernierChangement = 0;
bool aSauver = false;
bool alarme = false;

void appliquer(uint8_t i) {
  if (niveau[i] == 0) {
    dim[i]->setState(OFF);
  } else {
    // sous ~20 % beaucoup d'ampoules clignotent : 1..100 % -> puissance 20..95
    dim[i]->setPower(map(niveau[i], 1, 100, 20, 95));
    dim[i]->setState(ON);
  }
}

String etat() {
  String s;
  for (uint8_t i = 0; i < 4; i++) s += "L" + String(i + 1) + ":" + String(niveau[i]) + "\n";
  s += "A:" + String(alarme ? 1 : 0) + "\n";
  return s;
}

void envoyer(const String& corps) {
  serveur.sendHeader("Access-Control-Allow-Origin", "*");
  serveur.send(200, "text/plain; charset=utf-8", corps);
}

// ---- Alarme : buzzer actif (via transistor) ou module relais + sirène 12 V ----
const uint8_t PIN_ALARME = 13;
const unsigned long DUREE_ALARME = 120000;   // arrêt automatique après 2 minutes
bool alarmeSortie = false;
unsigned long debutAlarme = 0, dernierBip = 0;

void reglerAlarme(bool on) {
  alarme = on;
  debutAlarme = dernierBip = millis();
  alarmeSortie = on;
  digitalWrite(PIN_ALARME, on ? HIGH : LOW);
  Serial.println(on ? "ALARME !" : "Alarme arretee");
}

// Son intermittent (0,4 s marche / 0,4 s arrêt) + arrêt automatique
void gererAlarme() {
  if (!alarme) return;
  if (millis() - debutAlarme > DUREE_ALARME) { reglerAlarme(false); return; }
  if (millis() - dernierBip >= 400) {
    dernierBip = millis();
    alarmeSortie = !alarmeSortie;
    digitalWrite(PIN_ALARME, alarmeSortie ? HIGH : LOW);
  }
}

void pageAlarme() {
  reglerAlarme(serveur.arg("on") == "1");
  envoyer(etat());
}

void pageSet() {
  int l = serveur.arg("l").toInt();
  if (l < 1 || l > 4 || !serveur.hasArg("v")) { serveur.send(400, "text/plain", "Usage: /set?l=1..4&v=0..100"); return; }
  long v = serveur.arg("v").toInt();
  niveau[l - 1] = v < 0 ? 0 : (v > 100 ? 100 : v);
  appliquer(l - 1);
  aSauver = true; dernierChangement = millis();
  envoyer(etat());
}

void demarrerReseauBora() {
  WiFi.disconnect(true);
  WiFi.mode(WIFI_AP);
  WiFi.softAP(AP_NOM, AP_MDP);
  Serial.print(AVEC_BOX ? "Box introuvable -> réseau Wi-Fi \"" : "Réseau Wi-Fi \"");
  Serial.print(AP_NOM);
  Serial.print("\" créé. Adresse : ");
  Serial.println(WiFi.softAPIP());            // 192.168.4.1
}

void setup() {
  Serial.begin(115200);
  pinMode(PIN_ALARME, OUTPUT);
  digitalWrite(PIN_ALARME, LOW);
  prefs.begin("lampes", false);
  for (uint8_t i = 0; i < 4; i++) {
    dim[i]->begin(NORMAL_MODE, OFF);
    niveau[i] = min((int)prefs.getUChar(NOMS[i], 0), 100);
    appliquer(i);
  }
  if (!AVEC_BOX) {
    demarrerReseauBora();
  } else {
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  if (IP_FIXE) WiFi.config(ip, passerelle, masque, dns);
  WiFi.begin(WIFI_NOM, WIFI_MDP);
  for (int i = 0; i < 40 && WiFi.status() != WL_CONNECTED; i++) { delay(500); Serial.print("."); }
  if (WiFi.status() == WL_CONNECTED) {
    Serial.print("\nAdresse IP : "); Serial.println(WiFi.localIP());
  } else {
    demarrerReseauBora();
  }
  }
  if (MDNS.begin(NOM_RESEAU)) MDNS.addService("http", "tcp", 80);

  serveur.on("/", [] { serveur.send(200, "text/plain", "Lampes Maison 220V - utilisez l'application ou /set?l=1&v=50"); });
  serveur.on("/etat", [] { envoyer(etat()); });
  serveur.on("/set", pageSet);
  serveur.on("/alarme", pageAlarme);
  serveur.begin();
}

void loop() {
  serveur.handleClient();
  gererAlarme();
  if (aSauver && millis() - dernierChangement > 3000) {
    for (uint8_t i = 0; i < 4; i++) prefs.putUChar(NOMS[i], niveau[i]);
    aSauver = false;
  }
}
