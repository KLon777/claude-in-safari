Claude in Safari (unofficial) - https://github.com/KLon777/claude-in-safari

1. Double-click "Sign with my certificate" (right-click > Open if macOS blocks it). The wizard copies the app to
   Applications (the server for Claude is inside it), guides you through getting a free Apple Development certificate
   (needs Xcode + your Apple ID), signs everything (Accessibility survives updates) and checks the result. Alternatively use Safari > Develop > Allow Unsigned Extensions
   (repeat after each Safari restart) - see the README.
2. Safari > Settings > Extensions: enable Claude in Safari, allow all websites.
3. The wizard adds the server inside the app to Claude Desktop's config by itself.
   Without the wizard: drag the app to Applications, then run in Terminal:
   "/Applications/Claude in Safari.app/Contents/Helpers/Claude Safari Server.app/Contents/MacOS/claude-safari-server" --install
4. Restart Claude Desktop (once; later updates need no restart).

Full guide with screenshots: README.md in the repository.
