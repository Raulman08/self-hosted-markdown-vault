#!/usr/bin/env python3
"""Aprueba, en el servidor, la versión actual de un script del repositorio compartido para que la web pueda ejecutarlo.
Uso: scripts/aprobar.py                      estado de todos
     scripts/aprobar.py ACCION               enseña las diferencias y pide confirmación
     scripts/aprobar.py ACCION --sha256 H    aprueba sin preguntar, solo si el script es exactamente ese
Las acciones son las de config/ajustes.json."""
import os
import sys

import publicar  # noqa: F401  (deja accesible el paquete app)
import acciones as host
from atender import BUZON
from comun import env
from app import acciones


def main():
    args = sys.argv[1:]
    repo = env().get("EMPRESA_DIR", "")
    aprobados = host.aprobaciones()
    if not args:
        for a in acciones.ACCIONES:
            d = acciones.leer_script(repo, a)
            print(f"{a}: " + ("falta" if d is None else "aprobado" if aprobados.get(a, {}).get("sha256") == host.sha256(d) else "SIN APROBAR"))
        return 0
    if args[0] not in acciones.ACCIONES or len(args) not in (1, 3) or (len(args) == 3 and args[1] != "--sha256"):
        print(__doc__)
        return 2
    accion, datos = args[0], acciones.leer_script(repo, args[0])
    if datos is None:
        print("ERROR: no se encuentra el script")
        return 1
    huella = host.sha256(datos)
    if len(args) == 3:
        if args[2] != huella:
            print(f"ERROR: el script tiene otro sha256 ({huella})")
            return 1
    elif aprobados.get(accion, {}).get("sha256") == huella:
        print("Ya estaba aprobado")
    else:
        print(acciones.diferencias(aprobados.get(accion, {}).get("texto", ""), datos.decode("utf-8", "backslashreplace")))
        print(f"\nsha256 {huella}")
        if not sys.stdin.isatty() or input("Escribe «aprobar» para aceptarlo: ").strip() != "aprobar":
            print("No se ha aprobado nada")
            return 1
    host.aprobar(accion, datos)  # los mismos bytes que se han enseñado
    os.makedirs(BUZON, exist_ok=True)
    host.anunciar(BUZON)
    print(f"Aprobado: {accion}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
