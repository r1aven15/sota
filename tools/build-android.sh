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

cd "$ROOT/android"
exec "${GRADLE:-gradle}" "${1:-assembleDebug}"
