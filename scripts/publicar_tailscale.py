#!/usr/bin/env python3
"""Publica Atlas en la tailnet con HTTPS (tailscale serve). Solo añade su entrada.
Puertos por .env (ATLAS_TS_PORT, ATLAS_PORT). Salida 0 = publicado."""
import json
import subprocess
import sys

from comun import env, url_local


def ts(*args):
    return subprocess.run(("tailscale",) + args, capture_output=True, text=True, timeout=60)


def estado():
    r = ts("serve", "status", "--json")
    if r.returncode:
        sys.exit("ERROR: " + r.stderr.strip()[:300])
    return json.loads(r.stdout or "{}")


def main():
    e = env()
    puerto, destino = e["ATLAS_TS_PORT"], url_local(e)
    antes = estado()
    web = antes.get("Web") or {}
    mia = [(h, v) for h, v in web.items() if h.endswith(":" + puerto)]
    if puerto in (antes.get("TCP") or {}) or mia:
        if mia and mia[0][1].get("Handlers", {}).get("/", {}).get("Proxy") == destino:
            print(f"Ya publicado: https://{mia[0][0]}")
            return 0
        print(f"ERROR: el puerto {puerto} ya está en uso en tailscale serve; no se toca")
        return 1
    r = ts("serve", "--bg", f"--https={puerto}", destino)
    if r.returncode:
        print("ERROR: " + (r.stderr or r.stdout).strip()[:300])
        return 1
    despues = estado()
    perdidas = [h for h, v in web.items() if (despues.get("Web") or {}).get(h) != v]
    nuevas = [h for h in (despues.get("Web") or {}) if h.endswith(":" + puerto)]
    if perdidas or not nuevas:
        print(f"ERROR: entradas alteradas {perdidas} / publicada {nuevas}")
        return 1
    print(f"Publicado: https://{nuevas[0]} -> {destino} ({len(web)} entradas previas intactas)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
