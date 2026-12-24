#!/usr/bin/env bash
# Guarda y sube todo lo cambiado. Uso: subir.sh "mensaje" (Atlas lo pide antes de ejecutarlo).
set -euo pipefail
cd "$(dirname "$0")/.."
git add .
git commit -m "$1"
git push
