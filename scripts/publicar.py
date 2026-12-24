"""Publicador del host: atiende las peticiones del botón "Publicar" de Atlas.

Lo llama scripts/atender.py cuando aparece data/buzon/peticion.json; las credenciales de git se quedan
en el host. Todo se prepara en un worktree temporal: commit SOLO de las notas pedidas, rebase sobre el
remoto y push. Hasta que el push no sale bien, el repositorio (rama, índice y ficheros) no se toca, así
que un conflicto o un error lo dejan como estaba, incluidos los cambios sin confirmar de otros."""
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import time

from comun import RAIZ

sys.path.insert(0, RAIZ)
from app import config, escritura, publicacion  # noqa: E402

INTENTOS = 3


class Fallo(Exception):
    """Motivo legible para la interfaz."""


def entorno():
    """Git sin preguntas: ni credenciales, ni editor, ni ssh interactivo."""
    return {**os.environ, "GIT_TERMINAL_PROMPT": "0", "GIT_EDITOR": "true", "LC_ALL": "C",
            "GIT_SSH_COMMAND": os.environ.get("GIT_SSH_COMMAND", "ssh -oBatchMode=yes")}


def git(donde, *orden, entrada=None, falla=None):
    """Salida de git, o Fallo si termina mal. Con falla="" devuelve None en vez de lanzar."""
    try:
        r = subprocess.run(("git", "--literal-pathspecs", "-C", donde) + orden, input=entrada, capture_output=True,
                           env=entorno(), timeout=90)
    except subprocess.TimeoutExpired:
        raise Fallo("Git ha tardado demasiado en responder. Vuelve a intentarlo.")
    if r.returncode:
        if falla == "":
            return None
        detalle = r.stderr.decode("utf-8", "replace").strip().splitlines()
        raise Fallo((falla or "Git ha fallado.") + (f" ({detalle[-1][:200]})" if detalle else ""))
    return r.stdout.decode("utf-8", "replace").strip()


def nombres(salida):
    return [n for n in salida.split("\0") if n]


def comprobar_repo(repo):
    """(rama, remoto, rama_remota). Solo se publica desde una rama normal y sin operaciones a medias."""
    rama = git(repo, "symbolic-ref", "--short", "-q", "HEAD", falla="El repositorio no está en ninguna rama.")
    carpeta_git = git(repo, "rev-parse", "--absolute-git-dir")
    if any(os.path.exists(os.path.join(carpeta_git, n)) for n in
           ("rebase-merge", "rebase-apply", "MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD")):
        raise Fallo("El repositorio tiene una fusión o un rebase a medias. Termínalo antes de publicar.")
    remoto = git(repo, "config", f"branch.{rama}.remote", falla="La rama no tiene un remoto configurado.")
    destino = git(repo, "config", f"branch.{rama}.merge", falla="La rama no tiene un remoto configurado.")
    return rama, remoto, destino.removeprefix("refs/heads/")


def leer_notas(archivos):
    """{ruta: bytes} con las mismas reglas que el editor (solo .md visibles) y sin cambios desde la petición."""
    notas = {}
    for ruta, version in archivos.items():
        try:
            real, partes = escritura.ruta_editable(ruta, publicacion.RAIZ)
            with open(real, "rb") as f:
                datos = f.read()
        except (escritura.Error, OSError):
            raise Fallo(f"No se puede publicar «{ruta}».")
        if "/".join(partes) != ruta or escritura.version_de(datos) != version:
            raise Fallo(f"«{ruta}» ha cambiado mientras se publicaba. Vuelve a intentarlo.")
        notas[ruta] = datos
    return notas


def blobs(donde, revision, rutas):
    """{ruta: (modo, blob)} de cada ruta existente en una revisión."""
    salida = git(donde, "ls-tree", "-z", revision, "--", *rutas)
    return {l.split("\t", 1)[1]: (l.split()[0], l.split()[2]) for l in nombres(salida)}


