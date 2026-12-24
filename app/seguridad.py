"""Reglas de acceso: qué rutas se pueden ver y redacción de secretos.

Todo acceso al disco pasa por `resolver()` o por `permitido()`.
"""
import os
import re
import stat
from fnmatch import fnmatchcase

# Carpetas de dependencias, compilación, cachés y control de versiones.
CARPETAS_OCULTAS = {
    ".git", "node_modules", "__pycache__", ".venv", "venv", ".next", "build", "dist",
    ".build", "deriveddata", "target", ".obsidian", ".trash", ".cache", "cache", "caches",
    ".pytest_cache", ".mypy_cache", ".ruff_cache", ".parcel-cache", ".turbo", ".gradle",
    ".herramientas", ".secretos", ".ssh", ".gnupg", "coverage",
}
# Solo en apps: datos de ejecución y copias.
CARPETAS_OCULTAS_APPS = {"data", "data-dev", "backups", "copias", "local", "run", "descargas"}

SECRETOS = (
    ".env", ".env.*", "*.env", "*.env.*", "*.pem", "*.key", "*.p12", "*.pfx", "*.p8", "*.jks",
    "*.keystore", "*.pass", "*.mobileprovision", "*.kdbx", "id_rsa*", "id_ed25519*",
    "id_ecdsa*", "*.db", "*.db-*", "*.sqlite*", "*.log", ".netrc", ".npmrc", ".pypirc",
    ".htpasswd", "credentials*.json", "client_secret*.json", "secrets.json", "secrets.y*ml",
    "secrets.toml", "settings.local.json",
)
# Solo en apps: configuraciones con tokens, copias sueltas de ficheros, etc.
SECRETOS_APPS = (
    "config.json", "config.json.*", "*.bak", "*.bak-*", "*.bak.*", "*.orig",
    "docker-compose.override.yml", "adguardhome*", "*.jsonl", "*.jsonl.*",
)
EJEMPLOS = (".env.example", "*.env.example")
# Raíces con código o configuración ajena: filtros extra de nombres y contenido redactado.
REDACTADAS = {"apps", "claude"}
# Raíces que respetan los .gitignore, con el nivel de carpeta desde el que se leen.
CON_GITIGNORE = {"apps": 1, "empresa": 0}


class Denegado(Exception):
    """Ruta prohibida (403)."""


class NoExiste(Exception):
    """Ruta inexistente (404)."""


def nombre_oculto(nombre, es_dir, raiz):
    n = nombre.lower()
    if es_dir:
        if n in CARPETAS_OCULTAS or (raiz == "apps" and n in CARPETAS_OCULTAS_APPS):
            return True
    elif n == ".git":
        return True
    if any(fnmatchcase(n, p) for p in EJEMPLOS):
        return False
    if any(fnmatchcase(n, p) for p in SECRETOS):
        return True
    return raiz in REDACTADAS and any(fnmatchcase(n, p) for p in SECRETOS_APPS)


# ---------------------------------------------------------------- .gitignore

def _glob_a_regex(patron):
    i, n, out = 0, len(patron), []
    while i < n:
        c = patron[i]
        if patron.startswith("**/", i):
            out.append("(?:.*/)?")
            i += 3
            continue
        if patron.startswith("**", i):
            out.append(".*")
            i += 2
            continue
        if c == "*":
            out.append("[^/]*")
        elif c == "?":
            out.append("[^/]")
        elif c == "[" and patron.find("]", i + 2) > 0:
            j = patron.find("]", i + 2)
            cuerpo = patron[i + 1:j].replace("\\", "\\\\")
            if cuerpo.startswith("!"):
                cuerpo = "^" + cuerpo[1:]
            out.append("[" + cuerpo + "]")
            i = j
        elif c == "\\" and i + 1 < n:
            i += 1
            out.append(re.escape(patron[i]))
        else:
            out.append(re.escape(c))
        i += 1
    return "".join(out)


def compilar_gitignore(texto):
    """Lista de (negado, solo_dir, regex) en el orden del fichero."""
    reglas = []
    for linea in texto.splitlines():
        linea = linea.rstrip()
        if not linea or linea.startswith("#"):
            continue
        negado = linea.startswith("!")
        if negado:
            linea = linea[1:]
        solo_dir = linea.endswith("/")
        linea = linea.rstrip("/")
        anclado = "/" in linea
        linea = linea.lstrip("/")
        if not linea:
            continue
        prefijo = "" if anclado else "(?:.*/)?"
        try:
            reglas.append((negado, solo_dir, re.compile(prefijo + _glob_a_regex(linea) + r"\Z")))
        except re.error:
            continue
    return reglas


