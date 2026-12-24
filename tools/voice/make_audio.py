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
import argparse, difflib, hashlib, json, multiprocessing, os, re, subprocess, tempfile
from pathlib import Path

import numpy as np
import onnx
import onnxruntime
import soundfile as sf
from kokoro_onnx import Kokoro

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "audio"
WORD = re.compile(r"[A-Za-z']+")  # то же правило, что в wrapW() в index.html
GAP = 0.6  # пауза между абзацами, секунды
LONG = 400  # фонем за один раз; длиннее модель не читает, делим абзац по предложениям
JOIN = 0.35  # пауза между частями длинного абзаца, секунды
LANG = "en-us"


# Имена, которые программа читает неверно: её вариант -> правильный
NAMES = {
    "pˈæsɪpˌɑːɹɾaʊt": "pˌæspɑːɹtˈuː",  # Passepartout
    "ˌeɪəjˈuːdə": "aʊˈuːdə",  # Aouda
    "mˈælɪkə": "məlˈiːkə",  # Malika
    "jˌɑːkoʊhˈɑːmə": "jˌoʊkəhˈɑːmə",  # Yokohama
    "ᵻlˈɔɪ": "ˈiːlɔɪ",  # Eloi
    "fˈɪliəz": "fˈɪliəs",  # Phileas
    "bˈɔːɹdoʊ": "bɔːɹdˈoʊ",  # Bordeaux
    "sˈuːɪz": "suːˈɛz",  # Suez
}


def sounds(k, text):
    """Фонемы текста с поправками."""
    out = " ".join(k.tokenizer.phonemize(spoken_form(text), LANG).split())
    for wrong, right in NAMES.items():
        out = out.replace(wrong, right)
    return out


def spoken_form(text):
    """Как читать вслух: без паузы после Mr., годы парами (1872 — eighteen 72)."""
    for short, full in (("Mr.", "Mister"), ("Mrs.", "Missus"), ("Dr.", "Doctor")):
        text = re.sub(r"\b" + re.escape(short), full, text)
    return re.sub(r"\b(1[1-9])([1-9]\d)\b", r"\1 \2", text)


def load_model(folder, threads=1):
    """Добавляет к модели выход с длительностями: по ним подсвечиваются слова."""
    timed = folder / "kokoro-timed.onnx"
    if not timed.exists():
        m = onnx.load(folder / "kokoro-v1.0.onnx")
        m.graph.node.append(onnx.helper.make_node(
            "Cast", ["/encoder/Clip_output_0"], ["duration"], to=onnx.TensorProto.INT64))
        m.graph.output.append(onnx.helper.make_tensor_value_info(
            "duration", onnx.TensorProto.INT64, None))
        onnx.save(m, timed)
    opts = onnxruntime.SessionOptions()
    opts.intra_op_num_threads = threads
    session = onnxruntime.InferenceSession(str(timed), opts, providers=["CPUExecutionProvider"])
    k = Kokoro.from_session(session, str(folder / "voices-v1.0.bin"))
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
        ref += sounds(k, m.group()) + " "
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


def pieces(k, text):
    """Делит слишком длинный абзац на части по концам предложений."""
    if len(sounds(k, text)) <= LONG:
        return [text]
    cuts = [m.end() for m in re.finditer(r"(?<!Mr)(?<!Mrs)(?<!Dr)(?<!St)[.!?][”’]*\s+(?=[“‘A-Z])", text)]
    assert cuts, f"длинный абзац без концов предложений: {text[:60]}"
    cut = min(cuts, key=lambda c: abs(c - len(text) / 2))
    return pieces(k, text[:cut].strip()) + pieces(k, text[cut:])


