#!/usr/bin/env python3
"""Construye y levanta Atlas, espera a que esté sano y comprueba la API y las protecciones.
Uso: scripts/desplegar.py [--solo-comprobar]   (salida 0 = todo bien)"""
import glob
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
from urllib.parse import quote

from comun import RAIZ, env, url_local

FALLOS = []


def ejecutar(*orden, **kw):
    return subprocess.run(orden, cwd=RAIZ, capture_output=True, text=True, **kw)


def pedir(url, metodo="GET", cabeceras=None, cuerpo=None):
    try:
        with urllib.request.urlopen(urllib.request.Request(url, cuerpo, cabeceras or {}, method=metodo), timeout=60) as r:
            return r.status, r.read(), r.headers
    except urllib.error.HTTPError as e:
        return e.code, e.read(), e.headers
    except OSError:
        return 0, b"", {}


def instalar_publicador():
    """Unidad systemd del usuario (sin sudo) que lanza scripts/atender.py cuando Atlas deja una petición."""
    carpeta = os.path.join(os.environ.get("XDG_CONFIG_HOME") or os.path.expanduser("~/.config"), "systemd", "user")
    os.makedirs(carpeta, exist_ok=True)
    unidades = {
        "atlas-publicar.service": "[Unit]\nDescription=Atlas: atiende lo pedido desde la web (publicar y acciones)\n\n"
                                  f'[Service]\nType=oneshot\nExecStart="{sys.executable}" "{RAIZ}/scripts/atender.py"\nTimeoutStartSec=600\n'
                                  # Lo que una acción deje en segundo plano (p. ej. una sesión de tmux) debe sobrevivir al servicio.
                                  "KillMode=process\n",
        "atlas-publicar.path": "[Unit]\nDescription=Atlas: espera peticiones de la web\n\n"
                               f"[Path]\nPathExists={RAIZ}/data/buzon/peticion.json\nPathExists={RAIZ}/data/buzon/accion.json\n\n[Install]\nWantedBy=default.target\n"}
    for nombre, texto in unidades.items():
        with open(os.path.join(carpeta, nombre), "w", encoding="utf-8") as f:
            f.write(texto)
    ejecutar("systemctl", "--user", "daemon-reload")
    ejecutar("systemctl", "--user", "enable", "atlas-publicar.path")
    ejecutar("systemctl", "--user", "restart", "atlas-publicar.path")


def comprobar(nombre, condicion):
    if not condicion:
        FALLOS.append(nombre)
    return condicion


def comprobar_edicion(base):
    """Protecciones de escritura SIN escribir: rutas que nunca podrían guardarse (inexistentes o no .md)."""
    def put(ruta, **cab):
        cuerpo = json.dumps({"root": "vault", "path": ruta, "content": "", "version": ""}).encode()
        cab = {"Content-Type": "application/json", **{k.replace("_", "-"): v for k, v in cab.items()}}
        return pedir(base + "/api/file", "PUT", cab, cuerpo)[0]

    nada = "__no_existe__/nota.md"
    comprobar("PUT sin cabecera -> 403", put(nada) == 403)
    comprobar("PUT de otro origen -> 403", put(nada, X_Atlas_Edit="1", Origin="https://otro.example") == 403)
    comprobar("publicar sin cabecera -> 403", pedir(base + "/api/publicar", "POST")[0] == 403)
    comprobar("acciones sin cabecera -> 403", pedir(base + "/api/acciones", "POST")[0] == 403)
    comprobar("PUT no .md -> 403", put("__no_existe__.txt", X_Atlas_Edit="1") == 403)
    hosts = [h.strip() for h in env().get("ATLAS_HOSTS", "").split(",") if h.strip()]
    if hosts:
        comprobar("Host ajeno -> 403", pedir(base + "/api/health", cabeceras={"Host": "otro.example"})[0] == 403)
    for h in hosts or ["localhost"]:  # como llega tras "tailscale serve": Host y Origin del nombre público
        host = f"{h}:{env()['ATLAS_TS_PORT']}"
        comprobar(f"PUT mismo origen ({h}) pasa los filtros",
                  put(nada, X_Atlas_Edit="1", Host=host, Origin="https://" + host) == 404)


