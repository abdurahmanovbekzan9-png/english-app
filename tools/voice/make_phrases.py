#!/usr/bin/env python3
"""Озвучка предложений для упражнения «Понять на слух».

  audio/s/<код>.mp3    одно предложение; код считает phCode() в index.html

Список предложений собирает phrases.js из index.html (FALLBACK, SENT) и topics.js.
Записывает только то, чего ещё нет. Модель и установка — как в make_audio.py.

Запуск из корня репозитория:
  python tools/voice/make_phrases.py --models <папка с моделью>
"""
import argparse, json, multiprocessing, os, subprocess
from pathlib import Path

import numpy as np

import make_audio as m

OUT = m.ROOT / "audio" / "s"


def phrase(job):
    code, text, a = job
    path = OUT / f"{code}.mp3"
    tmp = path.with_suffix(".part.mp3")
    audio, rate = m.K.create(m.sounds(m.K, text), voice=a.voice, speed=a.speed, is_phonemes=True, sentence_pause=0)
    loud = np.abs(audio) > 0.02
    rms = float(np.sqrt(np.mean(audio[loud] ** 2))) if loud.any() else 1.0
    audio = audio * min(0.13 / rms, 0.8 / max(float(np.abs(audio).max()), 1e-6))
    edge = np.zeros(int(rate * 0.08), dtype=audio.dtype)
    m.mp3(np.concatenate([edge, audio, edge]).astype(np.float32), rate, tmp, "40k")
    tmp.replace(path)
    return code


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--models", type=Path, required=True)
    ap.add_argument("--voice", default="af_heart")
    ap.add_argument("--speed", type=float, default=0.88)
    ap.add_argument("--jobs", type=int, default=os.cpu_count())
    a = ap.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    todo = json.loads(subprocess.check_output(["node", str(Path(__file__).with_name("phrases.js"))]))
    m.load_model(a.models)  # готовит модель один раз, до запуска потоков
    jobs = [(c, t, a) for c, t in todo.items() if not (OUT / f"{c}.mp3").exists()]
    with multiprocessing.get_context("spawn").Pool(a.jobs, m.start, (a.models,)) as pool:
        for n, _ in enumerate(pool.imap_unordered(phrase, jobs), 1):
            if n % 50 == 0:
                print(f"{n}/{len(jobs)}", flush=True)
    for f in OUT.glob("*.mp3"):
        if f.stem not in todo:
            f.unlink()
    print("готово:", len(list(OUT.glob("*.mp3"))))


if __name__ == "__main__":
    main()
