# Third-party notices

Atlas is MIT licensed (see [LICENSE](LICENSE)). The browser libraries below are bundled, unmodified, in `static/vendor/` and keep their own licenses. The full texts are in [`static/vendor/licencias/`](static/vendor/licencias/).

| Library | Version | Files | License |
|---|---|---|---|
| [marked](https://github.com/markedjs/marked) | 18.4.4 | `marked.js` | MIT ([text](static/vendor/licencias/marked.txt), which includes the original Markdown license) |
| [DOMPurify](https://github.com/cure53/DOMPurify) | 3.5.2 | `purify.js` | Apache-2.0 or MPL-2.0 ([text](static/vendor/licencias/dompurify.txt)) |
| [highlight.js](https://github.com/highlightjs/highlight.js) | 11.13.0 | `highlight/*.js` | BSD-3-Clause ([text](static/vendor/licencias/highlightjs.txt)) |
| [Mermaid](https://github.com/mermaid-js/mermaid) | 13.0.0 | `mermaid.js` | MIT ([text](static/vendor/licencias/mermaid.txt)) |

`mermaid.js` is Mermaid's own prebuilt bundle, so it contains further libraries under their own licenses. The notices that Mermaid ships for them are kept at the top of the file; the complete dependency list is in the [Mermaid repository](https://github.com/mermaid-js/mermaid).

`static/vendor/actualizar.py` downloads these files again from the npm registry, at the pinned versions and checking their integrity hash.

The interface icons (`static/js/iconos.js`) and the app icon (`static/img/`) are part of Atlas.