def commit(copia, notas):
    """Commit con esas notas y nada más. Devuelve su id (o el actual si no había diferencias)."""
    for ruta, datos in notas.items():
        real = os.path.join(copia, ruta)
        os.makedirs(os.path.dirname(real), exist_ok=True)
        with open(real, "wb") as f:
            f.write(datos)
    git(copia, "add", "--", *notas)
    if git(copia, "diff", "--cached", "--name-only"):
        cuales = nombres(git(copia, "diff", "--cached", "--name-only", "-z"))
        asunto = f"Actualiza {cuales[0]}" if len(cuales) == 1 else f"Actualiza {len(cuales)} notas"
        cuerpo = "" if len(cuales) == 1 else "\n\n" + "\n".join(f"- {c}" for c in cuales)
        git(copia, "commit", "-q", "-F", "-", entrada=(asunto + cuerpo + "\n").encode(),
            falla="No se ha podido hacer el commit.")
    return git(copia, "rev-parse", "HEAD")


def rebase(copia, base, remota):
    """Pone lo nuevo encima del remoto. Si hay conflicto se aborta y se nombra el fichero."""
    delante = int(git(copia, "rev-list", "--count", f"{remota}..{base}"))
    detras = int(git(copia, "rev-list", "--count", f"{base}..{remota}"))
    if not detras:
        return delante
    if delante:
        raise Fallo("En el servidor hay commits sin subir y el remoto también ha avanzado. "
                    "Sincroniza el repositorio a mano y vuelve a publicar.")
    if git(copia, "rebase", "-q", remota, falla="") is None:
        choques = nombres(git(copia, "diff", "--name-only", "--diff-filter=U", "-z"))
        git(copia, "rebase", "--abort", falla="")
        if not choques:
            raise Fallo("No se han podido combinar los cambios con los del remoto. No se ha publicado nada.")
        raise Fallo("Otra persona ha cambiado lo mismo en " + ", ".join(f"«{c}»" for c in choques)
                    + ". No se ha publicado nada y tu texto sigue como estaba; hay que combinarlo a mano con git en el servidor.")
    return 0


def subir(copia, repo, base, remoto, destino):
    """Trae, combina y sube; si alguien sube justo en medio, se repite. Devuelve commits ajenos incluidos."""
    remota = f"refs/remotes/{remoto}/{destino}"
    mio = git(copia, "rev-parse", "HEAD")
    for _ in range(INTENTOS):
        git(repo, "fetch", "-q", remoto, f"+refs/heads/{destino}:{remota}", falla="No se ha podido conectar con el remoto.")
        git(copia, "checkout", "-q", "--detach", mio)
        ajenos = rebase(copia, base, remota)
        if git(copia, "rev-list", "--count", f"{remota}..HEAD") == "0":
            return ajenos  # el remoto ya lo tenía todo
        if git(copia, "push", "-q", remoto, f"HEAD:refs/heads/{destino}", falla="") is not None:
            return ajenos
        antes = git(repo, "rev-parse", remota)
        git(repo, "fetch", "-q", remoto, f"+refs/heads/{destino}:{remota}", falla="No se ha podido conectar con el remoto.")
        if git(repo, "rev-parse", remota) == antes:
            git(copia, "push", "-q", remoto, f"HEAD:refs/heads/{destino}", falla="El remoto ha rechazado la subida.")
            return ajenos
    raise Fallo("El remoto cambia demasiado deprisa. Vuelve a intentarlo.")


