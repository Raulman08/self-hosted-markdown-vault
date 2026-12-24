// Editor visual: se escribe sobre la nota ya dibujada. Cada texto es un campo propio y
// cada cambio toca solo su pieza (ver bloques.js); el resto de la nota no se reescribe.
import { h } from './util.js';
import { icono } from './iconos.js';
import { convertir, cajaCodigo, datosRecuadro } from './markdown.js';
import { normalizar, resaltar } from './codigo.js';
import * as B from './bloques.js';
import { pintarLinea, mismoDibujo, posicion, revelar, seleccionar, colaOculta, rectCursor } from './linea.js';

const mac = /Mac|iPhone|iPad/.test(navigator.platform);
const LLANO = (() => { const d = h('div', { contenteditable: 'plaintext-only' }); return d.contentEditable === 'plaintext-only' ? 'plaintext-only' : 'true'; })();
const DE_TEXTO = new Set(['parrafo', 'titulo', 'fila']);
const PARADAS = '.u, .fuente, .regla';

/** opciones: { contexto() -> { root, path, links }, alCambiar(texto), alMover({ tabla }) } */
export function crearVivo({ contexto, alCambiar, alMover }) {
  const el = h('div', { class: 'prosa' });
  const caja = h('div', { class: 'vivo', role: 'group', 'aria-label': 'Nota editable' }, el,
    h('div', { class: 'final-nota', onclick: () => alFinal() }));
  const raiz = { piezas: [], el, padre: null };
  const unidades = new WeakMap(); // elemento editable -> unidad
  const duenos = new WeakMap();   // elemento de bloque -> { p, cont }
  let ultima = null;              // { u, i, f }: dónde estaba el cursor
  let componiendo = false;

  const texto = () => B.unir(raiz.piezas);

  /* ---------- Dibujo ---------- */

  function dibujarUnidad(u) {
    const s = u.leer();
    if (u.tipo === 'codigo') {
      const html = resaltar(s, normalizar(u.p.lang));
      if (html) u.el.innerHTML = html; else u.el.textContent = s;
      if (s.endsWith('\n')) u.el.append(h('br'));
    } else u.el.replaceChildren(...pintarLinea(s, { ...contexto(), celda: u.tipo === 'celda' }).childNodes);
  }

  function unidad(etq, attrs, p, cont, tipo = p.tipo, leer = () => p.txt, escribir = (s) => { p.txt = s; }) {
    const e = h(etq, { ...attrs, class: `u ${attrs.class || ''}`, contenteditable: LLANO, spellcheck: 'true', autocapitalize: 'sentences' });
    const u = { el: e, p, cont, tipo, leer, escribir };
    unidades.set(e, u);
    dibujarUnidad(u);
    return e;
  }

  function dibujarFila(p, cont) {
    const hecha = /x/i.test(p.casilla);
    const punto = p.casilla
      ? h('button', { class: `casilla${hecha ? ' si' : ''}`, type: 'button', role: 'checkbox', 'aria-checked': String(hecha), 'aria-label': 'Tarea hecha', onpointerdown: (e) => e.preventDefault(), onclick: () => {
        p.casilla = p.casilla.replace(/\[.\]/, /x/i.test(p.casilla) ? '[ ]' : '[x]');
        const si = /x/i.test(p.casilla);
        const b = p.el.querySelector('.casilla');
        b.classList.toggle('si', si);
        b.setAttribute('aria-checked', String(si));
        b.replaceChildren(...(si ? [icono('hecho', 12)] : []));
        p.el.classList.toggle('cumplida', si);
        cambio();
      } }, hecha && icono('hecho', 12))
      : h('span', { class: 'vineta', 'aria-hidden': 'true' });
    return h('div', { class: `fila${hecha ? ' cumplida' : ''}` }, punto, unidad('div', {}, p, cont));
  }

  function dibujarTabla(p, cont) {
    const al = B.alineacion(p);
    const cols = p.filas[0].celdas.length;
    const dibujar = (etq, f, i) => h('tr', {}, Array.from({ length: cols }, (_, c) => {
      const td = unidad(etq, { align: al[c] }, p, cont, 'celda', () => f.celdas[c]?.t || '',
        (s) => B.escribirCelda(f, c, s));
      Object.assign(unidades.get(td), { fila: i, col: c });
      return td;
    }));
    return h('div', { class: 'tabla' }, h('table', {}, h('thead', {}, dibujar('th', p.filas[0], 0)),
      h('tbody', {}, p.filas.slice(2).map((f, i) => dibujar('td', f, i + 2)))));
  }

  function dibujarDentro(p, clase) {
    const c = { piezas: p.dentro, el: h('div', { class: clase }), padre: p, fuera: null };
    p.cont = c;
    pintar(c);
    return c.el;
  }

  function dibujarFuente(p, cont) {
    const vista = convertir(p.txt, { ...contexto(), sinTitulo: true }).cuerpo;
    vista.querySelectorAll('[id]').forEach((x) => x.removeAttribute('id'));
    const visible = vista.textContent.trim() || vista.querySelector('img, .diagrama');
    const b = h('div', { class: 'fuente', tabindex: '0', role: 'button', 'aria-label': 'Editar el texto de este bloque', title: 'Editar el texto de este bloque' },
      ...(visible ? vista.childNodes : [h('pre', { class: 'crudo' }, p.txt)]));
    b.addEventListener('click', (e) => {
      if (e.target.closest('.ampliar, textarea')) return;
      e.preventDefault();
      e.stopPropagation();
      abrirFuente(p, cont);
    }, true);
    return b;
  }

  function abrirFuente(p, cont) {
    if (p.el.querySelector('.papel-bloque')) return;
    const ta = h('textarea', { class: 'papel-bloque', spellcheck: 'false', autocapitalize: 'off', 'aria-label': 'Texto Markdown del bloque' });
    ta.value = p.txt;
    const medir = () => { ta.style.height = 'auto'; ta.style.height = `${ta.scrollHeight}px`; };
    ta.addEventListener('input', () => { p.txt = ta.value; medir(); cambio('teclear'); });
    p.el.replaceChildren(ta);
    p.el.removeAttribute('role');
    p.el.removeAttribute('tabindex');
    medir();
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(0, 0);
    aLaVista(p.el);
    duenos.set(p.el, { p, cont });
  }

  function dibujar(p, cont) {
    switch (p.tipo) {
      case 'parrafo': return unidad('p', { 'data-vacio': 'Escribe algo' }, p, cont);
      case 'titulo': return unidad(`h${p.nivel}`, { 'data-vacio': 'Apartado' }, p, cont);
      case 'fila': return dibujarFila(p, cont);
      case 'tabla': return dibujarTabla(p, cont);
      case 'codigo': {
        const c = unidad('code', { spellcheck: 'false' }, p, cont);
        for (const a of ['spellcheck', 'autocorrect', 'autocapitalize']) c.setAttribute(a, a === 'spellcheck' ? 'false' : 'off');
        return cajaCodigo(p.lang, () => p.txt, h('pre', {}, c));
      }
      case 'cita': {
        if (p.pre == null) return h('blockquote', {}, dibujarDentro(p, 'cuerpo-cita'));
        const [ico, nombre, color] = datosRecuadro(p.clase);
        return h('aside', { class: `recuadro ${color}` },
          h('div', { class: 'cabeza' }, icono(ico, 18), unidad('span', { class: 'rotulo', 'data-vacio': nombre }, p, cont, 'rotulo')), dibujarDentro(p, 'cuerpo'));
      }
      case 'sangria': return h('div', { class: 'en-lista' }, dibujarDentro(p, 'cuerpo-lista'));
      case 'regla': return h('div', { class: 'regla', tabindex: '0', role: 'separator', 'aria-label': 'Línea divisoria' }, h('hr'));
      case 'fuente': return dibujarFuente(p, cont);
      default: return h('div', { hidden: true });
    }
  }

  /** Pone el DOM de un contenedor al día: solo se dibujan las piezas nuevas o marcadas (el = null). */
  function pintar(cont) {
    if (!cont.piezas.some((p) => p.tipo !== 'hueco')) cont.piezas.push(B.parrafo());
    B.nivelar(cont.piezas);
    for (const p of cont.piezas) {
      if (!p.el) { p.el = dibujar(p, cont); p.el.classList.add('b'); }
      duenos.set(p.el, { p, cont });
      if (p.nivel != null && p.tipo !== 'titulo') p.el.style.setProperty('--n', p.nivel);
      if (p.tipo === 'fila' && !p.casilla) p.el.firstChild.textContent = p.n == null ? '•' : `${p.n}.`;
    }
    const quedan = new Set(cont.piezas.map((p) => p.el));
    for (const x of [...cont.el.children]) if (!quedan.has(x)) x.remove();
    let ref = cont.el.firstChild;
    for (const p of cont.piezas) if (p.el === ref) ref = ref.nextSibling; else cont.el.insertBefore(p.el, ref);
  }

  const contDe = (p) => duenos.get(p.el)?.cont;
  const redibujar = (p, cont = contDe(p)) => { p.el = null; pintar(cont); };

  /* ---------- Historial propio: el del navegador no entiende los cambios de estructura ---------- */

  let hist = [];
  let k = -1;
  let antes = { tipo: null, t: 0, el: null };
  const lista = () => [...el.querySelectorAll('.u')];
  const marcaCursor = () => (ultima ? { n: lista().indexOf(ultima.u.el), i: ultima.i } : null);

  function cambio(tipo = 'otro') {
    const t = texto();
    recordar();
    if (hist[k]?.t === t) return;
    const quien = document.activeElement;
    const junta = tipo === 'teclear' && antes.tipo === tipo && antes.el === quien && Date.now() - antes.t < 700 && k > 0;
    hist.length = k + 1;
    if (junta) hist[k] = { t, c: marcaCursor() }; else { hist.push({ t, c: marcaCursor() }); k++; }
    if (hist.length > 200) { hist.shift(); k--; }
    antes = { tipo, t: Date.now(), el: quien };
    alCambiar(t);
  }

  function cargar(t) {
    const nuevas = B.trocear(t, true);
    const clave = (p) => `${p.tipo}\0${B.cuerpoDe(p)}\0${p.post}`;
    const viejas = raiz.piezas.filter((p) => !B.vacia(p));
    let i = 0;
    while (i < viejas.length && i < nuevas.length && clave(viejas[i]) === clave(nuevas[i])) { nuevas[i] = viejas[i]; i++; }
    for (let j = 1; j <= Math.min(viejas.length, nuevas.length) - i && clave(viejas.at(-j)) === clave(nuevas.at(-j)); j++) nuevas[nuevas.length - j] = viejas.at(-j);
    raiz.piezas = nuevas;
    pintar(raiz);
  }

  function mover(d) {
    if (!hist[k + d]) return;
    k += d;
    antes = {};
    cargar(hist[k].t);
    const c = hist[k].c || hist[k - d].c;
    const u = c && unidades.get(lista()[c.n]);
    if (u) enfocar(u, Math.min(c.i, u.leer().length));
    alCambiar(hist[k].t);
  }

  /* ---------- Cursor ---------- */

  function seleccion() {
    const s = getSelection();
    const e = s.anchorNode && (s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement)?.closest('.u');
    const u = e && el.contains(e) && unidades.get(e);
    if (!u || !e.contains(s.focusNode)) return null;
    const a = posicion(e, s.anchorNode, s.anchorOffset);
    const b = s.isCollapsed ? a : posicion(e, s.focusNode, s.focusOffset);
    return { u, i: Math.min(a, b), f: Math.max(a, b) };
  }
  function recordar() { const s = seleccion(); if (s) ultima = s; return s; }

  function aLaVista(e) {
    const s = getSelection();
    const r = (e.contains(s.focusNode) && rectCursor()) || e.getBoundingClientRect();
    const c = caja.getBoundingClientRect();
    if (r.bottom > c.bottom - 24) caja.scrollTop += r.bottom - c.bottom + 48;
    else if (r.top < c.top + 8) caja.scrollTop -= c.top + 32 - r.top;
  }

  function enfocar(u, i = 0, f = i) {
    if (ultima && ultima.u !== u) revelar(ultima.u.el, null);
    u.el.focus({ preventScroll: true });
    seleccionar(u.el, i, f);
    ultima = { u, i, f };
    aLaVista(u.el);
    alMover({ tabla: u.tipo === 'celda' });
  }

  /** Lleva el cursor a un elemento parable: texto, bloque de fuente o línea divisoria. */
  function parar(e, alFin) {
    const u = unidades.get(e);
    if (u) enfocar(u, alFin ? u.leer().length : 0);
    else if (e) { e.focus({ preventScroll: true }); aLaVista(e); }
  }
  function enfocarPieza(p, i = 0) {
    const e = p.el.matches(PARADAS) ? p.el : p.el.querySelector(PARADAS);
    const u = unidades.get(e);
    if (u) enfocar(u, Math.min(i, u.leer().length)); else parar(e);
  }
  function vecina(e, d) { const l = [...el.querySelectorAll(PARADAS)]; return l[l.indexOf(e) + d]; }

  function alFinal() {
    const p = raiz.piezas.at(-1);
    if (p.tipo !== 'parrafo' || p.txt) insertar(raiz, raiz.piezas.length - 1, B.parrafo());
    else enfocarPieza(p);
  }

  const alSeleccionar = () => {
    if (!caja.isConnected || componiendo) return;
    const s = seleccion();
    if (!s) return;
    if (ultima && ultima.u !== s.u) revelar(ultima.u.el, null);
    ultima = s;
    if (s.i === s.f) revelar(s.u.el, s.i);
    alMover({ tabla: s.u.tipo === 'celda' });
  };

  /** Al ir al final de un texto que acaba en negrita o enlace, se escribe fuera de él. */
  function salirDelFormato(tecla, e) {
    const s = seleccion();
    if (!s || s.i !== s.f || s.u.tipo === 'codigo') return;
    const largo = s.u.leer().length;
    // Un wikilink plegado no tiene letras propias: tocarlo, o tocar a su derecha, deja el cursor detrás.
    const w = !tecla && s.u.el.lastElementChild?.matches('.wiki') && [...s.u.el.lastElementChild.getClientRects()].at(-1);
    const trasWiki = w && e.clientY >= w.top && e.clientX >= w.left;
    const borde = largo - colaOculta(s.u.el, tecla || trasWiki);
    if (s.i < largo && (tecla ? s.i >= borde : s.i === borde)) enfocar(s.u, largo);
  }

  /* ---------- Escribir ---------- */

  const DE_UNA_LINEA = new Set(['titulo', 'celda', 'rotulo']);

  /** Sustituye [i, f) por `s` y deja el cursor detrás. */
  function meter(u, s, i, f) {
    if (u.tipo === 'celda') s = B.escaparBarras(s.replace(/\n+/g, '<br>'));
    else if (DE_UNA_LINEA.has(u.tipo)) s = s.replace(/\n+/g, ' ');
    const t = u.leer();
    u.escribir(t.slice(0, i) + s + t.slice(f));
    dibujarUnidad(u);
    enfocar(u, i + s.length);
    cambio();
  }

  const PREFIJO = /^(?:(#{1,6})|([-*+]|\d{1,9}[.)])|(>)|(\[[ xX]?\])) $/;

  /** «## », «- », «1. », «> » o «[ ] » al empezar un párrafo lo convierten. */
  function atajoDeBloque(u, i) {
    const s = u.leer();
    const m = PREFIJO.exec(s.slice(0, i));
    const { p, cont } = u;
    if (!m) return false;
    const resto = s.slice(i);
    const casilla = m[4] && (/x/i.test(m[4]) ? '[x] ' : '[ ] ');
    if (p.tipo === 'fila') {
      if (!casilla || p.casilla) return false;
      p.casilla = casilla;
      p.txt = resto;
      redibujar(p, cont);
      enfocarPieza(p);
    } else if (p.tipo === 'parrafo') {
      const n = m[1] ? B.titulo(m[1].length, resto) : m[3] ? B.trocear(`> ${resto || 'x'}`)[0] : B.fila(resto, casilla ? { casilla } : { marca: m[2] });
      if (m[3] && !resto) Object.assign(n, { dentro: [], lineas: [{ pre: '> ', txt: '' }] });
      cambiarPieza(cont, p, n);
    } else return false;
    return true;
  }

  function alEscribir(e) {
    const u = unidades.get(e.target);
    if (!u) return;
    if (e.isComposing) { componiendo = true; u.escribir(u.tipo === 'celda' ? B.escaparBarras(u.el.textContent) : u.el.textContent); return cambio('teclear'); }
    componiendo = false;
    const pos = seleccion()?.i ?? null;
    let s = u.el.textContent;
    if (DE_UNA_LINEA.has(u.tipo)) s = s.replace(/\n/g, ' ');
    if (u.tipo === 'celda') s = B.escaparBarras(s);
    u.escribir(s);
    if (e.data?.endsWith(' ') && pos != null && atajoDeBloque(u, pos)) return cambio();
    if (u.tipo === 'codigo') { if (s.endsWith('\n') || s !== u.el.textContent) { dibujarUnidad(u); if (pos != null) seleccionar(u.el, pos); } }
    else {
      const nuevo = pintarLinea(s, { ...contexto(), celda: u.tipo === 'celda' });
      // Si el dibujo no cambia no se toca el DOM: así no se corta el autocorrector del teclado.
      if (!s) u.el.replaceChildren();
      else if (!mismoDibujo(u.el, nuevo)) u.el.replaceChildren(...nuevo.childNodes);
      if (pos != null && (!s || !u.el.contains(getSelection().anchorNode) || seleccion()?.i !== pos)) seleccionar(u.el, pos);
      else if (pos != null) revelar(u.el, pos);
    }
    cambio('teclear');
  }

  /* ---------- Estructura ---------- */

  function insertar(cont, i, q) {
    B.insertarTras(cont.piezas, i, q);
    pintar(cont);
    enfocarPieza(q);
    cambio();
  }

  function cambiarPieza(cont, p, ...nuevas) {
    B.sustituir(cont.piezas, cont.piezas.indexOf(p), nuevas);
    pintar(cont);
    enfocarPieza(nuevas[0]);
  }

  /** Quita una pieza y deja el cursor en la de al lado. */
  function eliminar(cont, p) {
    const i = cont.piezas.indexOf(p);
    B.quitar(cont.piezas, i);
    if (cont.padre && !cont.piezas.length && cont.padre.pre == null) return eliminar(contDe(cont.padre), cont.padre);
    pintar(cont);
    const a = cont.piezas[i - 1];
    if (a && a.tipo !== 'hueco') parar([...(a.el.matches(PARADAS) ? [a.el] : a.el.querySelectorAll(PARADAS))].at(-1), true);
    else enfocarPieza(cont.piezas[i] || cont.piezas.at(-1));
    cambio();
  }

  function intro(u, mayus) {
    const { p, cont, tipo } = u;
    const { i, f } = seleccion() || ultima;
    const s = u.leer();
    if (tipo === 'codigo') return meter(u, `\n${/^[ \t]*/.exec(s.slice(s.lastIndexOf('\n', i - 1) + 1, i))[0]}`, i, f);
    if (tipo === 'celda') {
      if (mayus) return meter(u, '\n', i, f);
      if (p.filas[u.fila ? u.fila + 1 : 2]) return irACelda(p, u.fila ? u.fila + 1 : 2, u.col);
      const sig = vecina(lista().findLast((x) => p.el.contains(x)), 1);
      return sig ? parar(sig) : insertar(cont, cont.piezas.indexOf(p), B.parrafo());
    }
    if (tipo === 'rotulo') return enfocarPieza(p.dentro.find((x) => x.tipo !== 'hueco'));
    if (mayus && tipo !== 'titulo') return meter(u, `\n${tipo === 'fila' ? ' '.repeat((p.sangria + p.marca).length + 1) : ''}`, i, f);

    const pos = cont.piezas.indexOf(p);
    if (tipo === 'fila' && !s) return p.nivel ? sangrar(u, -1) : (cambiarPieza(cont, p, B.parrafo()), cambio());
    if (tipo === 'parrafo') {
      const v = /^(`{3,}|~{3,})([\w+-]*)$/.exec(s);
      if (v) { cambiarPieza(cont, p, ...B.trocear(`${s}\n\n${v[1]}`)); return cambio(); }
      // Intro en un párrafo vacío al final de una cita o recuadro sale de él.
      if (!s && cont.padre && pos === cont.piezas.length - 1 && pos > 0) {
        const fuera = contDe(cont.padre);
        B.quitar(cont.piezas, pos);
        pintar(cont);
        return insertar(fuera, fuera.piezas.indexOf(cont.padre), B.parrafo());
      }
    }
    if (!i && s && i === f && tipo !== 'fila') {
      insertar(cont, pos - 1, B.parrafo());
      return enfocar(unidades.get(p.el), 0);
    }
    const derecha = s.slice(f).replace(/^[ \t]+/, '');
    u.escribir(s.slice(0, i));
    dibujarUnidad(u);
    revelar(u.el, null);
    insertar(cont, pos, tipo === 'fila'
      ? B.fila(derecha, { ...p, marca: p.n == null ? p.marca : `${parseInt(p.marca, 10) + 1}${p.marca.at(-1)}`, hueco: p.hueco || ' ', casilla: p.casilla && '[ ] ' })
      : B.parrafo(derecha));
  }

  /** Retroceso al principio de un texto: quita su formato o lo une con el de antes. */
  function retroceso(u) {
    const { p, cont, tipo } = u;
    const i = cont.piezas.indexOf(p);
    const a = cont.piezas[i - 1];
    if (tipo === 'celda' || tipo === 'rotulo') return;
    if (tipo === 'codigo') { if (!p.txt) { cambiarPieza(cont, p, B.parrafo()); cambio(); } return; }
    if (tipo === 'fila' && p.nivel) return sangrar(u, -1);
    if (tipo !== 'parrafo') { cambiarPieza(cont, p, B.parrafo(p.txt.replace(/\n[ \t]+/g, '\n'))); return cambio(); }
    if (!a || a.tipo === 'hueco') {
      if (!cont.padre || cont.padre.tipo === 'sangria') return;
      if (cont.padre.pre != null) { if (cont.padre.txt || !B.vacia(p) || cont.piezas.length > 1) return parar(vecina(u.el, -1), true); }
      cambiarPieza(contDe(cont.padre), cont.padre, ...cont.piezas.map((x) => { x.el = null; return x; }));
      return cambio();
    }
    if (B.vacia(p)) return eliminar(cont, p);
    if (!DE_TEXTO.has(a.tipo)) return a.tipo === 'regla' ? (B.quitar(cont.piezas, i - 1), pintar(cont), cambio()) : parar(vecina(u.el, -1), true);
    const n = a.txt.length;
    const s = a.tipo === 'titulo' ? p.txt.replace(/\n/g, ' ') : p.txt;
    a.txt += s;
    a.post = p.post;
    cont.piezas.splice(i, 1);
    redibujar(a, cont);
    enfocarPieza(a, n);
    cambio();
  }

  function sangrar(u, d) {
    const { p, cont } = u;
    const i = cont.piezas.indexOf(p);
    const { i: pos } = seleccion() || ultima;
    const padre = cont.piezas.slice(0, i).findLast((x) => (x.tipo !== 'fila' && x.tipo !== 'sangria') || (x.tipo === 'fila' && x.nivel <= p.nivel + Math.min(d, 0)));
    if (padre?.tipo !== 'fila' || (d < 0 && !p.nivel) || (d > 0 && padre.nivel < p.nivel)) return;
    const vieja = p.sangria;
    const nueva = d < 0 ? padre.sangria : padre.sangria + (/\t/.test(vieja) ? '\t' : ' '.repeat(padre.marca.length + Math.min(4, padre.hueco.length || 1)));
    const nivel = p.nivel;
    for (let j = i; j < cont.piezas.length; j++) {
      const x = cont.piezas[j];
      if (j > i && !(x.tipo === 'fila' && x.nivel > nivel) && !(x.tipo === 'sangria' && x.nivel >= nivel)) break;
      B.desplazar(x, vieja, nueva);
    }
    pintar(cont);
    enfocar(u, pos);
    cambio();
  }

  const irACelda = (p, f, c) => parar(p.el.querySelectorAll('tr')[f ? f - 1 : 0]?.children[c]);

  function enTabla(accion) {
    const u = seleccion()?.u || ultima?.u;
    if (u?.tipo !== 'celda' || !u.el.isConnected) return;
    const { p, fila, col } = u;
    let [f, c] = [fila, col];
    if (accion === 'fila') { B.nuevaFila(p, fila); f = Math.max(fila, 1) + 1; }
    else if (accion === 'columna') { B.nuevaColumna(p, col); c = col + 1; }
    else if (accion === 'quitar-fila') {
      if (!fila) return;
      p.filas.splice(fila, 1);
      f = p.filas[fila] ? fila : fila === 2 ? 0 : fila - 1;
    } else { if (p.filas[0].celdas.length < 2) return; B.quitarColumna(p, col); c = Math.max(0, col - 1); }
    redibujar(p);
    irACelda(p, f, c);
    cambio();
  }

  function tabulador(u, d) {
    if (u.tipo === 'fila') { sangrar(u, d); return true; }
    if (u.tipo === 'codigo' && d > 0) { const { i, f } = seleccion(); meter(u, '  ', i, f); return true; }
    if (u.tipo !== 'celda') return false;
    const v = vecina(u.el, d);
    if (v && u.p.el.contains(v)) parar(v, true);
    else if (d > 0) { ultima = { u, i: 0, f: 0 }; B.nuevaFila(u.p, u.fila); redibujar(u.p); irACelda(u.p, Math.max(u.fila, 1) + 1, 0); cambio(); }
    return true;
  }

  /** Bloque donde está el cursor, o el último de la nota. */
  function actual() {
    const e = el.contains(document.activeElement) ? document.activeElement : ultima?.u.el;
    const b = e?.isConnected && e.closest('.b');
    return (b && duenos.get(b)) || { p: raiz.piezas.at(-1), cont: raiz };
  }

  /** Convierte el bloque actual (titular, lista, tarea) o inserta uno nuevo después. */
  function bloque(tipo) {
    const { p, cont } = actual();
    const pos = ultima?.u.p === p ? ultima.i : 0;
    const t = p.txt;
    let n = null;
    if (DE_TEXTO.has(p.tipo) && /^(titular|lista|tarea)$/.test(tipo)) {
      const llano = t.replace(/\n[ \t]+/g, '\n');
      if (tipo === 'titular') n = p.tipo !== 'titulo' ? B.titulo(2, t.replace(/\n\s*/g, ' ')) : p.nivel < 3 ? B.titulo(p.nivel + 1, t) : B.parrafo(t);
      else if (p.tipo !== 'fila') n = B.fila(t, { casilla: tipo === 'tarea' ? '[ ] ' : '' });
      else if (tipo === 'tarea') n = B.fila(t, { ...p, casilla: p.casilla ? '' : '[ ] ' });
      else n = p.casilla || p.n != null ? B.fila(t, { ...p, marca: '-', casilla: '' }) : B.parrafo(llano);
      cambiarPieza(cont, p, n);
      enfocarPieza(n, pos);
      return cambio();
    }
    n = { parrafo: () => B.parrafo(), titular: () => B.titulo(2), lista: () => B.fila(), tarea: () => B.fila('', { casilla: '[ ] ' }),
      recuadro: () => B.trocear('> [!warning] Atención')[0], codigo: () => B.trocear('```\n\n```')[0],
      tabla: () => B.trocear('| Columna 1 | Columna 2 |\n| --- | --- |\n|  |  |')[0] }[tipo]();
    if (p.tipo === 'parrafo' && !p.txt && tipo !== 'parrafo') { cambiarPieza(cont, p, n); cambio(); } else insertar(cont, cont.piezas.indexOf(p), n);
    if (tipo === 'recuadro') enfocarPieza(n.dentro[0]);
  }

  /** Al salir de un bloque se vuelve a interpretar lo escrito, por si ya es otra cosa. */
  function asentar(p, cont) {
    if (!p.el?.isConnected || !cont.piezas.includes(p) || p.el.contains(document.activeElement)) return;
    if (p.tipo === 'codigo') return dibujarUnidad(unidades.get(p.el.querySelector('.u')));
    if (p.tipo !== 'parrafo' && p.tipo !== 'fuente') return;
    const i = cont.piezas.indexOf(p);
    if (p.tipo === 'fuente') {
      p.txt = p.txt.replace(/\n+$/, '');
      p.el = null;
      if (B.vacia(p)) { B.quitar(cont.piezas, i); pintar(cont); return cambio(); }
    } else if (B.vacia(p)) return;
    const nuevas = B.trocear(p.txt, cont === raiz && !i);
    if (nuevas.length > 1 || nuevas[0].tipo !== p.tipo) { nuevas.at(-1).post = p.post; cont.piezas.splice(i, 1, ...nuevas); }
    pintar(cont);
    cambio();
  }

  function pegar(e) {
    const u = unidades.get(e.target.closest?.('.u'));
    if (!u) return;
    e.preventDefault();
    const s = (e.clipboardData.getData('text/plain') || '').replace(/\r\n?/g, '\n').replaceAll('\0', '');
    const { i, f } = seleccion() || ultima;
    if (!s) return;
    if (!s.includes('\n') || !['parrafo', 'fila'].includes(u.tipo)) return meter(u, s, i, f);
    // Varias líneas: se interpretan como Markdown y sustituyen a la pieza.
    const { p, cont } = u;
    const t = u.leer();
    const fin = t.slice(f);
    let src = t.slice(0, i) + s.replace(/\n+$/, '') + fin;
    if (p.tipo === 'fila') {
      const pre = p.marca + (p.hueco || ' ') + p.casilla;
      src = pre + src.split('\n').map((l, j) => (!j || !l.trim() || /^\s/.test(l) || B.esItem(l) ? l : ' '.repeat(p.marca.length + 1) + l)).join('\n');
    }
    const nuevas = B.trocear(src);
    if (p.sangria) for (const n of nuevas) B.desplazar(n, '', p.sangria);
    B.sustituir(cont.piezas, cont.piezas.indexOf(p), nuevas);
    pintar(cont);
    const e2 = [...(nuevas.at(-1).el.matches(PARADAS) ? [nuevas.at(-1).el] : nuevas.at(-1).el.querySelectorAll(PARADAS))].at(-1);
    parar(e2, true);
    const u2 = unidades.get(e2);
    if (u2?.leer().endsWith(fin)) enfocar(u2, u2.leer().length - fin.length);
    cambio();
  }

  /* ---------- Teclado ---------- */

  /** Arriba y abajo pasan de un texto a otro conservando la columna. */
  function vertical(u, d) {
    const s = getSelection();
    if (!s.isCollapsed) return false;
    const c = rectCursor();
    const r = u.el.getBoundingClientRect();
    const alto = parseFloat(getComputedStyle(u.el).lineHeight) || 24;
    if (c && (d < 0 ? c.top - r.top > alto : r.bottom - c.bottom > alto)) return false;
    const x = c ? c.left : r.left;
    let v = vecina(u.el, d);
    if (u.tipo === 'celda') {
      const f = u.fila + d === 1 ? 1 + d : u.fila + d;
      if (f >= 0 && u.p.filas[f]) v = u.p.el.querySelectorAll('tr')[f ? f - 1 : 0].children[u.col];
      else { const l = [...u.p.el.querySelectorAll('.u')]; v = vecina(d < 0 ? l[0] : l.at(-1), d); }
    }
    if (!v) { if (d > 0 && u.tipo !== 'parrafo') { alFinal(); return true; } return false; }
    parar(v, d < 0);
    const w = unidades.get(v);
    if (!w || !w.leer()) return true;
    const q = v.getBoundingClientRect();
    const y = d < 0 ? q.bottom - alto / 2 : q.top + alto / 2;
    const donde = document.caretPositionFromPoint?.(x, y) || document.caretRangeFromPoint?.(x, y);
    const nodoDom = donde?.offsetNode || donde?.startContainer;
    if (nodoDom && v.contains(nodoDom)) enfocar(w, posicion(v, nodoDom, donde.offset ?? donde.startOffset));
    return true;
  }

  function envolver(a, b = a) {
    const s = seleccion() || ultima;
    if (!s?.u.el.isConnected || s.u.tipo === 'codigo') return;
    const { u, i, f } = s;
    const t = u.leer();
    const ya = t.slice(i - a.length, i) === a && t.slice(f, f + b.length) === b && (a !== '*' || t[i - 2] !== '*');
    if (ya) u.escribir(t.slice(0, i - a.length) + t.slice(i, f) + t.slice(f + b.length));
    else u.escribir(t.slice(0, i) + a + t.slice(i, f) + b + t.slice(f));
    dibujarUnidad(u);
    const d = ya ? -a.length : a.length;
    // Un enlace ya con texto pide la dirección: el cursor queda entre los paréntesis.
    if (b === ']()' && f > i) enfocar(u, f + d + 2); else enfocar(u, i + d, f + d);
    cambio();
  }

  function alPulsar(e) {
    if (e.isComposing || e.target.tagName === 'TEXTAREA') return;
    const orden = (mac ? e.metaKey : e.ctrlKey) && !e.altKey;
    const tecla = e.key.toLowerCase();
    let hecho = true;
    if (orden && tecla === 'z') mover(e.shiftKey ? 1 : -1);
    else if (orden && tecla === 'y') mover(1);
    else if (unidades.has(e.target)) hecho = enTexto(e, unidades.get(e.target), orden, tecla);
    else if (e.target.matches('.fuente, .regla')) {
      const { p, cont } = duenos.get(e.target);
      if (e.key === 'Enter') { if (p.tipo === 'fuente') abrirFuente(p, cont); else insertar(cont, cont.piezas.indexOf(p), B.parrafo()); }
      else if (e.key === 'Backspace' || e.key === 'Delete') eliminar(cont, p);
      else if (/^Arrow(Up|Left)$/.test(e.key)) parar(vecina(e.target, -1), true);
      else if (/^Arrow(Down|Right)$/.test(e.key)) { const v = vecina(e.target, 1); if (v) parar(v); else alFinal(); } else hecho = false;
    } else hecho = false;
    if (hecho) e.preventDefault();
  }

  function enTexto(e, u, orden, tecla) {
    if (orden && tecla === 'b' && !e.shiftKey) { envolver('**'); return true; }
    if (orden && tecla === 'i' && !e.shiftKey) { envolver('*'); return true; }
    if (e.key === 'Enter' && !orden) { intro(u, e.shiftKey); return true; }
    if (e.key === 'Tab' && !orden && !e.altKey) return tabulador(u, e.shiftKey ? -1 : 1);
    if (e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) { if (e.key !== 'Backspace') return false; }
    const s = seleccion();
    if (!s || s.i !== s.f) return false;
    const fin = s.i === u.leer().length;
    if (e.key === 'Backspace' && !s.i) { retroceso(u); return true; }
    if (e.key === 'Delete' && fin && u.tipo !== 'celda' && u.tipo !== 'codigo') {
      const v = unidades.get(vecina(u.el, 1));
      if (v && v.cont === u.cont && DE_TEXTO.has(v.tipo)) {
        if (v.tipo !== 'parrafo') cambiarPieza(v.cont, v.p, B.parrafo(v.p.txt));
        const w = unidades.get(vecina(u.el, 1));
        if (w) retroceso(w);
      }
      return true;
    }
    if (e.key === 'ArrowUp') return vertical(u, -1);
    if (e.key === 'ArrowDown') return vertical(u, 1);
    if (e.key === 'ArrowLeft' && !s.i) { const v = vecina(u.el, -1); if (v) parar(v, true); return !!v; }
    if (e.key === 'ArrowRight' && fin) { const v = vecina(u.el, 1); if (v) parar(v); return !!v; }
    return false;
  }

  // Los teclados táctiles pueden no mandar la tecla: estas órdenes llegan solo por aquí.
  function antesDeEscribir(e) {
    const u = unidades.get(e.target);
    if (!u || (e.isComposing && !/^insert(Paragraph|LineBreak)$/.test(e.inputType))) return;
    const s = seleccion();
    if (/^history/.test(e.inputType)) mover(e.inputType === 'historyUndo' ? -1 : 1);
    else if (/^insert(Paragraph|LineBreak)$/.test(e.inputType)) intro(u, false);
    else if (/^deleteContentBackward|^deleteWordBackward/.test(e.inputType) && s && !s.f) retroceso(u);
    else if (e.inputType === 'insertText' && e.data === '|' && u.tipo === 'celda' && s) meter(u, '|', s.i, s.f);
    else if (e.inputType === 'formatBold') envolver('**');
    else if (e.inputType === 'formatItalic') envolver('*');
    else if (!/^format|^insertFromDrop$/.test(e.inputType)) return;
    e.preventDefault();
  }

  el.addEventListener('beforeinput', antesDeEscribir);
  el.addEventListener('input', alEscribir);
  el.addEventListener('compositionstart', () => { componiendo = true; });
  el.addEventListener('compositionend', (e) => { componiendo = false; alEscribir({ target: e.target, data: e.data }); });
  el.addEventListener('keydown', alPulsar);
  el.addEventListener('keyup', (e) => { if (e.key === 'End' && !e.shiftKey) salirDelFormato(true); });
  el.addEventListener('click', (e) => salirDelFormato(false, e));
  el.addEventListener('paste', pegar);
  el.addEventListener('drop', (e) => { if (e.target.tagName !== 'TEXTAREA') e.preventDefault(); });
  el.addEventListener('focusout', (e) => {
    const b = e.target.closest?.('.b');
    const d = b && duenos.get(b);
    if (d) setTimeout(() => { if (d.p.el === b) asentar(d.p, d.cont); });
    const u = unidades.get(e.target);
    if (u) setTimeout(() => { if (document.activeElement !== u.el) revelar(u.el, null); });
  });

  return {
    el: caja, texto, bloque, envolver, enTabla,
    /** Muestra un texto nuevo entero (al abrir, al recuperar un borrador o al volver de Markdown). */
    poner(t) {
      cargar(t);
      if (hist[k]?.t === t) return;
      hist.length = k + 1;
      hist.push({ t, c: null });
      k++;
    },
    deshacer: () => mover(-1),
    rehacer: () => mover(1),
    borrar() { const { p, cont } = actual(); eliminar(cont, p); },
    /** El texto con el cursor, con la misma forma que un <textarea>. */
    campo() {
      const a = document.activeElement;
      if (a?.tagName === 'TEXTAREA' && el.contains(a)) return a;
      const s = seleccion() || (ultima?.u.el.isConnected ? ultima : null);
      if (!s) return null;
      return { value: s.u.leer(), selectionStart: s.i, selectionEnd: s.f, setSelectionRange: (i, f) => enfocar(s.u, i, f),
        insertar: (t) => { const x = seleccion() || ultima; meter(s.u, t, x.i, x.f); } };
    },
    enfocar(alFin) {
      if (ultima?.u.el.isConnected && !alFin) return enfocar(ultima.u, ultima.i, ultima.f);
      const l = lista();
      if (l.length) parar(alFin ? l.at(-1) : l[0], alFin);
    },
    montar: () => document.addEventListener('selectionchange', alSeleccionar),
    desmontar: () => document.removeEventListener('selectionchange', alSeleccionar),
    /** Solo para las pruebas: cada campo con su texto y una forma de escribir en él. */
    campos: () => lista().map((e) => unidades.get(e)),
  };
}
