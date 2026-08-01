#!/usr/bin/env python3
"""Local voice clone TTS using Coqui XTTS + reference wav. No cloud API."""
from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path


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
    import numpy as np
    import soundfile as sf
    import torch
    import torchaudio

    def load_sf(path, *args, **kwargs):  # noqa: ANN001, ARG001
        p = str(path)
        wav = Path(p)
        if wav.suffix.lower() == ".mp3":
            alt = wav.with_suffix(".wav")
            if alt.exists():
                p = str(alt)
        data, sr = sf.read(p, always_2d=True)
        mono = data.mean(axis=1).astype(np.float32)
        return torch.from_numpy(mono).unsqueeze(0), int(sr)

    torchaudio.load = load_sf  # type: ignore[assignment]


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--text", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--speaker", required=True, help="Reference wav/mp3 path")
    parser.add_argument("--language", default="es")
    args = parser.parse_args()

    text = args.text.strip()
    if not text:
        print("empty text", file=sys.stderr)
        return 1

    os.environ["COQUI_TOS_AGREED"] = "1"
    patch_transformers()
    patch_torchaudio_load()
    from TTS.api import TTS

    tts = TTS("tts_models/multilingual/multi-dataset/xtts_v2")
    tts.tts_to_file(
        text=text[:800],
        file_path=args.out,
        speaker_wav=args.speaker,
        language=args.language,
    )
    print(args.out)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
