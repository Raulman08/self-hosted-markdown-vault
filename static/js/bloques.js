// Modelo del editor visual: la nota es una lista de piezas que conservan su texto original.
// Unidas dan siempre la nota exacta, así que solo cambia lo que se edita. Sin DOM.
import { analizar, separarFrontmatter } from './markdown.js';

/* Piezas: { tipo, post, ... }. `post` son los saltos de línea que la separan de la siguiente.
   parrafo, fuente, regla, hueco { txt } · titulo { pre, txt } · fila { sangria, marca, hueco, casilla, txt }
   codigo { abre, txt, cierra, nada } · tabla { filas } · cita { pre?, txt?, lineas, dentro } · sangria { lineas, dentro } */

const saltos = (s) => s.split('\n').length - 1;
const ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)])([ \t]+|$)(\[[ xX]\](?:[ \t]+|$))?(.*)$/;
const REGLA = /^[ \t]*([-*_])[ \t]*(?:\1[ \t]*){2,}$/;
const VALLA = /^[ \t]*(`{3,}|~{3,})/;
const NO_TEXTO = /^\s*(`{3}|~{3}|>|#{1,6}\s|\||<[a-z/!])/i;

export const esItem = (l) => ITEM.test(l) && !REGLA.test(l);
export const parrafo = (txt = '') => ({ tipo: 'parrafo', txt, post: '' });
export const titulo = (nivel, txt = '') => ({ tipo: 'titulo', pre: `${'#'.repeat(nivel)} `, nivel, txt, post: '' });
export const fila = (txt = '', { sangria = '', marca = '-', hueco = ' ', casilla = '' } = {}) => ({ tipo: 'fila', sangria, marca, hueco, casilla, txt, post: '' });
const fuente = (txt) => ({ tipo: 'fuente', txt, post: '' });

/** Un párrafo vacío es solo sitio para escribir: no llega al archivo. */
export const vacia = (p) => (p.tipo === 'parrafo' || p.tipo === 'fuente') && !p.txt.trim();

/* ---------- Tablas ---------- */

/** Escapa las barras que partirían la celda; las ya escapadas se quedan. */
export const escaparBarras = (s) => s.replace(/\\[\s\S]|\|/g, (m) => (m === '|' ? '\\|' : m));

function partirBarras(l) {
  const r = [''];
  for (let i = 0; i < l.length; i++) {
    if (l[i] === '\\' && i + 1 < l.length) r[r.length - 1] += l[i] + l[++i];
    else if (l[i] === '|') r.push('');
    else r[r.length - 1] += l[i];
  }
  return r;
}

const celda = (crudo) => {
  if (!crudo.trim()) return { a: crudo.slice(0, 1), t: '', b: crudo.slice(1), hueca: crudo };
  const [, a, t, b] = /^(\s*)([\s\S]*?)(\s*)$/.exec(crudo);
  return { a, t, b, hueca: null };
};

function filaTabla(l) {
  const partes = partirBarras(l);
  const ini = partes.length > 1 && !partes[0].trim() ? `${partes.shift()}|` : '';
  const fin = partes.length > 1 && !partes.at(-1).trim() ? `|${partes.pop()}` : '';
  return { ini, celdas: partes.map(celda), fin };
}

const textoCelda = (c) => (c.t ? (c.a || (c.hueca == null ? '' : ' ')) + c.t + (c.b || (c.hueca == null ? '' : ' ')) : c.hueca ?? c.a + c.b);
const textoFila = (f) => f.ini + f.celdas.map(textoCelda).join('|') + f.fin;

export function nuevaFila(p, tras) {
  const cab = p.filas[0];
  const f = { ini: cab.ini || '| ', fin: cab.fin || ' |', celdas: cab.celdas.map(() => celda('  ')) };
  p.filas.splice(Math.max(tras, 1) + 1, 0, f);
}
export function nuevaColumna(p, tras) {
  p.filas.forEach((f, i) => {
    completar(f, tras + 1);
    f.celdas.splice(tras + 1, 0, celda(i === 1 ? ' --- ' : '  '));
  });
}
export function quitarColumna(p, c) { for (const f of p.filas) if (f.celdas.length > 1) f.celdas.splice(c, 1); }
export function completar(f, n) { while (f.celdas.length < n) f.celdas.push({ ...celda('  '), falta: true }); }
/** Una fila corta se alarga solo mientras haya algo escrito en las celdas que le faltaban. */
export function escribirCelda(f, c, s) {
  completar(f, c + 1);
  f.celdas[c].t = s;
  while (f.celdas.at(-1).falta && !f.celdas.at(-1).t) f.celdas.pop();
}
export const alineacion = (p) => p.filas[1].celdas.map(({ t }) => (/^:-*:$/.test(t) ? 'center' : /:$/.test(t) ? 'right' : null));

/* ---------- Citas y contenido sangrado: se edita sin el prefijo y se repone línea a línea ---------- */

function reponer(p) {
  const orig = p.lineas;
  const texto = unir(p.dentro);
  if (!orig.length && !texto) return [];
  const nuevas = texto.split('\n');
  let k = 0;
  while (k < orig.length && k < nuevas.length && orig[k].txt === nuevas[k]) k++;
  let s = 0;
  while (s < orig.length - k && s < nuevas.length - k && orig.at(-1 - s).txt === nuevas.at(-1 - s)) s++;
  return nuevas.map((l, i) => {
    if (i < k) return orig[i].pre + l;
    if (i >= nuevas.length - s) return orig[orig.length - (nuevas.length - i)].pre + l;
    const o = i < orig.length - s ? orig[i] : null;
    const pre = o?.txt ? o.pre : p.defecto;
    return l ? pre + l : pre.trimEnd();
  });
}

function cita(c) {
  const lineas = c.split('\n');
  const p = { tipo: 'cita', post: '', defecto: '> ' };
  const m = /^( {0,3}>[ \t]?\[!([\w-]+)\]([+-]?)[ \t]*)(.*)$/.exec(lineas[0]);
  if (m) { p.pre = m[1]; p.clase = m[2]; p.txt = m[4]; lineas.shift(); }
  p.lineas = lineas.map((l) => { const [, pre = '', txt] = /^( {0,3}> ?)?(.*)$/.exec(l); return { pre, txt }; });
  p.dentro = trocear(p.lineas.map((l) => l.txt).join('\n'));
  return p;
}

function sangrado(c) {
  const lineas = c.split('\n');
  const largos = lineas.filter((l) => l.trim()).map((l) => /^[ \t]*/.exec(l)[0].length);
  const n = Math.min(...largos);
  const p = { tipo: 'sangria', post: '', defecto: lineas.find((l) => l.trim()).slice(0, n) };
  p.lineas = lineas.map((l) => ({ pre: l.slice(0, n), txt: l.slice(n) }));
  p.dentro = trocear(p.lineas.map((l) => l.txt).join('\n'));
  return p;
}

/* ---------- Listas: cada punto es una pieza ---------- */

const ancho = (s) => [...s].reduce((n, c) => n + (c === '\t' ? 4 : 1), 0);

function filasDe(c) {
  const lineas = c.split('\n');
  const ps = [];
  for (let i = 0; i < lineas.length;) {
    const ini = i;
    const m = esItem(lineas[i]) && ITEM.exec(lineas[i]);
    if (m) {
      if (NO_TEXTO.test(m[5])) return null;
      const txt = [m[5]];
      for (i++; i < lineas.length && lineas[i].trim() && !esItem(lineas[i]) && !NO_TEXTO.test(lineas[i]); i++) txt.push(lineas[i]);
      ps.push(fila(txt.join('\n'), { sangria: m[1], marca: m[2], hueco: m[3], casilla: m[4] || '' }));
    } else {
      if (!ps.length) return null;
      let valla = null;
      for (; i < lineas.length; i++) {
        const v = VALLA.exec(lineas[i])?.[1];
        if (valla) { if (v?.startsWith(valla) && !lineas[i].trim().slice(v.length)) valla = null; } else if (v) valla = v;
        else if (esItem(lineas[i])) break;
      }
      let a = ini; let b = i;
      while (a < b && !lineas[a].trim()) a++;
      while (b > a && !lineas[b - 1].trim()) b--;
      if (a === b) { ps.at(-1).post += lineas.slice(ini, i).join('\n') + (i < lineas.length ? '\n' : ''); continue; }
      ps.at(-1).post += lineas.slice(ini, a).map((l) => `${l}\n`).join('');
      ps.push(sangrado(lineas.slice(a, b).join('\n')));
      if (b < i) ps.at(-1).post += `\n${lineas.slice(b, i).join('\n')}`;
    }
    if (i < lineas.length) ps.at(-1).post += '\n';
  }
  return ps;
}

/** Nivel de cada punto y número que le toca, según su sangría. */
export function nivelar(piezas) {
  let pila = [];
  for (const p of piezas) {
    if (p.tipo === 'fila') {
      const s = ancho(p.sangria);
      let igual = null;
      while (pila.length && s < Math.min(pila.at(-1).dentro, pila.at(-1).s + 4)) igual = pila.pop();
      const orden = /\d/.test(p.marca) ? p.marca.at(-1) : '';
      p.nivel = pila.length;
      p.n = orden ? (igual?.orden === orden ? igual.n + 1 : parseInt(p.marca, 10)) : null;
      pila.push({ s, dentro: s + p.marca.length + Math.max(1, Math.min(4, p.hueco.length)), orden, n: p.n });
    } else if (p.tipo === 'sangria') p.nivel = Math.max(0, pila.length - 1);
    else pila = [];
  }
}

/** Cambia la sangría inicial de una pieza de lista entera. */
export function desplazar(p, antes, ahora) {
  const mover = (l) => (l.startsWith(antes) ? ahora + l.slice(antes.length) : l);
  if (p.tipo === 'fila') {
    p.sangria = mover(p.sangria);
    p.txt = p.txt.split('\n').map((l, i) => (i ? mover(l) : l)).join('\n');
  } else if (p.tipo === 'sangria') {
    p.defecto = mover(p.defecto);
    for (const l of p.lineas) if (l.txt || l.pre) l.pre = mover(l.pre);
  }
}

/* ---------- Trocear y unir ---------- */

function codigo(c) {
  const lineas = c.split('\n');
  const v = /^(`{3,}|~{3,})([^\n]*)$/.exec(lineas[0]);
  const fin = lineas.length > 1 && lineas.at(-1).trim();
  if (!v || !fin || !fin.startsWith(v[1]) || fin !== v[1][0].repeat(fin.length)) return null;
  const lang = v[2].trim().split(/\s+/)[0];
  if (lang.toLowerCase() === 'mermaid') return null;
  return { tipo: 'codigo', lang, abre: lineas[0], txt: lineas.slice(1, -1).join('\n'), cierra: lineas.at(-1), nada: lineas.length === 2, post: '' };
}

function piezasDe(t, c) {
  switch (t.type) {
    case 'paragraph': case 'text': return [parrafo(c)];
    case 'heading': {
      const m = /^( {0,3}(#{1,6})(?:[ \t]+|$))(.*)$/.exec(c);
      return [m ? { tipo: 'titulo', pre: m[1], nivel: m[2].length, txt: m[3], post: '' } : fuente(c)];
    }
    case 'code': return [codigo(c) || fuente(c)];
    case 'list': return filasDe(c) || [fuente(c)];
    case 'blockquote': return [cita(c)];
    case 'table': return [{ tipo: 'tabla', filas: c.split('\n').map(filaTabla), post: '' }];
    case 'hr': return [{ tipo: 'regla', txt: c, post: '' }];
    default: return [fuente(c)];
  }
}

/** Texto (con \n) -> piezas. `raiz`: es el principio de la nota y puede llevar propiedades. */
export function trocear(texto, raiz = false) {
  const ps = [];
  let pos = 0;
  const cola = (s) => { if (!s) return; if (ps.length) ps.at(-1).post += s; else ps.push({ tipo: 'hueco', txt: s, post: '' }); };
  const poner = (t, crudo) => {
    const c = crudo.replace(/\n+$/, '');
    if (c.trim()) ps.push(...piezasDe(t, c)); else cola(c);
    cola(crudo.slice(c.length));
  };
  if (raiz) {
    pos = texto.length - separarFrontmatter(texto).cuerpo.length;
    if (pos) poner({ type: 'propiedades' }, texto.slice(0, pos));
  }
  for (const t of analizar(texto.slice(pos))) {
    // marked se come a veces los espacios que siguen a una lista: se recuperan del original.
    let i = pos;
    while (!texto.startsWith(t.raw, i) && /\s/.test(texto[i] || '')) i++;
    if (!texto.startsWith(t.raw, i)) break;
    cola(texto.slice(pos, i));
    poner(t, t.raw);
    pos = i + t.raw.length;
  }
  if (pos < texto.length) poner({ type: 'resto' }, texto.slice(pos));
  nivelar(ps);
  return ps;
}

export function cuerpoDe(p) {
  switch (p.tipo) {
    case 'titulo': return p.pre + (p.txt && !/\s$/.test(p.pre) ? ' ' : '') + p.txt;
    case 'fila': { const pre = p.sangria + p.marca + p.hueco + p.casilla; return pre + (p.txt && !/\s$/.test(pre) ? ' ' : '') + p.txt; }
    case 'codigo': {
      let { abre, cierra } = p;
      const v = /^(`+|~+)/.exec(abre)[1];
      // Si el código contiene una valla igual, la de fuera tiene que ser más larga.
      const dentro = Math.max(0, ...p.txt.split('\n').map((l) => l.trim()).filter((l) => l.startsWith(v) && l === v[0].repeat(l.length)).map((l) => l.length));
      if (dentro) { const extra = v[0].repeat(dentro + 1 - v.length); abre = extra + abre; cierra = v + extra; }
      return `${abre}\n${p.nada && !p.txt ? '' : `${p.txt}\n`}${cierra}`;
    }
    case 'tabla': return p.filas.map(textoFila).join('\n');
    case 'cita': return [...(p.pre == null ? [] : [p.pre + (p.txt && !/\s$/.test(p.pre) ? ' ' : '') + p.txt]), ...reponer(p)].join('\n');
    case 'sangria': return reponer(p).join('\n');
    default: return p.txt;
  }
}

