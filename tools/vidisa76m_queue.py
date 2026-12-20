#!/usr/bin/env python3
"""เติมคิว /vidisa76m จากเสียงใน vidisa76m/ajariyawat/ (ทำด้วย tools/vidisa76m_audio.py ก่อน) (ผู้ประสานงานเลือก 20 ธ.ค. 2569)

  python3 tools/vidisa76m_queue.py --from 2026-12-26 --until 2027-01-16

วันก่อน --from ไม่ถูกแก้ ตั้งแต่ --from ถึง --until สร้างใหม่:
- เช้า: เรื่องที่ลงวันที่ตรงกับวันนั้น ถ้าไม่มีใช้เรื่องหมุนเวียน
- กลางวัน เย็น (และเช้าที่ไม่มีเรื่องใหม่): เรื่องที่ไม่ได้ใช้นานที่สุดก่อน ไม่ใช้เรื่องที่ลงวันที่หลังวันนั้น
"""
import argparse, datetime as dt, glob, json, os
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SLOTS = [('morning', 'ช่วงเช้า'), ('noon', 'ช่วงกลางวัน'), ('evening', 'ช่วงเย็น')]
MON = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.']
path = lambda slot: f'{ROOT}/vidisa76m/{slot}/class.json'
clip = lambda day: next(s['src'] for s in day['steps'] if s.get('src'))[-14:-4]   # วันที่ของเรื่อง
MP3 = f'{ROOT}/vidisa76m/ajariyawat'
ENTRIES = f'{ROOT}/../samathi-ajariyawat-short/entries'

def step(d): return {'type': 'audio', 'title': 'อาจาริยวาท · เสียงอ่าน AI', 'src': f'../ajariyawat/{d}.mp3', 'srt': f'../ajariyawat/{d}.srt', 'minutes': 1}

def main():
    ap = argparse.ArgumentParser(); ap.add_argument('--from', dest='a', required=True); ap.add_argument('--until', dest='b', required=True)
    o = ap.parse_args(); a, b = dt.date.fromisoformat(o.a), dt.date.fromisoformat(o.b)
    # อ่านจากโฟลเดอร์ต้นทาง ไม่ใช้ ajariyawat/entries.json เพราะ 76m ไม่ต้องรอคลิป YouTube ของ /ajariyawat
    ents = [json.load(open(p, encoding='utf-8')) for p in glob.glob(f'{ENTRIES}/*.json')]
    ents = sorted((e for e in ents if os.path.exists(f"{MP3}/{e['date']}.mp3")), key=lambda e: e['date'])
    k = {s: json.load(open(path(s), encoding='utf-8')) for s, _ in SLOTS}
    last = {}   # เรื่อง -> วันที่ใช้ล่าสุด
    for s, _ in SLOTS:
        k[s]['days'] = [d for d in k[s]['days'] if d['date'] < o.a]
        for d in k[s]['days']: last[clip(d)] = max(last.get(clip(d), ''), d['date'])
    order = {e['date']: i for i, e in enumerate(ents)}
    n = 0
    while a + dt.timedelta(days=n) <= b:
        day = a + dt.timedelta(days=n); iso = day.isoformat()
        new = [e for e in ents if e['date'] == iso][:1]
        pool = sorted((e for e in ents if e['date'] < iso), key=lambda e: (last.get(e['date'], ''), order[e['date']]))
        rest = pool[:3 - len(new)]
        assert len(new + rest) == 3, 'เสียงไม่พอ 3 เรื่อง'
        r = day.toordinal() // 6 % len(rest)   # สลับช่วงทุกรอบ เรื่องเดิมจะได้ไม่อยู่ช่วงเดิมตลอด
        for (s, label), e in zip(SLOTS, new + rest[r:] + rest[:r]):
            last[e['date']] = iso
            k[s]['days'].append({'date': iso, 'kind': 'activity', 'title': 'อาจาริยวาท' + label,
                'note': f"{day.day} {MON[day.month - 1]} {day.year + 543} · {e['source']}",
                'steps': [{'use': 'opening'}, step(e['date']),
                          {'use': 'vitisa'}, {'use': 'record'}, {'use': 'closing'}]})
        n += 1
    for s, _ in SLOTS:
        open(path(s), 'w', encoding='utf-8').write(json.dumps(k[s], ensure_ascii=False, indent=1) + '\n')
    print(f'{n} วัน {o.a} ถึง {o.b} จาก {len(ents)} เรื่อง')

if __name__ == '__main__': main()
