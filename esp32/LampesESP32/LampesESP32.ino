/*
  BORA Maison — ESP32 en Wi-Fi (remplace Arduino + HC-05)
  Version LED 12 V : variation par PWM + MOSFET.

  L'ESP32 se connecte à votre box Wi-Fi et répond à l'application :
    http://lampes.local/set?l=1&v=75   -> lampe 1 à 75 %  (1=Salon 2=Balcon 3=Cuisine 4=Chambre)
    http://lampes.local/etat           -> état des 4 lampes + alarme ("A:1" = en marche)
    http://lampes.local/alarme?on=1    -> fait sonner l'alarme (on=0 pour l'arrêter)
    http://lampes.local/               -> petite page de commande (n'importe quel navigateur)
  Réponse : une ligne par lampe, ex. "L1:75".

  SANS INTERNET : tout se passe dans la maison, Internet n'est pas nécessaire.
  SANS BOX : si la box ne répond pas au démarrage, l'ESP32 crée son propre Wi-Fi
  "BORA-Maison" (mot de passe bora1234) -> l'appli utilise alors l'adresse 192.168.4.1.
  Pour revenir sur la box quand elle remarche : redémarrez l'ESP32 (bouton EN).

  Câblage : GPIO25 -> Salon, GPIO26 -> Balcon, GPIO27 -> Cuisine, GPIO14 -> Chambre
            (chaque sortie commande un MOSFET "logic level 3,3 V", ex. IRLB8721)
            GPIO13 -> alarme (buzzer actif via transistor, ou module relais -> sirène 12 V)

  Carte dans l'IDE Arduino : "ESP32 Dev Module" (paquet esp32 by Espressif).
*/
#include <WiFi.h>
#include <WebServer.h>
#include <ESPmDNS.h>
#include <Preferences.h>

// ======== À MODIFIER ========
// Maison SANS box : laissez false -> l'ESP32 crée tout de suite son Wi-Fi "BORA-Maison"
// (adresse 192.168.4.1). Mettez true seulement si une box Wi-Fi est installée un jour.
const bool AVEC_BOX = false;
// Nom / mot de passe de la box (ignorés si AVEC_BOX = false)
const char* WIFI_NOM  = "NomDeVotreWiFi";
const char* WIFI_MDP  = "MotDePasseWiFi";
const char* NOM_RESEAU = "lampes";          // -> http://lampes.local
// Adresse IP fixe (conseillé). Mettez IP_FIXE à false pour laisser la box choisir.
const bool IP_FIXE = true;
IPAddress ip(192, 168, 1, 50), passerelle(192, 168, 1, 1), masque(255, 255, 255, 0), dns(192, 168, 1, 1);
// Sans box (ou box en panne) : l'ESP32 crée son propre Wi-Fi
const char* AP_NOM = "BORA-Maison";
const char* AP_MDP = "bora1234";               // CHANGEZ-LE ! 8 caractères minimum
// ============================

const char* NOMS[4] = {"Salon", "Balcon", "Cuisine", "Chambre"};
const uint8_t PINS[4] = {25, 26, 27, 14};
const int PWM_FREQ = 5000, PWM_BITS = 10;     // 10 bits -> 0..1023
uint8_t cible[4] = {0, 0, 0, 0};
float actuel[4] = {0, 0, 0, 0};

WebServer serveur(80);
Preferences prefs;
unsigned long dernierFondu = 0, dernierChangement = 0;
bool aSauver = false;
bool alarme = false;

void pwmInit(uint8_t i) {
#if ESP_ARDUINO_VERSION_MAJOR >= 3
  ledcAttach(PINS[i], PWM_FREQ, PWM_BITS);
#else
  ledcSetup(i, PWM_FREQ, PWM_BITS);
  ledcAttachPin(PINS[i], i);
#endif
}
void pwmEcrire(uint8_t i, uint32_t duty) {
#if ESP_ARDUINO_VERSION_MAJOR >= 3
  ledcWrite(PINS[i], duty);
#else
  ledcWrite(i, duty);
#endif
}

// Correction gamma : la variation paraît régulière à l'œil
uint32_t versPwm(float pct) { float x = pct / 100.0; return (uint32_t)(x * x * 1023.0 + 0.5); }

String etat() {
  String s;
  for (uint8_t i = 0; i < 4; i++) s += "L" + String(i + 1) + ":" + String(cible[i]) + "\n";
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
  cible[l - 1] = v < 0 ? 0 : (v > 100 ? 100 : v);
  Serial.printf("%s = %d %%\n", NOMS[l - 1], cible[l - 1]);
  aSauver = true; dernierChangement = millis();
  envoyer(etat());
}

