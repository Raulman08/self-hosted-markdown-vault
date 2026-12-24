import { h } from './util.js';

/* Relevo entre vistas: la anterior se queda quieta en su sitio mientras entra la nueva.
   Se hace con la API de animaciones (transform y opacity) porque funciona en cualquier Safari. */

const calma = matchMedia('(prefers-reduced-motion: reduce)');
const ancha = matchMedia('(min-width: 700px)');
const escena = document.querySelector('.escena');
const QUIETA = { transform: 'none', opacity: 1 };
let enCurso = null; // { saliente, sentido, animaciones }

const pose = (el) => { const { transform, opacity } = getComputedStyle(el); return { transform, opacity }; };

function terminar() {
  if (!enCurso) return;
  const { saliente, animaciones } = enCurso;
  enCurso = null;
  animaciones.forEach((a) => a.cancel());
  saliente.remove();
  escena.classList.remove('moviendo');
  document.querySelector('main.encima')?.classList.remove('encima');
}

/** Saca la vista del flujo sin moverla de donde se ve (ni reinsertarla: perdería sus desplazamientos internos). */
function congelar(viejo) {
  const r = viejo.getBoundingClientRect();
  const margen = viejo.querySelector('.margen'); // es «sticky» y al fijar la vista saltaría
  const y = margen?.getBoundingClientRect().top;
  viejo.removeAttribute('id');
  viejo.inert = true;
  Object.assign(viejo.style, { display: getComputedStyle(viejo).display, top: `${r.top}px`, left: `${r.left}px`, width: `${r.width}px`, height: `${r.height}px` });
  viejo.classList.add('saliente');
  if (margen) margen.style.translate = `0 ${y - margen.getBoundingClientRect().top}px`;
}

/**
 * Cambia la vista. sentido: 1 entra en un nivel, -1 vuelve, ±2 pasa a la pestaña de al lado, 0 funde, null sin animar.
 * `montar` prepara la página nueva (clases, barra, desplazamiento) antes del primer fotograma.
 * Si pilla otra transición a medias, continúa desde donde estaba.
 */
export function relevar(el, sentido, montar) {
  const viejo = document.getElementById('contenido');
  const deViejo = pose(viejo);
  const deVuelta = sentido && enCurso?.sentido === -sentido ? pose(enCurso.saliente) : null;
  terminar();
  congelar(viejo);
  const nuevo = h('main', { id: 'contenido', tabindex: '-1' }, el);
  viejo.before(nuevo);
  montar();
  if (sentido === null) { viejo.remove(); return; }

  const s = calma.matches ? 0 : Math.sign(sentido);
  const easing = getComputedStyle(document.documentElement).getPropertyValue('--curva').trim();
  // En el móvil, una página se desliza sobre la otra. En lo demás, la anterior se apaga antes de que asome la nueva: así no se mezclan los textos.
  const desliza = s && !ancha.matches;
  const pestana = desliza && Math.abs(sentido) === 2;
  const lado = (x) => ({ transform: `translateX(${x}px)`, opacity: 0 });
  const encima = { transform: 'translateX(100%)', opacity: 1 };
  const debajo = { transform: 'translateX(-25%)', opacity: 0.6 };
  // Entre pestañas van una junto a otra, sin pisarse; si la anterior venía a medias, la nueva se engancha a su borde.
  const contigua = (x, opacity) => ({ transform: `translateX(${x}px)`, opacity });
  const x = new DOMMatrix(deViejo.transform === 'none' ? '' : deViejo.transform).e;
  const [entra, sale] = pestana ? [contigua(x + s * innerWidth, deVuelta?.opacity ?? 0.3), contigua(-s * innerWidth, 0.3)] : !desliza ? [lado(s * 28), lado(s * -12)] : s > 0 ? [encima, debajo] : [debajo, encima];
  const llegar = pestana ? { duration: 300, easing: 'cubic-bezier(.35, .1, .15, 1)', fill: 'both' } : desliza ? { duration: 340, easing, fill: 'both' } : { duration: calma.matches ? 90 : s ? 240 : 190, delay: 80, easing, fill: 'both' };
  const irse = desliza ? llegar : { duration: 80, easing: 'linear', fill: 'both' };
  if (!pestana) (s < 0 ? viejo : nuevo).classList.add('encima');
  escena.classList.add('moviendo');
  const animaciones = [nuevo.animate([(s && !pestana && deVuelta) || entra, QUIETA], llegar), viejo.animate([deViejo, sale], irse)];
  for (const b of document.getElementById('barra').children) animaciones.push(b.animate([{ opacity: 0, transform: `translateX(${s * 20}px)`, offset: 0 }], { ...llegar, ...(pestana && { delay: 150, duration: 170 }), fill: 'backwards' }));
  const mia = enCurso = { saliente: viejo, sentido: calma.matches ? 0 : sentido, animaciones };
  animaciones[0].onfinish = () => { if (enCurso === mia) terminar(); };
}
