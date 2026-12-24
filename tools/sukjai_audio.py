#!/usr/bin/env python3
"""ทำเสียงของ /sukjai: ระฆัง + ดนตรีคลอเบา ๆ + เสียง AI อ่านอาจาริยวาท (ผู้ประสานงานขอ 24 ธ.ค. 2569)

  python3 tools/sukjai_audio.py            # ทำทุกวันใน sukjai/days.json ที่มี entry ข้ามไฟล์ที่มีแล้ว
  python3 tools/sukjai_audio.py --force    # ทำใหม่ทั้งหมด

เสียงอ่านใช้ไฟล์ของ /vidisa76m (vidisa76m/ajariyawat/<วัน>.mp3: ข้อความ ผู้กล่าว ที่มา และคำเชิญทำวิทิสาสมาธิ) ไม่ทำเสียงใหม่
ดนตรีและระฆังสังเคราะห์เอง สูตรเดียวกับ tools/music.py ของ repo samathi-ajariyawat-short (ไม่ใช้เพลงของใคร)
ลำดับ: ระฆังดังทันที พร้อมดนตรี LEAD วินาที → เสียงอ่าน (ดนตรีลดเป็นพื้น) → ดนตรีจางหาย ไม่มีระฆังปิด เพราะระฆังของวิทิสาสมาธิดังต่อ
ออก sukjai/audio/<วัน>.mp3 และ sukjai/audio/index.json (ความยาวและ LEAD ให้หน้าเว็บเลื่อนเวลาคำบรรยาย)
"""
import json, os, subprocess, sys
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC, OUT, SR = f'{ROOT}/vidisa76m/ajariyawat', f'{ROOT}/sukjai/audio', 44100
LEAD, TAIL, BED = 3.0, 2.5, 0.20      # วินาทีนำ · วินาทีจาง · ระดับดนตรีใต้เสียงอ่าน


def temple_bell(dur=4.5):
    t = np.arange(int(dur * SR)) / SR
    parts = ((220, 1.0, 1.2), (440 * 1.19, 0.5, 1.8), (220 * 2.76, 0.35, 2.6), (220 * 5.4, 0.15, 4.0))
    return sum(a * np.exp(-t * d) * np.sin(2 * np.pi * f * t) for f, a, d in parts) * 0.45


def pad(total):
    t = np.arange(int(total * SR)) / SR
    out = np.zeros_like(t)
    for i, (f, a) in enumerate(((73.42, 0.5), (110.0, 0.35), (146.83, 0.3), (185.0, 0.18), (220.0, 0.15))):
        lfo = 0.6 + 0.4 * np.sin(2 * np.pi * (0.05 + 0.017 * i) * t + i)
        out += a * lfo * (np.sin(2 * np.pi * f * t) + 0.5 * np.sin(2 * np.pi * f * 1.003 * t))
    return out


def build(date):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', f'{SRC}/{date}.mp3', '-f', 'f32le', '-ac', '1', '-ar', str(SR), '-'], capture_output=True, check=True).stdout
    voice = np.frombuffer(raw, dtype='<f4').astype(np.float64)
    vlen = len(voice) / SR; total = LEAD + vlen + TAIL; n = int(total * SR)
    bed = pad(total); bed /= np.abs(bed).max() / 0.5
    env = np.interp(np.arange(n) / SR, [0, 0.4, LEAD - 0.4, LEAD + 0.4, LEAD + vlen, total], [0, 1.0, 1.0, BED, BED, 0])
    mix = bed[:n] * env
    b = temple_bell() * 0.75; mix[:len(b)] += b
    i = int(LEAD * SR); mix[i:i + len(voice)] += voice[: n - i]
    mix = np.clip(mix, -0.98, 0.98)
    out = f'{OUT}/{date}.mp3'
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-', '-c:a', 'libmp3lame', '-b:a', '96k', '-map_metadata', '-1', out],
                   input=mix.astype('<f4').tobytes(), check=True)
    return round(total, 2)


def ambient(sec=40.0):
    """ดนตรีคลอของหน้าของฝาก (ก่อนแตะเปิด): เสียงพื้นเดียวกัน เพิ่มชั้นเสียงสูงขึ้นหนึ่งช่วงคู่แปดเบา ๆ ให้ลำโพงมือถือได้ยิน วนเล่นได้ (จางเข้าและออก)"""
    n = int(sec * SR); t = np.arange(n) / SR
    mix = pad(sec)[:n]
    for i, (f, a) in enumerate(((293.66, 0.16), (370.0, 0.10), (440.0, 0.09), (587.33, 0.04))):
        lfo = 0.55 + 0.45 * np.sin(2 * np.pi * (0.04 + 0.013 * i) * t + 1.7 * i)
        mix += a * lfo * (np.sin(2 * np.pi * f * t) + 0.5 * np.sin(2 * np.pi * f * 1.002 * t))
    mix /= np.abs(mix).max() / 0.32
    mix *= np.interp(t, [0, 2.5, sec - 3.0, sec], [0, 1, 1, 0])
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-', '-c:a', 'libmp3lame', '-b:a', '64k', '-map_metadata', '-1', f'{OUT}/ambient.mp3'],
                   input=mix.astype('<f4').tobytes(), check=True)
    return sec


def main():
    force = '--force' in sys.argv; os.makedirs(OUT, exist_ok=True)
    idx_path = f'{OUT}/index.json'
    idx = json.load(open(idx_path, encoding='utf-8')) if os.path.exists(idx_path) and not force else {'lead': LEAD, 'files': {}}
    idx['lead'] = LEAD
    for d in json.load(open(f'{ROOT}/sukjai/days.json', encoding='utf-8'))['days']:
        e = d.get('entry')
        if not e or (e in idx['files'] and os.path.exists(f'{OUT}/{e}.mp3') and not force): continue
        if not os.path.exists(f'{SRC}/{e}.mp3'): print('ไม่มีเสียงอ่าน', e); continue
        idx['files'][e] = build(e); print(e, idx['files'][e], 'วินาที')
    if force or not os.path.exists(f'{OUT}/ambient.mp3'): idx['ambient'] = ambient(); print('ambient', idx['ambient'], 'วินาที')
    json.dump(idx, open(idx_path, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)


if __name__ == '__main__': main()
