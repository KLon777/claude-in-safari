#!/bin/zsh
# Builds dist/Claude-in-Safari.dmg: an ad-hoc signed app (no Apple account needed; users re-sign it with the wizard or allow
# unsigned extensions, see README) with the MCP server (a Swift binary) inside it. One image for every language: the wizard picks
# its language at run time (tools/i18n/<lang>/wizard.json), README.txt holds every language (tools/i18n/<lang>/dmg-readme.txt, English first).
# Usage: tools/build_release.sh
set -euo pipefail
cd "$(dirname "$0")/.."
COMMON="dist/common"
rm -rf dist build-release && mkdir -p "$COMMON"

xcodebuild -project "Claude for Safari/Claude for Safari.xcodeproj" -scheme "Claude for Safari" \
  -configuration Release -destination "platform=macOS" -derivedDataPath build-release \
  CODE_SIGN_IDENTITY="-" CODE_SIGN_STYLE=Manual DEVELOPMENT_TEAM="" build | tail -3

APP="build-release/Build/Products/Release/Claude for Safari.app"
cp -R "$APP" "$COMMON/Claude in Safari.app"

# MCP server: one universal Swift binary, no Node.js needed
for a in arm64 x86_64; do swiftc -O -swift-version 5 -target "$a-apple-macos12.0" -o "build-release/server-$a" swift-server/main.swift swift-server/Tools.swift swift-server/Policy.swift swift-server/Extras.swift swift-server/Update.swift swift-server/Privacy.swift swift-server/Owner.swift swift-server/Status.swift swift-server/Ui.swift swift-server/Journal.swift swift-server/Recorder.swift swift-server/Share.swift swift-server/Windows.swift swift-server/Texts.swift; done
# The server lives inside the app, one app for everything, in a small helper bundle with the Claude in Safari icon (system lists such as
# Accessibility show that icon). Sign from the inside out, ad-hoc: the server binary, the helper bundle, the extension, the app.
AP="$COMMON/Claude in Safari.app"; SB="$AP/Contents/Helpers/Claude Safari Server.app"; mkdir -p "$SB/Contents/MacOS" "$SB/Contents/Resources"
lipo -create build-release/server-arm64 build-release/server-x86_64 -output "$SB/Contents/MacOS/claude-safari-server"
cp "$APP/Contents/Resources/AppIcon.icns" "$SB/Contents/Resources/"
V="$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$APP/Contents/Info.plist")"
cat > "$SB/Contents/Info.plist" <<P
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>local.claudeinsafari.server</string>
<key>CFBundleName</key><string>Claude Safari Server</string>
<key>CFBundleExecutable</key><string>claude-safari-server</string>
<key>CFBundleIconFile</key><string>AppIcon</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>$V</string>
<key>LSUIElement</key><true/>
</dict></plist>
P
codesign --force -s - -i local.claudeinsafari.server "$SB/Contents/MacOS/claude-safari-server"
for A in "$SB" "$AP"/Contents/PlugIns/*.appex "$AP"; do codesign --force -s - --preserve-metadata=entitlements "$A"; done
codesign --verify --deep --strict "$AP"

python3 tools/gen_wizard.py >/dev/null
python3 tools/gen_ext_i18n.py >/dev/null
DMGBUILD="$(command -v dmgbuild || ls -t "$HOME"/Library/Python/*/bin/dmgbuild 2>/dev/null | head -1)"
[ -x "$DMGBUILD" ] || { echo "dmgbuild not found: python3 -m pip install --user dmgbuild" >&2; exit 1; }

STAGE="dist/stage"; RES="dist/dmg-res"; WIZ="Sign with my certificate"
mkdir -p "$STAGE" "$RES"
cp -R "$COMMON/Claude in Safari.app" "$STAGE/"
osacompile -o "$STAGE/$WIZ.app" "build/wizards/sign-wizard.applescript"
# Wizard icon: the applet icon and Assets.car (system scroll) must go, or Finder keeps the default; re-sign afterwards.
W="$STAGE/$WIZ.app"
cp tools/dmg/wizard.icns "$W/Contents/Resources/applet.icns"
/usr/libexec/PlistBuddy -c "Delete :CFBundleIconName" "$W/Contents/Info.plist" 2>/dev/null || true
rm -f "$W/Contents/Resources/Assets.car"
codesign --force -s - "$W"
# One README.txt for all languages, in the order of tools/i18n/_meta.json (English first): tools/i18n/<lang>/dmg-readme.txt
python3 - "$STAGE/README.txt" <<'PY'
import json, os, sys
I = "tools/i18n"; meta = json.load(open(I + "/_meta.json", encoding="utf-8"))
parts = [open(p, encoding="utf-8").read().strip() + "\n" for p in (os.path.join(I, l, "dmg-readme.txt") for l in meta["order"]) if os.path.exists(p)]
open(sys.argv[1], "w", encoding="utf-8").write(("\n" + "-" * 78 + "\n\n").join(parts))
PY
# DMG window with a drawn background (needs: python3 -m pip install --user dmgbuild)
swift tools/dmg/background.swift "$RES" a >/dev/null
tiffutil -cathidpicheck "$RES/background.png" "$RES/background@2x.png" -out "$RES/background.tiff" 2>/dev/null
"$DMGBUILD" -s tools/dmg/settings.py -D stage="$PWD/$STAGE" -D res="$PWD/$RES" -D wizard="$WIZ" "Install Claude in Safari" "dist/Claude-in-Safari.dmg" >/dev/null
rm -rf "$RES" "$STAGE"
rm -rf "$COMMON"
# The built copy must not stay registered with Safari/LaunchServices (it would shadow the installed extension).
LSR=/System/Library/Frameworks/CoreServices.framework/Versions/Current/Frameworks/LaunchServices.framework/Versions/Current/Support/lsregister
B="$PWD/build-release/Build/Products/Release/Claude for Safari.app"
pluginkit -r "$B/Contents/PlugIns/Claude for Safari Extension.appex" 2>/dev/null || true
"$LSR" -u "$B" 2>/dev/null || true
rm -rf build-release
ls -lh dist/*.dmg
