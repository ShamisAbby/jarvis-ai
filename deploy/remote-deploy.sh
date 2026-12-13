#!/usr/bin/env bash
# Runs ON the Hostinger server (uploaded by the GitHub Actions workflow).
#   remote-deploy.sh deploy   <version>   – unpack, migrate, switch the site to it
#   remote-deploy.sh rollback [version]   – switch back to the previous (or given) release
# Releases live in ~/jarvis-app/releases/<version>; the web root is synced from
# the active release. storage/ (config, uploads, logs) and files we did not
# create (default.php, .well-known) are never touched.
set -euo pipefail
DOCROOT="${JARVIS_DOCROOT:-$HOME/domains/shamisaziz.com/public_html/jarvis-ai}"
APP="$HOME/jarvis-app"
KEEP=5
cmd="${1:-}"; ver="${2:-}"
mkdir -p "$APP/releases" "$APP/incoming" "$DOCROOT"

config_path() {
  if [ -f "$HOME/jarvis-data/config.php" ]; then echo "$HOME/jarvis-data/config.php";
  elif [ -f "$DOCROOT/storage/config.php" ]; then echo "$DOCROOT/storage/config.php"; fi
}

activate() {
  local rel="$APP/releases/$1"
  [ -d "$rel" ] || { echo "No release $1"; exit 1; }
  if command -v rsync >/dev/null 2>&1; then
    rsync -a --delete \
      --filter='P storage/' --filter='P default.php' --filter='P .well-known/' --filter='P .user.ini' --filter='P .git/' --filter='P .gitignore' \
      --exclude='storage/' \
      "$rel/" "$DOCROOT/"
  else
    cp -a "$rel/." "$DOCROOT/"
  fi
  # storage is private: config, uploads, logs, cache
  mkdir -p "$DOCROOT/storage"
  printf 'Require all denied\nDeny from all\n' > "$DOCROOT/storage/.htaccess"
  chmod 750 "$DOCROOT/storage" || true
  cp "$APP/current" "$APP/previous" 2>/dev/null || true
  echo "$1" > "$APP/current"
  echo "Active release: $1"
}

case "$cmd" in
  deploy)
    [ -n "$ver" ] || { echo "version required"; exit 2; }
    rel="$APP/releases/$ver"
    rm -rf "$rel" && mkdir -p "$rel"
    tar -xzf "$APP/incoming/$ver.tar.gz" -C "$rel"
    rm -f "$APP/incoming/$ver.tar.gz"
    find "$rel" -type d -exec chmod 755 {} + ; find "$rel" -type f -exec chmod 644 {} +
    cfg="$(config_path || true)"
    if [ -n "$cfg" ]; then
      JARVIS_CONFIG="$cfg" php "$rel/api/bin/migrate.php"
    else
      echo "WARNING: no config.php yet — the site will show 'not configured' until it exists (see README)."
    fi
    activate "$ver"
    # prune old releases, keep the newest $KEEP plus the active one
    ls -1t "$APP/releases" | tail -n +$((KEEP + 1)) | while read -r old; do
      [ "$old" != "$ver" ] && rm -rf "$APP/releases/$old"
    done
    ;;
  rollback)
    target="${ver:-$(cat "$APP/previous" 2>/dev/null || true)}"
    [ -n "$target" ] || { echo "No previous release recorded."; exit 1; }
    activate "$target"
    ;;
  *)
    echo "usage: $0 deploy <version> | rollback [version]"; exit 2 ;;
esac
