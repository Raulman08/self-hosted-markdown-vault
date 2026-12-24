import { h, limpio, nombreDe, tituloDe, lugarDe, haceCuanto, tramoDia, hora, peso, cuantos, iconoArchivo, iconoSeccion, punto, ESTADOS, botonCopiar } from './util.js';
import { icono } from './iconos.js';
import { inicio, arbol, archivo, href, urlCruda, nodo, readmeDe, anotarVisto, esNotas, espacioActual, publicacion, acciones, ESPACIOS } from './datos.js';
import { relieve } from './relieve.js';
import { ordenar, zonas, selectorEspacio, esSistemaClaude } from './lateral.js';
import { seccionPublicar } from './publicar.js';
import { seccionAcciones } from './acciones.js';
import { visorCodigo } from './codigo.js';
import { convertir } from './markdown.js';
import { ampliar } from './diagramas.js';
import { admiteNotas } from './editor.js';

/* Cada vista devuelve { titulo, el, barra: { volver, migas, acciones }, indice?, alMontar? } */

/* ---------- Portada ---------- */

function filaProyecto(p) {
  return h('li', { class: 'proyecto' },
    h('a', { class: 'ficha', href: href('vault', p.path) },
      punto(p.status),
      h('span', { class: 'que' },
        h('span', { class: 'tit' }, limpio(p.name)),
        p.summary && h('span', { class: 'resumen' }, p.summary.replace(/^[🟢🟡🔵⚫]\uFE0F?\s*/u, '').replace(/[*`]|\[\[(?:[^\]|]*\|)?|\]\]/g, '')))),
    p.app && h('a', { class: 'a-codigo', href: href('apps', p.app), 'aria-label': `Código de ${p.name}`, title: 'Ver el código' }, icono('codigo', 18)));
}

function seccionProyectos(proyectos) {
  const cuerpo = h('div', { class: 'grupos' });
  const orden = [...Object.keys(ESTADOS), null].filter((e) => proyectos.some((p) => (ESTADOS[p.status] ? p.status : null) === e));
  let modo = 'estado';
  const pintar = () => {
    const grupos = new Map();
    if (modo === 'estado') orden.forEach((e) => grupos.set(e, []));
    for (const p of proyectos) {
      const k = modo === 'estado' ? (ESTADOS[p.status] ? p.status : null) : p.category;
      if (!grupos.has(k)) grupos.set(k, []);
      grupos.get(k).push(p);
    }
    cuerpo.replaceChildren(...[...grupos].map(([k, ps]) => h('section', { class: 'grupo' },
      h('h3', {}, modo === 'estado' ? (k ? ESTADOS[k].varios : 'Sin estado anotado') : limpio(k || 'Otros'), h('span', { class: 'n' }, ps.length)),
      h('ul', { class: 'lista' }, ps.map(filaProyecto)))));
  };
  const botones = [['estado', 'Por estado'], ['tema', 'Por categoría']].map(([id, t]) => h('button', { type: 'button', 'aria-pressed': String(id === modo), onclick: (e) => {
    modo = id;
    botones.forEach((b) => b.setAttribute('aria-pressed', String(b === e.currentTarget)));
    pintar();
  } }, t));
  pintar();
  return h('section', { class: 'proyectos' }, h('div', { class: 'encabezado' }, h('h2', {}, 'Proyectos'), h('div', { class: 'segmentos' }, botones)), cuerpo);
}

function seccionRecientes(recientes) {
  const dias = new Map();
  for (const r of recientes) {
    const d = tramoDia(r.mtime);
    if (!dias.has(d)) dias.set(d, []);
    dias.get(d).push(r);
  }
  const sec = h('section', { class: 'recientes' }, h('div', { class: 'encabezado' }, h('h2', {}, 'Últimos cambios')),
    [...dias].map(([d, rs]) => [h('h3', {}, d), h('ol', {}, rs.map((r) => h('li', {}, h('a', { href: href(r.root, r.path) },
      h('time', {}, hora(r.mtime)),
      h('span', { class: 'que' }, h('span', { class: 'tit' }, tituloDe(r)), h('span', { class: 'sitio' }, r.root === 'apps' ? 'Código / ' : '', lugarDe(r.root, r.path)))))))]));
  if (recientes.length > 6) {
    sec.classList.add('corta');
    sec.querySelectorAll('li').forEach((li, i) => { if (i >= 6) li.classList.add('extra'); });
    sec.querySelectorAll('ol').forEach((ol) => { if ([...ol.children].every((l) => l.classList.contains('extra'))) ol.previousElementSibling.classList.add('extra'); });
    sec.append(h('button', { class: 'ver-mas', type: 'button', onclick: (e) => { sec.classList.remove('corta'); e.currentTarget.remove(); } }, `Ver los ${recientes.length}`));
  }
  return sec;
}

/** Los botones que actúan sobre el repositorio y lo que queda por publicar, que cambia tras usarlos. */
function ladoCompartido(porSubir, sinc) {
  let publicar = porSubir && seccionPublicar(porSubir);
  const alTerminar = async () => {
    const e = await publicacion().catch(() => null);
    if (!e || !publicar) return;
    const nueva = seccionPublicar(e);
    publicar.replaceWith(nueva);
    publicar = nueva;
  };
  return h('div', { class: 'lado' }, sinc && Object.keys(sinc.bloqueos).length > 0 && seccionAcciones(sinc, alTerminar), publicar);
}

export async function vistaInicio() {
  const espacio = ESPACIOS[espacioActual()];
  const { notas } = espacio;
  const traer = (root) => (espacio.raices.includes(root) ? arbol(root).catch(() => null) : null);
  const publica = notas === 'empresa';
  const [home, v, a, g, porSubir, sinc] = await Promise.all([inicio(), traer(notas), traer('apps'), traer('claude'), publica ? publicacion().catch(() => null) : null, publica ? acciones().catch(() => null) : null]);
  const cimas = (v ? zonas(v.raiz, home) : []).map((n) => ({ nombre: limpio(n.name), href: href(notas, n.path), n: n.total + (esSistemaClaude(notas, n.path) && g ? g.raiz.total : 0) }));
  if (!cimas.length) for (const s of home.sections) cimas.push({ nombre: limpio(s.path), href: href(notas, s.path), n: s.count });
  if (a) cimas.push({ nombre: 'Código', href: href('apps'), n: a.raiz.total });
  const ultimo = home.recent[0];
  const mapa = relieve(cimas);
  const el = h('div', { class: 'portada' },
    h('div', { class: 'mapa' }, mapa.caja,
      h('div', { class: 'titular' }, h('div', { class: 'cabecera-mapa' }, h('h1', {}, 'Atlas'), selectorEspacio()),
        ultimo && h('p', {}, 'Último cambio ', haceCuanto(ultimo.mtime), ', en ', h('a', { href: href(ultimo.root, ultimo.path) }, tituloDe(ultimo))))),
    h('div', { class: 'columnas' }, seccionRecientes(home.recent), publica ? ladoCompartido(porSubir, sinc) : seccionProyectos(home.projects)));
  return { titulo: publica ? espacio.nombre : 'Atlas', el, barra: {}, clase: 'es-portada', alMontar: mapa.trazar };
}

/* ---------- Carpetas ---------- */

function migasDe(root, path) {
  const m = [{ t: { vault: 'Notas', empresa: ESPACIOS.empresa.nombre, claude: 'Globales' }[root] || 'Código', href: href(root) }];
  if (root === 'claude') m.unshift({ t: 'Notas', href: href('vault') }, { t: limpio('.claude'), href: href('vault', '.claude') });
  const p = path.split('/').filter(Boolean);
  p.forEach((s, i) => m.push({ t: root !== 'apps' ? limpio(s) : s, href: href(root, p.slice(0, i + 1).join('/')) }));
  return m;
}

function filaNodo(root, n, raiz) {
  const dir = n.type === 'dir';
  const nombre = nombreDe(root, n);
  return h('li', {}, h('a', { href: href(root, n.path), class: dir ? 'dir' : 'arch' },
    icono(dir ? (raiz ? (root !== 'apps' ? iconoSeccion(n.path) : 'app') : 'carpeta') : iconoArchivo(n), 21),
    h('span', { class: `tit${root === 'apps' && !dir ? ' mono' : ''}` }, nombre),
    h('span', { class: 'dato' }, dir ? cuantos(n.total, 'archivo', 'archivos') : peso(n.size)),
    h('span', { class: 'dato fecha' }, n.mtime ? haceCuanto(n.mtime) : ''),
    icono('punta', 14)));
}

async function vistaCarpeta(root, n) {
  const path = n.path;
  const migas = migasDe(root, path);
  const titulo = path ? nombreDe(root, n) : migas.at(-1).t;
  const sistema = esSistemaClaude(root, path) && (await arbol('claude').catch(() => null))?.raiz;
  const total = n.total + (sistema ? sistema.total : 0);
  const hijos = path || !esNotas(root) ? ordenar(n.children || [], path) : [...zonas(n), ...ordenar((n.children || []).filter((c) => c.type === 'file' || (c.name[0] === '.' && c.name !== '.claude')), '')];
  const readme = readmeDe(n);
  let doc = null;
  if (readme) {
    try {
      const f = await archivo(root, readme.path);
      const c = convertir(f.content, { root, path: readme.path, links: f.links });
      doc = h('section', { class: 'leeme' }, h('div', { class: 'encabezado' }, h('h2', {}, 'README'), h('a', { href: href(root, readme.path) }, 'Abrir entero')), c.cuerpo);
    } catch { /* la lista de archivos basta */ }
  }
  const crear = admiteNotas(path, root);
  const lista = (r, cs, cima) => h('ul', { class: 'lista nodos' }, cs.map((c) => filaNodo(r, c, cima)));
  const el = h('article', { class: 'carpeta' },
    h('header', { class: 'cabecera' }, h('h1', {}, titulo),
      h('p', { class: 'meta' }, path || root !== 'vault' ? cuantos(total, 'archivo', 'archivos') : `${cuantos(total, 'archivo', 'archivos')} de la vault de Obsidian`)),
    sistema ? [h('h2', { class: 'apartado' }, 'De la vault'), lista(root, hijos), h('h2', { class: 'apartado' }, 'Globales'), lista('claude', ordenar(sistema.children || [], ''))]
      : hijos.length ? lista(root, hijos, !path) : h('p', { class: 'meta' }, 'Esta carpeta no tiene archivos.'),
    crear && path && !readme && h('p', { class: 'laguna' }, 'Esta carpeta no tiene README. ', h('a', { href: `${href(root, path)}?nueva=README` }, 'Escribirlo')),
    doc);
  const acciones = crear ? [h('a', { class: 'accion', href: `${href(root, path)}?nueva`, 'aria-label': 'Nueva nota', title: 'Nueva nota en esta carpeta' }, icono('nota-nueva', 19), h('span', { class: 'siempre' }, 'Nueva nota'))] : [];
  return { titulo, el, barra: { volver: migas.at(-2) || { t: 'Inicio', href: ESPACIOS[espacioActual()].inicio }, migas, acciones } };
}

/* ---------- Archivos ---------- */

function listaEnlaces(titulo, items, ico) {
  if (!items?.length) return null;
  return h('section', {}, h('h2', {}, titulo, h('span', { class: 'n' }, items.length)), h('ul', {}, items.map((i) => h('li', {},
    h('a', { href: href(i.root, i.path) }, icono(ico, 17), h('span', { class: 'que' }, h('span', { class: 'tit' }, tituloDe(i)), h('span', { class: 'sitio' }, lugarDe(i.root, i.path))))))));
}

export function listaIndice(indice) {
  return h('ul', { class: 'indice' }, indice.map((i) => h('li', {}, h('a', { href: `#${i.id}`, style: `--n:${i.nivel}` }, i.texto))));
}

const avisoCorte = (f) => f.truncated && h('p', { class: 'corte' }, 'El archivo es muy largo y solo se muestra el principio. ', h('a', { href: urlCruda(f.root, f.path), target: '_blank' }, 'Abrir completo'));

async function vistaArchivo(root, path, opciones) {
  const f = await archivo(root, path);
  f.root = root;
  const n = nodo(root, path) || { name: f.name, type: 'file', ext: f.ext, path };
  const migas = migasDe(root, path);
  const volver = migas.at(-2);
  const acciones = [];
  const meta = [f.mtime && `Modificado ${haceCuanto(f.mtime)}`, peso(f.size)];
  let cuerpo;
  let indice = [];
  let nombre = nombreDe(root, n);
  let tituloNodos = null;
  const nota = f.kind === 'markdown' && !opciones.fuente;
  if (nota) {
    const c = convertir(f.content, { root, path, links: f.links });
    cuerpo = c.cuerpo;
    indice = c.indice;
    tituloNodos = c.titulo;
    if (/^readme\.md$/i.test(f.name) && path.includes('/')) nombre = migas.at(-2).t;
    meta.pop();
    meta.push(`${Math.max(1, Math.round(c.palabras / 220))} min de lectura`);
  } else if (f.kind === 'markdown' || f.kind === 'code') {
    const v = visorCodigo(f.content || '', f.name);
    cuerpo = v.caja;
    meta.push(cuantos(v.lineas, 'línea', 'líneas'));
    const b = h('button', { class: 'accion', type: 'button', 'aria-pressed': String(v.ajustado), 'aria-label': 'Ajustar líneas', title: 'Ajustar líneas largas', onclick: () => {
      v.ajustar(!v.ajustado);
      b.setAttribute('aria-pressed', String(v.ajustado));
    } }, icono('ajuste', 18), h('span', {}, 'Ajustar'));
    acciones.push(b, botonCopiar(() => f.content));
  } else if (f.kind === 'image') {
    const img = h('img', { src: urlCruda(root, path), alt: f.name });
    img.addEventListener('click', () => ampliar(img.cloneNode(), f.name));
    cuerpo = h('figure', { class: 'lamina' }, img);
  } else {
    cuerpo = h('p', { class: 'binario' }, 'Este archivo no es texto, así que no se puede leer aquí. ', h('a', { href: urlCruda(root, path), target: '_blank' }, 'Abrirlo tal cual'));
  }
  if (f.kind === 'markdown') {
    acciones.unshift(h('a', { class: 'accion', href: href(root, path) + (nota ? '?fuente' : ''), 'aria-label': nota ? 'Ver el texto original' : 'Ver como nota', title: nota ? 'Ver el texto original' : 'Ver como nota', 'data-reemplazar': '1' },
      icono(nota ? 'fuente' : 'lectura', 18), h('span', {}, nota ? 'Original' : 'Leer')));
    if (nota) acciones.push(botonCopiar(() => f.content));
  }
  if (nota && f.editable && !f.truncated) acciones.unshift(h('a', { class: 'accion', href: `${href(root, path)}?editar`, 'aria-label': 'Editar', title: 'Editar la nota' }, icono('editar', 19), h('span', { class: 'siempre' }, 'Editar')));
  if (f.kind === 'image' || f.kind === 'binary') acciones.push(h('a', { class: 'accion', href: urlCruda(root, path), target: '_blank', 'aria-label': 'Abrir archivo' }, icono('abrir', 18), h('span', {}, 'Abrir')));
  const titulo = tituloNodos ? tituloNodos.map((x) => x.textContent).join('').trim() || nombre : nombre;
  const vinculos = [listaEnlaces('Código relacionado', f.related?.filter((r) => r.root === 'apps'), 'codigo'), listaEnlaces('Notas relacionadas', f.related?.filter((r) => r.root !== 'apps'), 'notas'), listaEnlaces('Enlazan aquí', f.backlinks, 'enlace')].filter(Boolean);
  const margen = (indice.length > 1 || vinculos.length > 0) && h('aside', { class: 'margen', 'aria-label': 'Índice y enlaces' },
    indice.length > 1 && h('nav', { class: 'en-esta', 'aria-label': 'En esta nota' }, h('h2', {}, 'En esta nota'), listaIndice(indice)),
    vinculos.length ? h('div', { class: 'vinculos' }, vinculos) : null);
  const el = h('article', { class: `documento ${nota ? 'nota' : f.kind}` },
    h('header', { class: 'cabecera' }, h('h1', { class: nota ? null : 'nombre-archivo' }, tituloNodos || nombre), h('p', { class: 'meta' }, meta.filter(Boolean).map((m) => h('span', {}, m)))),
    h('div', { class: 'texto' }, avisoCorte(f), cuerpo), margen);
  anotarVisto({ root, path, title: titulo });
  return { titulo, el, indice, raiz: cuerpo, barra: { volver, migas, acciones }, esNota: nota };
}

export async function vistaSitio(root, path, opciones) {
  await arbol(root).catch(() => null);
  if (root === 'vault') await arbol('apps').catch(() => null);
  if (root === 'claude') await arbol('vault').catch(() => null);
  let n = nodo(root, path);
  if (n === undefined) { // sin árbol: se intenta como archivo
    if (path) return vistaArchivo(root, path, opciones);
    n = (await arbol(root)).raiz;
  }
  return n?.type === 'dir' || (!path && n) ? vistaCarpeta(root, n) : vistaArchivo(root, path, opciones);
}

/* ---------- Errores ---------- */

export function vistaError(estado, reintentar) {
  const [t, p] = {
    0: ['El servidor no contesta', 'Puede que este dispositivo no esté conectado a la red privada (o a la VPN) o que Atlas esté parado.'],
    403: ['Este archivo no se enseña', 'Atlas deja fuera claves, credenciales y archivos privados.'],
    404: ['Aquí no hay nada', 'La ruta ha cambiado de nombre o el archivo ya no existe.'],
  }[estado] || ['Algo ha fallado al abrirlo', `El servidor ha devuelto un error${estado ? ` ${estado}` : ''}.`];
  const partes = location.pathname.split('/').filter(Boolean);
  const casa = ESPACIOS[espacioActual()].inicio;
  const arriba = partes.length > 1 && partes[0] !== 'inicio' ? `/${partes.slice(0, -1).join('/')}` : casa;
  return {
    titulo: t,
    el: h('article', { class: 'tropiezo' }, h('h1', {}, t), h('p', {}, p), h('p', { class: 'ruta' }, decodeURI(location.pathname)),
      h('p', {}, estado === 404 || estado === 403 ? h('a', { href: arriba }, 'Subir a la carpeta') : h('button', { class: 'accion llena', type: 'button', onclick: reintentar }, 'Probar otra vez'))),
    barra: { volver: { t: 'Inicio', href: casa }, migas: [] },
  };
}
