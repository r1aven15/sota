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

## Коды доступа и модерация Плеяды (01.12.2026)

Закрытый пилот для детей: вход в Плеяду по коду, удаление сообщений — только у хозяина.

**Сервер** (`server/server.js`), всё через переменные окружения, в коде кодов нет:
- `JOIN_CODE` — код входа. Пусто → гейт выключен (как раньше, открыто всем). Если задан: `POST /api/join` без верного кода → 403; `GET /api/apps`, `GET /api/chat/*`, `GET /api/feedback` без токена → 401; `/api/health` отдаёт `gate:true`.
- `ADMIN_CODE` — код хозяина. `POST /api/admin {code}` помечает текущего пользователя `admin:true` (хранится в `db.users[token].admin`), `/api/me` возвращает `admin`.
- Удаление (только `admin`): `DELETE /api/chat/(lobby|help)/:id`, `DELETE /api/apps/:id/comments/:cid`, `DELETE /api/apps/:id`, `DELETE /api/feedback/:id`. Каждое шлёт событие в SSE: `chat-delete`, `comment-delete`, `app-delete` — у всех открытых клиентов сообщение исчезает сразу.
- Коды сравниваются без пробелов и регистра (`normCode`), ограничение частоты — `allow()`.

**Клиент** (`hub.html`):
- В окне входа поле «Код доступа» (рядом с именем), ошибка показывается тостом: «Код не подходит. Спроси код у учителя».
- Профиль → «Ввести код хозяина» → режим хозяина: у каждого сообщения и комментария появляется 🗑.
- При `gate:true` и без входа страница сама открывает окно входа; после входа перезагружается.

**Проверено** (Playwright, два контекста): вход без кода/с неверным кодом отклоняется; с верным — пускает; у хозяина 3 кнопки 🗑, у ребёнка 0; удаление у хозяина сразу исчезает у ребёнка и не возвращается после перезагрузки; `DELETE` от ребёнка → 403.

**Включение на Railway:** Variables → `JOIN_CODE` (детям, простой) и `ADMIN_CODE` (себе, не давать). Пока переменные не заданы, поведение прежнее — открыто.
