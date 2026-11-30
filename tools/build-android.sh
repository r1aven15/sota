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
# игра, которую оболочка подхватывает при первом запуске
[ -f "$ROOT/super3dtank.html" ] && cp "$ROOT/super3dtank.html" "$ASSETS/super3dtank.html"

# Отпечаток сборки: связка «APK ↔ коммит ↔ хеши файлов» — доказательство авторства
COMMIT="$(git -C "$ROOT" rev-parse HEAD 2>/dev/null || echo unknown)"
SHORT="$(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null || echo unknown)"
python3 "$ROOT/tools/make-build-json.py" "$ASSETS" "$COMMIT" "$SHORT"

cd "$ROOT/android"
exec "${GRADLE:-gradle}" "${1:-assembleDebug}"
