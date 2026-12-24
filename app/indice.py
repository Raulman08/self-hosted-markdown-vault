"""Lectura en tiempo real de las raíces: árbol, ficheros, wikilinks, búsqueda y portada.

No copia nada: cachea en memoria el texto de cada fichero según (mtime, tamaño).
"""
import os
import posixpath
import re
import stat
import threading
import time
import unicodedata
from urllib.parse import unquote

from . import config, seguridad

MAX_VISTA = 1_000_000      # bytes que se devuelven en /api/file
MAX_INDICE = 600_000       # ficheros mayores no se buscan por contenido
TTL_LISTADO = 2.0

EXT_MARKDOWN = {"md", "markdown", "mdx"}
EXT_IMAGEN = {"png", "jpg", "jpeg", "gif", "webp", "svg", "ico", "bmp", "avif"}
EXT_BINARIA = {"pdf", "zip", "gz", "tgz", "xz", "7z", "rar", "mp3", "mp4", "wav", "ogg", "m4a", "mov",
               "webm", "woff", "woff2", "ttf", "otf", "eot", "exe", "dll", "so", "dylib", "bin", "apk",
               "ipa", "dmg", "deb", "onnx", "pyc", "class", "jar", "xlsx", "docx", "pptx", "heic", "icns"}
SIN_BUSQUEDA = {"package-lock.json", "cargo.lock", "yarn.lock", "pnpm-lock.yaml"}
ESTADOS = "🟢🟡🔵⚫"

_WIKILINK = re.compile(r"\[\[([^\[\]\n]+?)\]\]")
_MD_LINK = re.compile(r"\]\(\s*<?([^)>\s]+?\.md)(?:#[^)>]*)?>?\s*\)")
_CODIGO = re.compile(r"^(```|~~~)[\s\S]*?^\1[^\n]*$|`[^`\n]*`", re.M)
_BLOQUE = re.compile(r"^(```|~~~)[\s\S]*?^\1[^\n]*$", re.M)
_MARCAS = re.compile(r"[\u0300-\u036f]")


# Raíces de notas (editables) y raíces que forman cada espacio, por orden de importancia.
NOTAS = ("vault", "empresa")
ESPACIOS = {"personal": ("vault", "claude", "apps"), "empresa": ("empresa",)}


def bases():
    return {"vault": config.VAULT, "apps": config.APPS, "empresa": config.EMPRESA, "claude": config.CLAUDE}


def normalizar(s):
    if s.isascii():
        return s.lower()
    return _MARCAS.sub("", unicodedata.normalize("NFD", s)).casefold()


def extension(nombre):
    return os.path.splitext(nombre)[1][1:].lower()


# ---------------------------------------------------------------- listado

_listados = {}
_cerrojo = threading.Lock()


def _explorar(raiz, base_real, real, partes, nombre, vistos):
    try:
        st = os.stat(real)
    except OSError:
        return None
    nodo = {"name": nombre, "path": "/".join(partes), "type": "dir", "ext": "", "size": 0,
            "mtime": int(st.st_mtime), "children": []}
    try:
        entradas = list(os.scandir(real))
    except OSError:
        return nodo  # sin permisos (p. ej. carpetas de root)
    for e in entradas:
        sub = partes + [e.name]
        try:
            enlace = e.is_symlink()
            es_dir = e.is_dir()
            if seguridad.nombre_oculto(e.name, es_dir, raiz):
                continue
            if seguridad.ignorado_por_git(raiz, base_real, sub, es_dir):
                continue
            if enlace:
                # Los enlaces a carpetas no se recorren; a ficheros, solo si el destino es legal.
                if es_dir:
                    continue
                seguridad.resolver(raiz, base_real, "/".join(sub))
            if es_dir:
                hijo = _explorar(raiz, base_real, e.path, sub, e.name, vistos)
                if hijo is None:
                    continue
            else:
                s = e.stat()
                if not stat.S_ISREG(s.st_mode):
                    continue
                hijo = {"name": e.name, "path": "/".join(sub), "type": "file", "ext": extension(e.name),
                        "size": s.st_size, "mtime": int(s.st_mtime)}
                vistos.append((hijo["path"], s.st_mtime_ns, s.st_size))
        except (OSError, UnicodeError, seguridad.Denegado, seguridad.NoExiste):
            continue
        nodo["children"].append(hijo)
        nodo["size"] += hijo["size"]
    nodo["children"].sort(key=lambda h: (h["type"] != "dir", h["name"].lower()))
    return nodo


