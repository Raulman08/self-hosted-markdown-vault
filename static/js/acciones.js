// Botones del repositorio compartido. Los scripts los ejecuta el servidor, fuera de aquí, y solo si están aprobados allí.
import { h, haceCuanto, cuantos, botonCopiar } from './util.js';
import { icono } from './iconos.js';
import { hoja } from './hoja.js';
import { acciones, pedirAccion, olvidar } from './datos.js';
import ajustes from '/api/ajustes.js';

/* Se eligen en config/ajustes.json. `revisar`: antes de ejecutarla se enseña qué archivos van y se pide un mensaje. */
const ACTOS = ajustes.acciones;
const LISTA = 'lista';
const TIPO = { nuevo: 'Nuevo', cambiado: 'Cambiado', borrado: 'Borrado' };

const lineaDiff = (l) => (l[0] === '+' ? h('ins', {}, `${l}\n`) : l[0] === '-' ? h('del', {}, `${l}\n`) : `${l}\n`);
const plegado = (rotulo, contenido, abierto) => h('details', { class: 'salida', open: abierto }, h('summary', {}, rotulo), h('pre', { tabindex: '0' }, contenido));

/** Bloque de la portada del espacio compartido. `alTerminar` se llama cuando acaba una acción que puede haber movido notas. */
export function seccionAcciones(inicial, alTerminar) {
  let estado = inicial;
  let porRevisar = null; // acción que ha pedido la lista de archivos
  const filas = h('ul', { class: 'actos' });
  const desenlace = h('div', { class: 'desenlace', role: 'status' });
  const sec = h('section', { class: 'sincronizar' }, h('div', { class: 'encabezado' }, h('h2', {}, 'Repositorio')), filas, desenlace);

  function fila(a) {
    const bloqueo = estado.bloqueos[a.id];
    const enCurso = estado.en_curso === a.id || (estado.en_curso === LISTA && a.revisar && (porRevisar ?? a.id) === a.id);
    const orden = estado.comando && `${estado.comando} ${a.id}`;
    return h('li', {},
      h('button', { class: `acto${enCurso ? ' en-curso' : ''}`, type: 'button', disabled: Boolean(bloqueo || estado.en_curso), onclick: () => {
        if (a.revisar) porRevisar = a.id;
        lanzar(a.revisar ? LISTA : a.id);
      } },
        icono(a.icono, 22),
        h('span', { class: 'que' }, h('span', { class: 'tit' }, a.nombre),
          h('span', { class: 'sitio' }, enCurso ? (estado.en_curso === LISTA ? 'Mirando qué ha cambiado' : a.curso) : a.que))),
      bloqueo && h('div', { class: 'bloqueo' },
        h('p', {}, h('strong', {}, 'Bloqueado. '), bloqueo.motivo),
        bloqueo.diferencias && plegado('Ver las diferencias', bloqueo.diferencias.split('\n').map(lineaDiff)),
        bloqueo.diferencias && orden && [h('p', {}, 'Para aprobarlo, revísalo en el servidor con:'),
          h('div', { class: 'orden' }, h('code', {}, orden), botonCopiar(() => orden))]));
  }

  function pintar(fallo) {
    filas.replaceChildren(...ACTOS.map(fila));
    const r = estado.resultado;
    const aviso = fallo || (estado.sin_ejecutor && 'El servidor no ha recogido la petición y ya no la ejecutará. Comprueba que atlas-publicar.path está en marcha.')
      || (estado.sin_respuesta && 'El servidor no ha contestado. Mira allí cómo ha quedado antes de repetirlo.');
    const hecho = r && !(r.accion === LISTA && r.ok) && !estado.en_curso && !aviso;
    const acto = r && ACTOS.find((a) => a.id === r.accion);
    desenlace.replaceChildren(...[
      aviso && h('p', { class: 'mal' }, aviso),
      hecho && h('p', { class: r.ok ? '' : 'mal' }, r.ok ? `${acto.fin} (${haceCuanto(r.hora)}).` : `${acto ? `${acto.nombre}: ` : ''}${r.mensaje}`),
      hecho && r.salida && plegado('Ver lo que ha respondido el script', r.salida, !r.ok),
    ].filter(Boolean));
  }

  async function seguir() {
    pintar();
    let cortes = 0;
    while (estado.en_curso) {
      await new Promise((ok) => { setTimeout(ok, 1000); });
      if (!sec.isConnected) return false;
      try { estado = await acciones(); cortes = 0; } catch {
        if (++cortes < 5) continue;
        estado = { ...estado, en_curso: null };
        pintar('Sin conexión con el servidor.');
        return false;
      }
    }
    pintar();
    if (estado.resultado && estado.resultado.accion !== LISTA) { olvidar(); alTerminar(); }
    return true;
  }

  async function lanzar(accion, mas) {
    filas.querySelectorAll('button.acto').forEach((b) => { b.disabled = true; });
    try {
      estado = await pedirAccion(accion, mas);
      if (await seguir() && accion === LISTA && estado.resultado?.accion === LISTA && estado.resultado.ok) revisar(estado.resultado);
    } catch (err) {
      estado = await acciones().catch(() => estado);
      pintar(err.detalle ? `${err.detalle}.` : 'Sin conexión con el servidor.');
    }
  }

  /** Antes de subir: qué archivos van, con qué mensaje, y el botón que lo confirma. */
  function revisar({ id, archivos, commits }) {
    const acto = ACTOS.find((a) => a.id === porRevisar);
    const n = archivos.length;
    if (!n) {
      hoja(acto.nombre, h('div', { class: 'subida' }, h('p', {}, commits
        ? `No hay archivos cambiados, pero sí ${cuantos(commits, 'commit guardado', 'commits guardados')} en el servidor sin subir. Súbelo allí con git push.`
        : 'No hay cambios que subir.')));
      return;
    }
    const campo = h('input', { type: 'text', name: 'mensaje', maxlength: '200', required: true, autocomplete: 'off', enterkeyhint: 'send' });
    const d = hoja(acto.nombre, h('form', { class: 'subida', onsubmit: (e) => {
      e.preventDefault();
      const mensaje = campo.value.trim();
      if (!mensaje) { campo.value = ''; campo.reportValidity(); return; }
      d.close();
      lanzar(acto.id, { mensaje, lista: id });
    } },
    h('p', {}, `${n === 1 ? 'Se subirá este archivo' : `Se subirán estos ${n} archivos`} a la rama principal, también lo que no hayas cambiado tú.`,
      commits ? ` Van además ${cuantos(commits, 'commit que estaba', 'commits que estaban')} sin subir.` : ''),
    h('ul', { tabindex: '0', 'aria-label': 'Archivos que se subirán' }, archivos.map((a) => h('li', {}, h('span', {}, a.ruta), h('span', { class: a.tipo }, TIPO[a.tipo])))),
    h('label', {}, 'Qué has cambiado', campo),
    h('button', { class: 'accion llena', type: 'submit' }, `Subir ${cuantos(n, 'archivo', 'archivos')}`)));
  }

  pintar();
  if (inicial.en_curso) setTimeout(seguir, 0);
  return sec;
}
