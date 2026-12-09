Claude in Safari (неофициальный) - https://github.com/KLon777/claude-in-safari

1. Дважды щёлкните «Sign with my certificate» (правый клик > Открыть, если macOS блокирует). Мастер копирует
   приложение в «Программы» (сервер для Claude внутри него), помогает получить бесплатный сертификат Apple Development
   (нужны Xcode и ваш Apple ID), подписывает всё (Универсальный доступ переживает обновления) и проверяет результат. Вместо этого можно включить Safari > Разработка > Разрешить
   неподписанные расширения (после каждого перезапуска Safari заново) - см. README.
2. Safari > Настройки > Расширения: включите Claude in Safari, разрешите все сайты.
3. Мастер сам добавляет сервер из приложения в конфиг Claude Desktop.
   Без мастера: перетащите приложение в «Программы», затем в Терминале:
   "/Applications/Claude in Safari.app/Contents/Helpers/Claude Safari Server.app/Contents/MacOS/claude-safari-server" --install
4. Перезапустите Claude Desktop (один раз; после обновлений перезапуск не нужен).

Полная инструкция со скриншотами: README.ru.md в репозитории.
