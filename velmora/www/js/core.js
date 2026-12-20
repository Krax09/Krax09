// Вельмора — общие утилиты. Все модули живут в глобальном пространстве имён V.
'use strict';
window.V = window.V || {};
(function (V) {
  V.VERSION = '1.0.0';
  V.T = 0; // игровое время, сек
  let _uid = 1;
  V.uid = () => _uid++;
  V.setUid = (n) => { _uid = Math.max(_uid, n); };
  V.rand = (a, b) => a + Math.random() * (b - a);
  V.randi = (a, b) => Math.floor(a + Math.random() * (b - a + 1));
  V.pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  V.chance = (p) => Math.random() < p;
  V.clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  V.lerp = (a, b, t) => a + (b - a) * t;
  V.smooth = (t) => t * t * (3 - 2 * t);
  V.d2 = (a, b) => { const dx = a.x - b.x, dz = a.z - b.z; return Math.sqrt(dx * dx + dz * dz); };
  V.d2xz = (ax, az, bx, bz) => { const dx = ax - bx, dz = az - bz; return Math.sqrt(dx * dx + dz * dz); };
  V.yawTo = (from, to) => Math.atan2(to.x - from.x, to.z - from.z);
  V.angDiff = (a, b) => { let d = b - a; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return d; };
  V.fmt = (n) => Math.round(n).toString();
  V.esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // Детерминированный ГПСЧ (mulberry32) — для расстановки мира
  V.rng = function (seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };

  // Value-noise 2D
  function hash(ix, iz) {
    let h = (ix * 374761393 + iz * 668265263) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }
  V.noise = function (x, z) {
    const ix = Math.floor(x), iz = Math.floor(z);
    const fx = x - ix, fz = z - iz;
    const u = fx * fx * (3 - 2 * fx), w = fz * fz * (3 - 2 * fz);
    const a = hash(ix, iz), b = hash(ix + 1, iz), c = hash(ix, iz + 1), d = hash(ix + 1, iz + 1);
    return a + (b - a) * u + (c - a) * w + (a - b - c + d) * u * w;
  };
  V.fbm = function (x, z, oct) {
    let s = 0, amp = 0.5, f = 1;
    for (let i = 0; i < (oct || 4); i++) { s += V.noise(x * f, z * f) * amp; f *= 2.03; amp *= 0.5; }
    return s;
  };

  // Склонение «1 волк / 2 волка / 5 волков»
  V.plural = (n, one, few, many) => {
    const m10 = n % 10, m100 = n % 100;
    if (m10 === 1 && m100 !== 11) return one;
    if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return few;
    return many;
  };

  // Простая шина событий
  const handlers = {};
  V.on = (ev, fn) => { (handlers[ev] = handlers[ev] || []).push(fn); };
  V.emit = (ev, a, b, c) => { const hs = handlers[ev]; if (hs) for (const h of hs) h(a, b, c); };

  // Хранилище: Android SharedPreferences через мост, иначе localStorage
  V.Store = {
    save(key, val) {
      const s = JSON.stringify(val);
      try { if (window.AndroidBridge) { window.AndroidBridge.save(key, s); return; } } catch (e) { /* нет моста */ }
      try { localStorage.setItem(key, s); } catch (e) { console.warn('save failed', e); }
    },
    load(key) {
      let s = '';
      try { if (window.AndroidBridge) s = window.AndroidBridge.load(key); } catch (e) { s = ''; }
      if (!s) { try { s = localStorage.getItem(key) || ''; } catch (e) { s = ''; } }
      if (!s) return null;
      try { return JSON.parse(s); } catch (e) { return null; }
    },
    remove(key) {
      try { if (window.AndroidBridge) window.AndroidBridge.remove(key); } catch (e) { /* нет моста */ }
      try { localStorage.removeItem(key); } catch (e) { /* ignore */ }
    },
  };
  V.vibrate = (ms) => {
    if (!V.settings || !V.settings.vibro) return;
    try { if (window.AndroidBridge) window.AndroidBridge.vibrate(ms); else if (navigator.vibrate) navigator.vibrate(ms); } catch (e) { /* ignore */ }
  };
})(window.V);
