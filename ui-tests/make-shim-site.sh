#!/usr/bin/env bash
# Build (if needed) a JupyterLite site with the Playwright WebMCP shim injected,
# then serve it for the E2E suite.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SITE="${PYTAB_SITE_DIR:-$ROOT/build/site}"
PORT="${PORT:-8000}"
BUILD_ONLY=0

if [ "${1:-}" = "--build-only" ]; then
  BUILD_ONLY=1
fi

if [ ! -f "$SITE/index.html" ]; then
  bash "$ROOT/scripts/build-jupyterlite.sh" "$SITE"
fi

cp "$ROOT/ui-tests/tests/webmcp-shim.js" "$SITE/webmcp-shim.js"

python3 - "$SITE/index.html" <<'PY'
import pathlib
import sys

index = pathlib.Path(sys.argv[1])
html = index.read_text(encoding='utf-8')
tag = '<script src="webmcp-shim.js"></script>'
if tag not in html:
    html = html.replace('</head>', f'  {tag}\n</head>', 1)
    index.write_text(html, encoding='utf-8')
PY

if [ "$BUILD_ONLY" = "1" ]; then
  echo "Shim-injected site ready at $SITE"
  exit 0
fi

exec python3 "$ROOT/scripts/serve-site.py" "$PORT" "$SITE"
