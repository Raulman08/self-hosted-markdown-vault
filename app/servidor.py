"""Servidor HTTP de Atlas: lectura (GET/HEAD) y edición de notas (PUT/POST /api/file) y peticiones al host (POST /api/publicar y /api/acciones)."""
import gzip
import json
import mimetypes
import os
import stat
import sys
import threading
import traceback
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlsplit

from . import acciones, config, escritura, indice, publicacion, seguridad

CSP = ("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; "
       "font-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'")
CSP_SANDBOX = "sandbox; default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'"
TIPOS = {".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml",
         ".json": "application/json", ".webmanifest": "application/manifest+json", ".woff2": "font/woff2",
         ".html": "text/html", ".wasm": "application/wasm", ".webp": "image/webp", ".avif": "image/avif"}
MAX_RAW = 30_000_000


def tipo_de(ruta):
    ext = os.path.splitext(ruta)[1].lower()
    return TIPOS.get(ext) or mimetypes.guess_type(ruta)[0] or "application/octet-stream"


def ajustes_web():
    """Módulo con los nombres y botones de config/ajustes.json que necesita la interfaz."""
    a = config.AJUSTES
    datos = {"espacios": {"personal": "Personal", "empresa": "Equipo", **a.get("espacios", {})},
             "diario": a.get("carpeta_diario", ""), **{k: a.get(k, {}) for k in ("nombres", "acentos", "iconos")},
             "acciones": [{k: v for k, v in x.items() if k != "script"} for x in acciones.ACCIONES.values()]}
    return "export default " + json.dumps(datos, ensure_ascii=True) + ";\n"


