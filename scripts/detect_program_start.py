#!/usr/bin/env python3
"""
detect_program_start.py
Detecció dinàmica de l'inici exacte de programa a Catalunya Ràdio mitjançant Whisper.

1. Consulta l'API de CCMA per saber quin programa i presentador s'emeten en aquesta franja horària.
2. Descarrega del flux HLS els primers 8 minuts de l'hora en curs (:00 a :08).
3. Converteix els segments a àudio i executa Whisper (model tiny/base) per transcriure amb marques de temps.
4. Identifica el segon exacte on s'acaba el butlletí/promos i comença el programa.
5. Desa el resultat a program_offsets.json per al consum de la webapp.
"""

import os
import sys
import json
import re
import urllib.request
import subprocess
from datetime import datetime, timezone, timedelta
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
OFFSETS_FILE = BASE_DIR / "program_offsets.json"

STATION_STREAMS = {
    "catradio": "https://directes-radio-int.3catdirectes.cat/live-content/catalunya-radio-hls/bitrate_1.m3u8",
}

def get_current_program_info(station="catradio"):
    """Consulta la informació oficial del programa en antena a CCMA."""
    url = "https://dinamics.3cat.cat/wsarafem/arafem/radio/cr/geo/cat"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=10) as r:
            data = json.loads(r.read().decode("utf-8"))
            ara_fem = data.get("canal", {}).get("ara_fem", {})
            return {
                "title": ara_fem.get("titol_programa", "").strip(),
                "presenter": ara_fem.get("presentador", "").strip(),
                "start_time": ara_fem.get("start_time", "").strip(),
                "end_time": ara_fem.get("end_time", "").strip(),
            }
    except Exception as e:
        print(f"[!] Error consultant wsarafem: {e}")
        return {"title": "", "presenter": "", "start_time": "", "end_time": ""}

def parse_hls_segments(manifest_url):
    """Llegeix la llista HLS i calcula la data/hora d'emissió exacta de cada segment."""
    req = urllib.request.Request(manifest_url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=15) as r:
        content = r.read().decode("utf-8")

    lines = content.splitlines()
    cur_time = None
    last_dur = 6.0
    segments = []
    base_url = manifest_url.rsplit("/", 1)[0] + "/"

    for line in lines:
        if line.startswith("#EXT-X-PROGRAM-DATE-TIME:"):
            ts_str = line.split(":", 1)[1].strip()
            clean_ts = re.sub(r"([+-]\d{2})(\d{2})$", r"\1:\2", ts_str)
            cur_time = datetime.fromisoformat(clean_ts)
        elif line.startswith("#EXTINF:"):
            last_dur = float(line.split(":")[1].split(",")[0])
        elif line and not line.startswith("#"):
            if cur_time is not None:
                seg_url = line.strip()
                if not seg_url.startswith("http"):
                    seg_url = base_url + seg_url
                segments.append({
                    "time": cur_time,
                    "dur": last_dur,
                    "url": seg_url
                })
                cur_time += timedelta(seconds=last_dur)

    return segments