export function unir(piezas) {
  const r = [];
  for (const p of piezas) {
    if (!vacia(p)) { r.push({ p, c: cuerpoDe(p), post: p.post }); continue; }
    const u = r.at(-1);
    if (u && u.p.tipo !== 'hueco') u.post = p.tras === u.p ? p.postVacio : p.post;
  }
  return r.map((x) => x.c + x.post).join('');
}

/* ---------- Cambios de estructura ---------- */

const enLista = (p) => p.tipo === 'fila' || p.tipo === 'sangria';

/** Garantiza entre dos piezas los saltos justos para que sigan siendo dos. */
export function separar(a, b) {
  if (!a || !b || a.tipo === 'hueco') return;
  const hacen = (enLista(a) && enLista(b)) || a.tipo === 'titulo' ? 1 : 2;
  a.post += '\n'.repeat(Math.max(0, hacen - saltos(a.post)));
}

export function insertarTras(piezas, i, q) {
  const a = piezas[i];
  const b = piezas[i + 1];
  if (a) {
    const hueca = vacia(a) && a.tras;
    q.tras = hueca ? a.tras : a;
    q.postVacio = hueca ? a.postVacio : a.post;
    q.post = a.post;
    if (a.tipo !== 'hueco') a.post = enLista(a) && enLista(q) ? (b && enLista(b) ? a.post : '\n') : '\n\n';
    else { q.post = ''; q.postVacio = a.post; }
  }
  piezas.splice(i + 1, 0, q);
  separar(a, q);
  separar(q, b);
}

export function quitar(piezas, i) {
  const [p] = piezas.splice(i, 1);
  const a = piezas[i - 1];
  const b = piezas[i];
  if (!a || a.tipo === 'hueco') return;
  if (vacia(p) && p.tras === a) a.post = p.postVacio;
  else if (b) separar(a, b);
  else a.post = p.post;
}

/** Cambia una pieza por otras en el mismo sitio. */
export function sustituir(piezas, i, nuevas) {
  nuevas.at(-1).post = piezas[i].post;
  piezas.splice(i, 1, ...nuevas);
  separar(piezas[i - 1], nuevas[0]);
  separar(nuevas.at(-1), piezas[i + nuevas.length]);
}
