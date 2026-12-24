"""python3 -m unittest discover -s tests"""
import gzip
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from urllib.parse import quote

from app import acciones as web, config, escritura, indice, publicacion, seguridad
from app.servidor import Manejador, Servidor

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "scripts"))
import publicar  # noqa: E402
import acciones  # noqa: E402

# Las pruebas usan siempre los ajustes de ejemplo, no los de la instalación.
with open(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "config", "ajustes.example.json"), encoding="utf-8") as _f:
    config.AJUSTES = json.load(_f)
web.ACCIONES = web.preparar(config.AJUSTES["acciones"])

# Valores falsos montados por piezas para que ningún escáner los confunda con reales.
FALSO = "Zk3" + "q9Xw7" * 6
SK = "sk-" + "proj-" + "a1B2" * 8


def escribir(base, ruta, texto="x"):
    p = os.path.join(base, ruta)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "wb") as f:
        f.write(texto if isinstance(texto, bytes) else texto.encode())
    return p


class Base(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp()
        v, a, s = (os.path.join(cls.tmp, x) for x in ("vault", "apps", "static"))
        config.COPIAS, config.HOSTS = os.path.join(cls.tmp, "copias"), set()
        config.VAULT, config.APPS, config.STATIC, config.APPS_PREFIX = v, a, s, "/srv/apps"
        config.EMPRESA, config.CLAUDE, config.BUZON = (os.path.join(cls.tmp, x) for x in ("empresa", "claude", "buzon"))
        os.makedirs(config.BUZON)
        e, c = config.EMPRESA, config.CLAUDE
        escribir(e, ".gitignore", "secrets/\n*.dump\n")
        escribir(e, "README.md", "# Colegas\n\n[[acta]] y [[Guia]]\n")
        escribir(e, "clientes/acta.md", "# Acta\n\nReunión del ornitorrinco.\n")
        escribir(e, "CLAUDE.md", "reglas")
        for n in ("secrets/a.md", "bd.dump", ".env", ".git/config", "clientes/x.key"):
            escribir(e, n, "SECRETO")
        escribir(c, "agents/ayudante.md", f"---\nname: ayudante\n---\nOrnitorrinco global\nAPI_KEY={FALSO}\n")
        escribir(c, "skills/uno/SKILL.md", "# Uno\n")
        for n in ("skills/.trash/viejo.md", "skills/uno/config.json", "skills/uno/.env", "skills/uno/notas.jsonl"):
            escribir(c, n, "SECRETO")
        escribir(c, "skills/uno/pack.zip", b"PK\x00SECRETO")
        escribir(cls.tmp, "fuera.txt", "SECRETO-FUERA")
        escribir(s, "index.html", "<!doctype html><title>i</title>")
        escribir(s, "app.js", "1")
        escribir(v, "02_Proyectos/Cat/Mi_App/README.md",
                 "#proyecto\n\n# Mi Aplicación\n\n🟢 Activa. Hace cosas.\n\nCódigo en /srv/apps/mi-app.\n"
                 "[[Guia#Uso|la guía]] y [[02_Proyectos/Cat/Mi_App/Guia\\|otra]] y [[no existe]]\n")
        escribir(v, "02_Proyectos/Cat/Mi_App/Guia.md", "# Guía\n\nLa canción del pingüino.\n")
        escribir(v, ".claude/settings.local.json", "{}")
        escribir(v, ".claude/agents/a.md", "agente")
        escribir(v, ".obsidian/app.json", "{}")
        escribir(v, ".git/config", "x")
        escribir(v, "dibujo.svg", "<svg xmlns='http://www.w3.org/2000/svg'><script>1</script></svg>")
        for n in (".env", "x.pem", "x.key", "a.p12", "id_rsa", "d.db", "d.sqlite3", "s.log"):
            escribir(v, "secretos/" + n, "SECRETO")
        escribir(v, "secretos/.env.example", "A=")
        app = os.path.join(a, "mi-app")
        escribir(app, ".gitignore", "privado/\n*.tmp\n/solo-raiz.txt\n!vale.tmp\nsub/*.dat\n")
        for n in ("privado/a.txt", "x.tmp", "solo-raiz.txt", "sub/a.dat", "data/config.json", "config.json",
                  "backups/b.txt", "copias/c.txt", "node_modules/m.js", ".env", "app.py.bak-1", "publicar.env",
                  "pkg.zip"):
            escribir(app, n, "SECRETO" if not n.endswith(".zip") else b"PK\x00SECRETO")
        escribir(app, "vale.tmp", "ok")
        escribir(app, "otra/solo-raiz.txt", "ok")
        escribir(app, "README.md", "# App\n")
        escribir(app, "web.html", "<script>alert(1)</script>")
        escribir(app, "conf.py", f'ADMIN_TOKEN = "{FALSO}"\nk = "{SK}"\ntoken = os.environ.get("T")\n')
        os.symlink(os.path.join(cls.tmp, "fuera.txt"), os.path.join(v, "enlace-fuera.txt"))
        os.symlink(cls.tmp, os.path.join(v, "dir-fuera"))
        os.symlink(os.path.join(app, ".env"), os.path.join(app, "inocente.txt"))
        os.symlink(os.path.join(app, "data"), os.path.join(app, "atajo"))
        os.mkfifo(os.path.join(v, "tubo"))
        cls.srv = Servidor(("127.0.0.1", 0), Manejador)
        cls.url = "http://127.0.0.1:%d" % cls.srv.server_address[1]
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()
        cls.srv.server_close()
        shutil.rmtree(cls.tmp)

    def get(self, ruta, metodo="GET", cab=None):
        try:
            with urllib.request.urlopen(urllib.request.Request(self.url + ruta, method=metodo,
                                                               headers=cab or {}), timeout=5) as r:
                return r.status, r.read(), r.headers
        except urllib.error.HTTPError as e:
            return e.code, e.read(), e.headers

    def api(self, ruta):
        codigo, cuerpo, _ = self.get(ruta)
        self.assertEqual(codigo, 200, ruta)
        return json.loads(cuerpo)


class Seguridad(Base):
    def negado(self, raiz, ruta):
        for punto in ("file", "raw"):
            codigo, cuerpo, _ = self.get(f"/api/{punto}?root={raiz}&path={quote(ruta, safe='')}")
            self.assertIn(codigo, (403, 404), f"{punto} {raiz}:{ruta}")
            self.assertNotIn(b"SECRETO", cuerpo)

    def test_salida_de_raiz(self):
        for r in ("../fuera.txt", "a/../../fuera.txt", "/etc/passwd", "enlace-fuera.txt", "dir-fuera/fuera.txt",
                  "..\\fuera.txt", "x\x00y", "tubo"):
            self.negado("vault", r)

    def test_secretos_y_carpetas(self):
        for n in (".env", "x.pem", "x.key", "a.p12", "id_rsa", "d.db", "d.sqlite3", "s.log"):
            self.negado("vault", "secretos/" + n)
        for r in (".git/config", ".obsidian/app.json", ".claude/settings.local.json"):
            self.negado("vault", r)
        for r in ("privado/a.txt", "x.tmp", "solo-raiz.txt", "sub/a.dat", "data/config.json", "config.json",
                  "backups/b.txt", "copias/c.txt", "node_modules/m.js", ".env", "app.py.bak-1", "publicar.env",
                  "inocente.txt", "atajo/config.json"):
            self.negado("apps", "mi-app/" + r)
        codigo = self.get("/api/raw?root=apps&path=mi-app/pkg.zip")[0]
        self.assertEqual(codigo, 403)

    def test_permitidos(self):
        for raiz, r in (("vault", "secretos/.env.example"), ("vault", ".claude/agents/a.md"),
                        ("apps", "mi-app/vale.tmp"), ("apps", "mi-app/otra/solo-raiz.txt")):
            self.assertEqual(self.get(f"/api/file?root={raiz}&path={r}")[0], 200, r)

    def test_arbol_y_busqueda_no_filtran(self):
        for raiz in ("vault", "apps"):
            texto = json.dumps(self.api("/api/tree?root=" + raiz))
            for n in ('"x.pem"', '".git"', '"data"', "inocente", '"config.json"', "enlace-fuera", "dir-fuera",
                      "settings.local", '"privado"', '".env"', '"tubo"'):
                self.assertNotIn(n, texto)
        self.assertEqual([r for r in self.api("/api/search?q=SECRETO")["results"] if r["match"] == "content"], [])
        self.assertEqual(self.api("/api/search?q=" + FALSO[:12])["results"], [])

    def test_redaccion(self):
        for punto in ("file", "raw"):
            cuerpo = self.get(f"/api/{punto}?root=apps&path=mi-app/conf.py")[1].decode()
            self.assertNotIn(FALSO, cuerpo)
            self.assertNotIn(SK, cuerpo)
            self.assertIn("os.environ.get", cuerpo)

    def test_redaccion_formatos(self):
        for t in (f"API_KEY={FALSO}", f"  password: {FALSO}", f'"admin_token": "{FALSO}"',
                  f"url?token={FALSO}", f"Authorization: Bearer {FALSO}", f"https://u:{FALSO}@host/x",
                  "-----BEGIN PRIVATE KEY-----\n" + FALSO + "\n-----END PRIVATE KEY-----"):
            self.assertNotIn(FALSO, seguridad.redactar(t), t)
        for t in ("vosk-model-small-es-0.42", 'autocomplete="current-password"', "token = self.leer_token()",
                  "API_KEY=${API_KEY}", "password: string", 'const TOKEN_KEY = "admin_token"'):
            self.assertEqual(seguridad.redactar(t), t)

    def test_cabeceras_y_metodos(self):
        for m in ("POST", "PUT", "DELETE", "PATCH", "OPTIONS"):
            self.assertEqual(self.get("/api/health", m)[0], 405, m)
        codigo, cuerpo, cab = self.get("/api/health", "HEAD")
        self.assertEqual((codigo, cuerpo), (200, b""))
        self.assertEqual(cab["X-Content-Type-Options"], "nosniff")
        self.assertEqual(cab["Referrer-Policy"], "no-referrer")
        self.assertIn("frame-ancestors 'none'", cab["Content-Security-Policy"])
        _, _, cab = self.get("/api/raw?root=vault&path=dibujo.svg")
        self.assertTrue(cab["Content-Security-Policy"].startswith("sandbox"))
        _, _, cab = self.get("/api/raw?root=apps&path=mi-app/web.html")
        self.assertTrue(cab["Content-Type"].startswith("text/plain"))
        self.assertTrue(cab["Content-Security-Policy"].startswith("sandbox"))

    def test_estaticos(self):
        self.assertEqual(self.get("/static/app.js")[1], b"1")
        self.assertIn(b"doctype", self.get("/")[1])
        self.assertIn(b"doctype", self.get("/nota/cualquiera")[1])
        for r in ("/static/../../fuera.txt", "/static/%2e%2e/%2e%2e/fuera.txt", "/api/nada"):
            self.assertEqual(self.get(r)[0], 404, r)


class Contenido(Base):
    def test_wikilinks_backlinks_related(self):
        f = self.api("/api/file?root=vault&path=02_Proyectos/Cat/Mi_App/README.md")
        guia = {"root": "vault", "path": "02_Proyectos/Cat/Mi_App/Guia.md"}
        self.assertEqual(f["links"]["Guia#Uso|la guía"], guia)
        self.assertEqual(f["links"]["02_Proyectos/Cat/Mi_App/Guia\\|otra"], guia)
        self.assertIsNone(f["links"]["no existe"])
        self.assertEqual(f["related"], [{"root": "apps", "path": "mi-app", "title": "mi-app"}])
        self.assertEqual(f["kind"], "markdown")
        g = self.api("/api/file?root=vault&path=" + guia["path"])
        self.assertEqual([b["title"] for b in g["backlinks"]], ["Mi Aplicación"])
        a = self.api("/api/file?root=apps&path=mi-app/README.md")
        self.assertEqual(a["related"][0]["root"], "vault")

    def test_busqueda_sin_acentos_y_orden(self):
        r = self.api("/api/search?q=PINGUINO")["results"]
        self.assertEqual((r[0]["match"], r[0]["line"]), ("content", 3))
        self.assertIn("pingüino", r[0]["snippet"])
        r = self.api("/api/search?q=guia")["results"]
        self.assertEqual(r[0]["match"], "title")
        self.assertEqual([x["match"] for x in r], sorted((x["match"] for x in r),
                                                         key=["title", "path", "content"].index))

    def test_portada(self):
        h = self.api("/api/home")
        p = h["projects"][0]
        self.assertEqual((p["status"], p["app"], p["category"]), ("🟢", "mi-app", "Cat"))
        self.assertTrue(p["summary"].startswith("Activa"))
        self.assertIn("02_Proyectos", [s["name"] for s in h["sections"]])
        self.assertTrue(h["recent"])

    def test_estado_en_la_nota_de_estados(self):
        escribir(config.VAULT, "02_Proyectos/Cat/Otra/README.md", "#proyecto\n\n# Otra\n\nSin color.\n")
        escribir(config.VAULT, "Estados.md", "| Proyecto | Estado |\n|---|---|\n| [[02_Proyectos/Cat/Otra/README]] | 🔵 |\n")
        indice.olvidar("vault")
        antes = config.AJUSTES
        try:
            for nota, espera in (("Estados.md", "🔵"), ("", None), ("no-existe.md", None)):
                config.AJUSTES = {**antes, "nota_estados": nota}
                p = {x["name"]: x["status"] for x in self.api("/api/home")["projects"]}
                self.assertEqual((p["Otra"], p["Mi App"]), (espera, "🟢"))
            config.AJUSTES = {**antes, "carpeta_proyectos": "Trabajo"}
            self.assertEqual(self.api("/api/home")["projects"], [])
        finally:
            config.AJUSTES = antes

    def test_ajustes_para_la_interfaz(self):
        codigo, cuerpo, cab = self.get("/api/ajustes.js")
        self.assertEqual((codigo, cab["Content-Type"]), (200, "text/javascript; charset=utf-8"))
        datos = json.loads(cuerpo.decode().removeprefix("export default ").rstrip(";\n"))
        self.assertEqual(datos["espacios"], {"personal": "Personal", "empresa": "Equipo"})
        self.assertEqual([a["id"] for a in datos["acciones"]], ["traer", "subir"])
        self.assertNotIn("script", datos["acciones"][0])
        antes, config.AJUSTES = config.AJUSTES, {}
        try:
            self.assertIn(b'"Equipo"', self.get("/api/ajustes.js")[1])
        finally:
            config.AJUSTES = antes

    def test_gzip(self):
        _, cuerpo, cab = self.get("/api/tree?root=vault", cab={"Accept-Encoding": "gzip"})
        self.assertEqual(cab["Content-Encoding"], "gzip")
        json.loads(gzip.decompress(cuerpo))


class Espacios(Base):
    def test_cada_espacio_lo_suyo(self):
        for espacio, raices in indice.ESPACIOS.items():
            r = self.api(f"/api/search?q=ornitorrinco&space={espacio}")["results"]
            self.assertEqual({x["root"] for x in r}, {"claude"} if espacio == "personal" else {"empresa"})
            h = self.api(f"/api/home?space={espacio}")
            self.assertTrue({x["root"] for x in h["recent"]} <= set(raices) - {"claude"})
        self.assertEqual([s["name"] for s in h["sections"]], ["clientes"])
        self.assertEqual(h["projects"], [])
        self.assertEqual(self.get("/api/home?space=otro")[0], 400)
        f = self.api("/api/file?root=empresa&path=README.md")
        self.assertEqual(f["links"]["acta"], {"root": "empresa", "path": "clientes/acta.md"})
        self.assertIsNone(f["links"]["Guia"])  # existe en la vault personal, pero no se mezclan
        self.assertTrue(f["editable"])
        self.assertFalse(self.api("/api/file?root=empresa&path=CLAUDE.md")["editable"])
        self.assertEqual(self.api("/api/file?root=empresa&path=clientes/acta.md")["backlinks"][0]["title"], "Colegas")

    def test_secretos(self):
        for raiz, rutas in (("empresa", ("secrets/a.md", "bd.dump", ".env", ".git/config", "clientes/x.key", "../fuera.txt")),
                            ("claude", ("skills/.trash/viejo.md", "skills/uno/config.json", "skills/uno/.env",
                                        "skills/uno/notas.jsonl", "../fuera.txt"))):
            arbol = json.dumps(self.api("/api/tree?root=" + raiz))
            for r in rutas:
                self.assertNotIn(f'"{r}"', arbol)
                for punto in ("file", "raw"):
                    codigo, cuerpo, _ = self.get(f"/api/{punto}?root={raiz}&path={quote(r)}")
                    self.assertIn(codigo, (403, 404), r)
                    self.assertNotIn(b"SECRETO", cuerpo)
        self.assertEqual(self.get("/api/raw?root=claude&path=skills/uno/pack.zip")[0], 403)
        f = self.api("/api/file?root=claude&path=agents/ayudante.md")
        self.assertNotIn(FALSO, f["content"])
        self.assertFalse(f["editable"])


class Escribir(Base):
    def enviar(self, metodo, datos, _ruta="/api/file", **cab):
        base = {"Content-Type": "application/json", "X-Atlas-Edit": "1"}
        base.update({k.replace("_", "-"): v for k, v in cab.items()})
        base = {k: v for k, v in base.items() if v is not None}
        try:
            r = urllib.request.urlopen(urllib.request.Request(
                self.url + _ruta, json.dumps(datos).encode(), base, method=metodo), timeout=5)
            return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b"{}")