def download_hour_start_segments(segments, target_hour_utc, span_seconds=480):
    """Descarrega els segments HLS des de target_hour_utc fins a target_hour_utc + span_seconds (8 minuts)."""
    end_time_utc = target_hour_utc + timedelta(seconds=span_seconds)
    
    # Troba els segments dins d'aquest interval amb una tolerància de 6 segons
    matched = [
        s for s in segments
        if s["time"] >= (target_hour_utc - timedelta(seconds=3))
        and s["time"] < end_time_utc
    ]
    
    if not matched:
        print(f"[!] No s'han trobat segments per a l'hora {target_hour_utc.isoformat()}")
        return None

    print(f"[*] Descarregant {len(matched)} segments ({len(matched)*6} segons d'àudio)...")
    combined_data = bytearray()
    
    for i, seg in enumerate(matched):
        try:
            req = urllib.request.Request(seg["url"], headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(req, timeout=10) as r:
                combined_data.extend(r.read())
        except Exception as e:
            print(f"[!] Error descarregant segment {i}: {e}")

    return bytes(combined_data)

def analyze_audio_with_whisper(wav_path, program_info):
    """
    Executa Whisper sobre el fitxer d'àudio i detecta en quin segon comença el programa.
    """
    from faster_whisper import WhisperModel

    print("[*] Carregant model Whisper (tiny)...")
    model = WhisperModel("tiny", device="cpu", compute_type="int8")

    print("[*] Transcrivint àudio dels primers minuts...")
    segments, info = model.transcribe(
        str(wav_path),
        language="ca",
        beam_size=1,
        vad_filter=True,
        vad_parameters=dict(min_silence_duration_ms=400)
    )

    transcript_segments = []
    for s in segments:
        text = s.text.strip()
        transcript_segments.append({
            "start": round(s.start, 1),
            "end": round(s.end, 1),
            "text": text
        })
        print(f"[{s.start:05.1f}s -> {s.end:05.1f}s] {text}")

    # Criteris de detecció
    prog_title = (program_info.get("title") or "").lower()
    prog_words = [w for w in re.split(r"[^\w]+", prog_title) if len(w) > 3 and w not in ["catalunya", "radio"]]
    presenter = (program_info.get("presenter") or "").lower()
    pres_words = [w for w in re.split(r"[^\w]+", presenter) if len(w) > 3]

    print(f"[*] Paraules clau programa: {prog_words}, presentador: {pres_words}")

    # Paraules de benvinguda a l'arrencada del programa
    greetings = ["benvinguts", "benvingut", "molt bona nit", "bona nit", "molt bon dia", "bon dia", "bona tarda", "hola que tal", "comencem", "arrenquem"]
    # Paraules típiques del butlletí
    news_terms = ["notícies", "butlletí", "informatius", "serveis informatius", "redacció", "titulars", "trànsit", "temps"]

    detected_start = None
    detected_snippet = ""
    confidence = "low"

    # 1. Prioritat màxima: El presentador o programa es presenta explícitament (després de 2 minuts de butlletí)
    for seg in transcript_segments:
        if seg["start"] < 120:  # Els primers 2 minuts són garantits de butlletí
            continue
        text_lower = seg["text"].lower()

        # Si conté paraula del programa o presentador
        has_prog = any(pw in text_lower for pw in prog_words) if prog_words else False
        has_pres = any(pw in text_lower for pw in pres_words) if pres_words else False
        has_greeting = any(g in text_lower for g in greetings)

        if (has_prog or has_pres) and has_greeting:
            detected_start = seg["start"]
            detected_snippet = seg["text"]
            confidence = "high"
            print(f"[+] Trobat inici exacte (alta confiança): {detected_start}s -> {detected_snippet}")
            break
        elif has_prog or has_pres:
            detected_start = seg["start"]
            detected_snippet = seg["text"]
            confidence = "medium"

    # 2. Si no s'ha trobat menció explícita, buscar la primera salutació després d'un buit o tall de promo
    if detected_start is None:
        for seg in transcript_segments:
            if seg["start"] < 180: # després de 3 minuts
                continue
            text_lower = seg["text"].lower()
            if any(g in text_lower for g in greetings):
                detected_start = seg["start"]
                detected_snippet = seg["text"]
                confidence = "medium"
                print(f"[+] Trobat inici per salutació: {detected_start}s -> {detected_snippet}")
                break

    # 3. Fallback raonable si no s'ha detectat
    if detected_start is None:
        detected_start = 330.0  # 5m 30s per defecte
        detected_snippet = "Ajust per defecte (no detectat per veu)"
        confidence = "fallback"

    return {
        "offsetSeconds": int(round(detected_start)),
        "confidence": confidence,
        "snippet": detected_snippet,
        "transcript": transcript_segments
    }

def main():
    print("[*] Iniciant detecció dinàmica d'inici de programa...")
    prog_info = get_current_program_info("catradio")
    print(f"[*] Programa actual: '{prog_info.get('title')}' ({prog_info.get('presenter')})")

    manifest_url = STATION_STREAMS["catradio"]
    segments = parse_hls_segments(manifest_url)
    if not segments:
        print("[!] No s'han pogut llegir segments HLS.")
        sys.exit(1)

    latest_time = segments[-1]["time"]
    # Hora en punt en UTC de la franja actual
    target_hour_utc = latest_time.replace(minute=0, second=0, microsecond=0)
    print(f"[*] Franja objectiu: {target_hour_utc.isoformat()} UTC")

    ts_data = download_hour_start_segments(segments, target_hour_utc, span_seconds=480)
    if not ts_data:
        print("[!] No s'ha pogut obtenir l'àudio.")
        sys.exit(1)

    temp_ts = Path("/tmp/hour_start.ts")
    temp_wav = Path("/tmp/hour_start.wav")

    temp_ts.write_bytes(ts_data)
    print(f"[*] Convertint {temp_ts} a WAV 16kHz...")

    cmd = [
        "ffmpeg", "-y", "-i", str(temp_ts),
        "-ac", "1", "-ar", "16000",
        "-c:a", "pcm_s16le", str(temp_wav)
    ]
    res = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if res.returncode != 0:
        print(f"[!] Error ffmpeg: {res.stderr.decode('utf-8', errors='ignore')}")
        sys.exit(1)

    result = analyze_audio_with_whisper(temp_wav, prog_info)
    offset_sec = result["offsetSeconds"]
    mins = offset_sec // 60
    secs = offset_sec % 60
    formatted = f"{mins:02d}:{secs:02d}"

    print(f"\n==========================================")
    print(f"RESULTAT DETECTAT:")
    print(f"Programa: {prog_info.get('title')}")
    print(f"Offset: {offset_sec} segons ({formatted})")
    print(f"Confiança: {result['confidence']}")
    print(f"Fragment: \"{result['snippet']}\"")
    print(f"==========================================\n")

    # Llegir o inicialitzar program_offsets.json
    data = {}
    if OFFSETS_FILE.exists():
        try:
            data = json.loads(OFFSETS_FILE.read_text(encoding="utf-8"))
        except Exception:
            data = {}

    if "stations" not in data:
        data["stations"] = {}
    if "history" not in data:
        data["history"] = {}

    # Clau d'hora local per a la història (ex: 2026-11-28T23)
    local_hour_key = (target_hour_utc + timedelta(hours=1)).strftime("%Y-%m-%dT%H:00:00+01:00")

    data["updatedAt"] = datetime.now(timezone.utc).isoformat()
    data["stations"]["catradio"] = {
        "slot": local_hour_key,
        "program": prog_info.get("title", ""),
        "presenter": prog_info.get("presenter", ""),
        "offsetSeconds": offset_sec,
        "formattedOffset": formatted,
        "confidence": result["confidence"],
        "snippet": result["snippet"]
    }

    data["history"][local_hour_key] = {
        "station": "catradio",
        "program": prog_info.get("title", ""),
        "offsetSeconds": offset_sec,
        "formattedOffset": formatted
    }

    # Mantenir només les últimes 24 hores a l'històric
    if len(data["history"]) > 24:
        keys = sorted(data["history"].keys())
        for k in keys[:-24]:
            del data["history"][k]

    OFFSETS_FILE.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"[+] Fitxer {OFFSETS_FILE} actualitzat amb èxit!")

    # Netejar fitxers temporals
    if temp_ts.exists():
        temp_ts.unlink()
    if temp_wav.exists():
        temp_wav.unlink()

if __name__ == "__main__":
    main()
