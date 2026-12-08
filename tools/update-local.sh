#!/bin/zsh
# Developer update on this Mac: builds the English DMG, signs the app (the server is inside it) with your Apple Development certificate (so macOS keeps
# the Accessibility switch of claude-safari-server across updates), installs the app and restarts Safari (loads the new extension).
# Usage: tools/update-local.sh [--no-build]
set -euo pipefail
cd "$(dirname "$0")/.."
[ "${1:-}" = "--no-build" ] || zsh tools/build_release.sh en >/dev/null
T="$(mktemp -d)"; trap 'hdiutil detach "$T/mnt" >/dev/null 2>&1 || true; rm -rf "$T"' EXIT
mkdir "$T/mnt"; hdiutil attach -nobrowse -readonly -mountpoint "$T/mnt" dist/Claude-in-Safari-en.dmg >/dev/null
cp -R "$T/mnt/Claude in Safari.app" "$T/"
hdiutil detach "$T/mnt" >/dev/null
bash tools/sign-app.command --app "$T/Claude in Safari.app" >/dev/null 2>&1
codesign --verify --deep --strict "$T/Claude in Safari.app"
rm -rf "/Applications/Claude in Safari.app"; cp -R "$T/Claude in Safari.app" /Applications/
"/Applications/Claude in Safari.app/Contents/Helpers/Claude Safari Server.app/Contents/MacOS/claude-safari-server" --install >/dev/null # Claude Desktop config points into the app
osascript -e 'tell application "Safari" to quit' || true
for i in $(seq 1 20); do pgrep -x Safari >/dev/null || break; sleep 1; done
open "/Applications/Claude in Safari.app"; sleep 4; open -a Safari
echo "updated"