class Listado:
    def __init__(self, raiz):
        base_real = os.path.realpath(bases()[raiz])
        ficheros = []
        self.raiz = raiz
        self.base = base_real
        self.arbol = _explorar(raiz, base_real, base_real, [], os.path.basename(base_real) or raiz, ficheros) or {
            "name": raiz, "path": "", "type": "dir", "ext": "", "size": 0, "mtime": 0, "children": []}
        self.arbol["name"] = raiz
        self.ficheros = {p: (m, s) for p, m, s in ficheros}
        self.hecho = time.monotonic()
        self._nombres = None
        self._enlaces_inversos = None


def olvidar(raiz):
    with _cerrojo:
        _listados.pop((raiz, bases()[raiz]), None)


def listado(raiz):
    clave = (raiz, bases()[raiz])
    with _cerrojo:
        actual = _listados.get(clave)
        if actual is None or time.monotonic() - actual.hecho > TTL_LISTADO:
            actual = _listados[clave] = Listado(raiz)
        return actual


# ---------------------------------------------------------------- texto

_textos = {}


def leer_texto(raiz, ruta_real, limite=MAX_VISTA):
    """(texto o None si es binario, truncado). En apps y claude el texto sale ya redactado."""
    with open(ruta_real, "rb") as f:
        datos = f.read(limite + 1)
    truncado = len(datos) > limite
    datos = datos[:limite]
    if b"\x00" in datos:
        return None, False
    try:
        texto = datos.decode("utf-8-sig")
    except UnicodeDecodeError as e:
        if not (truncado and e.start >= len(datos) - 4):
            return None, False
        texto = datos[: e.start].decode("utf-8-sig", "replace")
    if raiz in seguridad.REDACTADAS:
        texto = seguridad.redactar(texto)
    return texto, truncado


def documento(lst, ruta):
    """Texto cacheado de un fichero del listado (para índice de búsqueda y enlaces)."""
    firma = lst.ficheros.get(ruta)
    if firma is None:
        return None
    ext = extension(ruta)
    if ext in EXT_BINARIA or (ext in EXT_IMAGEN and ext != "svg") or firma[1] > MAX_INDICE:
        return None
    clave = (lst.base, ruta)
    previo = _textos.get(clave)
    if previo and previo[0] == firma:
        return previo[1]
    try:
        real, _ = seguridad.resolver(lst.raiz, lst.base, ruta)
        texto, _ = leer_texto(lst.raiz, real, MAX_INDICE)
    except (OSError, seguridad.Denegado, seguridad.NoExiste):
        return None
    doc = None
    if texto is not None:
        nombre = posixpath.basename(ruta)
        titulo = nombre
        enlaces, md = [], []
        if ext in EXT_MARKDOWN:
            sin_codigo = _CODIGO.sub("", texto)
            m = re.search(r"^#[ \t]+(.+?)[ \t#]*$", sin_codigo, re.M)
            titulo = _plano(m.group(1)) if m else os.path.splitext(nombre)[0]
            enlaces = _WIKILINK.findall(sin_codigo)
            md = _MD_LINK.findall(sin_codigo)
        doc = {"texto": texto, "norm": normalizar(texto), "titulo": titulo, "enlaces": enlaces, "md": md}
    _textos[clave] = (firma, doc)
    return doc


def titulo_de(lst, ruta):
    d = documento(lst, ruta)
    return d["titulo"] if d else posixpath.basename(ruta)


# ---------------------------------------------------------------- wikilinks

def _nombres(lst):
    if lst._nombres is None:
        indice = {}
        for p in lst.ficheros:
            base = posixpath.basename(p).lower()
            indice.setdefault(base, []).append(p)
        lst._nombres = indice
    return lst._nombres


