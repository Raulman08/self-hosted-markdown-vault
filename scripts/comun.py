"""Utilidades compartidas por los scripts (lee .env sin dependencias)."""
import os

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def env():
    datos = {"ATLAS_BIND": "127.0.0.1", "ATLAS_PORT": "8109", "ATLAS_TS_PORT": "8112"}
    ruta = os.path.join(RAIZ, ".env")
    if os.path.isfile(ruta):
        with open(ruta, encoding="utf-8") as f:
            for linea in f:
                linea = linea.strip()
                if linea and not linea.startswith("#") and "=" in linea:
                    k, v = linea.split("=", 1)
                    datos[k.strip()] = v.strip().strip("\"'")
    return datos


def url_local(e=None):
    e = e or env()
    host = e["ATLAS_BIND"]
    return f"http://{'127.0.0.1' if host in ('', '0.0.0.0') else host}:{e['ATLAS_PORT']}"
