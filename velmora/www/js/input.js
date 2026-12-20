// Вельмора — ввод: сенсорный джойстик, камера (свайп/щипок), тапы, клавиатура и мышь.
'use strict';
(function (V) {
  const I = {};
  V.Input = I;
  const keys = {};
  let joy = null, camPtrs = new Map(), pinchD = 0;
  let joyVec = { x: 0, y: 0 };
  I.lastCamTouch = -10;
  I.jump = false;

  I.init = function () {
    const layer = document.getElementById('touch');
    layer.addEventListener('pointerdown', onDown, { passive: false });
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp, { passive: false });
    window.addEventListener('pointercancel', onUp, { passive: false });
    layer.addEventListener('wheel', (e) => { e.preventDefault(); V.Game.zoom(e.deltaY > 0 ? 1.12 : 0.89); }, { passive: false });
    layer.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', (e) => { keys[e.code] = false; });
    window.addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
    // кнопки HUD
    bindBtn('btn-jump', () => { I.jump = true; });
    bindBtn('btn-target', () => V.Game.cycleTarget());
    bindBtn('btn-potion', () => V.Game.quickPotion());
    bindBtn('btn-mount', () => V.Game.toggleMount());
    bindBtn('btn-interact', () => V.Game.interact());
    document.querySelectorAll('#abar .ab').forEach((b) => bindBtn(b, () => V.Game.pressSlot(+b.dataset.slot), b));
    document.querySelectorAll('[data-open]').forEach((b) => bindBtn(b, () => V.Game.toggleWin(b.dataset.open)));
    // запрет масштабирования и выделения
    document.addEventListener('gesturestart', (e) => e.preventDefault());
    document.addEventListener('dblclick', (e) => e.preventDefault());
  };

  function bindBtn(el, fn, holdEl) {
    if (typeof el === 'string') el = document.getElementById(el);
    if (!el) return;
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation();
      V.Audio.init();
      el.classList.add('pressed');
      fn();
    });
    const up = () => el.classList.remove('pressed');
    el.addEventListener('pointerup', up); el.addEventListener('pointerleave', up); el.addEventListener('pointercancel', up);
  }

  function onDown(e) {
    e.preventDefault();
    V.Audio.init();
    if (V.Game.state !== 'play') { V.Game.menuDrag(e, 'down'); return; }
    const x = e.clientX, y = e.clientY;
    const isMouse = e.pointerType === 'mouse';
    if (!isMouse && !joy && x < window.innerWidth * 0.42 && y > window.innerHeight * 0.3) {
      joy = { id: e.pointerId, ox: x, oy: y };
      showJoy(x, y, 0, 0);
      return;
    }
    camPtrs.set(e.pointerId, { x, y, sx: x, sy: y, t: performance.now(), moved: 0, button: e.button });
    if (camPtrs.size === 2) { const [a, b] = Array.from(camPtrs.values()); pinchD = Math.hypot(a.x - b.x, a.y - b.y); }
  }
  function onMove(e) {
    if (V.Game.state !== 'play') { V.Game.menuDrag(e, 'move'); return; }
    if (joy && e.pointerId === joy.id) {
      e.preventDefault();
      const R = Math.min(window.innerHeight * 0.16, 80);
      let dx = e.clientX - joy.ox, dy = e.clientY - joy.oy;
      const d = Math.hypot(dx, dy);
      if (d > R) { // плавающий джойстик — центр «тянется» за пальцем
        const k = (d - R) / d; joy.ox += dx * k; joy.oy += dy * k; dx = e.clientX - joy.ox; dy = e.clientY - joy.oy;
      }
      joyVec.x = dx / R; joyVec.y = -dy / R;
      const m = Math.hypot(joyVec.x, joyVec.y);
      if (m < 0.15) { joyVec.x = 0; joyVec.y = 0; }
      showJoy(joy.ox, joy.oy, dx, dy);
      return;
    }
    const c = camPtrs.get(e.pointerId);
    if (!c) return;
    e.preventDefault();
    const dx = e.clientX - c.x, dy = e.clientY - c.y;
    c.moved += Math.abs(dx) + Math.abs(dy);
    c.x = e.clientX; c.y = e.clientY;
    if (camPtrs.size >= 2) {
      const [a, b] = Array.from(camPtrs.values());
      const nd = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinchD > 0) V.Game.zoom(pinchD / nd);
      pinchD = nd;
      return;
    }
    if (e.pointerType === 'mouse' && !(e.buttons & 1) && !(e.buttons & 2)) return;
    if (c.moved > 6) {
      const s = V.settings.sens || 1;
      V.Game.rotateCam(-dx * 0.0065 * s, dy * 0.0045 * s);
      I.lastCamTouch = V.T;
    }
  }
  function onUp(e) {
    if (V.Game.state !== 'play') { V.Game.menuDrag(e, 'up'); return; }
    if (joy && e.pointerId === joy.id) { joy = null; joyVec.x = 0; joyVec.y = 0; hideJoy(); return; }
    const c = camPtrs.get(e.pointerId);
    if (!c) return;
    camPtrs.delete(e.pointerId);
    if (camPtrs.size < 2) pinchD = 0;
    if (c.moved < 14 && performance.now() - c.t < 400) V.Game.tap(e.clientX, e.clientY);
  }

  function showJoy(x, y, dx, dy) {
    const b = document.getElementById('joy'), k = document.getElementById('joyknob');
    b.style.display = 'block';
    b.style.transform = `translate(${x}px,${y}px) translate(-50%,-50%)`;
    k.style.transform = `translate(${dx}px,${dy}px) translate(-50%,-50%)`;
  }
  function hideJoy() { document.getElementById('joy').style.display = 'none'; }

  function onKey(e) {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
    keys[e.code] = true;
    V.Audio.init();
    const G = V.Game;
    if (G.state !== 'play') return;
    if (e.repeat) return;
    const c = e.code;
    if (c === 'Escape') { G.onBack(); e.preventDefault(); return; }
    if (V.UI.isWinOpen()) { if (c === 'KeyC' || c === 'KeyB' || c === 'KeyI') G.toggleWin('char'); if (c === 'KeyL') G.toggleWin('quests'); if (c === 'KeyN') G.toggleWin('talents'); if (c === 'KeyM') G.toggleWin('map'); return; }
    if (c.startsWith('Digit')) { const n = +c.slice(5); if (n >= 1 && n <= 8) G.pressSlot(n - 1); if (n === 9) G.quickPotion(); if (n === 0) G.toggleMount(); }
    if (c === 'Tab') { e.preventDefault(); G.cycleTarget(); }
    if (c === 'Space') { I.jump = true; e.preventDefault(); }
    if (c === 'KeyF') G.interact();
    if (c === 'KeyC' || c === 'KeyB' || c === 'KeyI') G.toggleWin('char');
    if (c === 'KeyL') G.toggleWin('quests');
    if (c === 'KeyN' || c === 'KeyP') G.toggleWin('talents');
    if (c === 'KeyM') G.toggleWin('map');
    if (c === 'KeyR') G.toggleMount();
  }

  // Вектор движения: x — вправо, y — вперёд
  I.getMove = function () {
    let x = joyVec.x, y = joyVec.y;
    if (keys.KeyW || keys.ArrowUp) y += 1;
    if (keys.KeyS || keys.ArrowDown) y -= 1;
    if (keys.KeyA || keys.ArrowLeft || keys.KeyQ) x -= 1;
    if (keys.KeyD || keys.ArrowRight || keys.KeyE) x += 1;
    const m = Math.hypot(x, y);
    if (m > 1) { x /= m; y /= m; }
    return { x, y, m: Math.min(1, m) };
  };
  I.isMoving = () => I.getMove().m > 0.12;
  I.reset = function () { joy = null; joyVec.x = 0; joyVec.y = 0; hideJoy(); camPtrs.clear(); for (const k in keys) keys[k] = false; };
})(window.V);
