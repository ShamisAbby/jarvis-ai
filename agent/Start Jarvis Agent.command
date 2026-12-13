#!/bin/bash
# Double-click to start the Jarvis Local Agent (macOS). Close the window to stop it.
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null; then
  echo "Node.js 20+ is required: https://nodejs.org"; read -r -p "Press Enter to close"; exit 1
fi
[ -d node_modules ] || npm install --omit=optional
# Stop an older agent still holding the port (only if it is ours).
for pid in $(lsof -ti tcp:8787 2>/dev/null); do
  ps -o command= -p "$pid" | grep -q "jarvis-ai/agent\|src/server.mjs" && kill "$pid"
done
exec node src/server.mjs