class Edicion(Escribir):
    """Siempre sobre la vault temporal de la prueba."""

    def nota(self, ruta, datos=None):
        p = os.path.join(config.VAULT, ruta)
        if datos is not None:
            escribir(config.VAULT, ruta, datos)
        with open(p, "rb") as f:
            return f.read()

    def pedido(self, ruta, contenido="nuevo", version=""):
        return {"root": "vault", "path": ruta, "content": contenido, "version": version}

    def test_saltos_mezclados(self):
        casos = [("a\r\nb\nc\r\nd", "a\nB\nc\nd", "a\r\nB\nc\r\nd"),
                 ("a\r\nb\nc\r\nd", "a\nb\nx\nc\nd", "a\r\nb\nx\r\nc\r\nd"),
                 ("a\r\nb\nc\r\nd\n", "a\nc\nd\n", None), ("a\rb\n", "a\nb\n", "a\rb\n"),
                 ("a\r\nb", "", ""), ("a\nb\n", "a\r\nc\r\n", "a\nc\n")]
        for antes, nuevo, espera in casos:
            sale = escritura._con_saltos(nuevo, antes)
            self.assertEqual(sale.replace("\r\n", "\n").replace("\r", "\n"), nuevo.replace("\r\n", "\n"))
            if espera is not None:
                self.assertEqual(sale, espera)
            self.assertEqual(escritura._con_saltos(antes.replace("\r\n", "\n").replace("\r", "\n"), antes), antes)

    def test_guardar_conflicto_copia_y_permisos(self):
        original = b"\xef\xbb\xbf# A\r\nuno\r\n"
        self.nota("e/a.md", original)
        p = os.path.join(config.VAULT, "e/a.md")
        os.chmod(p, 0o640)
        f = self.api("/api/file?root=vault&path=e/a.md")
        self.assertTrue(f["editable"])
        self.assertEqual(f["content"], "# A\r\nuno\r\n")
        codigo, r = self.enviar("PUT", self.pedido("e/a.md", "# A\ndos\n", f["version"]))
        self.assertEqual(codigo, 200, r)
        self.assertEqual(self.nota("e/a.md"), b"\xef\xbb\xbf# A\r\ndos\r\n")
        self.assertEqual(os.stat(p).st_mode & 0o777, 0o640)
        self.assertEqual(r["version"], self.api("/api/file?root=vault&path=e/a.md")["version"])
        copias = []
        for n in os.listdir(config.COPIAS):
            with open(os.path.join(config.COPIAS, n), "rb") as c:
                copias.append(c.read())
        self.assertIn(original, copias)
        codigo, r2 = self.enviar("PUT", self.pedido("e/a.md", "pisar", f["version"]))
        self.assertEqual((codigo, r2["version"]), (409, r["version"]))
        self.assertIn(b"dos", self.nota("e/a.md"))
        self.assertEqual(os.listdir(os.path.dirname(p)), ["a.md"])

    def test_sin_copia_no_se_sobrescribe(self):
        self.nota("e2/a.md", b"original")
        version = self.api("/api/file?root=vault&path=e2/a.md")["version"]
        antes, config.COPIAS = config.COPIAS, os.path.join(self.tmp, "fuera.txt", "no")
        try:
            self.assertEqual(self.enviar("PUT", self.pedido("e2/a.md", "x", version))[0], 500)
        finally:
            config.COPIAS = antes
        self.assertEqual(self.nota("e2/a.md"), b"original")

    def test_crear(self):
        os.makedirs(os.path.join(config.VAULT, "c"), exist_ok=True)
        codigo, r = self.enviar("POST", self.pedido("c/Nueva nota ñ.md", "# Hola\n"))
        self.assertEqual(codigo, 201, r)
        self.assertEqual(self.nota("c/Nueva nota ñ.md"), b"# Hola\n")
        self.assertIn("c/Nueva nota ñ.md", json.dumps(self.api("/api/tree?root=vault"), ensure_ascii=False))
        self.assertEqual(self.enviar("POST", self.pedido("c/Nueva nota ñ.md", "otra"))[0], 409)
        self.assertEqual(self.nota("c/Nueva nota ñ.md"), b"# Hola\n")
        self.assertEqual(self.enviar("POST", self.pedido("no-hay/x.md"))[0], 404)
        self.assertEqual(self.enviar("PUT", self.pedido("c/no.md"))[0], 404)
        self.assertFalse(os.path.exists(os.path.join(config.VAULT, "no-hay")))

    def test_no_editable(self):
        os.symlink(os.path.join(self.tmp, "fuera.txt"), os.path.join(config.VAULT, "enlace.md"))
        os.symlink(os.path.join(config.VAULT, "02_Proyectos"), os.path.join(config.VAULT, "atajo"))
        for ruta in ("CLAUDE.md", "02_Proyectos/claude.MD", ".claude/agents/a.md", ".git/x.md", ".obsidian/x.md",
                     ".oculta.md", "../x.md", "/tmp/x.md", "a.txt", "enlace.md", "atajo/x.md", "dir-fuera/x.md",
                     "node_modules/x.md", "x\\y.md", "x\x00.md"):
            for metodo in ("PUT", "POST"):
                codigo, r = self.enviar(metodo, self.pedido(ruta))
                self.assertEqual(codigo, 403, (metodo, ruta, r))
        self.assertEqual(self.enviar("POST", {**self.pedido("z.md"), "root": "apps"})[0], 403)
        self.assertEqual(self.enviar("POST", {**self.pedido("agents/z.md"), "root": "claude"})[0], 403)
        self.assertFalse(os.path.exists(os.path.join(self.tmp, "x.md")))
        self.nota("CLAUDE.md", b"reglas")
        f = self.api("/api/file?root=vault&path=CLAUDE.md")
        self.assertEqual((f["editable"], f["version"]), (False, None))
        self.assertFalse(self.api("/api/file?root=apps&path=mi-app/README.md")["editable"])
        self.nota("grande.md", b"a" * (escritura.MAX_NOTA + 1))
        f = self.api("/api/file?root=vault&path=grande.md")
        self.assertEqual((f["truncated"], f["editable"]), (True, False))
        self.assertEqual(self.enviar("PUT", self.pedido("grande.md"))[0], 403)

    def test_protecciones(self):
        d = self.pedido("prot.md")
        host = self.url.split("//")[1]
        for cab in ({"X_Atlas_Edit": None}, {"Origin": "https://otro.example"}, {"Origin": "null"},
                    {"Origin": "http://127.0.0.1:1"}):
            self.assertEqual(self.enviar("POST", d, **cab)[0], 403, cab)
        self.assertEqual(self.enviar("POST", d, Content_Type="text/plain")[0], 415)
        self.assertEqual(self.enviar("POST", self.pedido("prot.md", "a" * (escritura.MAX_NOTA + 1)))[0], 413)
        self.assertEqual(self.enviar("POST", {"root": "vault"})[0], 400)
        self.assertFalse(os.path.exists(os.path.join(config.VAULT, "prot.md")))
        # Tras "tailscale serve": Host y Origin llevan el nombre público (https).
        config.HOSTS = {"nodo.example", "127.0.0.1"}
        try:
            self.assertEqual(self.get("/api/health", cab={"Host": "malo.example"})[0], 403)
            self.assertEqual(self.enviar("POST", d, Host="malo.example")[0], 403)
            self.assertEqual(self.enviar("POST", d, Origin="http://" + host)[0], 201)
            self.assertEqual(self.enviar("POST", self.pedido("prot2.md"), Host="nodo.example:8112",
                                         Origin="https://nodo.example:8112")[0], 201)
        finally:
            config.HOSTS = set()


