#!/usr/bin/env python3
"""Pruebas del editor visual sobre una COPIA temporal de las notas (la vault solo se lee).
1) Ida y vuelta de todas las notas y de cada campo editable. 2) Ediciones reales con diff.
3) Móvil, iPad y escritorio sin errores ni desbordes.
Uso: scripts/probar_editor.py [carpeta_capturas]   (salida 1 si algo falla)"""
import difflib
import os
import shutil
import sys
import tempfile
import threading
from urllib.parse import quote

from capturas import TAMANOS
from comun import RAIZ, env

sys.path.insert(0, RAIZ)
from app import config  # noqa: E402
from app.servidor import Manejador, Servidor  # noqa: E402

RARAS = {
    "crlf.md": "# A\r\n\r\n- uno\r\n- dos\r\n\r\n| a | b |\r\n|---|---|\r\n| 1 | 2 |\r\n",
    "mezcla.md": "# A\r\nuno\n\ndos\r\n\r\ntres\nfin\n",
    "sin_final.md": "\n\n# A #\nTexto pegado\n***\nTítulo viejo\n===\n\n\tcódigo sangrado\n\n<!-- c -->\n<div>x</div>\n\n[ref]: http://a.b",
    "lista.md": "1. uno\n   sigue\n   ```sh\n   ls | wc\n\n   - no es lista\n   ```\n\n   párrafo\n\n   | a | b |\n   |---|---|\n   | 1 | 2 |\n"
                "2) otra\n\t- [x] tab\n\t\t* más\n- \n-\n+ [ ] t\n\n\n* * *\n- a\n\n\n- b\n   \n",
    "tabla.md": "a | b\n:-- | --:\n1 | `x \\| y`\n[[N\\|al]] | \n| corta |\n| | |\n||x|\n| 1 | 2 | 3 |\n\n|a|\n|-|\n|c|\n",
    "cita.md": "> [!warning]- Ojo **aquí**\n> uno\n>dos\n>\n> - a\n>   - b\n> > [!note]\n> > dentro\nperezosa\n\n> sola\n\n> [!tip]\n\n> ```\n> x\n> ```\n",
    "linea.md": "**a *b* c** __d__ ***e*** ~~f~~ ==g== `` h`i `` \\* &amp; <br> <kbd>K</kbd> [x](y \"t\") <http://a.b> http://c.d ![[no.png|40]] #tag\n"
                "dos  \n  tres\\\ncuatro [[a|b]] [](v) ****\n\n~~~js\nsin cerrar\n",
    "propiedades.md": "---\ntitle: x\ntags: [a, b]\n---\n\n\n\nTexto\n\n\n\nfin\n\n\n",
    "valla.md": "````md\n```\ndentro\n```\n````\n\n```\n```\n\n```\n\n```\n", "vacia.md": "", "blanco.md": "\n \n",
}

JS_VUELTA = """async (notas) => {
  const { crearVivo } = await import('/static/js/vivo.js');
  const fallos = []; let campos = 0; let fuentes = 0;
  for (const [ruta, t] of notas) {
    try {
      const v = crearVivo({ contexto: () => ({ root: 'vault', path: ruta, links: {} }), alCambiar() {}, alMover() {} });
      v.poner(t);
      if (v.texto() !== t) { fallos.push(ruta + ': ida y vuelta distinta'); continue; }
      const cs = v.campos();
      fuentes += v.el.querySelectorAll('.fuente').length;
      const paso = Math.max(1, Math.ceil(cs.length / 400));
      for (let i = 0; i < cs.length; i++) {
        const u = cs[i]; const s = u.leer(); campos++;
        if (u.el.textContent !== s) { fallos.push(`${ruta}: el campo «${s.slice(0, 40)}» no es fiel`); break; }
        if (i % paso) continue;
        u.escribir(s + 'Ñ');
        const n = v.texto();
        let a = 0; while (a < t.length && t[a] === n[a]) a++;
        // Solo se admite la marca insertada (y los espacios que pide una celda o un punto vacíos).
        const mas = n.length - t.length; const nuevo = n.slice(a, a + mas);
        const limpia = n.slice(0, a) + n.slice(a + mas) === t && nuevo.trim() === 'Ñ' && (s ? mas === 1 : mas < 6);
        if (s && !limpia) { fallos.push(`${ruta}: editar «${s.slice(0, 40)}» cambia algo más`); break; }
        u.escribir(s);
        if (v.texto() !== t) { fallos.push(`${ruta}: no se deshace «${s.slice(0, 40)}»`); break; }
      }
    } catch (e) { fallos.push(ruta + ': ' + e.stack); }
  }
  return { fallos, campos, fuentes };
}"""

