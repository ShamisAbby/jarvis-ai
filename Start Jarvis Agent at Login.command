#!/bin/bash
# Double-click once: the Jarvis Local Agent will then start by itself every time
# you log in to this Mac (no Terminal window needed). Run it again to update.
# To turn it off:  bash agent/install-autostart.sh remove
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
bash agent/install-autostart.sh && echo && echo "  ✓ Done. The agent is running now and will start automatically at login."
TOKEN=$(node -e "process.stdout.write(JSON.parse(require('fs').readFileSync(require('os').homedir()+'/.jarvis-agent/config.json','utf8')).token)" 2>/dev/null)
[ -n "$TOKEN" ] && printf '%s' "$TOKEN" | pbcopy && echo "  ✓ Pairing token copied to the clipboard."
read -r -p "  Press Enter to close"