def chapter(k, paragraphs, a, path):
    """Возвращает для каждого абзаца паузы между началами слов (сотые доли секунды)."""
    parts, marks, offset, last, rate = [], [], 0.0, 0, 24000
    for p in paragraphs:
        row, cut = [], pieces(k, p)
        for i, piece in enumerate(cut):
            audio, rate, spoken = k.create_timed(
                sounds(k, piece), voice=a.voice, speed=a.speed, is_phonemes=True, sentence_pause=0, clause_pause=0)
            for t in word_starts(k, piece, spoken, len(audio) / rate):
                now = round((offset + t) * 100)
                row.append(now - last)
                last = now
            quiet = np.zeros(int(rate * (JOIN if i + 1 < len(cut) else GAP)), dtype=audio.dtype)
            parts += [audio, quiet]
            offset += (len(audio) + len(quiet)) / rate
        marks.append(row)
    mp3(np.concatenate(parts), rate, path, "48k", "loudnorm=I=-18:TP=-2")
    return marks


def word(k, w, a, path):
    text = {"i": "I", "mr": "mister", "mrs": "missus", "dr": "doctor"}.get(w, w)
    audio, rate = k.create(sounds(k, text + "."), voice=a.voice, speed=a.speed, is_phonemes=True, sentence_pause=0)
    loud = np.abs(audio) > 0.02
    rms = float(np.sqrt(np.mean(audio[loud] ** 2))) if loud.any() else 1.0
    audio = audio * min(0.13 / rms, 0.8 / max(float(np.abs(audio).max()), 1e-6))
    edge = np.zeros(int(rate * 0.05), dtype=audio.dtype)
    mp3(np.concatenate([edge, audio, edge]).astype(np.float32), rate, path, "48k")


def start(models):
    global K
    K = load_model(models)


def work(job):
    kind, key, data, a, path = job
    tmp = path.with_suffix(".part.mp3")
    res = chapter(K, data, a, tmp) if kind == "ch" else word(K, data, a, tmp)
    tmp.replace(path)
    return kind, key, res


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--models", type=Path, required=True)
    ap.add_argument("--voice", default="af_heart")
    ap.add_argument("--speed", type=float, default=0.88)
    ap.add_argument("--jobs", type=int, default=os.cpu_count(), help="сколько записей делать сразу")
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

    ch, words, jobs = {}, set(), []
    for b in books:
        for c, C in enumerate(b["ch"]):
            key = f"{b['id']}-{c}"
            h = hashlib.sha1((voice + "\n".join(sounds(k, p) for p in C["p"])).encode()).hexdigest()[:8]
            path = OUT / f"{key}.mp3"
            words.update(w.lower() for p in C["p"] for w in WORD.findall(p) if w.strip("'"))
            was = old.get("ch", {}).get(key)
            if was and was["h"] == h and path.exists():
                ch[key] = was
            else:
                ch[key] = {"h": h}
                jobs.append(("ch", key, C["p"], a, path))
    for w in sorted(words):
        path = OUT / "w" / f"{w}.mp3"
        if not (same and path.exists()):
            jobs.append(("w", w, w, a, path))

    def save():
        ready = {key: v for key, v in ch.items() if "d" in v}
        have = " ".join(w for w in sorted(words) if (OUT / "w" / f"{w}.mp3").exists())
        data = {"voice": voice, "ch": ready, "w": have}
        index.write_text("window.AUDIO=" + json.dumps(data, separators=(",", ":")) + ";\n")

    with multiprocessing.get_context("spawn").Pool(a.jobs, start, (a.models,)) as pool:
        for n, (kind, key, res) in enumerate(pool.imap_unordered(work, jobs), 1):
            if kind == "ch":
                ch[key]["d"] = res
                save()
            if n % 50 == 0 or kind == "ch":
                print(f"{n}/{len(jobs)} {key}", flush=True)

    for f in OUT.glob("*.mp3"):
        if f.stem not in ch:
            f.unlink()
    for f in (OUT / "w").glob("*.mp3"):
        if f.stem not in words:
            f.unlink()
    save()
    print(len(ch), "глав,", len(words), "слов")


if __name__ == "__main__":
    main()