def destino_wikilink(interior):
    """'ruta/Nota#ancla|alias' -> 'ruta/Nota'."""
    t = interior.replace("\\|", "|").split("|", 1)[0]
    return t.split("#", 1)[0].split("^", 1)[0].strip().rstrip("\\").strip("/")


def resolver_nombre(lst, destino, desde):
    """Ruta del fichero al que apunta `destino` visto desde el fichero `desde`, o None."""
    if not destino:
        return desde
    d = destino.lower()
    carpeta = posixpath.dirname(desde)
    candidatos = [d] if extension(d) in EXT_MARKDOWN | EXT_IMAGEN | {"pdf"} else [d + ".md", d]
    nombres = _nombres(lst)
    for c in candidatos:
        posibles = nombres.get(posixpath.basename(c), [])
        if not posibles:
            continue
        relativa = posixpath.normpath(posixpath.join(carpeta, c)).lower()
        if "/" in c:
            for exacto in (c, relativa):
                for p in posibles:
                    if p.lower() == exacto:
                        return p
            sufijo = [p for p in posibles if p.lower().endswith("/" + c)]
        else:
            sufijo = posibles
        if sufijo:
            return min(sufijo, key=lambda p: (posixpath.dirname(p) != carpeta, p.count("/"), len(p), p))
    return None


def mapa_enlaces(raiz, ruta, texto):
    lst = listado(raiz)
    boveda = None if raiz in NOTAS else listado("vault")  # cada espacio de notas se basta solo
    enlaces = {}
    for interior in dict.fromkeys(_WIKILINK.findall(texto)):
        destino = destino_wikilink(interior)
        hallado = resolver_nombre(lst, destino, ruta)
        valor = {"root": raiz, "path": hallado} if hallado else None
        if valor is None and boveda:
            hallado = resolver_nombre(boveda, destino, "")
            valor = {"root": "vault", "path": hallado} if hallado else None
        enlaces[interior] = valor
        enlaces.setdefault(interior.replace("\\|", "|"), valor)
    return enlaces


def _inversos(lst):
    if lst._enlaces_inversos is None:
        inv = {}
        for p in sorted(lst.ficheros):
            if extension(p) not in EXT_MARKDOWN:
                continue
            d = documento(lst, p)
            if not d:
                continue
            destinos = {resolver_nombre(lst, destino_wikilink(i), p) for i in d["enlaces"]}
            for m in d["md"]:
                m = unquote(m)
                if "://" not in m:
                    r = posixpath.normpath(posixpath.join(posixpath.dirname(p), m))
                    if r in lst.ficheros:
                        destinos.add(r)
            for destino in destinos - {None, p}:
                inv.setdefault(destino, []).append(p)
        lst._enlaces_inversos = inv
    return lst._enlaces_inversos


def backlinks(raiz, ruta):
    lst = listado(raiz)
    return [{"root": raiz, "path": p, "title": titulo_de(lst, p)} for p in _inversos(lst).get(ruta, [])]


# ---------------------------------------------------------------- proyectos

def _plano(s):
    s = _WIKILINK.sub(lambda m: (m.group(1).replace("\\|", "|").split("|")[-1]).split("/")[-1], s)
    s = re.sub(r"!?\[([^\]]*)\]\([^)]*\)", r"\1", s)
    s = re.sub(r"(\*\*|__|\*|`|~~)", "", s)
    return " ".join(s.split())


def _clave_nombre(s):
    return re.sub(r"[^a-z0-9]", "", normalizar(s))


def _resumen(texto):
    parrafo = []
    for linea in _BLOQUE.sub("", texto).splitlines():
        l = linea.strip()
        if parrafo:
            if not l or l.startswith(("#", "|", "-", ">", "*", "```")):
                break
            parrafo.append(l)
            continue
        l = l.lstrip("> ").strip()
        if (not l or l.startswith(("#", "|", "---", "![", "<", "- ", "* ", "[!")) or re.match(r"\d+\. ", l)):
            continue
        parrafo.append(l)
    s = _plano(" ".join(parrafo)).lstrip(ESTADOS + " ")
    return s if len(s) <= 220 else s[:217].rsplit(" ", 1)[0] + "…"


