# MORI AI

Asistente inteligente de escritorio para macOS (Tauri 2 + React + TypeScript).

Compañero de trabajo con avatar animado, voz, memoria local, dictado inteligente a Cursor y arquitectura de plugins.

## Requisitos

- macOS 12+
- Node.js 20+
- Rust (rustup)
- Xcode Command Line Tools (`xcode-select --install`)

## Arranque

```bash
cd ~/Dev/mori-ai
npm install
npm run tauri:dev
```

Build de producción:

```bash
npm run tauri:build
```

## Configuración

1. Completa el onboarding (nombre + API key OpenAI-compatible).
2. En **Ajustes del Sistema → Privacidad y seguridad**:
   - **Micrófono**: permite MORI AI (voz / STT).
   - **Accesibilidad**: permite MORI AI (dictado que escribe en Cursor).
3. Opcional: configura la ruta del proyecto abierto en Cursor.

Los ajustes se guardan en el store de la app. El directorio `~/.mori` se crea para datos locales.

## Atajos

| Atajo | Acción |
|-------|--------|
| `⌘⇧D` | Dictado inteligente → escribe en la app enfocada (Cursor) |
| `⌘⇧Space` | Push-to-talk (mantener) |

## Uso rápido

- **Manos libres**: MORI escucha sola (VAD). Habla sin pulsar botones.
- **Chat / voz**: conversación natural con memoria.
- **Clima e info**: pregunta “¿qué tiempo hace hoy?” (pon tu ciudad en Ajustes).
- **Tu voz**: en Ajustes → graba muestra → clona con ElevenLabs.
- **Dictar → Cursor**: `⌘⇧D` o di “dicta…”.
- **Memoria**: di `Recuerda que…` / `Olvida…`

## Arquitectura

```
src/core/ai            Motor LLM + personalidad
src/core/voice         STT / TTS / interrupciones
src/core/memory        SQLite + embeddings
src/core/dictation     Dictado inteligente
src/core/plugins       Host de plugins
src/avatar             Avatar canvas animado
src/ui                 Interfaz futurista
plugins/               cursor (+ stubs github/telegram/docker)
src-tauri/             Overlay, accesibilidad, SQLite, config
```

## Fase 2 (roadmap)

Integraciones reales (GitHub, Telegram, Docker, VPS…), automatizaciones proactivas, skins del avatar, entrenamiento por documentos.

## Notas

- Necesitas una API key con acceso a Chat Completions, Whisper, TTS y Embeddings.
- El dictado usa Accesibilidad + `pbcopy`/`⌘V` en macOS.
- No es invasivo: la escucha continua está **off** por defecto.
