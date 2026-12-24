"""Ejecutor del host para los botones del repositorio compartido (ver app/acciones.py). Lo llama scripts/atender.py.

La petición solo elige una acción de la lista cerrada. Se leen los bytes del script UNA vez, se comprueba su
sha256 y se ejecutan esos mismos bytes con `bash -c`, poniendo la ruta original como $0: nadie puede cambiarlo
entre comprobar y ejecutar, y `dirname "$0"` sigue funcionando."""
import hashlib
import json
import os
import re
import signal
import subprocess
import tempfile
import time

import publicar
from comun import RAIZ
from app import acciones, config, escritura, publicacion

APROBADOS = os.path.expanduser("~/.config/atlas")   # fuera del alcance del contenedor y de las vaults


def sha256(datos):
    return hashlib.sha256(datos).hexdigest()


# ---------------------------------------------------------------- aprobaciones

def aprobaciones():
    """{accion: {"sha256", "texto", "hora"}}"""
    return publicacion.leer("aprobados.json", APROBADOS)


def aprobar(accion, datos):
    os.makedirs(APROBADOS, mode=0o700, exist_ok=True)
    nuevo = {"sha256": sha256(datos), "texto": datos.decode("utf-8", "backslashreplace"), "hora": int(time.time())}
    publicacion.escribir("aprobados.json", {**aprobaciones(), accion: nuevo}, APROBADOS)


def anunciar(buzon):
    """Copia de lo aprobado para que la web enseñe las diferencias. No se vuelve a leer desde aquí."""
    publicacion.escribir("accion-aprobados.json", {
        "comando": f"python3 {RAIZ}/scripts/aprobar.py", "aprobados": {a: d["texto"] for a, d in aprobaciones().items()}}, buzon)


# ---------------------------------------------------------------- lista de archivos

def lista(repo):
    """(archivos, commits sin subir): lo que metería `git add .`. Falla si hay una fusión a medias."""
    publicar.comprobar_repo(repo)
    cabecera, *entradas = publicar.nombres(publicar.git(
        repo, "--no-optional-locks", "status", "--porcelain", "-z", "-b", "-uall", "--no-renames"))
    archivos = []
    for e in entradas:
        x, y = e[0], e[1]
        tipo = "borrado" if y == "D" or (x == "D" and y == " ") else "nuevo" if x in "?A" else "cambiado"
        archivos.append({"tipo": tipo, "ruta": acciones.visible(e[3:])})
    delante = re.search(r"\[ahead (\d+)", cabecera)
    return archivos, int(delante.group(1)) if delante else 0


def huella(archivos):
    return sha256(json.dumps(archivos).encode())


def subidas(repo, archivos):
    """{ruta: versión} de las notas de la lista que han quedado confirmadas tal como están en disco."""
    versiones = {}
    for a in archivos:
        nota = escritura.leer_nota(a["ruta"], publicacion.RAIZ)
        if nota:
            versiones[a["ruta"]] = nota[1]
    quedan = {a["ruta"] for a in lista(repo)[0]}
    return {r: v for r, v in versiones.items() if r not in quedan}


# ---------------------------------------------------------------- ejecución

def ejecutar(repo, accion, codigo, argumentos, tiempo):
    """(código de salida | None si se agota el tiempo, salida)"""
    ruta = os.path.join(repo, "scripts", acciones.ACCIONES[accion]["script"])
    # Solo las de git: lo que otra acción deje abierto no debe heredar los ajustes de git sin preguntas.
    entorno = publicar.entorno() if acciones.ACCIONES[accion].get("git") else None
    # A un fichero y no a una tubería: si el script deja algo en segundo plano, no hay que esperarlo.
    with tempfile.TemporaryFile() as salida:
        p = subprocess.Popen(["/bin/bash", "-c", codigo, ruta, *argumentos], cwd=repo, env=entorno,
                             stdin=subprocess.DEVNULL, stdout=salida, stderr=subprocess.STDOUT, start_new_session=True)
        try:
            fin = p.wait(tiempo)
        except subprocess.TimeoutExpired:
            fin = None
            for s in (signal.SIGTERM, signal.SIGKILL):
                try:
                    os.killpg(p.pid, s)
                    p.wait(5)
                except (subprocess.TimeoutExpired, ProcessLookupError):
                    pass
        largo = salida.seek(0, os.SEEK_END)
        salida.seek(max(0, largo - acciones.MAX_SALIDA * 4))
        # Se quitan los secretos antes de recortar: un trozo de clave ya no se reconocería.
        texto = re.sub(r"\r\n?", "\n", re.sub(r"\x1b\[[0-9;?]*[A-Za-z]", "", salida.read().decode("utf-8", "replace")))
        texto = acciones.sin_secretos(texto)
    if largo > acciones.MAX_SALIDA * 4:
        texto = texto.split("\n", 1)[-1]
    if len(texto) > acciones.MAX_SALIDA:
        texto = "[...]\n" + texto[-acciones.MAX_SALIDA:]
    return fin, texto.strip("\n")


