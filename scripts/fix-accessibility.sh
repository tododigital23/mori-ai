#!/usr/bin/env bash
# Reset stale Accessibility grants after rebuilds, then open Settings.
set -euo pipefail
BUNDLE="com.mori.ai"
APP="/Applications/MORI AI.app"

echo "Cerrando MORI AI…"
pkill -f "MORI AI" 2>/dev/null || true
pkill -f "mori-ai" 2>/dev/null || true
sleep 1

echo "Reseteando Accesibilidad para $BUNDLE…"
tccutil reset Accessibility "$BUNDLE" 2>/dev/null || \
  echo "(tccutil no pudo resetear solo este bundle — quita MORI AI a mano de la lista)"

# Also reset Automation so System Events / Telegram prompts cleanly
tccutil reset AppleEvents "$BUNDLE" 2>/dev/null || true

echo "Abriendo Ajustes → Accesibilidad…"
open "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"

cat <<'EOF'

HAZ ESTO UNA VEZ:
1. En Accesibilidad, QUITA todas las entradas "MORI AI" (botón −).
2. Pulsa + y elige /Applications/MORI AI.app
3. Activa el interruptor (azul).
4. También en Automatización: MORI AI → System Events + Telegram + Safari ON.
5. Vuelve aquí y pulsa Enter para reabrir MORI.

EOF
read -r _

if [[ -d "$APP" ]]; then
  open "$APP"
  echo "MORI AI abierta. Prueba: «escribe hola en telegram»."
else
  echo "No está en $APP — ejecuta npm run install:macos primero."
fi
