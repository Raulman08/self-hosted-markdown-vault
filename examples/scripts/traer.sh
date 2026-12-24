#!/usr/bin/env bash
# Trae los cambios del remoto. Falla, sin tocar nada, si hay que combinar a mano.
set -euo pipefail
cd "$(dirname "$0")/.."
git pull --ff-only
