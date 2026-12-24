// Iconos propios de Atlas: rejilla de 24, trazo 1.7, esquinas redondas.
const TRAZOS = {
  // Navegación
  inicio: '<path d="M3 18.5 9 8l3.6 5.6L15 10l6 8.5z"/><circle cx="17.5" cy="5" r="1.6"/>',
  notas: '<path d="M5 4h9.5L19 8.5V20H5z"/><path d="M14 4v5h5M8.5 13h7M8.5 16.5h4.5"/>',
  codigo: '<path d="m8 7.5-5 4.5 5 4.5M16 7.5l5 4.5-5 4.5M13.5 5l-3 14"/>',
  buscar: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.4 15.4 5.1 5.1"/>',
  lateral: '<rect x="3" y="4.5" width="18" height="15" rx="3"/><path d="M9.2 4.5v15M5.7 8h1M5.7 11h1"/>',
  atras: '<path d="M14.5 5 8 12l6.5 7"/>',
  punta: '<path d="m9.5 6 5.5 6-5.5 6"/>',
  cerrar: '<path d="m6 6 12 12M18 6 6 18"/>',
  indice: '<path d="M4 6h10M7 10.7h13M7 15.3h9M4 20h12"/>',
  fuente: '<path d="M5 4h14v16H5z"/><path d="m10.5 9.5-2.7 2.7 2.7 2.7M13.5 9.5l2.7 2.7-2.7 2.7"/>',
  lectura: '<path d="M12 6.5C10 5 7 4.6 3.5 5v13.2c3.5-.4 6.5 0 8.5 1.5 2-1.5 5-1.9 8.5-1.5V5C17 4.6 14 5 12 6.5zM12 6.5v13"/>',
  copiar: '<rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2.5"/><path d="M15.5 5.5V5A1.5 1.5 0 0 0 14 3.5H5A1.5 1.5 0 0 0 3.5 5v9A1.5 1.5 0 0 0 5 15.5h.5"/>',
  hecho: '<path d="m4.5 12.8 5 5L19.5 6.5"/>',
  ajuste: '<path d="M3.5 6h17M3.5 12h13.3a3 3 0 0 1 0 6H12M3.5 18h4.5"/><path d="m14.3 15.5-2.5 2.5 2.5 2.5"/>',
  ampliar: '<path d="M13.5 4H20v6.5M10.5 20H4v-6.5M20 4l-7 7M4 20l7-7"/>',
  abrir: '<path d="M18.5 13.5V20H4V5.5h6.5M14 4h6v6M20 4l-9 9"/>',
  enlace: '<path d="M4 6v5.5a4 4 0 0 0 4 4h11.5M15 11l4.5 4.5L15 20"/>',
  ancla: '<path d="M9.5 4 7.5 20M16.5 4l-2 16M4.5 9h16M3.5 15h16"/>',
  // Edición
  editar: '<path d="M4.5 19.5 6 14.5 15.5 5l3.5 3.5L9.5 18z"/><path d="m13 7.5 3.5 3.5"/>',
  'nota-nueva': '<path d="M19 11V8.5L14.5 4H5v16h7"/><path d="M14 4v5h5M18 14.5v6.5M14.7 17.7h6.5"/>',
  titular: '<path d="M6 5v14M16 5v14M6 12h10M20 15v4"/>',
  negrita: '<path d="M7.5 5h5.5a3.5 3.5 0 0 1 0 7H7.5zM7.5 12h6.5a3.5 3.5 0 0 1 0 7H7.5z" stroke-width="2.3"/>',
  lista: '<path d="M9.5 6.5H20M9.5 12H20M9.5 17.5H20M4.5 6.5h.2M4.5 12h.2M4.5 17.5h.2"/>',
  tarea: '<rect x="4" y="4" width="16" height="16" rx="4.5"/><path d="m8.3 12.3 2.7 2.7 5-5.5"/>',
  cursiva: '<path d="M10 5h7M7 19h7M14 5l-4 14"/>',
  vinculo: '<path d="M10 14a4 4 0 0 0 5.7 0l3.1-3.1a4 4 0 0 0-5.7-5.7L12 6.3M14 10a4 4 0 0 0-5.7 0l-3.1 3.1a4 4 0 0 0 5.7 5.7l1.1-1.1"/>',
  mas: '<path d="M12 5v14M5 12h14"/>',
  tabla: '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="M3.5 10h17M3.5 14.5h17M10 5v14"/>',
  'fila-mas': '<rect x="3.5" y="4" width="17" height="8" rx="2.5"/><path d="M12 4v8M12 15.5v5M9.5 18h5"/>',
  'fila-menos': '<rect x="3.5" y="4" width="17" height="8" rx="2.5"/><path d="M12 4v8M9.5 18h5"/>',
  'columna-mas': '<rect x="4" y="3.5" width="8" height="17" rx="2.5"/><path d="M4 12h8M15.5 12h5M18 9.5v5"/>',
  'columna-menos': '<rect x="4" y="3.5" width="8" height="17" rx="2.5"/><path d="M4 12h8M15.5 12h5"/>',
  deshacer: '<path d="M8.5 5 4 9.5 8.5 14M4 9.5h10a5 5 0 0 1 0 10h-4"/>',
  rehacer: '<path d="M15.5 5 20 9.5 15.5 14M20 9.5H10a5 5 0 0 0 0 10h4"/>',
  borrar: '<path d="M4.5 7h15M9 7V4.5h6V7M6.5 7l1 13h9l1-13M10.3 11v5M13.7 11v5"/>',
  'enlace-nota': '<path d="M9 4.5H5.5v15H9M15 4.5h3.5v15H15M9.5 12h5"/>',
  // Acciones del repositorio compartido
  traer: '<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M4.5 19.5h15"/>',
  subir: '<path d="M12 15.5V4.5M7.5 9 12 4.5 16.5 9M4.5 19.5h15"/>',
  sesion: '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="m7.5 9.5 2.7 2.5-2.7 2.5M12.5 14.5h4"/>',
  // Zonas de la vault
  entrada: '<path d="M3.5 13.5 6 5h12l2.5 8.5V19h-17z"/><path d="M3.5 13.5H9a3 3 0 0 0 6 0h5.5"/>',
  dia: '<path d="M2.5 18h19M6 18a6 6 0 0 1 12 0M12 5v3M4.3 9.3l2 1.7M19.7 9.3l-2 1.7"/>',
  proyectos: '<path d="M6 21V4M6 5c4.5-2.5 7.5 2 13 0v8.5c-5.5 2-8.5-2.5-13 0"/>',
  recursos: '<path d="M4 9.5h16V19H4zM8.5 9.5V6h7v3.5M4 14h6M14 14h6M10 12.5h4v3h-4z"/>',
  conocimiento: '<path d="M5 19V5.5A2 2 0 0 1 7 3.5h12v13H7a2.3 2.3 0 0 0 0 4.5h12v-4.5M9 7.5h6"/>',
  sistema: '<circle cx="12" cy="12" r="8.5"/><path d="m15.8 8.2-2.3 5.3-5.3 2.3 2.3-5.3z"/>',
  claude: '<path d="M12 3.5v17M4.6 7.7l14.8 8.6M19.4 7.7 4.6 16.3"/>',
  carpeta: '<path d="M3.5 6.5A1.5 1.5 0 0 1 5 5h4.5l2 2.5H19A1.5 1.5 0 0 1 20.5 9v9a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 18z"/>',
  app: '<rect x="4" y="4" width="16" height="16" rx="4"/><path d="m10 9.5-2.5 2.5 2.5 2.5M14 9.5l2.5 2.5-2.5 2.5"/>',
  // Archivos
  imagen: '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="m4 16.5 4.5-4.5 3.5 3.5 3-3 5 5"/><circle cx="15.5" cy="9" r="1.2"/>',
  archivo: '<path d="M5.5 3.5h8.5L18.5 8v12.5h-13z"/><path d="M13.5 3.5v5h5"/>',
  // Avisos dentro de las notas
  nota: '<path d="M4.5 19.5 6 14.5 15.5 5l3.5 3.5L9.5 18z"/><path d="m13 7.5 3.5 3.5"/>',
  consejo: '<path d="M9 17.5h6M10 20.5h4M8.7 14.5a5.7 5.7 0 1 1 6.6 0V17.5H8.7z"/>',
  atencion: '<path d="M12 4 2.8 19.5h18.4zM12 10v4.5M12 17v.2"/>',
  peligro: '<path d="M8.3 3.5h7.4l4.8 4.8v7.4l-4.8 4.8H8.3l-4.8-4.8V8.3zM12 8v5M12 16v.2"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.7v.2"/>',
  ejemplo: '<path d="M9.5 3.5h5M10.5 3.5v6L5 19a1 1 0 0 0 .9 1.5h12.2A1 1 0 0 0 19 19l-5.5-9.5v-6M7.7 15h8.6"/>',
  cita: '<path d="M10 6.5c-3.5 1-5.5 3.5-5.5 7V17H10v-5H7.3M19.5 6.5c-3.5 1-5.5 3.5-5.5 7V17h5.5v-5h-2.7"/>',
  pregunta: '<circle cx="12" cy="12" r="8.5"/><path d="M9.5 9.7a2.6 2.6 0 1 1 3.7 2.4c-.8.4-1.2.9-1.2 1.9M12 16.7v.2"/>',
};

export function icono(nombre, tam = 20) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('width', tam);
  s.setAttribute('height', tam);
  s.setAttribute('class', 'ico');
  s.setAttribute('aria-hidden', 'true');
  s.innerHTML = TRAZOS[nombre] || TRAZOS.archivo;
  return s;
}
