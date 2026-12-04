"""Recopie esp32/web/index.html dans page_web.h de chaque programme ESP32.
Usage (depuis la racine du dépôt) : python3 esp32/web/generer.py"""
import pathlib
racine = pathlib.Path(__file__).resolve().parent.parent
html = (racine / "web" / "index.html").read_text(encoding="utf-8")
assert ')HTML"' not in html
h = ("// Fichier généré à partir de esp32/web/index.html (python3 esp32/web/generer.py) : ne pas modifier ici.\n"
     "#pragma once\n#include <pgmspace.h>\n"
     'const char PAGE[] PROGMEM = R"HTML(' + html + ')HTML";\n')
for dossier in ["LampesESP32", "LampesESP32_220V"]:
    (racine / dossier / "page_web.h").write_text(h, encoding="utf-8")
    print("écrit", dossier + "/page_web.h")
# Démo en ligne (GitHub Pages) : même page, en mode démo automatique
(racine.parent / "docs" / "index.html").write_text(html, encoding="utf-8")
print("écrit docs/index.html")
