#!/usr/bin/env bash
# Start the Jarvis Local Agent automatically when you log in (macOS LaunchAgent).
#   bash agent/install-autostart.sh          install
#   bash agent/install-autostart.sh remove   uninstall
set -euo pipefail
LABEL=com.shamisaziz.jarvis-agent
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
DIR="$(cd "$(dirname "$0")" && pwd)"
NODE="$(command -v node || true)"
if [ "${1:-}" = remove ]; then
  launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
  rm -f "$PLIST"; echo "Autostart removed."; exit 0
fi
[ -n "$NODE" ] || { echo "Install Node.js 20+ first."; exit 1; }
(cd "$DIR" && [ -d node_modules ] || npm install --omit=optional)
mkdir -p "$HOME/Library/LaunchAgents" "$HOME/.jarvis-agent"
cat > "$PLIST" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>$NODE</string><string>$DIR/src/server.mjs</string></array>
  <key>WorkingDirectory</key><string>$DIR</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$HOME/.jarvis-agent/agent.log</string>
  <key>StandardErrorPath</key><string>$HOME/.jarvis-agent/agent.log</string>
</dict></plist>
PL
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
# stop an agent started by hand, so the login item can take the port
for pid in $(lsof -ti tcp:8787 2>/dev/null); do
  ps -o command= -p "$pid" | grep -q "src/server.mjs" && kill "$pid" 2>/dev/null
done
sleep 1
launchctl bootstrap "gui/$(id -u)" "$PLIST"
sleep 1
echo "Jarvis Agent will now start at login. Pairing token:"
node -e "console.log(JSON.parse(require('fs').readFileSync(process.env.HOME+'/.jarvis-agent/config.json','utf8')).token)"
