import { h } from './util.js';
import { icono } from './iconos.js';

// Mermaid pesa 2,6 MB: solo se carga cuando una nota trae diagramas y están cerca de verse.
let carga;
const hechos = new Map(); // dibujos ya hechos, para que la vista previa no parpadee al escribir
let serie = 0;
const oscuro = matchMedia('(prefers-color-scheme: dark)');

function cargar() {
  carga ??= new Promise((ok, mal) => {
    const s = document.createElement('script');
    s.src = '/static/vendor/mermaid.js';
    s.onload = () => ok(window.mermaid);
    s.onerror = () => { carga = null; mal(new Error('no se pudo cargar Mermaid')); };
    document.head.append(s);
  });
  return carga;
}

function configurar(m) {
  const d = oscuro.matches;
  m.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    suppressErrorRendering: true,
    theme: 'base',
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif',
    themeVariables: {
      darkMode: d,
      fontSize: '15px',
      background: d ? '#1a1d23' : '#f3f5f8',
      primaryColor: d ? '#272c36' : '#ffffff',
      primaryTextColor: d ? '#eceef2' : '#16181d',
      primaryBorderColor: d ? '#5d6880' : '#9aa7ba',
      secondaryColor: d ? '#3a2433' : '#fbeaf2',
      tertiaryColor: d ? '#1e2836' : '#e6eef5',
      lineColor: d ? '#8b96aa' : '#66738a',
      textColor: d ? '#eceef2' : '#16181d',
      noteBkgColor: d ? '#3a2433' : '#fbeaf2',
      noteTextColor: d ? '#eceef2' : '#16181d',
      noteBorderColor: d ? '#8d4a6c' : '#d79bb8',
      edgeLabelBackground: d ? '#1a1d23' : '#f3f5f8',
    },
  });
}

let cola = Promise.resolve();

const claveDe = (fuente) => `${oscuro.matches ? 'n' : 'd'}${fuente}`;

function colocar(caja, svg) {
  const lienzo = caja.querySelector('.lienzo');
  lienzo.innerHTML = svg;
  const s = lienzo.querySelector('svg');
  const ancho = s.viewBox?.baseVal?.width;
  if (ancho) { s.style.maxWidth = 'none'; s.style.width = `${Math.round(ancho)}px`; s.removeAttribute('height'); }
  caja.classList.add('listo');
  caja.classList.remove('fallo');
}

async function dibujar(caja) {
  const fuente = caja.dataset.fuente;
  const lienzo = caja.querySelector('.lienzo');
  try {
    const m = await cargar();
    configurar(m);
    const { svg } = await m.render(`diagrama-${++serie}`, fuente);
    if (hechos.size > 30) hechos.delete(hechos.keys().next().value);
    hechos.set(claveDe(fuente), svg);
    colocar(caja, svg);
  } catch (e) {
    caja.classList.add('fallo');
    lienzo.replaceChildren(
      h('p', {}, 'Este diagrama tiene un error de sintaxis; se muestra su texto.'),
      h('pre', {}, h('code', {}, fuente)),
    );
    console.info('Diagrama sin dibujar:', e.message);
  }
}

const cerca = new IntersectionObserver((es) => {
  for (const e of es) {
    if (!e.isIntersecting) continue;
    cerca.unobserve(e.target);
    cola = cola.then(() => dibujar(e.target));
  }
}, { rootMargin: '400px' });

oscuro.addEventListener('change', () => {
  for (const c of document.querySelectorAll('.diagrama.listo')) cola = cola.then(() => dibujar(c));
});

export function diagrama(fuente) {
  const lienzo = h('div', { class: 'lienzo', tabindex: '0', role: 'group', 'aria-label': 'Diagrama' });
  const caja = h('figure', { class: 'diagrama' }, lienzo,
    h('button', { class: 'ampliar', type: 'button', 'aria-label': 'Ampliar diagrama', title: 'Ampliar', onclick: () => {
      const s = lienzo.querySelector('svg');
      if (s) ampliar(s.cloneNode(true), 'Diagrama');
    } }, icono('ampliar', 18)));
  caja.dataset.fuente = fuente;
  const ya = hechos.get(claveDe(fuente));
  if (ya) colocar(caja, ya); else cerca.observe(caja);
  return caja;
}

/** Visor a pantalla completa para diagramas e imágenes. Un toque alterna encajar / tamaño real. */
export function ampliar(contenido, rotulo) {
  const marco = h('div', { class: 'marco', tabindex: '0' }, contenido);
  const d = h('dialog', { class: 'lupa', 'aria-label': rotulo },
    marco,
    h('button', { class: 'redondo cerrar', type: 'button', 'aria-label': 'Cerrar', onclick: () => d.close() }, icono('cerrar')));
  marco.addEventListener('click', (e) => {
    if (e.target === marco) return d.close();
    const r = contenido.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width;
    const py = (e.clientY - r.top) / r.height;
    marco.classList.toggle('real');
    if (marco.classList.contains('real')) {
      const n = contenido.getBoundingClientRect();
      marco.scrollTo(px * n.width - marco.clientWidth / 2, py * n.height - marco.clientHeight / 2);
    }
  });
  d.addEventListener('close', () => setTimeout(() => d.remove(), 250));
  document.body.append(d);
  d.showModal();
}