def _estado(texto, ruta, estados):
    """El primer círculo de color del README o, si no lo lleva, el de su fila en la nota de estados."""
    for linea in texto.splitlines()[:30]:
        for c in linea:
            if c in ESTADOS:
                return c
    sin_ext = ruta[:-3]
    for linea in estados.splitlines():
        if linea.startswith("|") and sin_ext in linea:
            for c in linea:
                if c in ESTADOS:
                    return c
    return None


def apps_existentes():
    return [h["name"] for h in listado("apps").arbol["children"] if h["type"] == "dir"]


def app_de(texto, nombre_proyecto, existentes):
    """Carpeta de apps mencionada en el README: la de nombre parecido o la más citada."""
    rx = re.compile(re.escape(config.APPS_PREFIX) + r"/([A-Za-z0-9_.-]+)")
    cuenta = {}
    for m in rx.finditer(texto):
        n = m.group(1).rstrip(".")
        if n in existentes:
            cuenta[n] = cuenta.get(n, 0) + 1
    if not cuenta:
        return None
    clave = _clave_nombre(nombre_proyecto)
    for n in cuenta:
        if _clave_nombre(n) == clave:
            return n
    return max(cuenta, key=cuenta.get)


def proyectos():
    lst = listado("vault")
    existentes = set(apps_existentes())
    carpeta_proyectos = config.AJUSTES.get("carpeta_proyectos", "02_Proyectos")
    estados = (documento(lst, config.AJUSTES.get("nota_estados", "")) or {}).get("texto", "")
    salida = []
    for p in sorted(lst.ficheros):
        partes = p.split("/")
        # <carpeta_proyectos>/<Categoria>/<Proyecto>[/...]/README.md
        if len(partes) < 4 or partes[0] != carpeta_proyectos or partes[-1].lower() != "readme.md":
            continue
        d = documento(lst, p)
        if not d:
            continue
        # Los README anidados solo cuentan si son un proyecto (etiqueta o estado), no un anexo.
        estado = _estado(d["texto"], p, estados)
        if len(partes) > 4 and not estado and "#proyecto" not in d["texto"][:200]:
            continue
        carpeta = partes[-2]
        salida.append({"name": carpeta.replace("_", " "), "category": partes[1].replace("_", " "), "path": p,
                       "status": estado, "summary": _resumen(d["texto"]),
                       "app": app_de(d["texto"], carpeta, existentes)})
    return salida


def relacionados(raiz, ruta):
    partes = ruta.split("/")
    if raiz == "vault":
        if partes[-1].lower() != "readme.md" or len(partes) < 2:
            return []
        lst = listado("vault")
        d = documento(lst, ruta)
        app = d and app_de(d["texto"], partes[-2], set(apps_existentes()))
        return [{"root": "apps", "path": app, "title": app}] if app else []
    if raiz != "apps" or len(partes) < 2:
        return []
    app = partes[0]
    hallados = [p for p in proyectos() if p["app"] == app]
    hallados.sort(key=lambda p: _clave_nombre(p["path"].split("/")[-2]) != _clave_nombre(app))
    boveda = listado("vault")
    return [{"root": "vault", "path": p["path"], "title": titulo_de(boveda, p["path"])} for p in hallados[:5]]


# ---------------------------------------------------------------- API

def arbol(raiz):
    return listado(raiz).arbol


