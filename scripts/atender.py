#!/usr/bin/env python3
"""Atiende en el host las peticiones que deja la web de Atlas: publicar notas o ejecutar una acción del repositorio compartido.

Lo lanza systemd (usuario) cuando aparece una petición en data/buzon. Una cada vez: si queda otra, systemd
vuelve a lanzarlo. Uso: scripts/atender.py   (sin argumentos; salida 0 aunque falle: el motivo va al buzón)"""
import fcntl
import os
import sys

import publicar
import acciones
from comun import RAIZ, env

BUZON = os.path.join(RAIZ, "data", "buzon")


def main():
    repo = env().get("EMPRESA_DIR", "")
    if not os.path.isdir(repo):
        print("ERROR: EMPRESA_DIR no definido en .env")
        return 2
    os.makedirs(BUZON, exist_ok=True)
    with open(os.path.join(RAIZ, "data", "publicar.lock"), "w") as cerrojo:
        fcntl.flock(cerrojo, fcntl.LOCK_EX)
        r = publicar.procesar(repo, BUZON) or acciones.procesar(repo, BUZON)
    print(f"{r.get('accion', 'publicar')} {'OK' if r['ok'] else 'FALLO'}: {r['mensaje']}" if r else "Sin peticiones")
    return 0


if __name__ == "__main__":
    sys.exit(main())
