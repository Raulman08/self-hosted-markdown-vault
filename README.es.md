# Atlas (español)

![Portada de Atlas: mapa de relieve de la vault, proyectos por estado y últimos cambios](docs/screenshots/main.webp)

<p>
<img src="docs/screenshots/note.webp" alt="Una nota con recuadro, diagrama, índice y enlaces entrantes" width="66%">
<img src="docs/screenshots/mobile.webp" alt="La portada en el móvil" width="19%">
</p>

Web autoalojada para leer, buscar y editar desde cualquier dispositivo una vault de Markdown al estilo de Obsidian, junto al código de las aplicaciones del mismo servidor. Trabaja sobre tus archivos: sin base de datos, sin importar y sin sincronizar. El servidor usa solo la librería estándar de Python y la interfaz es JavaScript sin compilación.

> **Atlas no tiene contraseña.** Quien pueda abrir la página puede leer tus notas y tu código, editar las notas y pulsar los botones que ejecutan en el servidor los scripts aprobados. Úsalo solo en una red privada, por ejemplo una VPN, y lee antes [Seguridad](#seguridad).

La documentación completa está en inglés: [README.md](README.md).

## Características

- Lectura con wikilinks, enlaces entrantes, recuadros, tablas, código resaltado y diagramas Mermaid, sin CDN.
- Editor visual que solo cambia las líneas que tocas, y modo Markdown. Guarda borradores, avisa si el archivo ha cambiado en el disco y conserva una copia de la versión anterior.
- Búsqueda en títulos, rutas y contenido de notas y código, sin importar los acentos.
- Código en solo lectura: respeta los `.gitignore`, oculta los archivos con secretos y tapa los valores que parecen credenciales.
- Dos espacios: la vault personal y un repositorio git compartido que se publica con un botón.
- Botones que ejecutan en el servidor scripts del repositorio compartido, una vez aprobado allí su contenido exacto.
- Muestra los agentes y skills globales de Claude Code. Se instala como PWA y tiene tema claro y oscuro.

## Instalación

Necesitas Linux con Docker Compose, Python 3.10+, git y sesión de usuario de systemd (para publicar y para los botones). El contenedor usa el uid 1000, que debe poder escribir en las dos carpetas de notas y en `data/`.

```bash
git clone https://github.com/Raulman08/self-hosted-markdown-vault.git
cd self-hosted-markdown-vault
cp .env.example .env                                   # pon tus carpetas
cp config/ajustes.example.json config/ajustes.json     # nombres y botones (opcional)
python3 scripts/desplegar.py
```

`desplegar.py` levanta el contenedor, genera e instala las unidades systemd de usuario con las rutas de tu instalación y comprueba la API, los accesos y los montajes.

Abre `http://127.0.0.1:8109` en el servidor. Para entrar desde otros dispositivos, pon en `ATLAS_BIND` la dirección de la VPN, o deja `127.0.0.1` y ejecuta `python3 scripts/publicar_tailscale.py`. En los dos casos añade a `ATLAS_HOSTS` el nombre o la IP con que entras.

Las cuatro carpetas de `.env` tienen que existir, y la de Claude debe contener `agents` y `skills`. Si no usas alguna, pon una carpeta vacía.

## Configuración

- `.env`: carpetas y red. Cada variable está explicada en [`.env.example`](.env.example).
- `config/ajustes.json`: nombres de los espacios y carpetas, iconos y botones. Tras cambiarlo, `docker compose restart`. Los campos están en el [README en inglés](README.md#configuration).

Los botones ejecutan scripts de la carpeta `scripts/` del repositorio compartido. Hay dos de ejemplo en [`examples/scripts/`](examples/scripts/). Se aprueban en el servidor con `python3 scripts/aprobar.py <acción>`, y si el script cambia, el botón se bloquea hasta aprobarlo otra vez.

## Seguridad

Atlas está pensado para una persona, o unas pocas de confianza, en una red privada. No lo expongas a internet.

- No hay usuarios: quien llega por la red tiene acceso completo. Edita archivos del servidor y ejecuta scripts en él **con tu usuario**, fuera del contenedor.
- **Un contenedor comprometido puede escribir en cualquier archivo de las dos carpetas de notas**, no solo en los `.md`. Eso incluye archivos en los que confían otros programas: `CLAUDE.md`, `.claude/`, los plugins de `.obsidian/` y los scripts del repositorio. Solo quedan tapadas las carpetas `.git` principales.
- También podría publicar notas y ejecutar cualquier script aprobado. La aprobación cubre el propio script, no otros archivos a los que llame.
- El tapado de secretos en el código va por nombres y patrones, y se le puede escapar alguno. **En las notas no se tapa nada**: no guardes contraseñas en ellas.

El contenedor funciona sin privilegios, con su sistema de archivos y el código en solo lectura, y sin credenciales de git. Aun así, ten las notas en git o con copia aparte.

## Pruebas

```bash
python3 -m unittest discover -s tests
```

## Licencia

[MIT](LICENSE). Las librerías incluidas conservan la suya: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
