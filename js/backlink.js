// เปิดมาจากหน้าอื่นในเว็บนี้ (?back=<หน้า>): เปลี่ยนลิงก์ "← กลับไปหน้าจับเวลา" ให้กลับไปหน้าที่กดมา
// จำไว้ในแท็บนี้ เพราะผู้ใช้อาจเปิดเรื่องข้างในก่อนแล้วค่อยกลับ · รับเฉพาะหน้าในรายการนี้ ห้ามรับ URL จากข้างนอก
(function () {
  var PAGES = { moradok: { href: 'moradok#projects', label: '← กลับไปมรดกสมาธิ' } };
  var KEY = 'samathi-back', q = new URLSearchParams(location.search), id = q.get('back');
  if (id !== null) {
    q.delete('back'); // เอาออกจากแถบที่อยู่ ลิงก์ที่คัดลอกไปส่งต่อจะได้ไม่พาคนอื่นไปหน้าที่เขาไม่ได้มา
    try { var s = q.toString(); history.replaceState(null, '', location.pathname + (s ? '?' + s : '') + location.hash); } catch (e) { /* ignore */ }
  }
  var known = function (x) { return Object.prototype.hasOwnProperty.call(PAGES, x || ''); };
  try { if (known(id)) sessionStorage.setItem(KEY, id); else id = sessionStorage.getItem(KEY); } catch (e) { /* ignore */ }
  if (!known(id)) return;
  document.querySelectorAll('a.back-link[href="./"]').forEach(function (a) { a.href = PAGES[id].href; a.textContent = PAGES[id].label; });
})();
