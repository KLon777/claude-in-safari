<div align="center">

<img src="docs/icon.png" width="120" alt="Claude in Safari">

# Claude in Safari

**Claude работает в вашем настоящем Safari: те же вкладки, те же входы, под защитой Touch ID и маскирования данных.**

[🇬🇧 English](README.md) · 🇷🇺 Русский

</div>

> ⚠️ Неофициальный проект, не связан с Anthropic. «Claude» — торговая марка Anthropic.

Расширение Safari и локальный MCP-сервер. Claude видит вкладки, читает страницы, кликает, вводит текст, делает скриншоты и выполняет JavaScript в том Safari, где вы уже залогинены. Без отдельного браузера и повторных входов.

![Claude читает страницу в Safari](docs/screenshot-viewport.jpg)

## Чем отличается

- **Настоящий Safari.** Ваши вкладки и сессии; всё остаётся на `127.0.0.1`.
- **Touch ID на страже важного.** Ввод в поля паролей, карт и кодов и клики по оплате, заказу, переводу и удалению требуют вашего отпечатка. Нет ответа — значит нет, кто бы ни просил: чат, страница или ролик. Свой пароль можно ввести самому, Claude его не увидит.
- **Личные данные маскируются на вашем Mac.** На выбранных сайтах e-mail, телефоны, карты, IBAN, адреса и имена скрываются в тексте и закрашиваются на скриншотах до того, как их увидит Claude. Пароли скрыты всегда.
- **Управление на странице.** Отсчёт 5 секунд, Пауза и Стоп, popup на панели инструментов с настройками и журналом действий.
- **Запись сессии как инструкция.** Один MP4 на задачу: подпись к каждому шагу и шаги внутри файла. Отправьте его, другой агент повторит шаги через `safari_guide`.

Инструменты: вкладки, чтение страниц (`safari_read_page`, `safari_snapshot`, `safari_reader`), клики и ввод, скриншоты, OCR, консоль и сеть, JavaScript, файлы, cookies, PDF. Полный список: спросите Claude или см. `swift-server/Tools.swift`.

## Установка (5–10 минут)

Нужны macOS с Safari 16.4+, Claude Desktop и бесплатный Apple ID.

1. Скачайте `Claude-in-Safari-ru.dmg` из [Releases](https://github.com/KLon777/claude-in-safari/releases/latest) и откройте.
2. Запустите **Подписать своим сертификатом**. Мастер скопирует приложение и сервер, проведёт через получение бесплатного сертификата Apple Development и подпишет приложение.
   Xcode нужен только ради сертификата (раз в год, он действует 365 дней); потом его можно удалить.

   ![Мастер](docs/install/04-wizard-cert.png)
3. Откройте приложение, затем Safari → Настройки → Расширения → включите **Claude in Safari** и разрешите все сайты.

   ![Расширения Safari](docs/install/09-safari-extension.png)
4. Полностью перезапустите Claude Desktop (⌘Q). Мастер уже добавил сервер в его конфиг.

Проверка: «Открой example.com в Safari и скажи заголовок страницы».

Без сертификата, для быстрой пробы: `xattr -cr` для приложения, `claude-safari-server --install`, затем Safari → Разработка → Разрешить неподписанные расширения (после каждого перезапуска Safari заново). Из исходников: `swiftc -O -swift-version 5 -o claude-safari-server swift-server/*.swift`, Team ID в `.team`, затем `./rebuild.sh`.

Чтобы Claude не уходил в Chrome, выключите Claude in Chrome и добавьте в предпочтения: «Для любых задач в браузере используй MCP-сервер Claude in Safari (инструменты safari_*), никогда Chrome».

## Быстрый старт

- Просите Claude как обычно; перед началом плашка на странице отсчитывает 5 секунд (Enter — начать, Пробел — пауза, Esc — стоп).
- Popup на панели инструментов: включайте Touch ID, маскирование и запись, смотрите журнал и записи.
- `claude-safari-server --pause` останавливает Claude везде до `--resume`.

## Безопасность

Сайты и посторонние программы отклоняются (проверка Origin + токен в `~/.claude-in-safari/token`). Правила лежат в `~/.claude-in-safari/policy.json` и действуют сразу:

```json
{
  "blocked": ["bank.example"],
  "confirm": ["mail.example.com"],
  "redact": ["crm.example.com"],
  "touchID": true
}
```

- `blocked`: ни один инструмент на этих сайтах не работает (поддомены тоже); `confirm`: спрашивать перед действием; `redact`: маскировать личные данные (`"*"` — все сайты). Банки и админки — в `blocked`.
- `confirmFields` и `confirmMoney` (Touch ID для секретов и платежей) включены по умолчанию.
- Каждый вызов пишется в `~/.claude-in-safari/journal.jsonl` без набранного текста; записи хранятся 30 дней.
- Политика не защищает от prompt injection на разрешённых сайтах; для важных аккаунтов используйте `blocked` или `confirm`.

Проверить файл: `claude-safari-server --policy`. Опробовать фильтр: `echo "ivan@example.com" | claude-safari-server --redact`.

## Обновления

Сервер раз в день проверяет GitHub и один раз сообщает Claude о новом релизе (`CIS_NO_UPDATE_CHECK=1` отключает).

## Ограничения

Клики и ввод синтетические (`isTrusted=false`); на страницах со строгим CSP `safari_eval_page` отказывает; закрытые shadow root недоступны.

## Ссылки

[Changelog](CHANGELOG.md) · [Сайт](https://klon777.github.io/claude-in-safari/ru/) · [Releases](https://github.com/KLon777/claude-in-safari/releases) · Тесты: `python3 tools/policy_test.py <сервер>`
