import { h, marcado, tituloDe, lugarDe, iconoArchivo } from './util.js';
import { icono } from './iconos.js';
import { buscar, href, vistos, espacioActual, espacioDe, ESPACIOS } from './datos.js';

let dlg; let segmentos; let campo; let lista; let estado; let ir;
let control; let espera; let resultados = []; let consulta = ''; let ambito = 'todo'; let activo = -1;
const AMBITOS = [['todo', 'Todo'], ['vault', 'Notas'], ['apps', 'Código']];

function fila(r, i) {
  const nombre = r.path.split('/').pop();
  const contenido = r.match === 'content' && r.snippet;
  return h('a', {
    class: 'hallazgo', role: 'option', id: `r${i}`, 'aria-selected': 'false', tabindex: '-1',
    href: href(r.root, r.path, contenido ? r.line : null),
  },
  icono(r.root === 'apps' && r.type === 'dir' ? 'app' : iconoArchivo({ name: nombre, type: 'file' }), 20),
  h('span', { class: 'que' },
    h('span', { class: 'tit' }, marcado(tituloDe(r), consulta)),
    contenido && h('span', { class: `trozo${r.root === 'apps' ? ' mono' : ''}` }, marcado(r.snippet.trim(), consulta)),
    h('span', { class: 'sitio' }, r.root === 'apps' ? 'Código / ' : '', lugarDe(r.root, r.path))),
  contenido && r.line ? h('span', { class: 'lin' }, `línea ${r.line}`) : null);
}

function pintar() {
  const v = resultados.filter((r) => ambito === 'todo' || (r.root === 'apps') === (ambito === 'apps'));
  lista.replaceChildren(...v.map(fila));
  lista.scrollTop = 0;
  marcar(v.length ? 0 : -1);
  if (!consulta) {
    estado.textContent = v.length ? 'Abiertos hace poco' : 'Busca en títulos, rutas y contenido. Vale sin acentos.';
  } else if (!v.length) {
    const otros = resultados.length;
    estado.textContent = otros ? `Nada aquí, pero hay ${otros} en ${ambito === 'apps' ? 'las notas' : 'el código'}` : `Ninguna coincidencia con «${consulta}»`;
  } else estado.textContent = `${v.length}${resultados.length >= 60 ? ' primeros' : ''} ${v.length === 1 ? 'resultado' : 'resultados'}`;
}

function marcar(i) {
  const f = lista.children;
  if (f[activo]) f[activo].setAttribute('aria-selected', 'false');
  activo = i;
  if (f[i]) {
    f[i].setAttribute('aria-selected', 'true');
    f[i].scrollIntoView({ block: 'nearest' });
    campo.setAttribute('aria-activedescendant', f[i].id);
  } else campo.removeAttribute('aria-activedescendant');
}

async function lanzar() {
  control?.abort();
  const texto = campo.value.trim();
  if (!texto) {
    consulta = '';
    resultados = vistos().filter((v) => espacioDe(v.root) === espacioActual());
    dlg.classList.remove('pensando');
    return pintar();
  }
  const mio = control = new AbortController();
  dlg.classList.add('pensando');
  try {
    const r = await buscar(texto, mio.signal);
    if (mio !== control) return;
    consulta = texto;
    resultados = r.results || [];
    pintar();
  } catch (e) {
    if (e.name === 'AbortError' || mio !== control) return;
    consulta = texto;
    resultados = [];
    lista.replaceChildren();
    estado.textContent = e.estado ? 'La búsqueda ha fallado en el servidor' : 'Sin conexión con el servidor';
  }
  dlg.classList.remove('pensando');
}

function teclas(e) {
  const n = lista.children.length;
  if (e.key === 'ArrowDown' && n) marcar((activo + 1) % n);
  else if (e.key === 'ArrowUp' && n) marcar((activo - 1 + n) % n);
  else if (e.key === 'Enter' && !e.isComposing) lista.children[activo]?.click();
  else return;
  e.preventDefault();
}

function crear() {
  campo = h('input', {
    type: 'search', placeholder: 'Buscar en notas y código', 'aria-label': 'Buscar', autocomplete: 'off', autocapitalize: 'off',
    autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'go', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'hallazgos',
    oninput: () => { clearTimeout(espera); espera = setTimeout(lanzar, campo.value.trim() ? 110 : 0); }, onkeydown: teclas,
  });
  lista = h('div', { class: 'hallazgos', id: 'hallazgos', role: 'listbox', 'aria-label': 'Resultados' });
  estado = h('p', { class: 'recuento', role: 'status' });
  const botones = AMBITOS.map(([id, t]) => h('button', { type: 'button', 'aria-pressed': String(id === ambito), onclick: (e) => {
    ambito = id;
    botones.forEach((b) => b.setAttribute('aria-pressed', String(b === e.currentTarget)));
    pintar();
    if (matchMedia('(hover: hover)').matches) campo.focus();
  } }, t));
  dlg = h('dialog', { class: 'buscador', 'aria-label': 'Buscador' },
    h('div', { class: 'cajetin' }, icono('buscar', 22), campo, h('button', { class: 'cancelar', type: 'button', onclick: () => dlg.close() }, 'Cancelar')),
    h('div', { class: 'filtros' }, segmentos = h('div', { class: 'segmentos' }, botones), estado),
    lista);
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg) return dlg.close();
    const a = e.target.closest('a.hallazgo');
    if (!a || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    e.stopPropagation();
    dlg.close();
    ir(a.getAttribute('href'), { q: consulta });
  });
  lista.addEventListener('pointermove', (e) => {
    const a = e.target.closest('a.hallazgo');
    if (a && e.pointerType === 'mouse') { const i = [...lista.children].indexOf(a); if (i !== activo) marcar(i); }
  });
  document.body.append(dlg);
  // Con el teclado del móvil abierto, la lista se queda en la parte visible.
  const vv = window.visualViewport;
  vv?.addEventListener('resize', () => dlg.style.setProperty('--visible', `${vv.height}px`));
}

export function prepararBuscador(navegar) { ir = navegar; }

export function abrirBuscador(texto) {
  if (!dlg) crear();
  // El espacio compartido solo tiene notas: ahí no hay nada que filtrar.
  segmentos.hidden = espacioActual() !== 'personal';
  if (segmentos.hidden && ambito !== 'todo') segmentos.firstChild.click();
  campo.placeholder = segmentos.hidden ? `Buscar en ${ESPACIOS.empresa.nombre}` : 'Buscar en notas y código';
  if (texto != null) campo.value = texto;
  if (!dlg.open) {
    document.querySelectorAll('dialog[open]').forEach((d) => d.close());
    dlg.showModal();
  }
  campo.focus();
  campo.select();
  lanzar();
}
