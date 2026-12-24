import { Marked } from '../vendor/marked.js';
import DOMPurify from '../vendor/purify.js';
import { h, botonCopiar, punto, ESTADOS, limpio, buscarEn } from './util.js';
import { icono } from './iconos.js';
import { normalizar, resaltar, rotulo } from './codigo.js';
import { diagrama, ampliar } from './diagramas.js';
import { href, nodo, porNombre, urlCruda, esNotas } from './datos.js';

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/* ---------- Sintaxis de Obsidian sobre marked ---------- */

const extensiones = [
  {
    name: 'wiki', level: 'inline',
    start: (s) => s.match(/!?\[\[/)?.index,
    tokenizer(s) {
      const m = /^(!?)\[\[([^[\]\n]+)\]\]/.exec(s);
      if (m) return { type: 'wiki', raw: m[0], incrustado: !!m[1], dentro: m[2] };
    },
    renderer: (t) => `<a data-wiki="${esc(t.dentro)}"${t.incrustado ? ' data-embed="1"' : ''}>${esc(textoWiki(t.dentro))}</a>`,
  },
  {
    name: 'fluor', level: 'inline',
    start: (s) => s.match(/==(?=\S)/)?.index,
    tokenizer(s) {
      const m = /^==(?=\S)([^\n]*?\S)==/.exec(s);
      if (m) return { type: 'fluor', raw: m[0], tokens: this.lexer.inlineTokens(m[1]) };
    },
    renderer(t) { return `<mark>${this.parser.parseInline(t.tokens)}</mark>`; },
  },
];

const renderer = {
  code: ({ text, lang }) => `<pre data-lang="${esc((lang || '').trim().split(/\s+/)[0])}"><code>${esc(text)}</code></pre>`,
  checkbox: ({ checked }) => `<span data-check="${checked ? 1 : 0}"></span>`,
};

const crear = (breaks) => new Marked({ gfm: true, breaks, extensions: undefined }, { extensions: extensiones, renderer });
const notas = crear(true);
const motores = { vault: notas, empresa: notas, claude: crear(false), apps: crear(false) };

/* El editor visual usa los mismos analizadores que la lectura. */
export const analizar = (texto) => motores.vault.lexer(texto);
export const analizarLinea = (texto) => motores.vault.Lexer.lexInline(texto, motores.vault.defaults);

function partesWiki(dentro) {
  const [destino, ...alias] = dentro.replace(/\\\|/g, '|').split('|');
  const [ruta, ...ancla] = destino.split('#');
  return { ruta: ruta.trim(), ancla: ancla.pop()?.trim(), alias: alias.join('|').trim() };
}

export function textoWiki(dentro) {
  const { ruta, ancla, alias } = partesWiki(dentro);
  if (alias) return alias;
  const partes = ruta.split('/');
  let nombre = partes.pop();
  if (/^readme$/i.test(nombre) && partes.length) nombre = partes.pop();
  return [nombre && limpio(nombre), ancla].filter(Boolean).join(', ');
}

/* ---------- Saneado ---------- */

const LIMPIEZA = {
  USE_PROFILES: { html: true },
  FORBID_TAGS: ['style', 'form', 'input', 'button', 'select', 'textarea', 'option', 'dialog', 'audio', 'video', 'source', 'track', 'picture', 'map', 'area'],
  FORBID_ATTR: ['style', 'class', 'id', 'name', 'srcset', 'popover', 'tabindex', 'background'],
  RETURN_DOM_FRAGMENT: true,
};
// Las imágenes no se piden hasta haber traducido su ruta a /api/raw.
DOMPurify.addHook('afterSanitizeAttributes', (el) => {
  if (el.nodeName === 'IMG') {
    el.setAttribute('data-src', el.getAttribute('src') || '');
    el.removeAttribute('src');
  }
});

/* ---------- Frontmatter ---------- */

export function separarFrontmatter(texto) {
  const m = /^\uFEFF?---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(texto);
  if (!m) return { datos: [], cuerpo: texto, salto: 0 };
  const datos = [];
  for (const l of m[1].split('\n')) {
    const par = /^([\w.\- ]+):\s*(.*)$/.exec(l);
    if (par) datos.push([par[1], par[2].replace(/^[>|][-+]?$/, '').replace(/^\[(.*)\]$/, '$1').replace(/^(["'])(.*)\1$/, '$2')]);
    else if (datos.length && l.trim()) {
      const u = datos.at(-1);
      const esLista = /^\s*-\s+/.test(l);
      u[1] += (u[1] ? (esLista ? ', ' : ' ') : '') + l.trim().replace(/^-\s+/, '');
    }
  }
  return { datos: datos.filter((d) => d[1]), cuerpo: texto.slice(m[0].length), salto: m[0].split('\n').length - 1 };
}

function fichaFrontmatter(datos) {
  if (!datos.length) return null;
  return h('details', { class: 'propiedades', open: datos.length <= 4 },
    h('summary', {}, icono('punta', 14), 'Propiedades'),
    h('dl', {}, datos.map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])));
}

/* ---------- Rutas ---------- */

function resolverRelativa(base, rel) {
  const pila = rel.startsWith('/') ? [] : base.split('/').slice(0, -1);
  for (const p of rel.split('/')) {
    if (p === '..') pila.pop(); else if (p && p !== '.') pila.push(p);
  }
  return pila.join('/');
}

const descifrar = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
export const slug = (t) => t.toLowerCase().trim().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');

function roto(a, motivo) {
  a.replaceWith(h('span', { class: 'roto', title: motivo }, ...a.childNodes));
}

function resolverWiki(a, { root, path, links }) {
  const dentro = a.dataset.wiki;
  const { ruta, ancla, alias } = partesWiki(dentro);
  if (!ruta && ancla) { a.setAttribute('href', `#${slug(ancla)}`); return; }
  let d = links?.[dentro] ?? links?.[dentro.replace(/\|/g, '\\|')];
  if (!d) {
    const n = porNombre(root, ruta) || (!esNotas(root) && porNombre('vault', ruta));
    if (n) d = { root: nodo(root, n.path) === n ? root : 'vault', path: n.path };
  }
  if (!d) {
    if (!esNotas(root) || a.dataset.embed || !ruta || /\.[a-z0-9]{2,5}$/i.test(ruta.replace(/\.md$/i, ''))) return roto(a, 'Esta nota no existe');
    // Una laguna: el enlace lleva a escribir la nota que falta.
    const partes = ruta.replace(/\.md$/i, '').split('/');
    const nombre = partes.pop();
    const carpeta = partes.length && nodo(root, partes.join('/'))?.type === 'dir' ? partes.join('/') : path.split('/').slice(0, -1).join('/');
    if (carpeta.split('/').some((p) => p.startsWith('.'))) return roto(a, 'Esta nota no existe');
    a.className = 'falta';
    a.title = 'Esta nota no existe todavía. Escribirla';
    a.setAttribute('href', `${href(root, carpeta)}?nueva=${encodeURIComponent(nombre)}`);
    return;
  }
  if (a.dataset.embed && /\.(png|jpe?g|gif|webp|svg|avif)$/i.test(d.path)) {
    const img = h('img', { src: urlCruda(d.root, d.path), alt: /^\d+(x\d+)?$/.test(alias) ? '' : alias || '', loading: 'lazy' });
    if (/^\d+/.test(alias)) img.width = parseInt(alias, 10);
    return a.replaceWith(img);
  }
  if (path === d.path && ancla) a.setAttribute('href', `#${slug(ancla)}`);
  else a.setAttribute('href', href(d.root, d.path) + (ancla ? `#${encodeURIComponent(slug(ancla))}` : ''));
}

function resolverEnlace(a, { root, path }) {
  const dest = a.getAttribute('href');
  if (!dest || dest.startsWith('#')) return;
  if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(dest)) {
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.classList.add('externo');
    return;
  }
  const [ruta, ancla] = dest.split('#');
  const real = resolverRelativa(path, descifrar(ruta.split('?')[0]));
  const n = nodo(root, real) || (esNotas(root) && nodo(root, `${real}.md`));
  if (n === null) return roto(a, 'Ese archivo no está en Atlas');
  a.setAttribute('href', href(root, n ? n.path : real) + (ancla ? `#${ancla}` : ''));
}

function resolverImagen(img, { root, path }) {
  const src = img.dataset.src;
  img.removeAttribute('data-src');
  if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(src)) {
    // Imagen de otra web: Atlas no llama a terceros, se deja el enlace.
    const texto = img.alt || 'Imagen externa';
    if (!/^https?:|^\/\//i.test(src)) return img.remove();
    if (img.closest('a')) return img.replaceWith(texto);
    return img.replaceWith(h('a', { href: src, target: '_blank', rel: 'noopener noreferrer', class: 'externo' }, texto));
  }
  img.loading = 'lazy';
  img.src = urlCruda(root, resolverRelativa(path, descifrar(src.split(/[?#]/)[0])));
}

/* ---------- Recuadros > [!tipo] ---------- */

const RECUADROS = {
  note: ['nota', 'Nota', 'azul'], info: ['info', 'Información', 'azul'], todo: ['info', 'Por hacer', 'azul'],
  abstract: ['indice', 'Resumen', 'neutro'], tip: ['consejo', 'Consejo', 'verde'], success: ['hecho', 'Hecho', 'verde'],
  question: ['pregunta', 'Pregunta', 'ambar'], warning: ['atencion', 'Atención', 'ambar'], danger: ['peligro', 'Peligro', 'rojo'],
  important: ['atencion', 'Importante', 'acento'], example: ['ejemplo', 'Ejemplo', 'neutro'], quote: ['cita', 'Cita', 'neutro'],
};
const IGUAL = {
  summary: 'abstract', tldr: 'abstract', hint: 'tip', check: 'success', done: 'success', help: 'question', faq: 'question',
  caution: 'warning', attention: 'warning', failure: 'danger', fail: 'danger', missing: 'danger', error: 'danger', bug: 'danger', cite: 'quote',
};

/** [icono, nombre, color] del recuadro > [!tipo]. */
export const datosRecuadro = (tipo) => RECUADROS[IGUAL[tipo.toLowerCase()] || tipo.toLowerCase()] || RECUADROS.note;

function recuadro(bq) {
  const p = [...bq.children].find((c) => c.tagName === 'P');
  const t = p?.firstChild;
  const m = t?.nodeType === 3 && /^\s*\[!([\w-]+)\]([+-]?)[ \t]*/.exec(t.data);
  if (!m) return;
  t.data = t.data.slice(m[0].length);
  const [ico, nombre, color] = datosRecuadro(m[1]);
  const titulo = h('span', { class: 'rotulo' });
  while (p.firstChild) {
    const n = p.firstChild;
    if (n.nodeName === 'BR') { n.remove(); break; }
    const salto = n.nodeType === 3 ? n.data.indexOf('\n') : -1;
    if (salto >= 0) {
      titulo.append(n.data.slice(0, salto));
      n.data = n.data.slice(salto + 1);
      break;
    }
    titulo.append(n);
  }
  if (!titulo.textContent.trim()) titulo.textContent = nombre;
  if (!p.textContent.trim() && !p.querySelector('img')) p.remove();
  const plegable = m[2];
  const cab = h(plegable ? 'summary' : 'div', { class: 'cabeza' }, icono(ico, 18), titulo, plegable && icono('punta', 14));
  const hayCuerpo = [...bq.childNodes].some((n) => n.textContent.trim() || n.nodeName === 'IMG');
  bq.replaceWith(h(plegable ? 'details' : 'aside', { class: `recuadro ${color}`, open: plegable === '+', 'data-line': bq.dataset.line },
    cab, hayCuerpo && h('div', { class: 'cuerpo' }, ...bq.childNodes)));
}

/* ---------- Código, etiquetas y estados ---------- */

/** Caja de código con su rótulo y el botón de copiar. */
export const cajaCodigo = (lang, dame, pre) => h('div', { class: 'codigo' },
  h('div', { class: 'cinta' }, h('span', {}, rotulo(lang) || 'Texto'), botonCopiar(dame, { clase: 'copia' })), pre);

function bloqueCodigo(pre) {
  const lang = pre.dataset.lang;
  const texto = pre.textContent.replace(/\n$/, '');
  if (lang.toLowerCase() === 'mermaid') {
    const d = diagrama(texto);
    d.dataset.line = pre.dataset.line || '';
    return pre.replaceWith(d);
  }
  const code = h('code', {});
  const html = resaltar(texto, normalizar(lang));
  if (html) code.innerHTML = html; else code.textContent = texto;
  const caja = cajaCodigo(lang, () => texto, h('pre', { tabindex: '0' }, code));
  if (pre.dataset.line) caja.dataset.line = pre.dataset.line;
  pre.replaceWith(caja);
}

function codigoEnLinea(c, root) {
  // `/home/…/apps/algo` o `~/apps/algo` lleva al código si existe.
  const m = /^(?:~|\/home\/[\w-]+)\/apps\/([^\s*<>]+?)\/?$/.exec(c.textContent);
  if (m && root !== 'empresa' && !c.closest('a') && nodo('apps', m[1])) {
    const a = h('a', { href: href('apps', m[1]) });
    c.replaceWith(a);
    a.append(c);
  }
}

export const ETIQUETA = /(^|[\s(])(#[\p{L}_][\p{L}\p{N}_/-]*)|([🟢🟡🔵⚫])\uFE0F?/gu;

function textos(raiz, root) {
  const w = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement?.closest('pre, code, a, .diagrama') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const lista = [];
  while (w.nextNode()) lista.push(w.currentNode);
  for (const n of lista) {
    const s = n.data;
    let i = 0;
    const trozos = [];
    for (const m of s.matchAll(ETIQUETA)) {
      if (m[2] && (!esNotas(root) || /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(m[2]))) continue;
      const ini = m.index + (m[1]?.length || 0);
      trozos.push(s.slice(i, ini), m[3] ? punto(m[3]) : h('button', { class: 'etiqueta', type: 'button', 'data-buscar': m[2] }, m[2].slice(1)));
      i = m.index + m[0].length;
    }
    if (trozos.length) n.replaceWith(...trozos, s.slice(i));
  }
}

/* ---------- Conversión completa ---------- */

/** ctx: { root, path, links, sinTitulo }. Devuelve { titulo, cuerpo, indice, palabras }. */
export function convertir(texto, ctx) {
  const { datos, cuerpo, salto } = separarFrontmatter(texto.replace(/\r\n?/g, '\n'));
  const m = motores[ctx.root];
  const tokens = m.lexer(cuerpo);
  let linea = salto + 1;
  let html = '';
  for (const t of tokens) {
    if (t.type !== 'space' && t.type !== 'def') html += `<i data-l="${linea}"></i>`;
    html += m.parser([t]);
    linea += t.raw.split('\n').length - 1;
  }
  const f = DOMPurify.sanitize(html, LIMPIEZA);

  for (const i of f.querySelectorAll('i[data-l]')) {
    if (i.nextElementSibling) i.nextElementSibling.dataset.line = i.dataset.l;
    i.remove();
  }
  f.querySelectorAll('a[data-wiki]').forEach((a) => resolverWiki(a, ctx));
  f.querySelectorAll('a[href]:not([data-wiki])').forEach((a) => resolverEnlace(a, ctx));
  f.querySelectorAll('img[data-src]').forEach((i) => resolverImagen(i, ctx));
  f.querySelectorAll('blockquote').forEach(recuadro);
  f.querySelectorAll('pre').forEach((p) => { p.dataset.lang ??= ''; bloqueCodigo(p); });
  f.querySelectorAll(':not(pre) > code').forEach((c) => codigoEnLinea(c, ctx.root));
  f.querySelectorAll('[data-check]').forEach((c) => {
    const si = c.dataset.check === '1';
    c.closest('li')?.classList.add('tarea', ...(si ? ['cumplida'] : []));
    c.replaceWith(h('span', { class: `casilla${si ? ' si' : ''}`, role: 'img', 'aria-label': si ? 'Hecho' : 'Pendiente' }, si && icono('hecho', 12)));
  });
  textos(f, ctx.root);
  f.querySelectorAll('table').forEach((t) => {
    const caja = h('div', { class: 'tabla', tabindex: '0', role: 'region', 'aria-label': 'Tabla' });
    if (t.dataset.line) caja.dataset.line = t.dataset.line;
    t.replaceWith(caja);
    caja.append(t);
  });

  // El primer H1 pasa a la cabecera de la página.
  let titulo = null;
  const h1 = f.querySelector('h1');
  if (h1 && h1.parentNode === f && !ctx.sinTitulo) {
    titulo = [...h1.childNodes];
    h1.remove();
  }
  const indice = [];
  const usados = new Map();
  for (const t of f.querySelectorAll('h1, h2, h3, h4')) {
    const base = slug(t.textContent) || 'apartado';
    const n = usados.get(base) || 0;
    usados.set(base, n + 1);
    t.id = n ? `${base}-${n}` : base;
    indice.push({ id: t.id, texto: t.textContent, nivel: +t.tagName[1] });
    t.append(h('a', { class: 'marca', href: `#${t.id}`, 'aria-label': 'Enlace a este apartado' }, icono('ancla', 16)));
  }
  const min = Math.min(...indice.map((i) => i.nivel));
  for (const i of indice) i.nivel -= min;

  const art = h('div', { class: 'prosa' }, fichaFrontmatter(datos), f);
  art.addEventListener('click', (e) => {
    const img = e.target.closest?.('img');
    if (img && !img.closest('a')) ampliar(img.cloneNode(), img.alt || 'Imagen');
  });
  art.querySelectorAll('img').forEach((i) => i.addEventListener('error', () => {
    i.replaceWith(h('span', { class: 'roto', title: 'La imagen no está en la vault' }, i.alt || 'Imagen no encontrada'));
  }));
  return { titulo, cuerpo: art, indice, palabras: cuerpo.split(/\s+/).length };
}

/** Lleva a la línea del Markdown original: el bloque que la contiene y, dentro, la coincidencia. */
export function bloqueDeLinea(raiz, linea, consulta) {
  let mejor = null;
  for (const b of raiz.querySelectorAll('[data-line]')) if (+b.dataset.line <= linea) mejor = b; else break;
  if (!mejor || !consulta) return mejor;
  const w = document.createTreeWalker(mejor, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) {
    if (buscarEn(w.currentNode.data, consulta).length) return w.currentNode.parentElement.closest('tr, li, p, .linea, h2, h3, h4') || mejor;
  }
  return mejor;
}
