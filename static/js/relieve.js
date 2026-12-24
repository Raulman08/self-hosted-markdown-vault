// El mapa de la portada: cada zona es una cima y su altura sale del número de archivos que guarda.
import { h, cuantos } from './util.js';

const claro = { mar: [221, 231, 240], cima: [253, 254, 255], tinta: [70, 96, 128], fina: 0.2, gorda: 0.42 };
const noche = { mar: [18, 22, 30], cima: [52, 62, 80], tinta: [150, 178, 214], fina: 0.17, gorda: 0.36 };
const PASOS = 15;

function colocar(n, ancho) {
  const cols = ancho > 980 ? 4 : ancho > 560 ? 3 : 2;
  const filas = Math.ceil(n / cols);
  return Array.from({ length: n }, (_, i) => {
    const f = Math.floor(i / cols);
    const c = i % cols;
    const enFila = f === filas - 1 ? n - cols * (filas - 1) : cols;
    const vaiven = cols === 2 ? (f % 2 ? 0.02 : -0.02) : (f % 2 ? 0.045 : -0.035);
    return {
      x: (c + 0.5) / enFila + vaiven,
      y: (f + 0.5) / filas + (c % 2 ? 0.075 : -0.055) * (cols === 2 ? 0.55 : 1),
    };
  });
}

function pintar(lienzo, cimas, ancho, alto) {
  const esc = Math.min(devicePixelRatio || 1, 2);
  const W = Math.round(ancho * esc);
  const H = Math.round(alto * esc);
  lienzo.width = W;
  lienzo.height = H;
  const tono = matchMedia('(prefers-color-scheme: dark)').matches ? noche : claro;
  // El relieve es suave: se calcula en una malla de 1 de cada 4 puntos y se interpola el resto.
  const M = 4;
  const mw = Math.ceil(W / M) + 1;
  const mh = Math.ceil(H / M) + 1;
  const malla = new Float32Array(mw * mh);
  for (let y = 0; y < mh; y++) {
    for (let x = 0; x < mw; x++) {
      const px = (x * M) / esc;
      const py = (y * M) / esc;
      // Se deforman las coordenadas para que las curvas no salgan redondas.
      const u = px + 17 * Math.sin(py / 47 + 1.3) + 8 * Math.sin(py / 19 + px / 61);
      const v = py + 14 * Math.sin(px / 58 + 0.6) + 6 * Math.sin(px / 23 - py / 41);
      let z = 0.055 * (1 + Math.sin(px / 90 + py / 130));
      for (const c of cimas) {
        const dx = (u - c.px) / c.rx;
        const dy = (v - c.py) / c.ry;
        const d = dx * dx + dy * dy;
        if (d < 9) z += c.alto * Math.exp(-d);
      }
      malla[y * mw + x] = z * PASOS;
    }
  }
  const campo = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    const fy = (y % M) / M;
    const f = Math.floor(y / M) * mw;
    for (let x = 0; x < W; x++) {
      const fx = (x % M) / M;
      const i = f + Math.floor(x / M);
      const a = malla[i] + (malla[i + 1] - malla[i]) * fx;
      const b = malla[i + mw] + (malla[i + mw + 1] - malla[i + mw]) * fx;
      campo[y * W + x] = a + (b - a) * fy;
    }
  }
  const ctx = lienzo.getContext('2d');
  const img = ctx.createImageData(W, H);
  const { data } = img;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const z = campo[i];
      const gx = campo[x < W - 1 ? i + 1 : i] - campo[x ? i - 1 : i];
      const gy = campo[y < H - 1 ? i + W : i] - campo[y ? i - W : i];
      const pend = Math.sqrt(gx * gx + gy * gy) / 2 || 1e-6;
      const nivel = Math.round(z);
      const gorda = nivel % 5 === 0;
      const dist = Math.abs(z - nivel) / pend / esc;
      const a = nivel < 1 ? 0 : Math.max(0, Math.min(1, (gorda ? 1.05 : 0.85) - dist)) * (gorda ? tono.gorda : tono.fina);
      const t = Math.min(1, Math.floor(z) / PASOS);
      for (let k = 0; k < 3; k++) {
        const base = tono.mar[k] + (tono.cima[k] - tono.mar[k]) * t;
        data[i * 4 + k] = base + (tono.tinta[k] - base) * a;
      }
      data[i * 4 + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}

const pintados = new Map(); // pintar las curvas cuesta: se guarda el último dibujo de cada mapa

/** zonas: [{ nombre, href, n, unidad }]. Devuelve la caja y `trazar`, que se llama al ponerla en la página. */
export function relieve(zonas) {
  const lienzo = h('canvas', { 'aria-hidden': 'true' });
  const enlaces = zonas.map((z) => h('a', { class: 'cima', href: z.href },
    h('span', { class: 'vertice', 'aria-hidden': 'true' }),
    h('span', { class: 'topo' }, z.nombre),
    h('span', { class: 'cota' }, cuantos(z.n, 'archivo', 'archivos'))));
  const lista = h('nav', { class: 'cimas', 'aria-label': 'Zonas' }, enlaces);
  const caja = h('div', { class: 'relieve' }, lienzo, lista);
  const max = Math.max(1, ...zonas.map((z) => z.n));
  let previo = '';
  const trazar = (forzar) => {
    const ancho = caja.clientWidth;
    const alto = caja.clientHeight;
    if (!ancho || (!forzar && previo === `${ancho}x${alto}`)) return;
    previo = `${ancho}x${alto}`;
    const zona = { x: lista.offsetLeft, y: lista.offsetTop, w: lista.offsetWidth, h: lista.offsetHeight };
    const sitios = colocar(zonas.length, ancho);
    const cimas = sitios.map((s, i) => {
      enlaces[i].style.left = `${s.x * 100}%`;
      enlaces[i].style.top = `${s.y * 100}%`;
      const alto1 = 0.24 + 0.72 * Math.sqrt(zonas[i].n / max);
      const r = Math.min(150, ancho / 4.6) * (0.62 + 0.5 * alto1);
      return { px: zona.x + s.x * zona.w, py: zona.y + s.y * zona.h, alto: alto1, rx: r * 1.15, ry: r * 0.72 };
    });
    const quien = zonas.map((z) => z.href).join();
    const como = JSON.stringify([ancho, alto, devicePixelRatio, matchMedia('(prefers-color-scheme: dark)').matches, cimas]);
    const ya = pintados.get(quien);
    if (ya?.como === como) {
      lienzo.width = ya.lienzo.width;
      lienzo.height = ya.lienzo.height;
      lienzo.getContext('2d').drawImage(ya.lienzo, 0, 0);
    } else pintar(lienzo, cimas, ancho, alto);
    pintados.set(quien, { como, lienzo });
  };
  const ro = new ResizeObserver(() => requestAnimationFrame(() => trazar()));
  ro.observe(caja);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => caja.isConnected && trazar(true));
  return { caja, trazar: () => trazar() };
}
