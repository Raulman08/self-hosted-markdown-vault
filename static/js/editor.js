// Editor de notas: sobre la nota dibujada (vivo.js) o en Markdown, con borrador local y guardado que nunca pisa cambios ajenos.
import { h, copiar, avisar, limpio, nombreRaiz, esDiario, haceCuanto, hora } from './util.js';
import { icono } from './iconos.js';
import { archivoFresco, guardarNota, crearNota, arbol, href, nodo, esNotas, olvidar, ErrorApi } from './datos.js';
import { convertir, bloqueDeLinea } from './markdown.js';
import { crearVivo } from './vivo.js';

const mac = /Mac|iPhone|iPad/.test(navigator.platform);

/* ---------- Borradores (solo en este dispositivo) ---------- */

const borradores = {
  leer(k) { try { return JSON.parse(localStorage.getItem(`atlas.borrador.${k}`)); } catch { return null; } },
  poner(k, v) { try { localStorage.setItem(`atlas.borrador.${k}`, JSON.stringify(v)); return true; } catch { return false; } },
  quitar(k) { try { localStorage.removeItem(`atlas.borrador.${k}`); } catch { /* nada que quitar */ } },
};

/* ---------- Diálogo de decisión ---------- */

/** opciones: [[valor, texto, clase]]. Escape o tocar fuera devuelve null. */
export function preguntar(titulo, texto, opciones, extra) {
  return new Promise((ok) => {
    let valor = null;
    const d = h('dialog', { class: `pregunta${extra ? ' ancha' : ''}`, 'aria-label': titulo },
      h('h2', {}, titulo), h('p', {}, texto), extra,
      h('div', { class: 'opciones' }, opciones.map(([v, t, c]) => h('button', { type: 'button', class: `accion ${c || ''}`, onclick: () => { valor = v; d.close(); } }, t))));
    d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
    d.addEventListener('close', () => { setTimeout(() => d.remove(), 250); ok(valor); });
    document.body.append(d);
    d.showModal();
  });
}

/* ---------- Diferencias por líneas ---------- */

function diferencias(a, b) {
  const A = a.split('\n');
  const B = b.split('\n');
  let ini = 0;
  while (ini < A.length && ini < B.length && A[ini] === B[ini]) ini++;
  let fin = 0;
  while (fin < A.length - ini && fin < B.length - ini && A[A.length - 1 - fin] === B[B.length - 1 - fin]) fin++;
  const x = A.slice(ini, A.length - fin);
  const y = B.slice(ini, B.length - fin);
  const medio = [];
  if (x.length * y.length > 2_000_000) medio.push(...x.map((l) => ['-', l]), ...y.map((l) => ['+', l]));
  else {
    const t = Array.from({ length: x.length + 1 }, () => new Uint32Array(y.length + 1));
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) t[i][j] = x[i] === y[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
    let i = 0; let j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) { medio.push([' ', x[i]]); i++; j++; }
      else if (i < x.length && (j >= y.length || t[i + 1][j] >= t[i][j + 1])) medio.push(['-', x[i++]]);
      else medio.push(['+', y[j++]]);
    }
  }
  const antes = A.slice(Math.max(0, ini - 2), ini).map((l) => [' ', l]);
  const despues = fin ? A.slice(A.length - fin, A.length - fin + 2).map((l) => [' ', l]) : [];
  return [...antes, ...medio, ...despues];
}

function tablaDiferencias(disco, mio) {
  const nombre = { '-': 'Solo en el servidor', '+': 'Solo en lo tuyo', ' ': '' };
  return h('div', {}, h('p', { class: 'leyenda' }, h('span', { class: 'menos' }, 'Solo en el servidor'), h('span', { class: 'mas' }, 'Solo en lo tuyo')),
    h('div', { class: 'diferencias', tabindex: '0', role: 'region', 'aria-label': 'Diferencias' }, diferencias(disco, mio).map(([s, l]) => h('div', { class: s === '-' ? 'menos' : s === '+' ? 'mas' : '', 'aria-label': nombre[s] ? `${nombre[s]}: ${l}` : null }, l || '\u00a0'))));
}

/* ---------- Nombre de archivo ---------- */

