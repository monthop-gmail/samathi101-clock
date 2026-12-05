// ทดสอบ state machine ของ js/engine.js ด้วยนาฬิกาและเสียงปลอม — รัน: node tests/engine.test.js
// (ไม่ครอบคลุมพฤติกรรมเสียง/wake lock บน iOS จริง ส่วนนั้นยังต้องเดินตาม test-script.md)
'use strict';
const assert = require('assert');
const { createEngine, PHASE } = require('../js/engine.js');
const CONFIG = require('../js/profiles.js');

const DURATION = { chime: 2400, alert: 1500, walkStart: 15200, walkEnd: 17800, sitStart: 50300, sitEnd: 74600 };
const profile = (id) => CONFIG.profiles.find((p) => p.id === id);

function makeWorld() {
  let now = 1000000, seq = 0;
  const timers = new Map();
  const clock = {
    now: () => now,
    setTimeout: (fn, ms) => { timers.set(++seq, { at: now + ms, fn }); return seq; },
    clearTimeout: (id) => timers.delete(id),
    setInterval: (fn, ms) => { timers.set(++seq, { at: now + ms, fn, every: ms }); return seq; },
    clearInterval: (id) => timers.delete(id)
  };
  const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
  async function advance(ms) {
    const end = now + ms;
    for (;;) {
      let next = null;
      for (const [id, t] of timers) if (t.at <= end && (!next || t.at < next.t.at)) next = { id, t };
      if (!next) break;
      now = next.t.at;
      if (next.t.every) next.t.at += next.t.every; else timers.delete(next.id);
      next.t.fn();
      await flush();
    }
    now = end;
    await flush();
  }
  const log = [];
  const playing = new Map();
  const audio = {
    play: (key) => new Promise((resolve) => {
      log.push(key);
      const id = clock.setTimeout(() => { playing.delete(key); resolve('ended'); }, DURATION[key]);
      playing.set(key, () => { clock.clearTimeout(id); playing.delete(key); resolve('cancelled'); });
    }),
    fire: (key) => log.push(key),
    stopAll: () => [...playing.values()].forEach((stop) => stop())
  };
  const wake = { on: false };
  const statuses = [];
  const engine = createEngine({
    audio, clock, messages: CONFIG.messages, sleepAlertEverySec: CONFIG.sleepAlertEverySec,
    wakeLock: { enable: () => { wake.on = true; }, disable: () => { wake.on = false; } },
    onStatus: (text) => statuses.push(text)
  });
  return { engine, advance, flush, log, playing, wake, statuses, s: () => engine.getState() };
}