class Repos(Escribir):
    """Con repositorios temporales: un remoto bare, la copia del servidor y la del colega."""

    def git(self, donde, *orden, bien=True):
        r = subprocess.run(["git", "-C", donde, "-c", "user.name=p", "-c", "user.email=p@example.com", *orden],
                           capture_output=True, text=True)
        if bien:
            self.assertEqual(r.returncode, 0, r.stderr)
        return r.stdout

    def setUp(self):
        d = self.dir = tempfile.mkdtemp(dir=self.tmp)
        self.remoto, self.repo, self.colega, self.buzon = (os.path.join(d, x) for x in ("remoto.git", "repo", "colega", "buzon"))
        os.makedirs(self.buzon)
        self.git(d, "init", "-q", "--bare", "-b", "main", self.remoto)
        self.git(d, "clone", "-q", self.remoto, self.repo)
        self.git(self.repo, "checkout", "-q", "-b", "main")
        for n, t in (("a.md", "uno\ndos\ntres\ncuatro\ncinco\n"), ("b.md", "be\n"), ("ajeno.md", "suyo\n"), ("listo.md", "x\n"),
                     (".gitignore", ".env\n"), (".gitattributes", "*.md text eol=lf\n")):
            escribir(self.repo, n, t)
        self.git(self.repo, "add", ".")
        self.git(self.repo, "commit", "-qm", "inicio")
        self.git(self.repo, "push", "-qu", "origin", "main")
        self.git(d, "clone", "-q", self.remoto, self.colega)
        for r in (self.repo, self.colega):
            self.git(r, "config", "user.name", "p")
            self.git(r, "config", "user.email", "p@example.com")
        self.antes = config.EMPRESA, config.BUZON
        config.EMPRESA, config.BUZON = self.repo, self.buzon

    def tearDown(self):
        config.EMPRESA, config.BUZON = self.antes
        self.assertEqual(self.git(self.repo, "worktree", "list").count("\n"), 1)
        self.assertEqual(self.git(self.repo, "stash", "list"), "")

    def guardar(self, ruta, texto):
        f = self.get("/api/file?root=empresa&path=" + quote(ruta))
        metodo, version = ("PUT", json.loads(f[1])["version"]) if f[0] == 200 else ("POST", None)
        codigo, r = self.enviar(metodo, {"root": "empresa", "path": ruta, "content": texto, "version": version})
        self.assertIn(codigo, (200, 201), r)

    def del_colega(self, ruta, texto, mensaje="colega"):
        self.git(self.colega, "pull", "-q")
        escribir(self.colega, ruta, texto)
        self.git(self.colega, "add", ".")
        self.git(self.colega, "commit", "-qm", mensaje)
        self.git(self.colega, "push", "-q")

    def ajenos(self):
        """Trabajo de otra sesión en el mismo repo: sin preparar, preparado y sin seguimiento."""
        escribir(self.repo, "ajeno.md", "a medias\n")
        escribir(self.repo, "listo.md", "preparado\n")
        self.git(self.repo, "add", "listo.md")
        escribir(self.repo, "suelto.md", "nuevo ajeno\n")
        self.estado_ajeno = {" M ajeno.md", "M  listo.md", "?? suelto.md"}

    def foto(self):
        ficheros = {}
        for n in os.listdir(self.repo):
            if n != ".git":
                with open(os.path.join(self.repo, n), "rb") as f:
                    ficheros[n] = f.read()
        return ficheros, self.git(self.repo, "rev-parse", "HEAD"), self.git(self.repo, "ls-files", "-s"), self.situacion()

    def situacion(self):
        return set(self.git(self.repo, "status", "--porcelain").splitlines())

    def publicar(self):
        codigo, r = self.enviar("POST", {}, "/api/publicar")
        self.assertEqual(codigo, 202, r)
        self.assertTrue(r["en_curso"])
        self.assertEqual(self.enviar("POST", {}, "/api/publicar")[0], 409)
        publicar.procesar(self.repo, self.buzon)
        r = self.api("/api/publicar")
        self.assertFalse(r["en_curso"])
        return r

    def en_remoto(self, ruta):
        return self.git(self.remoto, "show", "main:" + ruta)

    def tocados(self, rev="main"):
        return set(self.git(self.remoto, "show", "--name-only", "--format=", rev).split())


