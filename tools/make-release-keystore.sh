#!/usr/bin/env bash
# Создаёт настоящий release-ключ вне репозитория.
# Ключ и пароли НЕ коммитим: потеря ключа = невозможность обновлять приложение в магазине.
set -euo pipefail
OUT="${OUT:-$HOME/.nuklon}"
KEY="$OUT/nuklon-release.jks"
mkdir -p "$OUT"; chmod 700 "$OUT"

if [ -f "$KEY" ]; then echo "ключ уже есть: $KEY"; exit 0; fi
PASS="${PASS:-$(head -c 18 /dev/urandom | base64 | tr -d '/+=' | head -c 24)}"

keytool -genkeypair -v \
  -keystore "$KEY" -alias nuklon -keyalg RSA -keysize 4096 -validity 10000 \
  -storepass "$PASS" -keypass "$PASS" \
  -dname "CN=NUKLON, OU=Mobile, O=NUKLON, L=Moscow, C=RU" >/dev/null

cat > "$OUT/keystore.properties" <<PROP
storeFile=$KEY
storePassword=$PASS
keyAlias=nuklon
keyPassword=$PASS
PROP
chmod 600 "$KEY" "$OUT/keystore.properties"

cat <<INFO

Готово. Ключ: $KEY
Пароли: $OUT/keystore.properties

Что сделать сразу:
1) Скопируйте оба файла на флешку и в менеджер паролей. Это единственная копия.
2) Сборка с этим ключом:
   cp $OUT/keystore.properties android/keystore.properties
   ./tools/build-android.sh assembleRelease
3) В Google Play включите Play App Signing: ключ загрузки можно будет
   заменить по заявке, ключ подписи останется у Google.
4) Отпечаток для магазина и для AUTHORSHIP.md:
   keytool -list -v -keystore $KEY -alias nuklon | grep SHA256

Важно: подпись сменится — пользователи старых APK один раз переустановят
приложение (данные сохранятся, если они в браузере/на сервере).
INFO
