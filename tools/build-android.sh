#!/usr/bin/env bash
# Собирает Android-приложение из текущего index.html.
# Требуется: JDK 17+, Android SDK (platforms;android-36, build-tools;36.0.0), Gradle 8.13.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ASSETS="$ROOT/android/app/src/main/assets/nuklon"

mkdir -p "$ASSETS/icons"
cp "$ROOT/index.html" "$ASSETS/index.html"
cp "$ROOT/manifest.json" "$ASSETS/manifest.json"
cp "$ROOT/sw.js" "$ASSETS/sw.js"
cp "$ROOT"/icons/*.png "$ASSETS/icons/"
# Плеяда и урок открываются из НУКЛОНА как обычные страницы
for page in hub.html deck.html legal.html; do
  [ -f "$ROOT/$page" ] && cp "$ROOT/$page" "$ASSETS/$page"
done
# NEON TANK 3D целиком: страница + движки рядом, чтобы работало офлайн
if [ -d "$ROOT/games/neon-tank" ]; then
  mkdir -p "$ASSETS/games/neon-tank"
  cp -R "$ROOT"/games/neon-tank/. "$ASSETS/games/neon-tank/"
fi

# Отпечаток сборки: связка «APK ↔ коммит ↔ хеши файлов» — доказательство авторства
COMMIT="$(git -C "$ROOT" rev-parse HEAD 2>/dev/null || echo unknown)"
SHORT="$(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null || echo unknown)"
python3 "$ROOT/tools/make-build-json.py" "$ASSETS" "$COMMIT" "$SHORT"

cd "$ROOT/android"
exec "${GRADLE:-gradle}" "${1:-assembleDebug}"
