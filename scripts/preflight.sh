#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "═══ 1/3 TypeScript ═══"
npx tsc --noEmit

echo "═══ 2/3 Command / voice smoke ═══"
npx --yes tsx scripts/preflight-checks.ts

echo "═══ 3/3 Rust check ═══"
cd src-tauri
CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$ROOT/src-tauri/target}" cargo check

echo ""
echo "ALL PREFLIGHT CHECKS PASSED"
