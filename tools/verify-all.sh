#!/usr/bin/env bash
# Полная проверка НУКЛОНа: репозиторий ↔ сайт ↔ релиз ↔ APK.
# Запускать перед тестами: bash tools/verify-all.sh
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PAGE="https://r1aven15.github.io/sota"
API="https://api.github.com/repos/r1aven15/sota"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

fail=0; warn=0
ok()  { printf '  ok    %s\n' "$*"; }
bad() { printf '  FAIL  %s\n' "$*"; fail=$((fail + 1)); }
wrn() { printf '  !     %s\n' "$*"; warn=$((warn + 1)); }
head2() { printf '\n%s\n' "$*"; }

api() { curl -fsSL -H "Accept: application/vnd.github+json" "$API$1" 2>/dev/null; }

# --- 1. репозиторий -------------------------------------------------------
head2 '1. Репозиторий'
cd "$ROOT" || exit 1
if [ -n "$(git status --porcelain)" ]; then
  wrn "есть незакоммиченные изменения ($(git status --porcelain | wc -l | tr -d ' ') файлов)"
else
  ok "рабочая копия чистая"
fi
HEAD_SHA="$(git rev-parse HEAD)"
HEAD_SHORT="$(git rev-parse --short HEAD)"
git fetch -q origin 2>/dev/null
if [ "$HEAD_SHA" = "$(git rev-parse origin/main 2>/dev/null)" ]; then
  ok "HEAD $HEAD_SHORT совпадает с origin/main"
else
  bad "HEAD $HEAD_SHORT не совпадает с origin/main — сайт собран из другого кода"
fi

# --- 2. версии ------------------------------------------------------------
head2 '2. Версии'
APP_VER="$(grep -o "const APP_VERSION = '[^']*'" index.html | sed "s/.*'\(.*\)'/\1/")"
GRADLE_VER="$(grep -o 'versionName = "[^"]*"' android/app/build.gradle.kts | sed 's/.*"\(.*\)"/\1/')"
GRADLE_CODE="$(grep -o 'versionCode = [0-9]*' android/app/build.gradle.kts | grep -o '[0-9]*')"
JSON_VER="$(python3 -c "import json;print(json.load(open('version.json'))['version'])" 2>/dev/null)"
printf '  index.html %s · gradle %s (code %s) · version.json %s\n' "$APP_VER" "$GRADLE_VER" "$GRADLE_CODE" "$JSON_VER"
[ "$APP_VER" = "$GRADLE_VER" ] && [ "$APP_VER" = "$JSON_VER" ] \
  && ok "версии совпадают" || bad "версии разъехались"

# --- 3. сайт --------------------------------------------------------------
head2 '3. Сайт (GitHub Pages)'
for f in index.html hub.html sw.js manifest.json legal.html version.json; do
  live="$(curl -fsSL "$PAGE/$f" 2>/dev/null | sha256sum | cut -d' ' -f1)"
  mine="$(sha256sum "$f" | cut -d' ' -f1)"
  if [ "$live" = "$mine" ]; then ok "$f"; else bad "$f: на сайте другая версия файла"; fi
done
if grep -q 'NK-2026-r1aven15-sota' index.html && grep -q 'NK-2026-r1aven15-sota' hub.html; then
  ok "водяной знак на месте"
else
  bad "водяной знак пропал из index.html или hub.html"
fi

# --- 4. релиз -------------------------------------------------------------
head2 '4. Релиз'
REL_JSON="$(api /releases/latest)"
if [ -z "$REL_JSON" ]; then
  wrn "GitHub API недоступен (лимит?) — релиз не проверен"
else
  TAG="$(printf '%s' "$REL_JSON" | python3 -c "import json,sys;print(json.load(sys.stdin)['tag_name'])")"
  REL_VER="$(printf '%s' "$TAG" | grep -o '[0-9]\+\.[0-9]\+\.[0-9]\+')"
  [ "$REL_VER" = "$JSON_VER" ] && ok "последний релиз $TAG" || bad "релиз $TAG, а version.json просит $JSON_VER"
  printf '%s' "$REL_JSON" | python3 -c "
import json,sys
d=json.load(sys.stdin)
for a in d['assets']: print('  ok    файл', a['name'], a['size'], a.get('digest') or '')
"
  printf '%s' "$REL_JSON" | python3 -c "
import json,sys
names={a['name'] for a in json.load(sys.stdin)['assets']}
sys.exit(0 if {'nuklon-debug.apk','SHA256SUMS.txt'} <= names else 1)
" && ok "в релизе есть APK и SHA256SUMS.txt" || bad "в релизе нет APK или SHA256SUMS.txt"

  # --- 5. APK -------------------------------------------------------------
  head2 '5. APK из релиза'
  if curl -fsSL -o "$TMP/app.apk" "https://github.com/r1aven15/sota/releases/latest/download/nuklon-debug.apk"; then
    APK_SUM="$(sha256sum "$TMP/app.apk" | cut -d' ' -f1)"
    LISTED="$(curl -fsSL "https://github.com/r1aven15/sota/releases/latest/download/SHA256SUMS.txt" 2>/dev/null | awk '{print $1}')"
    [ "$APK_SUM" = "$LISTED" ] && ok "sha256 APK совпадает с SHA256SUMS.txt" \
      || bad "sha256 APK ($APK_SUM) не совпадает с SHA256SUMS.txt ($LISTED)"
    python3 - "$TMP/app.apk" <<'PY'
import hashlib, json, sys, zipfile
z = zipfile.ZipFile(sys.argv[1])
b = json.loads(z.read('assets/nuklon/build.json'))
print('  ok    сборка из коммита', b['commitShort'], b['builtAt'])
bad = 0
for name, want in b['files'].items():
    try:
        got = hashlib.sha256(z.read('assets/nuklon/' + name)).hexdigest()
    except KeyError:
        print('  FAIL  в APK нет', name); bad += 1; continue
    if got != want:
        print('  FAIL  хеш не сходится:', name); bad += 1
print('  ok    все %d файлов внутри APK целы' % len(b['files']) if not bad else '')
sys.exit(1 if bad else 0)
PY
    [ $? -eq 0 ] || fail=$((fail + 1))
    if command -v aapt2 >/dev/null 2>&1 || [ -x "${ANDROID_HOME:-/opt/android-sdk}/build-tools/36.0.0/aapt2" ]; then
      AAPT="$(command -v aapt2 || echo "${ANDROID_HOME:-/opt/android-sdk}/build-tools/36.0.0/aapt2")"
      "$AAPT" dump badging "$TMP/app.apk" 2>/dev/null | head -1 | sed 's/^/  ok    /'
    fi
    if command -v apksigner >/dev/null 2>&1 || [ -x "${ANDROID_HOME:-/opt/android-sdk}/build-tools/36.0.0/apksigner" ]; then
      SIGN="$(command -v apksigner || echo "${ANDROID_HOME:-/opt/android-sdk}/build-tools/36.0.0/apksigner")"
      CERT="$("$SIGN" verify --print-certs "$TMP/app.apk" 2>/dev/null | grep 'SHA-256 digest' | head -1 | awk '{print $NF}')"
      [ "$CERT" = "7e0041d13fe32a3c319fc8fa1d5a9af256ac3462026de480e2c6703df217e3cd" ] \
        && ok "подпись — наш ключ" || bad "подпись не наша: $CERT"
    else
      wrn "apksigner не найден — подпись не проверена"
    fi
  else
    bad "APK не скачался"
  fi
fi

# --- итог -----------------------------------------------------------------
head2 "Итог: ошибок $fail, предупреждений $warn"
[ "$fail" -eq 0 ] || exit 1
