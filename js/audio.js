// Audio bank — ห่อ <audio> ทุกตัวไว้หลัง key (ดู sounds ใน js/profiles.js)
// รวมกฎของ iOS ไว้ที่เดียว:
//   - สิทธิ์เล่นเสียงให้ "ราย element" และต้องขอภายใน user gesture → unlock() จำผลแยกรายตัว ตัวที่พลาดจะลองใหม่ครั้งหน้า
//   - play() resolve เสมอ ('ended' | 'error' | 'blocked' | 'timeout' | 'cancelled') ไม่มีวันค้าง
//   - stop/stopAll ปลด promise ที่ค้างอยู่ทันทีด้วย 'cancelled' จึงไม่มี listener หรือ watchdog ตกค้างข้ามรอบ
(function (root) {
  'use strict';

  function createAudioBank(sounds) {
    const elements = {};
    const unlocked = new Set();
    const pending = new Map(); // key -> finish(reason) ของ play() ที่ยังไม่จบ
    const unlocking = new Set(); // กำลัง unlock อยู่ ห้ามไป pause() ไม่งั้น iOS ไม่ให้สิทธิ์
    let unlockPromise = null;

    Object.keys(sounds).forEach((key) => {
      const audio = document.createElement('audio');
      audio.id = 'sound-' + key;
      audio.preload = 'auto';
      audio.src = sounds[key];
      document.body.appendChild(audio);
      elements[key] = audio;
    });

    function unlock() {
      if (unlockPromise) return unlockPromise;
      const keys = Object.keys(elements).filter((key) =>
        !unlocked.has(key) && elements[key].paused && !pending.has(key));
      if (keys.length === 0) return Promise.resolve(true);

      unlockPromise = Promise.all(keys.map(async (key) => {
        const audio = elements[key];
        const prevMuted = audio.muted;
        unlocking.add(key);
        try {
          audio.muted = true;
          await audio.play();
          audio.pause();
          try { audio.currentTime = 0; } catch (e) { /* ignore */ }
          unlocked.add(key);
        } catch (error) {
          console.warn('Unlock play prevented', key, error);
        } finally {
          unlocking.delete(key);
          audio.muted = prevMuted;
        }
      })).then(() => {
        unlockPromise = null;
        return unlocked.size > 0;
      });
      return unlockPromise;
    }

    function play(key) {
      const audio = elements[key];
      if (!audio) return Promise.resolve('error');
      if (pending.has(key)) pending.get(key)('cancelled');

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
          if (pending.get(key) === finish) pending.delete(key);
          resolve(reason);
        };
        const onEnded = () => finish('ended');
        const onError = () => finish('error');

        function armWatchdog() {
          clearTimeout(watchdog);
          // ไม่รู้ความยาว → 3 นาที ซึ่งยาวกว่าคลิปที่ยาวที่สุด จะได้ไม่ตัดเสียงนำกลางคัน
          const durationMs = isFinite(audio.duration) && audio.duration > 0
            ? audio.duration * 1000
            : 180000;
          watchdog = setTimeout(() => {
            console.warn('Audio watchdog fired for', key);
            finish('timeout');
          }, durationMs + 5000);
        }

        pending.set(key, finish);
        // ผูก 'ended' ก่อน play() เสมอ คลิปสั้นจะได้ไม่หลุด
        audio.addEventListener('ended', onEnded);
        audio.addEventListener('error', onError);
        audio.addEventListener('loadedmetadata', armWatchdog);
        armWatchdog();

        try { audio.currentTime = 0; } catch (e) { /* not seekable yet */ }
        const playPromise = audio.play();
        if (playPromise !== undefined) {
          playPromise.catch((e) => {
            if (settled) return; // ถูก stop ไปก่อนแล้ว (AbortError) ไม่ใช่การบล็อก
            console.error('Playback blocked for', key, e);
            finish('blocked');
          });
        }
      });
    }

    // เล่นแบบไม่รอผล (เตือนหลับ, ปุ่มเสียงนำแบบกดเอง)
    function fire(key) {
      play(key);
    }

    function stop(key) {
      const audio = elements[key];
      if (!audio) return;
      if (pending.has(key)) pending.get(key)('cancelled');
      if (unlocking.has(key)) return;
      if (!audio.paused) audio.pause();
      try { audio.currentTime = 0; } catch (e) { /* ignore */ }
    }

    function stopAll() {
      Object.keys(elements).forEach(stop);
    }

    return { unlock, play, fire, stop, stopAll, elements };
  }

  root.SamathiAudio = { createAudioBank };
})(typeof self !== 'undefined' ? self : this);