def poner_al_dia(repo, copia, notas, mio):
    """Avanza la rama local hasta lo publicado sin tocar nada más. Devuelve False si no se puede."""
    rutas = list(notas)
    final = git(copia, "rev-parse", "HEAD")
    antes = git(repo, "ls-files", "-s", "-z", "--", *rutas)
    viejos, nuevos = blobs(copia, mio, rutas), blobs(copia, final, rutas)
    cambiadas = []

    def indice(entradas):
        git(repo, "update-index", "-z", "--index-info", entrada=entradas.encode())

    def poner(ruta, datos):
        real, _ = escritura.ruta_editable(ruta, publicacion.RAIZ)
        os.replace(escritura.fichero_temporal(os.path.dirname(real), datos, stat.S_IMODE(os.stat(real).st_mode)), real)

    try:
        for r in rutas:
            real, _ = escritura.ruta_editable(r, publicacion.RAIZ)
            with open(real, "rb") as f:
                if f.read() != notas[r]:
                    return False  # se ha vuelto a editar entretanto
        for r in rutas:
            if nuevos.get(r) != viejos.get(r):  # el remoto traía otros cambios de la misma nota, ya combinados
                with open(os.path.join(copia, r), "rb") as f:
                    combinada = f.read()
                cambiadas.append(r)
                poner(r, combinada)
        indice("".join(f"{nuevos[r][0]} {nuevos[r][1]}\t{r}\0" for r in rutas))
        git(repo, "merge", "-q", "--ff-only", final)
        return True
    except (Fallo, OSError, KeyError, escritura.Error):
        # Se repone lo que se hubiera movido: ficheros e índice.
        for r in cambiadas:
            poner(r, notas[r])
        try:
            indice("".join(f"0 {'0' * 40}\t{r}\0" for r in rutas) + antes)
        except Fallo:
            pass  # índice bloqueado por otro proceso: tampoco se llegó a cambiar
        return False


def publicar(repo, archivos):
    """(mensaje) o Fallo."""
    if not archivos:
        raise Fallo("No hay notas pendientes de publicar.")
    rama, remoto, destino = comprobar_repo(repo)
    notas = leer_notas(archivos)
    a_medias = set(nombres(git(repo, "diff", "--cached", "--name-only", "-z", "--", *notas))) & set(
        nombres(git(repo, "diff", "--name-only", "-z", "--", *notas)))
    if a_medias:
        raise Fallo("Hay cambios preparados a medias con git en " + ", ".join(f"«{r}»" for r in sorted(a_medias)) + ".")
    base = git(repo, "rev-parse", "HEAD")
    tmp = tempfile.mkdtemp(prefix="atlas-publicar-")
    copia = os.path.join(tmp, "copia")
    try:
        git(repo, "worktree", "add", "-q", "--detach", copia, base)
        mio = commit(copia, notas)
        ajenos = subir(copia, repo, base, remoto, destino)
        al_dia = poner_al_dia(repo, copia, notas, mio)
    finally:
        git(repo, "worktree", "remove", "--force", copia, falla="")
        shutil.rmtree(tmp, ignore_errors=True)
        git(repo, "worktree", "prune", falla="")
    n = len(notas)
    mensaje = f"{n} {'nota publicada' if n == 1 else 'notas publicadas'}."
    if mio == base and not ajenos:
        mensaje = "No había cambios nuevos: ya estaba todo publicado."
    if ajenos:
        mensaje += f" También {'se ha subido 1 commit que estaba' if ajenos == 1 else f'se han subido {ajenos} commits que estaban'} sin subir en el servidor."
    if not al_dia:
        mensaje += (" La copia del servidor no se ha podido poner al día porque tiene otros cambios sin confirmar; "
                    "no se ha tocado.")
    return mensaje


def procesar(repo, buzon):
    """Atiende la petición del buzón, si la hay. Se retira antes de empezar para no repetirla en bucle."""
    ruta = os.path.join(buzon, "peticion.json")
    peticion = publicacion.leer("peticion.json", buzon)
    if os.path.lexists(ruta):
        os.unlink(ruta)
    archivos = peticion.get("archivos")
    if not isinstance(peticion.get("id"), str) or not isinstance(archivos, dict):
        return None
    config.EMPRESA = repo
    ok, publicados = False, {}
    try:
        mensaje = publicar(os.path.realpath(repo), archivos)
        ok, publicados = True, archivos
    except Fallo as e:
        mensaje = str(e)
    except Exception as e:  # la interfaz siempre recibe respuesta
        mensaje = f"Error inesperado al publicar ({type(e).__name__}: {str(e)[:150]})."
    resultado = {"id": peticion["id"], "ok": ok, "mensaje": mensaje, "hora": int(time.time()), "publicados": publicados}
    publicacion.escribir("resultado.json", resultado, buzon)
    return resultado
