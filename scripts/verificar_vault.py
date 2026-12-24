#!/usr/bin/env python3
"""Huella sha256 de la vault (excluye .git y node_modules), para comprobar que nada la modifica.
Uso: scripts/verificar_vault.py guardar|comparar <archivo>"""
import hashlib
import json
import os
import sys

from comun import env


def huella(base):
    datos = {}
    for carpeta, dirs, ficheros in os.walk(base):
        dirs[:] = [d for d in dirs if d not in (".git", "node_modules")]
        for n in ficheros + [d for d in dirs if os.path.islink(os.path.join(carpeta, d))]:
            ruta = os.path.join(carpeta, n)
            try:
                if os.path.islink(ruta):
                    valor = "enlace:" + os.readlink(ruta)
                else:
                    h = hashlib.sha256()
                    with open(ruta, "rb") as f:
                        for trozo in iter(lambda: f.read(1 << 20), b""):
                            h.update(trozo)
                    valor = h.hexdigest()
            except OSError:
                valor = "ilegible"
            datos[os.path.relpath(ruta, base)] = valor
    return datos


def main():
    if len(sys.argv) != 3 or sys.argv[1] not in ("guardar", "comparar"):
        print(__doc__)
        return 2
    base = env().get("VAULT_DIR", "")
    destino = os.path.abspath(sys.argv[2])
    if not os.path.isdir(base):
        print("ERROR: VAULT_DIR no definido en .env")
        return 2
    if sys.argv[1] == "guardar":
        if destino.startswith(os.path.realpath(base) + os.sep):
            print("ERROR: no se escribe dentro de la vault")
            return 2
        datos = huella(base)
        with open(destino, "w", encoding="utf-8") as f:
            json.dump(datos, f)
        print(f"Guardada huella de {len(datos)} ficheros")
        return 0
    with open(destino, encoding="utf-8") as f:
        antes = json.load(f)
    ahora = huella(base)
    cambios = ([f"+ {p}" for p in ahora.keys() - antes.keys()] + [f"- {p}" for p in antes.keys() - ahora.keys()]
               + [f"~ {p}" for p in ahora.keys() & antes.keys() if ahora[p] != antes[p]])
    if cambios:
        print(f"{len(cambios)} cambios:\n" + "\n".join(sorted(cambios)[:20]))
        return 1
    print(f"Sin cambios ({len(ahora)} ficheros)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