/** «Guía de uso» -> Guia_de_uso.md, como el resto de la vault. */
export function nombreArchivo(titulo) {
  const base = titulo.trim().replace(/\.md$/i, '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[\\/:*?"<>|#^[\]\x00-\x1f]/g, '').trim().replace(/^\.+/, '').replace(/\s+/g, '_').slice(0, 120);
  return base ? `${base}.md` : '';
}

/* ---------- Área de escritura ---------- */

/** `ta` es un <textarea> o el campo equivalente del editor visual. */
function escribir(ta, texto) {
  if (ta.insertar) return ta.insertar(texto);
  // execCommand conserva el deshacer del navegador; si falta, se inserta a mano.
  ta.focus();
  if (!document.execCommand('insertText', false, texto)) {
    ta.setRangeText(texto, ta.selectionStart, ta.selectionEnd, 'end');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

function envolver(ta, a, b = a, relleno = '') {
  const { selectionStart: i, selectionEnd: f } = ta;
  const s = ta.value.slice(i, f) || relleno;
  escribir(ta, a + s + b);
  ta.setSelectionRange(i + a.length, i + a.length + s.length);
}

function prefijar(ta, prefijo) {
  const v = ta.value;
  const i = v.lastIndexOf('\n', ta.selectionStart - 1) + 1;
  let f = v.indexOf('\n', ta.selectionEnd);
  if (f < 0) f = v.length;
  const lineas = v.slice(i, f).split('\n');
  const quitar = lineas.every((l) => l.startsWith(prefijo));
  const nuevo = lineas.map((l) => (quitar ? l.slice(prefijo.length) : prefijo + l.replace(/^(#{1,6} |- \[[ x]\] |- )/, ''))).join('\n');
  ta.setSelectionRange(i, f);
  escribir(ta, nuevo);
}

/** Intro dentro de una lista la continúa; en un punto vacío, la termina. */
function continuarLista(ta) {
  if (ta.selectionStart !== ta.selectionEnd) return false;
  const v = ta.value;
  const i = v.lastIndexOf('\n', ta.selectionStart - 1) + 1;
  const linea = v.slice(i, ta.selectionStart);
  const m = /^(\s*(?:> ?)*)([-*+] \[[ xX]\] |[-*+] |(\d+)([.)]) )/.exec(linea);
  if (!m) return false;
  if (linea === m[0]) { ta.setSelectionRange(i, ta.selectionStart); escribir(ta, '\n'); return true; }
  const marca = m[3] ? `${+m[3] + 1}${m[4]} ` : m[2].replace(/\[[xX]\]/, '[ ]');
  escribir(ta, `\n${m[1]}${marca}`);
  return true;
}

function destinoWiki(n, indice) {
  const base = n.name.replace(/\.md$/i, '');
  const repetido = indice.filter((o) => o.name.toLowerCase() === n.name.toLowerCase()).length > 1;
  if (!repetido) return base;
  const carpeta = n.path.split('/').at(-2);
  return `${n.path.replace(/\.md$/i, '')}|${/^readme$/i.test(base) && carpeta ? limpio(carpeta) : limpio(base)}`;
}

/* ---------- Vista ---------- */

/**
 * Editar: { root, path }. Crear: { root, carpeta, propuesta }.
 * salir(destino) navega sustituyendo la entrada del historial.
 */
export async function vistaEditor({ root, path, carpeta, propuesta = '' }, { salir, cerrar }) {
  const nueva = path == null;
  const clave = `${root === 'vault' ? '' : `${root}:`}${nueva ? `nueva:${carpeta}` : path}`;
  let f = { content: '', links: {}, version: null };
  if (!nueva) {
    f = await archivoFresco(root, path);
    if (!f.editable || f.truncated) throw new ErrorApi(403);
  }
  const a = await arbol(root).catch(() => null);
  const notas = a ? [...a.indice.values()].filter((n) => n.type === 'file' && /\.md$/i.test(n.name)) : [];
  let guardado = (f.content || '').replace(/\r\n?/g, '\n');
  let version = f.version;
  let ocupado = false;
  let conflicto = false;
  let terminado = false;

  const ta = h('textarea', { class: 'papel', 'aria-label': 'Texto de la nota en Markdown', spellcheck: 'true', autocapitalize: 'sentences', placeholder: nueva ? 'Escribe aquí en Markdown' : null });
  const vivo = crearVivo({
    contexto: () => ({ root, path: path || rutaNueva() || `${carpeta}/nueva.md`, links: f.links }),
    alCambiar: (texto) => { ta.value = texto; alCambiar(); },
    alMover: ({ tabla }) => { el.classList.toggle('en-tabla', tabla); sugerir(); },
  });
  const enVivo = () => el.dataset.modo === 'vivo';
  // El texto de la nota vive siempre en `ta`; el editor visual lo lee y lo escribe a través de aquí.
  const poner = (texto) => { ta.value = texto; if (enVivo()) vivo.poner(ta.value); };
  const previa = h('div', { class: 'previa', tabindex: '0', role: 'region', 'aria-label': 'Vista previa' });
  const estado = h('span', { class: 'estado-nota', role: 'status' });
  const banda = h('div', { class: 'banda', hidden: true, role: 'alert' });
  const sugerencias = h('div', { class: 'sugerencias', hidden: true, role: 'group', 'aria-label': 'Notas que coinciden' });
  const guardar = h('button', { class: 'accion llena', type: 'button', title: `Guardar (${mac ? '⌘S' : 'Ctrl+S'})`, onclick: () => alGuardar() }, nueva ? 'Crear' : 'Guardar');
  const nombre = nueva && h('input', { class: 'nombre-nota', type: 'text', placeholder: 'Nombre de la nota', 'aria-label': 'Nombre de la nota', autocomplete: 'off', enterkeyhint: 'next', maxlength: '120' });
  const ruta = nueva && h('p', { class: 'ruta-nota' });

  const sucio = () => !terminado && (nueva ? !!(ta.value.trim() && ta.value.trim() !== `# ${nombre.value.trim()}`) : ta.value !== guardado);
  const rutaNueva = () => { const n = nombreArchivo(nombre.value); return n ? (carpeta ? `${carpeta}/${n}` : n) : ''; };

  function mensaje(texto, botones = [], tono = '') {
    banda.className = `banda ${tono}`;
    banda.replaceChildren(h('p', {}, texto), h('div', {}, botones.map(([t, fn]) => h('button', { type: 'button', onclick: fn }, t))));
    banda.hidden = false;
  }
  const callar = () => { banda.hidden = true; };

  function pintarEstado(texto) {
    const s = sucio();
    estado.textContent = texto || (s ? 'Sin guardar' : nueva ? '' : 'Guardado');
    estado.classList.toggle('pendiente', s);
    guardar.disabled = ocupado || (nueva ? !rutaNueva() : !s);
  }

  /* Vista previa */
  let tPrevia;
  function pintarPrevia() {
    const y = previa.scrollTop;
    const c = convertir(ta.value, { root, path: path || rutaNueva() || `${carpeta}/nueva.md`, links: f.links, sinTitulo: true });
    previa.replaceChildren(c.cuerpo);
    if (!ta.value.trim()) previa.replaceChildren(h('p', { class: 'meta' }, 'La nota se verá aquí según escribas.'));
    previa.scrollTop = y;
  }
  const ambos = () => el.isConnected && getComputedStyle(previa).display !== 'none' && getComputedStyle(ta).display !== 'none';
  function seguirCursor() {
    if (!ambos()) return;
    const n = ta.value.slice(0, ta.selectionStart).split('\n').length;
    const b = bloqueDeLinea(previa, n);
    if (!b) return;
    const r = b.getBoundingClientRect();
    const p = previa.getBoundingClientRect();
    if (r.top < p.top + 10 || Math.min(r.bottom, r.top + 80) > p.bottom - 20) previa.scrollTop += r.top - p.top - p.height * 0.35;
  }
  let manda = null;
  ta.addEventListener('scroll', () => {
    if (manda !== 'texto' || !ambos()) return;
    const max = ta.scrollHeight - ta.clientHeight;
    if (max > 0) previa.scrollTop = (ta.scrollTop / max) * (previa.scrollHeight - previa.clientHeight);
  }, { passive: true });
  ta.addEventListener('wheel', () => { manda = 'texto'; }, { passive: true });
  ta.addEventListener('touchmove', () => { manda = 'texto'; }, { passive: true });

  /* Borrador */
  let tBorrador;
  function anotarBorrador() {
    clearTimeout(tBorrador);
    if (sucio()) {
      const bien = borradores.poner(clave, { texto: ta.value, version, t: Date.now(), nombre: nombre?.value });
      if (!bien) pintarEstado('Sin guardar, y sin espacio para el borrador');
    } else borradores.quitar(clave);
  }

  const campo = () => (enVivo() ? vivo.campo() : ta);

  /* Enlaces a notas mientras se escribe [[ */
  function sugerir() {
    const ta = campo();
    if (!ta) { sugerencias.hidden = true; return; }
    const antes = ta.value.slice(0, ta.selectionStart);
    const m = /\[\[([^[\]|#\n]*)$/.exec(antes);
    if (!m) { sugerencias.hidden = true; return; }
    const llano = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[_/]/g, ' ');
    const palabras = llano(m[1]).split(/\s+/).filter(Boolean);
    const lista = notas.filter((n) => { const t = llano(n.path); return palabras.every((p) => t.includes(p)); })
      .sort((x, y) => (llano(y.name).startsWith(palabras[0] || '\0') - llano(x.name).startsWith(palabras[0] || '\0')) || (palabras.length ? 0 : y.mtime - x.mtime)).slice(0, 8);
    sugerencias.replaceChildren(...lista.map((n) => {
      const partes = n.path.split('/');
      const esReadme = partes.length > 1 && /^readme\.md$/i.test(n.name);
      return h('button', { type: 'button', onpointerdown: (e) => e.preventDefault(), onclick: () => {
        const fin = ta.selectionStart;
        const cierra = ta.value.startsWith(']]', fin);
        ta.setSelectionRange(fin - m[1].length, fin + (cierra ? 2 : 0));
        escribir(ta, `${destinoWiki(n, notas)}]]`);
      } }, limpio(esReadme ? partes.at(-2) : n.name), h('small', {}, esReadme ? 'README' : limpio(partes.at(-2) || 'Raíz')));
    }));
    sugerencias.hidden = !lista.length;
  }

  function alCambiar() {
    clearTimeout(tPrevia);
    clearTimeout(tBorrador);
    manda = null;
    tPrevia = setTimeout(() => { if (getComputedStyle(previa).display !== 'none') { pintarPrevia(); seguirCursor(); } }, 180);
    tBorrador = setTimeout(anotarBorrador, 350);
    pintarEstado();
    sugerir();
  }
  ta.addEventListener('input', alCambiar);
  ta.addEventListener('click', () => { sugerir(); seguirCursor(); });
  ta.addEventListener('keydown', (e) => {
    const orden = (mac ? e.metaKey : e.ctrlKey) && !e.altKey && !e.shiftKey;
    if (e.key === 'Enter' && !e.isComposing && !orden && !e.shiftKey && continuarLista(ta)) e.preventDefault();
    else if (orden && e.key.toLowerCase() === 'b') { e.preventDefault(); envolver(ta, '**'); }
    else if (orden && e.key.toLowerCase() === 'i') { e.preventDefault(); envolver(ta, '*'); }
  });

  /* Guardar */
  async function resolverConflicto() {
    let d;
    try { d = await archivoFresco(root, path); } catch { return mensaje('No se ha podido leer la versión del servidor. Lo tuyo sigue aquí.', [['Reintentar', resolverConflicto], ['Copiar lo mío', () => copiarMio()]], 'mal'); }
    const disco = (d.content || '').replace(/\r\n?/g, '\n');
    const mio = ta.value;
    if (disco === mio) { version = d.version; guardado = disco; conflicto = false; callar(); borradores.quitar(clave); return pintarEstado(); }
    const r = await preguntar('Versión del servidor', `Cambió ${haceCuanto(d.mtime)}. Elige con cuál te quedas; hasta entonces no se guarda nada.`,
      [['disco', 'Usar la del servidor'], ['mia', 'Guardar la mía', 'llena']], tablaDiferencias(disco, mio));
    if (r === 'mia') { version = d.version; conflicto = false; callar(); await alGuardar(); }
    else if (r === 'disco') {
      version = d.version; guardado = disco; f.links = d.links; conflicto = false;
      poner(disco);
      borradores.quitar(clave);
      pintarPrevia();
      pintarEstado();
      mensaje('Se ha cargado la versión del servidor.', [['Recuperar lo mío', () => { poner(mio); callar(); alCambiar(); }], ['De acuerdo', callar]]);
    }
  }
  async function copiarMio() { avisar(await copiar(ta.value) ? 'Copiado' : 'El navegador no ha dejado copiar'); }

  async function alGuardar() {
    if (ocupado || guardar.disabled) return false;
    if (conflicto) { await resolverConflicto(); return false; }
    const texto = ta.value;
    const destino = nueva ? rutaNueva() : path;
    ocupado = true;
    pintarEstado('Guardando');
    anotarBorrador();
    try {
      if (nueva) {
        await crearNota(destino, texto.trim() ? texto : `# ${nombre.value.trim()}\n`, root);
        terminado = true;
        clearTimeout(tBorrador);
        borradores.quitar(clave);
        olvidar();
        avisar('Nota creada');
        salir(href(root, destino), { creada: true });
        return true;
      }
      const r = await guardarNota(path, texto, version, root);
      version = r.version;
      guardado = texto;
      olvidar();
      anotarBorrador();
      callar();
      ocupado = false;
      pintarEstado(sucio() ? null : `Guardado a las ${hora(Date.now())}`);
      return true;
    } catch (e) {
      ocupado = false;
      pintarEstado();
      const s = e.estado;
      if (s === 409 && nueva) mensaje('Ya hay una nota con ese nombre en esta carpeta. Cambia el nombre; lo escrito se queda.', [['Abrir la que existe', () => salir(href(root, destino))]], 'mal');
      else if (s === 409) {
        conflicto = true;
        mensaje('Esta nota ha cambiado en el servidor mientras la editabas. No se ha sobrescrito nada y lo tuyo sigue aquí.', [['Comparar versiones', resolverConflicto], ['Copiar lo mío', copiarMio]], 'mal');
      } else {
        const porque = s === 0 ? 'Sin conexión con el servidor.' : e.detalle ? `${e.detalle}.` : 'El servidor no ha podido guardarla.';
        mensaje(`${porque} Lo que has escrito queda como borrador en este dispositivo.`, [['Reintentar', alGuardar], ['Copiar lo mío', copiarMio]], 'mal');
      }
      return false;
    }
  }

  // El navegador pierde el cursor al deshacer un «atrás» o cerrar un diálogo: se recuerda y se repone.
  let cursor = [0, 0];
  for (const ev of ['input', 'keyup', 'pointerup', 'blur']) ta.addEventListener(ev, () => { if (ta.selectionEnd) cursor = [ta.selectionStart, ta.selectionEnd]; });
  function reponerCursor() {
    if (enVivo()) return vivo.enfocar();
    ta.blur();
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(...cursor);
  }

  /* Al salir con cambios */
  async function guardia() {
    if (!sucio()) return true;
    anotarBorrador();
    const r = await preguntar('Hay cambios sin guardar', 'Si sales, lo escrito queda como borrador en este dispositivo y lo verás al volver a editar.',
      [['seguir', 'Seguir editando'], ['borrador', 'Salir con borrador'], ...(nueva && !rutaNueva() ? [] : [['guardar', nueva ? 'Crear y salir' : 'Guardar y salir', 'llena']])]);
    if (r === 'borrador') return true;
    if (r !== 'guardar') reponerCursor();
    if (r === 'guardar') { const bien = await alGuardar(); return bien && !nueva; }
    return false;
  }
  const alDescargar = (e) => { if (sucio()) { anotarBorrador(); e.preventDefault(); } };
  const alOcultar = () => { if (document.hidden) anotarBorrador(); };
  const atajo = (e) => {
    if (e.key === 'Escape') sugerencias.hidden = true;
    if (e.key.toLowerCase() === 's' && (e.metaKey || e.ctrlKey) && !e.altKey) { e.preventDefault(); alGuardar(); }
  };
  // Con el teclado del móvil abierto, el editor ocupa justo lo que se ve.
  const vv = window.visualViewport;
  const medir = () => {
    document.documentElement.style.setProperty('--alto-visible', `${vv.height}px`);
    document.documentElement.style.setProperty('--desde', `${vv.offsetTop}px`);
  };

  /* Herramientas */
  const util = (ico, texto, fn) => h('button', { type: 'button', class: 'util', 'aria-label': texto, title: texto, onpointerdown: (e) => e.preventDefault(), onclick: fn }, icono(ico, 20));
  const modos = [['vivo', 'Nota'], ['texto', 'Markdown']].map(([id, t]) => h('button', { type: 'button', 'aria-pressed': String(id === 'vivo'), onclick: () => cambiarModo(id) }, t));
  function cambiarModo(id) {
    if (el.dataset.modo === id) return;
    el.dataset.modo = id;
    modos.forEach((b, i) => b.setAttribute('aria-pressed', String((i === 0) === (id === 'vivo'))));
    el.classList.remove('en-tabla');
    sugerencias.hidden = true;
    if (id === 'vivo') vivo.poner(ta.value); else { ta.setSelectionRange(0, 0); ta.scrollTop = 0; pintarPrevia(); }
  }
  /** Cada orden actúa sobre la nota dibujada o, en Markdown, sobre el texto. */
  const segun = (visual, enTexto) => () => (enVivo() ? visual() : enTexto());
  const rodear = (a, b) => segun(() => vivo.envolver(a, b), () => envolver(ta, a, b));
  const soloVivo = (ico, texto, fn, clase = '') => { const b = util(ico, texto, fn); b.className += ` solo-vivo ${clase}`; return b; };
  const el = h('article', { class: 'editor', 'data-modo': 'vivo' },
    nueva && h('div', { class: 'cabeza-nueva' }, nombre, ruta),
    banda,
    h('div', { class: 'mesa' }, vivo.el, ta, previa),
    sugerencias,
    h('div', { class: 'utiles' },
      h('div', { class: 'segmentos cambia-modo', role: 'group', 'aria-label': 'Modo de edición' }, modos),
      h('div', { class: 'fila-utiles', role: 'toolbar', 'aria-label': 'Formato' },
        soloVivo('fila-mas', 'Añadir fila', () => vivo.enTabla('fila'), 'de-tabla'),
        soloVivo('columna-mas', 'Añadir columna', () => vivo.enTabla('columna'), 'de-tabla'),
        soloVivo('fila-menos', 'Quitar fila', () => vivo.enTabla('quitar-fila'), 'de-tabla'),
        soloVivo('columna-menos', 'Quitar columna', () => vivo.enTabla('quitar-columna'), 'de-tabla'),
        soloVivo('mas', 'Añadir bloque debajo', () => vivo.bloque('parrafo')),
        util('titular', 'Apartado', segun(() => vivo.bloque('titular'), () => prefijar(ta, '## '))),
        util('negrita', 'Negrita', rodear('**')),
        util('cursiva', 'Cursiva', rodear('*')),
        util('lista', 'Lista', segun(() => vivo.bloque('lista'), () => prefijar(ta, '- '))),
        util('tarea', 'Tarea', segun(() => vivo.bloque('tarea'), () => prefijar(ta, '- [ ] '))),
        util('enlace-nota', 'Enlazar otra nota', () => { const c = campo(); if (!c) return; envolver(c, '[[', ']]'); const p = campo().selectionEnd; campo().setSelectionRange(p, p); sugerir(); }),
        util('vinculo', 'Enlace web', rodear('[', ']()')),
        util('codigo', 'Código', segun(() => { const c = campo(); if (c && !c.value) vivo.bloque('codigo'); else vivo.envolver('`'); }, () => (ta.value.slice(ta.selectionStart, ta.selectionEnd).includes('\n') ? envolver(ta, '```\n', '\n```') : envolver(ta, '`')))),
        soloVivo('tabla', 'Tabla', () => vivo.bloque('tabla')),
        util('atencion', 'Recuadro de aviso', segun(() => vivo.bloque('recuadro'), () => { const p = ta.selectionStart; escribir(ta, `${p && ta.value[p - 1] !== '\n' ? '\n' : ''}> [!warning] Atención\n> `); })),
        soloVivo('deshacer', 'Deshacer', vivo.deshacer),
        soloVivo('rehacer', 'Rehacer', vivo.rehacer),
        soloVivo('borrar', 'Borrar bloque', vivo.borrar))));

  const alTexto = (fin) => {
    if (enVivo()) return vivo.enfocar(fin);
    ta.focus({ preventScroll: true });
    const p = fin ? ta.value.length : 0;
    ta.setSelectionRange(p, p);
  };

  /* Contenido inicial */
  const b = borradores.leer(clave);
  ta.value = guardado;
  if (nueva) {
    const hoy = new Date();
    const fecha = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${String(hoy.getDate()).padStart(2, '0')}`;
    nombre.value = propuesta || (esDiario(carpeta) ? fecha : '');
    let previo = nombre.value.trim();
    const titulo = () => (/^readme$/i.test(nombre.value.trim()) ? limpio(carpeta.split('/').pop()) : nombre.value.trim());
    if (previo) ta.value = `# ${titulo()}\n\n`;
    previo = titulo();
    const pintarRuta = () => {
      const r = rutaNueva();
      ruta.textContent = r ? `Se guardará en ${r}` : `En ${carpeta ? carpeta.split('/').map(limpio).join(' / ') : nombreRaiz(root).replace('R', 'la r')}`;
    };
    nombre.addEventListener('input', () => {
      // El título de la nota sigue al nombre mientras no se haya tocado a mano.
      const viejo = `# ${previo}`;
      if (!ta.value.trim()) ta.value = `# ${titulo()}\n\n`;
      else if (ta.value === viejo || ta.value.startsWith(`${viejo}\n`)) ta.value = `# ${titulo()}${ta.value.slice(viejo.length)}`;
      previo = titulo();
      if (banda.classList.contains('mal')) callar();
      poner(ta.value);
      pintarRuta();
      alCambiar();
    });
    nombre.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); alTexto(true); } });
    if (b?.texto && (!propuesta || propuesta === b.nombre)) {
      const limpia = ta.value; const nom = nombre.value;
      ta.value = b.texto; nombre.value = b.nombre || nombre.value; previo = titulo();
      mensaje(`Recuperado el borrador de ${haceCuanto(b.t)}.`, [['Empezar de cero', () => { poner(limpia); nombre.value = nom; previo = titulo(); borradores.quitar(clave); callar(); pintarRuta(); alCambiar(); }], ['De acuerdo', callar]]);
    }
    pintarRuta();
  } else if (b?.texto != null && b.texto !== guardado) {
    ta.value = b.texto;
    const actual = version;
    version = b.version; // si el disco cambió desde el borrador, el servidor avisará con un 409
    mensaje(`Recuperado lo que escribiste ${haceCuanto(b.t)} y no guardaste.`, [['Descartarlo', () => { poner(guardado); version = actual; borradores.quitar(clave); callar(); alCambiar(); }], ['Seguir con él', callar]]);
  }

  vivo.poner(ta.value);

  const titulo = nueva ? 'Nueva nota' : limpio(path.split('/').pop() === 'README.md' && path.includes('/') ? path.split('/').at(-2) : path.split('/').pop());
  return {
    titulo, el, clase: 'editando', guardia,
    barra: { cerrar, estado, acciones: [guardar] },
    alMontar() {
      addEventListener('beforeunload', alDescargar);
      document.addEventListener('visibilitychange', alOcultar);
      addEventListener('keydown', atajo);
      vv?.addEventListener('resize', medir);
      vv?.addEventListener('scroll', medir);
      if (vv) medir();
      vivo.montar();
      pintarEstado();
      const tactil = matchMedia('(pointer: coarse)').matches;
      if (nueva && !nombre.value) nombre.focus();
      else if (!tactil || nueva) alTexto(nueva);
    },
    alDesmontar() {
      clearTimeout(tBorrador);
      clearTimeout(tPrevia);
      vivo.desmontar();
      removeEventListener('beforeunload', alDescargar);
      document.removeEventListener('visibilitychange', alOcultar);
      removeEventListener('keydown', atajo);
      vv?.removeEventListener('resize', medir);
      vv?.removeEventListener('scroll', medir);
    },
  };
}

/** ¿Se pueden crear notas en esta carpeta? Las que empiezan por punto son de sistema. */
export const admiteNotas = (path, root = 'vault') => esNotas(root) && !path.split('/').some((p) => p.startsWith('.')) && nodo(root, path) !== null;
