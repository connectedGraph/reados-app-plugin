#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

echo "[reados-app-plugin] Installing dependencies..."
npm install --no-audit --no-fund

echo "[reados-app-plugin] Typechecking and building extension bundle..."
npm run typecheck
npm run build

echo ""
echo "Build ready:"
echo "  1. Chrome MV3 Extension: $(pwd)/dist"
echo "  2. Tampermonkey Userscript + Landing Page: $(pwd)/dist-landing"
echo "     Local preview: python3 -m http.server 4173 -d $(pwd)/dist-landing"