_cache_gi = {}


def _reglas_de(carpeta):
    ruta = os.path.join(carpeta, ".gitignore")
    try:
        st = os.stat(ruta)
        if not stat.S_ISREG(st.st_mode):
            return []
        clave = (st.st_mtime_ns, st.st_size)
        previo = _cache_gi.get(ruta)
        if previo and previo[0] == clave:
            return previo[1]
        with open(ruta, encoding="utf-8", errors="replace") as f:
            reglas = compilar_gitignore(f.read())
        _cache_gi[ruta] = (clave, reglas)
        return reglas
    except OSError:
        return []


def ignorado_por_git(raiz, base, partes, es_dir):
    """¿El último elemento de `partes` está ignorado por los .gitignore de su app o repositorio?
    Solo mira el último nivel: los ancestros se comprueban uno a uno en `permitido`."""
    resultado = False
    for nivel in range(CON_GITIGNORE.get(raiz, len(partes)), len(partes)):
        rel = "/".join(partes[nivel:])
        for negado, solo_dir, rx in _reglas_de(os.path.join(base, *partes[:nivel])):
            if (es_dir or not solo_dir) and rx.match(rel):
                resultado = not negado
    return resultado


def permitido(raiz, base, partes, es_dir):
    """Comprueba todos los niveles de una ruta relativa ya partida."""
    for i, nombre in enumerate(partes):
        dir_aqui = es_dir or i < len(partes) - 1
        if nombre_oculto(nombre, dir_aqui, raiz):
            return False
        if ignorado_por_git(raiz, base, partes[: i + 1], dir_aqui):
            return False
    return True


def resolver(raiz, base, rel):
    """Devuelve (ruta_real, stat) o lanza Denegado / NoExiste."""
    if "\x00" in rel or "\\" in rel or rel.startswith("/"):
        raise Denegado()
    partes = [p for p in rel.split("/") if p not in ("", ".")]
    if ".." in partes:
        raise Denegado()
    base_real = os.path.realpath(base)
    real = os.path.realpath(os.path.join(base_real, *partes))
    if real != base_real and not real.startswith(base_real + os.sep):
        raise Denegado()
    try:
        st = os.stat(real)
    except PermissionError:
        raise Denegado()
    except (OSError, ValueError):
        # Aun sin existir, un nombre prohibido responde 403 (no revela nada).
        if partes and not permitido(raiz, base_real, partes, False):
            raise Denegado()
        raise NoExiste()
    es_dir = stat.S_ISDIR(st.st_mode)
    if not es_dir and not stat.S_ISREG(st.st_mode):
        raise Denegado()  # sockets, FIFOs, dispositivos
    partes_reales = [] if real == base_real else os.path.relpath(real, base_real).split(os.sep)
    # Se valida la ruta pedida y el destino real (enlaces simbólicos).
    for p in (partes, partes_reales):
        if p and not permitido(raiz, base_real, p, es_dir):
            raise Denegado()
    return real, st


# ---------------------------------------------------------------- redacción

TAPADO = "«REDACTADO»"

_CONOCIDOS = re.compile(
    r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|\Z)"
    r"|\bsk-(?=[A-Za-z_-]*\d)[A-Za-z0-9_-]{16,}"
    r"|\bgh[pousr]_[A-Za-z0-9]{20,}"
    r"|\bgithub_pat_[A-Za-z0-9_]{30,}"
    r"|\b(?:bot)?\d{8,10}:AA[A-Za-z0-9_-]{30,}"
    r"|\bAKIA[0-9A-Z]{16}\b"
    r"|\bAIza[0-9A-Za-z_-]{35}"
    r"|\bGOCSPX-[A-Za-z0-9_-]{20,}"
    r"|\bya29\.[A-Za-z0-9_-]{30,}"
    r"|\btskey-[A-Za-z0-9-]{10,}"
    r"|\bxox[abprs]-[A-Za-z0-9-]{10,}"
    r"|\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}"
    r"|https://(?:ptb\.|canary\.)?discord(?:app)?\.com/api/webhooks/\S+"
    r"|(?<=://)[^/\s:@'\"$<{]{1,64}:[^/\s@'\"$<{]{3,}(?=@)"
)

