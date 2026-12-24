#!/usr/bin/env python3
"""Озвучка книг: читает books.js и записывает главы и отдельные слова в папку audio/.

  audio/<книга>-<номер главы с нуля>.mp3   вся глава одним файлом
  audio/w/<слово>.mp3                      слово отдельно (при нажатии на слово)
  audio/index.js                           window.AUDIO: время начала каждого слова

Перезаписывает только то, что изменилось (текст, голос или скорость).

Запуск из корня репозитория (нужны ffmpeg и node):
  pip install kokoro-onnx soundfile onnx
  python tools/voice/make_audio.py --models <папка с моделью> [--voice af_heart] [--speed 0.88]
Модель (Kokoro, лицензия Apache 2.0): файлы kokoro-v1.0.onnx и voices-v1.0.bin из
  https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0
"""
import argparse, difflib, hashlib, json, re, subprocess, tempfile
from pathlib import Path

import numpy as np
import onnx
import soundfile as sf
from kokoro_onnx import Kokoro

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "audio"
WORD = re.compile(r"[A-Za-z']+")  # то же правило, что в wrapW() в index.html
GAP = 0.6  # пауза между абзацами, секунды
LANG = "en-us"


def load_model(folder):
    """Добавляет к модели выход с длительностями: по ним подсвечиваются слова."""
    timed = folder / "kokoro-timed.onnx"
    if not timed.exists():
        m = onnx.load(folder / "kokoro-v1.0.onnx")
        m.graph.node.append(onnx.helper.make_node(
            "Cast", ["/encoder/Clip_output_0"], ["duration"], to=onnx.TensorProto.INT64))
        m.graph.output.append(onnx.helper.make_tensor_value_info(
            "duration", onnx.TensorProto.INT64, None))
        onnx.save(m, timed)
    k = Kokoro(str(timed), str(folder / "voices-v1.0.bin"))
    assert k.has_timings
    return k


def word_starts(k, text, spoken, total):
    """Время начала каждого слова абзаца (в секундах)."""
    said = "".join(t.phoneme for t in spoken)
    begin = [t.start for t in spoken]
    tokens = list(re.finditer(r"\S+", text))
    ref, at = "", []
    for m in tokens:
        at.append(len(ref))
        ref += " ".join(k.tokenizer.phonemize(m.group(), LANG).split()) + " "
    pos = {}
    for a, b, n in difflib.SequenceMatcher(None, ref, said, autojunk=False).get_matching_blocks():
        for i in range(n):
            if ref[a + i] != " ":
                pos[a + i] = b + i
    starts, last = [], 0.0
    for j, m in enumerate(tokens):
        end = at[j + 1] if j + 1 < len(at) else len(ref)
        hit = next((pos[i] for i in range(at[j], end) if i in pos), None)
        last = max(last, begin[hit]) if hit is not None else last
        starts.append(last)
    out = []
    for j, m in enumerate(tokens):
        stop = starts[j + 1] if j + 1 < len(starts) else total
        for w in WORD.finditer(m.group()):
            out.append(starts[j] + (stop - starts[j]) * w.start() / len(m.group()))
    return out


def mp3(audio, rate, path, bitrate, filters=None):
    with tempfile.NamedTemporaryFile(suffix=".wav") as tmp:
        sf.write(tmp.name, audio, rate)
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", tmp.name,
                        *(["-af", filters] if filters else []),
                        "-ar", "24000", "-ac", "1", "-b:a", bitrate, str(path)], check=True)


def chapter(k, paragraphs, a, path):
    parts, marks, offset, rate = [], [], 0.0, 24000
    for p in paragraphs:
        audio, rate, spoken = k.create_timed(
            p, voice=a.voice, speed=a.speed, lang=LANG, sentence_pause=0, clause_pause=0)
        length = len(audio) / rate
        marks.append([round((offset + t) * 100) for t in word_starts(k, p, spoken, length)])
        parts += [audio, np.zeros(int(rate * GAP), dtype=audio.dtype)]
        offset += len(audio) / rate + int(rate * GAP) / rate
    mp3(np.concatenate(parts), rate, path, "48k", "loudnorm=I=-18:TP=-2")
    return marks


def word(k, w, a, path):
    text = {"i": "I"}.get(w, w)
    audio, rate = k.create(text + ".", voice=a.voice, speed=a.speed, lang=LANG, sentence_pause=0)
    loud = np.abs(audio) > 0.02
    rms = float(np.sqrt(np.mean(audio[loud] ** 2))) if loud.any() else 1.0
    audio = audio * min(0.13 / rms, 0.8 / max(float(np.abs(audio).max()), 1e-6))
    edge = np.zeros(int(rate * 0.05), dtype=audio.dtype)
    mp3(np.concatenate([edge, audio, edge]).astype(np.float32), rate, path, "48k")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--models", type=Path, required=True)
    ap.add_argument("--voice", default="af_heart")
    ap.add_argument("--speed", type=float, default=0.88)
    a = ap.parse_args()
    k = load_model(a.models)
    (OUT / "w").mkdir(parents=True, exist_ok=True)

    js = ("global.window={};require(process.argv[1]);"
          "process.stdout.write(JSON.stringify(window.BOOKS))")
    books = json.loads(subprocess.check_output(["node", "-e", js, str(ROOT / "books.js")]))
    index = OUT / "index.js"
    old = json.loads(index.read_text().split("=", 1)[1].rstrip(";\n")) if index.exists() else {}
    voice = f"{a.voice}@{a.speed}"
    same = old.get("voice") == voice

    ch, words = {}, set()
    for b in books:
        for c, C in enumerate(b["ch"]):
            key = f"{b['id']}-{c}"
            h = hashlib.sha1((voice + "\n".join(C["p"])).encode()).hexdigest()[:8]
            path = OUT / f"{key}.mp3"
            words.update(w.lower() for p in C["p"] for w in WORD.findall(p) if w.strip("'"))
            was = old.get("ch", {}).get(key)
            if was and was["h"] == h and path.exists():
                ch[key] = was
                continue
            ch[key] = {"h": h, "p": chapter(k, C["p"], a, path)}
            print("глава", key, flush=True)
    for w in sorted(words):
        path = OUT / "w" / f"{w}.mp3"
        if not (same and path.exists()):
            word(k, w, a, path)
    for f in OUT.glob("*.mp3"):
        if f.stem not in ch:
            f.unlink()
    for f in (OUT / "w").glob("*.mp3"):
        if f.stem not in words:
            f.unlink()

    data = {"voice": voice, "ch": ch, "w": " ".join(sorted(words))}
    index.write_text("window.AUDIO=" + json.dumps(data, separators=(",", ":")) + ";\n")
    print(len(ch), "глав,", len(words), "слов")


if __name__ == "__main__":
    main()
