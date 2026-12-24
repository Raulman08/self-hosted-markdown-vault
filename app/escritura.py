"""Única puerta de escritura: editar y crear notas .md de las raíces de notas. No borra, mueve ni renombra."""
import datetime
import hashlib
import os
import re
import stat
import tempfile
import threading

from . import config, indice, seguridad

MAX_NOTA = indice.MAX_VISTA          # así lo guardado siempre se puede volver a ver entero
MAX_CUERPO = MAX_NOTA * 6 + 4096     # margen para el escapado JSON
_cerrojo = threading.Lock()
_BOM = b"\xef\xbb\xbf"


class Error(Exception):
    def __init__(self, codigo, mensaje, **extra):
        super().__init__(mensaje)
        self.codigo, self.datos = codigo, {"error": mensaje, **extra}


def version_de(datos):
    return hashlib.sha256(datos).hexdigest()


def ruta_editable(rel, raiz="vault"):
    """(ruta_real, partes) de una nota que se puede escribir, exista o no. Si no, lanza Error."""
    negado = Error(403, "Este archivo no se puede editar")
    if raiz not in indice.NOTAS or not isinstance(rel, str) or not rel or rel.startswith("/") or "\\" in rel or any(ord(c) < 32 for c in rel):
        raise negado
    partes = [p for p in rel.split("/") if p not in ("", ".")]
    if not partes or any(p.startswith(".") for p in partes):  # "..", .claude, .git, .obsidian...
        raise negado
    nombre = partes[-1].lower()
    if not nombre.endswith(".md") or nombre == "claude.md":
        raise negado
    try:
        base = os.path.realpath(indice.bases()[raiz])
        if not seguridad.permitido(raiz, base, partes, False):
            raise negado
        actual = base
        for i, parte in enumerate(partes):
            actual = os.path.join(actual, parte)
            try:
                modo = os.lstat(actual).st_mode
            except FileNotFoundError:
                if i < len(partes) - 1:
                    raise Error(404, "La carpeta no existe")
                break
            esperado = stat.S_ISDIR if i < len(partes) - 1 else stat.S_ISREG
            if not esperado(modo):  # incluye enlaces simbólicos
                raise negado
    except (UnicodeError, ValueError):
        raise negado
    except NotADirectoryError:
        raise negado
    except OSError:
        raise Error(400, "Nombre de archivo no válido")
    return actual, partes


def leer_nota(rel, raiz="vault"):
    """(texto, version) de una nota editable tal como está en disco, o None si no es editable."""
    try:
        real, _ = ruta_editable(rel, raiz)
        with open(real, "rb") as f:
            datos = f.read(MAX_NOTA + 1)
        if len(datos) > MAX_NOTA or b"\x00" in datos:
            return None
        return datos.decode("utf-8-sig"), version_de(datos)
    except (Error, OSError, UnicodeDecodeError):
        return None


def _con_saltos(contenido, anterior):
    """Repone los saltos (CRLF, LF o CR): los originales en las líneas sin tocar y el más usado en el resto."""
    saltos = re.findall(r"\r\n|\r|\n", anterior)
    if not any("\r" in s for s in saltos):
        return contenido.replace("\r\n", "\n")
    viejas, nuevas = (re.split(r"\r\n|\r|\n", t) for t in (anterior, contenido))
    ini = 0
    while ini < min(len(viejas), len(nuevas)) - 1 and viejas[ini] == nuevas[ini]:
        ini += 1
    fin = 0  # cuenta también la última línea, que no lleva salto
    while fin < min(len(viejas), len(nuevas)) - ini - 1 and viejas[-1 - fin] == nuevas[-1 - fin]:
        fin += 1
    comun = max(("\n", "\r\n", "\r"), key=saltos.count)
    hacen = len(nuevas) - 1
    cola = saltos[len(saltos) - fin:] if fin else []
    medio = hacen - ini - fin
    centro = saltos[ini:len(saltos) - fin] if len(viejas) == len(nuevas) else [comun] * medio
    return "".join(l + s for l, s in zip(nuevas, saltos[:ini] + centro + cola + [""]))


