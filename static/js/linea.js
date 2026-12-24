// Texto con formato editable: el DOM contiene el Markdown exacto (textContent === fuente).
// Las marcas (**, [[, `) son nodos ocultos que se muestran al poner el cursor al lado.
import { h } from './util.js';
import { analizarLinea, textoWiki, convertir, ETIQUETA } from './markdown.js';

const marca = (s) => h('span', { class: 'm' }, s);
const crudo = (ts) => ts.map((t) => t.raw).join('');

function etiquetas(s) {
  const r = [];
  let i = 0;
  for (const m of s.matchAll(ETIQUETA)) {
    if (!m[2] || /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(m[2])) continue;
    const ini = m.index + m[1].length;
    r.push(s.slice(i, ini), h('span', { class: 'etiqueta' }, m[2]));
    i = ini + m[2].length;
  }
  return [...r, s.slice(i)].filter(Boolean);
}

/** Marca de apertura, contenido y cierre, con el contenido otra vez analizado si es fiel. */
function envuelto(etq, clase, t, n, ctx) {
  const dentro = t.raw.slice(n, -n);
  return h(etq, { class: `f ${clase}` }, marca(t.raw.slice(0, n)), t.tokens && crudo(t.tokens) === dentro ? nodos(t.tokens, ctx) : dentro, marca(t.raw.slice(-n)));
}

function imagen(t, ctx) {
  const img = convertir(t.raw, { ...ctx, sinTitulo: true }).cuerpo.querySelector('img');
  if (!img) return null;
  const copia = img.cloneNode();
  copia.addEventListener('error', () => copia.parentNode?.classList.add('sin-imagen'));
  return h('span', { class: 'f imagen' }, marca(t.raw), copia);
}

function nodo(t, ctx) {
  const { raw } = t;
  switch (t.type) {
    case 'escape': return h('span', { class: 'f' }, marca('\\'), raw.slice(1));
    case 'strong': return envuelto('strong', '', t, 2, ctx);
    case 'em': return envuelto('em', '', t, 1, ctx);
    case 'fluor': return envuelto('mark', '', t, 2, ctx);
    case 'del': return envuelto('del', '', t, raw.startsWith('~~') ? 2 : 1, ctx);
    case 'codespan': {
      const n = /^`+/.exec(raw)[0].length;
      const dentro = raw.slice(n, -n);
      const partes = ctx.celda ? dentro.split(/(\\)(?=\|)/).map((x, i) => (i % 2 ? marca(x) : x)) : [dentro];
      return h('code', { class: 'f' }, marca(raw.slice(0, n)), partes, marca(raw.slice(-n)));
    }
    case 'link': {
      const s = t.tokens ? crudo(t.tokens) : t.text;
      const ini = raw === s ? 0 : raw.startsWith(`[${s}]`) || raw.startsWith(`<${s}>`) ? 1 : -1;
      if (ini < 0 || !s.trim()) return raw;
      return h('span', { class: 'f enlace' }, ini ? marca(raw[0]) : null, ini && raw[0] === '[' ? nodos(t.tokens, ctx) : s, ini ? marca(raw.slice(s.length + 1)) : null);
    }
    case 'wiki': {
      const img = t.incrustado && imagen(t, ctx);
      return img || h('span', { class: 'f enlace wiki', 'data-t': textoWiki(t.dentro) || t.dentro }, marca(raw));
    }
    case 'image': return imagen(t, ctx) || raw;
    case 'html': return /^<br\s*\/?>$/i.test(raw) ? [h('span', { class: 'f' }, marca(raw)), h('br')] : h('span', { class: 'crudo' }, raw);
    case 'br': { const i = raw.indexOf('\n') + 1; return raw.length > i ? [raw.slice(0, i), marca(raw.slice(i))] : raw; }
    default: return etiquetas(raw);
  }
}
const nodos = (ts, ctx) => ts.map((t) => nodo(t, ctx));

/** Fragmento cuyo textContent es exactamente `src`. ctx: { root, path, links, celda }. */
export function pintarLinea(src, ctx) {
  const f = h('div');
  const ts = src ? analizarLinea(src) : [];
  f.append(...nodos(ts, ctx).flat(Infinity).filter(Boolean));
  if (f.textContent !== src) f.textContent = src; // ante la duda, el texto tal cual
  if (src.endsWith('\n')) f.append(h('br'));      // para que se vea la línea nueva
  return f;
}

export const mismoDibujo = (a, b) => a.innerHTML.replaceAll(' data-vivo=""', '') === b.innerHTML;

/* ---------- Cursor como posición dentro de la fuente ---------- */

export function posicion(el, nodoDom, off) {
  const r = document.createRange();
  r.selectNodeContents(el);
  r.setEnd(nodoDom, off);
  return r.toString().length;
}

/** Rectángulo del cursor; null en un texto vacío. Safari no mide un rango sin letras: se mide la de al lado. */
export function rectCursor() {
  const s = getSelection();
  if (!s.rangeCount) return null;
  const r = s.getRangeAt(0).cloneRange();
  if (r.collapsed && !r.getBoundingClientRect().height && r.startContainer.nodeType === 3 && r.startContainer.length) {
    const i = Math.min(r.startOffset, r.startContainer.length - 1);
    r.setStart(r.startContainer, i);
    r.setEnd(r.startContainer, i + 1);
  }
  const c = r.getBoundingClientRect();
  return c.height ? c : null;
}

function sitio(el, pos) {
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let ultimo = null;
  let queda = pos;
  while (w.nextNode()) {
    const n = w.currentNode;
    // Tras un salto de línea, el cursor va al principio de la siguiente.
    if (queda < n.length || (queda === n.length && n.data[queda - 1] !== '\n')) return [n, queda];
    queda -= n.length;
    ultimo = n;
  }
  return ultimo ? [ultimo, ultimo.length] : [el, 0];
}

/** Largo de las marcas ocultas con las que acaba el texto. */
export function colaOculta(el, conWiki) {
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let n = 0;
  while (w.nextNode()) n = w.currentNode.parentElement.matches(conWiki ? '.m' : ':not(.wiki, .imagen) > .m') ? n + w.currentNode.length : 0;
  return n;
}

/** Muestra las marcas de los formatos que tocan el cursor (null: ninguna). */
export function revelar(el, pos) {
  for (const f of el.querySelectorAll('.f')) {
    let toca = false;
    if (pos != null) {
      const r = document.createRange();
      r.setStart(el, 0);
      r.setEndBefore(f);
      const ini = r.toString().length;
      toca = pos >= ini && pos <= ini + f.textContent.length;
    }
    if (f.hasAttribute('data-vivo') !== toca) f.toggleAttribute('data-vivo', toca);
  }
}

export function seleccionar(el, i, f = i) {
  revelar(el, i === f ? i : null);
  const a = sitio(el, i);
  const b = i === f ? a : sitio(el, f);
  getSelection().setBaseAndExtent(...a, ...b);
}
