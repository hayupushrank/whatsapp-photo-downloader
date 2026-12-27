#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

echo "Stopping WA Drive Batcher..."
if curl -fsS -X POST --max-time 3 http://127.0.0.1:3000/api/system/shutdown >/dev/null 2>&1; then
  echo "[OK] Sent graceful shutdown signal to WA Drive Batcher."
  sleep 2
fi

if [ -f "data/app.pid" ]; then
  PID="$(cat data/app.pid || true)"
  if [ -n "$PID" ] && kill -0 "$PID" 2>/dev/null; then
    kill "$PID" 2>/dev/null || true
  fi
  rm -f data/app.pid
fi

echo "[OK] WA Drive Batcher stopped."