def fichero(raiz, rel):
    real, st = seguridad.resolver(raiz, bases()[raiz], rel)
    if stat.S_ISDIR(st.st_mode):
        raise seguridad.NoExiste()
    ruta = "/".join(p for p in rel.split("/") if p not in ("", "."))
    nombre = posixpath.basename(ruta)
    ext = extension(nombre)
    contenido, truncado = None, False
    if ext in EXT_IMAGEN:
        tipo = "image"
        if ext == "svg":
            contenido, truncado = leer_texto(raiz, real)
    elif ext in EXT_BINARIA:
        tipo = "binary"
    else:
        contenido, truncado = leer_texto(raiz, real)
        tipo = "binary" if contenido is None else "markdown" if ext in EXT_MARKDOWN else "code"
    # Contenido y versión salen de la misma lectura: así no se puede pisar un cambio ajeno.
    version = None
    if raiz in NOTAS and tipo == "markdown" and not truncado:
        from . import escritura
        nota = escritura.leer_nota(rel, raiz)
        if nota:
            contenido, version = nota
    md = tipo == "markdown"
    return {"path": ruta, "name": nombre, "ext": ext, "kind": tipo, "size": st.st_size, "mtime": int(st.st_mtime),
            "content": contenido, "truncated": truncado, "editable": version is not None, "version": version,
            "links": mapa_enlaces(raiz, ruta, contenido) if md else {},
            "backlinks": backlinks(raiz, ruta), "related": relacionados(raiz, ruta)}


def _trozo(doc, posicion):
    linea = doc["norm"].count("\n", 0, posicion)
    inicio_linea = doc["norm"].rfind("\n", 0, posicion) + 1
    original = doc["texto"].split("\n")[linea]
    col = posicion - inicio_linea
    desde = max(0, col - 60)
    s = original[desde:desde + 180].strip()
    return linea + 1, ("…" if desde else "") + s + ("…" if len(original) > desde + 180 else "")


def buscar(q, limite=50, espacio="personal"):
    consulta = normalizar(q.strip())
    if len(consulta) < 2:
        return []
    terminos = consulta.split()
    grupos = {"title": [], "path": [], "content": []}
    for raiz in ESPACIOS[espacio]:
        lst = listado(raiz)
        for p in lst.ficheros:
            d = documento(lst, p)
            titulo = d["titulo"] if d else posixpath.basename(p)
            r = {"root": raiz, "path": p, "title": titulo, "match": "", "line": None, "snippet": ""}
            nt = normalizar(titulo)
            np_ = normalizar(p)
            if all(t in nt for t in terminos):
                r["match"] = "title"
            elif all(t in np_ for t in terminos):
                r["match"] = "path"
            elif d and posixpath.basename(p).lower() not in SIN_BUSQUEDA:
                pos = d["norm"].find(consulta)
                if pos < 0 and len(terminos) > 1 and all(t in d["norm"] for t in terminos):
                    pos = d["norm"].find(max(terminos, key=len))
                if pos < 0:
                    continue
                r["match"] = "content"
                r["line"], r["snippet"] = _trozo(d, pos)
            else:
                continue
            grupos[r["match"]].append(r)
    orden = lambda r: (ESPACIOS[espacio].index(r["root"]), extension(r["path"]) not in EXT_MARKDOWN, r["path"].count("/"), r["path"])
    return [r for g in ("title", "path", "content") for r in sorted(grupos[g], key=orden)][:limite]


def portada(espacio="personal"):
    boveda = listado(ESPACIOS[espacio][0])
    secciones = []
    for h in boveda.arbol["children"]:
        if h["type"] == "dir" and not h["name"].startswith("."):
            pref = h["path"] + "/"
            secciones.append({"name": h["name"], "path": h["path"],
                              "count": sum(1 for p in boveda.ficheros
                                           if p.startswith(pref) and extension(p) in EXT_MARKDOWN)})
    recientes = []
    for raiz in ESPACIOS[espacio]:
        if raiz == "claude":  # llegan de fuera: no son cambios propios
            continue
        lst = listado(raiz)
        textos = [(m, p) for p, (m, _) in lst.ficheros.items()
                  if extension(p) not in EXT_BINARIA | EXT_IMAGEN and posixpath.basename(p).lower() not in SIN_BUSQUEDA]
        for m, p in sorted(textos, reverse=True)[:15]:
            recientes.append({"root": raiz, "path": p, "title": titulo_de(lst, p), "mtime": int(m / 1e9)})
    recientes.sort(key=lambda r: r["mtime"], reverse=True)
    return {"sections": secciones, "projects": proyectos() if espacio == "personal" else [], "recent": recientes[:20]}
