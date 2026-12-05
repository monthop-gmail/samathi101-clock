// Session engine — state machine ของหนึ่งรอบการปฏิบัติ ไม่รู้จัก DOM และไม่รู้จัก "แบบ" ใดเป็นพิเศษ
// พฤติกรรมทั้งหมดมาจาก profile (js/profiles.js) ที่ส่งเข้ามาทาง select()
//
//   idle ──start──▶ opening (ระฆัง → เสียงนำ) ──▶ counting ──หมดเวลา──▶ closing (ระฆัง → เว้น → เสียงนำท้าย) ──▶ done
//                      └──────pause──────▶ paused ◀──pause──┘
//
// กฎที่ห้ามทำหาย (ที่มาอยู่ใน CLAUDE.md หัวข้อ iOS):
//   - นับเวลาจาก deadline ของนาฬิกาจริงเสมอ ห้ามนับจากจำนวน tick
//   - ทุก await ต้องเช็ก run ซ้ำ ลำดับเสียงที่ถูกยกเลิกแล้วห้ามกลับมาทำอะไรต่อ
//   - wakeLock.enable() และ audio.play('chime') ต้องถูกเรียกแบบ synchronous ภายใน start() (user gesture)
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SamathiEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const PHASE = {
    IDLE: 'idle', OPENING: 'opening', COUNTING: 'counting',
    PAUSED: 'paused', CLOSING: 'closing', DONE: 'done'
  };

  const realClock = {
    now: () => Date.now(),
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (id) => clearTimeout(id),
    setInterval: (fn, ms) => setInterval(fn, ms),
    clearInterval: (id) => clearInterval(id)
  };

  function createEngine(deps) {
    const audio = deps.audio;
    const wakeLock = deps.wakeLock;
    const clock = deps.clock || realClock;
    const messages = deps.messages || {};
    const alertEverySec = deps.sleepAlertEverySec || 300;
    const onChange = deps.onChange || (() => {});
    const onStatus = deps.onStatus || (() => {});
    const onFinish = deps.onFinish || (() => {});

    let profile = null;
    let totalSec = 0;
    let remainingSec = 0;
    let guideEnabled = false;
    let sleepAlert = true;
    let phase = PHASE.IDLE;
    let deadline = 0;   // wall-clock ms ที่การนับถอยหลังจะจบ
    let ticker = null;
    let run = 0;        // เลขรุ่นของลำดับที่กำลังทำงาน เพิ่มค่าเมื่อไรลำดับเก่าทั้งหมดเป็นโมฆะ
    let status = null;

    // การรอที่ต้องรอดจากการที่ iOS แช่แข็ง timer ตอนจอดับ: จำเวลาครบกำหนดไว้ แล้วให้ sync() ไล่ยิงตอนกลับมา
    const waits = new Set();

    function wait(ms) {
      return new Promise((resolve) => {
        const entry = { dueAt: clock.now() + ms, done: false };
        entry.finish = () => {
          if (entry.done) return;
          entry.done = true;
          clock.clearTimeout(entry.timer);
          waits.delete(entry);
          resolve();
        };
        entry.timer = clock.setTimeout(entry.finish, ms);
        waits.add(entry);
      });
    }

    function cancelWaits() {
      [...waits].forEach((entry) => entry.finish()); // ผู้รอจะตื่นมาเช็ก run แล้วเลิกเอง
    }

    function flushWaits() {
      const now = clock.now();
      [...waits].forEach((entry) => { if (now >= entry.dueAt) entry.finish(); });
    }

    function getState() {
      return { phase, profile, totalSec, remainingSec, guideEnabled, sleepAlert };
    }

    function emit() { onChange(getState()); }

    function setStatus(text, isWarning) {
      status = text ? { text } : null;
      onStatus(text || '', !!isWarning);
    }

    function clearStatusAfter(ms) {
      const shown = status;
      wait(ms).then(() => { if (status === shown) setStatus(''); });
    }

    function stopTicker() {
      if (ticker !== null) clock.clearInterval(ticker);
      ticker = null;
    }

    // ยกเลิกทุกอย่างที่กำลังเดินอยู่: ลำดับเสียง การรอ การนับ
    function halt() {
      run++;
      stopTicker();
      cancelWaits();
      audio.stopAll();
      setStatus('');
    }

    function select(nextProfile, minutes) {
      halt();
      wakeLock.disable();
      profile = nextProfile;
      totalSec = Math.round((minutes || nextProfile.minutes) * 60);
      remainingSec = totalSec;
      guideEnabled = !!nextProfile.guide;
      phase = PHASE.IDLE;
      emit();
    }

    function beginCounting() {
      stopTicker();
      if (remainingSec <= 0) { finish(); return; }
      phase = PHASE.COUNTING;
      deadline = clock.now() + remainingSec * 1000;
      ticker = clock.setInterval(tick, 250);
      emit();
    }

    function tick() {
      if (phase !== PHASE.COUNTING) return;

      const previous = remainingSec;
      remainingSec = Math.max(0, Math.ceil((deadline - clock.now()) / 1000));
      if (remainingSec === previous) return;
      emit();

      // เตือนหลับเฉพาะตอนเดินทีละวินาทีปกติ ถ้าแอปถูกพักแล้วกระโดดข้ามจุดเตือนไป ถือว่าเลยเวลาแล้วไม่ต้องดัง
      if (sleepAlert && profile.sleepAlert !== false && remainingSec > 0 &&
          remainingSec % alertEverySec === 0 && previous - remainingSec === 1) {
        audio.fire('alert');
      }

      if (remainingSec <= 0) finish();
    }

    async function start() {
      if (!profile || totalSec <= 0) return;
      // กดซ้ำระหว่างที่กำลังเริ่มหรือกำลังนับ: ไม่ทำอะไร (กันดับเบิลแท็ป)
      if (phase === PHASE.OPENING || phase === PHASE.COUNTING) return;

      wakeLock.enable(); // ต้องอยู่ใน gesture แบบ synchronous

      if (phase === PHASE.PAUSED) {
        // ดำเนินการต่อ = session เดิม ไม่มีระฆัง ไม่มีเสียงนำซ้ำ
        run++;
        beginCounting();
        return;
      }

      // เริ่มรอบใหม่ (จาก idle, done หรือกดเริ่มซ้อนระหว่างเสียงนำท้าย)
      halt();
      const myRun = run;
      remainingSec = totalSec;
      phase = PHASE.OPENING;
      emit();

      // ห้ามมี await คั่นก่อนบรรทัดนี้: ระฆังต้องถูกสั่งเล่นภายใน gesture แบบ synchronous
      // เพื่อให้ iOS ให้สิทธิ์ <audio> — คลิปถัดๆ ไปของรอบนี้อาศัยสิทธิ์เดียวกัน
      const chimeResult = await audio.play('chime');
      if (myRun !== run) return;

      if (chimeResult === 'blocked') {
        // ระฆังเล่นจาก gesture ตรงๆ ยังโดนปฏิเสธ เสียงนำก็ไม่รอดเช่นกัน — เตือนแล้วเริ่มนับเลย
        setStatus(messages.audioBlocked, true);
        clearStatusAfter(8000);
      } else if (guideEnabled && profile.guide && profile.guide.start) {
        setStatus(messages.openingGuide);
        const guideResult = await audio.play(profile.guide.start.sound);
        if (myRun !== run) return;
        if (guideResult === 'blocked') {
          setStatus(messages.guideBlocked, true);
          clearStatusAfter(6000);
        } else {
          setStatus('');
        }
      }

      beginCounting();
    }

    async function finish() {
      const myRun = ++run;
      const endedProfile = profile;
      const guide = guideEnabled && profile.guide ? profile.guide.end : null;
      stopTicker();
      remainingSec = 0;
      phase = PHASE.CLOSING; // wake lock ยังถืออยู่ — ช่วงนี้คือช่วงที่ไม่มีใครแตะจอนานที่สุด
      emit();
      onFinish(endedProfile);

      await audio.play('chime');
      if (myRun !== run) return;

      if (guide) {
        if (guide.delayMs) {
          setStatus(guide.delayStatus);
          await wait(guide.delayMs);
          if (myRun !== run) return;
        }
        setStatus(guide.status);
        await audio.play(guide.sound);
        if (myRun !== run) return;
      }

      setStatus('');
      phase = PHASE.DONE;
      wakeLock.disable();
      emit();
    }

    function pause() {
      if (phase !== PHASE.OPENING && phase !== PHASE.COUNTING) return;
      halt(); // เสียงที่กำลังเล่นต้องเงียบทันที; wake lock ยังถือไว้
      phase = PHASE.PAUSED;
      emit();
    }

    function reset() {
      if (!profile) return;
      halt();
      wakeLock.disable();
      remainingSec = totalSec; // กลับไปเวลาที่ตั้งไว้ล่าสุด รวมถึงเวลาที่ปรับเอง
      phase = PHASE.IDLE;
      emit();
    }

    function setGuideEnabled(value) {
      guideEnabled = !!value && !!(profile && profile.guide);
      emit();
    }

    function setSleepAlert(value) {
      sleepAlert = !!value;
      emit();
    }

    // เรียกเมื่อหน้ากลับมา visible: ตามเวลาจริงให้ทัน และยิงการรอที่ครบกำหนดไปแล้ว
    function sync() {
      tick();
      flushWaits();
    }

    return { PHASE, getState, select, start, pause, reset, setGuideEnabled, setSleepAlert, sync };
  }

  return { PHASE, createEngine };
});
