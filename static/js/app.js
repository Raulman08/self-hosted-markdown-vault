import { h } from './util.js';
import { icono } from './iconos.js';
import { leerRuta, arbol, href, esNotas, espacioActual, ESPACIOS, ErrorApi } from './datos.js';
import { vistaInicio, vistaSitio, vistaError, listaIndice } from './vistas.js';
import { pintarLateral, situar, alternar, recoger } from './lateral.js';
import { abrirBuscador, prepararBuscador } from './buscador.js';
import { bloqueDeLinea } from './markdown.js';
import { hoja } from './hoja.js';
import { vistaEditor } from './editor.js';
import { relevar } from './transicion.js';

const barra = document.getElementById('barra');
const carga = document.getElementById('carga');
const pestanas = document.getElementById('pestanas');
const calma = matchMedia('(prefers-reduced-motion: reduce)');
const desplazamientos = new Map();
let paso = history.state?.paso ?? 0;
let sentidoPaso = history.state?.s ?? 0; // cómo se entró en la página actual: al volver se deshace
let turno = 0;
let actual = null; // { clave, vista }
let espacioLateral = espacioActual();

history.scrollRestoration = 'manual';
const clave = () => location.pathname + location.search;

/* ---------- Barra superior ---------- */

function pintarBarra(v) {
  const { volver, migas = [], acciones = [], cerrar, estado } = v.barra;
  if (cerrar) {
    barra.replaceChildren(h('button', { class: 'cerrar-editor', type: 'button', onclick: cerrar }, 'Cerrar'), h('span', { class: 'rotulo-editor' }, h('b', {}, v.titulo), estado), h('div', { class: 'acciones' }, acciones));
    return;
  }
  const conIndice = v.indice?.length > 1;
  barra.replaceChildren(...[
    h('button', { class: 'redondo abre-lateral', type: 'button', 'aria-label': 'Mostrar barra lateral', title: 'Mostrar barra lateral', onclick: alternar }, icono('lateral')),
    volver && h('a', { class: 'volver', href: volver.href, 'aria-label': `Volver a ${volver.t}` }, icono('atras', 22), h('span', {}, volver.t)),
    migas.length ? h('nav', { class: 'migas', 'aria-label': 'Ruta' }, h('ol', {}, migas.map((m, i) => h('li', {}, i === migas.length - 1 ? h('span', { 'aria-current': 'page' }, m.t) : h('a', { href: m.href }, m.t))))) : null,
    h('span', { class: 'titulo-barra', 'aria-hidden': 'true' }, v.titulo),
    h('div', { class: 'acciones' }, acciones, conIndice && h('button', { class: 'accion abre-indice', type: 'button', 'aria-label': 'Índice de la nota', title: 'Índice', onclick: () => {
      const d = hoja('En esta nota', listaIndice(v.indice));
      d.querySelector(`a[href="#${CSS.escape(seccionActual || '')}"]`)?.setAttribute('aria-current', 'true');
    } }, icono('indice', 18), h('span', {}, 'Índice'))),
  ].filter(Boolean));
}

/** Pestaña de una ruta: 0 Inicio, 1 Notas, 2 Código; -1 si ninguna. */
const pestanaDe = (ruta) => (ruta.vista === 'inicio' ? 0 : ruta.root === 'apps' ? 2 : ruta.root ? 1 : -1);

