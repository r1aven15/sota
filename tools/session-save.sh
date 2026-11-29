#!/usr/bin/env bash
# Сохраняет историю текущей сессии в ветку agent-sessions.
set -euo pipefail
cd "$(dirname "$0")/.."
exec python3 tools/session_save.py "$@"
