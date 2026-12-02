"""Génère web/js/i18n.js : traductions anglaises de l'appli Android (I18nEn.kt) + celles propres au web (i18n-web-en.json).
Usage : python3 web/tools/gen_i18n.py   (depuis la racine du dépôt)"""
import json, re, os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
KT = os.path.join(ROOT, 'budget/app/src/main/java/com/bora/budget/I18nEn.kt')
WEB = os.path.join(ROOT, 'web/i18n-web-en.json')
OUT = os.path.join(ROOT, 'web/js/i18n.js')

def unkt(s):  # chaîne Kotlin -> texte
    return re.sub(r'\\(.)', lambda m: {'n': '\n', 't': '\t'}.get(m.group(1), m.group(1)), s)

en = {}
for m in re.finditer(r'^    "((?:[^"\\]|\\.)*)" to "((?:[^"\\]|\\.)*)"', open(KT, encoding='utf-8').read(), re.M):
    en[unkt(m.group(1))] = unkt(m.group(2))
if os.path.exists(WEB):
    en.update(json.load(open(WEB, encoding='utf-8')))

js = """/* HVN GESTION — traductions (fichier généré par web/tools/gen_i18n.py, ne pas modifier à la main). */
'use strict';
const EN = %s;
/** Le texte français sert de clé : T('Enregistrer') -> 'Save' en anglais. */
function T(fr) { return (typeof S !== 'undefined' && S.d && S.d.lang === 'en' && EN[fr]) || fr; }
/** Avec valeurs : TF('Reste {0}', montant). */
function TF(fr, ...args) { return args.reduce((s, a, i) => s.split('{' + i + '}').join(String(a)), T(fr)); }
""" % json.dumps(en, ensure_ascii=False, indent=0, sort_keys=True)
open(OUT, 'w', encoding='utf-8').write(js)
print(len(en), 'traductions')
