import { icono } from './iconos.js';
import ajustes from '/api/ajustes.js';

/** Crea un elemento. Los textos entran siempre como nodos de texto, nunca como HTML. */
export function h(etiqueta, attrs, ...hijos) {
  const el = document.createElement(etiqueta);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...hijos.flat(Infinity).filter((x) => x != null && x !== false));
  return el;
}

/* ---------- Nombres limpios ---------- */

const ACENTOS = {
  dia: 'día',
  codigo: 'código', guia: 'guía', tecnico: 'técnico', tecnica: 'técnica', logica: 'lógica',
  electronica: 'electrónica', economico: 'económico', medico: 'médico', analisis: 'análisis',
  movil: 'móvil', basico: 'básico', credito: 'crédito', maquina: 'máquina', util: 'útil', automatico: 'automático', portatil: 'portátil', electronico: 'electrónico', publico: 'público',
  libreria: 'librería', indice: 'índice', pagina: 'página', paginas: 'páginas', numero: 'número', rapido: 'rápido', practica: 'práctica', practico: 'práctico',
  ...ajustes.acentos,
};
const PROPIOS = { '.claude': 'Sistema de Claude', ...ajustes.nombres };
const SECCION_ICONO = { '.claude': 'claude', ...ajustes.iconos };
const FECHA = /^(\d{4})-(\d{2})-(\d{2})$/;

export function limpio(nombre) {
  if (PROPIOS[nombre]) return PROPIOS[nombre];
  const base = nombre.replace(/\.md$/i, '');
  const f = FECHA.exec(base);
  if (f) return fechaLarga(new Date(+f[1], f[2] - 1, +f[3]));
  if (!/[_ ]/.test(base)) return base;
  const zona = /^\d{2}_([a-z]+(?:-[a-z]+)*)$/.exec(base); // «02_ideas-sueltas»
  if (zona) return limpio(`${zona[1][0].toUpperCase()}${zona[1].slice(1)} `.replace(/-/g, ' ')).trim();
  return base.replace(/^\d{1,2}[_ ]+(?=\S)/, '').split(/[_ ]+/).map((p) => {
    const m = p.toLowerCase();
    const con = ACENTOS[m] || m.replace(/([csx]|st)ion$/, '$1ión');
    return con === m ? p : (p[0] === p[0].toUpperCase() ? con[0].toUpperCase() + con.slice(1) : con);
  }).join(' ');
}

/** En las notas se limpian los nombres de carpetas y archivos; el código conserva su nombre real. */
export function nombreDe(root, nodo) {
  if (root !== 'apps' && (nodo.type === 'dir' || nodo.ext === '.md' || nodo.ext === 'md' || /\.md$/i.test(nodo.name))) return limpio(nodo.name);
  return nodo.name;
}

/** Título de una entrada de la API: un README sin título propio toma el nombre de su carpeta. */
export function tituloDe({ root, path, title }) {
  const partes = path.split('/');
  const archivo = partes.at(-1);
  if ((!title || /^readme(\.md)?$/i.test(title)) && /^readme\.md$/i.test(archivo) && partes.length > 1) {
    return root !== 'apps' ? limpio(partes.at(-2)) : partes.at(-2);
  }
  if (!title || title === archivo || title === archivo.replace(/\.md$/i, '')) return root !== 'apps' && /\.md$/i.test(archivo) ? limpio(archivo) : archivo;
  return title;
}

export const nombreRaiz = (root) => (root === 'empresa' ? `Raíz de ${ajustes.espacios.empresa}` : 'Raíz de la vault');

export function lugarDe(root, path) {
  const partes = path.split('/').slice(0, -1);
  if (root === 'apps') return partes.join(' / ') || 'Código';
  if (root === 'claude') return ['Claude, globales', ...partes].join(' / ');
  return partes.map(limpio).join(' / ') || nombreRaiz(root);
}

/** Carpeta de notas diarias: se ordena de lo más nuevo a lo más viejo y propone la fecha como nombre. */
export const esDiario = (path) => Boolean(ajustes.diario) && path === ajustes.diario;

export const iconoSeccion = (path) => SECCION_ICONO[path] || 'carpeta';

export function iconoArchivo(nodo) {
  if (nodo.type === 'dir') return 'carpeta';
  const ext = (nodo.ext || nodo.name.split('.').pop() || '').replace('.', '').toLowerCase();
  if (ext === 'md') return 'notas';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif', 'ico'].includes(ext)) return 'imagen';
  if (['pdf', 'zip', 'gz', 'txt', 'csv', 'log', 'mp4', 'mp3'].includes(ext)) return 'archivo';
  return 'codigo';
}

/* ---------- Fechas y medidas ---------- */

const enMs = (t) => (typeof t === 'number' ? (t < 1e12 ? t * 1000 : t) : Date.parse(t));
const rel = new Intl.RelativeTimeFormat('es', { numeric: 'auto' });

export function fechaLarga(d) {
  const mismo = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString('es', { day: 'numeric', month: 'long', ...(mismo ? {} : { year: 'numeric' }) });
}

function diasAtras(ms) {
  const cero = (d) => new Date(d).setHours(0, 0, 0, 0);
  return Math.round((cero(Date.now()) - cero(ms)) / 864e5);
}

