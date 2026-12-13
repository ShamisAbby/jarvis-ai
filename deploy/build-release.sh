#!/usr/bin/env bash
# Assemble the production release in ./release (used by CI; also works locally).
# Requires: web/dist already built.
set -euo pipefail
cd "$(dirname "$0")/.."
VERSION="${1:-$(git rev-parse --short HEAD 2>/dev/null || echo dev)}"
rm -rf release && mkdir -p release/api
test -f web/dist/index.html || { echo "web/dist missing: run (cd web && npm ci && npm run build)"; exit 1; }
cp -R web/dist/. release/
cp -R api/src api/migrations api/bin release/api/
cp api/index.php api/routes.php api/.htaccess release/api/
cp deploy/htaccess-root release/.htaccess
# hashed build assets never change: cache them for a year
printf '<IfModule mod_headers.c>\n  Header set Cache-Control "public, max-age=31536000, immutable"\n</IfModule>\n' > release/assets/.htaccess
echo "$VERSION" > release/VERSION
# Nothing secret or dev-only may ship.
find release -name '*.local.php' -delete
test ! -e release/api/config.local.php
test ! -e release/storage
echo "Release $VERSION assembled: $(find release -type f | wc -l) files"
