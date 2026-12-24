#!/usr/bin/env python3
"""Capturas Playwright en móvil, iPad y escritorio.
Uso: scripts/capturas.py <carpeta_salida> [url] [ruta ...]   (salida 1 si hay errores o desbordes)"""
import os
import sys

from comun import url_local

TAMANOS = {"movil": (390, 844, True), "ipad": (820, 1180, True), "escritorio": (1440, 900, False)}


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        return 2
    from playwright.sync_api import sync_playwright

    salida = os.path.abspath(sys.argv[1])
    os.makedirs(salida, exist_ok=True)
    resto = sys.argv[2:]
    base = resto.pop(0).rstrip("/") if resto and resto[0].startswith("http") else url_local()
    rutas = resto or ["/"]
    problemas = []
    with sync_playwright() as p:
        navegador = p.chromium.launch()
        for nombre, (ancho, alto, tactil) in TAMANOS.items():
            pagina = navegador.new_page(viewport={"width": ancho, "height": alto}, has_touch=tactil,
                                        ignore_https_errors=True)
            pagina.on("console", lambda m, n=nombre: m.type == "error" and problemas.append(f"{n}: {m.text[:150]}"))
            pagina.on("pageerror", lambda e, n=nombre: problemas.append(f"{n}: {str(e)[:150]}"))
            for i, ruta in enumerate(rutas):
                resp = pagina.goto(base + ruta)
                pagina.wait_for_load_state("networkidle")
                pagina.wait_for_timeout(500)
                if resp and resp.status >= 400:
                    problemas.append(f"{nombre} {ruta}: HTTP {resp.status}")
                if pagina.evaluate("document.documentElement.scrollWidth > innerWidth + 1"):
                    problemas.append(f"{nombre} {ruta}: desborde horizontal")
                pagina.screenshot(path=os.path.join(salida, f"{nombre}-{i}.png"))
            pagina.close()
        navegador.close()
    print(f"{len(TAMANOS) * len(rutas)} capturas en {salida}")
    if problemas:
        print("\n".join(dict.fromkeys(problemas[:15])))
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
