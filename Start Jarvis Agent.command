#!/bin/bash
# ─────────────────────────────────────────────────────────────────────────────
#  J.A.R.V.I.S. — start the Local Agent (macOS)
#  Double-click this file. Keep the window open while you use Jarvis;
#  close it (or press Ctrl-C) to stop the agent.
# ─────────────────────────────────────────────────────────────────────────────
cd "$(dirname "$0")/agent" || { echo "agent folder not found"; read -r -p "Press Enter to close"; exit 1; }
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.nvm/versions/node/$(ls "$HOME/.nvm/versions/node" 2>/dev/null | tail -1)/bin:$PATH"
clear
echo "  J.A.R.V.I.S. Local Agent — starting…"

if ! command -v node >/dev/null 2>&1; then
  echo
  echo "  Node.js is not installed. Opening the download page — install the LTS version, then double-click this file again."
  open "https://nodejs.org/en/download"
  read -r -p "  Press Enter to close"; exit 1
fi

# First run (or after an update): install dependencies.
if [ ! -d node_modules ] || [ package.json -nt node_modules ]; then
  echo "  Installing components (first run only)…"
  npm install --omit=optional --no-fund --no-audit --loglevel=error || { read -r -p "  Install failed. Press Enter to close"; exit 1; }
  touch node_modules
fi

# Stop an older Jarvis agent still holding the port (never touches other programs).
for pid in $(lsof -ti tcp:8787 2>/dev/null); do
  if ps -o command= -p "$pid" | grep -q "src/server.mjs"; then kill "$pid" 2>/dev/null; sleep 1; fi
done
if lsof -ti tcp:8787 >/dev/null 2>&1; then
  echo "  Port 8787 is used by another program:"; lsof -i tcp:8787 | head -3
  read -r -p "  Press Enter to close"; exit 1
fi

# Copy the pairing token to the clipboard and open Jarvis once the agent is up.
(
  for i in $(seq 1 20); do
    if curl -s -o /dev/null http://127.0.0.1:8787/health; then
      node -e "process.stdout.write(JSON.parse(require('fs').readFileSync(require('os').homedir()+'/.jarvis-agent/config.json','utf8')).token)" | pbcopy
      echo "  ✓ Pairing token copied to the clipboard (paste it in Settings → Computer if Jarvis shows 'Not paired')."
      echo
      open "https://jarvis.shamisaziz.com"
      exit 0
    fi
    sleep 0.5
  done
) &

exec node src/server.mjs
