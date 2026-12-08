#!/usr/bin/env bash
# Sign with a STABLE identity so Accessibility / Automation grants survive rebuilds.
# Ad-hoc ("-") changes CDHash every build → macOS asks again even if the toggle looks ON.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP="${1:-$ROOT/src-tauri/target/release/bundle/macos/MORI AI.app}"
ENTITLEMENTS="$ROOT/src-tauri/entitlements.plist"
ID="com.mori.ai"

if [[ ! -d "$APP" ]]; then
  echo "App not found: $APP" >&2
  exit 1
fi

pick_identity() {
  if [[ -n "${MORI_SIGN_IDENTITY:-}" ]]; then
    echo "$MORI_SIGN_IDENTITY"
    return
  fi
  # Prefer Developer ID (survives rebuilds for TCC). Then Apple Development.
  local id
  id="$(security find-identity -v -p codesigning 2>/dev/null | sed -n 's/.*"\(Developer ID Application: .*\)".*/\1/p' | head -1 || true)"
  if [[ -n "$id" ]]; then
    echo "$id"
    return
  fi
  id="$(security find-identity -v -p codesigning 2>/dev/null | sed -n 's/.*"\(Apple Development: .*\)".*/\1/p' | head -1 || true)"
  if [[ -n "$id" ]]; then
    echo "$id"
    return
  fi
  echo "-"
}

IDENTITY="$(pick_identity)"
echo "Signing with: $IDENTITY"

# Deep sign nested binaries first, then the .app
codesign --force --deep --sign "$IDENTITY" \
  --identifier "$ID" \
  --entitlements "$ENTITLEMENTS" \
  "$APP"

codesign -dv --verbose=2 "$APP" 2>&1 | grep -E 'Identifier=|Signature=|TeamIdentifier=|Authority=' || true
echo "Resigned: $APP ($ID)"

if [[ "$IDENTITY" == "-" ]]; then
  echo "WARNING: ad-hoc signature — Accesibilidad se romperá en el próximo rebuild." >&2
  echo "Instala un certificado Apple Development / Developer ID para fijar el permiso." >&2
fi
