# AGENTS.md

## Что это
НУКЛОН — одностраничная среда для HTML-приложений (`index.html`, ~175 КБ, без сборки).
Деплой — GitHub Pages из корня репозитория (`main`), workflow `.github/workflows/deploy.yml`.

## Проверка после изменений
```bash
python3 -m http.server 12000   # затем открыть в браузере
```
Проверять: приветствие → «Начать» → плитки на столе, окно приложения, ⛶ полный экран,
язычок ‹ и меню, возврат на стол, темы в настройках.

## Android
```bash
ANDROID_HOME=~/android-sdk JAVA_HOME=/usr/lib/jvm/java-21-openjdk-amd64 \
GRADLE=~/gradle-8.13/bin/gradle ./tools/build-android.sh assembleDebug
```
APK: `android/app/build/outputs/apk/debug/app-debug.apk`.

Скрипты защиты авторства:
```bash
./tools/release-apk.sh v0.2.8-android "Название" "Описание"   # релиз + SHA256SUMS.txt
./tools/provenance.sh                                        # хеши файлов и дата (dist/)
./tools/make-release-keystore.sh                             # настоящий ключ для магазина (вне репо)
```
В каждом APK есть `assets/nuklon/build.json`: коммит, дата сборки, хеши файлов.

Подпись — постоянный тестовый ключ `android/keystore/nuklon-test.jks` (пароль
`nuklon-test-2026`), он в репозитории намеренно. Менять ключ нельзя: иначе новые сборки
не установятся поверх старых. Перед публикацией в Play заменить на release-ключ.

## Публикация APK
`.github/workflows/android.yml` собирает APK вручную (workflow_dispatch) или по тегу
`v*-android` и прикрепляет `nuklon-debug.apk` к релизу. Постоянная ссылка для людей:
`https://github.com/r1aven15/sota/releases/latest/download/nuklon-debug.apk`.

## Память и восстановление
- `HANDOFF.md` — состояние проекта и следующие шаги. Обновлять при заметных изменениях.
- `./tools/session-save.sh` — сохранить историю текущей сессии в ветку `agent-sessions`.
  Запускать в конце сессии и перед долгим перерывом; `--id <conversation>` — для старой сессии.
- `./tools/session-restore.sh` — прочитать HANDOFF и список сессий.
- `./tools/session-save.sh --list` — последние сессии аккаунта (id, дата, проект).
- Ветка `agent-sessions` не деплоится на Pages: там расшифровки переписки.

## Документы
`README.md` — возможности по версиям, `ROADMAP.md` — план запуска, `BUSINESS.md` — экономика,
`NAMES.md` — история названий, `deck.html` — презентация.
