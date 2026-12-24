// Publicar en git las notas editadas desde Atlas. El commit y el push los hace el servidor, fuera de aquí.
import { h, tituloDe, lugarDe, haceCuanto, cuantos } from './util.js';
import { publicacion, pedirPublicar, olvidar, href } from './datos.js';

/** Bloque de la portada con lo pendiente, el botón y el último resultado. */
export function seccionPublicar(inicial) {
  const cuerpo = h('div', { class: 'cuerpo-publicar' });
  const boton = h('button', { class: 'accion llena', type: 'button', onclick: publicar }, 'Publicar');
  const sec = h('section', { class: 'publicar' }, h('div', { class: 'encabezado' }, h('h2', {}, 'Por publicar'), boton), cuerpo);

  function pintar(e, fallo) {
    const n = e.pendientes.length;
    const r = e.resultado;
    const aviso = fallo || (e.sin_publicador && 'El servidor no ha recogido la petición: el publicador no está en marcha. Se publicará cuando arranque.')
      || (e.sin_respuesta && 'El servidor no ha contestado. Prueba otra vez.') || (r && !r.ok && r.mensaje);
    boton.hidden = !n && !e.en_curso;
    boton.disabled = e.en_curso;
    boton.textContent = e.en_curso ? 'Publicando' : 'Publicar';
    cuerpo.replaceChildren(...[
      h('p', { class: `resultado${aviso ? ' mal' : ''}`, role: 'status' }, e.en_curso ? 'Subiendo los cambios al repositorio.'
        : aviso || (!n && r?.ok && `${r.mensaje} (${haceCuanto(r.hora)})`) || (n ? `${cuantos(n, 'nota editada', 'notas editadas')} aquí que todavía no ${n === 1 ? 'está' : 'están'} en el repositorio.` : 'Lo que edites aquí aparecerá en esta lista hasta que lo publiques.')),
      n ? h('ul', { class: 'lista' }, e.pendientes.map((p) => h('li', {}, h('a', { href: href(p.root, p.path) },
        h('span', { class: 'tit' }, tituloDe(p)),
        h('span', { class: 'sitio' }, lugarDe(p.root, p.path), p.ajeno ? '. También cambiada fuera de Atlas' : ''))))) : null,
    ].filter(Boolean));
  }

  async function seguir(e) {
    pintar(e);
    let cortes = 0;
    while (e.en_curso) {
      await new Promise((ok) => { setTimeout(ok, 1200); });
      if (!sec.isConnected) return;
      try { e = await publicacion(); cortes = 0; } catch { if (++cortes < 5) continue; return pintar({ ...e, en_curso: false }, 'Sin conexión con el servidor.'); }
      pintar(e);
      if (!e.en_curso) olvidar();
    }
  }
  async function publicar() {
    boton.disabled = true;
    try { await seguir(await pedirPublicar()); } catch (err) {
      const e = await publicacion().catch(() => inicial);
      pintar(e, err.detalle ? `${err.detalle}.` : 'Sin conexión con el servidor.');
    }
  }
  pintar(inicial);
  if (inicial.en_curso) setTimeout(() => seguir(inicial), 0);
  return sec;
}
