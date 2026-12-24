# Contributing

Issues and pull requests are welcome.

1. Python 3.12 and git are enough; there are no Python dependencies and no build step. Browser checks also need [Playwright](https://playwright.dev/python/).
2. Never develop against your real notes. Run a second copy with throwaway folders and another port (see "Running without Docker" in the [README](README.md)).
3. Before opening a PR, make sure `python3 -m unittest discover -s tests` passes. If you touched the editor, run `python3 scripts/probar_editor.py` too: it works on a temporary copy of the notes in `VAULT_DIR`.
4. Keep it dependency-free: standard library in `app/` and `scripts/`, plain HTML, CSS and JavaScript in `static/`. Code, comments and interface are in Spanish.
5. All disk access goes through `app/seguridad.py`, and all note writing through `app/escritura.py`. The container never decides what runs on the host: that check belongs in `scripts/`. Add a test for any change in those places.
6. Never commit real data (`data/`), `.env`, `config/ajustes.json`, or names, paths, IP addresses or hostnames of your own network.

Security issues: please open a private security advisory on GitHub instead of a public issue.