const char PAGE[] PROGMEM = R"HTML(<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>BORA</title>
<style>body{font-family:sans-serif;max-width:420px;margin:auto;padding:12px}
div{border:1px solid #ccc;border-radius:10px;padding:10px;margin:10px 0}input{width:100%}
button{padding:8px 18px;margin-right:6px}</style></head><body><h2>BORA Maison</h2><span id=z></span>
<script>
const n=["Salon","Balcon","Cuisine","Chambre"];
z.innerHTML=n.map((x,i)=>`<div><b>${x}</b> <span id=p${i}></span><br>
<button onclick="s(${i+1},100)">ON</button><button onclick="s(${i+1},0)">OFF</button>
<input type=range id=r${i} min=0 max=100 onchange="s(${i+1},this.value)"></div>`).join("")
+`<div><b>Alarme</b> <span id=al></span><br><button onclick="a(1)">Sonner</button><button onclick="a(0)">Arrêter</button></div>`;
function maj(t){t.trim().split("\n").forEach(l=>{if(l.startsWith("A:"))al.textContent=l=="A:1"?"EN MARCHE":"";let m=l.match(/L(\d):(\d+)/);if(m){
document.getElementById("r"+(m[1]-1)).value=m[2];document.getElementById("p"+(m[1]-1)).textContent=m[2]+" %";}})}
function s(l,v){fetch(`/set?l=${l}&v=${v}`).then(r=>r.text()).then(maj)}
function a(o){fetch(`/alarme?on=${o}`).then(r=>r.text()).then(maj)}
fetch("/etat").then(r=>r.text()).then(maj);
</script></body></html>)HTML";

void demarrerReseauBora() {
  WiFi.disconnect(true);
  WiFi.mode(WIFI_AP);
  WiFi.softAP(AP_NOM, AP_MDP);
  Serial.print(AVEC_BOX ? "Box introuvable -> réseau Wi-Fi \"" : "Réseau Wi-Fi \"");
  Serial.print(AP_NOM);
  Serial.print("\" créé. Adresse : ");
  Serial.println(WiFi.softAPIP());            // 192.168.4.1
}

void connecterWiFi() {
  WiFi.mode(WIFI_STA);
  if (IP_FIXE) WiFi.config(ip, passerelle, masque, dns);
  WiFi.begin(WIFI_NOM, WIFI_MDP);
  Serial.print("Connexion Wi-Fi");
  for (int i = 0; i < 40 && WiFi.status() != WL_CONNECTED; i++) { delay(500); Serial.print("."); }
  Serial.println();
  if (WiFi.status() == WL_CONNECTED) {
    Serial.print("Connecté ! Adresse IP : "); Serial.println(WiFi.localIP());
  } else {
    demarrerReseauBora();
  }
}

void setup() {
  Serial.begin(115200);
  pinMode(PIN_ALARME, OUTPUT);
  digitalWrite(PIN_ALARME, LOW);
  prefs.begin("lampes", false);
  for (uint8_t i = 0; i < 4; i++) {
    pwmInit(i);
    cible[i] = min((int)prefs.getUChar(NOMS[i], 0), 100);   // état avant coupure
  }
  WiFi.setAutoReconnect(true);
  if (AVEC_BOX) connecterWiFi(); else demarrerReseauBora();
  if (MDNS.begin(NOM_RESEAU)) MDNS.addService("http", "tcp", 80);

  serveur.on("/", [] { serveur.send_P(200, "text/html", PAGE); });
  serveur.on("/etat", [] { envoyer(etat()); });
  serveur.on("/set", pageSet);
  serveur.on("/alarme", pageAlarme);
  serveur.begin();
}

void loop() {
  serveur.handleClient();
  gererAlarme();

  // Fondu doux (~0,5 s de 0 à 100 %)
  if (millis() - dernierFondu >= 10) {
    dernierFondu = millis();
    for (uint8_t i = 0; i < 4; i++) {
      float d = cible[i] - actuel[i];
      if (d > 2) actuel[i] += 2; else if (d < -2) actuel[i] -= 2; else actuel[i] = cible[i];
      pwmEcrire(i, versPwm(actuel[i]));
    }
  }

  // Sauvegarde en mémoire flash 3 s après le dernier changement
  if (aSauver && millis() - dernierChangement > 3000) {
    for (uint8_t i = 0; i < 4; i++) prefs.putUChar(NOMS[i], cible[i]);
    aSauver = false;
  }
}
