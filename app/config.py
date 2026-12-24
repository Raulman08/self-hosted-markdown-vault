"""Configuración: rutas y red por variables de entorno (ver .env.example); nombres y botones, en config/ajustes.json."""
import json
import os

_BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

VAULT = os.environ.get("ATLAS_VAULT", "/vault")
APPS = os.environ.get("ATLAS_APPS", "/apps")
# Segundo espacio de notas: un repositorio git compartido (el nombre que se ve se elige en ajustes.json).
EMPRESA = os.environ.get("ATLAS_EMPRESA", "/empresa")
# Agentes y skills globales de Claude (solo esas dos carpetas, solo lectura).
CLAUDE = os.environ.get("ATLAS_CLAUDE", "/claude")
STATIC = os.environ.get("ATLAS_STATIC", os.path.join(_BASE, "static"))
# Ruta de la carpeta de apps TAL COMO aparece escrita en las notas (ruta del host).
APPS_PREFIX = os.environ.get("APPS_PREFIX", "").rstrip("/") or APPS
HOST = os.environ.get("ATLAS_LISTEN", "0.0.0.0")
PORT = int(os.environ.get("ATLAS_LISTEN_PORT", "8000"))
# Copias de la versión anterior de cada nota editada (fuera de la vault; no se sirve).
COPIAS = os.environ.get("ATLAS_COPIAS", "/copias")
# Buzón con el publicador del host: aquí se dejan las peticiones de commit y push (ver app/publicacion.py).
BUZON = os.environ.get("ATLAS_BUZON", "/buzon")
# Nombres de host aceptados en la cabecera Host, separados por comas. Vacío = cualquiera.
HOSTS = {h.strip().lower() for h in os.environ.get("ATLAS_HOSTS", "").split(",") if h.strip()}


def _ajustes():
    """config/ajustes.json (ver config/ajustes.example.json). Sin él, nombres por defecto y ningún botón.
    El contenedor lo recibe en solo lectura: quien decide qué se puede ejecutar es el host."""
    try:
        with open(os.path.join(_BASE, "config", "ajustes.json"), encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        return {}


AJUSTES = _ajustes()