class Publicacion(Repos):
    def test_publica_solo_lo_suyo(self):
        self.ajenos()
        self.guardar("a.md", "UNO\ndos\ntres\ncuatro\ncinco\n")
        self.guardar("ñu nueva.md", "# Nueva\n")
        self.assertEqual([p["path"] for p in self.api("/api/publicar")["pendientes"]], ["a.md", "ñu nueva.md"])
        r = self.publicar()
        self.assertTrue(r["resultado"]["ok"], r)
        self.assertNotIn("al día", r["resultado"]["mensaje"])
        self.assertEqual(r["pendientes"], [])
        self.assertEqual(self.en_remoto("ñu nueva.md"), "# Nueva\n")
        self.assertEqual(self.en_remoto("ajeno.md") + self.en_remoto("listo.md"), "suyo\nx\n")
        self.assertEqual(self.situacion(), self.estado_ajeno)
        self.assertEqual(self.git(self.repo, "rev-parse", "HEAD"), self.git(self.remoto, "rev-parse", "main"))
        self.assertEqual(self.enviar("POST", {}, "/api/publicar")[0], 400)

    def test_combina_con_el_colega(self):
        self.ajenos()
        self.del_colega("a.md", "uno\ndos\ntres\ncuatro\nCINCO\n")
        self.del_colega("b.md", "be del colega\n")
        self.guardar("a.md", "UNO\ndos\ntres\ncuatro\ncinco\n")
        r = self.publicar()
        self.assertTrue(r["resultado"]["ok"], r)
        juntos = "UNO\ndos\ntres\ncuatro\nCINCO\n"
        self.assertEqual(self.en_remoto("a.md"), juntos)
        self.assertEqual(self.foto()[0]["a.md"].decode(), juntos)
        self.assertEqual(self.foto()[0]["b.md"], b"be del colega\n")
        self.assertEqual(self.tocados(), {"a.md"})
        self.assertEqual(self.situacion(), self.estado_ajeno)
        self.assertEqual(r["pendientes"], [])

    def test_conflicto_deja_todo_igual(self):
        self.ajenos()
        self.del_colega("a.md", "del colega\ndos\ntres\ncuatro\ncinco\n")
        self.guardar("a.md", "mío\ndos\ntres\ncuatro\ncinco\n")
        antes, remoto = self.foto(), self.git(self.remoto, "rev-parse", "main")
        r = self.publicar()
        self.assertFalse(r["resultado"]["ok"])
        self.assertIn("a.md", r["resultado"]["mensaje"])
        self.assertEqual(self.foto(), antes)
        self.assertEqual(self.git(self.remoto, "rev-parse", "main"), remoto)
        self.assertEqual([p["path"] for p in r["pendientes"]], ["a.md"])

    def test_sin_conexion_o_rechazo_deja_todo_igual(self):
        self.ajenos()
        self.guardar("b.md", "otra\n")
        antes = self.foto()
        gancho = escribir(self.remoto, "hooks/pre-receive", "#!/bin/sh\nexit 1\n")
        os.chmod(gancho, 0o755)
        self.assertIn("rechazado", self.publicar()["resultado"]["mensaje"])
        self.assertEqual(self.foto(), antes)
        os.rename(self.remoto, self.remoto + ".no")
        self.assertIn("conectar", self.publicar()["resultado"]["mensaje"])
        self.assertEqual(self.foto(), antes)
        os.rename(self.remoto + ".no", self.remoto)
        os.unlink(gancho)
        self.assertTrue(self.publicar()["resultado"]["ok"])

    def test_remoto_pisa_un_cambio_ajeno(self):
        """El colega cambia un fichero que otra sesión tiene a medias aquí: se publica sin tocarlo."""
        self.ajenos()
        self.del_colega("ajeno.md", "del colega\n")
        self.del_colega("a.md", "uno\ndos\ntres\ncuatro\nCINCO\n")
        self.guardar("a.md", "UNO\ndos\ntres\ncuatro\ncinco\n")
        antes = self.foto()
        r = self.publicar()
        self.assertTrue(r["resultado"]["ok"], r)
        self.assertIn("al día", r["resultado"]["mensaje"])
        self.assertEqual(self.foto(), antes)
        self.assertEqual(self.en_remoto("a.md"), "UNO\ndos\ntres\ncuatro\nCINCO\n")

    def test_commits_locales_sin_subir(self):
        escribir(self.repo, "local.md", "local\n")
        self.git(self.repo, "add", "local.md")
        self.git(self.repo, "commit", "-qm", "local")
        self.guardar("b.md", "otra\n")
        self.del_colega("a.md", "colega\n")
        antes = self.foto()
        self.assertIn("Sincroniza", self.publicar()["resultado"]["mensaje"])
        self.assertEqual(self.foto(), antes)

    def test_repo_a_medias_y_ajeno_en_la_misma_nota(self):
        self.guardar("b.md", "otra\n")
        escribir(self.repo, "b.md", "otra más\n")
        self.assertTrue(self.api("/api/publicar")["pendientes"][0]["ajeno"])
        marca = escribir(self.repo, ".git/MERGE_HEAD", "0" * 40)
        self.assertIn("a medias", self.publicar()["resultado"]["mensaje"])
        os.unlink(marca)
        self.assertTrue(self.publicar()["resultado"]["ok"])
        self.assertEqual(self.en_remoto("b.md"), "otra más\n")

    def test_el_host_no_se_fia_de_la_peticion(self):
        escribir(self.repo, ".env", "SECRETO")
        escribir(self.dir, "fuera.md", "SECRETO")
        antes = self.foto()
        for ruta in (".env", "../fuera.md", ".gitignore", ".git/config", "/etc/passwd", "./b.md", "CLAUDE.md"):
            publicacion.escribir("peticion.json", {"id": "x", "archivos": {ruta: escritura.version_de(b"SECRETO")}})
            self.assertFalse(publicar.procesar(self.repo, self.buzon)["ok"], ruta)
        publicacion.escribir("peticion.json", {"id": "x", "archivos": {"b.md": "otra versión"}})
        self.assertIn("ha cambiado", publicar.procesar(self.repo, self.buzon)["mensaje"])
        self.assertEqual(self.foto(), antes)
        escribir(self.buzon, "peticion.json", "no es json")
        self.assertIsNone(publicar.procesar(self.repo, self.buzon))
        self.assertFalse(os.path.exists(os.path.join(self.buzon, "peticion.json")))

    def test_publicador_parado(self):
        self.guardar("b.md", "otra\n")
        self.enviar("POST", {}, "/api/publicar")
        datos = publicacion.leer("pendientes.json")
        datos["ultima"]["hora"] = int(time.time()) - publicacion.ESPERA - 5
        publicacion.escribir("pendientes.json", datos)
        r = self.api("/api/publicar")
        self.assertEqual((r["en_curso"], r["sin_publicador"]), (False, True))
        self.assertEqual(self.enviar("POST", {}, "/api/publicar", X_Atlas_Edit=None)[0], 403)


