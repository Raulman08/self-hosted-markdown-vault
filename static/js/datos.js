// Acceso a la API, con una caché corta para que volver atrás sea inmediato.
import ajustes from '/api/ajustes.js';

const VIDA = 45_000;
const cache = new Map();

export class ErrorApi extends Error {
  constructor(estado, detalle) { super(`HTTP ${estado}`); this.estado = estado; this.detalle = detalle; }
}

async function pedir(url, opciones) {
  let r;
  try { r = await fetch(url, { headers: { Accept: 'application/json' }, ...opciones }); } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new ErrorApi(0);
  }
  if (!r.ok) {
    r.body?.cancel();
    throw new ErrorApi(r.status);
  }
  return r.json();
}

function conCache(url) {
  const c = cache.get(url);
  if (c && Date.now() - c.t < VIDA) return c.p;
  const p = pedir(url);
  cache.set(url, { t: Date.now(), p });
  p.catch(() => cache.delete(url));
  if (cache.size > 60) cache.delete(cache.keys().next().value);
  return p;
}

/* ---------- Espacios ---------- */

/** Cada espacio tiene su portada, sus notas y sus raíces. `notas` es la raíz editable. */
export const ESPACIOS = {
  personal: { nombre: ajustes.espacios.personal, inicio: '/', notas: 'vault', raices: ['vault', 'apps', 'claude'] },
  empresa: { nombre: ajustes.espacios.empresa, inicio: '/inicio/empresa', notas: 'empresa', raices: ['empresa'] },
};
export const espacioDe = (root) => Object.keys(ESPACIOS).find((e) => ESPACIOS[e].raices.includes(root));
export const esNotas = (root) => root === 'vault' || root === 'empresa';
export const espacioActual = () => leerRuta().espacio || 'personal';

const q = (o) => new URLSearchParams(o).toString();

export const inicio = (espacio = espacioActual()) => conCache(`/api/home?${q({ space: espacio })}`);
export const archivo = (root, path) => conCache(`/api/file?${q({ root, path })}`);
export const archivoFresco = (root, path) => pedir(`/api/file?${q({ root, path })}`, { cache: 'no-store' });

async function enviar(method, datos, url = '/api/file') {
  let r;
  try {
    r = await fetch(url, { method, headers: { 'Content-Type': 'application/json', 'X-Atlas-Edit': '1' }, body: JSON.stringify(datos) });
  } catch { throw new ErrorApi(0); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new ErrorApi(r.status, j.error);
  return j;
}
export const guardarNota = (path, content, version, root = 'vault') => enviar('PUT', { root, path, content, version });
export const crearNota = (path, content, root = 'vault') => enviar('POST', { root, path, content });
export const publicacion = () => pedir('/api/publicar', { cache: 'no-store' });
export const acciones = () => pedir('/api/acciones', { cache: 'no-store' });
export const pedirAccion = (accion, mas) => enviar('POST', { accion, ...mas }, '/api/acciones');
export const pedirPublicar = () => enviar('POST', {}, '/api/publicar');

/** Tras escribir, nada de lo guardado en memoria vale ya. */
export function olvidar() {
  cache.clear();
  for (const a of Object.values(arboles)) a.t = 0;
}

export const urlCruda = (root, path) => `/api/raw?${q({ root, path })}`;
export const buscar = (texto, signal) => pedir(`/api/search?${q({ q: texto, limit: 60, space: espacioActual() })}`, { signal });

/* ---------- Árboles ---------- */

const arboles = {};

export async function arbol(root) {
  const previo = arboles[root];
  if (previo && Date.now() - previo.t < VIDA) return previo;
  try {
    const raiz = await conCache(`/api/tree?${q({ root })}`);
    const indice = new Map();
    const porNombre = new Map();
    const anotar = (n, path) => {
      n.path = path;
      indice.set(path, n);
      if (n.type === 'file') {
        const clave = n.name.replace(/\.md$/i, '').toLowerCase();
        if (!porNombre.has(clave)) porNombre.set(clave, n);
      }
      n.total = n.type === 'file' ? 1 : 0;
      for (const c of n.children || []) {
        anotar(c, path ? `${path}/${c.name}` : c.name);
        n.total += c.total;
      }
    };
    anotar(raiz, '');
    arboles[root] = { t: Date.now(), raiz, indice, porNombre };
  } catch (e) {
    if (!previo) throw e;
  }
  return arboles[root];
}

/** Nodo del árbol; undefined si el árbol aún no se ha cargado, null si no existe. */
export function nodo(root, path) {
  const a = arboles[root];
  return a ? a.indice.get(path) ?? null : undefined;
}

export function porNombre(root, nombre) {
  const a = arboles[root];
  if (!a) return undefined;
  const limpio = nombre.replace(/\.md$/i, '');
  return a.indice.get(`${limpio}.md`) || a.indice.get(limpio) || a.porNombre.get(limpio.split('/').pop().toLowerCase()) || null;
}

export function readmeDe(n) {
  return (n.children || []).find((c) => c.type === 'file' && /^readme\.md$/i.test(c.name));
}

/* ---------- Direcciones ---------- */

const segmentos = (p) => p.split('/').map(encodeURIComponent).join('/');
export const href = (root, path = '', linea) => `/${root}${path ? `/${segmentos(path)}` : ''}${linea ? `#L${linea}` : ''}`;

export function leerRuta(loc = location) {
  let partes;
  try { partes = loc.pathname.split('/').filter(Boolean).map(decodeURIComponent); } catch { return { vista: 'nada' }; }
  if (!partes.length) return { vista: 'inicio', espacio: 'personal' };
  const [root, ...resto] = partes;
  if (root === 'inicio' && resto.length === 1 && Object.hasOwn(ESPACIOS, resto[0])) return { vista: 'inicio', espacio: resto[0] };
  const espacio = espacioDe(root);
  if (!espacio) return { vista: 'nada' };
  return { vista: 'sitio', espacio, root, path: resto.join('/') };
}

/* ---------- Vistos hace poco (solo en este dispositivo) ---------- */

export function vistos() {
  try { return JSON.parse(localStorage.getItem('atlas.vistos')) || []; } catch { return []; }
}
export function anotarVisto(v) {
  try {
    localStorage.setItem('atlas.vistos', JSON.stringify([v, ...vistos().filter((x) => x.root !== v.root || x.path !== v.path)].slice(0, 8)));
  } catch { /* almacenamiento bloqueado: no pasa nada */ }
}
