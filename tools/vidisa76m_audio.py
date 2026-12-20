#!/usr/bin/env python3
"""ทำเสียงอาจาริยวาทของ /vidisa76m จากเสียงของคลิปรายวัน (ผู้ประสานงานขอ 20 ธ.ค. 2569: ใช้ mp3 ไม่ใช้ YouTube Shorts)

  python3 tools/vidisa76m_audio.py [--repo ../samathi-ajariyawat-short]

ตัดช่วงนำ "อาจาริยวาท ประจำวันที่ …" ออก เพราะแต่ละเรื่องหมุนเวียนใช้หลายวัน เหลือข้อความ ผู้กล่าว ที่มา และคำชวนทำวิทิสาสมาธิ
ออก vidisa76m/ajariyawat/<วัน ค.ศ.>.mp3 + .srt (ข้อความตามต้นฉบับทุกตัวอักษร) ข้ามเรื่องที่มีแล้ว
"""
import argparse, glob, json, os, re, subprocess
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); OUT = f'{ROOT}/vidisa76m/ajariyawat'
LEAD = 0.35   # เงียบก่อนคำแรก
TARGET = -16.7   # LUFS เท่าเสียงพิธีกรในทุกหน้า (ผู้ประสานงานแจ้งว่าเสียงสาลีเบาไป 20 ธ.ค. 2569)
def ts(x): ms = round(max(0, x) * 1000); return f'{ms//3600000:02}:{ms//60000%60:02}:{ms//1000%60:02},{ms%1000:03}'

def loudness(src, chain):
    o = subprocess.run(['ffmpeg', '-hide_banner', '-nostats', '-i', src, '-af', chain + ',ebur128', '-f', 'null', '-'], capture_output=True, text=True).stderr
    return float(re.search(r'I:\s+(-?[\d.]+)', o.split('Summary:')[-1])[1])
def level(src, part):
    """ปรับความดังแต่ละเสียงให้เท่าเสียงพิธีกร (TARGET) และกันเสียงแตก; วัดซ้ำเพราะตัวกันเสียงแตกลดความดังลงเล็กน้อย"""
    g = TARGET - loudness(src, part)
    for _ in range(3):
        f = f'volume={g:.2f}dB,aresample=176400,alimiter=limit=0.8:level=false:attack=3:release=60,aresample=44100'
        g += TARGET - loudness(src, f'{part},{f}')
    return f'volume={g:.2f}dB,aresample=176400,alimiter=limit=0.8:level=false:attack=3:release=60,aresample=44100'

def main():
    ap = argparse.ArgumentParser(); ap.add_argument('--repo', default=f'{ROOT}/../samathi-ajariyawat-short'); repo = ap.parse_args().repo
    os.makedirs(OUT, exist_ok=True)
    for f in sorted(glob.glob(f'{repo}/entries/*.json')):
        e = json.load(open(f, encoding='utf-8')); be = os.path.basename(f)[:-5]; out = f"{OUT}/{e['date']}.mp3"
        if os.path.exists(out): continue
        src = next((p for p in (f'{repo}/audio/{be}_3ช่วง.mp3', f'{repo}/audio/{be}_3ช่วง_ข_c.mp3') if os.path.exists(p)), None)
        if not src: print('ไม่มีเสียง', be); continue
        t = json.load(open(src[:-4] + '.timing.json', encoding='utf-8'))
        assert len(t['lines']) == len(e['lines']), be
        cut = t['lines'][0][0] - LEAD; assert cut >= t['intro'][1], be
        cues, buf = [], None                      # รวมบรรทัดสั้นที่ติดกันในย่อหน้าเดียวเป็นหนึ่งหน้าจอ
        for line, (a, b) in zip(e['lines'], t['lines']):
            if not line: buf = None; continue
            if buf and len(buf[2]) + len(line) < 46: buf[1], buf[2] = b, buf[2] + '\n' + line
            else: buf = [a, b, line]; cues.append(buf)
        cues += [[*t['author'], f"{e['author']}\n{e['author_sub']}"], [*t['source'], e['source']], [*t['closing'], '\n'.join(e['closing'])]]
        for c, n in zip(cues, cues[1:]): c[1] = max(c[1], n[0] - 0.05)   # ข้อความค้างจนขึ้นหน้าถัดไป
        mid = t['closing'][0] - 0.15              # รอยต่อเสียงผู้อ่านข้อความ | เสียงชวนทำวิทิสาสมาธิ (ช่วงเงียบ)
        parts = [f'atrim={cut:.3f}:{mid:.3f},asetpts=PTS-STARTPTS', f'atrim=start={mid:.3f},asetpts=PTS-STARTPTS']
        parts = [f'[0:a]{p},{level(src, p)},afade=t=in:d=0.05[p{i}]' for i, p in enumerate(parts)]
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', src, '-filter_complex', ';'.join(parts) + ';[p0][p1]concat=n=2:v=0:a=1[o]', '-map', '[o]',
                        '-c:a', 'libmp3lame', '-b:a', '96k', '-ac', '1', '-ar', '44100', '-map_metadata', '-1', out], check=True)
        open(out[:-4] + '.srt', 'w', encoding='utf-8').write('\n'.join(f'{i}\n{ts(a-cut)} --> {ts(b-cut)}\n{x}\n' for i, (a, b, x) in enumerate(cues, 1)))
        print(e['date'], f"{t['total'] - cut:.1f} วินาที", len(cues), 'ช่วง')

if __name__ == '__main__': main()