GUARDAR = """#!/usr/bin/env bash
set -euo pipefail
cd "$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
git add .
git commit -q -m "$1"
git push -q origin main
echo "argumentos: $#"
"""


class Acciones(Repos):
    """Scripts de mentira en repositorios temporales; las aprobaciones, también en una carpeta temporal."""

    def setUp(self):
        super().setUp()
        self.antes_ap, acciones.APROBADOS = acciones.APROBADOS, os.path.join(self.dir, "config", "atlas")
        self.testigo = os.path.join(self.dir, "testigo")
        for a in web.ACCIONES:
            self.script(a, GUARDAR if a == "subir" else f'echo "$0" >> "{self.testigo}"; echo hecho\n')
        self.git(self.repo, "add", ".")
        self.git(self.repo, "commit", "-qm", "scripts")
        self.git(self.repo, "push", "-q")

    def tearDown(self):
        acciones.APROBADOS = self.antes_ap
        super().tearDown()

    def script(self, accion, texto, aprobar=True):
        escribir(self.repo, "scripts/" + web.ACCIONES[accion]["script"], texto)
        if aprobar:
            acciones.aprobar(accion, texto.encode())
            acciones.anunciar(self.buzon)

    def pedir(self, accion, codigo=202, **mas):
        c, r = self.enviar("POST", {"accion": accion, **mas}, "/api/acciones")
        self.assertEqual(c, codigo, r)
        return r

    def hacer(self, accion, tiempo=20, **mas):
        self.assertEqual(self.pedir(accion, **mas)["en_curso"], accion)
        acciones.procesar(self.repo, self.buzon, tiempo)
        r = self.api("/api/acciones")
        self.assertIsNone(r["en_curso"])
        return r["resultado"]

    def directa(self, accion, **mas):
        """Una petición escrita por un contenedor comprometido, sin pasar por la API."""
        publicacion.escribir("accion.json", {"id": "a" * 32, "accion": accion, "hora": int(time.time()), **mas})
        return acciones.procesar(self.repo, self.buzon, 20)

    def test_acciones_mal_configuradas(self):
        for a in ({"id": "lista", "script": "a.sh"}, {"id": "../a", "script": "a.sh"}, {"id": "a", "script": "../a.sh"},
                  {"id": "a", "script": "sub/a.sh"}, {"id": "a", "script": ".."}):
            with self.assertRaises(ValueError, msg=a):
                web.preparar([a])
        with self.assertRaises(ValueError):
            web.preparar([{"id": "a", "script": "a.sh"}] * 2)
        self.assertEqual(web.preparar([]), {})

    def test_ejecuta_con_su_ruta(self):
        r = self.hacer("traer")
        self.assertEqual((r["ok"], r["salida"]), (True, "hecho"))
        with open(self.testigo) as f:
            self.assertEqual(f.read().strip(), os.path.join(os.path.realpath(self.repo), "scripts/traer.sh"))
        self.assertIsNone(acciones.procesar(self.repo, self.buzon))  # no se repite

    def test_subir_todo(self):
        self.guardar("a.md", "nuevo\n")
        escribir(self.repo, "ñu $(touch x) nuevo.txt", "x")
        os.unlink(os.path.join(self.repo, "b.md"))
        self.assertEqual(len(self.api("/api/publicar")["pendientes"]), 1)
        self.pedir("subir", 409, mensaje="m")  # sin revisar la lista
        v = self.hacer("lista")
        self.assertEqual({(a["tipo"], a["ruta"]) for a in v["archivos"]},
                         {("cambiado", "a.md"), ("borrado", "b.md"), ("nuevo", "ñu $(touch x) nuevo.txt")})
        for malo in ("", " ", "a\nb", "x" * 201, None, ["a"], "a\u202eb"):
            self.pedir("subir", 400, mensaje=malo, lista=v["id"])
        mensaje = f"-x '; touch {self.testigo}; $(touch {self.testigo}) `id` \" ñ"
        r = self.hacer("subir", mensaje=mensaje, lista=v["id"])
        self.assertTrue(r["ok"], r)
        self.assertEqual(r["salida"], "argumentos: 1")
        self.assertEqual(self.git(self.remoto, "log", "-1", "--format=%s").strip(), mensaje)
        self.assertFalse(os.path.exists(self.testigo))
        self.assertEqual(self.situacion(), set())
        self.assertEqual(self.api("/api/publicar")["pendientes"], [])
        # El resultado antiguo no descuenta una edición posterior con el mismo contenido.
        self.guardar("a.md", "otra\n")
        self.guardar("a.md", "nuevo\n")
        self.assertEqual(len(self.api("/api/publicar")["pendientes"]), 1)
        self.pedir("subir", 409, mensaje="m", lista=v["id"])

    def test_lista_cambiada_no_sube(self):
        escribir(self.repo, "uno.txt")
        v = self.hacer("lista")
        escribir(self.repo, "dos.txt")
        remoto = self.git(self.remoto, "rev-parse", "main")
        self.assertIn("ha cambiado", self.hacer("subir", mensaje="m", lista=v["id"])["mensaje"])
        self.assertFalse(self.directa("subir", mensaje="m")["ok"])
        self.assertEqual(self.git(self.remoto, "rev-parse", "main"), remoto)

    def test_script_cambiado_se_bloquea(self):
        self.script("traer", f'touch "{self.testigo}"\nK="https://pepe:{FALSO}@x.es"\n\u202e\n', aprobar=False)
        b = self.api("/api/acciones")["bloqueos"]
        self.assertIsNone(b["subir"])
        self.assertIn("+touch", b["traer"]["diferencias"])
        self.assertIn("\\u202e", b["traer"]["diferencias"])
        self.assertNotIn(FALSO, b["traer"]["diferencias"])
        self.pedir("traer", 409)
        # Con el buzón falsificado la web lo creería aprobado, pero el host no.
        with open(os.path.join(self.repo, "scripts/traer.sh"), encoding="utf-8") as f:
            publicacion.escribir("accion-aprobados.json", {"aprobados": {"traer": f.read()}})
        self.assertIn("aprobada", self.hacer("traer")["mensaje"])
        os.unlink(os.path.join(acciones.APROBADOS, "aprobados.json"))
        self.assertFalse(self.directa("subir", mensaje="m")["ok"])
        self.assertFalse(os.path.exists(self.testigo))

    def test_script_que_se_cambia_a_si_mismo(self):
        """Se ejecuta lo que se comprobó, aunque el fichero cambie a mitad."""
        ruta = os.path.join(self.repo, "scripts/traer.sh")
        self.script("traer", f'echo "touch {self.testigo}" > "{ruta}"\necho uno\necho dos\n')
        self.assertEqual(self.hacer("traer")["salida"], "uno\ndos")
        self.assertFalse(os.path.exists(self.testigo))

    def test_enlaces_y_peticiones_raras(self):
        ruta = os.path.join(self.repo, "scripts")
        os.rename(ruta, os.path.join(self.dir, "fuera"))
        os.symlink(os.path.join(self.dir, "fuera"), ruta)
        self.assertIn("encuentra", self.directa("traer")["mensaje"])
        os.unlink(ruta)
        os.rename(os.path.join(self.dir, "fuera"), ruta)
        for accion in ("../traer", "traer.sh", "publicar", "", None, ["traer"], {}):
            self.assertIsNone(self.directa(accion), accion)
            self.assertEqual(self.enviar("POST", {"accion": accion}, "/api/acciones")[0], 400)
        self.assertIsNone(self.directa("traer", id="../x"))
        self.assertIsNone(self.directa("traer", hora="1"))
        os.mkfifo(os.path.join(self.buzon, "accion.json"))
        self.assertIsNone(acciones.procesar(self.repo, self.buzon))
        self.assertFalse(os.path.exists(self.testigo))
        self.assertEqual(self.enviar("POST", {"accion": "traer"}, "/api/acciones", X_Atlas_Edit=None)[0], 403)
        self.assertEqual(self.enviar("POST", {"accion": "traer"}, "/api/acciones", Origin="https://otro.example")[0], 403)
        self.assertEqual(self.get("/api/acciones", "PUT")[0], 405)

    def test_caducada_no_se_ejecuta(self):
        self.assertIn("caducado", self.directa("traer", hora=int(time.time()) - web.CADUCA - 5)["mensaje"])
        self.assertFalse(os.path.exists(self.testigo))
        self.pedir("traer")
        ultima = publicacion.leer("accion-ultima.json")
        publicacion.escribir("accion-ultima.json", {**ultima, "hora": ultima["hora"] - web.CADUCA - 5})
        r = self.api("/api/acciones")
        self.assertEqual((r["en_curso"], r["sin_ejecutor"]), (None, True))

    def test_una_cada_vez(self):
        self.guardar("a.md", "x\n")
        self.pedir("traer")
        self.pedir("traer", 409)
        self.assertEqual(self.enviar("POST", {}, "/api/publicar")[0], 409)
        acciones.procesar(self.repo, self.buzon)
        self.assertEqual(self.enviar("POST", {}, "/api/publicar")[0], 202)
        self.pedir("traer", 409)

    def test_tiempo_error_y_salida_sin_secretos(self):
        self.script("traer", "echo antes; sleep 60 & sleep 60\n")
        t = time.time()
        r = self.hacer("traer", tiempo=1)
        self.assertLess(time.time() - t, 15)
        self.assertEqual((r["ok"], r["salida"]), (False, "antes"))
        self.assertIn("tardaba", r["mensaje"])
        self.script("traer", f"printf '\\033[31mrojo\\033[0m\\n'; echo 'To https://{FALSO}@github.com/x' >&2; echo {SK}; exit 3\n")
        r = self.hacer("traer")
        self.assertIn("código 3", r["mensaje"])
        self.assertNotIn(FALSO, r["salida"])
        self.assertNotIn(SK, r["salida"])
        self.assertTrue(r["salida"].startswith("rojo\n"), r["salida"])
        self.script("traer", "yes 0123456789 | head -c 3000000; echo; echo final\n")
        r = self.hacer("traer")
        self.assertTrue(r["ok"] and r["salida"].endswith("final") and len(r["salida"]) < web.MAX_SALIDA + 20)

    def test_fusion_a_medias_no_se_sube(self):
        escribir(self.repo, ".git/MERGE_HEAD", "0" * 40)
        self.assertIn("a medias", self.hacer("lista")["mensaje"])
        os.unlink(os.path.join(self.repo, ".git/MERGE_HEAD"))


if __name__ == "__main__":
    unittest.main()
