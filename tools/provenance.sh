#!/usr/bin/env bash
# Фиксирует дату и состав проекта: манифест хешей + (если есть ots) метка времени.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="${1:-$ROOT/dist/provenance-$(date -u +%Y%m%dT%H%M%SZ)}"
mkdir -p "$OUT"
cd "$ROOT"
FILES="index.html hub.html deck.html install.html legal.html sw.js manifest.json catalog.json LICENSE AUTHORSHIP.md server/server.js"
sha256sum $FILES > "$OUT/SHA256SUMS.txt"
{
  echo "Проект: НУКЛОН / Плеяда"
  echo "Автор: r1aven15"
  echo "Репозиторий: https://github.com/r1aven15/sota"
  echo "Коммит: $(git rev-parse HEAD)"
  echo "Дата фиксации (UTC): $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "Файлов: $(wc -l < "$OUT/SHA256SUMS.txt")"
} > "$OUT/README.txt"
tar -czf "$OUT/source.tar.gz" $FILES
sha256sum "$OUT/source.tar.gz" >> "$OUT/SHA256SUMS.txt"
if command -v ots >/dev/null 2>&1; then
  ots stamp "$OUT/SHA256SUMS.txt" && echo "OpenTimestamps: $OUT/SHA256SUMS.txt.ots"
else
  echo "ots не установлен — хеши готовы, метку времени можно поставить позже:"
  echo "  npm i -g opentimestamps-cli && ots stamp $OUT/SHA256SUMS.txt"
fi
echo "Готово: $OUT"
