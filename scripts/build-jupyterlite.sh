#!/usr/bin/env bash
# Build the PyTab JupyterLite + Pyodide site used for manual QA and E2E tests.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="${1:-$ROOT/build/site}"
CONFIG="$ROOT/deploy/jupyterlite/jupyter_lite_config.json"

cd "$ROOT"

if command -v jlpm >/dev/null 2>&1; then
  jlpm install
  jlpm build:prod
else
  npm install --no-audit --no-fund
  npm run build:prod
fi

python3 -m pip install --quiet \
  "jupyterlab>=4.2.0,<5" \
  "jupyterlite-core>=0.4.0" \
  "jupyterlite-pyodide-kernel>=0.4.0"

mkdir -p "$ROOT/content"
if [ -z "$(ls -A "$ROOT/content" 2>/dev/null)" ]; then
  cat > "$ROOT/content/welcome.ipynb" <<'JSON'
{
 "cells": [
  {
   "cell_type": "markdown",
   "metadata": {},
   "source": ["# PyTab\n", "This notebook runs entirely in your browser."]
  },
  {
   "cell_type": "code",
   "execution_count": null,
   "metadata": {},
   "outputs": [],
   "source": ["import sys\n", "print(sys.version)"]
  }
 ],
 "metadata": {
  "kernelspec": {
   "display_name": "Python (Pyodide)",
   "language": "python",
   "name": "python"
  }
 },
 "nbformat": 4,
 "nbformat_minor": 5
}
JSON
fi

jupyter lite build --config "$CONFIG" --output-dir "$OUT"

echo "JupyterLite site built at $OUT"
echo "Serve with Cross-Origin isolation headers (see deploy/ for Caddy, Nginx, Netlify, Cloudflare, and Docker)."
