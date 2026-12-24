#!/usr/bin/env python3
"""Descarga las librerías de Atlas a esta carpeta (nada de CDN en tiempo de ejecución).

Uso:
    python3 actualizar.py             descarga las versiones fijadas abajo
    python3 actualizar.py --ultimas   mira en npm cuáles son las últimas (no descarga)

Cada paquete se baja del registro de npm, se comprueba su huella (sha512) y solo
se extraen los archivos de la lista. No se ejecuta nada de los paquetes.
"""
import base64
import hashlib
import io
import json
import sys
import tarfile
import urllib.parse
import urllib.request
from pathlib import Path

AQUI = Path(__file__).resolve().parent
REGISTRO = "https://registry.npmjs.org"
IDIOMAS = ("dockerfile", "powershell", "nginx", "dos", "http", "properties")

# paquete: (versión, {ruta dentro del paquete: archivo de destino})
PAQUETES = {
    "marked": ("18.4.4", {
        "lib/marked.esm.js": "marked.js",
        "LICENSE": "licencias/marked.txt",
    }),
    "dompurify": ("3.5.2", {
        "dist/purify.es.mjs": "purify.js",
        "LICENSE": "licencias/dompurify.txt",
    }),
    "@highlightjs/cdn-assets": ("11.13.0", {
        "es/highlight.min.js": "highlight/highlight.js",
        "LICENSE": "licencias/highlightjs.txt",
        **{f"es/languages/{i}.min.js": f"highlight/{i}.js" for i in IDIOMAS},
    }),
    "mermaid": ("13.0.0", {
        "dist/mermaid.min.js": "mermaid.js",
        "LICENSE": "licencias/mermaid.txt",
    }),
}


def pedir(url: str) -> bytes:
    with urllib.request.urlopen(url, timeout=90) as r:
        return r.read()


def ficha(paquete: str, version: str) -> dict:
    return json.loads(pedir(f"{REGISTRO}/{urllib.parse.quote(paquete, safe='@')}/{version}"))


def descargar(paquete: str, version: str, archivos: dict) -> None:
    dist = ficha(paquete, version)["dist"]
    datos = pedir(dist["tarball"])
    algoritmo, esperado = dist["integrity"].split("-", 1)
    if base64.b64encode(hashlib.new(algoritmo, datos).digest()).decode() != esperado:
        raise SystemExit(f"{paquete}: la huella no coincide, no se instala")
    with tarfile.open(fileobj=io.BytesIO(datos), mode="r:gz") as tar:
        nombres = {n.split("/", 1)[-1]: n for n in tar.getnames()}
        for origen, destino in archivos.items():
            if origen not in nombres:
                raise SystemExit(f"{paquete}: falta {origen}; revisa las rutas de esta versión")
            contenido = tar.extractfile(nombres[origen]).read()
            ruta = AQUI / destino
            ruta.parent.mkdir(parents=True, exist_ok=True)
            ruta.write_bytes(contenido)
            print(f"  {destino}  {len(contenido) / 1024:.0f} KB")


def main() -> None:
    if "--ultimas" in sys.argv:
        for paquete, (version, _) in PAQUETES.items():
            print(f"{paquete}: fijada {version}, última {ficha(paquete, 'latest')['version']}")
        return
    for paquete, (version, archivos) in PAQUETES.items():
        print(f"{paquete} {version}")
        descargar(paquete, version, archivos)


if __name__ == "__main__":
    main()
