#!/usr/bin/env python3
"""Keep XTTS loaded and synthesize with the user's reference voice over HTTP."""
from __future__ import annotations

import json
import os
import sys
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HOST = "127.0.0.1"
PORT = 8765
MODEL = None
SPEAKER_DEFAULT = str(Path.home() / ".mori" / "voices" / "custom.wav")


def patch_transformers() -> None:
    import torch
    import transformers.pytorch_utils as pu

    if hasattr(pu, "isin_mps_friendly"):
        return

    def isin_mps_friendly(elements, test_elements):
        if elements.is_mps or getattr(test_elements, "is_mps", False):
            return (elements.unsqueeze(-1) == test_elements).any(-1)
        return torch.isin(elements, test_elements)

    pu.isin_mps_friendly = isin_mps_friendly  # type: ignore[attr-defined]


def patch_torchaudio_load() -> None:
    """Avoid torchcodec/FFmpeg — load wav/mp3 via soundfile (+ afconvert wav preferred)."""
    import numpy as np
    import soundfile as sf
    import torch
    import torchaudio

    if getattr(torchaudio.load, "_mori_patched", False):
        return

    def load_sf(path, *args, **kwargs):  # noqa: ANN001, ARG001
        p = str(path)
        # Prefer sibling .wav if mp3 given
        wav = Path(p)
        if wav.suffix.lower() == ".mp3":
            alt = wav.with_suffix(".wav")
            if alt.exists():
                p = str(alt)
        data, sr = sf.read(p, always_2d=True)
        mono = data.mean(axis=1).astype(np.float32)
        return torch.from_numpy(mono).unsqueeze(0), int(sr)

    load_sf._mori_patched = True  # type: ignore[attr-defined]
    torchaudio.load = load_sf  # type: ignore[assignment]


def load_model():
    global MODEL
    if MODEL is not None:
        return MODEL
    os.environ["COQUI_TOS_AGREED"] = "1"
    patch_transformers()
    patch_torchaudio_load()
    from TTS.api import TTS

    print("[mori-tts] loading XTTS…", flush=True)
    MODEL = TTS("tts_models/multilingual/multi-dataset/xtts_v2")
    print("[mori-tts] ready", flush=True)
    return MODEL


def synthesize(text: str, out: str, speaker: str, language: str = "es") -> None:
    patch_torchaudio_load()
    tts = load_model()
    speaker_path = speaker if Path(speaker).exists() else SPEAKER_DEFAULT
    if not Path(speaker_path).exists():
        raise FileNotFoundError(f"No reference voice at {speaker_path}")
    Path(out).parent.mkdir(parents=True, exist_ok=True)
    tts.tts_to_file(
        text=text[:800],
        file_path=out,
        speaker_wav=speaker_path,
        language=language,
    )


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt: str, *args) -> None:
        print(f"[mori-tts] {fmt % args}", flush=True)

    def _json(self, code: int, payload: dict) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:  # noqa: N802
        if self.path.startswith("/health"):
            self._json(200, {"ok": True, "ready": MODEL is not None})
            return
        self._json(404, {"ok": False, "error": "not found"})

    def do_POST(self) -> None:  # noqa: N802
        if self.path != "/speak":
            self._json(404, {"ok": False, "error": "not found"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length)
            data = json.loads(raw.decode("utf-8"))
            text = str(data.get("text", "")).strip()
            out = str(data.get("out", "")).strip()
            speaker = str(data.get("speaker", SPEAKER_DEFAULT)).strip()
            language = str(data.get("language", "es")).strip() or "es"
            if not text or not out:
                self._json(400, {"ok": False, "error": "text and out required"})
                return
            synthesize(text, out, speaker, language)
            self._json(200, {"ok": True, "path": out})
        except Exception as exc:  # noqa: BLE001
            traceback.print_exc()
            self._json(500, {"ok": False, "error": str(exc)})


def main() -> int:
    try:
        load_model()
    except Exception as exc:  # noqa: BLE001
        print(f"[mori-tts] model load failed (will retry on request): {exc}", flush=True)

    server = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"[mori-tts] listening on http://{HOST}:{PORT}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
