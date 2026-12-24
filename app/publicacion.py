"""Publicar en git lo editado desde Atlas, sin credenciales aquí dentro.

Atlas solo anota qué notas ha escrito y deja una petición en el buzón; el commit y el push los hace
en el host scripts/publicar.py, que contesta en el mismo buzón. Ficheros del buzón:
  pendientes.json (lo escribe Atlas)  {"archivos": {ruta: versión}, "ultima": {"id", "hora"} | null, "accion": id}
  peticion.json   (Atlas -> host)     {"id", "archivos": {ruta: versión}}
  resultado.json  (host -> Atlas)     {"id", "ok", "mensaje", "hora", "publicados": {ruta: versión}}
"""
import json
import os
import sys
import threading
import time
import uuid

from . import config, escritura, indice

RAIZ = "empresa"
ESPERA = 20      # segundos sin que el host recoja la petición: el publicador no está en marcha
CADUCA = 300     # segundos sin resultado tras recogerla: se da por perdida
MAX_BUZON = 4_000_000
_cerrojo = threading.Lock()


def leer(nombre, buzon=None):
    try:
        # El otro lado también escribe en el buzón: ni enlaces, ni tuberías que dejen esperando, ni tamaños absurdos.
        fd = os.open(os.path.join(buzon or config.BUZON, nombre), os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(fd, "rb") as f:
            datos = json.loads(f.read(MAX_BUZON))
        return datos if isinstance(datos, dict) else {}
    except (OSError, ValueError, RecursionError):
        return {}


def escribir(nombre, datos, buzon=None):
    carpeta = buzon or config.BUZON
    temporal = escritura.fichero_temporal(carpeta, json.dumps(datos, ensure_ascii=False).encode(), 0o600)
    os.replace(temporal, os.path.join(carpeta, nombre))


def _pendientes():
    """Pendientes al día: descuenta lo que el host ya ha publicado."""
    datos = leer("pendientes.json")
    archivos = datos.get("archivos") or {}
    ultima, resultado = datos.get("ultima"), leer("resultado.json")
    if ultima and resultado.get("id") == ultima["id"]:
        hechos = resultado.get("publicados") or {}
        archivos = {r: v for r, v in archivos.items() if hechos.get(r) != v}
        ultima = None
    # "Subir todo" (app/acciones.py) también publica notas; cada resultado se descuenta una sola vez.
    accion = leer("accion-resultado.json")
    if accion.get("id") != datos.get("accion"):
        hechos = accion.get("publicados") or {}
        archivos = {r: v for r, v in archivos.items() if hechos.get(r) != v}
    nuevo = {"archivos": archivos, "ultima": ultima, "accion": accion.get("id")}
    if nuevo != datos and datos:
        escribir("pendientes.json", nuevo)
    return nuevo


def anotar(ruta, version):
    """La nota ya está guardada: si no se puede anotar, se avisa en el registro pero no se da por fallida."""
    try:
        with _cerrojo:
            datos = _pendientes()
            datos["archivos"]["/".join(p for p in ruta.split("/") if p not in ("", "."))] = version
            escribir("pendientes.json", datos)
    except OSError as e:
        print(f"No se pudo anotar {ruta!r} como pendiente de publicar: {e}", file=sys.stderr, flush=True)


def _resumen(datos):
    lista = []
    for ruta, version in sorted(datos["archivos"].items()):
        nota = escritura.leer_nota(ruta, RAIZ)
        if nota is None:  # borrada o movida fuera de Atlas: ya no hay nada que publicar
            continue
        # "ajeno": alguien la ha cambiado también fuera de Atlas desde la última vez que se guardó aquí.
        lista.append({"root": RAIZ, "path": ruta, "title": indice.titulo_de(indice.listado(RAIZ), ruta),
                      "ajeno": nota[1] != version})
    ultima = datos["ultima"]
    pasado = time.time() - ultima["hora"] if ultima else 0
    parada = bool(ultima) and pasado > ESPERA and os.path.exists(os.path.join(config.BUZON, "peticion.json"))
    resultado = leer("resultado.json")
    return {"pendientes": lista, "en_curso": bool(ultima) and not parada and pasado < CADUCA,
            "sin_publicador": parada, "sin_respuesta": bool(ultima) and not parada and pasado >= CADUCA,
            "resultado": {k: resultado.get(k) for k in ("ok", "mensaje", "hora")} if resultado and not ultima else None}


def estado():
    with _cerrojo:
        return _resumen(_pendientes())


def pedir():
    with _cerrojo:
        datos = _pendientes()
        if _resumen(datos)["en_curso"]:
            raise escritura.Error(409, "Ya se está publicando")
        archivos = {}
        for ruta in datos["archivos"]:
            nota = escritura.leer_nota(ruta, RAIZ)
            if nota:  # se publica lo que hay ahora en disco; el host comprueba que siga igual
                archivos[ruta] = nota[1]
        if not archivos:
            raise escritura.Error(400, "No hay notas pendientes de publicar")
        peticion = uuid.uuid4().hex
        datos = {**datos, "archivos": archivos, "ultima": {"id": peticion, "hora": int(time.time())}}
        escribir("pendientes.json", datos)
        escribir("peticion.json", {"id": peticion, "archivos": archivos})
        return _resumen(datos)
