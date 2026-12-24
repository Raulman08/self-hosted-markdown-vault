import hljs from '../vendor/highlight/highlight.js';
import dockerfile from '../vendor/highlight/dockerfile.js';
import powershell from '../vendor/highlight/powershell.js';
import nginx from '../vendor/highlight/nginx.js';
import dos from '../vendor/highlight/dos.js';
import http from '../vendor/highlight/http.js';
import properties from '../vendor/highlight/properties.js';
import { h } from './util.js';

for (const [n, l] of Object.entries({ dockerfile, powershell, nginx, dos, http, properties })) hljs.registerLanguage(n, l);

const EXT = {
  mjs: 'javascript', cjs: 'javascript', js: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript', py: 'python',
  sh: 'bash', zsh: 'bash', bash: 'bash', cron: 'bash', yml: 'yaml', yaml: 'yaml', md: 'markdown', html: 'xml', svg: 'xml', plist: 'xml',
  vue: 'xml', svelte: 'xml', toml: 'ini', cfg: 'ini', conf: 'ini', service: 'ini', timer: 'ini', ps1: 'powershell', bat: 'dos', cmd: 'dos',
  webmanifest: 'json', jsonl: 'json', env: 'properties', example: 'properties', gs: 'javascript', h: 'c', rs: 'rust', kt: 'kotlin', rb: 'ruby',
};
const ROTULO = {
  javascript: 'JavaScript', typescript: 'TypeScript', python: 'Python', bash: 'Terminal', yaml: 'YAML', markdown: 'Markdown', xml: 'HTML / XML',
  ini: 'Configuración', powershell: 'PowerShell', dos: 'Windows', json: 'JSON', properties: 'Variables', css: 'CSS', sql: 'SQL', swift: 'Swift',
  dockerfile: 'Docker', plaintext: 'Texto', text: 'Texto', rust: 'Rust', diff: 'Diferencias', html: 'HTML',
};
const LIMITE = 400_000;

export function idiomaDe(nombre) {
  const n = nombre.toLowerCase();
  if (/^dockerfile/.test(n)) return 'dockerfile';
  if (n === 'makefile') return 'makefile';
  const ext = n.split('.').pop();
  const l = EXT[ext] || ext;
  return hljs.getLanguage(l) ? l : null;
}

export function normalizar(lang) {
  const l = (lang || '').toLowerCase();
  const c = EXT[l] || l;
  return hljs.getLanguage(c) ? c : null;
}

export const rotulo = (lang) => ROTULO[(lang || '').toLowerCase()] || ROTULO[EXT[(lang || '').toLowerCase()]] || lang || '';

/** HTML ya escapado por highlight.js; null si no hay idioma o es demasiado grande. */
export function resaltar(texto, lang) {
  if (!lang || texto.length > LIMITE) return null;
  try { return hljs.highlight(texto, { language: lang, ignoreIllegals: true }).value; } catch { return null; }
}

/** Parte el HTML resaltado en líneas, cerrando y reabriendo los <span> que cruzan un salto. */
function lineasHtml(html) {
  const abiertas = [];
  return html.split('\n').map((l) => {
    const inicio = abiertas.join('');
    for (const [et] of l.matchAll(/<span[^>]*>|<\/span>/g)) {
      if (et === '</span>') abiertas.pop(); else abiertas.push(et);
    }
    return inicio + l + '</span>'.repeat(abiertas.length);
  });
}

const POR_BLOQUE = 200;

export function visorCodigo(texto, nombre) {
  const limpio = texto.replace(/\r\n?/g, '\n').replace(/\n$/, '');
  const html = resaltar(limpio, idiomaDe(nombre));
  const lineas = html ? lineasHtml(html) : limpio.split('\n');
  const cuerpo = h('code', { class: 'lineas' });
  cuerpo.style.setProperty('--cifras', String(lineas.length).length);
  for (let i = 0; i < lineas.length; i += POR_BLOQUE) {
    const trozo = lineas.slice(i, i + POR_BLOQUE);
    const bloque = h('span', { class: 'bloque' });
    bloque.style.containIntrinsicSize = `auto ${trozo.length * 21}px`;
    trozo.forEach((l, j) => {
      const n = i + j + 1;
      const txt = h('span', { class: 'txt' });
      if (html) txt.innerHTML = l || '\n'; else txt.textContent = l || '\n';
      bloque.append(h('span', { class: 'linea', id: `L${n}` }, h('a', { class: 'num', href: `#L${n}`, 'data-n': n, 'aria-label': `Línea ${n}` }), txt));
    });
    cuerpo.append(bloque);
  }
  let ajustado = false;
  try { ajustado = localStorage.getItem('atlas.ajuste') !== 'no'; } catch { /* valor por defecto */ }
  const caja = h('div', { class: 'visor', tabindex: '0', role: 'region', 'aria-label': `Código de ${nombre}` }, h('pre', {}, cuerpo));
  const ajustar = (si) => {
    ajustado = si;
    caja.classList.toggle('ajusta', si);
    try { localStorage.setItem('atlas.ajuste', si ? 'si' : 'no'); } catch { /* sin guardar */ }
  };
  ajustar(ajustado);
  return { caja, lineas: lineas.length, ajustar, get ajustado() { return ajustado; } };
}