class Manejador(BaseHTTPRequestHandler):
    server_version = "Atlas"
    sys_version = ""
    protocol_version = "HTTP/1.1"
    timeout = 30

    def log_message(self, *args):
        pass

    def enviar(self, codigo, cuerpo, tipo, csp=CSP, cache="no-store", extra=None):
        comprimible = tipo.startswith("text/") or tipo.split(";")[0] in (
            "application/json", "image/svg+xml", "application/manifest+json")
        cabeceras = {"Content-Type": tipo + ("; charset=utf-8" if comprimible else ""),
                     "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY",
                     "Content-Security-Policy": csp, "Referrer-Policy": "no-referrer",
                     "Cross-Origin-Resource-Policy": "same-origin", "Cache-Control": cache}
        if comprimible:
            cabeceras["Vary"] = "Accept-Encoding"
            if len(cuerpo) > 1024 and "gzip" in self.headers.get("Accept-Encoding", ""):
                cuerpo = gzip.compress(cuerpo, 5)
                cabeceras["Content-Encoding"] = "gzip"
        cabeceras.update(extra or {})
        self.send_response(codigo)
        for k, v in cabeceras.items():
            self.send_header(k, v)
        self.send_header("Content-Length", str(len(cuerpo)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(cuerpo)

    def json(self, datos, codigo=200):
        self.enviar(codigo, json.dumps(datos, ensure_ascii=False, separators=(",", ":")).encode("utf-8", "replace"),
                    "application/json")

    def host_valido(self):
        if not config.HOSTS:
            return True
        try:
            return urlsplit("//" + self.headers.get("Host", "")).hostname in config.HOSTS
        except ValueError:
            return False

    def mismo_origen(self):
        """Sin Origin (no es un navegador) o con el mismo host y puerto que la cabecera Host."""
        origen = self.headers.get("Origin")
        if origen is None:
            return True
        try:
            o = urlsplit(origen)
            h = urlsplit("//" + self.headers.get("Host", ""))
            defecto = {"http": 80, "https": 443}[o.scheme]
            return bool(o.hostname) and o.hostname == h.hostname and (o.port or defecto) == (h.port or defecto)
        except (ValueError, KeyError):
            return False

    def escribir(self):
        self.close_connection = True  # el cuerpo puede quedar sin leer si se rechaza
        try:
            punto = urlsplit(self.path).path
            if punto != "/api/file" and (punto not in ("/api/publicar", "/api/acciones") or self.command != "POST"):
                return self.no_permitido()
            if not self.host_valido():
                raise escritura.Error(403, "Host no permitido")
            if self.headers.get("X-Atlas-Edit") != "1":
                raise escritura.Error(403, "Falta la cabecera de edición")
            if not self.mismo_origen():
                raise escritura.Error(403, "Origen no permitido")
            if self.headers.get("Content-Type", "").split(";")[0].strip().lower() != "application/json":
                raise escritura.Error(415, "El contenido debe ser JSON")
            longitud = self.headers.get("Content-Length", "")
            if self.headers.get("Transfer-Encoding") or not (longitud.isascii() and longitud.isdigit()):
                raise escritura.Error(411, "Falta el tamaño de la petición")
            if int(longitud) > escritura.MAX_CUERPO:
                raise escritura.Error(413, "La nota es demasiado grande")
            try:
                datos = json.loads(self.rfile.read(int(longitud)).decode("utf-8"))
                if punto == "/api/file":
                    raiz, ruta, contenido = datos["root"], datos["path"], datos["content"]
            except (ValueError, KeyError, TypeError, RecursionError):
                raise escritura.Error(400, "Petición no válida")
            if punto == "/api/acciones":
                return self.json(acciones.pedir(datos), 202)
            if punto == "/api/publicar":
                if acciones.en_curso():
                    raise escritura.Error(409, "Ya hay otra operación en marcha")
                return self.json(publicacion.pedir(), 202)
            if raiz not in indice.NOTAS:
                raise escritura.Error(403, "Solo se pueden editar notas")
            if self.command == "PUT":
                codigo, respuesta = escritura.guardar(ruta, contenido, datos.get("version"), raiz)
            else:
                codigo, respuesta = escritura.crear(ruta, contenido, raiz)
            if raiz == publicacion.RAIZ and respuesta["version"] != datos.get("version"):
                publicacion.anotar(ruta, respuesta["version"])
            self.json(respuesta, codigo)
        except escritura.Error as e:
            self.json(e.datos, e.codigo)
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            pass
        except OSError:
            traceback.print_exc(file=sys.stderr)
            self.json({"error": "No se pudo escribir el archivo"}, 500)
        except Exception:
            traceback.print_exc(file=sys.stderr)
            self.json({"error": "Error interno"}, 500)

    do_PUT = do_POST = escribir

    def do_GET(self):
        try:
            if not self.host_valido():
                return self.json({"error": "Host no permitido"}, 403)
            url = urlsplit(self.path)
            ruta = unquote(url.path)
            if ruta == "/api" or ruta.startswith("/api/"):
                self.api(ruta, {k: v[0] for k, v in parse_qs(url.query, keep_blank_values=True).items()})
            else:
                self.estatico(ruta)
        except seguridad.Denegado:
            self.json({"error": "prohibido"}, 403)
        except seguridad.NoExiste:
            self.json({"error": "no encontrado"}, 404)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except PermissionError:
            self.json({"error": "prohibido"}, 403)
        except Exception:
            traceback.print_exc(file=sys.stderr)
            self.json({"error": "error interno"}, 500)

    do_HEAD = do_GET

    def no_permitido(self):
        self.close_connection = True
        self.enviar(HTTPStatus.METHOD_NOT_ALLOWED, b"", "text/plain", extra={"Allow": "GET, HEAD, PUT, POST",
                                                                            "Connection": "close"})

    do_PATCH = do_DELETE = do_OPTIONS = no_permitido

    def api(self, ruta, q):
        if ruta == "/api/health":
            ok = all(os.path.isdir(b) for b in indice.bases().values())
            return self.json({"ok": ok}, 200 if ok else 503)
        if ruta == "/api/ajustes.js":
            return self.enviar(200, ajustes_web().encode(), "text/javascript")
        if ruta == "/api/publicar":
            return self.json(publicacion.estado())
        if ruta == "/api/acciones":
            return self.json(acciones.estado())
        espacio = q.get("space", "personal")
        if espacio not in indice.ESPACIOS:
            return self.json({"error": "espacio desconocido"}, 400)
        if ruta == "/api/home":
            return self.json(indice.portada(espacio))
        if ruta == "/api/search":
            try:
                limite = min(max(int(q.get("limit", 50)), 1), 200)
            except ValueError:
                limite = 50
            return self.json({"results": indice.buscar(q.get("q", "")[:200], limite, espacio)})
        if ruta in ("/api/tree", "/api/file", "/api/raw"):
            raiz = q.get("root", "")
            if raiz not in indice.bases():
                return self.json({"error": "root desconocido"}, 400)
            if ruta == "/api/tree":
                return self.json(indice.arbol(raiz))
            if ruta == "/api/file":
                return self.json(indice.fichero(raiz, q.get("path", "")))
            return self.raw(raiz, q.get("path", ""))
        raise seguridad.NoExiste()

    def raw(self, raiz, rel):
        real, st = seguridad.resolver(raiz, indice.bases()[raiz], rel)
        if stat.S_ISDIR(st.st_mode):
            raise seguridad.NoExiste()
        if st.st_size > MAX_RAW:
            return self.json({"error": "fichero demasiado grande"}, 413)
        ext = indice.extension(rel)
        # El tipo se decide por la ruta pedida Y por el destino (enlaces simbólicos).
        tipo = tipo_de(real if indice.extension(real) == "svg" else rel)
        imagen = ext in indice.EXT_IMAGEN and indice.extension(real) in indice.EXT_IMAGEN
        csp = CSP
        if imagen and ext != "svg" and indice.extension(real) != "svg":
            with open(real, "rb") as f:
                cuerpo = f.read()
        else:
            texto, _ = indice.leer_texto(raiz, real, MAX_RAW)
            if texto is not None:
                cuerpo = texto.encode("utf-8")
                if ext == "svg":
                    tipo, csp = "image/svg+xml", CSP_SANDBOX
                else:
                    tipo = "text/plain"
                    if ext in ("html", "htm", "xhtml", "xml"):
                        csp = CSP_SANDBOX
            else:
                # Binarios: en apps y claude solo PDF (un comprimido podría llevar secretos dentro).
                if raiz in seguridad.REDACTADAS and ext != "pdf":
                    raise seguridad.Denegado()
                with open(real, "rb") as f:
                    cuerpo = f.read()
                if tipo.startswith("text/") or "html" in tipo or "xml" in tipo:
                    tipo, csp = "application/octet-stream", CSP_SANDBOX
        self.enviar(200, cuerpo, tipo, csp=csp, cache="private, no-cache")

    def estatico(self, ruta):
        base = os.path.realpath(config.STATIC)
        fichero = None
        if ruta.startswith("/static/"):
            fichero = os.path.realpath(os.path.join(base, ruta[len("/static/"):].replace("\x00", "")))
            if not fichero.startswith(base + os.sep) or not os.path.isfile(fichero):
                raise seguridad.NoExiste()
        else:
            fichero = os.path.join(base, "index.html")
            if not os.path.isfile(fichero):
                raise seguridad.NoExiste()
        with open(fichero, "rb") as f:
            cuerpo = f.read()
        self.enviar(200, cuerpo, tipo_de(fichero), cache="no-cache")


class Servidor(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def main():
    servidor = Servidor((config.HOST, config.PORT), Manejador)
    # Calienta el índice para que la primera búsqueda no espere.
    threading.Thread(target=lambda: [(indice.portada(e), indice.buscar("zzzz", espacio=e)) for e in indice.ESPACIOS], daemon=True).start()
    print(f"Atlas escuchando en :{config.PORT}", flush=True)
    servidor.serve_forever()


if __name__ == "__main__":
    main()
