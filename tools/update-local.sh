#!/bin/zsh
# Developer update on this Mac: builds the English DMG, signs the app and the server with your Apple Development certificate (so macOS keeps
# the Accessibility switch of claude-safari-server across updates), replaces the server file atomically (running servers start the new file by
# themselves within seconds when idle: no Claude Desktop restart), installs the app and restarts Safari (loads the new extension).
# Usage: tools/update-local.sh [--no-build]
set -euo pipefail
cd "$(dirname "$0")/.."
[ "${1:-}" = "--no-build" ] || zsh tools/build_release.sh en >/dev/null
T="$(mktemp -d)"; trap 'hdiutil detach "$T/mnt" >/dev/null 2>&1 || true; rm -rf "$T"' EXIT
mkdir "$T/mnt"; hdiutil attach -nobrowse -readonly -mountpoint "$T/mnt" dist/Claude-in-Safari-en.dmg >/dev/null
cp -R "$T/mnt/Claude in Safari.app" "$T/mnt/Claude Safari Server" "$T/"
hdiutil detach "$T/mnt" >/dev/null
bash tools/sign-app.command --app "$T/Claude in Safari.app" >/dev/null 2>&1
ID="$(security find-identity -v -p codesigning | grep "Apple Development" | head -1 | awk '{print $2}')"
# The server lives in a small app bundle with the Claude in Safari icon, so Accessibility and other system lists show that icon.
# The old path stays as a link to the binary inside it (Claude Desktop's config keeps working).
B="$T/Claude Safari Server.app"; mkdir -p "$B/Contents/MacOS" "$B/Contents/Resources"
cp "$T/Claude Safari Server/claude-safari-server" "$B/Contents/MacOS/"
cp "$T/Claude in Safari.app/Contents/Resources/AppIcon.icns" "$B/Contents/Resources/"
cat > "$B/Contents/Info.plist" <<P
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>local.claudeinsafari.server</string>
<key>CFBundleName</key><string>Claude Safari Server</string>
<key>CFBundleExecutable</key><string>claude-safari-server</string>
<key>CFBundleIconFile</key><string>AppIcon</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>1.2.1</string>
<key>LSUIElement</key><true/>
</dict></plist>
P
[ -n "$ID" ] && codesign --force -s "$ID" -i local.claudeinsafari.server "$B/Contents/MacOS/claude-safari-server" && codesign --force -s "$ID" "$B"
codesign --verify --deep --strict "$T/Claude in Safari.app"
D="/Users/Shared/Claude Safari Server"; mkdir -p "$D"; NEW="$D/Claude Safari Server.app"
[ -f "$D/claude-safari-server" ] && [ ! -L "$D/claude-safari-server" ] && cp "$D/claude-safari-server" "$D/claude-safari-server.bak"
if [ -d "$NEW" ]; then # update in place, the binary atomically (running servers start the new file by themselves)
  cp "$B/Contents/MacOS/claude-safari-server" "$NEW/Contents/MacOS/claude-safari-server.new" && mv -f "$NEW/Contents/MacOS/claude-safari-server.new" "$NEW/Contents/MacOS/claude-safari-server"
  cp "$B/Contents/Info.plist" "$NEW/Contents/Info.plist"; [ -n "$ID" ] && codesign --force -s "$ID" "$NEW"
else cp -R "$B" "$NEW"; fi
ln -sfn "Claude Safari Server.app/Contents/MacOS/claude-safari-server" "$D/claude-safari-server.link" && mv -f "$D/claude-safari-server.link" "$D/claude-safari-server"
rm -rf "/Applications/Claude in Safari.app"; cp -R "$T/Claude in Safari.app" /Applications/
osascript -e 'tell application "Safari" to quit' || true
for i in $(seq 1 20); do pgrep -x Safari >/dev/null || break; sleep 1; done
open "/Applications/Claude in Safari.app"; sleep 4; open -a Safari
echo "updated"
