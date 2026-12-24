import { h } from './util.js';
import { icono } from './iconos.js';

/** Hoja inferior que se puede arrastrar para cerrar (móvil y iPad vertical). */
export function hoja(titulo, contenido) {
  const asa = h('div', { class: 'asa' }, h('span', { 'aria-hidden': 'true' }), h('h2', {}, titulo),
    h('button', { class: 'redondo', type: 'button', 'aria-label': 'Cerrar', onclick: () => d.close() }, icono('cerrar', 18)));
  const d = h('dialog', { class: 'hoja', 'aria-label': titulo }, asa, h('div', { class: 'dentro' }, contenido));
  d.addEventListener('click', (e) => { if (e.target === d || e.target.closest('a')) d.close(); });
  d.addEventListener('close', () => setTimeout(() => d.remove(), 350));

  let ini = null; let y = 0; let vel = 0; let antes = 0; let t = 0;
  asa.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    ini = e.clientY; antes = e.clientY; t = e.timeStamp; vel = 0; y = 0;
    asa.setPointerCapture(e.pointerId);
    d.style.transition = 'none';
  });
  asa.addEventListener('pointermove', (e) => {
    if (ini == null) return;
    const dy = e.clientY - ini;
    y = dy > 0 ? dy : dy / 5;
    const dt = Math.max(1, e.timeStamp - t);
    vel = 0.6 * ((e.clientY - antes) / dt) + 0.4 * vel;
    antes = e.clientY; t = e.timeStamp;
    d.style.transform = `translateY(${y}px)`;
  });
  const soltar = () => {
    if (ini == null) return;
    ini = null;
    d.style.transition = '';
    d.getBoundingClientRect();
    d.style.transform = '';
    // Se decide por dónde acabaría el gesto, no por dónde se suelta.
    if (y + vel * 180 > d.offsetHeight * 0.4) d.close();
  };
  asa.addEventListener('pointerup', soltar);
  asa.addEventListener('pointercancel', soltar);
  document.body.append(d);
  d.showModal();
  return d;
}