_CLAVE = (r"(?:token|secret|passw(?:or)?d|passwd|contrase(?:ñ|n)a|api[_-]?key|private[_-]?key"
          r"|access[_-]?key|authorization|pin[_-]?hash|password[_-]?hash|cookie|webhook|_pass|_pwd|_key)"
          r"[\w.-]*")
# clave = "valor"  /  "clave": "valor"  /  clave: 'valor'
_ENTRE_COMILLAS = re.compile(
    r"(?i)(" + _CLAVE + r"[\"']?\]?[ \t]*(?::[ \t]*[\w\[\] |]{0,30}=|=>|:=|[:=]|,)[ \t]*[furb]?([\"'`]))"
    r"((?:(?!\2)[^\n\\]|\\.){6,})(?=\2)")
# CLAVE=valor  /  clave: valor  (env, yaml, ini, shell) sin comillas
_SUELTO = re.compile(
    r"(?im)^([ \t]*(?:[-#][ \t]*)?(?:export[ \t]+|set[ \t]+|Environment=)?[\"']?[\w.-]*?" + _CLAVE +
    r"[ \t]*[:=][ \t]*)([^\s\"'`()\[\]{}<>$#,;]{8,})(?=[ \t]*(?:#.*)?$)")
_EN_URL = re.compile(r"(?i)([?&](?:token|key|api_?key|secret|password|auth)=)([A-Za-z0-9._~+/%-]{8,})")
_BEARER = re.compile(r"(\b(?:Bearer|Basic) )((?=[A-Za-z._~+/=-]*\d)[A-Za-z0-9._~+/=-]{16,})")

_EJEMPLO = re.compile(r"(?i)^(?:\$|<|\{|%|\*+$|x{4,}|\.{3}|change[_-]?me|cambia|example|ejemplo|your[_-]|tu[_-]|"
                      r"pon[_-]|redacted|«)")


def _parece_secreto(valor):
    if _EJEMPLO.match(valor) or " " in valor or "${" in valor:
        return False
    # Nombres de campo, rutas o identificadores ("admin_token", "current-password", "/api/x").
    if re.fullmatch(r"[\^~<>=v ]*\d+(?:\.[\dx*]+)+[\w.+-]*|[\W_]+|"  # versiones y puntuación
                    r"[a-z][a-z0-9]{0,11}(?:[_.:-][a-z][a-z0-9]{0,11})+|[A-Z]+(?:_[A-Z]+)+|/[\w./-]*|https?://[^@?]*", valor):
        return False
    return True


_PISTA = re.compile(r"token|secret|passw|contrase|api[_-]?key|private|access|authorization|hash|cookie|webhook|_pass|_pwd|_key")


def _comillas(m):
    valor = m.group(3)
    # Tras una coma (get("TOKEN", "x"), o listas de nombres) solo se tapa si lleva cifras.
    if m.group(1)[:-1].rstrip(" furbFURB").endswith(",") and not any(c.isdigit() for c in valor):
        return m.group(0)
    return m.group(1) + TAPADO if _parece_secreto(valor) else m.group(0)


def _suelto(m):
    v = m.group(2)
    # En código, `token = otraVariable.campo` no es un literal.
    literal = any(c.isdigit() for c in v) or (len(v) >= 16 and re.search("[a-z]", v) and re.search("[A-Z]", v)
                                              and "." not in v)
    if not literal or not _parece_secreto(v) or re.match(r"[A-Za-z_]\w*\.[A-Za-z_]", v):
        return m.group(0)
    return m.group(1) + TAPADO


def redactar(texto):
    texto = _CONOCIDOS.sub(lambda m: TAPADO + "\n" * m.group(0).count("\n"), texto)
    if _PISTA.search(texto.lower()):  # filtro barato: la mayoría de ficheros no nombra claves
        texto = _ENTRE_COMILLAS.sub(_comillas, texto)
        texto = _SUELTO.sub(_suelto, texto)
    texto = _EN_URL.sub(lambda m: m.group(1) + TAPADO, texto)
    return _BEARER.sub(lambda m: m.group(1) + TAPADO, texto)
