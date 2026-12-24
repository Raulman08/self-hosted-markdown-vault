"""Botones del repositorio compartido que ejecutan en el host sus propios scripts (su carpeta scripts/).
Cuáles hay se decide en config/ajustes.json, en "acciones".

Igual que publicacion.py: aquí solo se deja la petición y se lee la respuesta; ejecuta scripts/acciones.py,
en el host. Este módulo lo usan los dos lados, cada uno con SU copia: la del host no la puede cambiar el contenedor.
Lo que hay en el buzón sirve para enseñarlo, nunca para autorizar: el host compara cada script con lo aprobado
en ~/.config/atlas, que el contenedor no ve. Ficheros del buzón:
  accion.json            (Atlas -> host)  {"id", "accion", "hora"} y, en las que se revisan, "mensaje"
  accion-ultima.json     (lo escribe Atlas)  {"id", "accion", "hora"}
  accion-resultado.json  (host -> Atlas)  {"id", "accion", "ok", "mensaje", "salida", "hora", ...}
  accion-aprobados.json  (host -> Atlas)  {"comando", "aprobados": {accion: texto}}   solo para mostrar diferencias
"""
import difflib
import os
import re
import stat
import threading
import time
import unicodedata
import uuid

from . import config, escritura, publicacion, seguridad

LISTA = "lista"          # no ejecuta ningún script: qué archivos subiría una acción de las que se revisan


def preparar(lista):
    """{id: acción} a partir de ajustes.json. Campos: id, script, git (sin preguntas de credenciales),
    revisar (antes se enseña la lista de archivos y el script recibe un mensaje) y los textos de la interfaz."""
    salida = {}
    for a in lista:
        if not re.fullmatch(r"[a-z0-9][a-z0-9-]*", a["id"]) or a["id"] == LISTA or a["id"] in salida:
            raise ValueError(f"ajustes.json: id de acción no válido o repetido: {a['id']!r}")
        if not re.fullmatch(r"[A-Za-z0-9_-][A-Za-z0-9_.-]*", a["script"]):
            raise ValueError(f"ajustes.json: «script» debe ser un nombre de archivo de scripts/: {a['script']!r}")
        salida[a["id"]] = a
    return salida


ACCIONES = preparar(config.AJUSTES.get("acciones", []))
CADUCA = publicacion.ESPERA   # segundos: una petición más vieja ya no se ejecuta
TIEMPO = 180             # segundos que puede durar un script
MAX_SCRIPT = 64_000
MAX_SALIDA = 20_000
MAX_MENSAJE = 200
_cerrojo = threading.Lock()


def leer_script(repo, accion):
    """Bytes del script, o None si falta o no es un fichero normal dentro de scripts/."""
    ruta = os.path.join(os.path.realpath(repo), "scripts", ACCIONES[accion]["script"])
    if os.path.realpath(ruta) != ruta:
        return None
    try:
        with os.fdopen(os.open(ruta, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as f:
            if not stat.S_ISREG(os.fstat(f.fileno()).st_mode):
                return None
            datos = f.read(MAX_SCRIPT + 1)
    except OSError:
        return None
    return datos if len(datos) <= MAX_SCRIPT and b"\0" not in datos else None


def visible(texto):
    """Sin caracteres que puedan esconder algo en pantalla (control, bidireccionales, ancho cero)."""
    return "".join(c if c in "\n\t" or unicodedata.category(c) not in ("Cc", "Cf", "Zl", "Zp", "Cs") else f"\\u{ord(c):04x}"
                   for c in texto)


def sin_secretos(texto):
    return seguridad.redactar(re.sub(r"(?<=://)[^/\s@]+(?=@)", seguridad.TAPADO, visible(texto)))


def diferencias(aprobado, actual):
    return "\n".join(l.rstrip("\n") for l in difflib.unified_diff(
        visible(aprobado).split("\n"), visible(actual).split("\n"), "aprobado", "actual", lineterm=""))


def mensaje_valido(mensaje):
    return isinstance(mensaje, str) and 0 < len(mensaje) <= MAX_MENSAJE and mensaje == mensaje.strip() and visible(mensaje) == mensaje \
        and not re.search(r"[\n\t]", mensaje)


def _bloqueos():
    """{accion: null | {"motivo", "diferencias"}} para enseñar en la interfaz. Quien decide es el host."""
    aprobados = publicacion.leer("accion-aprobados.json").get("aprobados")
    salida = {}
    for accion in ACCIONES:
        actual = leer_script(config.EMPRESA, accion)
        aprobado = aprobados.get(accion) if isinstance(aprobados, dict) else None
        if actual is None:
            salida[accion] = {"motivo": "No se encuentra el script en el repositorio.", "diferencias": ""}
            continue
        actual = actual.decode("utf-8", "backslashreplace")
        if aprobado == actual:
            salida[accion] = None
        else:
            salida[accion] = {"motivo": "El script ha cambiado desde que se aprobó." if aprobado else "El script no está aprobado.",
                              "diferencias": sin_secretos(diferencias(aprobado or "", actual))[:MAX_SALIDA]}
    return salida


def _curso():
    """(ultima, resultado, en_curso, parada)"""
    ultima, resultado = publicacion.leer("accion-ultima.json"), publicacion.leer("accion-resultado.json")
    if not ultima or resultado.get("id") == ultima.get("id"):
        return ultima, resultado, False, False
    pasado = time.time() - ultima["hora"]
    parada = pasado > publicacion.ESPERA and os.path.exists(os.path.join(config.BUZON, "accion.json"))
    return ultima, None, not parada and pasado < TIEMPO + 60, parada


def en_curso():
    return _curso()[2]


def estado():
    ultima, resultado, curso, parada = _curso()
    return {"en_curso": ultima["accion"] if curso else None, "sin_ejecutor": parada,
            "sin_respuesta": bool(ultima) and resultado is None and not curso and not parada,
            "resultado": {k: resultado.get(k) for k in ("id", "accion", "ok", "mensaje", "salida", "hora", "archivos", "commits")}
            if resultado else None,
            "bloqueos": _bloqueos(), "comando": publicacion.leer("accion-aprobados.json").get("comando")}


def pedir(datos):
    accion, mensaje = (datos.get(k) for k in ("accion", "mensaje")) if isinstance(datos, dict) else (None, None)
    if not isinstance(accion, str) or accion not in (*ACCIONES, LISTA):
        raise escritura.Error(400, "Acción desconocida")
    with _cerrojo:
        ahora = estado()
        if ahora["en_curso"] or publicacion.estado()["en_curso"]:
            raise escritura.Error(409, "Ya hay otra operación en marcha")
        if ahora["bloqueos"].get(accion):
            raise escritura.Error(409, "El script no está aprobado en el servidor")
        ultima = {"id": uuid.uuid4().hex, "accion": accion, "hora": int(time.time())}
        peticion = dict(ultima)
        if ACCIONES.get(accion, {}).get("revisar"):
            if not mensaje_valido(mensaje):
                raise escritura.Error(400, f"Escribe un mensaje de una línea, de {MAX_MENSAJE} caracteres como mucho")
            vista = ahora["resultado"] or {}
            if vista.get("accion") != LISTA or not vista.get("ok") or vista.get("id") != datos.get("lista"):
                raise escritura.Error(409, "Vuelve a revisar la lista de archivos antes de subir")
            peticion["mensaje"] = mensaje
        publicacion.escribir("accion-ultima.json", ultima)
        publicacion.escribir("accion.json", peticion)
        return estado()
