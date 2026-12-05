// Profiles — ทุก "แบบ" ของการปฏิบัติถูกนิยามที่นี่ที่เดียว
// เพิ่ม/แก้แบบใหม่ได้โดยไม่ต้องแตะ engine (js/engine.js) หรือ UI (index.html)
//
// โครงของ profile:
//   id, label, minutes            — ปุ่ม preset และเวลาตั้งต้น
//   sleepAlert: false             — (ไม่บังคับ) ปิดเตือนหลับเฉพาะแบบนี้
//   guide: {                      — (ไม่บังคับ) เสียงนำก่อน/หลัง
//     theme, toggleLabel,
//     start: { sound, manualLabel },
//     end:   { sound, manualLabel, status, delayMs, delayStatus }
//   }
// ค่า sound คือ key ใน sounds ด้านล่าง ถ้าเพิ่มไฟล์เสียงใหม่ต้องเพิ่มใน STATIC_ASSETS ของ sw.js ด้วย
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SAMATHI_PROFILES = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  return {
    sounds: {
      chime: './bell-v2.mp3',
      alert: './bounce-v2.mp3',
      walkStart: './walk-start.mp3',
      walkEnd: './walk-end.mp3',
      sitStart: './sit-start.mp3',
      sitEnd: './sit-end.mp3'
    },

    sleepAlertEverySec: 300,
    defaultProfile: 'timer',

    profiles: [
      { id: 'vitisa', label: 'วิทิสาสมาธิ', minutes: 5 },
      {
        id: 'walk', label: 'เดินจงกรม', minutes: 30,
        guide: {
          theme: 'walk',
          toggleLabel: 'เสียงนำก่อนและหลังเดินจงกรม',
          start: { sound: 'walkStart', manualLabel: 'เปิดเสียงนำก่อนเดินจงกรม' },
          end: {
            sound: 'walkEnd', manualLabel: 'เปิดเสียงนำหลังเดินจงกรม',
            delayMs: 15000, // เวลาเดินกลับจุดเริ่มต้นก่อนแผ่เมตตา
            delayStatus: '🚶 เดินกลับที่จุดเริ่มต้น อีก 15 วินาทีจะเริ่มเสียงแผ่เมตตา',
            status: '🙏 กำลังเล่นเสียงแผ่เมตตาท้ายเดินจงกรม'
          }
        }
      },
      {
        id: 'sit', label: 'นั่งสมาธิ', minutes: 30,
        guide: {
          theme: 'sit',
          toggleLabel: 'เสียงนำก่อนและหลังนั่งสมาธิ',
          start: { sound: 'sitStart', manualLabel: 'เปิดเสียงนำก่อนนั่งสมาธิ' },
          end: {
            sound: 'sitEnd', manualLabel: 'เปิดเสียงนำหลังนั่งสมาธิ',
            delayMs: 5000, // เว้นจังหวะหลังระฆังก่อนเสียงนำท้าย
            delayStatus: '🙏 อีก 5 วินาทีจะเริ่มเสียงนำหลังนั่งสมาธิ',
            status: '🙏 กำลังเล่นเสียงนำหลังนั่งสมาธิ'
          }
        }
      },
      { id: 'timer', label: 'จับเวลา', minutes: 15 }
    ],

    messages: {
      openingGuide: '🗣️ กำลังเล่นเสียงนำ… นาฬิกาจะเริ่มนับเมื่อเสียงนำจบ',
      audioBlocked: '⚠️ อุปกรณ์ไม่อนุญาตให้เล่นเสียง ลองปิดโหมดเงียบ (สวิตช์ข้างเครื่อง) แล้วกดปุ่ม "ทดสอบเสียง"',
      guideBlocked: '⚠️ เล่นเสียงนำไม่ได้ เริ่มจับเวลาต่อเลย',
      testBlocked: '⚠️ เล่นเสียงไม่ได้ ตรวจสอบว่าปิดโหมดเงียบ (สวิตช์ข้างเครื่อง) และเปิดระดับเสียงแล้ว'
    }
  };
});