fallos = []


def comprobar(nombre, bien, detalle=""):
    print(("bien   " if bien else "FALLO  ") + nombre + (f"\n{detalle}" if detalle and not bien else ""))
    if not bien:
        fallos.append(nombre)


def copiar_notas(origen, destino):
    rutas = []
    for carpeta, dirs, ficheros in os.walk(origen):
        dirs[:] = [d for d in dirs if d not in (".git", "node_modules") and not os.path.islink(os.path.join(carpeta, d))]
        for n in ficheros:
            real = os.path.join(carpeta, n)
            if n.lower().endswith(".md") and os.path.isfile(real) and not os.path.islink(real):
                rel = os.path.relpath(real, origen)
                os.makedirs(os.path.dirname(os.path.join(destino, rel)), exist_ok=True)
                shutil.copyfile(real, os.path.join(destino, rel))
                rutas.append(rel)
    return sorted(rutas)


class Editor:
    """Una nota abierta en el editor, con las esperas y el diff contra el disco."""

    def __init__(self, pagina, base, vault, rel):
        self.p, self.real = pagina, os.path.join(vault, rel)
        with open(self.real, "rb") as f:
            self.antes = f.read()
        pagina.goto(f"{base}/vault/{quote(rel)}?editar")
        pagina.wait_for_selector(".vivo .b")
        pagina.wait_for_timeout(250)

    def al_final(self, campo):
        campo.evaluate("""async (e) => { e.scrollIntoView({ block: 'center' }); e.focus();
          const { seleccionar } = await import('/static/js/linea.js'); seleccionar(e, e.textContent.length); }""")
        self.p.wait_for_timeout(40)

    def guardar(self):
        self.p.wait_for_timeout(100)
        self.p.keyboard.press("Control+s")
        self.p.wait_for_selector(".estado-nota:text-matches('^Guardado')", timeout=5000)
        with open(self.real, "rb") as f:
            return f.read()

    def diff(self):
        d = self.guardar()
        a, b = (x.decode().splitlines(True) for x in (self.antes, d))
        return ([x[1:] for x in difflib.ndiff(a, b) if x[0] == "-"], [x[1:] for x in difflib.ndiff(a, b) if x[0] == "+"], d)


def una_linea(nombre, ed, cambio):
    """Comprueba que el diff es una sola línea y que es justo `cambio(línea vieja)`."""
    menos, mas, _ = ed.diff()
    bien = len(menos) == len(mas) == 1 and mas[0][1:] == cambio(menos[0][1:])
    comprobar(nombre, bien, f"- {menos[:3]}\n+ {mas[:3]}")


def buscar_nota(vault, rutas, pagina, base, selector, minimo=1):
    for r in rutas:
        if r.startswith(".") or os.path.basename(r).lower() == "claude.md":
            continue
        with open(os.path.join(vault, r), encoding="utf-8") as f:
            t = f.read()
        if {"td": "\n|", "li": "\n- ", "casilla": "\n- [ ] "}.get(selector, "\n") not in t or len(t) > 30_000:
            continue
        pagina.goto(f"{base}/vault/{quote(r)}?editar")
        pagina.wait_for_selector(".vivo .b")
        css = {"td": "td.u:not(:empty)", "li": ".fila > .u:not(:empty)", "p": ".vivo > .prosa > p.u:not(:empty)", "casilla": ".vivo .casilla"}[selector]
        if pagina.locator(css).count() >= minimo:
            yield r, css


