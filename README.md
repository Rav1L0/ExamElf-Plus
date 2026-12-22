# ExamElf+ (ExamElf Sync+ & Watch App)

Открытая замена заброшенному **ExamElf Sync** (`su.yardev.examelfsync`) и улучшенное приложение-компаньон для **Xiaomi Smart Band 7 / Amazfit Band 7 (Zepp OS 1.0)**.

## Что внутри

- **`android/` — ExamElf Sync+ (Kotlin + Jetpack Compose, ~1.3 МБ)**
  - Полная совместимость с протоколом `ExamElf`:
    - Онлайн-режим (порт `8081`): `GET /files`, `GET /file/part?name=<имя>&part=<1..N>`
    - Офлайн-выгрузка одной вкладки (порт `8080`)
  - **Массовый импорт** из `.json`, `.zip` (с `.txt` файлами) и отдельных `.txt` — можно открывать прямо из Telegram («Поделиться» / «Открыть с помощью»).
  - Выбор при импорте: **Добавить** или **Заменить всё**.
  - **Естественная сортировка** (`1, 2, …, 10`), поиск, редактор с подсчётом символов и числа частей, настройка размера чанка (`500–4000`, по умолчанию `2000`).
  - Экспорт в `.json` / `.zip` и полноценный Foreground Service с кнопкой «Остановить» в уведомлении.
  - Ставится **рядом** с оригинальным `ExamElf Sync` (`local.examelf.syncplus`).

- **`watch/` — ExamElf+ для часов (Zepp OS 1.0, `device` + `app-side`)**
  - Работает с **ExamElf Sync+** и со старым `ExamElf Sync` (порты `8081` и `8080`).
  - **Таймаут + автоповторы** при загрузке (вместо зависаний и жёлтого экрана).
  - **Локальный кэш в памяти часов (`hmFS`, UTF-8)** — вкладки открываются мгновенно даже без включённого сервера.
  - **Функция «Не гасить экран»** (переключатель в настройках, сбрасывается при выходе из приложения).
  - Настройка размера шрифта (`12–30 px`) и цвета/контраста текста (*Яркий белый*, *Мягкий серый*, *Тёплый жёлтый*, *Тусклый ночной*).
  - Быстрый переход к последней открытой вкладке и разбивка длинного текста на блоки по ~700 символов.

## Установка

Готовые файлы: **[GitHub Releases (v1.0.0)](https://github.com/Rav1L0/ExamElf-Plus/releases/tag/v1.0.0)**

- Android: [`ExamElfSyncPlus-v1.0.0.apk`](https://github.com/Rav1L0/ExamElf-Plus/releases/download/v1.0.0/ExamElfSyncPlus-v1.0.0.apk) (~1.3 МБ)
- Часы (Zepp OS 1.0): [`ExamElfPlus-watch-v1.0.0.zpk`](https://github.com/Rav1L0/ExamElf-Plus/releases/download/v1.0.0/ExamElfPlus-watch-v1.0.0.zpk) (~28 КБ)
- Исходный ZAB-бандл: [`ExamElfPlus-watch-v1.0.0.zab`](https://github.com/Rav1L0/ExamElf-Plus/releases/download/v1.0.0/ExamElfPlus-watch-v1.0.0.zab) (~52 КБ)

### 1. Телефон (Android)
1. Скачайте и установите `ExamElfSyncPlus-v1.0.0.apk`.
2. Если установлен старый `ExamElf Sync`, не включайте серверы в обоих приложениях одновременно (порты `8080`/`8081`).

### 2. Часы (нужен Zepp с режимом разработчика)
> Для работы `app-side` (онлайн-запросы к `127.0.0.1:8081`) требуется **Zepp** с включённым **Developer Mode** (в Zepp Life / Mi Fitness `app-side` не работает).

1. В **Zepp**: `Профиль → [часы] → Настройки разработчика → Сканировать QR`.
2. Отсканируйте этот QR-код (ссылка `zpkd1://github.com/Rav1L0/ExamElf-Plus/releases/download/v1.0.0/ExamElfPlus-watch-v1.0.0.zpk`):

![QR-код для установки ExamElf+ v1.0.0](docs/qr-v1.0.0.png)

> **Примечание:** Zepp требует HTTPS (обычный HTTP не принимает). Если ваша версия Zepp не проходит по 302-редиректу GitHub, скачайте `.zpk` из Releases и раздайте его с любой прямой HTTPS-ссылки (заменив `https://` на `zpkd1://` в QR-коде).

## Формат пакета для массового импорта

Пример лежит в `examples/test_examelf_tabs.json`:

```json
{
  "version": 1,
  "app": "ExamElf Sync+",
  "notes": [
    { "title": "01 Вопрос 1", "content": "Текст ответа..." },
    { "title": "02 Вопрос 2", "content": "Текст ответа..." }
  ]
}
```

Также поддерживаются:
- простой массив `[{"title": "...", "content": "..."}]` (ключи `name`/`text` тоже понимаются);
- словарь `{"Заголовок": "Текст"}`;
- `.zip` архив с `.txt` файлами (UTF-8);
- один или несколько `.txt` файлов.

## Сборка из исходников

### Android
Нужны JDK 17 и Android SDK (API 35, Build-Tools 35.0.0). В `android/local.properties` укажите `sdk.dir=/путь/к/Android/Sdk`:

```bash
gradle -p android assembleRelease --no-daemon
```

APK появится в `android/app/build/outputs/apk/release/app-release.apk`.  
*(В текущей конфигурации релиз подписан debug-ключом — для собственных публичных обновлений лучше настроить свой keystore.)*

### Часы (Zepp OS 1.0)
Нужен Node.js и `@zeppos/zeus-cli`:

```bash
cd watch
zeus build --target band7
python3 patch_zpk.py
```

Готовый `ExamElfPlus-watch.zpk` появится в `watch/dist/`.

## Лицензия

MIT
