import { h, nombreDe, limpio, iconoSeccion, iconoArchivo, esDiario } from './util.js';
import { icono } from './iconos.js';
import { arbol, href, inicio, espacioActual, ESPACIOS } from './datos.js';
import { abrirBuscador } from './buscador.js';

const lateral = document.getElementById('lateral');
const velo = document.getElementById('velo');
const fija = matchMedia('(min-width: 1000px)');
const movil = matchMedia('(max-width: 699.9px)');
const mac = /Mac|iPhone|iPad/.test(navigator.platform);
let abierta = false;
let oculta = false;
try { oculta = localStorage.getItem('atlas.lateral') === 'no'; } catch { /* visible */ }

/** Orden humano: carpetas primero, y el diario de lo más nuevo a lo más viejo. */
export function ordenar(hijos, path) {
  const diario = esDiario(path);
  return [...hijos].sort((a, b) => (a.type !== b.type ? (a.type === 'dir' ? -1 : 1)
    : (diario ? -1 : 1) * a.name.localeCompare(b.name, 'es', { numeric: true, sensitivity: 'base' })));
}

export function zonas(raiz, home) {
  const orden = (home?.sections || []).map((s) => s.path);
  const dirs = (raiz.children || []).filter((c) => c.type === 'dir' && (c.name[0] !== '.' || c.name === '.claude'));
  const pos = (n) => { const i = orden.indexOf(n.path); return i < 0 ? 99 : i; };
  return dirs.sort((a, b) => (a.name === '.claude') - (b.name === '.claude') || pos(a) - pos(b) || a.name.localeCompare(b.name, 'es'));
}

/** Los dos espacios: personal y compartido. */
export function selectorEspacio() {
  const actual = espacioActual();
  return h('nav', { class: 'segmentos espacios', 'aria-label': 'Espacio' }, Object.entries(ESPACIOS).map(([id, e]) => h('a', { href: e.inicio, 'aria-current': id === actual ? 'true' : null }, e.nombre)));
}

/** El sistema de Claude reúne lo de la vault y lo global, que vive en otra raíz. */
export const esSistemaClaude = (root, path) => root === 'vault' && path === '.claude';
let globales = [];

function rama(root, nodo, nivel, ico) {
  const nombre = nivel === 0 && root !== 'apps' ? limpio(nodo.name) : nombreDe(root, nodo);
  const enlace = h('a', { href: href(root, nodo.path), class: 'hoja', 'data-ruta': `${root}/${nodo.path}`, title: nombre },
    ico && icono(ico, 19), h('span', {}, nombre));
  if (nodo.type !== 'dir') return h('li', {}, h('div', { class: 'renglon', style: `--n:${nivel}` }, enlace));
  const sub = h('ul', { hidden: true });
  const boton = h('button', { class: 'abre', type: 'button', 'aria-expanded': 'false', 'aria-label': `Desplegar ${nombre}` }, icono('punta', 13));
  const li = h('li', {}, h('div', { class: 'renglon', style: `--n:${nivel}` }, enlace, nodo.children?.length ? boton : null), sub);
  li.desplegar = (si) => {
    if (si && !sub.childElementCount) {
      const hijos = ordenar(nodo.children || [], nodo.path).map((c) => rama(root, c, nivel + 1));
      if (esSistemaClaude(root, nodo.path) && globales.length) sub.append(h('li', { class: 'apartado' }, 'De la vault'), ...hijos, h('li', { class: 'apartado' }, 'Globales'), ...globales.map((c) => rama('claude', c, nivel + 1)));
      else sub.append(...hijos);
    }
    sub.hidden = !si;
    boton.setAttribute('aria-expanded', String(si));
  };
  boton.addEventListener('click', () => li.desplegar(sub.hidden));
  return li;
}