def ediciones(pagina, base, vault, rutas):
    for sel, nombre in (("td", "celda"), ("p", "párrafo"), ("li", "elemento de lista"), ("casilla", "casilla")):
        hechas = 0
        for r, css in buscar_nota(vault, rutas, pagina, base, sel):
            ed = Editor(pagina, base, vault, r)
            campo = pagina.locator(css).nth(pagina.locator(css).count() // 2)
            if sel == "casilla":
                campo.click()
                una_linea(f"{nombre} · {r}", ed, lambda l: l.replace("[ ]", "[x]", 1) if "[ ]" in l else l.replace("[x]", "[ ]", 1))
            else:
                fuente = campo.evaluate("e => e.textContent").split("\n")[-1]
                ed.al_final(campo)
                pagina.keyboard.type(" cambiado")
                una_linea(f"{nombre} · {r}", ed, lambda l, s=fuente: s and l.replace(s, s + " cambiado", 1) if l.count(s) == 1 else
                          next((l[:i] + s + " cambiado" + l[i + len(s):] for i in range(len(l)) if l.startswith(s, i)
                                and ed.guardar().decode().count(l[:i] + s + " cambiado" + l[i + len(s):])), None))
            hechas += 1
            if hechas == 4:
                break
        comprobar(f"hay notas reales con {nombre}", hechas > 0)


def caso(pagina, base, vault, nombre, texto, hacer, esperado):
    rel = "00_prueba.md"
    with open(os.path.join(vault, rel), "wb") as f:
        f.write(texto.encode())
    ed = Editor(pagina, base, vault, rel)
    try:
        hacer(ed)
        d = ed.guardar().decode()
    except Exception as e:  # un caso roto no debe parar los demás
        d = f"{type(e).__name__}: {str(e)[:300]}"
    comprobar(nombre, d == esperado if esperado else all(x in d for x in "12345"), f"  esperado {esperado!r}\n  obtenido {d!r}")
    pagina.evaluate("localStorage.clear()")


def casos(pagina, base, vault):
    k = pagina.keyboard

    def en(css, *acciones, n=0):
        def f(ed):
            ed.al_final(pagina.locator(".vivo " + css).nth(n))
            for a in acciones:
                if callable(a):
                    a()
                elif a.startswith("<"):
                    k.press(a[1:-1])
                else:
                    k.type(a)
                pagina.wait_for_timeout(15)
        return f

    def boton(t):
        return lambda: pagina.get_by_role("button", name=t, exact=True).click()

    def pega(t):
        return lambda: pagina.evaluate("""t => { const d = new DataTransfer(); d.setData('text/plain', t); d.setData('text/html', '<b onclick=x>no</b>');
          document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); }""", t)

    def medio(css):
        r = pagina.locator(css).bounding_box()
        pagina.mouse.click(r["x"] + r["width"] / 2, r["y"] + r["height"] / 2)

    T = "| a | b |\n|:--|---|\n| 1  | [[N\\|al]] |\n\nfin\n"
    for c in [
        ("Intro parte un párrafo", "uno dos\n\nfin", en("p", *["<ArrowLeft>"] * 4, "<Enter>"), "uno\n\ndos\n\nfin"),
        ("Intro y borrar deja todo igual", "# T\nuno\n", en("h1", "<Enter>", "<Backspace>", "!"), "# T!\nuno\n"),
        ("párrafo nuevo bajo un título pegado", "# T\nuno\n", en("h1", "<Enter>", "x"), "# T\n\nx\n\nuno\n"),
        ("párrafo al final", "uno\n", en("p", "<Enter>", "dos"), "uno\n\ndos\n"),
        ("retroceso une párrafos", "uno\n\ndos\n\ntres\n", en("p", "<Home>", "<Backspace>", n=1), "unodos\n\ntres\n"),
        ("suprimir une párrafos", "uno\n\ndos\n", en("p", "<Delete>"), "unodos\n"),
        ("lista: punto nuevo y salir", "* a\n* b\n\nfin\n", en(".fila .u", "<Enter>", "c", "<Enter>", "<Enter>", "p", n=1), "* a\n* b\n* c\n\np\n\nfin\n"),
        ("lista numerada", "1. a\n2. b\n", en(".fila .u", "<Enter>", "c", n=1), "1. a\n2. b\n3. c\n"),
        ("lista: sangrar y volver", "- a\n- b\n  - c\n", en(".fila .u", "<Tab>", n=1), "- a\n  - b\n    - c\n"),
        ("lista: quitar sangría", "- a\n  - b\n", en(".fila .u", "<Shift+Tab>", n=1), "- a\n- b\n"),
        ("tarea nueva sin marcar", "- [x] a\n", en(".fila .u", "<Enter>", "b"), "- [x] a\n- [ ] b\n"),
        ("atajos al escribir", "", en("p", "## T", "<Enter>", "- x", "<Enter>", "[] y", "<Enter>", "<Enter>", "> c", "<Enter>", "<Enter>", "f"),
         "## T\n\n- x\n- [ ] y\n\n> c\n\nf"),
        ("etiqueta no es título", "", en("p", "#hola y **neg** fin"), "#hola y **neg** fin"),
        ("bloque de código nuevo", "a\n", en("p", "<Enter>", "```py", "<Enter>", "if x:", "<Enter>", "  y"), "a\n\n```py\nif x:\n  y\n```\n"),
        ("editar código", "```js\na\nb\n```\n", en("code.u", "c"), "```js\na\nbc\n```\n"),
        ("negrita", "uno dos\n", en("p", "<Control+Shift+ArrowLeft>", "<Control+b>"), "uno **dos**\n"),
        ("negrita y quitarla", "uno dos\n", en("p", "<Control+Shift+ArrowLeft>", "<Control+b>", "<Control+b>", "<End>", "!"), "uno dos!\n"),
        ("cursiva y código con botones", "uno\n", en("p", "<Shift+Home>", boton("Cursiva"), boton("Código")), "*`uno`*\n"),
        ("enlace web", "uno\n", en("p", "<Shift+Home>", boton("Enlace web"), "http://a.b"), "[uno](http://a.b)\n"),
        ("celda: barra escapada", T, en("td", "|x"), T.replace("1 ", "1\\|x ")),
        ("celda: tras un wikilink", T, en("td", " y", n=1), T.replace("al]]", "al]] y")),
        ("celda: vaciar y volver a escribir", T, en("td", "<Backspace>", "9"), T.replace("1", "9")),
        ("tabla: fila", T, en("td", boton("Añadir fila"), "z"), T.replace("]] |\n", "]] |\n| z |  |\n")),
        ("tabla: columna", T, en("td", boton("Añadir columna"), "z"), "| a |  | b |\n|:--| --- |---|\n| 1  | z | [[N\\|al]] |\n\nfin\n"),
        ("tabla: quitar fila", T, en("td", boton("Quitar fila")), "| a | b |\n|:--|---|\n\nfin\n"),
        ("tabla: quitar columna", T, en("td", boton("Quitar columna")), "| b |\n|---|\n| [[N\\|al]] |\n\nfin\n"),
        ("tabla: tabulador al final añade fila", T, en("td", "<Tab>", "q", n=1), T.replace("]] |\n", "]] |\n| q |  |\n")),
        ("tabla nueva", "a\n", en("p", boton("Tabla"), "!"), "a\n\n| !Columna 1 | Columna 2 |\n| --- | --- |\n|  |  |\n"),
        ("recuadro: solo su línea", "> [!tip] T\n>uno\n> dos\n>\n> - x\n", en(".cuerpo p", "!"), "> [!tip] T\n>uno\n> dos!\n>\n> - x\n"),
        ("recuadro: título", "> [!tip]\n> uno\n", en(".rotulo", "T"), "> [!tip] T\n> uno\n"),
        ("recuadro: párrafo nuevo y salir", "> [!tip] T\n> uno\n\nfin\n", en(".cuerpo p", "<Enter>", "dos", "<Enter>", "<Enter>", "tres"), "> [!tip] T\n> uno\n>\n> dos\n\ntres\n\nfin\n"),
        ("recuadro nuevo", "a\n", en("p", boton("Recuadro de aviso"), "ojo"), "a\n\n> [!warning] Atención\n> ojo\n"),
        ("borrar bloque", "a\n\nb\n\nc\n", en("p", boton("Borrar bloque"), n=1), "a\n\nc\n"),
        ("borrar el último bloque", "a\n\nb\n", en("p", boton("Borrar bloque"), n=1), "a\n"),
        ("añadir bloque debajo", "a\n\nb\n", en("p", boton("Añadir bloque debajo"), "x"), "a\n\nx\n\nb\n"),
        ("deshacer y rehacer", "a\n\nb\n", en("p", "x", "<Enter>", "y", "<Control+z>", "<Control+z>", "<Control+z>", "<Control+y>", "z"), "axz\n\nb\n"),
        ("pegar varias líneas", "a\n\nb\n", en("p", "<Enter>", pega("- x\r\n- y\r\n\r\nz")), "a\n\n- x\n- y\n\nz\n\nb\n"),
        ("pegar en una celda", T, en("td", pega("x\ny|z")), T.replace("1 ", "1x<br>y\\|z ")),
        ("apartado con botón", "a\n\nb\n", en("p", boton("Apartado")), "## a\n\nb\n"),
        ("bloque como fuente", "a\n\n<div>x</div>\n\nb\n", lambda ed: (pagina.locator(".fuente").click(), k.press("End"), k.type("!"), pagina.locator(".vivo p.u").first.click()), "a\n\n<div>x</div>!\n\nb\n"),
        ("clic al final tras un wikilink", "ver [[a|b]]\n", lambda ed: (pagina.locator(".vivo p.u").click(position={"x": 500, "y": 12}), k.type(" x")), "ver [[a|b]] x\n"),
        ("clic al final tras negrita", "ver **b**\n", lambda ed: (pagina.locator(".vivo p.u").click(position={"x": 500, "y": 12}), k.type(" x")), "ver **b** x\n"),
        ("clic en mitad de una palabra en negrita", "**abcdefghij**\n", lambda ed: (medio(".vivo strong"), k.type("-")), "**abcd-efghij**\n"),
        ("flechas entre bloques", "uno\n\n- a\n\n| x |\n|---|\n| y |\n\nfin\n", en("p", "<ArrowDown>", "1", "<ArrowDown>", "2", "<ArrowDown>", "3", "<ArrowDown>", "4", "<ArrowUp>", "5"), None),
        ("CRLF", "# A\r\n\r\nuno\r\n", en("p", "!"), "# A\r\n\r\nuno!\r\n"),
        ("saltos mezclados", "# A\r\nuno\n\ndos\r\nfin", en("p", "!", n=1), "# A\r\nuno\n\ndos\r\nfin!"),
        ("sin salto final", "uno\n\ndos", en("p", "!"), "uno!\n\ndos"),
        ("sangrado en lista", "- a\n  ```\n  x\n  ```\n- b\n", en("code.u", "<Enter>", "y"), "- a\n  ```\n  x\n  y\n  ```\n- b\n"),
    ]:
        caso(pagina, base, vault, *c)

    def sugerida(ed):
        en("td", " [[prueba destino")(ed)
        pagina.locator(".sugerencias button").first.click()
    with open(os.path.join(vault, "Zz_Prueba_destino.md"), "w") as f:
        f.write("x\n")
    caso(pagina, base, vault, "sugerencia al escribir [[ en una celda", T, sugerida, T.replace("1 ", "1 [[Zz_Prueba_destino]] "))

    def markdown(ed):
        pagina.get_by_role("button", name="Markdown", exact=True).click()
        pagina.locator("textarea.papel").press("Control+End")
        k.type("dos")
        pagina.get_by_role("button", name="Nota", exact=True).click()
        en("p", "!", n=1)(ed)
    caso(pagina, base, vault, "modo Markdown y vuelta", "uno\n\n", markdown, "uno\n\ndos!")


def flujo(pagina, base, vault):
    """Borrador, aviso al salir, conflicto 409 y nota nueva."""
    k, rel = pagina.keyboard, "00_flujo.md"
    real = os.path.join(vault, rel)
    with open(real, "w") as f:
        f.write("uno\n\ndos\n")
    ed = Editor(pagina, base, vault, rel)
    comprobar("abrir no marca cambios", pagina.locator(".estado-nota").text_content() == "Guardado")
    ed.al_final(pagina.locator(".vivo p").first)
    k.type(" mío")
    pagina.wait_for_timeout(500)
    pagina.get_by_role("button", name="Cerrar", exact=True).click()
    comprobar("aviso al salir", pagina.locator("dialog.pregunta").is_visible())
    pagina.get_by_role("button", name="Salir con borrador").click()
    pagina.wait_for_selector(".documento")
    ed = Editor(pagina, base, vault, rel)
    comprobar("borrador recuperado", pagina.locator(".vivo p").first.text_content() == "uno mío")
    with open(real, "w") as f:
        f.write("uno\n\notro\n")
    k.press("Control+s")
    pagina.get_by_role("button", name="Comparar versiones").click()
    pagina.wait_for_timeout(400)
    comprobar("409 con comparación", pagina.locator(".diferencias").is_visible())
    pagina.get_by_role("button", name="Usar la del servidor").click()
    pagina.wait_for_timeout(200)
    comprobar("se carga la del servidor", pagina.locator(".vivo p").nth(1).text_content() == "otro")
    pagina.get_by_role("button", name="Recuperar lo mío").click()
    comprobar("se recupera lo mío", pagina.locator(".vivo p").first.text_content() == "uno mío")
    comprobar("se guarda lo mío", ed.guardar() == "uno mío\n\ndos\n".encode())
    pagina.goto(f"{base}/vault?nueva")
    pagina.locator(".nombre-nota").fill("Nota de prueba")
    k.press("Enter")
    k.press("Enter")
    k.type("Hola")
    pagina.get_by_role("button", name="Crear", exact=True).click()
    pagina.wait_for_selector(".documento")
    with open(os.path.join(vault, "Nota_de_prueba.md")) as f:
        t = f.read()
    comprobar("nota nueva", t.startswith("# Nota de prueba\n\nHola"), repr(t))


def main():
    from playwright.sync_api import sync_playwright

    origen = env().get("VAULT_DIR", "")
    if not os.path.isdir(origen):
        print("ERROR: VAULT_DIR no definido en .env")
        return 2
    tmp = tempfile.mkdtemp(prefix="atlas-prueba-")
    capturas = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.join(tmp, "capturas")
    os.makedirs(capturas, exist_ok=True)
    try:
        vault = os.path.join(tmp, "vault")
        rutas = copiar_notas(origen, vault)
        config.VAULT, config.APPS, config.COPIAS = vault, os.path.join(tmp, "apps"), os.path.join(tmp, "copias")
        config.STATIC, config.HOSTS = os.path.join(RAIZ, "static"), set()
        os.makedirs(config.APPS)
        srv = Servidor(("127.0.0.1", 0), Manejador)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        base = "http://127.0.0.1:%d" % srv.server_address[1]
        with sync_playwright() as p:
            nav = p.chromium.launch()
            errores = []

            def abrir(nombre):
                ancho, alto, tactil = TAMANOS[nombre]
                ctx = nav.new_context(viewport={"width": ancho, "height": alto}, has_touch=tactil, is_mobile=tactil)
                pag = ctx.new_page()
                pag.on("console", lambda m: m.type == "error" and "404" not in m.text and "403" not in m.text and "409" not in m.text and errores.append(f"{nombre}: {m.text[:200]}"))
                pag.on("pageerror", lambda e: errores.append(f"{nombre}: {str(e)[:300]}"))
                return pag

            pagina = abrir("escritorio")
            pagina.goto(base)
            notas = []
            for r in rutas:
                with open(os.path.join(vault, r), "rb") as f:
                    notas.append([r, f.read().decode("utf-8-sig").replace("\r\n", "\n").replace("\r", "\n")])
            notas += [[n, t.replace("\r\n", "\n")] for n, t in RARAS.items()]
            total = {"campos": 0, "fuentes": 0}
            malas = []
            for i in range(0, len(notas), 20):
                x = pagina.evaluate(JS_VUELTA, notas[i:i + 20])
                malas += x["fallos"]
                for c in total:
                    total[c] += x[c]
            comprobar(f"ida y vuelta de {len(rutas)} notas y {len(RARAS)} casos raros ({total['campos']} campos, {total['fuentes']} bloques como fuente)",
                      not malas, "\n".join(malas[:15]))

            # Lo mismo por el servidor: leer, pasar por el editor y guardar no cambia ni un byte.
            for n, t in RARAS.items():
                with open(os.path.join(vault, "zz_" + n), "wb") as f:
                    f.write(t.encode())
            distintas = pagina.evaluate("""async (rutas) => {
              const { crearVivo } = await import('/static/js/vivo.js'); const d = await import('/static/js/datos.js'); const mal = []; let n = 0;
              for (const r of rutas) {
                const a = await d.archivoFresco('vault', r).catch(() => ({})); if (!a.editable || a.truncated) continue;
                const v = crearVivo({ contexto: () => ({ root: 'vault', path: r, links: a.links }), alCambiar() {}, alMover() {} });
                v.poner(a.content.replace(/\\r\\n?/g, '\\n'));
                const g = await d.guardarNota(r, v.texto(), a.version); n++;
                if (g.version !== a.version) mal.push(r);
              } return [n, mal]; }""", rutas + ["zz_" + n for n in RARAS])
            comprobar(f"guardar sin tocar deja idénticas {distintas[0]} notas", not distintas[1], str(distintas[1][:10]))

            ediciones(pagina, base, vault, rutas)
            casos(pagina, base, vault)
            flujo(pagina, base, vault)

            muestra = "00_muestra.md"
            with open(os.path.join(vault, muestra), "w") as f:
                f.write("---\ntipo: guía\nestado: activo\n---\n\n#proyecto\n\n# Guía de muestra\n\nTexto con **negrita**, *cursiva*, `código`, un enlace a [[Zz_Prueba_destino|otra nota]] y [la web](https://example.com).\n\n"
                        "## Tareas\n\n- [x] Hecha\n- [ ] Pendiente con un texto bastante largo que tiene que ocupar más de una línea en el móvil\n  - Dentro\n    1. Uno\n    2. Dos\n\n"
                        "## Tabla\n\n| Servicio | Puerto | Estado | Notas |\n|---|---:|---|---|\n| Atlas | 8109 | Activo | Visor y **editor** |\n| Copias | 9000 | Activo |  |\n\n"
                        "> [!warning] Atención\n> Revisar antes de guardar.\n\n> Una cita sencilla.\n\n```bash\ncd /srv && ls -la | wc -l\n```\n\n```mermaid\ngraph LR\n  A --> B\n```\n\n---\n\nFin.\n")
            for nombre in TAMANOS:
                pag = pagina if nombre == "escritorio" else abrir(nombre)
                ed = Editor(pag, base, vault, muestra)
                pag.wait_for_timeout(900)
                pag.screenshot(path=os.path.join(capturas, f"{nombre}-1.png"))
                celda = pag.locator(".vivo td").nth(3)
                celda.scroll_into_view_if_needed()
                (celda.click if nombre == "escritorio" else celda.tap)()
                pag.keyboard.press("End")
                pag.keyboard.type(" ok")
                pag.wait_for_timeout(300)
                pag.screenshot(path=os.path.join(capturas, f"{nombre}-2.png"))
                una_linea(f"{nombre}: tocar una celda y escribir", ed, lambda l: l.replace("**editor**", "**editor** ok"))
                pag.locator(".final-nota").evaluate("e => e.scrollIntoView({ block: 'end' })")
                pag.wait_for_timeout(1500)
                pag.screenshot(path=os.path.join(capturas, f"{nombre}-3.png"))
                ancho = pag.evaluate("[document.documentElement.scrollWidth - innerWidth, document.querySelector('.vivo').scrollWidth - document.querySelector('.vivo').clientWidth]")
                comprobar(f"{nombre}: sin desbordes", max(ancho) <= 1, str(ancho))
                with open(ed.real, "wb") as f:
                    f.write(ed.antes)
            comprobar("sin errores de consola", not errores, "\n".join(dict.fromkeys(errores[:10])))
            nav.close()
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    print(f"\n{len(fallos)} fallos" if fallos else "\nTodo bien")
    return 1 if fallos else 0


if __name__ == "__main__":
    sys.exit(main())
