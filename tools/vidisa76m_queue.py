#!/usr/bin/env python3
"""เติมคิว /vidisa76m จากคลิปใน ajariyawat/entries.json (ผู้ประสานงานเลือก 20 ธ.ค. 2569)

  python3 tools/vidisa76m_queue.py --from 2026-12-26 --until 2027-01-16

วันก่อน --from ไม่ถูกแก้ ตั้งแต่ --from ถึง --until สร้างใหม่:
- เช้า: เรื่องที่ลงวันที่ตรงกับวันนั้น ถ้าไม่มีใช้เรื่องหมุนเวียน
- กลางวัน เย็น (และเช้าที่ไม่มีเรื่องใหม่): เรื่องที่ไม่ได้ใช้นานที่สุดก่อน ไม่ใช้เรื่องที่ลงวันที่หลังวันนั้น
"""
import argparse, datetime as dt, json, os
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SLOTS = [('morning', 'ช่วงเช้า'), ('noon', 'ช่วงกลางวัน'), ('evening', 'ช่วงเย็น')]
MON = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.']
path = lambda slot: f'{ROOT}/vidisa76m/{slot}/class.json'
clip = lambda day: next(s['youtube'] for s in day['steps'] if s.get('youtube'))

def main():
    ap = argparse.ArgumentParser(); ap.add_argument('--from', dest='a', required=True); ap.add_argument('--until', dest='b', required=True)
    o = ap.parse_args(); a, b = dt.date.fromisoformat(o.a), dt.date.fromisoformat(o.b)
    ents = json.load(open(f'{ROOT}/ajariyawat/entries.json', encoding='utf-8'))
    ents = sorted((e for e in (ents if isinstance(ents, list) else ents['entries']) if e.get('youtube')), key=lambda e: e['date'])
    k = {s: json.load(open(path(s), encoding='utf-8')) for s, _ in SLOTS}
    last = {}   # youtube -> วันที่ใช้ล่าสุด
    for s, _ in SLOTS:
        k[s]['days'] = [d for d in k[s]['days'] if d['date'] < o.a]
        for d in k[s]['days']: last[clip(d)] = max(last.get(clip(d), ''), d['date'])
    order = {e['youtube']: i for i, e in enumerate(ents)}
    n = 0
    while a + dt.timedelta(days=n) <= b:
        day = a + dt.timedelta(days=n); iso = day.isoformat()
        new = [e for e in ents if e['date'] == iso][:1]
        pool = sorted((e for e in ents if e['date'] < iso), key=lambda e: (last.get(e['youtube'], ''), order[e['youtube']]))
        rest = pool[:3 - len(new)]
        assert len(new + rest) == 3, 'คลิปไม่พอ 3 เรื่อง'
        r = day.toordinal() // 6 % len(rest)   # สลับช่วงทุกรอบ เรื่องเดิมจะได้ไม่อยู่ช่วงเดิมตลอด
        for (s, label), e in zip(SLOTS, new + rest[r:] + rest[:r]):
            last[e['youtube']] = iso
            k[s]['days'].append({'date': iso, 'kind': 'activity', 'title': 'อาจาริยวาท' + label,
                'note': f"{day.day} {MON[day.month - 1]} {day.year + 543} · {e['source']}",
                'steps': [{'use': 'opening'}, {'type': 'video', 'title': 'อาจาริยวาท', 'youtube': e['youtube'], 'minutes': 1},
                          {'use': 'vitisa'}, {'use': 'record'}, {'use': 'closing'}]})
        n += 1
    for s, _ in SLOTS:
        open(path(s), 'w', encoding='utf-8').write(json.dumps(k[s], ensure_ascii=False, indent=1) + '\n')
    print(f'{n} วัน {o.a} ถึง {o.b} จาก {len(ents)} คลิป')

if __name__ == '__main__': main()