export async function pintarLateral() {
  const espacio = ESPACIOS[espacioActual()];
  const traer = (root) => (espacio.raices.includes(root) ? arbol(root).catch(() => null) : null);
  const [v, a, g, home] = await Promise.all([traer(espacio.notas), traer('apps'), traer('claude'), inicio().catch(() => null)]);
  if (espacio !== ESPACIOS[espacioActual()]) return; // se ha cambiado de espacio mientras cargaba
  globales = ordenar(g?.raiz.children || [], '');
  const sueltas = (v?.raiz.children || []).filter((c) => c.type === 'file' && /\.md$/i.test(c.name));
  lateral.replaceChildren(
    h('div', { class: 'cima-lateral' },
      h('a', { class: 'rotulo-atlas', href: espacio.inicio }, 'Atlas'),
      h('button', { class: 'redondo', type: 'button', 'aria-label': 'Ocultar barra lateral', title: 'Ocultar barra lateral', onclick: alternar }, icono('lateral'))),
    selectorEspacio(),
    h('button', { class: 'abre-buscador', type: 'button', onclick: () => abrirBuscador() }, icono('buscar', 17), h('span', {}, 'Buscar'), h('kbd', {}, mac ? '⌘K' : 'Ctrl K')),
    h('div', { class: 'arbol' },
      h('ul', {}, h('li', {}, h('div', { class: 'renglon', style: '--n:0' }, h('a', { href: espacio.inicio, class: 'hoja', 'data-ruta': '/' }, icono('inicio', 19), h('span', {}, 'Inicio'))))),
      h('h2', {}, h('a', { href: href(espacio.notas) }, 'Notas')),
      h('ul', {}, v ? zonas(v.raiz, home).map((n) => rama(espacio.notas, n, 0, iconoSeccion(n.path))) : null, sueltas.map((n) => rama(espacio.notas, n, 0, 'notas'))),
      a && h('h2', {}, h('a', { href: '/apps' }, 'Código')),
      a && h('ul', {}, a ? ordenar(a.raiz.children || [], '').map((n) => rama('apps', n, 0, n.type === 'dir' ? 'app' : iconoArchivo(n))) : null)));
}

export function situar(root, path) {
  lateral.querySelectorAll('.arbol [aria-current]').forEach((x) => x.removeAttribute('aria-current'));
  if (!root) {
    lateral.querySelector('[data-ruta="/"]')?.setAttribute('aria-current', 'page');
    return;
  }
  if (root === 'claude') lateral.querySelector('[data-ruta="vault/.claude"]')?.closest('li').desplegar?.(true);
  const partes = path.split('/');
  let e;
  for (let i = 1; i <= partes.length; i++) {
    const sig = lateral.querySelector(`[data-ruta="${CSS.escape(`${root}/${partes.slice(0, i).join('/')}`)}"]`);
    if (!sig) break;
    e = sig;
    sig.closest('li').desplegar?.(true);
  }
  if (!e) return;
  e.setAttribute('aria-current', 'page');
  const caja = lateral.querySelector('.arbol');
  const r = e.getBoundingClientRect();
  const c = caja.getBoundingClientRect();
  if (r.top < c.top + 20 || r.bottom > c.bottom - 40) caja.scrollTop += r.top - c.top - c.height / 3;
}

function aplicar() {
  const vista = !movil.matches && (fija.matches ? !oculta : abierta);
  document.documentElement.classList.toggle('con-lateral', fija.matches && !oculta);
  lateral.classList.toggle('abierta', vista);
  velo.classList.toggle('visto', vista && !fija.matches);
  lateral.inert = !vista;
}

export function alternar() {
  if (fija.matches) {
    oculta = !oculta;
    try { localStorage.setItem('atlas.lateral', oculta ? 'no' : 'si'); } catch { /* sin guardar */ }
  } else abierta = !abierta;
  aplicar();
}

export function recoger() {
  if (abierta) { abierta = false; aplicar(); }
}

velo.addEventListener('click', recoger);
fija.addEventListener('change', () => { abierta = false; aplicar(); });
movil.addEventListener('change', () => { abierta = false; aplicar(); });
aplicar();
