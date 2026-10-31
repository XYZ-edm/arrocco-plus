#!/bin/zsh
# Installs (or updates) the clone's learning helper: copies the scripts out of ~/Desktop (login agents can't read it
# without a privacy prompt), seeds the current clone on first install and (re)starts the login agent on port 11436.
# Usage: clone/install_helper.sh <chess.com username>
set -e
cd "${0:A:h}"
U=${1:l}; [[ -n $U ]] || { echo "uso: $0 <username>"; exit 1; }
S=~/Library/Application\ Support/ArroccoPlus
mkdir -p "$S/bin/models" "$S/bin/data"
cp helper.py train_clone.py export_clone.py "$S/bin/"
[[ -f "$S/bin/models/$U.pt" ]] || cp "models/$U.pt" "models/$U.json" "$S/bin/models/" 2>/dev/null || true
[[ -f "$S/bin/data/$U.json" ]] || cp "data/$U.json" "$S/bin/data/" 2>/dev/null || true
if [[ ! -f "$S/$U.int8.bin" && -f ../extension/clone/clone.int8.bin ]]; then
  cp ../extension/clone/clone.int8.bin "$S/$U.int8.bin"
  # mark the bundled clone's data as already seen (ts = training time, last_game = newest game it was trained on)
  python3 - "$S" "$U" <<'EOF'
import json, sys, os
s, u = sys.argv[1], sys.argv[2]
m = json.load(open('../extension/clone/clone.json'))
games = json.load(open(f'data/{u}.json')) if os.path.exists(f'data/{u}.json') else []
m.setdefault('ts', int(os.path.getmtime('../extension/clone/clone.int8.bin')))
m.setdefault('last_game', max((g['end_time'] for g in games), default=0))
m.setdefault('clone_games', 0)
json.dump(m, open(f'{s}/{u}.json', 'w'), indent=1)
EOF
fi
echo "{\"user\": \"$U\"}" > "$S/user.json"

P=~/Library/LaunchAgents/com.arrocco.helper.plist
cat > $P <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<!-- Arrocco Plus: the clone's learning helper (Arrocco_Plus/clone/helper.py), port 11436. -->
<plist version="1.0"><dict>
  <key>Label</key><string>com.arrocco.helper</string>
  <key>ProgramArguments</key><array><string>/usr/bin/python3</string><string>$S/bin/helper.py</string><string>11436</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ProcessType</key><string>Background</string>
  <key>StandardErrorPath</key><string>$S/helper.log</string>
</dict></plist>
EOF
launchctl bootout gui/$(id -u)/com.arrocco.helper 2>/dev/null && sleep 3 || true
launchctl bootstrap gui/$(id -u) $P
echo "Helper attivo su 127.0.0.1:11436 ($S)"
