#!/usr/bin/env bash
# Восстановление контекста: состояние проекта и сохранённые сессии.
#   ./tools/session-restore.sh            — HANDOFF + список сессий
#   ./tools/session-restore.sh <id>       — расшифровка конкретной сессии
set -euo pipefail
cd "$(dirname "$0")/.."

git fetch -q origin agent-sessions 2>/dev/null || {
  echo "ветка agent-sessions ещё не создана — сохрани сессию: ./tools/session-save.sh"
  exit 0
}

if [ $# -ge 1 ]; then
  f=$(git ls-tree --name-only origin/agent-sessions sessions/ | grep "_${1:0:8}\.md$" || true)
  [ -n "$f" ] || { echo "сессия $1 не найдена"; exit 1; }
  git show "origin/agent-sessions:$f"
  exit 0
fi

echo "=== HANDOFF.md ==="
git show origin/agent-sessions:HANDOFF.md 2>/dev/null || echo "(нет)"
echo
echo "=== Сессии ==="
git show origin/agent-sessions:sessions/index.md 2>/dev/null || echo "(нет)"
