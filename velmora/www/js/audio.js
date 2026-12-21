// Вельмора — процедурный звук (WebAudio): эффекты, генеративная музыка по зонам и времени суток,
// эмбиент окружения и шаги. Всё синтезируется на лету, без звуковых файлов.
//
// API: init() — создать контекст (из обработчика жеста); applyVolume() — применить V.settings.music/sfx;
// suspend()/resume() — пауза при сворачивании; sfx(name) — эффект; music(mode) — 'world' | 'night' | 'dungeon' |
// 'boss' | 'menu' | null ('world' и 'night' уточняются зоной игрока); update(dt) — каждый кадр из игрового цикла:
// зона → музыкальная тема, эмбиент, шаги; stats() — состояние для автотестов.
// При нулевой громкости узлы не создаются; если выключены и музыка, и звуки, контекст усыпляется.
'use strict';
(function (V) {
  const A = {};
  V.Audio = A;

  const MAX_SFX = 12, MAX_AMB = 6, MAX_STEP = 3; // одновременные голоса эффектов, эмбиента, шагов
  const FADE = 2.5;                              // кроссфейд музыкальных тем, с
  const LOOK = 0.3, TICK = 100;                  // планировщик музыки: упреждение (с) и период (мс)

  let ctx = null, master = null, sfxGain = null, musGain = null, ambGain = null, stepGain = null, noiseBuf = null;
  let paused = false, muted = false;
  let baseMode = null, wantKey = null, cur = null, schedTimer = null, reapTimer = null;
  const olds = [];
  const last = {};
  const voices = { sfx: [], amb: [], step: [] };
  const ST = { nodes: 0, sfx: 0, dropped: 0, amb: 0, steps: 0, notes: 0, themes: 0 };
  let curEnd = 0;

  const rnd = (a, b) => a + Math.random() * (b - a);
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const num = (v, d) => (typeof v === 'number' ? v : d);
  const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
  const smooth = (a, b, x) => clamp01((x - a) / (b - a));
  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const noop = () => {};
  function vol(k) {
    const s = V.settings, v = s ? +s[k] : NaN;
    return v >= 0 ? Math.min(1, v) : (k === 'music' ? 0.5 : 0.75);
  }
  function quiet(p) { if (p && typeof p.catch === 'function') p.catch(noop); }

  // ───────────── Контекст, громкость, пауза ─────────────
  A.init = function () {
    if (ctx) { syncState(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try { ctx = new AC(); } catch (e) { ctx = null; return; }
    master = ctx.createGain(); master.gain.value = 0.9;
    if (ctx.createDynamicsCompressor) {
      // мягкий компрессор: наложение ударов и музыки не «хрипит»
      const c = ctx.createDynamicsCompressor();
      c.threshold.value = -16; c.knee.value = 12; c.ratio.value = 3; c.attack.value = 0.004; c.release.value = 0.25;
      master.connect(c); c.connect(ctx.destination);
    } else master.connect(ctx.destination);
    sfxGain = ctx.createGain(); sfxGain.connect(master);
    musGain = ctx.createGain(); musGain.connect(master);
    ambGain = ctx.createGain(); ambGain.gain.value = 0.6; ambGain.connect(sfxGain); // эмбиент и шаги — по «Звукам»
    stepGain = ctx.createGain(); stepGain.gain.value = 0.85; stepGain.connect(sfxGain);
    sfxGain.gain.value = vol('sfx') * 0.8;
    musGain.gain.value = vol('music') * 0.35;
    noiseBuf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 2), ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    if (!zone) zone = zoneNow();
    resolveTheme();
    syncState();
  };
  A.applyVolume = function () {
    if (!ctx) return;
    const t = ctx.currentTime;
    sfxGain.gain.setTargetAtTime(vol('sfx') * 0.8, t, 0.03);
    musGain.gain.setTargetAtTime(vol('music') * 0.35, t, 0.05);
    syncState();
  };
  // Свернули приложение: контекст спит, планировщики остановлены — ни звука, ни нагрузки.
  A.suspend = function () {
    paused = true;
    stopSched();
    if (reapTimer) { clearTimeout(reapTimer); reapTimer = null; }
    syncState();
  };
  A.resume = function () {
    if (!paused) return;
    paused = false;
    stepIdx = null; hoofFr = null;
    if (cur && ctx) cur.next = Math.max(cur.next, ctx.currentTime + 0.05);
    syncState();
    if (olds.length) reap();
  };
  function syncState() {
    if (!ctx) return;
    muted = vol('sfx') <= 0 && vol('music') <= 0;
    const run = !paused && !muted;
    if (run && ctx.state === 'suspended') quiet(ctx.resume());
    else if (!run && ctx.state === 'running') quiet(ctx.suspend());
    syncMusic();
  }

  // ───────────── Узлы и голоса ─────────────
  function osc(type, f, t) { const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t); ST.nodes++; return o; }
  function gainN(v) { const g = ctx.createGain(); g.gain.value = v; ST.nodes++; return g; }
  function filt(type, f, q) { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q || 1; ST.nodes++; return b; }
  function nsrc(loop) { const s = ctx.createBufferSource(); s.buffer = noiseBuf; s.loop = !!loop; ST.nodes++; return s; }
  function panTo(node, dest, pan) {
    if (pan && ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = pan; node.connect(p); p.connect(dest); ST.nodes++; }
    else node.connect(dest);
  }
  function env(g, t, a, d, peak) {
    peak = Math.max(0.0002, peak);
    g.gain.cancelScheduledValues(t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
    if (t + a + d > curEnd) curEnd = t + a + d;
  }
  // tone(частота, форма, атака, спад, пик, скольжение_к, приёмник, когда, панорама)
  function tone(freq, type, a, d, peak, slideTo, dest, when, pan) {
    const t = when || ctx.currentTime;
    const o = osc(type, freq, t), g = gainN(0);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + a + d);
    env(g, t, a, d, peak);
    o.connect(g); panTo(g, dest || sfxGain, pan);
    o.start(t); o.stop(t + a + d + 0.05);
    return g;
  }
  // noise(атака, спад, пик, фильтр, f0, f1, Q, когда, приёмник, панорама)
  function noise(a, d, peak, filterType, f0, f1, q, when, dest, pan) {
    const t = when || ctx.currentTime;
    const s = nsrc(false), f = filt(filterType, f0, q), g = gainN(0);
    f.frequency.setValueAtTime(f0, t);
    if (f1) f.frequency.exponentialRampToValueAtTime(f1, t + a + d);
    env(g, t, a, d, peak);
    s.connect(f); f.connect(g); panTo(g, dest || sfxGain, pan);
    s.start(t, Math.random() * 1.4); s.stop(t + a + d + 0.05);
    return g;
  }
  // В пуле — времена окончания голосов; есть ли место для нового
  function room(pool, max, now) {
    for (let i = pool.length - 1; i >= 0; i--) if (pool[i] <= now) pool.splice(i, 1);
    return pool.length < max;
  }

  // ───────────── Эффекты ─────────────
  const now0 = () => ctx.currentTime;
  const SFX = {
    // бой
    hit: () => { noise(0.002, 0.11, 0.38, 'lowpass', 1600, 280); tone(130, 'triangle', 0.002, 0.1, 0.2, 70); },
    crit: () => { noise(0.002, 0.18, 0.5, 'lowpass', 2600, 350); tone(180, 'triangle', 0.002, 0.16, 0.24, 60); tone(1050, 'sine', 0.002, 0.12, 0.04, 700); },
    swing: () => noise(0.01, 0.12, 0.2, 'bandpass', 600, 2400, 2),
    slash: () => { noise(0.005, 0.17, 0.32, 'bandpass', 3000, 700, 1.5); },
    stab: () => { noise(0.002, 0.08, 0.28, 'highpass', 2500, 1200); tone(300, 'triangle', 0.002, 0.06, 0.12, 150); },
    heavy: () => { noise(0.003, 0.28, 0.5, 'lowpass', 1100, 120); tone(90, 'sine', 0.003, 0.3, 0.4, 40); },
    shield: () => { tone(240, 'triangle', 0.002, 0.14, 0.18, 120); tone(1250, 'sine', 0.002, 0.2, 0.04, 1120); noise(0.002, 0.09, 0.28, 'bandpass', 1500, 800, 3); },
    charge: () => noise(0.05, 0.35, 0.4, 'bandpass', 400, 2000, 1),
    thunder: () => { noise(0.01, 0.6, 0.6, 'lowpass', 800, 60); tone(60, 'sine', 0.01, 0.5, 0.42, 30); },
    cast: () => tone(440, 'sine', 0.05, 0.4, 0.07, 880),
    fire: () => noise(0.02, 0.4, 0.32, 'bandpass', 900, 300, 0.8),
    frost: () => { tone(1800, 'sine', 0.005, 0.3, 0.09, 2600); tone(2400, 'triangle', 0.01, 0.25, 0.05, 1800); },
    arcane: () => { tone(660, 'sine', 0.01, 0.3, 0.13, 330); tone(990, 'sine', 0.01, 0.3, 0.07, 495); },
    explode: () => { noise(0.005, 0.75, 0.7, 'lowpass', 1800, 80); tone(70, 'sine', 0.005, 0.6, 0.5, 30); },
    blink: () => { tone(300, 'sine', 0.01, 0.25, 0.16, 1500); noise(0.02, 0.2, 0.06, 'bandpass', 900, 3000, 2); },
    arrow: () => noise(0.002, 0.15, 0.26, 'highpass', 4000, 1500),
    shoot: () => { tone(180, 'triangle', 0.002, 0.07, 0.18, 90); noise(0.002, 0.1, 0.18, 'highpass', 3000, 2000); },
    heal: () => { const t = now0(); [523, 659, 784].forEach((f, i) => tone(f, 'sine', 0.02, 0.5, 0.1, 0, null, t + i * 0.07)); },
    buff: () => { tone(392, 'triangle', 0.02, 0.4, 0.11, 784); },
    jump: () => { tone(210, 'sine', 0.01, 0.13, 0.1, 360); noise(0.01, 0.1, 0.05, 'lowpass', 900, 400); },
    mobdie: () => { noise(0.005, 0.3, 0.26, 'lowpass', 900, 100); },
    death: () => { tone(330, 'sawtooth', 0.02, 1.2, 0.1, 80); },
    // мир и прогресс
    levelup: () => { const t = now0(); [392, 494, 587, 784, 988].forEach((f, i) => tone(f, 'triangle', 0.02, 0.6, 0.16, 0, null, t + i * 0.11)); },
    quest: () => { const t = now0(); [523, 659].forEach((f, i) => tone(f, 'triangle', 0.02, 0.35, 0.14, 0, null, t + i * 0.12)); },
    questdone: () => { const t = now0(); [523, 659, 784, 1047].forEach((f, i) => tone(f, 'triangle', 0.02, 0.5, 0.14, 0, null, t + i * 0.1)); },
    gather: () => { noise(0.01, 0.15, 0.18, 'bandpass', 1800, 900, 2); },
    mount: () => { const t = now0(); noise(0.01, 0.1, 0.18, 'lowpass', 600, 200); tone(120, 'sine', 0.01, 0.1, 0.18, 0, null, t + 0.15); },
    loot: () => tone(880, 'triangle', 0.005, 0.2, 0.1, 1320),
    // интерфейс: тихо и коротко
    click: () => tone(1150, 'sine', 0.002, 0.035, 0.055, 820),
    open: () => { const t = now0(); noise(0.03, 0.13, 0.06, 'bandpass', 500, 1700, 1.2); tone(523, 'sine', 0.02, 0.13, 0.03, 784, null, t + 0.02); },
    close: () => { noise(0.02, 0.11, 0.05, 'bandpass', 1500, 450, 1.2); tone(698, 'sine', 0.015, 0.11, 0.026, 466); },
    item: () => { const t = now0(); noise(0.004, 0.07, 0.08, 'lowpass', 900, 300); tone(784, 'triangle', 0.004, 0.16, 0.07, 0, null, t + 0.03); tone(1175, 'triangle', 0.004, 0.24, 0.06, 0, null, t + 0.1); },
    coin: () => { const t = now0(); coinClink(t, 1568, 0.06); coinClink(t + 0.07, 2093, 0.05); },
    error: () => { const t = now0(); tone(330, 'triangle', 0.004, 0.1, 0.08, 300); tone(247, 'triangle', 0.004, 0.16, 0.08, 230, null, t + 0.1); },
    alert: () => { const t = now0(); tone(880, 'triangle', 0.005, 0.12, 0.07); tone(660, 'triangle', 0.005, 0.14, 0.07, 0, null, t + 0.14); },
  };
  // монета: основной тон и негармонический обертон — «дзинь» без резкого квадрата
  function coinClink(t, f, pk) { tone(f, 'sine', 0.002, 0.16, pk); tone(f * 2.76, 'sine', 0.002, 0.06, pk * 0.35, 0, null, t); }
  // интерфейс и важные сигналы проходят, даже когда пул почти занят ударами
  const IMPORTANT = { levelup: 1, questdone: 1, quest: 1, error: 1, alert: 1, death: 1, coin: 1, item: 1, click: 1, open: 1, close: 1, loot: 1 };

  A.sfx = function (name) {
    if (!ctx || paused || muted || ctx.state !== 'running') return;
    const f = SFX[name];
    if (!f || vol('sfx') <= 0) return;
    const now = ctx.currentTime;
    if (last[name] && now - last[name] < 0.04) return; // защита от «пулемёта»
    if (!room(voices.sfx, IMPORTANT[name] ? MAX_SFX + 2 : MAX_SFX, now)) { ST.dropped++; return; }
    last[name] = now;
    curEnd = now;
    try { f(); } catch (e) { /* звук не должен ломать игру */ }
    voices.sfx.push(curEnd + 0.05);
    ST.sfx++;
  };
  A.has = (name) => !!SFX[name];
  A.names = () => Object.keys(SFX);

  // ───────────── Генеративная музыка ─────────────
  // Ступени ладов от тоники
  const IONIAN = [0, 2, 4, 5, 7, 9, 11], DORIAN = [0, 2, 3, 5, 7, 9, 10], PHRYG = [0, 1, 3, 5, 7, 8, 10];
  const LYDIAN = [0, 2, 4, 6, 7, 9, 11], MIXO = [0, 2, 4, 5, 7, 9, 10], AEOL = [0, 2, 3, 5, 7, 8, 10];
  const HARM = [0, 2, 3, 5, 7, 8, 11], PHRDOM = [0, 1, 4, 5, 7, 8, 10];
  // Шаги мелодии (в ступенях лада)
  const SMALL = [-2, -1, -1, 0, 1, 1, 2], WIDE = [-4, -3, -2, -1, 1, 2, 3, 4], HORN = [-4, -3, -1, 1, 3, 4, 0];
  // Индексы в паттернах: 0 прима, 1 терция, 2 квинта, 3 октава, 4 децима, 5 дуодецима (ступени от аккорда)
  const CT = [0, 2, 4, 7, 9, 11];
  function P(str) { const a = []; for (let i = 0; i < str.length; i++) { const c = str.charAt(i); a.push(c >= '0' && c <= '9' ? +c : -1); } return a; }
  const ECHO0 = { time: 0.5, fb: 0.25, wet: 0.2, cut: 2200 };

  // Темы. root — MIDI-тоника; beat — длительность шага, с; bar — шагов в такте; cb — тактов на аккорд;
  // prog — ступени аккордов; pad/bass/arp/bells/lead/drums/tex — голоса; echo — эхо для мелодии и колокольчиков.
  const THEMES = {
    // Дубравный Брод: тёплая пастораль в размере 6/8 — арфа, флейта, бурдон
    village: {
      root: 53, scale: IONIAN, beat: 0.3, bar: 6, cb: 1, prog: [0, 3, 0, 4, 5, 3, 1, 4],
      pad: { type: 'triangle', cut: 1300, vol: 0.042, att: 0.35 },
      bass: { type: 'sine', vol: 0.085, pat: P('0..2..'), len: 2.6 },
      arp: { pat: P('0.12.1'), oct: 12, vol: 0.04, cut: 2600, dec: 0.8, prob: 0.85 },
      lead: { type: 'sine', oct: 12, vib: 9, dens: 0.75, resp: 0.6, rh: [1, 2, 2, 3], max: 6, vol: 0.045, att: 0.05, leap: SMALL },
      echo: { time: 0.6, fb: 0.22, wet: 0.22, cut: 2600 },
    },
    village_n: {
      root: 53, scale: IONIAN, beat: 0.42, bar: 6, cb: 2, prog: [0, 5, 3, 0, 1, 4],
      pad: { type: 'sine', cut: 900, vol: 0.05, att: 0.45 },
      bass: { type: 'sine', vol: 0.075, pat: P('0.....'), len: 5 },
      bells: { prob: 0.05, oct: 24, vol: 0.016, dec: 2.4 },
      lead: { type: 'sine', oct: 12, vib: 6, dens: 0.45, resp: 0.4, rh: [2, 3, 4], max: 4, vol: 0.036, att: 0.08, leap: SMALL },
      echo: { time: 0.84, fb: 0.3, wet: 0.26, cut: 2000 },
    },
    // Долина Брода: простор, переборы в миксолидийском ладу
    meadow: {
      root: 55, scale: MIXO, beat: 0.26, bar: 8, cb: 1, swing: 0.12, prog: [0, 6, 3, 0, 0, 6, 4, 4],
      pad: { type: 'triangle', cut: 1500, vol: 0.033, att: 0.3 },
      bass: { type: 'sine', vol: 0.08, pat: P('0...2...'), len: 3 },
      arp: { pat: P('0.2.3.2.'), oct: 0, vol: 0.04, cut: 2200, dec: 0.7, prob: 0.9 },
      lead: { type: 'triangle', cut: 1800, oct: 12, vib: 5, dens: 0.6, resp: 0.5, rh: [1, 2, 2, 3], max: 6, vol: 0.04, leap: SMALL },
      echo: { time: 0.52, fb: 0.2, wet: 0.18, cut: 2400 },
    },
    meadow_n: {
      root: 55, scale: MIXO, beat: 0.38, bar: 8, cb: 2, prog: [0, 3, 6, 0],
      pad: { type: 'sine', cut: 1000, vol: 0.045, att: 0.45 },
      bass: { type: 'sine', vol: 0.07, pat: P('0.......'), len: 6 },
      bells: { prob: 0.04, oct: 24, vol: 0.015, dec: 2.2 },
      lead: { type: 'sine', oct: 12, vib: 5, dens: 0.35, resp: 0.4, rh: [2, 3, 4], max: 4, vol: 0.033, att: 0.08, leap: SMALL },
      echo: { time: 0.76, fb: 0.3, wet: 0.24, cut: 1900 },
    },
    // Шепчущий лес: загадочный дорийский лад, «дышащий» фильтр, широкие интервалы и эхо, шёпот листвы
    forest: {
      root: 50, scale: DORIAN, beat: 0.36, bar: 8, cb: 2, prog: [0, 3, 0, 6],
      pad: { type: 'triangle', cut: 800, vol: 0.05, att: 0.5, sweep: 2.2 },
      bass: { type: 'sine', vol: 0.08, pat: P('0.......'), len: 6 },
      bells: { prob: 0.05, oct: 24, vol: 0.016, dec: 2.6 },
      lead: { type: 'triangle', cut: 1600, oct: 12, vib: 7, dens: 0.55, resp: 0.5, rh: [2, 3, 4, 6], max: 4, vol: 0.038, att: 0.06, leap: WIDE },
      tex: { prob: 0.3, f0: 700, f1: 2400, q: 5, vol: 0.012, len: 3.5 },
      echo: { time: 0.54, fb: 0.42, wet: 0.34, cut: 1800 },
    },
    forest_n: {
      root: 50, scale: AEOL, beat: 0.46, bar: 8, cb: 2, prog: [0, 5, 3, 6],
      pad: { type: 'triangle', cut: 620, vol: 0.05, att: 0.55, sweep: 1.6 },
      bass: { type: 'sine', vol: 0.075, pat: P('0.......'), len: 7 },
      lead: { type: 'sine', oct: 12, vib: 6, dens: 0.35, resp: 0.4, rh: [3, 4, 6], max: 3, vol: 0.034, att: 0.1, leap: WIDE },
      tex: { prob: 0.2, f0: 500, f1: 1600, q: 6, vol: 0.01, len: 4 },
      echo: { time: 0.69, fb: 0.45, wet: 0.36, cut: 1500 },
    },
    // Лагерь Чёрного Клыка: тревожные барабаны 3-3-2, фригийский бурдон, короткие выкрики
    camp: {
      root: 52, scale: PHRYG, beat: 0.19, bar: 8, cb: 2, prog: [0, 1, 0, 6],
      pad: { type: 'sawtooth', cut: 520, vol: 0.028, att: 0.25, open: true },
      bass: { type: 'triangle', vol: 0.07, pat: P('0..0..0.'), len: 1.5 },
      lead: { type: 'square', cut: 900, oct: 12, dens: 0.4, resp: 0.5, rh: [1, 1, 2, 3], max: 4, vol: 0.022, att: 0.01, leap: SMALL },
      drums: { kick: 'x..x..x.', tom: '....x..o', shk: '.o.o.o.o', tomF: 170, vol: 1 },
      echo: { time: 0.38, fb: 0.2, wet: 0.14, cut: 1800 },
    },
    camp_n: {
      root: 52, scale: PHRYG, beat: 0.24, bar: 8, cb: 2, prog: [0, 1, 0, 6],
      pad: { type: 'sawtooth', cut: 420, vol: 0.032, att: 0.35, open: true },
      bass: { type: 'triangle', vol: 0.06, pat: P('0.......'), len: 4 },
      lead: { type: 'square', cut: 700, oct: 12, dens: 0.2, resp: 0.3, rh: [1, 2, 3], max: 3, vol: 0.018, att: 0.01, leap: SMALL },
      drums: { kick: 'x.......x..x....', tom: '......o.........', tomF: 150, vol: 0.8 },
      echo: { time: 0.48, fb: 0.28, wet: 0.16, cut: 1400 },
    },
    // Пепельная топь: тягучий гармонический минор, «плывущие» пэды и мелодия с глиссандо
    marsh: {
      root: 49, scale: HARM, beat: 0.55, bar: 8, cb: 1, prog: [0, 5, 3, 4],
      pad: { type: 'sawtooth', cut: 650, vol: 0.03, att: 0.45, drift: 25 },
      bass: { type: 'sine', vol: 0.08, pat: P('0.......'), len: 7 },
      lead: { type: 'sine', oct: 12, glide: 0.35, vib: 14, vibRate: 3.2, dens: 0.5, resp: 0.5, rh: [2, 3, 4], max: 4, vol: 0.038, att: 0.12, leap: SMALL },
      echo: { time: 0.82, fb: 0.38, wet: 0.3, cut: 1400 },
    },
    marsh_n: {
      root: 49, scale: HARM, beat: 0.68, bar: 8, cb: 1, prog: [0, 5, 0, 1],
      pad: { type: 'sawtooth', cut: 500, vol: 0.032, att: 0.5, drift: 35 },
      bass: { type: 'sine', vol: 0.075, pat: P('0.......'), len: 7 },
      lead: { type: 'sine', oct: 12, glide: 0.5, vib: 16, vibRate: 2.6, dens: 0.3, resp: 0.4, rh: [3, 4], max: 3, vol: 0.033, att: 0.15, leap: SMALL },
      echo: { time: 1.02, fb: 0.4, wet: 0.32, cut: 1200 },
    },
    // Кристальные холмы: колокольчики (FM) в лидийском ладу, воздушный пэд
    hills: {
      root: 57, scale: LYDIAN, beat: 0.24, bar: 8, cb: 2, prog: [0, 1, 0, 4],
      pad: { type: 'triangle', cut: 2200, vol: 0.024, att: 0.4 },
      bass: { type: 'sine', vol: 0.06, pat: P('0...2...'), len: 3 },
      arp: { bell: true, pat: P('0.1.2.3.'), oct: 12, vol: 0.03, dec: 1.8, prob: 0.7 },
      bells: { prob: 0.12, oct: 24, vol: 0.018, dec: 2.4 },
      echo: { time: 0.48, fb: 0.35, wet: 0.3, cut: 3500 },
    },
    hills_n: {
      root: 57, scale: LYDIAN, beat: 0.34, bar: 8, cb: 2, prog: [0, 4, 1, 0],
      pad: { type: 'sine', cut: 1500, vol: 0.035, att: 0.5 },
      bass: { type: 'sine', vol: 0.055, pat: P('0.......'), len: 6 },
      arp: { bell: true, pat: P('0...2...'), oct: 12, vol: 0.024, dec: 2.4, prob: 0.6 },
      bells: { prob: 0.06, oct: 24, vol: 0.014, dec: 2.8 },
      echo: { time: 0.68, fb: 0.4, wet: 0.32, cut: 3000 },
    },
    // Северный перевал: суровые пустые квинты, «рожок», далёкий барабан
    pass: {
      root: 48, scale: AEOL, beat: 0.42, bar: 8, cb: 2, prog: [0, 6, 5, 6],
      pad: { type: 'sawtooth', cut: 600, vol: 0.03, att: 0.5, open: true },
      bass: { type: 'sine', vol: 0.085, pat: P('0.......'), len: 6 },
      lead: { type: 'triangle', cut: 1200, oct: 12, vib: 5, dens: 0.45, resp: 0.5, rh: [2, 4, 6], max: 4, vol: 0.04, att: 0.08, leap: HORN },
      drums: { kick: 'o...............', vol: 0.8 },
      echo: { time: 0.84, fb: 0.35, wet: 0.32, cut: 1500 },
    },
    pass_n: {
      root: 48, scale: AEOL, beat: 0.52, bar: 8, cb: 2, prog: [0, 5, 6, 0],
      pad: { type: 'sawtooth', cut: 480, vol: 0.03, att: 0.55, open: true },
      bass: { type: 'sine', vol: 0.075, pat: P('0.......'), len: 7 },
      lead: { type: 'triangle', cut: 1000, oct: 12, vib: 5, dens: 0.25, resp: 0.4, rh: [4, 6], max: 3, vol: 0.034, att: 0.12, leap: HORN },
      echo: { time: 1.04, fb: 0.38, wet: 0.34, cut: 1300 },
    },
    // Расколотая шахта: глухо — приглушённый пэд, редкие далёкие удары, длинное эхо
    dungeon: {
      root: 50, scale: PHRYG, beat: 0.5, bar: 8, cb: 2, prog: [0, 1, 0, 5],
      pad: { type: 'triangle', cut: 420, vol: 0.06, att: 0.5, drift: 12 },
      bass: { type: 'sine', vol: 0.085, pat: P('0.......'), len: 7 },
      lead: { type: 'triangle', cut: 700, oct: 0, dens: 0.35, resp: 0.4, rh: [3, 4, 6], max: 3, vol: 0.045, att: 0.06, leap: WIDE },
      drums: { knock: 'x...............o.......', vol: 0.8 },
      echo: { time: 1.0, fb: 0.45, wet: 0.42, cut: 800 },
    },
    // Босс: быстрый остинато-бас, барабаны, фригийская доминанта
    boss: {
      root: 57, scale: PHRDOM, beat: 0.17, bar: 8, cb: 1, prog: [0, 1, 0, 6, 0, 1, 5, 4],
      pad: { type: 'sawtooth', cut: 900, vol: 0.03, att: 0.2, open: true, oct: -12 },
      bass: { type: 'sawtooth', cut: 420, vol: 0.06, pat: P('0.00.00.'), len: 0.8, oct: -24 },
      lead: { type: 'square', cut: 1400, oct: 0, dens: 0.7, resp: 0.6, rh: [1, 1, 2], max: 6, vol: 0.026, att: 0.01, leap: SMALL },
      drums: { kick: 'x..x..x.', tom: '....x.xo', shk: 'oooooooo', tomF: 200, vol: 1 },
      echo: { time: 0.34, fb: 0.2, wet: 0.12, cut: 2000 },
    },
    // Главное меню: спокойная тема «Хроник Осколков»
    menu: {
      root: 54, scale: AEOL, beat: 0.46, bar: 8, cb: 2, prog: [0, 5, 2, 6],
      pad: { type: 'triangle', cut: 1200, vol: 0.045, att: 0.4 },
      bass: { type: 'sine', vol: 0.07, pat: P('0...2...'), len: 3.5 },
      bells: { prob: 0.05, oct: 24, vol: 0.016, dec: 2.4 },
      lead: { type: 'sine', oct: 12, vib: 7, dens: 0.6, resp: 0.6, rh: [2, 2, 3, 4], max: 5, vol: 0.042, att: 0.06, leap: SMALL },
      echo: { time: 0.69, fb: 0.35, wet: 0.3, cut: 2200 },
    },
  };
  A.themes = () => Object.keys(THEMES);

  function deg2semi(D, d) { const sc = D.scale, n = sc.length, o = Math.floor(d / n); return sc[d - o * n] + 12 * o; }

  // Экземпляр играющей темы: своя шина (для кроссфейда) и своё эхо
  function Inst(key) {
    const D = THEMES[key], E = D.echo || ECHO0;
    this.key = key; this.def = D;
    this.bus = gainN(0.0001); this.bus.connect(musGain);
    this.send = gainN(E.wet);
    this.dl = ctx.createDelay(2); this.dl.delayTime.value = E.time; ST.nodes++;
    this.fb = gainN(E.fb); this.lp = filt('lowpass', E.cut || 2200, 0.5);
    this.send.connect(this.dl); this.dl.connect(this.lp); this.lp.connect(this.fb); this.fb.connect(this.dl); this.lp.connect(this.bus);
    this.step = 0; this.next = ctx.currentTime + 0.1;
    this.motif = null; this.on = false; this.resp = false; this.shift = 1; this.prev = 0; this.dead = 0;
    ST.themes++;
  }
  Inst.prototype.dispose = function () {
    try { this.send.disconnect(); this.dl.disconnect(); this.lp.disconnect(); this.fb.disconnect(); this.bus.disconnect(); } catch (e) { /* уже отключено */ }
  };

  // Вибрато без LFO-узла: кривая отклонения (в центах), с плавным вступлением; кэшируется
  const vibCache = {};
  function vibCurve(depth, rate, dur) {
    const key = depth + ':' + rate + ':' + Math.round(dur * 10);
    let c = vibCache[key];
    if (!c) {
      const d = Math.round(dur * 10) / 10 || 0.1, n = Math.max(8, Math.ceil(d * 40));
      c = new Float32Array(n);
      for (let i = 0; i < n; i++) { const tt = i / (n - 1) * d; c[i] = depth * Math.sin(2 * Math.PI * rate * tt) * Math.min(1, tt / 0.35); }
      vibCache[key] = c;
    }
    return c;
  }

  function padChord(I, t, notes, len, Pd) {
    const g = gainN(0), f = filt('lowpass', Pd.cut, 0.7), end = t + len * 1.15;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(Pd.vol, t + len * (Pd.att || 0.3));
    g.gain.setValueAtTime(Pd.vol, t + len * 0.75);
    g.gain.linearRampToValueAtTime(0.0001, end);
    if (Pd.sweep) {
      f.frequency.setValueAtTime(Pd.cut * 0.6, t);
      f.frequency.linearRampToValueAtTime(Pd.cut * Pd.sweep, t + len * 0.5);
      f.frequency.linearRampToValueAtTime(Pd.cut * 0.7, end);
    }
    f.connect(g); g.connect(I.bus);
    for (const n of notes) {
      const o = osc(Pd.type, mtof(n), t);
      o.detune.setValueAtTime(rnd(-7, 7), t);
      if (Pd.drift) o.detune.linearRampToValueAtTime(rnd(-Pd.drift, Pd.drift), end);
      o.connect(f); o.start(t); o.stop(end + 0.05);
    }
  }
  function bassNote(I, t, m, dur, B) {
    const o = osc(B.type, mtof(m), t), g = gainN(0);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(B.vol, t + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    if (B.cut) { const f = filt('lowpass', B.cut, 0.8); o.connect(f); f.connect(g); } else o.connect(g);
    g.connect(I.bus);
    o.start(t); o.stop(t + dur + 0.05);
  }
  // щипок (арфа/лютня): треугольник с закрывающимся фильтром
  function pluck(I, t, m, Ar) {
    const o = osc('triangle', mtof(m), t), f = filt('lowpass', Ar.cut || 2400, 1), g = gainN(0), d = Ar.dec || 0.8;
    f.frequency.setValueAtTime(Ar.cut || 2400, t);
    f.frequency.exponentialRampToValueAtTime(320, t + d * 0.7);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Ar.vol, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    o.connect(f); f.connect(g); g.connect(I.bus); g.connect(I.send);
    o.start(t); o.stop(t + d + 0.05);
    ST.notes++;
  }
  // колокольчик: частотная модуляция с негармоническим отношением
  function bell(I, t, m, v, dec) {
    const f = mtof(m), c = osc('sine', f, t), mo = osc('sine', f * 3.5, t), mg = gainN(0), g = gainN(0);
    mg.gain.setValueAtTime(f * 1.4, t);
    mg.gain.exponentialRampToValueAtTime(f * 0.04, t + dec);
    mo.connect(mg); mg.connect(c.frequency);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, v), t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dec);
    c.connect(g); g.connect(I.bus); g.connect(I.send);
    c.start(t); mo.start(t); c.stop(t + dec + 0.05); mo.stop(t + dec + 0.05);
    ST.notes++;
  }
  function leadNote(I, t, m, dur, L) {
    const f = mtof(m), o = osc(L.type, f, t), g = gainN(0);
    if (L.glide && I.prev) { o.frequency.setValueAtTime(mtof(I.prev), t); o.frequency.exponentialRampToValueAtTime(f, t + L.glide); }
    I.prev = m;
    const a = L.att || 0.04, rel = Math.max(0.15, dur * 0.6), end = t + dur + rel;
    if (L.vib) { try { o.detune.setValueCurveAtTime(vibCurve(L.vib, L.vibRate || 5, dur + rel), t, dur + rel); } catch (e) { /* без вибрато */ } }
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(L.vol, t + a);
    g.gain.setValueAtTime(L.vol, t + Math.max(a, dur * 0.7));
    g.gain.exponentialRampToValueAtTime(0.0001, end);
    if (L.cut) { const fl = filt('lowpass', L.cut, 0.8); o.connect(fl); fl.connect(g); } else o.connect(g);
    g.connect(I.bus); g.connect(I.send);
    o.start(t); o.stop(end + 0.05);
    ST.notes++;
  }
  // шёпот: полосовой шум, медленно скользящий по частоте
  function texture(I, t, len, X) {
    const s = nsrc(true), f = filt('bandpass', X.f0, X.q || 5), g = gainN(0), d = Math.min(len, X.len || 3.5);
    f.frequency.setValueAtTime(X.f0, t);
    f.frequency.exponentialRampToValueAtTime(X.f1, t + d * 0.6);
    f.frequency.exponentialRampToValueAtTime(X.f0 * 1.2, t + d);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(X.vol, t + d * 0.4);
    g.gain.linearRampToValueAtTime(0.0001, t + d);
    s.connect(f); f.connect(g); g.connect(I.bus); g.connect(I.send);
    s.start(t, Math.random()); s.stop(t + d + 0.05);
  }
  function patV(p, s) { if (!p) return 0; const c = p.charAt(s % p.length); return c === 'x' ? 1 : c === 'o' ? 0.55 : 0; }
  function drumStep(I, t, s) {
    const Dr = I.def.drums, v = (Dr.vol || 1) * rnd(0.85, 1);
    let k = patV(Dr.kick, s);
    if (k) { const o = osc('sine', 130, t), g = gainN(0); o.frequency.exponentialRampToValueAtTime(48, t + 0.16); env(g, t, 0.002, 0.24, 0.16 * k * v); o.connect(g); g.connect(I.bus); o.start(t); o.stop(t + 0.3); }
    k = patV(Dr.tom, s);
    if (k) { const f0 = Dr.tomF || 180, o = osc('sine', f0, t), g = gainN(0); o.frequency.exponentialRampToValueAtTime(f0 * 0.62, t + 0.18); env(g, t, 0.002, 0.2, 0.1 * k * v); o.connect(g); g.connect(I.bus); o.start(t); o.stop(t + 0.26); }
    k = patV(Dr.shk, s);
    if (k) noise(0.002, 0.04, 0.022 * k * v, 'highpass', 6500, 0, 0.7, t, I.bus);
    k = patV(Dr.knock, s);
    if (k) {
      const g = noise(0.002, 0.14, 0.13 * k * v, 'bandpass', 240, 0, 2.5, t, I.bus);
      g.connect(I.send);
      tone(105, 'sine', 0.002, 0.12, 0.05 * k * v, 70, I.bus, t);
    }
  }
  function makeMotif(D) {
    const L = D.lead, rh = L.rh || [2, 2, 3, 4], leap = L.leap || SMALL, span = D.bar * 2, ev = [];
    let s = 0, d = pick([0, 2, 4]);
    while (s < span - 1 && ev.length < (L.max || 5)) {
      const l = pick(rh);
      ev.push({ s, d, l: Math.min(l, span - s) });
      s += l + (Math.random() < 0.2 ? rh[0] : 0);
      d = Math.max(-3, Math.min(9, d + pick(leap)));
    }
    return ev;
  }
  // Мелодия фразами по 4 такта: мотив (2 такта) и ответ — тот же мотив со сдвигом и кадансом на приму аккорда
  function leadStep(I, t, s, cd) {
    const D = I.def, L = D.lead, span = D.bar * 2, ph = s % (span * 2), off = ph % span;
    if (ph === 0) {
      if (!I.motif || Math.random() < 0.4) I.motif = makeMotif(D);
      I.on = Math.random() < L.dens;
      I.resp = Math.random() < (L.resp || 0.5);
      I.shift = pick([1, 2, -1, 3]);
    }
    const second = ph >= span;
    if (!I.on || (second && !I.resp)) return;
    const M = I.motif;
    for (let i = 0; i < M.length; i++) {
      const e = M[i];
      if (e.s !== off) continue;
      let d = e.d + (second ? I.shift : 0);
      if (second && i === M.length - 1) d = 0;
      leadNote(I, t, D.root + num(L.oct, 12) + deg2semi(D, cd + d), e.l * D.beat, L);
      return;
    }
  }
  function playStep(I, t) {
    const D = I.def, s = I.step, B = D.bar, cb = D.cb || 1, R = D.root;
    const bar = Math.floor(s / B), pos = s % B;
    const cd = D.prog[Math.floor(bar / cb) % D.prog.length];
    const tt = t + (D.swing && (pos & 1) ? D.swing * D.beat : 0);
    if (pos === 0 && bar % cb === 0) {
      const len = D.beat * B * cb;
      if (D.pad) {
        const Pd = D.pad, degs = Pd.open ? [0, 4, 7] : [0, 2, 4], notes = [];
        for (const k of degs) notes.push(R + num(Pd.oct, 0) + deg2semi(D, cd + k));
        padChord(I, t, notes, len, Pd);
      }
      if (D.tex && Math.random() < D.tex.prob) texture(I, t, len, D.tex);
    }
    if (D.bass) { const k = D.bass.pat[pos]; if (k >= 0) bassNote(I, tt, R + num(D.bass.oct, -12) + deg2semi(D, cd + CT[k]), D.bass.len * D.beat, D.bass); }
    if (D.arp) {
      const Ar = D.arp, k = Ar.pat[pos];
      if (k >= 0 && Math.random() < (Ar.prob || 1)) {
        const m = R + Ar.oct + deg2semi(D, cd + CT[k]);
        if (Ar.bell) bell(I, tt, m, Ar.vol * rnd(0.7, 1), Ar.dec || 1.6); else pluck(I, tt, m, Ar);
      }
    }
    if (D.bells && Math.random() < D.bells.prob) bell(I, tt, R + D.bells.oct + deg2semi(D, cd + CT[Math.floor(Math.random() * 4)]), D.bells.vol * rnd(0.6, 1), D.bells.dec || 2.2);
    if (D.lead) leadStep(I, tt, s, cd);
    if (D.drums) drumStep(I, tt, s);
  }

  // Планировщик с упреждением: ноты ставятся точно по часам контекста, таймер лишь «подкидывает» окно
  function sched() {
    schedTimer = null;
    if (!ctx || paused || muted || !cur) return;
    const now = ctx.currentTime;
    if (cur.next < now - 0.2) cur.next = now + 0.05; // таймеры притормозили — не догоняем пачкой нот
    let n = 0;
    while (cur.next < now + LOOK && n++ < 16) {
      try { playStep(cur, cur.next); } catch (e) { /* шаг пропускаем */ }
      cur.step++; cur.next += cur.def.beat;
    }
    schedTimer = setTimeout(sched, TICK);
  }
  function startSched() { if (!schedTimer && cur && ctx && !paused && !muted) schedTimer = setTimeout(sched, 15); }
  function stopSched() { if (schedTimer) { clearTimeout(schedTimer); schedTimer = null; } }

  function fadeOut(I, fast) {
    const t = ctx.currentTime, g = I.bus.gain, d = fast ? 0.12 : FADE;
    g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(0, t + d);
    I.dead = t + d + 0.3;
    olds.push(I);
    while (olds.length > 2) { // частые смены: самую старую тему гасим быстро
      const o = olds.shift(), og = o.bus.gain;
      og.cancelScheduledValues(t); og.setValueAtTime(og.value, t); og.linearRampToValueAtTime(0, t + 0.08);
      setTimeout(() => o.dispose(), 200);
    }
    reap();
  }
  function reap() {
    if (reapTimer) return;
    reapTimer = setTimeout(function r() {
      reapTimer = null;
      if (!ctx || paused) return;
      const now = ctx.currentTime, idle = ctx.state !== 'running'; // контекст спит — гасить нечего, сразу освобождаем
      for (let i = olds.length - 1; i >= 0; i--) if (idle || now >= olds[i].dead) { olds[i].dispose(); olds.splice(i, 1); }
      if (olds.length) reapTimer = setTimeout(r, 500);
    }, 500);
  }
  function switchTheme(key) {
    if (cur) { fadeOut(cur, false); cur = null; }
    if (!key) return;
    const t = ctx.currentTime;
    cur = new Inst(key);
    cur.bus.gain.setValueAtTime(0.0001, t);
    cur.bus.gain.linearRampToValueAtTime(1, t + FADE);
    cur.next = t + 0.08;
  }
  function syncMusic() {
    if (!ctx) return;
    const mv = vol('music');
    if (paused || muted || mv <= 0 || !wantKey) {
      stopSched();
      if (!paused && cur && (muted || mv <= 0 || !wantKey)) { fadeOut(cur, mv <= 0 || muted); cur = null; }
      return;
    }
    if (!cur || cur.key !== wantKey) switchTheme(wantKey);
    startSched();
  }
  // 'world'/'night' → тема зоны (дневная или ночная); шахта всегда звучит как подземелье
  function resolveTheme() {
    let k = baseMode;
    if (k && !THEMES[k] && k !== 'night') k = 'world';
    if (k === 'world' || k === 'night') {
      const z = zone || 'meadow';
      if (z === 'mine') k = 'dungeon';
      else {
        k = z + (baseMode === 'night' ? '_n' : '');
        if (!THEMES[k]) k = baseMode === 'night' ? 'meadow_n' : 'meadow';
      }
    }
    wantKey = k || null;
    syncMusic();
  }
  A.music = function (mode) {
    mode = mode || null;
    if (mode === baseMode) return;
    baseMode = mode;
    if ((mode === 'world' || mode === 'night') && !zone) zone = zoneNow();
    resolveTheme();
  };
  A.mode = () => baseMode;

  // ───────────── Зона игрока ─────────────
  let zone = null, pendZ = null, pendT = 0, zoneT = 0;
  function zoneNow() {
    const G = V.Game, p = G && G.player;
    if (!p || !p.pos || !V.World || !V.World.zoneAt) return null;
    return V.World.zoneAt(p.pos.x, p.pos.z);
  }
  // смена зоны засчитывается, если держится ~1 с: на границе тема не «дёргается»
  function trackZone(step) {
    const z = zoneNow();
    if (!z || z === zone) { pendZ = null; return; }
    if (zone === null) { zone = z; resolveTheme(); return; }
    if (z !== pendZ) { pendZ = z; pendT = 0; return; }
    pendT += step;
    if (pendT >= 1) { zone = z; pendZ = null; resolveTheme(); }
  }
  function dayK() {
    const G = V.Game, h = (G && typeof G.dayT === 'number' ? G.dayT : 0.36) * 24;
    return clamp01(Math.sin((h - 6) / 12 * Math.PI) * 1.6 + 0.35);
  }

  // ───────────── Эмбиент ─────────────
  // Всё тихо и редко; вес зоны ускоряет появление, время суток — включает/выключает канал.
  const TOD = {
    day: (k) => smooth(0.3, 0.6, k),
    night: (k) => 1 - smooth(0.2, 0.45, k),
    any: () => 1,
    frog: (k) => 0.4 + 0.6 * (1 - smooth(0.2, 0.45, k)),
  };
  const AMB = {
    birds: { z: { village: 0.8, meadow: 1, forest: 0.9, hills: 0.35, camp: 0.2, marsh: 0.15, pass: 0.1 }, tod: 'day', gap: [3, 9], fn: bird },
    crickets: { z: { village: 1, meadow: 1, forest: 0.8, camp: 0.6, marsh: 0.5, hills: 0.4 }, tod: 'night', gap: [1.2, 3.6], fn: cricket },
    owl: { z: { forest: 1, meadow: 0.3, village: 0.2 }, tod: 'night', gap: [16, 34], fn: owl },
    frog: { z: { marsh: 1, village: 0.12 }, tod: 'frog', gap: [4, 11], fn: frog },
    bubble: { z: { marsh: 1 }, tod: 'any', gap: [1.6, 5], fn: bubble },
    leaves: { z: { forest: 1, meadow: 0.3 }, tod: 'day', gap: [7, 16], fn: leaves },
    drip: { z: { mine: 1 }, tod: 'any', gap: [1.3, 4.2], fn: drip },
    rumble: { z: { mine: 1 }, tod: 'any', gap: [22, 45], fn: rumble },
  };
  for (const id in AMB) AMB[id].t = rnd(AMB[id].gap[0] * 0.3, AMB[id].gap[1]);
  const WIND = { hills: 1, pass: 1.4, meadow: 0.25, camp: 0.2, marsh: 0.2 };
  let windEnd = 0, windNext = 0, fireList = null, fireProx = 0, fireT = 0, fireCheckT = 0, fireBus = null, caveIn = null;

  function ambPlay(fn, k) {
    const now = ctx.currentTime;
    if (!room(voices.amb, MAX_AMB, now)) return;
    let end = now + 0.5;
    try { end = fn(k) || end; } catch (e) { /* пропуск */ }
    voices.amb.push(end + 0.05);
    ST.amb++;
  }
  // огибающая отдельной «ноты» внутри одного генератора (птица, сверчок, сова)
  function blip(o, g, tt, f0, f1, d, pk, a) {
    o.frequency.setValueAtTime(f0, tt);
    if (f1 && f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, tt + d);
    g.gain.setValueAtTime(0.0001, tt);
    g.gain.linearRampToValueAtTime(pk, tt + (a || Math.min(0.012, d * 0.3)));
    g.gain.exponentialRampToValueAtTime(0.0001, tt + d);
    return tt + d;
  }
  function bird(k) {
    const t = ctx.currentTime + 0.02, o = osc('sine', 3000, t), g = gainN(0), r = Math.random(), pk = 0.028 * k;
    g.gain.setValueAtTime(0.0001, t);
    let end = t;
    if (r < 0.4) { // свист из 2–3 нот
      const f = rnd(2100, 3200), n = Math.random() < 0.5 ? 3 : 2;
      let tt = t;
      for (let i = 0; i < n; i++) { const d = rnd(0.07, 0.13), f0 = f * rnd(0.88, 1.12); end = blip(o, g, tt, f0, f0 * rnd(1.08, 1.4), d, pk); tt = end + rnd(0.04, 0.1); }
    } else if (r < 0.75) { // трель
      const f = rnd(3600, 4700), n = 5 + Math.floor(Math.random() * 5);
      for (let i = 0; i < n; i++) end = blip(o, g, t + i * 0.06, f * rnd(0.97, 1.04), f * 0.82, 0.04, pk * 0.7);
    } else { // переливы вверх-вниз
      const f = rnd(1700, 2400);
      for (let i = 0; i < 4; i++) { const up = i % 2 === 0; end = blip(o, g, t + i * 0.11, up ? f : f * 1.3, up ? f * 1.3 : f * 0.95, 0.09, pk * 0.85); }
    }
    o.connect(g); panTo(g, ambGain, rnd(-0.7, 0.7));
    o.start(t); o.stop(end + 0.05);
    return end;
  }
  function cricket(k) {
    const t = ctx.currentTime + 0.02, f = rnd(4200, 4900), o = osc('sine', f, t), g = gainN(0), pk = 0.014 * k;
    g.gain.setValueAtTime(0.0001, t);
    const groups = 2 + (Math.random() < 0.5 ? 1 : 0), pulses = 3 + (Math.random() < 0.4 ? 1 : 0);
    let end = t;
    for (let j = 0; j < groups; j++) for (let i = 0; i < pulses; i++) end = blip(o, g, t + j * 0.3 + i * 0.04, f, f, 0.022, pk, 0.004);
    o.connect(g); panTo(g, ambGain, rnd(-0.8, 0.8));
    o.start(t); o.stop(end + 0.05);
    return end;
  }
  function owl(k) {
    const t = ctx.currentTime + 0.02, f = rnd(330, 400), o = osc('sine', f, t), g = gainN(0), pk = 0.032 * k;
    g.gain.setValueAtTime(0.0001, t);
    let end = t;
    const pat = [[0, 0.34], [0.58, 0.16], [0.82, 0.36]];
    for (const h of pat) end = blip(o, g, t + h[0], f * 1.04, f * 0.92, h[1], pk, 0.06);
    o.connect(g); panTo(g, ambGain, rnd(-0.6, 0.6));
    o.start(t); o.stop(end + 0.05);
    return end;
  }
  function frog(k) {
    const t = ctx.currentTime + 0.02, f = rnd(95, 140), o = osc('sawtooth', f, t), bp = filt('bandpass', rnd(450, 700), 2.5), g = gainN(0), pk = 0.03 * k;
    g.gain.setValueAtTime(0.0001, t);
    const n = 6 + Math.floor(Math.random() * 5), croaks = Math.random() < 0.4 ? 2 : 1;
    let end = t;
    for (let c = 0; c < croaks; c++) for (let i = 0; i < n; i++) end = blip(o, g, t + c * 0.45 + i * 0.03, f, f * 0.96, 0.02, pk, 0.004);
    o.connect(bp); bp.connect(g); panTo(g, ambGain, rnd(-0.7, 0.7));
    o.start(t); o.stop(end + 0.05);
    return end;
  }
  function bubble(k) {
    const t = ctx.currentTime + 0.02, o = osc('sine', 200, t), g = gainN(0), pk = 0.04 * k;
    g.gain.setValueAtTime(0.0001, t);
    const n = 1 + Math.floor(Math.random() * 3);
    let tt = t, end = t;
    for (let i = 0; i < n; i++) { const f0 = rnd(160, 300), d = rnd(0.05, 0.09); end = blip(o, g, tt, f0, f0 * rnd(1.8, 2.6), d, pk * rnd(0.6, 1), 0.008); tt = end + rnd(0.06, 0.2); }
    o.connect(g); panTo(g, ambGain, rnd(-0.6, 0.6));
    o.start(t); o.stop(end + 0.05);
    return end;
  }
  function leaves(k) {
    const t = ctx.currentTime + 0.02, d = rnd(0.5, 1.1), s = nsrc(false), f = filt('bandpass', 1800, 0.8), g = gainN(0);
    f.frequency.setValueAtTime(1800, t); f.frequency.linearRampToValueAtTime(3200, t + d);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.013 * k, t + d * 0.4); g.gain.linearRampToValueAtTime(0.0001, t + d);
    s.connect(f); f.connect(g); panTo(g, ambGain, rnd(-0.8, 0.8));
    s.start(t, Math.random()); s.stop(t + d + 0.05);
    return t + d;
  }
  function cave() {
    if (!caveIn) { // общее эхо пещеры для капель и шагов в шахте
      caveIn = gainN(0.6);
      const dl = ctx.createDelay(1), fb = gainN(0.38), lp = filt('lowpass', 2200, 0.5); ST.nodes++;
      dl.delayTime.value = 0.27;
      caveIn.connect(dl); dl.connect(lp); lp.connect(fb); fb.connect(dl); lp.connect(ambGain);
    }
    return caveIn;
  }
  function drip(k) {
    const t = ctx.currentTime + 0.02, f = rnd(1300, 2600), o = osc('sine', f, t), g = gainN(0);
    o.frequency.exponentialRampToValueAtTime(f * 1.5, t + 0.04);
    env(g, t, 0.002, 0.15, 0.04 * k);
    o.connect(g); panTo(g, ambGain, rnd(-0.7, 0.7)); g.connect(cave());
    o.start(t); o.stop(t + 0.2);
    return t + 0.6;
  }
  function rumble(k) {
    const t = ctx.currentTime + 0.02, s = nsrc(true), f = filt('lowpass', 140, 0.7), g = gainN(0);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.05 * k, t + 1.2); g.gain.linearRampToValueAtTime(0.0001, t + 3.2);
    s.connect(f); f.connect(g); g.connect(ambGain);
    s.start(t, Math.random()); s.stop(t + 3.3);
    return t + 3.3;
  }
  function gust(w) {
    const t = ctx.currentTime + 0.02, d = rnd(4, 8), s = nsrc(true), f = filt('bandpass', 380, 0.6), g = gainN(0), pk = Math.min(0.045, 0.028 * w);
    f.frequency.setValueAtTime(rnd(300, 420), t);
    f.frequency.linearRampToValueAtTime(rnd(750, 1000), t + d * 0.5);
    f.frequency.linearRampToValueAtTime(rnd(380, 520), t + d);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(pk, t + d * 0.45); g.gain.linearRampToValueAtTime(0.0001, t + d);
    s.connect(f); f.connect(g);
    if (ctx.createStereoPanner) {
      const p = ctx.createStereoPanner(), a = rnd(-0.6, 0.6); ST.nodes++;
      p.pan.setValueAtTime(a, t); p.pan.linearRampToValueAtTime(-a, t + d);
      g.connect(p); p.connect(ambGain);
    } else g.connect(ambGain);
    s.start(t, Math.random()); s.stop(t + d + 0.05);
    ST.amb++;
    return t + d;
  }
  // костры: позиции берём из анимируемых огней мира (костёр — радиус 11, факел — 5)
  function fires() {
    if (fireList) return fireList;
    const W = V.World;
    if (!W || !W.anim || !W.anim.length) return [];
    fireList = [];
    for (const a of W.anim) if (a.type === 'fire' && a.mesh && a.mesh.position) fireList.push({ x: a.mesh.position.x, z: a.mesh.position.z, r: a.small ? 5 : 11 });
    if (!fireList.length) fireList.push({ x: 8, z: 112, r: 11 }); // костёр деревни
    return fireList;
  }
  function crackle(prox) {
    const now = ctx.currentTime;
    if (!room(voices.amb, MAX_AMB + 2, now)) return;
    if (!fireBus) { fireBus = filt('highpass', 1600, 0.7); fireBus.connect(ambGain); }
    const big = Math.random() < 0.1, t = now + 0.01, d = big ? rnd(0.02, 0.05) : rnd(0.005, 0.022);
    const s = nsrc(false), g = gainN(0);
    env(g, t, 0.001, d, 0.07 * Math.pow(prox, 1.5) * rnd(0.4, 1) * (big ? 1.8 : 1));
    s.connect(g); g.connect(fireBus);
    s.start(t, Math.random() * 1.8); s.stop(t + d + 0.02);
    voices.amb.push(t + d + 0.02);
    ST.amb++;
  }
  function ambient(dt, p) {
    const k = dayK(), z = zone, now = ctx.currentTime;
    for (const id in AMB) {
      const c = AMB[id], w = (c.z[z] || 0) * TOD[c.tod](k);
      if (w <= 0.01) continue;
      c.t -= dt * w;
      if (c.t > 0) continue;
      c.t = rnd(c.gap[0], c.gap[1]);
      ambPlay(c.fn, Math.min(1, 0.55 + 0.45 * w));
    }
    const ww = WIND[z] || 0;
    if (ww > 0 && now >= windNext && now >= windEnd) { windEnd = gust(ww); windNext = windEnd + rnd(1, 5) / ww; }
    fireCheckT -= dt;
    if (fireCheckT <= 0) {
      fireCheckT = 0.25;
      fireProx = 0;
      for (const f of fires()) {
        const dx = f.x - p.pos.x, dz = f.z - p.pos.z, d = Math.sqrt(dx * dx + dz * dz);
        if (d < f.r) fireProx = Math.max(fireProx, 1 - d / f.r);
      }
    }
    if (fireProx > 0) {
      fireT -= dt;
      if (fireT <= 0) { fireT = rnd(0.05, 0.28) / (0.3 + fireProx); crackle(fireProx); }
    }
  }

  // ───────────── Шаги ─────────────
  // Шаг синхронизирован с фазой анимации ног (V.Models.animate: два шага за период 2π).
  // Верхом — галоп «та-та-там» по фазе модели скакуна.
  const GALLOP = [0, 0.14, 0.28], GALLOP_V = [0.7, 0.8, 1];
  let stepIdx = null, hoofFr = null, stepT = 0, wasGround = true;
  function surface(p) {
    if (V.World && V.World.inWater && V.World.inWater(p.pos)) return 'water';
    switch (zone) {
      case 'mine': return 'stone';
      case 'hills': case 'pass': return 'gravel';
      case 'marsh': return 'mud';
      case 'forest': return 'leaf';
      default: return 'grass';
    }
  }
  function footstep(p, mv, alt) {
    const now = ctx.currentTime;
    if (!room(voices.step, MAX_STEP, now)) return;
    curEnd = now;
    const t = now + 0.005, k = 0.6 + 0.4 * Math.min(1, mv), pr = 1 + rnd(-0.08, 0.08) + (alt ? 0.04 : -0.04);
    switch (surface(p)) {
      case 'water': noise(0.006, 0.16, 0.06 * k, 'bandpass', 1400 * pr, 500, 1.2, t, stepGain); break;
      case 'stone': {
        const g = noise(0.002, 0.05, 0.06 * k, 'bandpass', 2600 * pr, 1800, 1.6, t, stepGain);
        g.connect(cave());
        tone(190 * pr, 'triangle', 0.002, 0.05, 0.03 * k, 120, stepGain, t);
        break;
      }
      case 'gravel': noise(0.003, 0.06, 0.05 * k, 'bandpass', 2200 * pr, 1400, 0.9, t, stepGain); noise(0.002, 0.035, 0.025 * k, 'highpass', 3500, 0, 0.7, t + 0.025, stepGain); break;
      case 'mud': noise(0.01, 0.12, 0.06 * k, 'lowpass', 900 * pr, 220, 1.5, t, stepGain); break;
      case 'leaf': noise(0.004, 0.07, 0.045 * k, 'lowpass', 1500 * pr, 600, 0.8, t, stepGain); noise(0.004, 0.05, 0.018 * k, 'bandpass', 3800, 2600, 1.2, t + 0.01, stepGain); break;
      default: noise(0.004, 0.07, 0.05 * k, 'lowpass', 1100 * pr, 450, 0.8, t, stepGain);
    }
    voices.step.push(curEnd + 0.05);
    ST.steps++;
  }
  function hoof(p, i) {
    const now = ctx.currentTime;
    if (!room(voices.step, MAX_STEP + 1, now)) return;
    curEnd = now;
    const t = now + 0.005, v = GALLOP_V[i] * rnd(0.85, 1), pr = 1 + rnd(-0.06, 0.06), s = surface(p);
    tone(140 * pr, 'sine', 0.002, 0.07, 0.08 * v, 60, stepGain, t);
    if (s === 'water') noise(0.004, 0.12, 0.05 * v, 'bandpass', 1300, 500, 1.2, t, stepGain);
    else if (s === 'gravel' || s === 'stone') noise(0.001, 0.03, 0.04 * v, 'bandpass', 2000 * pr, 1400, 1.4, t, stepGain);
    else noise(0.002, 0.04, 0.04 * v, 'lowpass', 900 * pr, 300, 0.8, t, stepGain);
    voices.step.push(curEnd + 0.05);
    ST.steps++;
  }
  function landing() {
    const now = ctx.currentTime;
    if (!room(voices.step, MAX_STEP + 1, now)) return;
    curEnd = now;
    noise(0.004, 0.1, 0.06, 'lowpass', 700, 200, 0.8, now, stepGain);
    tone(100, 'sine', 0.003, 0.1, 0.045, 55, stepGain, now);
    voices.step.push(curEnd + 0.05);
    ST.steps++;
  }
  function steps(dt, p) {
    if (p.dead) { stepIdx = null; hoofFr = null; return; }
    const grounded = p.grounded !== false;
    if (grounded && !wasGround && !p.mounted) landing();
    wasGround = grounded;
    const mv = p.moveNow || 0;
    if (!grounded || mv < 0.08) { stepIdx = null; hoofFr = null; stepT = 0; return; }
    if (p.mounted) {
      stepIdx = null;
      const H = V.Game.mountModel, ph = H && typeof H.phase === 'number' ? H.phase : null;
      if (ph === null) { // запасной ритм, если у модели нет фазы
        stepT -= dt;
        if (stepT <= 0) { stepT = 0.15; hoof(p, 2); }
        return;
      }
      const fr = ((ph / (2 * Math.PI)) % 1 + 1) % 1;
      if (hoofFr !== null && fr !== hoofFr) {
        for (let i = 0; i < GALLOP.length; i++) {
          const b = GALLOP[i];
          if (fr > hoofFr ? (b > hoofFr && b <= fr) : (b > hoofFr || b <= fr)) hoof(p, i);
        }
      }
      hoofFr = fr;
      return;
    }
    hoofFr = null;
    const ph = p.P && typeof p.P.phase === 'number' ? p.P.phase : null;
    if (ph === null) {
      stepT -= dt;
      if (stepT <= 0) { stepT = Math.PI / (9 * Math.min(1.6, 0.6 + mv)); footstep(p, mv, 0); }
      return;
    }
    const idx = Math.floor(ph / Math.PI);
    if (stepIdx !== null && idx !== stepIdx) footstep(p, mv, idx & 1);
    stepIdx = idx;
  }

  // ───────────── Кадр ─────────────
  A.update = function (dt) {
    if (!ctx || paused || !(dt > 0)) return;
    const G = V.Game, p = G && G.player;
    if (!p || G.state !== 'play') { stepIdx = null; hoofFr = null; zone = null; pendZ = null; return; }
    zoneT -= dt;
    if (zoneT <= 0) { zoneT = 0.25; trackZone(0.25); }
    if (muted || ctx.state !== 'running' || vol('sfx') <= 0) return;
    ambient(dt, p);
    if (V.UI && V.UI.isWinOpen && V.UI.isWinOpen()) { stepIdx = null; hoofFr = null; return; }
    steps(dt, p);
  };

  // Состояние для автотестов и отладки
  A.stats = function () {
    const now = ctx ? ctx.currentTime : 0;
    const live = (pool) => { let n = 0; for (const e of pool) if (e > now) n++; return n; };
    return {
      ctx: ctx ? ctx.state : 'none', paused, muted, mode: baseMode, theme: cur ? cur.key : null, want: wantKey,
      fading: olds.length, zone, dayK: Math.round(dayK() * 100) / 100, sched: !!schedTimer,
      nodes: ST.nodes, sfx: ST.sfx, dropped: ST.dropped, amb: ST.amb, steps: ST.steps, notes: ST.notes, themes: ST.themes,
      sfxVoices: live(voices.sfx), ambVoices: live(voices.amb), fireProx: Math.round(fireProx * 100) / 100,
      musGain: musGain ? Math.round(musGain.gain.value * 1000) / 1000 : 0, sfxGain: sfxGain ? Math.round(sfxGain.gain.value * 1000) / 1000 : 0,
      bus: cur ? Math.round(cur.bus.gain.value * 100) / 100 : 0,
    };
  };
})(window.V);
