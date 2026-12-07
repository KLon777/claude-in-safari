Claude in Safari (неофициальный) - https://github.com/KLon777/claude-in-safari

1. Дважды щёлкните «Подписать своим сертификатом» (правый клик > Открыть, если macOS блокирует). Мастер копирует
   приложение в «Программы», помогает получить бесплатный сертификат Apple Development (нужны Xcode и ваш Apple ID),
   подписывает приложение и проверяет результат. Вместо этого можно включить Safari > Разработка > Разрешить
   неподписанные расширения (после каждого перезапуска Safari заново) - см. README.
2. Safari > Настройки > Расширения: включите Claude in Safari, разрешите все сайты.
3. Мастер сам копирует «Claude Safari Server» в /Users/Shared и добавляет его в конфиг Claude Desktop.
   Без мастера: скопируйте папку туда вручную (Finder > Переход > Переход к папке, Shift+Cmd+G), затем в Терминале:
   "/Users/Shared/Claude Safari Server/claude-safari-server" --install
4. Перезапустите Claude Desktop.

Полная инструкция со скриншотами: README.ru.md в репозитории.
