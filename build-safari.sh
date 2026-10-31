#!/bin/zsh
# Packs extension/ into a small macOS app so Safari keeps Arrocco Plus installed permanently.
# Re-run after any change: it updates the installed app in place, so Safari keeps it enabled.
# Needs Xcode (App Store) and, for a permanent install, your Apple ID added in Xcode → Settings → Accounts.
set -e
cd "${0:A:h}"
B=~/Library/Caches/ArroccoPlus-build # outside Desktop: iCloud/Finder re-add metadata that breaks codesign
DEV=/Applications/Xcode.app/Contents/Developer
[[ -d $DEV ]] || { echo "Xcode non trovato in /Applications: installalo dall'App Store."; exit 1; }
export DEVELOPER_DIR=$DEV

rm -rf $B build
xcrun safari-web-extension-converter extension --project-location $B --app-name "Arrocco Plus" \
  --bundle-identifier com.arrocco.plus --macos-only --no-open --no-prompt --copy-resources --force >/dev/null

xattr -cr $B
# the converter names the app "com.arrocco.Arrocco-Plus": the extension id must be prefixed by the app id
sed -i '' 's/"com.arrocco.Arrocco-Plus"/com.arrocco.plus/' "$B/Arrocco Plus/Arrocco Plus.xcodeproj/project.pbxproj"

# Team ID: from the "Apple Development" certificate (OU field) or from the account added in Xcode.
TEAM=$(security find-certificate -c "Apple Development" -p 2>/dev/null | openssl x509 -noout -subject 2>/dev/null | sed -n 's/.*OU *= *\([A-Z0-9]*\).*/\1/p')
[[ -n $TEAM ]] || TEAM=$(defaults read com.apple.dt.Xcode IDEProvisioningTeamByIdentifier 2>/dev/null | sed -n 's/.*teamID = \([A-Z0-9]*\);.*/\1/p' | head -1)
if [[ -n $TEAM ]]; then
  SIGN=(DEVELOPMENT_TEAM=$TEAM CODE_SIGN_STYLE=Automatic -allowProvisioningUpdates)
else
  SIGN=(CODE_SIGN_IDENTITY=- CODE_SIGNING_REQUIRED=NO)
  echo "Nessun Apple ID in Xcode: firma locale (Safari chiederà 'Consenti estensioni non firmate')."
fi

# Every build is a new version (marketing = manifest version, build = timestamp) so Safari treats it as an update.
VER=$(python3 -c "import json;print(json.load(open('extension/manifest.json'))['version'])")
xcodebuild -project "$B/Arrocco Plus/Arrocco Plus.xcodeproj" -scheme "Arrocco Plus" -configuration Release \
  -derivedDataPath $B/dd "${SIGN[@]}" MARKETING_VERSION=$VER CURRENT_PROJECT_VERSION=$(date +%Y%m%d%H%M) build | grep -E "BUILD|error:"
NEW="$B/dd/Build/Products/Release/Arrocco Plus.app"
[[ -x "$NEW/Contents/MacOS/Arrocco Plus" ]] || { echo "Build fallita."; exit 1; }

APP="/Applications/Arrocco Plus.app"
LSR=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
# macOS auto-registers the freshly built copy in the cache folder: unregister it, otherwise Safari may load
# the extension from there and lose it (disabled) when the next build wipes the folder.
pluginkit -r "$NEW/Contents/PlugIns/Arrocco Plus Extension.appex" 2>/dev/null || true
$LSR -u "$NEW" 2>/dev/null || true
if [[ -d $APP ]]; then
  # Update in place: the bundle never disappears, so Safari keeps the extension enabled and its site permissions.
  rsync -a --delete "$NEW/" "$APP/"
  $LSR -f "$APP"
  pluginkit -a "$APP/Contents/PlugIns/Arrocco Plus Extension.appex"
  echo "Aggiornata alla v$VER: ricarica le pagine dell'estensione in Safari."
else
  cp -R "$NEW" /Applications/
  $LSR -f "$APP"
  open "$APP"
  echo "Installata: in Safari → Impostazioni → Estensioni attiva Arrocco Plus (solo la prima volta)."
fi
rm -rf "$B/dd/Build/Products" # no stray copy left for macOS to find
