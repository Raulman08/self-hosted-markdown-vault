# Atlas

![Atlas home page: a contour map of the vault, projects by status and latest changes](docs/screenshots/main.webp)

<p>
<img src="docs/screenshots/note.webp" alt="A note with a callout, a diagram, its outline and its backlinks" width="66%">
<img src="docs/screenshots/mobile.webp" alt="Home page on a phone" width="19%">
</p>

A self-hosted web app to read, search and edit an Obsidian-style Markdown vault from any device, next to the source code of the apps on the same server. It works on your plain files: no database, no import, no sync. The backend is Python's standard library and the frontend is plain JavaScript, with no build step.

> **Atlas has no login.** Whoever can open the page can read your notes and code, edit your notes and press the buttons that run approved scripts on the server. Use it only on a private network such as a VPN, and read [Security](#security) first.

> The user interface, code and comments are in Spanish.

[Versión en español](README.es.md)

## Features

- **Reading**: wikilinks, backlinks, callouts, tags, tables, highlighted code and Mermaid diagrams, all served locally with no CDN.
- **Editing**: a visual editor that changes only the lines you touch, plus a raw Markdown mode. It keeps drafts, detects when the file changed on disk and saves a copy of the previous version.
- **Search** across titles, paths and contents of notes and code, ignoring accents.
- **Code next to notes**: a read-only view of your apps folder that respects each `.gitignore`, hides secret files and masks values that look like credentials. A project note and the app it mentions link to each other.
- **Two spaces**: your personal vault, and a shared git repository you can publish to with one button.
- **Buttons that run scripts** from the shared repository on the server, once you have approved their exact content there.
- **Claude Code**: shows your global agents and skills, read-only.
- Installable as a PWA, with light and dark themes.

| | |
|---|---|
| ![Visual editor with a table cell selected](docs/screenshots/editor.webp) | ![Search results in notes and code](docs/screenshots/search.webp) |
| ![Source code with a masked token](docs/screenshots/code.webp) | ![Reviewing the files before uploading them](docs/screenshots/review.webp) |

## Installation

You need Linux with Docker Compose, Python 3.10+, git, and a systemd user session (for publishing and script buttons). The container runs as uid 1000, which must be able to write to both notes folders and to `data/`.

```bash
git clone https://github.com/Raulman08/self-hosted-markdown-vault.git
cd self-hosted-markdown-vault
cp .env.example .env                                   # set your folders
cp config/ajustes.example.json config/ajustes.json     # names and buttons (optional)
python3 scripts/desplegar.py
```

`desplegar.py` builds and starts the container, writes and enables two systemd user units (`atlas-publicar.path` and `atlas-publicar.service`) with the paths of your installation, and then checks the API, the access rules and the mounts. Run it again to update. With `--solo-comprobar` it only runs the checks.

Then open `http://127.0.0.1:8109` on the server. To reach it from other devices, either:

- set `ATLAS_BIND` to the server's VPN address, or
- keep `127.0.0.1` and run `python3 scripts/publicar_tailscale.py`, which adds an HTTPS entry to `tailscale serve`.

In both cases add the name or IP you type in the browser to `ATLAS_HOSTS`. If the server has to work while you are logged out, run `loginctl enable-linger` once.

All four folders in `.env` must exist, and `CLAUDE_DIR` must contain `agents` and `skills`. Use empty folders for what you do not need. If a notes folder is not a git repository, Docker creates an empty `.git` folder in it, because Atlas always covers that path.

### Running without Docker

Useful for trying it with sample folders. Publishing and script buttons do not work this way unless the host scripts are running too.

```bash
mkdir -p /tmp/atlas/{vault,apps,shared,claude,copies,mailbox}
ATLAS_VAULT=/tmp/atlas/vault ATLAS_APPS=/tmp/atlas/apps ATLAS_EMPRESA=/tmp/atlas/shared \
ATLAS_CLAUDE=/tmp/atlas/claude ATLAS_COPIAS=/tmp/atlas/copies ATLAS_BUZON=/tmp/atlas/mailbox \
ATLAS_LISTEN=127.0.0.1 ATLAS_LISTEN_PORT=8197 python3 -m app.servidor
```

## Configuration

### `.env`: folders and network

| Variable | Default | Description |
|---|---|---|
| `VAULT_DIR` | required | Personal vault (editable). |
| `APPS_DIR` | required | Source code, one folder per app (read-only). |
| `EMPRESA_DIR` | required | Shared space: a git repository with a remote (editable). |
| `CLAUDE_DIR` | required | Claude Code settings folder. Only `agents` and `skills` are mounted, read-only. |
| `ATLAS_BIND` | `127.0.0.1` | Address the port is published on. |
| `ATLAS_PORT` | `8109` | Port. |
| `ATLAS_TS_PORT` | `8112` | HTTPS port for `publicar_tailscale.py`. |
| `ATLAS_HOSTS` | any | Accepted `Host` names, comma-separated. Always include `localhost,127.0.0.1`. |
| `TZ` | `UTC` | Time zone. |

### `config/ajustes.json`: names and buttons

Without this file Atlas uses default names and shows no script buttons. After changing it, run `docker compose restart`.

| Key | Description |
|---|---|
| `espacios` | Labels of the two spaces. The ids `personal` and `empresa` are fixed. |
| `carpeta_proyectos` | Folder with the projects, as `<folder>/<category>/<project>/README.md`. |
| `nota_estados` | Optional note with a table of project statuses, used when a README has none. |
| `carpeta_diario` | Daily notes folder: newest first, and new notes are named with today's date. |
| `nombres`, `acentos`, `iconos` | Display names for folders, accents to restore in words, and icons for top-level folders. |
| `acciones` | Script buttons (see below). |

A project's status is the first of these circles in its README: 🟢 active, 🟡 in progress, 🔵 idea, ⚫ stopped.

### Script buttons

Each entry in `acciones` runs one file from the `scripts/` folder of the shared repository:

| Field | Description |
|---|---|
| `id`, `script` | Lowercase id, and file name inside `scripts/`. |
| `git` | `true` makes git fail instead of asking for credentials. |
| `revisar` | `true` shows the changed files first and passes your message to the script as `$1`. |
| `icono`, `nombre`, `que`, `curso`, `fin` | Icon (`traer`, `subir`, `sesion`...), title, description, and texts while running and when done. |

The example configuration goes with the two scripts in [`examples/scripts/`](examples/scripts/). Copy them to your repository and approve them on the server:

```bash
python3 scripts/aprobar.py          # status of each script
python3 scripts/aprobar.py traer    # show it and ask for confirmation
```

When a script changes, its button is blocked and shows the differences until you approve it again.

## How it works

```mermaid
flowchart LR
  N[Browser] --> C[Atlas container]
  C -->|read and write| V[Vault and shared repository]
  C -->|read-only| A[Apps, Claude agents and skills]
  C -->|request| B[(data/buzon)]
  B --> S[systemd on the host]
  S --> G[git push or approved script]
  S -->|result| B
```

The container has no git credentials. To publish or run a script it leaves a request file in `data/buzon`; a systemd unit on the host reads it, checks it and writes the result back.

- **Publishing** prepares the commit in a temporary worktree with only the notes edited in Atlas, rebases it on the remote and pushes. If anything fails, your branch and files stay as they were.
- **Scripts**: the request only names an action. The host compares the script with the content you approved, stored in `~/.config/atlas`, and runs exactly those bytes, for 180 seconds at most.

## Security

Atlas is meant for one person, or a few who trust each other, on a private network. Do not expose it to the internet.

**What it does not protect you from**

- There are no users or passwords. Network access means full access.
- It edits files on the host and runs scripts there **as your user**, outside the container.
- **A compromised container can write anywhere in both notes folders**, not only to `.md` files. That includes files other programs trust, such as `CLAUDE.md`, `.claude/`, `.obsidian/` plugins and the scripts in the repository. Only the top-level `.git` folders are covered.
- A compromised container can also press the buttons: publish notes and run any approved script.
- Approval covers the script file itself, not other files it calls.
- Hiding secrets relies on file names and patterns, so it can miss some. **Notes are never masked**: do not keep passwords in them.

**What it does**

- The container runs as uid 1000 with a read-only root filesystem, no capabilities, and code mounted read-only.
- Paths are resolved and checked against each root, including symbolic links.
- Writing requires a custom header, JSON and the same origin, and only creates or edits `.md` files. The app cannot delete, move or rename anything.
- It sends a strict Content Security Policy, and HTML from notes is sanitized.

Keep both notes folders in git or backed up elsewhere. Previous versions of edited notes are in `data/copias`.

## Tests

```bash
python3 -m unittest discover -s tests
```

The tests use temporary folders and repositories. `scripts/probar_editor.py` checks the editor in a real browser, on a temporary copy of your vault, and needs Playwright.

## Project layout

| Path | Contents |
|---|---|
| `app/` | HTTP server, index and search, access rules, note writing |
| `scripts/` | Deployment, publisher and script runner on the host, browser checks |
| `static/` | Web interface; third-party libraries in `static/vendor/` |
| `config/` | Example configuration |
| `examples/scripts/` | Sample scripts for the buttons |
| `tests/` | `unittest` suite |

## Limitations

- Interface in Spanish only.
- Only Markdown files can be edited, up to 1 MB. No attachments, and no deleting or renaming.
- Not every Obsidian feature is supported: plugins, canvas and Dataview queries are not.
- The first search after starting can take several seconds with large folders.

## License

[MIT](LICENSE). Bundled libraries keep their own licenses: see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