def main():
    base = url_local(env())
    if "--solo-comprobar" not in sys.argv:
        for carpeta in ("copias", "buzon"):
            os.makedirs(os.path.join(RAIZ, "data", carpeta), exist_ok=True)
        r = ejecutar("docker", "compose", "up", "-d", "--build")
        if r.returncode:
            print("ERROR docker compose:\n" + r.stderr[-1500:])
            return 1
        instalar_publicador()
    estado = ""
    for _ in range(60):
        estado = ejecutar("docker", "inspect", "-f", "{{.State.Health.Status}}", "atlas").stdout.strip()
        if estado == "healthy":
            break
        time.sleep(2)
    if not comprobar("healthy", estado == "healthy"):
        print("ERROR: no llega a healthy\n" + ejecutar("docker", "logs", "--tail", "20", "atlas").stderr[-1500:])
        return 1

    for ruta in ("/api/health", "/api/tree?root=vault", "/api/tree?root=apps", "/api/tree?root=empresa",
                 "/api/tree?root=claude", "/api/home", "/api/home?space=empresa", "/api/publicar", "/api/acciones",
                 "/api/ajustes.js",
                 "/api/search?q=atlas&limit=5"):
        t = time.time()
        codigo, cuerpo, cab = pedir(base + ruta)
        comprobar(f"GET {ruta} -> {codigo}", codigo == 200)
        print(f"  {codigo} {ruta}  {len(cuerpo) // 1024} KB  {time.time() - t:.2f}s")
        comprobar("cabeceras " + ruta, cab.get("X-Content-Type-Options") == "nosniff"
                  and "frame-ancestors 'none'" in cab.get("Content-Security-Policy", ""))

    # Con archivos que existen de verdad, si los hay: la carpeta de apps es la de cada instalación.
    apps = env().get("APPS_DIR", "")
    privados = [os.path.relpath(f, apps) for patron in ("*/.env", "*/data/*.json") for f in sorted(glob.glob(os.path.join(apps, patron)))[:3]]
    negadas = [f"/api/{punto}?root=apps&path={quote(p)}" for p in privados or ["ejemplo/.env"] for punto in ("file", "raw")]
    negadas += [
               "/api/file?root=vault&path=../../.ssh/id_rsa", "/api/raw?root=vault&path=..%2F..%2F.bashrc",
               "/api/file?root=vault&path=%2Fetc%2Fpasswd", "/api/file?root=vault&path=.git/config",
               "/api/file?root=empresa&path=.git/config", "/api/file?root=empresa&path=.env",
               "/api/file?root=claude&path=../settings.json", "/api/file?root=claude&path=.credentials.json",
               "/api/file?root=claude&path=skills/.trash"]
    for ruta in negadas:
        codigo = pedir(base + ruta)[0]
        comprobar(f"debe negarse {ruta} -> {codigo}", codigo in (403, 404))
    comprobar("POST fuera de /api/file -> 405", pedir(base + "/api/health", "POST")[0] == 405)
    comprobar("DELETE -> 405", pedir(base + "/api/file", "DELETE")[0] == 405)
    comprobar_edicion(base)

    montajes = json.loads(ejecutar("docker", "inspect", "-f", "{{json .Mounts}}", "atlas").stdout or "[]")
    for destino, escribible in (("/vault", True), ("/apps", False), ("/copias", True), ("/empresa", True), ("/buzon", True),
                                ("/claude/agents", False), ("/claude/skills", False)):
        m = [x for x in montajes if x["Destination"] == destino]
        comprobar(f"montaje {destino} {'RW' if escribible else 'RO'}", bool(m) and m[0]["RW"] is escribible)
    dentro = ejecutar("docker", "exec", "atlas", "ls", "-A", "/claude", "/empresa/.git", "/vault/.git").stdout.split()
    comprobar("de ~/.claude solo agents y skills, y sin los .git", dentro == ["/claude:", "agents", "skills", "/empresa/.git:", "/vault/.git:"])
    comprobar("publicador en marcha",
              ejecutar("systemctl", "--user", "is-active", "atlas-publicar.path").stdout.strip() == "active")
    puertos = ejecutar("docker", "port", "atlas").stdout.strip()
    comprobar("puerto solo en ATLAS_BIND", all(env()["ATLAS_BIND"] in l for l in puertos.splitlines()) and puertos)

    codigo = pedir(base + "/")[0]
    interfaz = "OK" if codigo == 200 else f"sin index.html ({codigo})"
    if FALLOS:
        print("FALLOS:\n - " + "\n - ".join(FALLOS))
        return 1
    print(f"OK: {base} healthy, {len(negadas)} accesos prohibidos negados, notas RW / apps y Claude RO, edición protegida, puerto {puertos}; "
          f"interfaz: {interfaz}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
