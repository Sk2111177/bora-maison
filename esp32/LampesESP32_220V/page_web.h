// Fichier généré à partir de esp32/web/index.html (python3 esp32/web/generer.py) : ne pas modifier ici.
#pragma once
#include <pgmspace.h>
const char PAGE[] PROGMEM = R"HTML(<!doctype html>
<html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="BORA">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="theme-color" content="#0D1B2A">
<title>BORA Maison</title>
<style>
:root{--bg:#0D1B2A;--card:#1B263B;--acc:#64B5F6;--txt:#E3F2FD;--mut:#8FA3BF;--red:#C62828}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
body{margin:0;background:var(--bg);color:var(--txt);font:16px -apple-system,system-ui,sans-serif;
padding:calc(12px + env(safe-area-inset-top)) 16px calc(16px + env(safe-area-inset-bottom))}
.wrap{max-width:480px;margin:auto}
h1{font-size:22px;margin:0}
.top{display:flex;align-items:center;justify-content:space-between;margin-bottom:12px}
#st{font-size:13px;color:var(--mut)}#st.ok{color:#81C784}#st.ko{color:#E57373}
.c{background:var(--card);border-radius:14px;padding:12px 14px;margin:10px 0}
.r{display:flex;align-items:center;gap:8px}
.n{flex:1;font-weight:600;font-size:18px}
.d{width:16px;height:16px;border-radius:50%;background:#455A64}
button{border:0;border-radius:10px;padding:10px 16px;font:600 15px inherit;font-family:inherit;color:var(--bg);background:var(--acc)}
button.s{background:#24496E;color:var(--txt)}
button.w{flex:1}
input[type=range]{flex:1;accent-color:var(--acc)}
.p{width:48px;text-align:right;color:var(--mut)}
#al{width:100%;background:var(--red);color:#fff;margin-top:4px}
#al.on{animation:b 1s infinite}@keyframes b{50%{opacity:.5}}
.v{display:flex;gap:8px;margin-top:8px}
#q{flex:1;min-width:0;border:1px solid #2E4A6B;background:var(--bg);color:var(--txt);border-radius:10px;padding:10px;font-size:16px}
#mic{font-size:20px;padding:8px 14px}
#rep{min-height:22px;margin-top:8px;color:var(--acc)}
.h{font-size:13px;color:var(--mut);margin-top:6px}
.mf{font-size:16px;color:var(--txt);margin-top:12px}.mf input{width:22px;height:22px}
#mlEtat.on{color:#81C784}
label{font-size:14px;color:var(--mut);display:flex;gap:6px;align-items:center;margin-top:8px}
</style></head><body><div class="wrap">
<div class="top"><h1>BORA Maison</h1><span id="st">Connexion…</span></div>
<div id="lamps"></div>
<div class="c"><div class="r"><button class="s w" onclick="tout(1)">Tout allumer</button><button class="s w" onclick="tout(0)">Tout éteindre</button></div>
<button id="al" onclick="alarme(!alOn)">🔔 Faire sonner l'alarme</button></div>
<div class="c"><b>Parler à BORA</b>
<div class="v"><input id="q" placeholder="Ex : allume le salon" enterkeyhint="send" autocomplete="off">
<button id="mic" title="Parler">🎤</button><button onclick="envoyer()">OK</button></div>
<div id="rep"></div>
<div class="h" id="hint">Tapez une phrase, ou touchez le champ puis le 🎤 du clavier pour dicter.</div>
<label><input type="checkbox" id="voix" checked> Réponses parlées de BORA</label>
<label class="mf"><input type="checkbox" id="mainsLibres"> 🎙️ <b>Mains libres</b> : dites « BORA, allume le salon »</label>
<div class="h" id="mlEtat"></div></div>
</div>
<script>
/*PARSER*/
const LW=[["salon","sejour","living"],["balcon","terrasse","veranda","dehors","exterieur","jardin"],["cuisine"],["chambre"]];
const ART=["le salon","le balcon","la cuisine","la chambre"],ALL=[0,1,2,3];
const NB=[["quatre vingt dix",90],["quatre vingts",80],["quatre vingt",80],["soixante dix",70],["soixante",60],["cinquante",50],["quarante",40],["trente",30],["vingt",20],["dix",10],["cent",100]];
const WAKE=/\b(bora|borah|borra|bohra|boras|borat|baura|bauras|bo ra|borrah|bowra|dora|laura|lora)\b/g;
function norm(s){return s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g,"").replace(/[’'`-]/g," ").replace(/[^a-z0-9% ]/g," ").replace(/\s+/g," ")}
function prep(r){return " "+norm(r).replace(WAKE," ").replace(/\s+/g," ").trim()+" "}
const has=(t,...w)=>w.some(x=>t.includes(x));
function find(s){return ALL.filter(i=>LW[i].some(w=>s.includes(w)))}
function lampsIn(t){
 const all=has(t," tout "," toutes "," tous ","partout","toute la maison"," les lampes"," les lumieres","la maison","toutes les pieces");
 let k=t.indexOf(" sauf ");if(k<0)k=t.indexOf(" excepte ");
 if(k>=0){const ex=find(t.slice(k)),av=find(t.slice(0,k));return (all||!av.length?ALL:av).filter(i=>!ex.includes(i))}
 return all?ALL:find(t)}
function levelIn(t){
 const m=t.match(/ (\d{1,3}) ?(%|pour ?cent|pourcent)?/);if(m)return Math.min(100,+m[1]);
 if(has(t,"moitie"," demi"))return 50;
 if(has(t,"maximum"," max ","a fond","plein pot","pleine puissance"))return 100;
 if(has(t,"minimum"," min ","veilleuse","au plus bas","tout doucement"))return 10;
 for(const[w,v]of NB)if(t.includes(" "+w+" "))return v;return null}
function build(a,lamps,level){
 if(a=="on")return{type:"on",lamps};if(a=="off")return{type:"off",lamps};
 if(a=="set"||level!=null)return{type:"set",lamps,level:level??100};
 return{type:"change",lamps,delta:a=="lower"?-25:25}}
function parse(raw){
 const t=prep(raw);if(!t.trim())return null;
 if(has(t,"alarme","sirene","alerte"))return{type:"alarm",on:!has(t,"arret","stop","coupe","eteins","eteint","eteindre","desactiv","silence","tais","annule","assez")};
 const lamps=lampsIn(t);
 if(has(t,"qu est ce qui est","quelles lampes","quelle lampe"," etat ","est ce que","est allume","sont allume","est eteint","sont eteint")&&
   (!has(t," allume "," allumes "," eteins ")||has(t,"est ce que","qu est ce","quelle")))return{type:"status",lamps:lamps.length?lamps:ALL};
 if(has(t,"bonne nuit","je vais dormir","je vais me coucher"))return{type:"chat",reply:"Bonne nuit ! J'éteins toutes les lampes.",then:{type:"off",lamps:ALL}};
 if(has(t,"je pars","je sors","je m en vais","au revoir"))return{type:"chat",reply:"À bientôt ! J'éteins toutes les lampes.",then:{type:"off",lamps:ALL}};
 if(has(t,"je suis rentre","je rentre","me revoila","je suis de retour"))return{type:"chat",reply:"Bon retour à la maison ! J'allume le salon.",then:{type:"on",lamps:[0]}};
 const level=levelIn(t);
 const off=has(t," ne veux plus"," veux plus"," plus besoin"," pas de lumiere"," ne plus ","eteins","eteint","eteindre","eteignez"," coupe","couper"," ferme","fermer","desactive"," off ","fais le noir");
 const lower=has(t,"baisse","diminue","reduis","tamise","attenue","moins fort","moins de lumiere","plus faible","plus doux","trop fort","trop lumineux","trop clair","trop de lumiere","un peu moins");
 const raise=has(t,"augmente"," monte","remonte","plus fort","plus de lumiere","plus lumineux","trop sombre","pas assez","un peu plus");
 const on=has(t,"allume"," mets "," met "," mettre","eclaire","lumiere","lampe","il fait noir","il fait sombre"," ouvre"," active"," donne"," on ");
 const a=off?"off":level!=null?"set":lower?"lower":raise?"raise":on?"on":null;
 if(a&&lamps.length)return build(a,lamps,level);
 if(a)return{type:"ask",action:a,level};
 if(lamps.length)return{type:"toggle",lamps,followUp:has(t," aussi "," egalement "," pareil ")||t.startsWith(" et ")};
 if(has(t,"merci"))return{type:"chat",reply:"Avec plaisir !"};
 if(has(t,"quelle heure","l heure")){const d=new Date(),m=d.getMinutes();return{type:"chat",reply:"Il est "+d.getHours()+" heures"+(m?" "+m:"")+"."}}
 if(has(t,"comment ca va"," ca va ","tu vas bien"))return{type:"chat",reply:"Très bien, merci ! Que puis-je faire pour vous ?"};
 if(has(t,"qui es tu","comment tu t appelles","ton nom"))return{type:"chat",reply:"Je m'appelle BORA. Je m'occupe des lampes et de l'alarme de la maison."};
 if(has(t,"que sais tu faire","aide","tu peux faire quoi"))return{type:"chat",reply:"Je peux allumer, éteindre ou baisser la lumière du salon, du balcon, de la cuisine et de la chambre, et faire sonner l'alarme."};
 if(has(t,"bonjour","salut","bonsoir","coucou"))return{type:"chat",reply:"Bonjour ! Que puis-je faire pour vous ?"};
 return null}
function hasWake(r){WAKE.lastIndex=0;return WAKE.test(norm(r))}
function onlyWake(r){return hasWake(r)&&!prep(r).replace(/\b(ok|okay|hey|he|eh|dis|salut|allo|oui)\b/g,"").trim()}
/*FIN*/
const NOMS=["Salon","Balcon","Cuisine","Chambre"];
let niv=[0,0,0,0],dern=[100,100,100,100],alOn=false,ask=null,askT=0,lastA=null,lastL=null;
const $=id=>document.getElementById(id);
$("lamps").innerHTML=NOMS.map((n,i)=>`<div class="c"><div class="r"><span class="d" id="d${i}"></span><span class="n">${n}</span>
<button onclick="regler(${i},dern[${i}])">ON</button><button class="s" onclick="regler(${i},0)">OFF</button></div>
<div class="r" style="margin-top:8px"><input type="range" id="r${i}" min="0" max="100" value="0"
oninput="$('p${i}').textContent=this.value+' %'" onchange="regler(${i},+this.value)"><span class="p" id="p${i}">0 %</span></div></div>`).join("");
function maj(txt){txt.trim().split("\n").forEach(l=>{
 let m=l.match(/^L([1-4]):(\d+)/);if(m){const i=m[1]-1,v=+m[2];niv[i]=v;if(v>0)dern[i]=v;
  $("r"+i).value=v;$("p"+i).textContent=v+" %";$("d"+i).style.background=v?`rgb(255,${160+v*95/200|0},${Math.min(120,v*1.2|0)})`:"#455A64"}
 m=l.match(/^A:([01])/);if(m){alOn=m[1]=="1";$("al").textContent=alOn?"🔕 Arrêter l'alarme":"🔔 Faire sonner l'alarme";$("al").classList.toggle("on",alOn)}});
 $("st").textContent="● Connecté";$("st").className="ok"}
// Mode démo : page ouverte ailleurs que sur l'ESP32 (ou adresse terminée par ?demo) -> lampes simulées
const DEMO=/[?&]demo/.test(location.search)||!/^(192\.168\.|10\.|172\.|lampes)/.test(location.hostname);
const sim={L:[0,0,0,0],A:0};
function simuler(u){const q=new URL(u,"http://x");
 if(q.pathname=="/set")sim.L[q.searchParams.get("l")-1]=+q.searchParams.get("v");
 if(q.pathname=="/alarme")sim.A=+q.searchParams.get("on");
 maj(sim.L.map((v,i)=>`L${i+1}:${v}`).join("\n")+`\nA:${sim.A}`);$("st").textContent="● Mode démo (sans ESP32)"}
async function req(u){if(DEMO)return simuler(u);try{const r=await fetch(u,{cache:"no-store"});maj(await r.text())}catch(e){$("st").textContent="● ESP32 injoignable";$("st").className="ko"}}
function regler(i,v){v=Math.max(0,Math.min(100,v|0));niv[i]=v;return req(`/set?l=${i+1}&v=${v}`)}
function alarme(on){return req(`/alarme?on=${on?1:0}`)}
async function tout(on){for(const i of ALL)await regler(i,on?dern[i]:0)}
setInterval(()=>req("/etat"),4000);req("/etat");
function lt(l){return l.length==4?"toutes les lampes":l.length==1?ART[l[0]]:l.slice(0,-1).map(i=>ART[i]).join(", ")+" et "+ART[l.at(-1)]}
function dire(s){$("rep").textContent="BORA : "+s;if($("voix").checked&&window.speechSynthesis){speechSynthesis.cancel();
 const u=new SpeechSynthesisUtterance(s);u.lang="fr-FR";
 parle=true;stopEcoute();                       // BORA ne doit pas s'écouter parler
 u.onend=u.onerror=()=>{parle=false;ecouter()};
 speechSynthesis.speak(u);setTimeout(()=>{if(parle&&!speechSynthesis.speaking){parle=false;ecouter()}},8000)}}
function statut(l){const on=l.filter(i=>niv[i]>0);let s;
 if(l.length==1)s=ART[l[0]].replace(/^./,c=>c.toUpperCase())+(niv[l[0]]?` est allumé${l[0]>=2?"e":""} à ${niv[l[0]]} pour cent.`:` est éteint${l[0]>=2?"e":""}.`);
 else if(!on.length)s="Toutes les lampes sont éteintes.";
 else s="Allumé : "+on.map(i=>ART[i]+" à "+niv[i]+" pour cent").join(", ")+(on.length<l.length?". Le reste est éteint.":".");
 return s+(alOn?" Attention, l'alarme sonne.":"")}
let suiteJusqua=0,attenteJusqua=0,parle=false;
async function exec(c){
 if(c.type=="toggle"){c=c.followUp&&lastA?build(lastA,c.lamps,lastL):c.lamps.every(i=>niv[i]>0)?{type:"off",lamps:c.lamps}:{type:"on",lamps:c.lamps}}
 switch(c.type){
 case"ask":ask=c;askT=Date.now();return dire({on:"Quelle lampe dois-je allumer ?",off:"Quelle lampe dois-je éteindre ?",lower:"Dans quelle pièce dois-je baisser la lumière ?",raise:"Dans quelle pièce dois-je augmenter la lumière ?",set:"Pour quelle pièce ?"}[c.action]);
 case"status":await req("/etat");return dire(statut(c.lamps));
 case"chat":if(c.then)await exec2(c.then);return dire(c.reply);
 case"alarm":await alarme(c.on);return dire(c.on?"Alarme déclenchée !":"Alarme arrêtée.")}
 await exec2(c);
 dire(c.type=="on"?`J'allume ${lt(c.lamps)}.`:c.type=="off"?`J'éteins ${lt(c.lamps)}.`:c.type=="set"?lt(c.lamps).replace(/^./,x=>x.toUpperCase())+` à ${c.level} pour cent.`:(c.delta<0?"Je baisse":"J'augmente")+` la lumière : ${lt(c.lamps)}.`)}
async function exec2(c){
 lastA=c.type=="change"?(c.delta<0?"lower":"raise"):c.type;lastL=c.level??null;
 for(const i of c.lamps){if(c.type=="on")await regler(i,dern[i]);else if(c.type=="off")await regler(i,0);else if(c.type=="set")await regler(i,c.level);
  else await regler(i,Math.max(c.delta<0&&niv[i]>0?10:0,Math.min(100,niv[i]+c.delta)))}
 suiteJusqua=Date.now()+7000}
function comprendre(phrases){
 if(ask&&Date.now()-askT<20000){for(const p of phrases){const l=lampsIn(prep(p));if(l.length){const a=ask;ask=null;return exec(build(a.action,l,a.level))}}}
 for(const p of phrases){const c=parse(p);if(c){ask=null;return exec(c)}}
 dire(ask?"Je n'ai pas compris la pièce. Dites par exemple : le salon, ou tout.":"Désolé, je n'ai pas compris. Dites par exemple : allume le salon.")}
function envoyer(){const q=$("q").value.trim();if(!q)return;$("q").value="";$("q").blur();comprendre([q])}
$("q").addEventListener("keydown",e=>{if(e.key=="Enter")envoyer()});
const SR=window.SpeechRecognition||window.webkitSpeechRecognition;
$("mic").onclick=()=>{
 if(!SR){$("q").focus();$("hint").textContent="Touchez le 🎤 du clavier de l'iPhone pour dicter, puis OK.";return}
 const r=new SR();r.lang="fr-FR";r.maxAlternatives=5;r.interimResults=false;
 $("mic").textContent="⏺";r.onend=()=>$("mic").textContent="🎤";
 r.onresult=e=>{const res=[...e.results[0]].map(x=>x.transcript);$("q").value=res[0];setTimeout(()=>{$("q").value="";comprendre(res)},300)};
 r.onerror=()=>{$("q").focus();$("hint").textContent="Micro indisponible ici : touchez le 🎤 du clavier pour dicter, puis OK."};
 try{r.start()}catch(e){r.onerror()}};

// ---------- Mode mains libres : écoute continue, réagit à « BORA » ----------
let ml=false,rec=null,ecoute=false,verrou=null;
function etatML(t,ok){$("mlEtat").textContent=t;$("mlEtat").className="h"+(ok?" on":"")}
function stopEcoute(){if(rec&&ecoute){try{rec.abort()}catch(e){}}ecoute=false}
function ecouter(){
 if(!ml||parle||ecoute||document.hidden)return;
 if(!rec){rec=new SR();rec.lang="fr-FR";rec.continuous=true;rec.interimResults=false;rec.maxAlternatives=5;
  rec.onresult=e=>{for(let k=e.resultIndex;k<e.results.length;k++)if(e.results[k].isFinal)entendu([...e.results[k]].map(x=>x.transcript))};
  rec.onend=()=>{ecoute=false;if(ml&&!parle)setTimeout(ecouter,300)};
  rec.onerror=e=>{if(e.error=="not-allowed"||e.error=="service-not-allowed"){arretML(
   "Micro refusé. Ouvrez cette page dans Safari (pas dans une autre appli) et autorisez le micro : Réglages > Safari > Micro.")}}}
 try{rec.start();ecoute=true;etatML("● BORA vous écoute… dites « BORA » puis votre ordre",true)}catch(e){ecoute=false}}
function entendu(res){
 const maintenant=Date.now(),reveil=res.some(hasWake),attente=maintenant<attenteJusqua,
  question=ask&&maintenant-askT<20000,suite=maintenant<suiteJusqua;
 if(!reveil&&!attente&&!question&&!suite)return;          // conversation qui ne s'adresse pas à BORA
 $("q").value=res[0];setTimeout(()=>$("q").value="",1500);
 if(res.some(onlyWake)){attenteJusqua=maintenant+8000;return dire("Oui ?")}
 if(!reveil&&!attente&&!question){                       // dans les secondes après un ordre : seulement « et … aussi »
  const c=res.map(parse).find(x=>x);if(!(c&&c.type=="toggle"&&c.followUp))return}
 attenteJusqua=0;comprendre(res)}
async function demarrerML(){
 if(!SR){$("mainsLibres").checked=false;return etatML("Reconnaissance vocale indisponible ici. Ouvrez la page dans Safari (iPhone) ou Chrome (Android).")}
 ml=true;try{verrou=await navigator.wakeLock?.request("screen")}catch(e){}   // garde l'écran allumé
 ecouter()}
function arretML(msg){ml=false;$("mainsLibres").checked=false;stopEcoute();try{verrou?.release()}catch(e){}verrou=null;etatML(msg||"Mains libres désactivé")}
$("mainsLibres").onchange=e=>e.target.checked?demarrerML():arretML();
document.addEventListener("visibilitychange",async()=>{if(document.hidden)stopEcoute();
 else if(ml){try{verrou=await navigator.wakeLock?.request("screen")}catch(e){}ecouter()}});
</script></body></html>
)HTML";
