#!/usr/bin/env bash
# Публикует APK в GitHub Releases вместе с SHA256SUMS.txt.
# Использование: tools/release-apk.sh v0.2.7-android "Заголовок" "Описание"
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TAG="${1:?тег, например v0.2.7-android}"
NAME="${2:-НУКЛОН $TAG для Android}"
BODY="${3:-Ставится поверх предыдущей версии без удаления.}"
APK="$ROOT/android/app/build/outputs/apk/debug/app-debug.apk"
[ -f "$APK" ] || { echo "сначала соберите APK"; exit 1; }
: "${GITHUB_TOKEN:?нужен GITHUB_TOKEN}"

SUM="$(sha256sum "$APK" | cut -d' ' -f1)"
printf '%s  nuklon-debug.apk\n' "$SUM" > /tmp/SHA256SUMS.txt

ID="$(curl -s -X POST -H "Authorization: Bearer $GITHUB_TOKEN" -H "Accept: application/vnd.github+json" \
  https://api.github.com/repos/r1aven15/sota/releases -d "$(python3 -c '
import json,sys; print(json.dumps({"tag_name":sys.argv[1],"target_commitish":"main","name":sys.argv[2],
"body":sys.argv[3],"draft":False,"prerelease":False}, ensure_ascii=False))' "$TAG" "$NAME" "$BODY")" \
  | python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])')"

for f in "$APK:nuklon-debug.apk:application/vnd.android.package-archive" /tmp/SHA256SUMS.txt:SHA256SUMS.txt:text/plain; do
  path="${f%%:*}"; rest="${f#*:}"; name="${rest%%:*}"; type="${rest##*:}"
  curl -s -X POST -H "Authorization: Bearer $GITHUB_TOKEN" -H "Content-Type: $type" \
    --data-binary @"$path" "https://uploads.github.com/repos/r1aven15/sota/releases/$ID/assets?name=$name" \
    | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d.get("name"), d.get("size"), d.get("digest"))'
done
echo "релиз $TAG готов: https://github.com/r1aven15/sota/releases/tag/$TAG"
echo "проверьте, что sha256 совпадает: $SUM"

# version.json — запасной канал проверки обновлений (GitHub API упирается в лимит)
VER="$(printf '%s' "$TAG" | grep -o '[0-9]\+\.[0-9]\+\.[0-9]\+')"
python3 "$ROOT/tools/make-version-json.py" "$ROOT/version.json" "$VER" "$TAG"
if ! git -C "$ROOT" diff --quiet -- version.json; then
  git -C "$ROOT" add version.json
  git -C "$ROOT" commit -q -m "version.json: $VER" -m "Co-authored-by: openhands <openhands@all-hands.dev>"
  git -C "$ROOT" push -q origin main && echo "version.json обновлён и отправлен в main"
fi