function pintarPestanas(ruta) {
  const espacio = ESPACIOS[ruta.espacio || 'personal'];
  const [inicio, notas, codigo] = pestanas.children;
  inicio.href = espacio.inicio;
  notas.href = href(espacio.notas);
  codigo.hidden = !espacio.raices.includes('apps');
  const cual = pestanaDe(ruta);
  pestanas.style.setProperty('--cuantas', codigo.hidden ? 3 : 4);
  if (cual >= 0) pestanas.style.setProperty('--cual', cual);
  pestanas.classList.toggle('ninguna', cual < 0);
  [...pestanas.children].forEach((b, i) => (i === cual ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
}

pestanas.append(
  h('a', { href: '/' }, icono('inicio', 25), 'Inicio'),
  h('a', { href: '/vault' }, icono('notas', 25), 'Notas'),
  h('a', { href: '/apps' }, icono('codigo', 25), 'Código'),
  h('button', { type: 'button', onclick: () => abrirBuscador() }, icono('buscar', 25), 'Buscar'),
);

/* ---------- Saltos dentro del documento ---------- */

function destacar(el) {
  el.classList.remove('destello');
  el.getBoundingClientRect();
  el.classList.add('destello');
  setTimeout(() => el.classList.remove('destello'), 2200);
}

function irAncla(suave) {
  const id = decodeURIComponent(location.hash.slice(1));
  if (!id || !actual) return false;
  document.querySelectorAll('.linea.fijada').forEach((l) => l.classList.remove('fijada'));
  const linea = /^L(\d+)$/.exec(id);
  let el = document.getElementById(id);
  if (linea && actual.vista.esNota) {
    el = bloqueDeLinea(actual.vista.raiz, +linea[1], history.state?.q);
    if (el) destacar(el);
  } else if (linea && el) el.classList.add('fijada');
  if (!el) return false;
  for (let d = el.closest('details:not([open])'); d; d = d.parentElement.closest('details:not([open])')) d.open = true;
  el.scrollIntoView({ block: linea ? 'center' : 'start', behavior: suave && !calma.matches ? 'smooth' : 'instant' });
  // Los bloques con content-visibility ajustan su altura al pintarse: se corrige una vez.
  if (linea && !suave) requestAnimationFrame(() => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  return true;
}

/* ---------- Navegación ---------- */

let tCarga;
function cargando(si) {
  if (carga.classList.contains('arranque')) { // tapa la página hasta que está la primera vista
    if (si) return;
    carga.classList.add('fuera');
    setTimeout(() => { carga.hidden = true; carga.classList.remove('arranque', 'fuera'); }, 260);
    return;
  }
  clearTimeout(tCarga);
  if (si) tCarga = setTimeout(() => { carga.hidden = false; }, 350); else carga.hidden = true;
}

/** Cierra el editor: vuelve a la nota si se vino de ella; si no, la abre en su lugar. */
function cerrarEditor() {
  const destino = location.pathname;
  if (history.state?.desde === destino) atras(); else navegar(destino, { reemplazar: true });
}

async function salirEditor(destino, { creada } = {}) {
  actual = { ...actual, vista: { ...actual.vista, guardia: null } };
  if (creada) await pintarLateral();
  navegar(destino, { reemplazar: true });
}

async function mostrar({ sentido = 0 } = {}) {
  const yo = ++turno;
  const ruta = leerRuta();
  const clv = clave();
  pintarPestanas(ruta);
  cargando(true);
  let v;
  try {
    const p = new URLSearchParams(location.search);
    const mandos = { salir: salirEditor, cerrar: cerrarEditor };
    if (esNotas(ruta.root) && p.has('editar')) v = await vistaEditor({ root: ruta.root, path: ruta.path }, mandos);
    else if (esNotas(ruta.root) && p.has('nueva')) v = await vistaEditor({ root: ruta.root, carpeta: ruta.path, propuesta: p.get('nueva') }, mandos);
    else if (ruta.vista === 'inicio') v = await vistaInicio();
    else if (ruta.vista === 'sitio') v = await vistaSitio(ruta.root, ruta.path, { fuente: p.has('fuente') });
    else throw new ErrorApi(404);
  } catch (e) {
    if (!(e instanceof ErrorApi)) console.error(e);
    v = vistaError(e instanceof ErrorApi ? e.estado : -1, () => mostrar());
  }
  if (yo === turno && espacioLateral !== espacioActual()) {
    espacioLateral = espacioActual();
    await pintarLateral();
  }
  if (yo !== turno) return;
  actual?.vista.alDesmontar?.();
  actual = { clave: clv, vista: v };
  document.title = v.titulo === 'Atlas' ? 'Atlas' : `${v.titulo} · Atlas`;
  relevar(v.el, sentido, () => {
    document.body.classList.toggle('es-portada', v.clase === 'es-portada');
    document.body.classList.toggle('editando', v.clase === 'editando');
    pintarBarra(v);
    v.alMontar?.();
    if (!irAncla(false)) scrollTo({ top: desplazamientos.get(paso) || 0, behavior: 'instant' });
    alDesplazar();
  });
  cargando(false);
  recoger();
  situar(ruta.root, ruta.path || '');
}

/** 1 al entrar en un nivel, -1 al subir, ±2 a la pestaña de la derecha o la izquierda, 0 (fundido) entre espacios o desde la barra lateral. */
function sentidoHacia(u, menu) {
  const de = leerRuta();
  const a = leerRuta(u);
  const sube = location.pathname !== u.pathname && location.pathname.startsWith(`${u.pathname.replace(/\/$/, '')}/`);
  const salto = menu === 'pestanas' && pestanaDe(de) >= 0 ? pestanaDe(a) - pestanaDe(de) : 0;
  if (salto) return 2 * Math.sign(salto);
  if (de.espacio !== a.espacio || (menu && !(sube && de.root === a.root))) return 0;
  return a.vista === 'inicio' || sube ? -1 : 1;
}

let propio = false; // el próximo «atrás» lo pide la app, no un gesto
const atras = (n = -1) => { propio = true; history.go(n); };

let preguntando = false;
/** Pregunta antes de abandonar un editor con cambios. */
async function puedeSalir() {
  const g = actual?.vista.guardia;
  if (!g) return true;
  if (preguntando) return false;
  preguntando = true;
  try { return await g(); } finally { preguntando = false; }
}

export async function navegar(destino, { q, reemplazar, menu } = {}) {
  const u = new URL(destino, location.href);
  if (u.pathname + u.search !== clave() && !(await puedeSalir())) return;
  const mismaPagina = u.pathname + u.search === clave() && actual?.clave === clave();
  if (mismaPagina && u.hash === location.hash && !q) {
    if (!irAncla(true)) scrollTo({ top: 0, behavior: calma.matches ? 'instant' : 'smooth' });
    return;
  }
  if (u.href === location.href && !q) return; // doble toque: ya se está abriendo
  const s = reemplazar ? 0 : sentidoHacia(u, menu);
  const desde = clave();
  // Subir a la página de la que se vino es volver: recupera su desplazamiento.
  if (s === -1 && !u.hash && !actual?.vista.guardia && history.state?.desde === u.pathname + u.search) { atras(); return; }
  desplazamientos.set(paso, scrollY);
  if (reemplazar) history.replaceState({ ...history.state, paso, q }, '', u);
  else {
    paso += 1;
    desplazamientos.delete(paso);
    sentidoPaso = s;
    history.pushState({ paso, q, desde, s }, '', u);
  }
  if (mismaPagina) { irAncla(true); return; }
  mostrar({ sentido: s });
}
prepararBuscador(navegar);

document.addEventListener('click', (e) => {
  const et = e.target.closest?.('[data-buscar]');
  if (et) return abrirBuscador(et.dataset.buscar);
  const a = e.target.closest?.('a[href]');
  if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || a.target) return;
  const u = new URL(a.href, location.href);
  if (u.origin !== location.origin || /^\/(api|static)\//.test(u.pathname)) return;
  e.preventDefault();
  navegar(a.href, { reemplazar: !!a.dataset.reemplazar, menu: a.closest('.pestanas') ? 'pestanas' : !!a.closest('.espacios, .lateral') });
});

// Safari de iOS ya desliza la página en el gesto de borde: ahí se cambia sin animar.
// Las versiones que no lo indican se tratan como gesto, porque no hay forma de distinguirlo.
const iOS = /iPhone|iPad|iPod/.test(navigator.platform) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let toqueBorde = -Infinity;
addEventListener('touchstart', (e) => {
  const { clientX: x } = e.touches[0];
  if (x < 30 || x > innerWidth - 30) toqueBorde = e.timeStamp;
}, { passive: true, capture: true });
const yaAnimado = (e) => e.hasUAVisualTransition ?? iOS;

let permitido = null;
addEventListener('popstate', async (e) => {
  const destino = e.state?.paso ?? 0;
  if (permitido === 'vuelta') { permitido = null; return; } // se ha deshecho el «atrás» mientras se pregunta
  if (actual?.vista.guardia && actual.clave !== clave() && permitido !== destino) {
    const delta = paso - destino;
    if (delta) {
      permitido = 'vuelta';
      history.go(delta);
      await new Promise((r) => { addEventListener('popstate', r, { once: true }); setTimeout(r, 400); });
      if (await puedeSalir()) { permitido = destino; atras(-delta); }
      return;
    }
  }
  permitido = null;
  const gesto = !propio && (yaAnimado(e) || (iOS && e.timeStamp - toqueBorde < 1500));
  propio = false;
  desplazamientos.set(paso, scrollY);
  const sentido = destino < paso ? -sentidoPaso : e.state?.s ?? 0;
  paso = destino;
  sentidoPaso = e.state?.s ?? 0;
  if (actual?.clave === clave()) {
    if (!irAncla(false)) scrollTo({ top: desplazamientos.get(paso) || 0, behavior: 'instant' });
    return;
  }
  mostrar({ sentido: gesto ? null : sentido });
});

addEventListener('keydown', (e) => {
  const escribiendo = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable;
  if ((e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey) && !e.altKey) || (e.key === '/' && !escribiendo && !e.metaKey && !e.ctrlKey)) {
    e.preventDefault();
    abrirBuscador();
  } else if (e.key === 'Escape') recoger();
});

/* ---------- Al desplazarse: título en la barra e índice activo ---------- */

let seccionActual = '';
let pendiente = false;
function alDesplazar() {
  pendiente = false;
  const h1 = document.querySelector('#contenido h1');
  barra.classList.toggle('flota', scrollY > 6);
  barra.classList.toggle('con-titulo', !!h1 && h1.getBoundingClientRect().bottom < 54);
  if (!(actual?.vista.indice?.length > 1)) return;
  let id = '';
  for (const i of actual.vista.indice) {
    const t = document.getElementById(i.id);
    if (t && t.getBoundingClientRect().top < 130) id = i.id; else break;
  }
  if (innerHeight + scrollY >= document.documentElement.scrollHeight - 4 && scrollY > 0) id = actual.vista.indice.at(-1).id;
  if (id === seccionActual) return;
  seccionActual = id;
  const caja = document.querySelector('#contenido .margen');
  caja?.querySelector('[aria-current]')?.removeAttribute('aria-current');
  const a = id && caja?.querySelector(`.indice a[href="#${CSS.escape(id)}"]`);
  if (a) {
    a.setAttribute('aria-current', 'true');
    const y = a.offsetTop - caja.clientHeight / 2;
    if (caja.scrollHeight > caja.clientHeight) caja.scrollTo({ top: y, behavior: 'instant' });
  }
}
addEventListener('scroll', () => { if (!pendiente) { pendiente = true; requestAnimationFrame(alDesplazar); } }, { passive: true });

/* ---------- Arranque ---------- */

history.replaceState({ ...history.state, paso }, '');
const quiereBuscar = new URLSearchParams(location.search).has('buscar');
if (quiereBuscar) history.replaceState({ paso }, '', '/');
await Promise.all([pintarLateral(), mostrar({ sentido: null })]);
{ const r = leerRuta(); situar(r.root, r.path || ''); }
if (quiereBuscar) abrirBuscador();

// Al volver a la app tras un rato, se refresca el árbol.
let salida = Date.now();
document.addEventListener('visibilitychange', async () => {
  if (document.hidden) { salida = Date.now(); return; }
  if (Date.now() - salida < 60_000) return;
  await Promise.all(ESPACIOS[espacioActual()].raices.map(arbol)).catch(() => {});
  await pintarLateral();
  const r = leerRuta();
  situar(r.root, r.path || '');
  if (r.vista === 'inicio') { desplazamientos.set(paso, scrollY); mostrar(); }
});