const tests = {
  async 'จับเวลาธรรมดา: ระฆัง → นับ → ระฆัง → done'() {
    const w = makeWorld();
    w.engine.select(profile('timer'));
    w.engine.start(); await w.flush();
    assert.strictEqual(w.s().phase, PHASE.OPENING);
    await w.advance(2400);
    assert.strictEqual(w.s().phase, PHASE.COUNTING);
    assert.strictEqual(w.s().remainingSec, 900);
    await w.advance(900 * 1000);
    assert.strictEqual(w.s().phase, PHASE.CLOSING);
    assert.ok(w.wake.on, 'ต้องถือ wake lock ระหว่างปิดท้าย');
    await w.advance(2400);
    assert.strictEqual(w.s().phase, PHASE.DONE);
    assert.ok(!w.wake.on);
    assert.deepStrictEqual(w.log, ['chime', 'alert', 'alert', 'chime']); // เตือนหลับที่ 10:00 และ 05:00
  },

  async 'นั่งสมาธิ: นาฬิกาค้างจนเสียงนำจบ แล้วได้เวลาเต็ม'() {
    const w = makeWorld();
    w.engine.select(profile('sit'));
    w.engine.start(); await w.flush();
    await w.advance(2400 + 50000);
    assert.strictEqual(w.s().phase, PHASE.OPENING);
    assert.strictEqual(w.s().remainingSec, 1800);
    await w.advance(300);
    assert.strictEqual(w.s().phase, PHASE.COUNTING);
    await w.advance(1800 * 1000 + 2400 + 4900);
    assert.ok(!w.playing.has('sitEnd'), 'ต้องเว้น 5 วินาทีหลังระฆัง');
    await w.advance(100);
    assert.ok(w.playing.has('sitEnd'));
    await w.advance(74600);
    assert.strictEqual(w.s().phase, PHASE.DONE);
  },

  async 'เดินจงกรม: เว้น 15 วินาทีก่อนแผ่เมตตา และใช้กับเวลาที่ปรับเองได้'() {
    const w = makeWorld();
    w.engine.select(profile('walk'), 1);
    assert.strictEqual(w.s().guideEnabled, true);
    w.engine.start(); await w.flush();
    await w.advance(2400 + 15200 + 60000 + 2400);
    assert.strictEqual(w.s().phase, PHASE.CLOSING);
    assert.ok(!w.playing.has('walkEnd'));
    await w.advance(14900);
    assert.ok(!w.playing.has('walkEnd'));
    await w.advance(100);
    assert.ok(w.playing.has('walkEnd'));
    await w.advance(17800);
    assert.strictEqual(w.s().phase, PHASE.DONE);
  },

  async 'กดเริ่มซ้ำหลังจบรอบ ต้องได้รอบใหม่เต็มเวลา (เดิมค้างที่ 00:00)'() {
    const w = makeWorld();
    w.engine.select(profile('timer'));
    w.engine.start(); await w.flush();
    await w.advance(2400 + 900000 + 2400);
    assert.strictEqual(w.s().phase, PHASE.DONE);
    w.engine.start(); await w.flush();
    assert.strictEqual(w.s().remainingSec, 900);
    await w.advance(2400 + 10000);
    assert.strictEqual(w.s().phase, PHASE.COUNTING);
    assert.strictEqual(w.s().remainingSec, 890);
  },

  async 'เริ่ม → รีเซ็ตระหว่างระฆัง → เริ่ม: ห้ามนับระหว่างเสียงนำ'() {
    const w = makeWorld();
    w.engine.select(profile('sit'));
    w.engine.start(); await w.flush();
    await w.advance(700);
    w.engine.reset();
    w.engine.start(); await w.flush();
    await w.advance(9000);
    assert.strictEqual(w.s().phase, PHASE.OPENING);
    assert.strictEqual(w.s().remainingSec, 1800);
  },

  async 'ดับเบิลแท็ปปุ่มเริ่ม: ลำดับเดียว ระฆังครั้งเดียว'() {
    const w = makeWorld();
    w.engine.select(profile('sit'));
    w.engine.start(); w.engine.start(); await w.flush();
    await w.advance(9000);
    assert.strictEqual(w.s().phase, PHASE.OPENING);
    assert.deepStrictEqual(w.log, ['chime', 'sitStart']);
  },

  async 'หยุดชั่วคราวแล้วต่อ: เวลาเดินต่อจากเดิม ไม่มีระฆังซ้ำ'() {
    const w = makeWorld();
    w.engine.select(profile('timer'));
    w.engine.start(); await w.flush();
    await w.advance(2400 + 100000);
    w.engine.pause();
    assert.strictEqual(w.s().phase, PHASE.PAUSED);
    assert.ok(w.wake.on, 'pause ยังต้องถือ wake lock');
    await w.advance(60000);
    assert.strictEqual(w.s().remainingSec, 800);
    w.engine.start(); await w.flush();
    await w.advance(10000);
    assert.strictEqual(w.s().remainingSec, 790);
    assert.deepStrictEqual(w.log, ['chime']);
  },

  async 'หยุดระหว่างเสียงนำ: เสียงเงียบทันที และไม่มีอะไรเดินต่อเอง'() {
    const w = makeWorld();
    w.engine.select(profile('sit'));
    w.engine.start(); await w.flush();
    await w.advance(2400 + 5000);
    assert.ok(w.playing.has('sitStart'));
    w.engine.pause(); await w.flush();
    assert.strictEqual(w.playing.size, 0);
    await w.advance(120000);
    assert.strictEqual(w.s().phase, PHASE.PAUSED);
    assert.strictEqual(w.s().remainingSec, 1800);
  },

  async 'รีเซ็ตหลังปรับเวลาเอง กลับไปเวลาที่ปรับ ไม่ใช่ 15 นาที'() {
    const w = makeWorld();
    w.engine.select(profile('timer'), 45);
    w.engine.start(); await w.flush();
    await w.advance(2400 + 30000);
    w.engine.reset();
    assert.strictEqual(w.s().remainingSec, 45 * 60);
    assert.ok(!w.wake.on);
  },

  async 'sync() ระหว่างช่วงเว้นหลังระฆัง: ไม่ยิงเสียงแผ่เมตตาก่อนเวลา'() {
    const w = makeWorld();
    w.engine.select(profile('walk'), 1);
    w.engine.setGuideEnabled(true);
    w.engine.start(); await w.flush();
    await w.advance(2400 + 15200 + 60000 + 2400 + 1000);
    assert.ok(!w.playing.has('walkEnd'));
    w.engine.sync(); await w.flush(); // ยังไม่ครบกำหนด ต้องไม่ยิงก่อนเวลา
    assert.ok(!w.playing.has('walkEnd'));
  },

  async 'ปิดเสียงนำ: ไม่มีเสียงนำทั้งก่อนและหลัง'() {
    const w = makeWorld();
    w.engine.select(profile('walk'), 1);
    w.engine.setGuideEnabled(false);
    w.engine.start(); await w.flush();
    await w.advance(2400 + 60000 + 2400);
    assert.strictEqual(w.s().phase, PHASE.DONE);
    assert.deepStrictEqual(w.log, ['chime', 'chime']);
  }
};

(async () => {
  let failed = 0;
  for (const [name, fn] of Object.entries(tests)) {
    try { await fn(); console.log('ok   ', name); }
    catch (e) { failed++; console.log('FAIL ', name, '\n      ', e.message); }
  }
  console.log(failed ? `\n${failed} failed` : `\nall ${Object.keys(tests).length} passed`);
  process.exit(failed ? 1 : 0);
})();
