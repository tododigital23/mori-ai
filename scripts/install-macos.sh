#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SRC="$ROOT/src-tauri/target/release/bundle/macos/MORI AI.app"
DEST="/Applications/MORI AI.app"

bash "$ROOT/scripts/resign-macos.sh" "$SRC"
pkill -f "MORI AI" 2>/dev/null || true
rm -rf "$DEST"
cp -R "$SRC" "$DEST"
xattr -cr "$DEST"
bash "$ROOT/scripts/resign-macos.sh" "$DEST"
echo "Installed → $DEST"
codesign -dv --verbose=2 "$DEST" 2>&1 | grep -E 'Identifier=|Signature=|TeamIdentifier=|Authority=' || true
cat <<'EOF'

Si al escribir/leer pide Accesibilidad otra vez:
  npm run fix:ax
(quita MORI AI de la lista, vuelve a añadir /Applications/MORI AI.app, azul ON)

EOF
open "$DEST"
