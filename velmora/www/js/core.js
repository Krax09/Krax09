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

  // Простая шина событий. Ошибка в одном обработчике не мешает остальным.
  const handlers = {};
  V.on = (ev, fn) => { (handlers[ev] = handlers[ev] || []).push(fn); };
  V.off = (ev, fn) => { const hs = handlers[ev]; if (hs) { const i = hs.indexOf(fn); if (i >= 0) hs.splice(i, 1); } };
  V.emit = (ev, a, b, c) => {
    const hs = handlers[ev];
    if (!hs) return;
    for (const h of hs.slice()) { try { h(a, b, c); } catch (e) { V.reportError(e, 'событие ' + ev); } }
  };

  // ───────────── Ошибки ─────────────
  // Каждая ошибка пишется в консоль (повторы — сводкой), в игровой журнал — один раз и не больше UI_ERR_MAX за сессию.
  const errSeen = new Map(), errPending = [];
  const UI_ERR_MAX = 5;
  let errShown = 0;
  V.errors = { count: 0, unique: 0 };
  function errText(e) {
    if (e == null) return 'неизвестная ошибка';
    if (typeof e === 'string') return e;
    if (e.message) return String(e.message);
    try { return JSON.stringify(e); } catch (x) { return String(e); }
  }
  function errToUI(msg) {
    if (errShown >= UI_ERR_MAX) return;
    if (!(V.UI && V.UI.log && document.getElementById('log'))) { if (errPending.length < UI_ERR_MAX) errPending.push(msg); return; }
    errShown++;
    try {
      V.UI.log('⚠ Внутренняя ошибка, игра продолжается: ' + V.esc(msg.slice(0, 140)) + (errShown === UI_ERR_MAX ? ' (дальнейшие ошибки — только в консоли)' : ''), 'err');
    } catch (x) { /* журнал недоступен */ }
  }
  V.reportError = function (e, where) {
    const msg = errText(e);
    const key = (where || '') + '|' + msg;
    const n = (errSeen.get(key) || 0) + 1;
    errSeen.set(key, n);
    V.errors.count++;
    if (n === 1) {
      V.errors.unique++;
      console.error('[Вельмора]' + (where ? ' ' + where + ':' : ''), (e && e.stack) || msg);
      errToUI(msg);
    } else if (n === 10 || n === 100 || n % 1000 === 0) {
      console.warn('[Вельмора] ошибка повторилась ' + n + ' раз: ' + msg);
    }
  };
  // Сообщения, пойманные до появления журнала (во время загрузки), выводятся, когда журнал готов.
  V.flushErrors = function () { while (errPending.length && V.UI && V.UI.log) errToUI(errPending.shift()); };
  const prevOnError = window.onerror;
  window.onerror = function (msg, src, line, col, err) {
    V.reportError(err || (msg + (src ? ' (' + String(src).split('/').pop() + ':' + line + ')' : '')), 'window');
    if (typeof prevOnError === 'function') return prevOnError.apply(this, arguments);
    return false;
  };
  window.addEventListener('unhandledrejection', (ev) => { V.reportError(ev && ev.reason, 'promise'); });
  // Безопасный вызов необязательного метода: V.call(V.Audio, 'suspend') ≡ V.Audio?.suspend?.()
  // (без синтаксиса ?. — старые Android WebView его не разбирают).
  V.call = function (obj, fn, a, b) {
    if (!obj || typeof obj[fn] !== 'function') return undefined;
    try { return obj[fn](a, b); } catch (e) { V.reportError(e, fn); return undefined; }
  };

  // ───────────── Освобождение ресурсов three.js ─────────────
  // Общие (кэшированные) геометрии и материалы помечаются V.markShared и никогда не освобождаются.
  // V.dispose(obj) — убрать объект из сцены и освободить его геометрии и материалы (кроме общих);
  // opts.test(res) — своя проверка «можно освобождать», opts.textures — освобождать и текстуры материалов.
  V.markShared = (r) => { if (r && r.userData) r.userData.shared = true; return r; };
  V.isShared = (r) => !!(r && r.userData && r.userData.shared);
  const TEX_KEYS = ['map', 'alphaMap', 'emissiveMap', 'lightMap', 'aoMap', 'bumpMap', 'normalMap', 'specularMap', 'envMap'];
  V.dispose = function (obj, opts) {
    if (!obj) return;
    opts = opts || {};
    const ok = opts.test || ((r) => !V.isShared(r));
    if (obj.parent && opts.detach !== false) obj.parent.remove(obj);
    obj.traverse((o) => {
      if (o.geometry && ok(o.geometry)) o.geometry.dispose();
      const mats = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
      for (const m of mats) {
        if (!ok(m)) continue;
        if (opts.textures) for (const k of TEX_KEYS) if (m[k] && m[k].isTexture && ok(m[k])) m[k].dispose();
        m.dispose();
      }
    });
  };

  // Хранилище: Android SharedPreferences через мост, иначе localStorage.
  // saveRaw/loadRaw работают со строками (для резервных копий и проверки повреждений), save/load — с JSON.
  V.Store = {
    saveRaw(key, s) {
      try { if (window.AndroidBridge) { window.AndroidBridge.save(key, s); return true; } } catch (e) { /* нет моста */ }
      try { localStorage.setItem(key, s); return true; } catch (e) { console.warn('save failed', key, e); return false; }
    },
    loadRaw(key) {
      let s = '';
      try { if (window.AndroidBridge) s = window.AndroidBridge.load(key) || ''; } catch (e) { s = ''; }
      if (!s) { try { s = localStorage.getItem(key) || ''; } catch (e) { s = ''; } }
      return typeof s === 'string' ? s : String(s);
    },
    save(key, val) {
      let s;
      try { s = JSON.stringify(val); } catch (e) { console.warn('save failed', key, e); return false; }
      return V.Store.saveRaw(key, s);
    },
    load(key) {
      const s = V.Store.loadRaw(key);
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