export function haceCuanto(t) {
  const ms = enMs(t);
  if (!ms) return '';
  const min = Math.round((Date.now() - ms) / 6e4);
  if (min < 1) return 'ahora';
  if (min < 60) return rel.format(-min, 'minute');
  if (min < 60 * 12 && diasAtras(ms) === 0) return rel.format(-Math.round(min / 60), 'hour');
  const dias = diasAtras(ms);
  if (dias < 7) return rel.format(-dias, 'day');
  return fechaLarga(new Date(ms));
}

export function tramoDia(t) {
  const d = diasAtras(enMs(t));
  if (d <= 0) return 'Hoy';
  if (d === 1) return 'Ayer';
  return fechaLarga(new Date(enMs(t)));
}

export const hora = (t) => new Date(enMs(t)).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });

export function peso(b) {
  if (b == null) return '';
  if (b < 1024) return `${b} B`;
  if (b < 1048576) return `${Math.round(b / 1024)} KB`;
  return `${(b / 1048576).toLocaleString('es', { maximumFractionDigits: 1 })} MB`;
}

export const cuantos = (n, uno, varios) => `${n.toLocaleString('es')} ${n === 1 ? uno : varios}`;

/* ---------- Copiar ---------- */

export async function copiar(texto) {
  try {
    if (!navigator.clipboard) throw new Error('sin portapapeles');
    await navigator.clipboard.writeText(texto);
    return true;
  } catch {
    // Sin HTTPS no hay navigator.clipboard: se copia desde un campo fuera de la vista.
    const activo = document.activeElement;
    const campo = h('textarea', { readonly: true, class: 'fuera', 'aria-hidden': 'true' });
    campo.value = texto;
    (document.querySelector('dialog[open]') || document.body).append(campo);
    campo.select();
    campo.setSelectionRange(0, texto.length);
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { /* se avisa abajo */ }
    campo.remove();
    activo?.focus?.({ preventScroll: true });
    return ok;
  }
}

export function botonCopiar(dame, { texto = 'Copiar', clase = 'accion' } = {}) {
  const rotulo = h('span', {}, texto);
  const b = h('button', { class: clase, type: 'button', 'aria-label': texto, title: texto }, icono('copiar', 18), rotulo);
  let t;
  b.addEventListener('click', async () => {
    const ok = await copiar(dame());
    clearTimeout(t);
    b.classList.toggle('ok', ok);
    b.firstChild.replaceWith(icono(ok ? 'hecho' : 'copiar', 18));
    rotulo.textContent = ok ? 'Copiado' : 'No se pudo';
    avisar(ok ? 'Copiado' : 'El navegador no ha dejado copiar', !ok);
    t = setTimeout(() => {
      b.classList.remove('ok');
      b.firstChild.replaceWith(icono('copiar', 18));
      rotulo.textContent = texto;
    }, 1600);
  });
  return b;
}

let tAviso;
export function avisar(texto, visible = true) {
  const a = document.getElementById('aviso');
  a.textContent = texto;
  a.classList.toggle('visto', visible);
  clearTimeout(tAviso);
  tAviso = setTimeout(() => { a.classList.remove('visto'); }, 2600);
}

/* ---------- Estado de proyecto: la forma también lo dice, no solo el color ---------- */

export const ESTADOS = {
  '🟢': { id: 'activo', uno: 'Activo', varios: 'Activos' },
  '🟡': { id: 'medias', uno: 'A medias', varios: 'A medias' },
  '🔵': { id: 'idea', uno: 'Idea', varios: 'Ideas' },
  '⚫': { id: 'parado', uno: 'Parado', varios: 'Parados' },
};

export function punto(emoji, conTexto = false) {
  const e = ESTADOS[emoji] || { id: 'sin', uno: 'Sin estado' };
  return h('span', { class: `punto ${e.id}`, role: 'img', 'aria-label': e.uno, title: e.uno, ...(conTexto ? { 'aria-hidden': 'true' } : {}) });
}

/* ---------- Resaltado de coincidencias (sin distinguir acentos) ---------- */

const plano = (s) => [...s].map((c) => c.normalize('NFD')[0].toLowerCase()).join('');

export function buscarEn(texto, consulta) {
  const chars = [...texto];
  const t = plano(texto);
  const largo = t.length === texto.length && chars.length === texto.length;
  const base = largo ? t : texto.toLowerCase();
  const rangos = [];
  for (const p of (largo ? plano(consulta) : consulta.toLowerCase()).split(/\s+/).filter(Boolean)) {
    for (let i = base.indexOf(p); i >= 0; i = base.indexOf(p, i + p.length)) rangos.push([i, i + p.length]);
  }
  return rangos.sort((a, b) => a[0] - b[0]);
}

export function marcado(texto, consulta) {
  const f = document.createDocumentFragment();
  let i = 0;
  for (const [a, b] of buscarEn(texto, consulta)) {
    if (a < i) continue;
    f.append(texto.slice(i, a), h('mark', {}, texto.slice(a, b)));
    i = b;
  }
  f.append(texto.slice(i));
  return f;
}