def atender(repo, accion, peticion, tiempo):
    """Campos del resultado, o Fallo."""
    vista = os.path.join(APROBADOS, "lista.json")
    if accion == acciones.LISTA:
        archivos, commits = lista(repo)
        os.makedirs(APROBADOS, mode=0o700, exist_ok=True)
        publicacion.escribir("lista.json", {"huella": huella(archivos)}, APROBADOS)
        return {"ok": True, "mensaje": "", "archivos": archivos, "commits": commits}
    codigo = acciones.leer_script(repo, accion)
    if codigo is None:
        raise publicar.Fallo("No se encuentra el script en el repositorio.")
    if sha256(codigo) != aprobaciones().get(accion, {}).get("sha256"):
        raise publicar.Fallo("El script no coincide con la versión aprobada en el servidor. No se ha ejecutado.")
    argumentos, archivos = [], []
    if acciones.ACCIONES[accion].get("revisar"):
        if not acciones.mensaje_valido(peticion.get("mensaje")):
            raise publicar.Fallo("El mensaje no es válido.")
        argumentos = [peticion["mensaje"]]
        archivos = lista(repo)[0]
        revisada = publicacion.leer("lista.json", APROBADOS).get("huella")
        if os.path.exists(vista):
            os.unlink(vista)  # cada revisión vale para una sola subida
        if revisada != huella(archivos):
            raise publicar.Fallo("La lista de archivos ha cambiado desde que la revisaste. No se ha subido nada: vuelve a revisarla.")
    fin, salida = ejecutar(repo, accion, codigo, argumentos, tiempo)
    if fin is None:
        return {"ok": False, "mensaje": f"Se ha parado porque tardaba más de {tiempo} segundos.", "salida": salida}
    if fin:
        return {"ok": False, "mensaje": f"El script ha terminado con un error (código {fin}).", "salida": salida}
    return {"ok": True, "mensaje": "", "salida": salida, "publicados": subidas(repo, archivos) if archivos else {}}


def procesar(repo, buzon, tiempo=acciones.TIEMPO):
    """Atiende la petición del buzón, si la hay. Se retira antes de empezar: si se corta, no se repite."""
    ruta = os.path.join(buzon, "accion.json")
    peticion = publicacion.leer("accion.json", buzon)
    if os.path.lexists(ruta):
        os.unlink(ruta)
    accion, pid, hora = (peticion.get(k) for k in ("accion", "id", "hora"))
    if (not isinstance(pid, str) or not re.fullmatch(r"[0-9a-f]{32}", pid) or type(hora) is not int
            or not isinstance(accion, str) or accion not in (*acciones.ACCIONES, acciones.LISTA)):
        return None
    repo = config.EMPRESA = os.path.realpath(repo)
    try:
        if abs(time.time() - hora) > acciones.CADUCA:
            raise publicar.Fallo("La petición había caducado cuando el servidor la recibió. No se ha ejecutado nada.")
        anunciar(buzon)
        r = atender(repo, accion, peticion, tiempo)
    except publicar.Fallo as e:
        r = {"ok": False, "mensaje": acciones.sin_secretos(str(e))}
    except Exception as e:  # la interfaz siempre recibe respuesta
        r = {"ok": False, "mensaje": acciones.sin_secretos(f"Error inesperado ({type(e).__name__}: {str(e)[:150]}).")}
    resultado = {"id": pid, "accion": accion, "hora": int(time.time()), "salida": "", **r}
    publicacion.escribir("accion-resultado.json", resultado, buzon)
    return resultado
