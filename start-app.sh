#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

echo "========================================================"
echo "  WA Drive Batcher - Starting App + Playwright Browser"
echo "========================================================"

if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] Node.js 22+ is required on macOS/Linux."
  echo "Install it from https://nodejs.org/ and re-run this launcher."
  exit 1
fi

NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]")"
if [ "$NODE_MAJOR" -lt 22 ]; then
  echo "[ERROR] Node.js 22+ is required (found v$(node -v)). Please upgrade at https://nodejs.org/."
  exit 1
fi

if [ ! -d "node_modules" ]; then
  echo "[INFO] First-time setup: installing runtime dependencies..."
  npm install --omit=dev
fi

if [ ! -f "client/dist/index.html" ]; then
  echo "[INFO] Building web UI..."
  npm run build
fi

export PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-$SCRIPT_DIR/browsers}"
if ! ls "$PLAYWRIGHT_BROWSERS_PATH"/chromium-* >/dev/null 2>&1; then
  echo "[INFO] First-time setup: downloading Chromium browser engine..."
  npx playwright install chromium || true
fi

if curl -fsS --max-time 2 http://127.0.0.1:3000/api/health >/dev/null 2>&1; then
  echo "[INFO] WA Drive Batcher is already running at http://127.0.0.1:3000"
  if ! curl -fsS -X POST --max-time 10 http://127.0.0.1:3000/api/system/open-app | grep -q '"opened":true'; then
    if command -v open >/dev/null 2>&1; then open "http://127.0.0.1:3000"; elif command -v xdg-open >/dev/null 2>&1; then xdg-open "http://127.0.0.1:3000"; fi
  fi
  exit 0
fi

echo "[INFO] Launching server & Playwright Chromium (Tab 1 = App, Tab 2 = WhatsApp Web on Start Watcher)..."
export WA_OPEN_APP_IN_PLAYWRIGHT=1
exec node server.js
