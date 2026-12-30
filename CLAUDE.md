# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A Thai Buddhist meditation timer PWA (เดินจงกรม / นั่งสมาธิ) served as a **static site with no build step** — no `package.json`, no bundler, no framework. The live app is `index.html` (CSS, markup, UI glue) plus three plain scripts in `js/` — see Architecture. The only third-party dependency is `js/NoSleep.min.js`.

## Commands

```bash
python3 -m http.server 8000      # serve locally; open http://localhost:8000
```

There is no linter or build, and the only automated test is `node tests/engine.test.js`. `test-script.md` is a **manual QA checklist in Thai that must be walked through before every deploy** — it covers the timer flow, sleep alert, guided audio, wake lock, the PWA update toast, and offline mode.

Open the page with `?debug=1` to get an on-screen log of every audio call and status message — the way to diagnose an iPhone/iPad without a console.

## Deploying

Push to `main` → GitHub Actions (`.github/workflows/deploy.yml`) runs `wrangler pages deploy .` to Cloudflare Pages. The README says `master`; that is stale — the branch is `main`.

**Every deploy must bump `CACHE_NAME` in `sw.js`.** The service worker is cache-first, so without a new cache name users keep being served the old files forever and never see the update toast. Keep the visible version label in `index.html` (top-right of the timer card) in sync with it. If you add or remove a file that `index.html` depends on, update `STATIC_ASSETS` in `sw.js` too.

## Frozen files — do not modify

`index.html` + `js/` is the app. These are kept deliberately as a **stable known-good fallback** and must not be edited, refactored, or "cleaned up", even though they lack the current features:

- `index_old.html` — the legacy W3.CSS app, linked from the live app as the "แอพเดิม" button
  - One approved exception (coordinator, 21 ธ.ค. 2569, PR #69): the revision line shows the fixed date "28 พ.ค. 2564" instead of `document.lastModified`, which changes on every Cloudflare deploy. That date is the last real edit (title change, 2021-05-28), verified against the old server copy. Do not change anything else; `index_th.html`, `index_en.html`, `index_dev.html` still use `document.lastModified` and stay untouched.
- `index_th.html`, `index_en.html`, `index_dev.html` — copies of the legacy app
- `phra/` — a separate legacy copy with its own presets

They are useful as a reference: the legacy app's countdown (`index_old.html:440`) already used a wall-clock deadline, which is the pattern the current app was later fixed to use.

## Architecture

Three plain scripts (no modules, no build) plus the page:

| file | role |
|---|---|
| `js/profiles.js` | **Data only.** Every practice mode ("แบบ") is one profile: label, minutes, optional `guide` (opening/closing clips, the walk-back `delayMs`, status texts, button labels, theme). Also the `sounds` map and shared messages. Adding or changing a mode happens here and nowhere else. |
| `js/engine.js` | **The session state machine.** `idle → opening → counting → closing → done`, plus `paused`. Knows nothing about the DOM or about any particular mode; it only reads the selected profile. Audio, wake lock and clock are injected, so it runs under Node. |
| `js/audio.js` | **The audio bank.** One single `<audio>` element; every clip plays through it by swapping `src`. Owns the iOS audio rules (`play()` that always resolves, cancellation, one clip at a time). |
| `index.html` | CSS, markup and UI glue: builds the preset buttons from the profiles and redraws from the state the engine emits. Also the wake lock and service-worker registration. |

```bash
node tests/engine.test.js        # state-machine tests with a fake clock and fake audio
```

Run it after any change to `js/engine.js` or `js/profiles.js`. It does not cover real audio, wake lock or iOS behaviour — `test-script.md` still does.

**The "ลำดับของ…" box at the bottom of the card** (`describeSequence()` in `index.html`) spells out the selected profile's sequence and total time for the team to verify. It is generated from the profile and the current settings — the same data the engine reads — so it must never be hand-written; if the engine gains a step, add it there too. Clip lengths for it come from `soundSeconds` in `js/profiles.js`.

**Nothing is persisted**: there is no localStorage, so dark mode and every toggle reset on reload.

**The profile drives the guide audio.** Selecting a profile that has a `guide` turns the guide on; the single guide toggle and the two manual buttons take their labels and colour from that profile and are hidden for profiles without one. "ปรับเวลาเอง" only overrides the duration of the selected profile (`engine.select(profile, minutes)`), so a 1-minute walking session still gets its guide, and reset returns to that custom duration.

**A session is an audio sequence, not just a countdown.** Start is `chime → opening guide → countdown`, and the countdown deliberately does not begin until the guide finishes, so the meditation gets its full 30 minutes. End is `chime → silent gap → closing guide`; the gap is the profile's `guide.end.delayMs` — 15 seconds in walking mode so the practitioner can walk back to their starting point, 5 seconds in sitting mode. Clip lengths matter when reasoning about the flow:

| clip | length | clip | length |
|---|---|---|---|
| `bell-v2.mp3` | 2.4s | `bounce-v2.mp3` | 1.5s |
| `walk-start.mp3` | 15.2s | `walk-end.mp3` | 17.8s |
| `sit-start.mp3` | 50.3s | `sit-end.mp3` | 74.6s |

So a "30 minute" sitting session actually runs ~32 minutes wall-clock, and the clock sits frozen at 30:00 for ~53 seconds at the start. The status line under the dial exists to explain that hold to the user.

Invariants in the engine — each one is a bug that already happened once:

- **`run` generation counter.** Pause, reset, selecting a profile, starting and finishing all bump it; every `await` in a sequence re-checks it and bails. Only the sequence that still owns `run` may start the countdown.
- **`start()` is ignored while `opening` or `counting`**, and a fresh start always restores the full duration first (starting from a finished session used to hang at 00:00).
- **`audio.play()` always resolves** — `ended`, `error`, `blocked`, `timeout` (watchdog) or `cancelled` (stopped or replaced by another clip). `audio.fire()` plays only when nothing else is playing, so the sleep alert and "ทดสอบเสียง" never cut a guide. Stopping a clip settles its promise immediately, so no listener or watchdog survives into the next session.
- **`wait()`** is a `setTimeout` that records its wall-clock due time; `engine.sync()` (called on `visibilitychange`) fires it late if the OS froze the page through it. Used for the gap before the closing guide.

## iOS is the constraint that shapes this code

Most of the non-obvious code exists because of Safari on iPhone. Before changing anything in the timer or audio path, know these:

- **Audio permission is per `<audio>` element and only granted inside a user gesture.** That is why the app uses **one** `<audio>` element for everything: `engine.start()` calls `audio.play('chime')` synchronously inside the click (no `await` before it), which blesses that element, and the guide, closing chime and sleep alert then reuse it without a gesture. The earlier design had one element per clip and unlocked them all in parallel with muted `play()` → `pause()`; on a first visit to an iPad, before the files were loaded, that left the guide blocked. Do not add a second `<audio>` element or an `await` before the first `play()`. Getting this wrong silently drops the guide audio on iPhone/iPad while working fine on Android and desktop.
- **Timers stop when the page is hidden or the screen is off.** Never count seconds by decrementing on each tick; always recompute against a wall-clock `deadline`. The same applies to `setTimeout` — hence `wait()` in the engine.
- **The wake lock is dropped whenever the page is hidden and is never restored automatically.** The `visibilitychange` handler re-acquires it and resyncs the clock. It is held through the closing guide, not released when the countdown hits zero.
- **Wake Lock API and service workers need a secure context.** Over plain HTTP on a LAN or public IP, `navigator.wakeLock` is absent (NoSleep.js takes over) and the SW will not register, so those two features cannot be tested that way — use HTTPS.
- **The ring/silent switch still mutes `<audio>` entirely**, regardless of code. This is unhandled; the app only shows a hint telling the user to turn silent mode off.

## Conventions

`.cursorrules` requires communicating with the user in **Thai**, and prefixes all shell commands with `wsl` — that prefix applies only on the maintainer's Windows/WSL machine, not on a native Linux checkout. User-facing strings in the app are Thai; keep them Thai.

`.agent/workflows/` holds the maintainer's deploy and git procedures and is the source of the cache-bump rule above.

## shorts.html — ต้นแบบ "คลิปสั้น → วิทิสาสมาธิ 5 นาที" (branch feat/shorts-vitisa)

หน้าแยกจากแอปหลัก ใช้ `js/engine.js` `js/audio.js` และแบบ `vitisa` ใน `js/profiles.js` ตัวเดียวกัน ไม่ได้แก้สามไฟล์นั้น
ลำดับ: เลือกตอน → เล่นคลิปแนวตั้ง → หน้าสะพาน (ประโยคชวน, เริ่มเองใน 6 วินาที) → engine จับเวลา 5 นาที → หน้าอนุโมทนา (สะสมนาทีใน localStorage เฉพาะหน้านี้)

- **iOS:** ระฆังหลังคลิปจบไม่มี gesture รองรับ จึงเล่น `silence.mp3` ผ่าน audio bank แบบ synchronous ในจังหวะแตะเลือกตอน (คู่กับ `video.play()`) เพื่อให้สิทธิ์ `<audio>` ตัวเดียวไว้ล่วงหน้า ห้ามมี `await` ก่อนสองบรรทัดนั้น
- **รายการตอน:** `shorts/episodes.json` (อยู่ใน git) ชี้ไปคลิป YouTube ที่เผยแพร่แล้ว ด้วย `"youtube": "<video id>"` เล่นผ่าน IFrame Player API แล้วจับ ENDED เข้าหน้าสะพาน
- **คลิปไฟล์ในเครื่องไม่อยู่ใน git:** `shorts/*` ถูก ignore ยกเว้น `episodes.json` ถ้ามี `shorts/episodes.local.json` (ใช้ `"video": "shorts/xxx.mp4"`) หน้าจะใช้แทน — ไว้ลองคลิปที่ยังเผยแพร่ไม่ได้
- **service worker ข้าม `/shorts/` และไฟล์วิดีโอ** ไม่แคช เพราะ Safari เล่นวิดีโอด้วย Range request
- ยังไม่มีลิงก์จาก `index.html` เปิดตรงที่ `/shorts.html`
- **iOS + YouTube:** iframe ของ YouTube อาจไม่เล่นเองจากการแตะการ์ด ผู้ใช้แตะปุ่มเล่นในคลิปอีกครั้ง ต้องเช็กว่าระฆังหลังคลิปจบยังดังเอง (`?debug=1` ใช้ได้เหมือนหน้าหลัก)
- ทดสอบมือบน iPhone/iPad ตามลำดับ: แตะตอน → คลิปมีเสียง → คลิปจบ → หน้าสะพาน → ระฆังดังเองโดยไม่ต้องแตะ → นับ 5 นาที → ระฆังจบ → หน้าอนุโมทนา; ลองล็อกจอระหว่างนับด้วย

## ajariyawat.html — ต้นแบบ "อาจาริยวาท → วิทิสาสมาธิ 5 นาที" (branch feat/ajariyawat)

หน้าแยกจากแอปหลัก โครงเดียวกับ `shorts.html` ใช้ `js/engine.js` `js/audio.js` และแบบ `vitisa` ตัวเดียวกัน ไม่ได้แก้สามไฟล์นั้น
ลำดับ: เลือกวัน → ข้อความอาจาริยวาทขึ้นทีละบรรทัด ตามด้วยชื่อผู้กล่าวและที่มา → หน้าสะพาน (เริ่มเองใน 6 วินาที) → engine จับเวลา 5 นาที → หน้าอนุโมทนา (สะสมนาทีใน localStorage เฉพาะหน้านี้)

- **เสียงแทนคลิป YouTube (v2.07 ผู้ประสานงานขอ 24 ธ.ค. 2569):** ไม่ใช้ YouTube Shorts แล้ว เพราะต้องอัปโหลดทุกวัน ใช้จอทองและเสียงแบบเดียวกับ `/sukjai`: ระฆัง + ดนตรีคลอ + เสียง AI อ่าน จาก `sukjai/audio/<วัน>.mp3` (ใช้ไฟล์ร่วมกัน) ข้อความทีละท่อนตาม `vidisa76m/ajariyawat/<วัน>.srt` จอใช้ `reader_card` ใน `vidisa76m/index.json` เสียงไม่มีคำว่า "ประจำวันที่" วันที่แสดงบนจอ · ช่อง `youtube` ใน entries ของวันเก่ายังเก็บไว้ แต่หน้าไม่อ่านแล้ว วันใหม่ไม่ต้องใส่
- ป้าย "ต้นแบบ" เหนือหัวเรื่อง (v2.08 ผู้ประสานงานขอ 24 ธ.ค. 2569) เอาออกเมื่อผู้ประสานงานสั่งเท่านั้น
- **ลิงก์ของวัน:** `/ajariyawat?date=YYYY-MM-DD` กล่องบนสุดเป็นวันนั้น มีปุ่มฟัง แชร์ / ส่งทาง LINE / คัดลอกลิงก์ ไม่มี `date` = วันนี้ หรือวันล่าสุดที่มี หลังฟังวันใด กล่องเป็นวันนั้น · `?fast=1` ดูเร็ว ไม่เล่นเสียง ไม่นับนาที
- **เพิ่มวันใหม่:** ทำเสียงใน `samathi-ajariyawat-short` ก่อน แล้วที่นี่รัน `python3 tools/vidisa76m_audio.py` → `python3 tools/sukjai_audio.py` → เพิ่มรายการบนสุดของ `ajariyawat/entries.json` → `python3 tools/vidisa76m_queue.py --from <วัน> --until <วันสุดท้ายของคิว>` (ถ้าเสียงของวันเดิมเปลี่ยน ลบ `sukjai/audio/<วัน>.mp3` ก่อนรัน)
- **ขึ้นข้อความก่อน เสียงตามทีหลังได้** (v2.13 ผู้ประสานงานส่งข้อความ 26–28 ธ.ค. 2569 มาในแชต ที่นั่นไม่มีกุญแจทำเสียง): เพิ่มรายการใน `ajariyawat/entries.json` อย่างเดียว หน้าแสดงข้อความพร้อมป้าย "ไม่มีเสียงบรรยาย" **ไม่รัน `vidisa76m_queue.py`** (คิว 76 ล้านนาทีใช้เฉพาะเรื่องที่มีเสียง) เมื่อทำเสียงแล้วให้ทำขั้นตอน "เพิ่มวันใหม่" ต่อจากขั้นทำเสียง และรันเติมคิวตั้งแต่วันแรกที่เพิ่งได้เสียง · ถ้าไม่มีเครื่องที่เก็บกุญแจเสียง ใช้ขั้นตอน "ทำเสียงอาจาริยวาท" บน GitHub ของ repo `samathi-ajariyawat-short` (อ่านรายการจากไฟล์นี้ ระบุ branch ได้) แล้วดาวน์โหลดเสียงมาวางใน `audio/` ของ repo นั้น · 26–28 ธ.ค. 2569 ได้เสียงด้วยวิธีนี้แล้วใน PR เดียวกัน (30 ธ.ค.)
- **รูปแบบรายการ** เหมือน `entries/*.json` ของ `samathi-ajariyawat-short` (`date`, `date_text`, `lines`, `author`, `author_sub`, `source`, `closing`) เพิ่มได้: `bridge_quote`, `meditation_sec` · วันที่ไม่มีเสียงแสดงข้อความอย่างเดียว ท่อนละไม่เกิน 3 บรรทัด
- **iOS:** เสียงของวัน (หรือ `silence.mp3`) เล่นผ่าน audio bank แบบ synchronous ในจังหวะแตะ เพื่อให้สิทธิ์ `<audio>` ตัวเดียวไว้ล่วงหน้า ห้ามมี `await` ก่อนบรรทัดนั้น ใช้ key `nar:<date>`
- **รายการ:** `ajariyawat/entries.json` (อยู่ใน git) คือรายการที่เผยแพร่ ผู้ประสานงานตัดสิน 17 ธ.ค. 2569 ว่าเผยแพร่ได้ และ**ข้อความใช้ตามภาพอาจาริยวาทของอาจารย์ผู้จัดทำ ไม่แก้ไขถ้อยคำ** · **คำที่สะกดผิดชัดเจนแก้ได้เลย ถ้าไม่แน่ใจให้ถามผู้ประสานงานก่อน** (ผู้ประสานงานตัดสิน 30 ธ.ค. 2569 แทนกติกาเดิมที่ห้ามแก้ตัวสะกด) แก้แล้วให้บอกในคำอธิบาย PR ว่าแก้คำใด · คำบาลีที่เขียนตามเสียงพูด และคำที่อาจเป็นสำนวนของผู้กล่าว ถือว่าไม่แน่ใจ ให้ถาม · คัดลอกจาก `entries/` ของ repo `samathi-ajariyawat-short-content`
- **ลองในเครื่อง:** `ajariyawat/*` ถูก ignore ยกเว้น `entries.json` ถ้ามี `ajariyawat/entries.local.json` หน้าจะใช้แทน ไฟล์เสียงลองวางใน `ajariyawat/` ได้เช่นกัน (ไฟล์เสียงที่จะเผยแพร่ต้องเปิดใน `.gitignore` ก่อน)
- **service worker ข้าม `/ajariyawat/`** ไม่แคช รายการรายวันจึงไม่ค้างของเก่า (ผลคือออฟไลน์เปิดหน้าได้แต่ไม่มีรายการ)
- ยังไม่มีลิงก์จาก `index.html` เปิดตรงที่ `/ajariyawat.html`
- ทดสอบมือบน iPhone/iPad: แตะวัน → ข้อความขึ้นครบ (มีเสียงถ้าใส่ `audio`) → หน้าสะพาน → ระฆังดังเองโดยไม่ต้องแตะ → นับ 5 นาที → ระฆังจบ → หน้าอนุโมทนา (`?debug=1` ใช้ได้)

## vituntasa.html — ต้นแบบ "พิธีกร AI พาเรียนวิทันตสาสมาธิออนไลน์" (branch feat/vituntasa-mc)

หน้าแยกจากแอปหลัก ทำไว้ให้ทีมเห็นลำดับก่อนสร้างตัวเล่นจริง **ตัวเล่นจริงจะเป็น Cloudflare Worker ใน repo `samathi-vituntasa`** (ผู้ประสานงานตัดสิน 17 ธ.ค. 2569) เพราะเนื้อหาหลักสูตรมีลิขสิทธิ์และมีช่วงเวลาเข้าถึง หน้านี้จึงเป็นต้นแบบเท่านั้น
อ่านไฟล์ห้องเรียนตามวัน `samathi-class/1` (สเปกอยู่ที่ `formats/README.md` ของ repo `willpower-studio`) แล้วเดินคิวทีละขั้น: พิธีกรพูดนำ (`intro`) → เนื้อหาของขั้น → ไปขั้นถัดไปเอง ผู้เรียนหยุด ย้อน ข้าม และกลับมาเรียนต่อได้ (ตำแหน่งเก็บใน localStorage)

- **ห้ามใส่เนื้อหาจริงของหลักสูตรลง repo นี้** `vituntasa/class.json` (อยู่ใน git) เป็นคิวจำลองจากห้องเรียนจริงวันเดียว ไม่มีรหัสคลิป ไฟล์เสียง และลิงก์แบบบันทึกจริง ขั้นคลิปและเสียงที่เป็นค่าตัวอย่างจะแสดงกรอบ "ต้นแบบ" แล้วไปต่อเอง
- **ลองกับคิวจริงในเครื่อง:** วาง `vituntasa/class.local.json` (ไม่ขึ้น git) หน้าจะใช้แทน ไฟล์เสียง SRT และภาพวางใน `vituntasa/` ได้
- **เสียงพิธีกร:** ขั้นที่มี `intro_audio` เล่นไฟล์นั้นผ่าน audio bank ถ้าไม่มีใช้เสียงอ่านของเครื่อง (`speechSynthesis` ภาษาไทย) เป็นเสียงชั่วคราว ถ้าเครื่องไม่มีเสียงไทยจะแสดงข้อความอย่างเดียว เสียงจริงทำด้วย `tools/mc_voice.py` ของ repo `samathi-vituntasa` — ตอนนี้มีเสียงจริงครบทุกขั้นที่มี `intro` ใน `vituntasa/mc/NN_<เสียง>.mp3` (ขึ้น repo ได้ ผู้ประสานงานอนุญาต 17 ธ.ค. 2569 เพราะเป็นเสียงโคลนของทีมพูดเฉพาะคำเชิญ/ประกาศ ปรับความดัง −16 LUFS) ชื่อไฟล์เรียงตามลำดับคิว ถ้าแก้ `intro` ต้องทำเสียงขั้นนั้นใหม่
- **คิวตามห้องเรียนจริง 15 ธ.ค. 2569 (18 ขั้น):** เตรียมความพร้อม → คำเตือนลิขสิทธิ์ → หัวข้อวันนี้ → เพลงอรุณทอแสง → พิธีเปิด → เทปบรรยาย → กราบนมัสการ → ทบทวนการบรรยาย → ประวัติอาจารย์ → เทปทบทวน → ขอบคุณอาจารย์ → เตรียมตัว/เดินจงกรม → เตรียมตัว/นั่งสมาธิ → พิธีปิด → ครั้งต่อไป → แบบบันทึก
- **คลิปพิธีการใส่รหัส YouTube จริงได้** (เพลง พิธีเปิด พิธีปิด ระเบียบปฏิบัติ — ผู้ประสานงานอนุญาต 18 ธ.ค. 2569 ไม่ใช่เนื้อหาหลักสูตร) ส่วนเทปบรรยาย เทปทบทวน ชื่ออาจารย์ และลิงก์แบบบันทึกจริงยังห้ามใส่
- **พิธีกร AI ไม่พูดซ้ำกับคลิปพิธีการ:** คลิปพิธีเปิดต้อนรับ เชิญบูชาพระ สัตย์ปฏิญาณ และเชิญฟังการบรรยายเอง คลิปพิธีปิดเชิญบูชาพระและอนุโมทนาเอง ขั้นคลิปพิธีการจึงไม่มี `intro` คำถอดคลิปอยู่ใน repo เนื้อหาของ samathi-vituntasa (`source/`)
- **`home_links`:** ปุ่ม "ระเบียบปฏิบัติ" บนหน้าแรกของห้องเรียน เล่นคลิปบนจอเรียน จบแล้วกลับหน้าแรก (ไม่อยู่ในคิว ไม่จำตำแหน่ง)
- **คิวเดินต่อเอง:** ผู้ประสานงานตัดสินว่าคิววิ่งต่อเองอัตโนมัติ ขั้น "กราบนมัสการ พระอาจารย์" จึงค้างการ์ด 8 วินาทีแล้วไปต่อ (เดิม `advance: "tap"` ผู้ทดสอบเข้าใจว่าคิวค้าง) ขั้นที่รอให้กด (`advance: "tap"`) มีเฉพาะการ์ด "เตรียมตัวเดินจงกรม" และ "เตรียมตัวนั่งสมาธิ" (ผู้ประสานงานขอ 17 ธ.ค. 2569 พิธีกรบอกให้กดปุ่ม ไปต่อ) กับขั้น `link` สุดท้าย ขั้นที่รอให้กดใช้ปุ่มล่างตัวเดิม (ปุ่มเดียวกับ หยุดชั่วคราว/เรียนต่อ) เปลี่ยนชื่อเป็น "ไปต่อ →" และกะพริบ
- **ทำเสียงพิธีกรใหม่:** `python3 tools/mc_voice.py ../samathi101-clock/vituntasa/class.json` ใน repo samathi-vituntasa (ดู `--dry` ก่อน) ใช้ไฟล์เดิมซ้ำเมื่อบทไม่เปลี่ยน แล้วเรียงเลขไฟล์และเขียน `intro_audio` ใหม่
- **แบ่งเสียง (ผู้ประสานงานตัดสิน 17 ธ.ค. 2569):** เสียงมณฑปเปิดและปิด (ทักทาย คำเตือนลิขสิทธิ์ หัวข้อวันนี้ ครั้งต่อไป เชิญบันทึกผล) เสียงสาลีพาช่วงกลาง ระบุด้วย `intro_voice` (`monthop` / `salee`) บทของมณฑปลงท้าย "ครับ" ของสาลีลงท้าย "ค่ะ" หน้าแสดงชื่อเสียงใต้คำว่าพิธีกร และเสียงอ่านชั่วคราวปรับระดับเสียงสูงต่ำให้พอแยกออก
- **ชนิดขั้น:** `card` (ข้อความหรือภาพ), `video` (YouTube IFrame), `audio` (mp3 + SRT เล่นผ่าน `<audio>` ตัวเดียวของ bank แล้วฟัง `ended` เอง เพราะ watchdog ของ bank จะหมดเวลาถ้าผู้เรียนหยุดนาน), `practice` (engine เดิม ทีละรอบ ไม่เพิ่มสถานะใน engine), `link` (ปุ่มไปแบบบันทึก)
- **iOS:** ปุ่ม "เริ่มเรียน" เป็น gesture เดียวของทั้งคิว เล่น `silence` ผ่าน bank แบบ synchronous ในจังหวะกดและปล่อยให้เล่นจนจบ ห้ามมี `await` ก่อนบรรทัดนั้น ระฆังของขั้นปฏิบัติอาศัยสิทธิ์นี้
- **wake lock:** หน้านี้คุมเอง จอติดทั้งคิว จึงส่ง `disable` เปล่าให้ engine
- `?fast=1` โหมดดูเร็วสำหรับทีม: การ์ด 3 วินาที รอบปฏิบัติ 12 วินาที ปิดเสียงนำ; `?date=YYYY-MM-DD` เลือกวัน; `?debug=1` ใช้ได้
- ยังไม่บังคับช่วงเวลาเปิดปิด (`window`) และไม่มีการเข้าใช้ด้วยรหัส เป็นงานของตัวเล่นจริง
- service worker ข้าม `/vituntasa/` ไม่แคช ยังไม่มีลิงก์จาก `index.html` เปิดตรงที่ `/vituntasa.html`
- ทดสอบมือบน iPhone/iPad: กดเริ่ม → พิธีกรพูด → การ์ดไปต่อเอง → ขั้นปฏิบัติระฆังดังเองโดยไม่ต้องแตะ → หยุดและเรียนต่อ → ออกแล้วกลับมาเรียนต่อจากขั้นเดิม

### จังหวะคิว (ใช้ทั้ง vituntasa.html และ library.html)

ทีมแจ้ง 19 ธ.ค. 2569 ว่ารอเกิน 3 วินาทีนานไป จึงใช้กติกานี้:
- การ์ดที่มีเสียงพิธีกร: **ไม่ใส่ `seconds`** พูดจบแล้วไปต่อใน 1.5 วินาที (`AFTER_VOICE_SEC`) ใส่ `seconds` เฉพาะการ์ดที่ให้กล่าวตาม (เช่น กราบนมัสการ) ค่านี้นับหลังพูดจบ
- การ์ดที่ไม่มีเสียง: `seconds` 3 · ถ้าเสียงพิธีกรเล่นไม่ได้ ตัวเล่นเหลือเวลาให้อ่าน 8 วินาที (`READ_SEC`)
- เสียงพิธีกรของขั้นถัดไปและสคริปต์ตัวเล่น YouTube โหลดล่วงหน้า (`preloadStep`)
- ช่วงรอหลังเดินจงกรม (15 วินาที) และหลังนั่งสมาธิ (5 วินาที) อยู่ใน `js/profiles.js` ตั้งใจให้รอ

## library.html — ต้นแบบห้องสมุดธรรม (/library)

- งานของ repo `samathi-library` (ผู้ประสานงานเสนอ 18 ธ.ค. 2569) **หน้าแยกของตัวเอง ไม่แตะ /vituntasa** (ผู้ประสานงานสั่ง 18 ธ.ค.) ตัวเล่นคัดลอกจาก `vituntasa.html` แล้วปรับคำ: อ่าน `library/<ชุด>/class.json` (`?set=` ค่าเริ่มต้น `luangpor`) รูปแบบ `samathi-class/1` หนึ่งวันต่อหนึ่งรายการ (`kind: activity`) หน้าแรกแสดง "รายการอื่น" ให้เลือกวัน (`?date=`) แก้บั๊กของตัวเล่นต้องดูทั้งสองไฟล์
- **หน้าแรก `/library`** (ผู้ประสานงานขอ 18 ธ.ค.): ช่องค้นหาบนสุด + กล่องใหญ่ 3 หมวด (ธรรมะหลวงพ่อ / ธรรมะ FAQ / บทความ) + กล่องเล็กหนึ่งกล่องต่อเรื่อง กดแล้วไปคิวของเรื่องนั้น (`?set=&date=`) รายการหมวดอยู่ใน `library/index.json` หมวดที่มี `set` ดึงเรื่องจาก `library/<set>/class.json` หมวดที่ `status: "soon"` แสดงแค่ชื่อเรื่อง (ยังไม่มีข้อความเนื้อหา)
- ชุดแรก `library/luangpor/` ธรรมะหลวงพ่อ 11 คลิป (19–29 ธ.ค. 2569 ครบทุกคลิปที่ยังเปิดได้บน samathi101.com ยกเว้น id 7 "สุดยอดธรรมคำสอนก่อนมรณภาพ" ที่คลิปถูกลบจาก YouTube): พิธีกรนำ → คลิป YouTube ที่เผยแพร่บน samathi101.com → ปฏิบัติ (วิทิสาสมาธิ 5 นาที หรือนั่ง/เดิน 15 นาทีหลังคลิปวิธีนั่ง/วิธีเดิน) → อนุโมทนา
- ชุด `library/faq/` และ `library/articles/` (ผู้ประสานงานสั่งหมวดละ 2 เรื่อง 18 ธ.ค.): ขั้น `audio` เล่น `read/*.mp3` พร้อมคำบรรยาย `read/*.srt` (เสียง AI อ่านตามต้นฉบับ ทำด้วย `tools/read_voice.py` ของ samathi-library) FAQ มีการ์ด "เสียงอ่านแทน ไม่ใช่เสียงหลวงพ่อ" ก่อนฟัง และคำบรรยายติดป้าย "หลวงพ่อ (เสียงอ่านแทน)" ทุกท่อน ข้อความใน srt เป็นข้อความต้นฉบับฉบับที่แก้คำผิดแล้ว (รายการแก้อยู่ใน repo เนื้อหา): เพิ่มเรื่องใหม่ต้องให้ผู้ประสานงานอนุญาตทุกครั้ง
- ชุด `library/overseas/` ธรรมะต่างแดน (ผู้ประสานงานสั่ง 18 ธ.ค. 2569): 261 คลิป (ตอน 1–260 ตอน 167 มี 2 ส่วน) จากเพลย์ลิสต์ YouTube 2 ชุด (ช่องผู้อัปโหลด ไม่ใช่ช่องสถาบัน) ทุกคลิปฝังได้ (oEmbed 200) เสียงพิธีกรใช้ร่วมกันทุกตอน 3 ไฟล์ การ์ดชื่อตอนไม่มีเสียง (ประหยัดค่าเสียง) วันที่ในคิวเป็นลำดับสมมุติ 19 ธ.ค. 2569 → 5 ก.ย. 2570 สร้างใหม่ด้วย `.work/build_overseas.py` ของ samathi-library (ไม่อยู่ใน git) รายการดิบอยู่ใน repo เนื้อหา `source/youtube-ธรรมะต่างแดน-2569-12-18/`
  - **เปลี่ยนเป็นคลิปของช่อง Willpower Institute แล้ว** (ผู้ประสานงานสั่ง ธ.ค. 2569 เพลย์ลิสต์ PLZewTXHbcBZDMctRJ59_feFhbcHdvYsZJ): 263 คลิป มีชื่อเรื่อง เพิ่มตอนพิเศษ 2 คลิปท้ายชุด ตอน 133 ไม่มีในเพลย์ลิสต์ใหม่จึงใช้คลิปเดิม · `library/overseas/moved.json` จับคู่รหัสคลิปเดิมกับใหม่ ห้ามลบ ลิงก์ที่แชร์ไปแล้วใช้ไฟล์นี้ ชุดอื่นที่ต้องเปลี่ยนคลิปให้ทำแบบเดียวกัน
- หน้าแรก: หมวดที่มี `show` แสดงเท่านั้นกล่อง แล้วมีปุ่ม "ดูทั้งหมด" (ค้นหาค้นทุกเรื่องเสมอ) หน้าคิวของชุดที่เกิน 8 เรื่องแสดง "ตอนใกล้เคียง" 3 ก่อน 3 หลัง
- **แบบบันทึกกิจกรรม** (ผู้ประสานงานขอ 18 ธ.ค. 2569 คล้าย /vituntasa): ทุกชุดมี `record_link` และขั้น `use: "record"` (ขั้น link เสียงสาลี ก่อนอนุโมทนา) ปุ่ม "บันทึกกิจกรรม" อยู่บนหน้าแรกห้องสมุด หน้าคิว และหน้าจบ **ลิงก์จริงใส่ที่ `library/index.json` → `record_link.url` ที่เดียว** ตัวเล่นใช้แทนลิงก์ตัวอย่าง (`example.org`) ในไฟล์คิว ใส่ `{title}` `{date}` `{set}` ในลิงก์กรอกล่วงหน้าของ Google Form ได้ ยังเป็นลิงก์ตัวอย่างอยู่ ปุ่มจึงกดไม่ได้
- FAQ และบทความ "ครบ" (ผู้ประสานงานสั่ง 18 ธ.ค. 2569): รายชื่อ FAQ 46 ข้อ (ตัดข้อซ้ำ 2 · ไม่รวมหมวด "จิต" ที่ซ้ำทั้งหมดและ "คู่มือหลักสูตร" ที่มีแค่ชื่อ) และบทความ 10 ตอน อยู่ใน `index.json` → `items` แสดงจางด้วยป้าย `soon_label` "รอเสียงอ่าน" **ผู้ประสานงานให้รอทำเสียง** บทอ่านพร้อมแล้วใน repo เนื้อหา (`faq/read/`, `articles/read/`) สั่งทำเสียงเมื่อได้รับอนุญาต แล้วเพิ่มเป็นวันในคิวด้วย `.work/build_full.py` ของ samathi-library · คลิปสารคดี THE VIRIYANG (บทความ id 36) ไม่ต้องใช้เสียงอ่าน จึงกดดูได้แล้ว · tile แสดงหมวดย่อยจาก `note` ของวัน/รายการ (ค้นหาได้ด้วย)
- **กล่อง "แนะนำ"** (ผู้ประสานงานขอ 18 ธ.ค. 2569) อยู่บนสุด: หมวดใน `index.json` ที่มี `picks: [{set, date, note?}]` หยิบเรื่องจากชุดอื่นมาแสดง กล่องใหญ่พร้อมภาพปกคลิป YouTube ใช้คิวของชุดเดิม ตอนนี้มีสารคดี THE VIRIYANG (ย้ายมาจากบทความ: หมวดบทความซ่อนด้วย `hide: [date]`)
- **ลิงก์คงที่และปุ่มแชร์** (ผู้ประสานงานขอ 18 ธ.ค. 2569 เพื่อส่งในห้อง LINE): ลิงก์ของเรื่องคือ `library?set=<ชุด>&id=<รหัส>` รหัส = รหัสคลิป YouTube ของเรื่อง หรือชื่อไฟล์เสียงอ่าน (`faq-0603`, `article-25`) จึงไม่เปลี่ยนเมื่อจัดลำดับหรือเพิ่มเรื่อง **ห้ามเปลี่ยนชื่อไฟล์เสียงอ่านหรือเปลี่ยนคลิปของเรื่องที่แชร์ไปแล้ว** `?date=` ยังใช้ได้ (ลิงก์เก่า) วันที่ในคิวเป็นลำดับสมมุติ จึงไม่แสดงบนหน้า · หน้าเรื่อง (ปุ่มแชร์อยู่ก่อนปุ่มเริ่ม) และหน้าจบมีปุ่ม "แชร์" (เมนูแชร์ของเครื่อง ถ้ามี) "ส่งทาง LINE" (line.me/R/share) และ "คัดลอกลิงก์" · `picks`/`hide` ใน index.json ใช้ `id` ได้ · ตำแหน่งที่ฟังค้างจำตามรหัสเรื่อง
- หมวดใน `index.json` ที่มี `set` แสดงเรื่องที่พร้อมก่อน แล้วต่อท้ายด้วยชื่อเรื่องใน `items` ที่ยังไม่มีในคิว (ป้าย "รออนุญาตเผยแพร่" กดไม่ได้)
- เสียงพิธีกรทำด้วย `tools/mc_voice.py` ของ samathi-vituntasa ใช้กับไฟล์คิวนี้ได้ตรง ๆ
- **ต้นแบบเท่านั้น** เข้าทางลิงก์ตรง ห้ามลิงก์จากหน้าแรก `/` การเผยแพร่ต้องได้รับอนุญาตจากสถาบันก่อน ข้อความของบทความและ FAQ ใส่ใน repo นี้ได้เฉพาะเรื่องที่ผู้ประสานงานอนุญาตแล้ว: FAQ 2 ข้อ และบทความ 2 ตอน (18 ธ.ค. 2569) เรื่องใหม่ต้องขออนุญาตทีละครั้ง ข้อความที่เหลืออยู่ใน repo เนื้อหา samathi-library-content

- หมวด `luangpu-mun` "เล่าประวัติหลวงปู่มั่น" (ผู้ประสานงานสั่ง 19 ธ.ค. 2569): เพลย์ลิสต์ของช่อง Willpower Institute 12 ตอน ตอนละ 4–6 นาที และฉบับเต็ม 54 นาที มีเสียงพิธีกรบอกตอน

## moradok.html — "มรดกสมาธิ" (/moradok)

ผู้ประสานงานสั่ง 19 ธ.ค. 2569: โครงการมรดกสมาธิเปิดตัว 22 ธ.ค. 2569 มีแคมเปญบนหน้า `/moradok` ใช้คำว่า **"มุ่งสู่วาระครบ ๗ ปี มรณกาล"** (22 ธ.ค. 2569 ครบ 6 ปีเต็ม ผู้ประสานงานยืนยันคำนี้ 19 ธ.ค.) — "ทำเท่าที่เปิดตัวได้จริง แล้วค่อยเติม" ทำเป็นหัวข้อรายวันคล้าย /library บทพิธีกรใช้ชื่อโครงการ "มรดกสมาธิ" **ไม่ใส่คำว่า "7 วัน"** และมีพิธีกร AI อธิบายโครงการ (คล้ายคลิประเบียบปฏิบัติของ /vituntasa)

- `moradok.html` สร้างจาก `library.html` (ตัวเล่นเดียวกัน) ต่างกันที่: อ่านโฟลเดอร์ `moradok/`, หน้าแรกเรียงเป็น วรรคทอง (`quote` ใช้เฉพาะวรรค "แต่ขออย่างเดียว ขอให้โยม ได้นั่งสมาธิ") → "รู้จักโครงการ" (`about`) → "บันทึกกิจกรรม" → "เริ่มหัวข้อของวันนี้" (`today`) ตามที่ผู้ประสานงานขอ 19 ธ.ค. 2569 ข้อมูลจาก `moradok/index.json`, กล่องของวันนี้มีกรอบทอง, รายการใน `items` ที่มี `url` เป็นลิงก์ออก (กล่อง "โครงการอื่น" หน้าในเว็บนี้ใส่ `?back=moradok` ให้ `js/backlink.js` เปลี่ยนลิงก์กลับท้ายหน้าปลายทางเป็น "← กลับไปมรดกสมาธิ"), ซ่อนช่องค้นหา **แก้บั๊กของตัวเล่นต้องดูสามไฟล์** (`vituntasa.html`, `library.html`, `moradok.html`) หลังเปิดตัวควรแยกตัวเล่นเป็นไฟล์ js ร่วม
- `moradok/daily/class.json` หัวข้อรายวัน รูปแบบ `samathi-class/1` **วันที่เป็นวันจริง** (ต่างจาก /library ที่เป็นลำดับสมมุติ) `moradok?set=daily` เปิดหัวข้อของวันนี้ ถ้าวันนี้ไม่มีในคิวจะเปิดวันแรก ชุดแรก 22–28 ธ.ค. 2569 เจ็ดเรื่องที่มีใน /library แล้ว ทุกวันต่อด้วยวิทิสาสมาธิ 5 นาที
  - **ไม่คัดลอกเนื้อหา:** คลิปใช้รหัส YouTube เดิม เสียงอ่านและคำบรรยาย ชี้ไปไฟล์ใน `library/` ด้วย `../../library/<ชุด>/...` ห้ามย้ายหรือเปลี่ยนชื่อไฟล์เหล่านั้นโดยไม่แก้ที่นี่
  - เสียงพิธีกรอยู่ใน `moradok/<ชุด>/mc/` ของตัวเอง (บทที่เหมือน /library คัดลอกไฟล์มา) **ห้ามชี้ไป `library/<ชุด>/mc/`** เพราะ `tools/mc_voice.py` ของ samathi-vituntasa เรียงเลขไฟล์ใหม่เมื่อเพิ่มเรื่อง เพิ่มวันหรือแก้บทแล้วรันเครื่องมือนี้กับไฟล์คิวของ moradok
  - หน้าแรกแบ่งหัวข้อเป็นกล่องละ 7 วัน "รอบที่ N" (`per_box` ใน `moradok/index.json` ผู้ประสานงานขอ 19 ธ.ค. 2569) เพิ่มวันแล้วกล่องใหม่ขึ้นเอง · โครงการยาว 1 ปี จึงแสดงรอบปัจจุบันไว้บน ส่วนใต้ลิงก์ "กลับไปหน้าจับเวลา" มี "รอบถัดไป" และ "รอบที่ผ่านมา" แบบพับ
    - ตั้งแต่ v1.66 "รอบถัดไป" แสดงทุกรอบที่มีหัวข้อแล้ว ไม่ใช่แค่ 1 รอบ (ผู้ประสานงานสั่ง ให้ทีมตรวจล่วงหน้าได้ หน้ายาวไม่เป็นไร · ยืนยันอีกครั้ง 23 ธ.ค. 2569 ว่าไม่ต้องซ่อน)
  - เติมวันถัดไป: เพิ่มวันใน `days` (เลือกเรื่องที่ไม่ยาว จาก /library หรือชุด "สารคดีเผยแพร่เกียรติคุณ หลวงพ่อวิริยังค์" ของช่องสถาบัน ตอนละ 3 นาที **ใช้ได้ถึงตอนที่ 16 เท่านั้น** ผู้ประสานงานสั่ง 20 ธ.ค. 2569) ตอนนี้มีถึง 31 ม.ค. 2570 เติมอย่างช้าก่อนวันที่ 1 ก.พ. 2570 ธรรมะต่างแดนไม่เกิน 10 นาที (เกณฑ์ 23 ธ.ค. ดูข้างล่าง) เรื่องอื่นไม่เกินราว 5 นาที (เกณฑ์ 19 ธ.ค. 2569) · ก่อนเปิด PR ตรวจว่าไม่มีคลิปซ้ำกับวันก่อน ๆ (ผู้ประสานงานทัก 20 ธ.ค. 2569) ถ้าตั้งใจใช้ซ้ำ ให้ถามก่อน · ลิงก์ของ /moradok มีทั้ง `id` และ `date`
  - **มติคณะกรรมการบริหารหลักสูตร 23 ธ.ค. 2569 (อนุมัติโครงการแล้ว):** แต่ละวันรวมเวลาวิทิสาสมาธิแล้วควรได้ราว 8–10 นาที · ต้องส่งเนื้อหาคลิปและคำถอดเสียงให้ทีมกลั่นกรองตรวจก่อนปล่อย (ผู้ประสานงานแจ้ง 23 ธ.ค.: ก่อนส่งทีมกลั่นกรองต้องผ่านอีก 2 ขั้นตอนก่อน ผู้ประสานงานเป็นคนจัดการ · **ธรรมะจากต่างแดนไม่ต้องส่ง**) · ช่องทางเผยแพร่ยังประสานกันอยู่ มีข้อเสนอให้ทำแบบ podcast และให้เกิดเป็น community
  - **คิวปัจจุบัน 23 ธ.ค. 2569 – 31 ม.ค. 2570 เป็นธรรมะจากต่างแดนทั้งหมด วันละตอน เต็มตอน** (ผู้ประสานงานสั่ง 23 ธ.ค. 2569 ยอมให้เกินเกณฑ์ 8–10 นาที)
    - 23 ธ.ค. = ตอน 78 "วิทิสาสมาธิ" · 24 ธ.ค. – 25 ม.ค. = ตอน 1–9, 13, 14, 17, 20, 37–42, 44, 45, 47–49, 51, 55–57, 61, 62, 66, 68, 72 · 26–31 ม.ค. = ตอน 79–84
    - เกณฑ์เลือก: ยาวไม่เกิน 10 นาที (นาทีปัดทศนิยม 1 ตำแหน่ง ≤ 10.0) เพราะตอนที่ไม่เกิน 8 นาทีมีแค่ 15 ตอน · **ไม่ใช้ชุดมงคลสูตร** (ตอน 15, 16, 18, 19, 21–36, 237) · เรียงตามเลขตอน
    - **ข้ามช่วงนำ (v1.97 ผู้ประสานงานขอ 24 ธ.ค. 2569):** คลิปต่างแดนมีเพลงและเสียงแนะนำก่อนหลวงพ่อพูด ใส่ `"start": <วินาที>` ในขั้น `video` ให้เริ่มก่อนคำแรกราว 1–2 วินาที ครบทั้ง 40 ตอนแล้ว **เพิ่มวันใหม่ต้องใส่ `start` ด้วย** (หาจากคำว่า "สวัสดี" ในคำบรรยาย ถ้าคำบรรยายไม่มีให้ฟังเอง) · `minutes` ยังเป็นความยาวเต็มคลิป หน้า admin หัก `start` ให้เอง (v1.98) · หน้า admin ลิงก์ YouTube ไปที่จุดเริ่มเดียวกัน
    - รอบหน้า (เริ่ม 1 ก.พ. 2570): ต่อจากตอน 84 ด้วยตอนถัดไปที่เข้าเกณฑ์เดียวกัน
    - เอาออกจากคิวแล้ว ยังไม่ได้ใช้: ชีวประวัติ article-01, 02, 25, 37, 38 · วิธีนั่งสมาธิ · วิธีเดินจงกรม · เล่าประวัติหลวงปู่มั่น ตอน 1–2 · สารคดีเผยแพร่เกียรติคุณ ตอน 1–11, 13, 14 · ธรรมะต่างแดนตอน 106
    - แก้คำพิมพ์ผิดในชื่อ YouTube เฉพาะบนการ์ด: ตอน 45 "โคช้าง" → "คอช้าง", ตอน 82 "ที่ทึ่ทำให้" → "ที่ทำให้", ตอน 84 "ปราถณา" → "ปรารถนา"
- `moradok/about/class.json` พิธีกร AI อธิบายโครงการ (การ์ด 5 ใบ) พิธีกรไม่อ่านคำของหลวงพ่อ แสดงบนจอให้อ่านเอง
- **วรรคทองของหลวงพ่อ** (`quote` ใน index.json และการ์ดใน about) เทียบกับหน้า about ของเว็บสถาบันทุกตัวอักษรแล้ว 19 ธ.ค. 2569 (เครื่องหมายคำพูดครอบเฉพาะ "แต่ขออย่างเดียว ขอให้โยม ได้นั่งสมาธิ" ตามเว็บ)
- ปุ่มของวันนี้บอกชื่อเรื่องและนาที ก่อนวันแรกขึ้น "เริ่ม 22 ธันวาคม 2569" และกดไม่ได้ (กล่องรายวันยังเปิดได้) · วันที่ไม่มีหัวข้อเปิดหัวข้อล่าสุด · หน้าแรกมีปุ่มแชร์ตัวโครงการ อยู่ใต้ "รู้จักโครงการ" (ผู้ประสานงานขอ 19 ธ.ค. 2569)
- หน้าของแต่ละวันมีปุ่ม "รู้จักโครงการ มรดกสมาธิ" เหนือกล่องหัวข้อรายวัน ไปที่ `?set=about&from=<วันที่>` (ผู้ประสานงานขอ 20 ธ.ค. 2569) หน้า about เองไม่มีปุ่มนี้
- หน้าของแต่ละวัน: "ตอนใกล้เคียง" แสดงเฉพาะ 3 วันก่อนหน้า ไม่แสดงวันล่วงหน้า (ไม่เกินวันนี้) และเอาลิงก์ "ดูลำดับทั้งคิวแบบเร็ว (สำหรับทีม)" ออก (v1.95 ผู้ประสานงานขอ 23 ธ.ค. 2569) ทีมยังเปิด `?fast=1` เองได้ · library.html และ vituntasa.html ยังเป็นแบบเดิม
- หน้าจบของ /moradok ไม่มีชุดแชร์ (ผู้ประสานงานขอ 20 ธ.ค. 2569 ต่างจาก /library) · หน้าจบของ about กลับไปวันที่กดมา (`from`) ถ้าไม่มี `from` ไปหน้าแรกของโครงการ
- ✓ ทำแล้ว: เก็บวันที่ใน localStorage `samathi-moradok-done` เมื่อนาฬิกาวิทิสาสมาธิเดินจนจบ (ไม่นับกดข้ามหรือโหมดเร็ว) อยู่ในเครื่องของแต่ละคน ไม่ส่งออก
- **หน้าทีมงาน `/moradok-admin`** (`moradok-admin.html` ผู้ประสานงานขอ 24 ธ.ค. 2569): อ่าน `moradok/daily/class.json` แล้วแสดงรอบละ `per_box` วัน แต่ละวันมีลิงก์ของวัน ลิงก์คลิป YouTube ความยาวคลิป (นาที:วินาที จาก `minutes` ของขั้นคลิปหรือเสียงอ่าน) และเวลารวมโดยประมาณ วันที่รวมเกิน 10 นาทีเป็นสีเหลือง มีปุ่มคัดลอกลิงก์และคัดลอกรายการทั้งรอบ · **ดูได้อย่างเดียว ไม่มีรหัสผ่าน และเห็นหัวข้อล่วงหน้า** จึงห้ามลิงก์มาจากหน้าอื่น · `dayId()` และรูปแบบลิงก์ต้องตรงกับ `moradok.html` ถ้าแก้ที่หนึ่งต้องแก้อีกที่ · ไม่อยู่ใน `STATIC_ASSETS`
- ลิงก์แบบบันทึกจริงใส่ที่ `moradok/index.json` → `record_link.url` ที่เดียว (ยังเป็นค่าตัวอย่าง)
- service worker ข้าม `/moradok/` ไม่แคช ยังไม่มีลิงก์จาก `index.html` เข้าทางลิงก์ตรง `/moradok` ป้าย "ต้นแบบ" เอาออกแล้ว 23 ธ.ค. 2569 (v1.94 ผู้ประสานงานสั่งหลังกรรมการบริหารหลักสูตรอนุมัติโครงการ) ทั้งชื่อแท็บ ป้ายบนกล่อง และข้อความในขั้นที่ยังไม่พร้อม · ป้าย "โหมดดูเร็ว" ยังขึ้นเมื่อใช้ `?fast=1`

## vidisa76m.html — ต้นแบบ "วิทิสาสมาธิ 76 ล้านนาที" (/vidisa76m)

ผู้ประสานงานสั่ง 20 ธ.ค. 2569: หน้ารันคิวของโครงการ 76 ล้านนาที แต่ละวันมีอาจาริยวาท เช้า กลางวัน เย็น จบแล้วส่งเข้าหน้าบันทึกของระบบ 76 ล้านนาทีที่พระอาจารย์ไก่พัฒนา (`vitisa76m.samathi.online`) และกดเปิดจากแอปของระบบนั้นได้ด้วย
ชื่อภาษาอังกฤษของ "วิทิสา" ยังใช้ต่างกัน (สถาบัน vidisa, ระบบ 49 ล้านนาที vidhisa, ระบบ 76 ล้านนาที vitisa) ผู้ประสานงานให้ใช้ตามของแต่ละระบบไปก่อน หน้านี้ใช้ `vidisa76m`

- `vidisa76m.html` สร้างจาก `library.html` (ตัวเล่นเดียวกัน แก้บั๊กของตัวเล่นต้องดู `vituntasa.html` `library.html` `moradok.html` ด้วย) ต่างกันที่: โฟลเดอร์ `vidisa76m/`, ชุดคือช่วงของวัน `morning` / `noon` / `evening`, เลือกวันด้วยวันที่จริง, หน้าแรกเป็นกล่อง 3 ช่วงของวันนี้
- คิวของแต่ละช่วง `vidisa76m/<ช่วง>/class.json` (`samathi-class/1`): พิธีกรเปิด → เสียงอาจาริยวาท (mp3 + ข้อความบนจอ) → วิทิสาสมาธิ 5 นาที → ปุ่มบันทึก → อนุโมทนา หลังเสียงไม่มีบทเชิญของพิธีกร เพราะเสียงอาจาริยวาทเชิญทำวิทิสาสมาธิเองแล้ว
- **อาจาริยวาทวันละ 3 ช่วง** (ผู้ประสานงานเลือก 20 ธ.ค. 2569): เช้าใช้เรื่องใหม่ของวัน ถ้าไม่มีใช้เรื่องหมุนเวียน กลางวันและเย็นหมุนเวียนเรื่องที่มีเสียง คิวมีถึง 16 ม.ค. 2570 เติมก่อนวันที่ 17 ม.ค. (วันที่ไม่มีในคิวเปิดวันแรก) ด้วย `python3 tools/vidisa76m_queue.py --from <วัน> --until <วัน>` เมื่อมีเรื่องใหม่ใน /ajariyawat ให้รัน `python3 tools/vidisa76m_audio.py` แล้วรันเติมคิวซ้ำตั้งแต่วันของเรื่องนั้น วันก่อน `--from` ไม่ถูกแก้ · ช่วงวันที่ของโครงการจริงยังไม่กำหนด
- **ใช้ mp3 ไม่ใช้ YouTube Shorts** (ผู้ประสานงานสั่ง 20 ธ.ค. 2569): `vidisa76m/ajariyawat/<วัน>.mp3` + `.srt` ใช้ร่วมกันทั้ง 3 ช่วง ตัดจากเสียงของคลิปใน samathi-ajariyawat-short โดยตัดช่วง "ประจำวันที่ …" ออกเพราะเรื่องหมุนเวียนหลายวัน ไม่มีดนตรี ข้อความบนจอตามต้นฉบับทุกตัวอักษร · ปรับความดังเสียงสาลีและมณฑปให้เท่าเสียงพิธีกร (ราว -17 LUFS) ในสคริปต์ เพราะเสียงต้นทางของสาลีเบากว่าราว 9 dB · ตัวหนังสือช่วงอ่านใหญ่เท่าการ์ดของ /moradok about และขึ้นบรรทัดตามต้นฉบับ · ตัวเติมคิวอ่านรายการจาก `../samathi-ajariyawat-short/entries/` ไม่ต้องรอคลิป YouTube ของ /ajariyawat
- **จอทองของช่วงอ่าน (v1.85 ผู้ประสานงานขอ 21 ธ.ค. 2569 ตามคลิป "หลวงพ่อสอนว่า" ของสถาบัน แทนตัวหนังสือบนพื้นเข้มเดิมทั้งหมด):** ขั้น `audio` ใส่ class `gold` ที่ `#stage` แล้ววาด ชื่อสถาบัน → วงกลมภาพ → ชื่อผู้กล่าว → ป้าย → ข้อความตามเสียง (srt เดิม) ตั้งค่าที่ `reader_card` ใน `vidisa76m/index.json` · ท่อนชื่อผู้กล่าวใน srt ไม่ขึ้นซ้ำ แต่ขยายชื่อด้านบน ท่อนถัดไปมีป้าย "จากหนังสือ" · **`portrait` ยังว่าง วงกลมเป็นเส้นประ** ใส่ได้เฉพาะภาพถ่ายจริงที่สถาบันอนุญาต ห้ามภาพที่ AI สร้าง โลโก้สถาบันก็ยังไม่ใส่ · ป้าย "เสียงอ่าน AI" ต้องอยู่บนจอเสมอ
- ช่วงตามเวลาเครื่อง: ก่อน 11:00 เช้า · 11:00–15:59 กลางวัน · 16:00 เป็นต้นไป เย็น (`slotNow()`; ยังไม่ได้เทียบกับเกณฑ์ของระบบ 76 ล้านนาที)
- **หน้ารู้จักโครงการ** `/vidisa76m?set=about` (ผู้ประสานงานขอ 20 ธ.ค. 2569 แบบเดียวกับ /moradok): คิว `vidisa76m/about/class.json` การ์ด 6 ใบ ถ้อยคำมาจากเว็บไซต์ของโครงการ (vitisa76m.samathi.online) โดยเฉพาะส่วนเฉลิมพระเกียรติ ห้ามแต่งเพิ่ม · ปุ่มอยู่บนหน้าแรกและเหนือกล่องหัวข้อของทุกช่วง · `from` และ `fs` คือวันและช่วงที่กดมา จบแล้วกลับไปหน้านั้น · หน้าจบมีปุ่มสมัคร
- **โหมด 1 เข้าเอง:** `/vidisa76m` ปุ่มบันทึกเปิดหน้าบันทึกของระบบ 76 ล้านนาที (`record_link` ใน `vidisa76m/index.json`) ในแท็บใหม่ ผู้ใช้เข้าสู่ระบบและกดบันทึกเองที่นั่น
- **โหมด 2 เปิดจากแอป 76 ล้านนาที:** `/vidisa76m?slot=<morning|noon|evening>&return=<ลิงก์กลับ>` ปุ่มบันทึกและปุ่มหน้าจบพากลับไป `return` ในแท็บเดิม โดยเติม `from=samathi-clock&slot=…&date=…` และ `minutes=5` เมื่อนาฬิกาวิทิสาสมาธิเดินจนจบจริง (ข้อเสนอของฝั่งนี้ ระบบ 76 ล้านนาทียังไม่ได้อ่านค่าเหล่านี้)
  - `return` ใช้ได้เฉพาะลิงก์ https ของ host ใน `return.hosts` ของ `vidisa76m/index.json` ห้ามเอาการตรวจนี้ออก (กันคนทำลิงก์พาผู้ใช้ไปเว็บอื่น) ลิงก์กลับจำใน sessionStorage
  - หน้านี้ไม่ส่งข้อมูลเข้าระบบ 76 ล้านนาทีเอง และไม่รู้ว่าผู้ใช้เป็นใคร การบันทึกเป็นของระบบนั้น
- **หน้าแรกแบบ /moradok (v1.72 ผู้ประสานงานขอ 20 ธ.ค. 2569):** `/vidisa76m` แสดงวันนี้ `/vidisa76m?date=YYYY-MM-DD` แสดงวันนั้น (ลิงก์ของวัน ใช้แชร์) มี 3 ช่วงของวัน ชุดแชร์ของวัน (แชร์ / ส่งทาง LINE / คัดลอกลิงก์) ปุ่มสมัครร่วมโครงการ (`join` ใน index.json เป็นปุ่มเส้นทอง ไม่ใช่ปุ่มทองทึบ ผู้ประสานงานขอ 21 ธ.ค. 2569 ไม่ให้เด่นกว่ากล่องช่วงของวัน) แล้วกล่อง "รอบที่ N" รอบละ `per_box` วัน (7) รอบของวันที่เลือกเปิดไว้ รอบอื่นพับ แต่ละแถวคือหนึ่งวัน วงกลม ช ก ย เป็น ✓ เมื่อทำช่วงนั้นแล้ว · ลิงก์ที่แชร์ไม่มี `return` · หน้าของช่วง (`?slot=&date=`) มีชุดแชร์ของช่วงเอง ส่วนหน้าจบไม่มีชุดแชร์ (ผู้ประสานงานขอ 20 ธ.ค. 2569 แบบเดียวกับ /moradok)
- ✓ ทำแล้วของแต่ละช่วง: localStorage `samathi-vidisa76m-done` เมื่อนาฬิกาเดินจนจบ (ไม่นับกดข้ามหรือโหมดเร็ว)
- เสียงพิธีกร 6 บท ผู้ประสานงานยืนยันถ้อยคำ 20 ธ.ค. 2569 (ช่วงเย็นปิดด้วย "พบกันใหม่ในวันพรุ่งนี้") ทำด้วย `tools/mc_voice.py` ของ samathi-vituntasa เก็บใน `vidisa76m/<ช่วง>/mc/`
- service worker ข้าม `/vidisa76m/` ไม่แคช ยังไม่มีลิงก์จาก `index.html` เข้าทางลิงก์ตรง

## narak.html — ต้นแบบ "สมาธิน่ารัก" โหมดเยาวชน (/narak)

ผู้ประสานงานขอ 22 ธ.ค. 2569: โหมดเยาวชนแนวเกม สะสมแต้ม แลกไอเทม โดยยังรักษาแบรนด์ของสถาบันพลังจิตตานุภาพ รอบแรกทำเฉพาะ ซีน แต้ม ไอเทม และคำให้กำลังใจ
หน้าเดี่ยว ไม่ใช่ตัวเล่นคิว ไม่มีโฟลเดอร์ข้อมูล ใช้ `js/engine.js` `js/audio.js` และแบบ `vitisa` เดิม ไม่ได้แก้สามไฟล์นั้น ข้อมูลของเกมอยู่ในค่าคงที่ต้นไฟล์ (`SCENES` `ITEMS` `LEVELS` `CHEER_BEFORE` `CHEER_AFTER`)

- **แต้มได้จากการนั่งครบเวลาเท่านั้น:** นาทีละ 10 แต้ม (เลือก 3 หรือ 5 นาที) รอบแรกของวัน +20 วันต่อเนื่อง +5 ต่อวัน สูงสุด 7 วัน รับแต้มได้วันละ 3 รอบ (`DAILY_CAP`) รอบถัดไปนั่งได้แต่ไม่ได้แต้ม กด "เลิกรอบนี้" ไม่ได้แต้ม ห้ามเพิ่มแต้มจากการแตะจอ เปิดแอป หรือดูอะไร
- **ไม่มีเงินจริง ไม่มีการสุ่มไอเทม ไม่มีอันดับแข่งกับคนอื่น ไม่มีบัญชี** ทุกอย่างอยู่ใน localStorage `samathi-narak` ของเครื่องนั้น
- **ซีน 4 แบบ** (2 แบบแรกฟรี) วาดด้วย SVG ในหน้าเอง ไม่ใช้ภาพจากภายนอก ตัวละครเป็นรูปทรงง่าย ๆ ไม่ใช่บุคคลจริง **ไอเทม 8 ชิ้น** เป็นอีโมจิวางตามตำแหน่งที่กำหนด
- **คำให้กำลังใจ** เป็นชุดที่เขียนไว้ล่วงหน้า ไม่ให้ AI แต่งสด และไม่ใช่คำสอนธรรมะ แก้หรือเพิ่มต้องให้ผู้ประสานงานเห็นชอบ ยังไม่มีเสียง
- **iOS:** ปุ่ม "เริ่มวิทิสาสมาธิ" เรียก `engine.start()` ในจังหวะกด ห้ามมี `await` ก่อนบรรทัดนั้น
- `?fast=1` โหมดสาธิต รอบละ 12 วินาที **ให้แต้มเหมือนนั่งจริง** (ต่างจากหน้าอื่น เพื่อให้ทีมและที่ประชุมดูการให้แต้มได้) หน้าจอบอกว่าเป็นโหมดสาธิต · `?debug=1` ใช้ได้
- **ยังไม่ทำ (รอบสอง ผู้ประสานงานให้รอ):** AI จับการหลับตาด้วยกล้อง (ต้องทำงานในเครื่อง ปิดไว้เป็นค่าเริ่มต้น และให้สถาบันเห็นชอบก่อน เพราะเป็นกล้องส่องหน้าเยาวชน) และอ่านชีพจรจากนาฬิกา (เว็บทำได้บางเครื่องเท่านั้น ต้องตรวจก่อนลงมือ)
- ยังไม่มีลิงก์จาก `index.html` เข้าทางลิงก์ตรง `/narak` ป้าย "ต้นแบบ · โหมดเยาวชน · รอสถาบันอนุญาตก่อนเผยแพร่" ให้คงไว้จนผู้ประสานงานยืนยัน

## sukjai.html — ต้นแบบ "สุขใจ" ส่งธรรมะวันสำคัญให้กัน (/sukjai)

ผู้ประสานงานขอ 24 ธ.ค. 2569: ในปีหนึ่งมีวันสำคัญมาก ทั้งวันทั่วไปและวันสำคัญของสถาบัน ให้ส่งหากันได้ ผู้รับได้ธรรมะสั้น ๆ แบบอาจาริยวาท แล้วทำวิทิสาสมาธิ 5 นาที (แนวการ์ดอวยพรที่มีชื่อผู้ส่ง)
หน้าเดี่ยว โครงจาก `ajariyawat.html` ใช้ `js/engine.js` `js/audio.js` และแบบ `vitisa` เดิม ไม่ได้แก้สามไฟล์นั้น

- **ลิงก์:** `/sukjai?d=<รหัสวัน>&from=<ชื่อผู้ส่ง>` → หน้าของฝาก "แตะเพื่อเปิด" → ข้อความขึ้นทีละบรรทัด พร้อมชื่อผู้กล่าวและที่มา → หน้าสะพาน → วิทิสาสมาธิ 5 นาที → หน้าจบมีปุ่ม "ส่งต่อให้คนอื่น" · ไม่มี `d` (หรือวันนั้นยังไม่มีเนื้อหา) = หน้าผู้ส่ง: เลือกวัน ใส่ชื่อ แชร์ / ส่งทาง LINE / คัดลอกลิงก์
- **วันสำคัญ:** `sukjai/days.json` (`id`, `name`, `date`, `group`, `scene`, `entry`, `confirm`) วันที่มี `confirm` คือวันที่หรือชื่อวันที่ยังต้องยืนยัน (วันพระตามจันทรคติ และวันของสถาบัน) `id` อยู่ในลิงก์ที่แชร์ไปแล้ว **ห้ามเปลี่ยน** วันที่ใช้เรียงลำดับเท่านั้น ต้องแก้ทุกปี
- **เนื้อหาเป็นตัวอย่าง:** `entry` ชี้ไปรายการใน `ajariyawat/entries.json` ตามวันที่ ไม่คัดลอกข้อความมาไว้ และไม่แก้ถ้อยคำ การจับคู่วันกับข้อความผู้ช่วยเลือกไว้เป็นตัวอย่าง 6 วัน (รวมวันคริสต์มาส 25 ธ.ค. ผู้ประสานงานขอเพิ่ม 24 ธ.ค. 2569) **สถาบันจะเลือกเนื้อหาของแต่ละวันเอง** วันที่ไม่มี `entry` แสดงว่า "รอสถาบันเลือกเนื้อหา" และกดไม่ได้ · **ถ้าอาจาริยวาทของวันนั้นเองมีเสียงแล้ว ใช้ของวันนั้นแทนเรื่องตัวอย่าง** (v2.14 ผู้ประสานงานตัดสิน 30 ธ.ค. 2569 "ทุกอัน ถ้ามีเสียงของวันมาใหม่ ก็เปลี่ยนมาใช้เสียงของวันได้เลย"): หน้าเลือกเองตอนโหลดจาก `date` ของวัน เฉพาะวันที่มี `entry` อยู่แล้ว วันคริสต์มาสจึงเป็นเรื่องของ 25 ธ.ค. 2569 (แก้ใน days.json ด้วย) วันที่ไม่มี `entry` ยังปิดตามเดิม · `date` ใน days.json ต้องเป็นวันจริงของปีนั้น ไม่อย่างนั้นจะหยิบเรื่องผิดวัน
- **ชื่อไทยในลิงก์อ่านออก (v2.03 ผู้ประสานงานขอ 24 ธ.ค. 2569):** `readableParam()` ไม่แปลงตัวอักษรไทยเป็น `%E0%B8…` เข้ารหัสเฉพาะอักขระ ASCII ที่ทำให้ลิงก์ขาด ช่องว่างเป็น `+` · `d` อยู่หน้า `from` เสมอ ถ้าแอปใดตัดลิงก์ตรงตัวอักษรไทย ผู้รับยังเปิดวันที่ถูกได้ เพียงไม่มีชื่อ · ปุ่ม "แชร์" ส่งลิงก์รวมในข้อความ ไม่ใช้ช่อง `url` ของ `navigator.share` เพราะเบราว์เซอร์จะแปลงกลับ · ลิงก์เก่าแบบเข้ารหัสยังเปิดได้
- **ชื่อผู้ส่งมาจากลิงก์ ใครก็พิมพ์ได้:** `cleanName()` ตัดอักขระควบคุมและวงเล็บมุม ไม่รับข้อความที่เป็นลิงก์ จำกัด 24 ตัวอักษร และแสดงด้วย `textContent` เท่านั้น ห้ามเปลี่ยนเป็น `innerHTML` ชื่อไม่ถูกเก็บที่ใด ไม่มีการติดตามผู้ใช้
- **เสียง (v2.03 ผู้ประสานงานขอ 24 ธ.ค. 2569):** แตะ "แตะเพื่อเปิด" แล้วเล่น `sukjai/audio/<entry>.mp3` ไฟล์เดียว = ระฆัง + ดนตรีคลอเบา ๆ + เสียง AI อ่าน (ข้อความ ผู้กล่าว ที่มา คำเชิญทำวิทิสาสมาธิ) ผสมไว้ล่วงหน้าเพราะหน้าเว็บมี `<audio>` ตัวเดียว ห้ามเพิ่มตัวที่สองเพื่อเล่นดนตรี · ทำด้วย `python3 tools/sukjai_audio.py` (ต้องมี ffmpeg และ numpy) เสียงอ่านใช้ไฟล์ของ /vidisa76m (`vidisa76m/ajariyawat/<วัน>.mp3`) ไม่ทำเสียงใหม่ ดนตรีและระฆังสังเคราะห์เอง สูตรเดียวกับ `tools/music.py` ของ samathi-ajariyawat-short · `sukjai/audio/index.json` เก็บความยาวและช่วงนำ (`lead` 3 วินาที) · บรรทัดบนจอขึ้นตามเวลาใน `vidisa76m/ajariyawat/<วัน>.srt` บวก `lead` ห้ามย้ายหรือเปลี่ยนชื่อไฟล์ srt นั้นโดยไม่แก้ที่นี่ · เพิ่มวันหรือเปลี่ยน `entry` แล้วต้องรันเครื่องมือนี้ วันที่ไม่มีไฟล์เสียงแสดงข้อความอย่างเดียว · ดนตรีเริ่มก่อนแตะไม่ได้ เบราว์เซอร์ไม่ให้เล่นเสียงก่อนผู้ใช้แตะ · ป้าย "เสียงอ่าน AI" ต้องอยู่บนจอขณะอ่าน
- **จออ่าน (v2.06 ผู้ประสานงานขอ 24 ธ.ค. 2569):** จอทองเหมือนช่วงอ่านของ `/vidisa76m` ทุกส่วน (ชื่อสถาบัน วงกลมภาพ ชื่อผู้กล่าว ป้าย ข้อความทีละท่อนตามเสียง) อ่านค่าจาก `reader_card` ใน `vidisa76m/index.json` ใส่ `portrait` ที่เดียวขึ้นทั้งสองหน้า กติกาภาพตามหัวข้อ `/vidisa76m` · CSS `.r-*` คัดลอกมา แก้แล้วต้องแก้ทั้งสามหน้า (`/vidisa76m`, `/sukjai`, `/ajariyawat`) · ข้อความมาจาก `ajariyawat/entries.json` ส่วน srt ใช้แบ่งท่อนและจับเวลา · ป้าย "เสียงอ่าน AI · เนื้อหาตัวอย่าง" ต้องอยู่บนจอ
- **ดนตรีคลอหน้าของฝาก (v2.04 ผู้ประสานงานขอ 24 ธ.ค. 2569):** `sukjai/audio/ambient.mp3` (40 วินาที วนเอง ทำด้วย `tools/sukjai_audio.py`) หน้าลองเล่นทันทีที่เปิดลิงก์ **เบราว์เซอร์มือถือส่วนใหญ่ รวม iPhone ทุกเครื่อง ไม่ให้มีเสียงก่อนผู้ใช้แตะ** จึงได้ยินเองเฉพาะบางเครื่อง (เช่น คอมพิวเตอร์ที่เคยเปิดเสียงของเว็บนี้) ถ้าถูกกัน หน้าจะขึ้น "แตะที่จอหนึ่งครั้ง เพื่อเปิดเสียงดนตรี" และเริ่มดนตรีเมื่อแตะที่ว่าง · แตะ "แตะเพื่อเปิด" แล้วเสียงของวันเล่นแทน · โหมดดูเร็วไม่มีดนตรี
- **ฉาก** 4 แบบ (`dawn` `moon` `water` `gold`) วาดด้วย SVG ในหน้าเอง ไม่ใช้ภาพจากภายนอก ไม่มีรูปบุคคล
- **iOS:** ปุ่ม "แตะเพื่อเปิด" เป็น gesture เดียวของทั้งลำดับ เล่น `silence` ผ่าน bank แบบ synchronous ในจังหวะแตะ ห้ามมี `await` ก่อนบรรทัดนั้น
- นาทีสะสมเก็บใน localStorage `samathi-sukjai-minutes` เมื่อนาฬิกาเดินจนจบ · `?fast=1` โหมดดูเร็ว (ไม่นับนาที) · `?debug=1` ใช้ได้
- ภาพตัวอย่างลิงก์ใน LINE เหมือนกันทุกวัน เพราะเป็นเว็บไฟล์นิ่ง ถ้าต้องการภาพและชื่อวันต่างกันต้องมีหน้าแยกต่อวันหรือ Worker
- service worker ข้าม `/sukjai/` ไม่แคช ยังไม่มีลิงก์จาก `index.html` เข้าทางลิงก์ตรง ป้าย "ต้นแบบ · เนื้อหาตัวอย่าง รอสถาบันเลือก" ให้คงไว้จนผู้ประสานงานยืนยัน

### ออกจากหน้าแล้วเสียงต้องเงียบ (v2.10–v2.11 — ทุกหน้า ยกเว้นหน้าแรก `/`)

ทีมแจ้ง 25 ธ.ค. 2569: ปิดเบราว์เซอร์ของ LINE แล้วเสียงและตัวจับเวลายังเดินอยู่ เดิมทุกหน้าจัดการเฉพาะตอนกลับมา (`visibilitychange` → visible) ไม่มีหน้าใดหยุดเมื่อออก
- `leave(why)` ถูกเรียกจาก 3 ทาง: `visibilitychange` เป็น hidden · `pagehide` · หน้าไม่ถูกวาดเกิน 4 วินาที (`requestAnimationFrame` ไม่เดิน ใช้เพราะเบราว์เซอร์ในแอปบางตัวปิดหน้าต่างโดยไม่ส่ง event) `?debug=1` บันทึกว่าออกเพราะทางใด
- ผล: หน้าแรกของฝาก = ดนตรีคลอหยุด กลับมาแล้วเล่นต่อ · กำลังอ่านหรือหน้าสะพาน = หยุดเสียง กลับไปหน้าแรก (/ajariyawat กลับหน้ารายการ) ให้แตะใหม่ · กำลังนับ = `engine.pause()` กลับมากด "ทำต่อ" · ระฆังท้ายเงียบ
- **ผลข้างเคียงที่ตั้งใจ:** ล็อกจอหรือสลับแอประหว่างนับ นาฬิกาจะหยุดชั่วคราว (จอติดเองด้วย wake lock อยู่แล้ว) ถ้าผู้ประสานงานต้องการให้นับต่อเมื่อล็อกจอ ต้องแยกกรณี ซึ่งหน้าเว็บแยก "ล็อกจอ" กับ "ปิดเบราว์เซอร์ในแอป" ไม่ได้
- **ทุกหน้า ยกเว้นหน้าแรก `/`** (v2.11 ผู้ประสานงานสั่ง 25 ธ.ค. 2569 "ขอทุกหน้า เฉพาะ / ให้เป็นแบบเดิม"): หน้าแรกไม่มีโค้ดนี้ ทีมงานใช้จับเวลาในหลักสูตร ต้องนับต่อเมื่อสลับแอป ห้ามใส่
  - หน้าตัวเล่นคิว (/vituntasa /library /moradok /vidisa76m): เท่ากับกดปุ่มหยุดชั่วคราว (`paused = true; current.pause()`) คลิป เสียงอ่าน เสียงพิธีกร การ์ด และนาฬิกาหยุด กลับมากดปุ่มเรียนต่อ ขั้นที่รอให้กดไม่ถูกกดแทน · ถ้าออกตอนระฆังหรือเสียงนำท้ายรอบ (engine อยู่ในช่วง closing หยุดชั่วคราวไม่ได้) เสียงถูกตัด และขั้นถัดไปรออยู่
  - /shorts: กำลังดูคลิปหรือหน้าสะพาน = กลับหน้ารายการ · กำลังนับ = หยุดชั่วคราว
  - /narak: กำลังนับ = หยุดชั่วคราว รอบที่ยังไม่ครบไม่ได้แต้มตามกติกาเดิม
- โค้ดชุดนี้คัดลอกเก้าหน้า (ส่วน `leave()` ต่างกันตามหน้า ส่วนที่เหลือเหมือนกัน) แก้แล้วต้องแก้ทุกหน้า หน้าใหม่ที่มีเสียงหรือนาฬิกาต้องใส่ด้วย

## sawasdee.html — ต้นแบบ "สวัสดี" คำสวัสดีประจำวันพร้อมธรรมะ (/sawasdee)

ผู้ประสานงานขอ 25 ธ.ค. 2569: คล้าย /sukjai แต่ใช้ได้ทุกวัน สีพื้นตอนบรรยายธรรมเป็นสีประจำวัน และภาพหน้าแรกเปลี่ยนตามวัน
สร้างจาก `sukjai.html` (หน้าเดี่ยว ใช้ `js/engine.js` `js/audio.js` และแบบ `vitisa` เดิม ไม่ได้แก้สามไฟล์นั้น) แก้บั๊กของลำดับอ่านและเสียงต้องดูทั้งสองหน้า

- **ลิงก์:** `/sawasdee?d=<YYYY-MM-DD>&from=<ชื่อผู้ส่ง>` → หน้า "สวัสดีวัน…" แตะเพื่อเปิด → ธรรมะทีละท่อนตามเสียง → หน้าสะพาน → วิทิสาสมาธิ 5 นาที → ส่งต่อ · `d` คือวันที่ส่ง เปิดวันหลังก็ยังเป็นคำสวัสดีของวันนั้น · ไม่มี `d` หรือวันที่ไม่จริง = หน้าผู้ส่ง: แถบ 7 วันเริ่มที่วันนี้ (ส่งล่วงหน้าได้ และใช้ดูสีกับภาพของแต่ละวัน) ใส่ชื่อ แชร์ / ส่งทาง LINE / คัดลอกลิงก์
- **สีและภาพอยู่ในค่าคงที่ `DAYS`** ต้นสคริปต์ หนึ่งรายการต่อวันในสัปดาห์: อาทิตย์แดง จันทร์เหลือง อังคารชมพู พุธเขียว พฤหัสบดีส้ม ศุกร์ฟ้า เสาร์ม่วง · `sky` ไล่สีหน้าแรก `art` ภาพหน้าแรก (วาดด้วย SVG ใน `sceneSvg()` ไม่ใช้ภาพจากภายนอก ไม่มีรูปบุคคล) `r` สีของจออ่าน 7 ค่า ตั้งเป็นตัวแปร `--r-*` ตอนเปิดจออ่าน · ตัวหนังสือของจออ่านต้องเข้มบนพื้นอ่อนเสมอ เปลี่ยนสีแล้วต้องดูว่ายังอ่านออก
- **จออ่าน:** โครง `.r-*` เดียวกับ /vidisa76m /sukjai /ajariyawat แต่ที่นี่สีมาจากตัวแปร ถ้าแก้โครงที่หน้าอื่นให้ดูหน้านี้ด้วย · อ่าน `reader_card` จาก `vidisa76m/index.json` เหมือนกัน
- **ธรรมะของวัน:** อาจาริยวาทของวันนั้นใน `ajariyawat/entries.json` ถ้ามีและมีเสียงแล้ว (v2.13: วันที่ขึ้นข้อความก่อนและยังรอเสียง เช่น 26–28 ธ.ค. 2569 ใช้เรื่องหมุนเวียนไปก่อน พอมีเสียงจะเปลี่ยนเป็นเรื่องของวันนั้นเอง) ไม่มีก็หมุนเวียนเรื่องที่มีเสียง โดยวันเดียวกันได้เรื่องเดิมเสมอ (`makeDay()`) ข้อความไม่คัดลอกมาไว้ ไม่แก้ถ้อยคำ · **เพิ่มหรือลดจำนวนเรื่องที่มีเสียงแล้ว เรื่องของวันที่ไม่มีอาจาริยวาทของตัวเองจะเปลี่ยน** ลิงก์เก่าของวันเหล่านั้นจึงอาจได้เรื่องใหม่ **ผู้ประสานงานตัดสิน 30 ธ.ค. 2569 ว่าไม่ต้องทำตารางจับคู่ให้คงที่** มีเสียงของวันมาเมื่อไรก็เปลี่ยนมาใช้ของวันนั้นได้เลย
- **เสียง:** ใช้ไฟล์ของ /sukjai (`sukjai/audio/<วัน>.mp3`, `ambient.mp3`, `index.json`) และซับของ /vidisa76m ไม่มีไฟล์ของตัวเอง ห้ามย้ายหรือเปลี่ยนชื่อไฟล์เหล่านั้นโดยไม่แก้ที่นี่
- ชื่อผู้ส่ง ลิงก์ชื่อไทยอ่านออก ดนตรีคลอหน้าแรก และกติกา iOS เหมือน /sukjai ทุกข้อ (`cleanName()` `readableParam()` ห้ามมี `await` ก่อนเล่นเสียงในจังหวะแตะ) · ป้าย "เสียงอ่าน AI" ต้องอยู่บนจอขณะอ่าน
- นาทีสะสมเก็บใน localStorage `samathi-sawasdee-minutes` · `?fast=1` `?debug=1` ใช้ได้
- ไม่มีโฟลเดอร์ข้อมูลของตัวเอง ยังไม่มีลิงก์จาก `index.html` เข้าทางลิงก์ตรง ป้าย "ต้นแบบ" ให้คงไว้จนผู้ประสานงานยืนยัน

## js/tv.js — โหมดทีวี (รีโมต) ของ /ajariyawat และ /vituntasa

- เปิดเองเมื่อเบราว์เซอร์เป็นทีวี (Tizen, webOS, Android TV, Fire TV ฯลฯ), ใส่ `?tv=1` หรือกดลูกศรครั้งแรก (`?tv=0` ปิดการตรวจจากเบราว์เซอร์) ใส่ class `tv` ที่ `<html>`: ตัวหนังสือใหญ่ตามความกว้างจอ มีกรอบทองบอกปุ่มที่เลือก
- ลูกศรเลื่อนไปปุ่มที่ใกล้ที่สุดตามทิศในจอที่ active, OK กดปุ่มนั้น, ย้อนกลับ/Esc กดปุ่ม `data-tv-back`, ปุ่มเล่น/หยุดของรีโมตกดปุ่ม `data-tv-playpause`
- ปุ่มแรกที่เลือกเมื่อเปลี่ยนจอ: `data-tv-primary` แล้ว `.btn-main` แล้วปุ่มแรก จอที่มี `data-tv-idle` (คลิปเต็มจอของ /ajariyawat) ไม่เลือกปุ่มจนกว่าจะกดลูกศร กด OK ตอนไม่มีปุ่มที่เลือกจะกด `data-tv-ok` (ปุ่มล่างของ /vituntasa = ไปต่อ/หยุดชั่วคราว)
- iframe ของ YouTube ตั้ง `tabindex=-1` กันรีโมตติดในคลิป หน้าแรก `/` ไม่โหลดไฟล์นี้

## แนวคิดระยะยาว

`docs/CONCEPT.md`: Samathi Clock รองรับกิจกรรมและหลักสูตรออนไลน์ในหน้าแยก **หน้าแรก `/` คงเดิมเสมอ** เพราะทีมงานใช้จับเวลาในหลักสูตรต่าง ๆ