def _codificar(contenido, anterior=b""):
    """Bytes a guardar, conservando el BOM y el tipo de salto de línea del fichero anterior."""
    if not isinstance(contenido, str) or "\x00" in contenido:
        raise Error(400, "Contenido no válido")
    if anterior:
        contenido = _con_saltos(contenido, anterior.decode("utf-8-sig"))
    try:
        datos = contenido.encode("utf-8")
    except UnicodeEncodeError:
        raise Error(400, "Contenido no válido")
    if anterior.startswith(_BOM) and not datos.startswith(_BOM):
        datos = _BOM + datos
    if len(datos) > MAX_NOTA:
        raise Error(413, "La nota es demasiado grande")
    return datos


def fichero_temporal(carpeta, datos, modo):
    fd, ruta = tempfile.mkstemp(prefix=".atlas-", suffix=".tmp", dir=carpeta)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(datos)
            f.flush()
            os.fchmod(f.fileno(), modo)
            os.fsync(f.fileno())
    except BaseException:
        os.unlink(ruta)
        raise
    return ruta


def _copiar(partes, datos):
    """Guarda la versión anterior fuera de la vault. Si falla, no se sobrescribe."""
    marca = datetime.datetime.now().strftime("%Y%m%d-%H%M%S-%f")
    nombre = "__".join(partes)[:-3].encode()[-180:].decode("utf-8", "ignore")
    try:
        os.makedirs(config.COPIAS, exist_ok=True)
        with open(os.path.join(config.COPIAS, f"{marca}__{nombre}.md"), "xb") as f:
            f.write(datos)
            f.flush()
            os.fsync(f.fileno())
    except OSError:
        raise Error(500, "No se pudo guardar la copia de seguridad; la nota no se ha modificado")


def _hecho(codigo, real, datos, raiz):
    indice.olvidar(raiz)
    return codigo, {"version": version_de(datos), "mtime": int(os.stat(real).st_mtime)}


def guardar(rel, contenido, version, raiz="vault"):
    with _cerrojo:
        real, partes = ruta_editable(rel, raiz)
        try:
            st = os.stat(real)
            with open(real, "rb") as f:
                anterior = f.read(MAX_NOTA + 1)
        except FileNotFoundError:
            raise Error(404, "La nota no existe")
        if len(anterior) > MAX_NOTA or b"\x00" in anterior:
            raise Error(403, "Este archivo no se puede editar")
        try:
            anterior.decode("utf-8-sig")
        except UnicodeDecodeError:
            raise Error(403, "Este archivo no se puede editar")
        actual = version_de(anterior)
        if version != actual:
            raise Error(409, "La nota ha cambiado en disco desde que la abriste", version=actual)
        datos = _codificar(contenido, anterior)
        if datos != anterior:
            _copiar(partes if raiz == "vault" else [raiz] + partes, anterior)
            temporal = fichero_temporal(os.path.dirname(real), datos, stat.S_IMODE(st.st_mode))
            try:
                os.replace(temporal, real)
            except BaseException:
                os.unlink(temporal)
                raise
        return _hecho(200, real, datos, raiz)


def crear(rel, contenido, raiz="vault"):
    with _cerrojo:
        real, _ = ruta_editable(rel, raiz)
        datos = _codificar(contenido)
        if os.path.lexists(real):
            raise Error(409, "Ya existe una nota con ese nombre")
        try:
            temporal = fichero_temporal(os.path.dirname(real), datos, 0o664)
            try:
                os.link(temporal, real)  # atómico y nunca pisa uno existente
            finally:
                os.unlink(temporal)
        except FileExistsError:
            raise Error(409, "Ya existe una nota con ese nombre")
        return _hecho(201, real, datos, raiz)
