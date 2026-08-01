#!/usr/bin/env python3
"""Local TTS via edge-tts — natural Spanish neural voice, clearer & louder."""
from __future__ import annotations

import argparse
import asyncio
import sys


async def synthesize(text: str, out: str, voice: str, rate: str, volume: str, pitch: str) -> None:
    import edge_tts

    communicate = edge_tts.Communicate(
        text,
        voice,
        rate=rate,
        volume=volume,
        pitch=pitch,
    )
    await communicate.save(out)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--text", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--voice", default="es-ES-XimenaNeural")
    parser.add_argument("--rate", default="-10%")
    parser.add_argument("--volume", default="+15%")
    parser.add_argument("--pitch", default="+0Hz")
    args = parser.parse_args()
    text = args.text.strip()
    if not text:
        print("empty text", file=sys.stderr)
        return 1
    text = text.replace("...", "…").replace("  ", " ").strip()

    # Fallback voices if the requested one fails on this edge-tts build
    voices = [args.voice, "es-ES-XimenaNeural", "es-ES-ElviraNeural", "es-MX-DaliaNeural"]
    seen: set[str] = set()
    last_err = ""
    for voice in voices:
        if voice in seen:
            continue
        seen.add(voice)
        try:
            asyncio.run(
                synthesize(text[:4500], args.out, voice, args.rate, args.volume, args.pitch)
            )
            print(args.out)
            return 0
        except Exception as exc:  # noqa: BLE001
            last_err = str(exc)
            continue

    print(last_err or "tts failed", file=sys.stderr)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
