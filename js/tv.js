// โหมดทีวี: ใช้รีโมต (ลูกศร + OK + ย้อนกลับ) กับหน้า /ajariyawat และ /vituntasa
// - เปิดเองเมื่อเบราว์เซอร์เป็นทีวี (Tizen, webOS, Android TV ฯลฯ) หรือใส่ ?tv=1 หรือกดลูกศรครั้งแรก
// - หน้าแรก / ไม่ได้ใช้ไฟล์นี้
// ข้อตกลงกับหน้า: จอคือ .screen.active, ปุ่มหลักของจอใส่ data-tv-primary (ไม่มีจะใช้ .btn-main แล้วปุ่มแรก),
// ปุ่มย้อนกลับใส่ data-tv-back, ปุ่มเล่น/หยุดใส่ data-tv-playpause, กด OK ตอนไม่มีปุ่มที่เลือกจะกดปุ่ม data-tv-ok
(function () {
  'use strict';
  const root = document.documentElement;
  const TV_UA = /SMART-TV|SmartTV|Tizen|Web0S|webOS|NetCast|BRAVIA|Android TV|GoogleTV|CrKey|AFT[A-Z]|HbbTV|Viera|AQUOS|Roku/i;
  const params = new URLSearchParams(location.search);
  let on = false;
  function enable() {
    if (on) return;
    on = true;
    root.classList.add('tv');
    setTimeout(focusPrimary, 50);
  }
  if (params.get('tv') === '1' || (params.get('tv') !== '0' && TV_UA.test(navigator.userAgent))) enable();

  const css = document.createElement('style');
  css.textContent = `
    html.tv body { font-size: clamp(20px, 1.45vw, 34px); }
    html.tv #home, html.tv #library { max-width: min(92vw, 1100px); }
    html.tv .quote, html.tv .caption, html.tv .placeholder { max-width: min(80vw, 1000px); }
    html.tv #ytBox { width: min(100%, calc(62vh * 16 / 9)); max-width: none; margin: 0 auto; border-radius: 12px; }
    html.tv :focus { outline: none; }
    html.tv .tv-focus { outline: 4px solid #f5c86a !important; outline-offset: 4px; box-shadow: 0 0 0 8px rgba(245,200,106,0.25), 0 0 28px rgba(245,200,106,0.55) !important; }
  `;
  document.head.appendChild(css);

  const screen = () => document.querySelector('.screen.active') || document.body;
  const visible = (e) => {
    if (e.disabled || e.offsetParent === null && getComputedStyle(e).position !== 'fixed') return false;
    const st = getComputedStyle(e);
    if (st.visibility === 'hidden' || st.display === 'none') return false;
    const r = e.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const focusables = () => Array.from(screen().querySelectorAll('button, a[href], [tabindex="0"]')).filter(visible);

  let cur = null;
  function setFocus(e) {
    if (cur && cur !== e) cur.classList.remove('tv-focus');
    cur = e;
    if (!e) return;
    e.classList.add('tv-focus');
    try { e.focus({ preventScroll: true }); } catch (_) { e.focus(); }
    e.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  function focusPrimary() {
    if (!on) return;
    const s = screen();
    const list = focusables();
    if (s.hasAttribute('data-tv-idle')) { setFocus(null); return; }
    const pick = list.find((e) => e.hasAttribute('data-tv-primary')) ||
      list.find((e) => e.classList.contains('btn-main')) || list[0] || null;
    if (pick || !s.contains(cur)) setFocus(pick);
  }

  // เลื่อนไปปุ่มที่อยู่ใกล้ที่สุดตามทิศ (แกนหลักนับเต็ม แกนขวางนับหนักกว่า เพื่อไม่กระโดดข้ามแถว)
  function move(dir) {
    const list = focusables();
    if (!cur || !list.includes(cur)) {
      if (screen().hasAttribute('data-tv-idle')) setFocus(list[0] || null); else focusPrimary();
      return;
    }
    const a = cur.getBoundingClientRect();
    const ax = a.left + a.width / 2, ay = a.top + a.height / 2;
    let best = null, bestScore = Infinity;
    for (const e of list) {
      if (e === cur) continue;
      const b = e.getBoundingClientRect();
      const bx = b.left + b.width / 2, by = b.top + b.height / 2;
      const dx = bx - ax, dy = by - ay;
      let main, cross;
      if (dir === 'left') { if (b.right > a.left + 1 && dx >= 0) continue; main = -dx; cross = Math.abs(dy); }
      else if (dir === 'right') { if (b.left < a.right - 1 && dx <= 0) continue; main = dx; cross = Math.abs(dy); }
      else if (dir === 'up') { if (b.bottom > a.top + 1 && dy >= 0) continue; main = -dy; cross = Math.abs(dx); }
      else { if (b.top < a.bottom - 1 && dy <= 0) continue; main = dy; cross = Math.abs(dx); }
      if (main <= 0) continue;
      const score = main + cross * 2.5;
      if (score < bestScore) { bestScore = score; best = e; }
    }
    if (best) setFocus(best);
  }

  const KEY_DIR = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down', Left: 'left', Right: 'right', Up: 'up', Down: 'down' };
  const CODE_DIR = { 37: 'left', 38: 'up', 39: 'right', 40: 'down' };
  const isBack = (e) => e.key === 'GoBack' || e.key === 'BrowserBack' || e.key === 'Escape' || e.keyCode === 10009 || e.keyCode === 461 ||
    (e.key === 'Backspace' && !/^(INPUT|TEXTAREA)$/.test((e.target || {}).tagName || ''));
  const isOk = (e) => e.key === 'Enter' || e.key === 'Accept' || e.keyCode === 13 || e.keyCode === 29443;
  const isPlayPause = (e) => /^Media(PlayPause|Play|Pause)$/.test(e.key) || e.keyCode === 179 || e.keyCode === 415 || e.keyCode === 19 || e.keyCode === 10252;
  const clickIn = (sel) => { const b = Array.from(screen().querySelectorAll(sel)).find(visible); if (b) { b.click(); return true; } return false; };

  document.addEventListener('keydown', (e) => {
    if (/^(INPUT|TEXTAREA|SELECT)$/.test((e.target || {}).tagName || '')) return;
    const dir = KEY_DIR[e.key] || CODE_DIR[e.keyCode];
    if (dir) {
      e.preventDefault();
      if (!on) { enable(); return; }
      move(dir);
      return;
    }
    if (isOk(e)) {
      if (!on) enable();
      e.preventDefault();
      if (cur && focusables().includes(cur)) cur.click();
      else if (!clickIn('[data-tv-ok]')) focusPrimary();
      return;
    }
    if (isBack(e)) {
      if (clickIn('[data-tv-back]')) e.preventDefault();
      return;
    }
    if (isPlayPause(e)) {
      if (clickIn('[data-tv-playpause]')) e.preventDefault();
    }
  }, true);

  // เปลี่ยนจอหรือปุ่มเดิมหาย → ไปปุ่มหลักของจอใหม่; iframe ของ YouTube ไม่รับโฟกัส (กันรีโมตติดในคลิป)
  let pending = 0;
  const refocusSoon = () => { clearTimeout(pending); pending = setTimeout(() => { if (on && (!cur || !focusables().includes(cur))) focusPrimary(); }, 80); };
  new MutationObserver((muts) => {
    for (const m of muts) {
      if (m.type === 'attributes' && m.target.classList && m.target.classList.contains('screen') && m.target.classList.contains('active')) {
        clearTimeout(pending); pending = setTimeout(focusPrimary, 80);
      }
      for (const n of m.addedNodes || []) {
        if (n.nodeType !== 1) continue;
        const frames = n.tagName === 'IFRAME' ? [n] : Array.from(n.querySelectorAll('iframe'));
        frames.forEach((f) => f.setAttribute('tabindex', '-1'));
      }
    }
    refocusSoon();
  }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style'] });

  // แตะหรือคลิกด้วยเมาส์ → ซ่อนกรอบ (ไม่ปิดโหมดทีวี)
  document.addEventListener('pointerdown', () => { if (cur) cur.classList.remove('tv-focus'); cur = null; }, true);
})();
