// Audio bank — เสียงทุกคลิปเล่นผ่าน <audio> ตัวเดียว แล้วสลับ src เอา (key ดู sounds ใน js/profiles.js)
//
// ทำไมตัวเดียว: iOS ให้สิทธิ์เล่นเสียง "ราย element" และต้องเริ่มจาก user gesture
// แบบเดิมมี element ละคลิป แล้วไล่ปลดล็อกทุกตัวพร้อมกันตอนกดเริ่ม (mute → play → pause) ซึ่งบน iPad
// ครั้งแรกที่ไฟล์ยังไม่โหลด การปลดล็อกแข่งกันเองจนเสียงนำถูกบล็อก
// ตัวเดียวไม่ต้องปลดล็อกอะไรเลย: ระฆังถูกเล่นตรงๆ ในจังหวะกดปุ่ม element นี้จึงได้สิทธิ์ทันที
// แล้วคลิปถัดไป (เสียงนำ, ระฆังท้าย, เตือนหลับ) ก็เล่นต่อบน element เดิมได้โดยไม่ต้องมี gesture อีก
//
// กติกา:
//   - play() resolve เสมอ: 'ended' | 'error' | 'blocked' | 'timeout' | 'cancelled' ไม่มีวันค้าง
//   - เล่นได้ทีละคลิป play() ใหม่จะยกเลิกคลิปเดิม; fire() เล่นเฉพาะตอนว่าง (ไม่ตัดเสียงที่กำลังเล่น)
//   - การเล่นครั้งแรกของหน้าต้องถูกเรียกแบบ synchronous ภายใน click handler
(function (root) {
  'use strict';

  function createAudioBank(sounds, options) {
    const log = (options && options.log) || function () {};
    const audio = document.createElement('audio');
    audio.id = 'sound-main';
    audio.preload = 'auto';
    document.body.appendChild(audio);

    let currentKey = null;
    let pendingFinish = null; // finish(reason) ของ play() ที่ยังไม่จบ

    function isBusy() {
      return pendingFinish !== null;
    }

    function play(key) {
      if (!sounds[key]) return Promise.resolve('error');
      if (pendingFinish) pendingFinish('cancelled');

      return new Promise((resolve) => {
        let settled = false;
        let watchdog = null;

        const finish = (reason) => {
          if (settled) return;
          settled = true;
          clearTimeout(watchdog);
          audio.removeEventListener('ended', onEnded);
          audio.removeEventListener('error', onError);
          audio.removeEventListener('loadedmetadata', armWatchdog);
          if (pendingFinish === finish) pendingFinish = null;
          log(key + ' → ' + reason);
          resolve(reason);
        };
        const onEnded = () => finish('ended');
        const onError = () => {
          log(key + ' media error code=' + (audio.error && audio.error.code));
          finish('error');
        };

        function armWatchdog() {
          clearTimeout(watchdog);
          // ไม่รู้ความยาว → 3 นาที ซึ่งยาวกว่าคลิปที่ยาวที่สุด จะได้ไม่ตัดเสียงนำกลางคัน
          const durationMs = isFinite(audio.duration) && audio.duration > 0
            ? audio.duration * 1000
            : 180000;
          watchdog = setTimeout(() => finish('timeout'), durationMs + 5000);
        }

        pendingFinish = finish;
        // ผูก 'ended' ก่อน play() เสมอ คลิปสั้นจะได้ไม่หลุด
        audio.addEventListener('ended', onEnded);
        audio.addEventListener('error', onError);
        audio.addEventListener('loadedmetadata', armWatchdog);

        if (currentKey !== key) {
          audio.src = sounds[key];
          currentKey = key;
        } else {
          try { audio.currentTime = 0; } catch (e) { /* not seekable yet */ }
        }
        armWatchdog();

        log(key + ' play()');
        const playPromise = audio.play();
        if (playPromise !== undefined) {
          playPromise.catch((e) => {
            if (settled) return; // ถูก stop ไปก่อนแล้ว (AbortError) ไม่ใช่การบล็อก
            log(key + ' play() rejected: ' + (e && e.name));
            finish(e && e.name === 'NotAllowedError' ? 'blocked' : 'error');
          });
        }
      });
    }

    // เล่นแบบไม่รอผล และไม่ตัดเสียงที่กำลังเล่นอยู่ (เตือนหลับ, ทดสอบเสียง)
    function fire(key) {
      if (isBusy()) {
        log(key + ' skipped (busy)');
        return Promise.resolve('skipped');
      }
      return play(key);
    }

    function stopAll() {
      if (pendingFinish) pendingFinish('cancelled');
      if (!audio.paused) audio.pause();
    }

    function stop(key) {
      if (currentKey === key) stopAll();
    }

    function playingKey() {
      return isBusy() ? currentKey : null;
    }

    return { play, fire, stop, stopAll, isBusy, playingKey };
  }

  root.SamathiAudio = { createAudioBank };
})(typeof self !== 'undefined' ? self : this);
