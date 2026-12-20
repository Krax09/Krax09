// Вельмора — процедурный звук (WebAudio): эффекты и генеративная фоновая музыка.
'use strict';
(function (V) {
  const A = {};
  V.Audio = A;
  let ctx = null, master = null, sfxGain = null, musGain = null, noiseBuf = null;
  let musicMode = null, musicTimer = null, step = 0;
  const last = {};

  A.init = function () {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
    } catch (e) { ctx = null; return; }
    master = ctx.createGain(); master.gain.value = 0.9; master.connect(ctx.destination);
    sfxGain = ctx.createGain(); sfxGain.connect(master);
    musGain = ctx.createGain(); musGain.connect(master);
    A.applyVolume();
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 1.5, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    if (musicMode) { const m = musicMode; musicMode = null; A.music(m); }
  };
  A.applyVolume = function () {
    if (!ctx || !V.settings) return;
    sfxGain.gain.value = V.settings.sfx * 0.8;
    musGain.gain.value = V.settings.music * 0.35;
  };
  A.suspend = function () { if (ctx && ctx.state === 'running') ctx.suspend(); };
  A.resume = function () { if (ctx && ctx.state === 'suspended') ctx.resume(); };

  function env(g, t, a, d, peak) {
    g.gain.cancelScheduledValues(t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
  }
  function tone(freq, type, a, d, peak, slideTo, dest, when) {
    const t = (when || ctx.currentTime);
    const o = ctx.createOscillator(); const g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + a + d);
    env(g, t, a, d, peak);
    o.connect(g); g.connect(dest || sfxGain);
    o.start(t); o.stop(t + a + d + 0.05);
  }
  function noise(a, d, peak, filterType, f0, f1, q, when) {
    const t = (when || ctx.currentTime);
    const s = ctx.createBufferSource(); s.buffer = noiseBuf;
    const f = ctx.createBiquadFilter(); f.type = filterType; f.Q.value = q || 1;
    f.frequency.setValueAtTime(f0, t);
    if (f1) f.frequency.exponentialRampToValueAtTime(f1, t + a + d);
    const g = ctx.createGain(); env(g, t, a, d, peak);
    s.connect(f); f.connect(g); g.connect(sfxGain);
    s.start(t, Math.random() * 0.5); s.stop(t + a + d + 0.05);
  }

  const SFX = {
    hit: () => { noise(0.002, 0.12, 0.5, 'lowpass', 1800, 300); tone(140, 'triangle', 0.002, 0.1, 0.25, 70); },
    crit: () => { noise(0.002, 0.2, 0.7, 'lowpass', 3000, 400); tone(200, 'square', 0.002, 0.15, 0.15, 60); },
    swing: () => noise(0.01, 0.12, 0.25, 'bandpass', 600, 2400, 2),
    slash: () => { noise(0.005, 0.18, 0.4, 'bandpass', 3000, 700, 1.5); },
    stab: () => { noise(0.002, 0.08, 0.35, 'highpass', 2500, 1200); tone(300, 'triangle', 0.002, 0.06, 0.15, 150); },
    heavy: () => { noise(0.003, 0.3, 0.7, 'lowpass', 1200, 120); tone(90, 'sine', 0.003, 0.3, 0.5, 40); },
    shield: () => { tone(220, 'square', 0.002, 0.12, 0.18, 110); noise(0.002, 0.1, 0.4, 'bandpass', 1500, 800, 3); },
    charge: () => noise(0.05, 0.35, 0.5, 'bandpass', 400, 2000, 1),
    thunder: () => { noise(0.01, 0.6, 0.8, 'lowpass', 800, 60); tone(60, 'sine', 0.01, 0.5, 0.5, 30); },
    cast: () => tone(440, 'sine', 0.05, 0.4, 0.08, 880),
    fire: () => noise(0.02, 0.4, 0.4, 'bandpass', 900, 300, 0.8),
    frost: () => { tone(1800, 'sine', 0.005, 0.3, 0.12, 2600); tone(2400, 'triangle', 0.01, 0.25, 0.06, 1800); },
    arcane: () => { tone(660, 'sine', 0.01, 0.3, 0.15, 330); tone(990, 'sine', 0.01, 0.3, 0.08, 495); },
    explode: () => { noise(0.005, 0.8, 0.9, 'lowpass', 2000, 80); tone(70, 'sine', 0.005, 0.6, 0.6, 30); },
    blink: () => tone(300, 'sine', 0.01, 0.25, 0.2, 1500),
    arrow: () => noise(0.002, 0.15, 0.3, 'highpass', 4000, 1500),
    shoot: () => { tone(180, 'triangle', 0.002, 0.07, 0.2, 90); noise(0.002, 0.1, 0.2, 'highpass', 3000, 2000); },
    heal: () => { [523, 659, 784].forEach((f, i) => tone(f, 'sine', 0.02, 0.5, 0.12, 0, null, ctx.currentTime + i * 0.07)); },
    buff: () => { tone(392, 'triangle', 0.02, 0.4, 0.12, 784); },
    jump: () => tone(200, 'sine', 0.01, 0.15, 0.15, 400),
    levelup: () => { [392, 494, 587, 784, 988].forEach((f, i) => tone(f, 'triangle', 0.02, 0.6, 0.18, 0, null, ctx.currentTime + i * 0.11)); },
    quest: () => { [523, 659].forEach((f, i) => tone(f, 'triangle', 0.02, 0.35, 0.16, 0, null, ctx.currentTime + i * 0.12)); },
    questdone: () => { [523, 659, 784, 1047].forEach((f, i) => tone(f, 'triangle', 0.02, 0.5, 0.16, 0, null, ctx.currentTime + i * 0.1)); },
    coin: () => { tone(1300, 'square', 0.002, 0.06, 0.06); tone(1750, 'square', 0.002, 0.12, 0.06, 0, null, ctx.currentTime + 0.06); },
    loot: () => tone(880, 'triangle', 0.005, 0.2, 0.12, 1320),
    click: () => tone(900, 'sine', 0.002, 0.05, 0.08),
    error: () => tone(160, 'square', 0.002, 0.15, 0.08, 120),
    death: () => { tone(330, 'sawtooth', 0.02, 1.2, 0.12, 80); },
    mobdie: () => { noise(0.005, 0.3, 0.3, 'lowpass', 900, 100); },
    gather: () => { noise(0.01, 0.15, 0.2, 'bandpass', 1800, 900, 2); },
    mount: () => { noise(0.01, 0.1, 0.2, 'lowpass', 600, 200); tone(120, 'sine', 0.01, 0.1, 0.2, 0, null, ctx.currentTime + 0.15); },
    alert: () => { tone(880, 'square', 0.005, 0.12, 0.08); tone(660, 'square', 0.005, 0.12, 0.08, 0, null, ctx.currentTime + 0.14); },
  };
  A.sfx = function (name) {
    if (!ctx || !SFX[name] || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    if (last[name] && now - last[name] < 0.04) return; // защита от «пулемёта»
    last[name] = now;
    try { SFX[name](); } catch (e) { /* ignore */ }
  };

  // ── Генеративная музыка ──
  // Ладовые наборы (ступени от тоники), последовательности аккордов
  const MODES = {
    world: { root: 57, scale: [0, 2, 4, 7, 9, 12, 14, 16], chords: [[0, 4, 7], [-3, 0, 4], [5, 9, 12], [7, 11, 14]], tempo: 0.42, pad: 'triangle', lead: 'sine', density: 0.45 },
    night: { root: 55, scale: [0, 3, 5, 7, 10, 12, 15], chords: [[0, 3, 7], [-4, 0, 3], [5, 8, 12], [3, 7, 10]], tempo: 0.5, pad: 'sine', lead: 'triangle', density: 0.3 },
    dungeon: { root: 50, scale: [0, 1, 3, 5, 7, 8, 12], chords: [[0, 3, 7], [1, 5, 8], [-2, 1, 5], [0, 3, 6]], tempo: 0.55, pad: 'sawtooth', lead: 'triangle', density: 0.25 },
    boss: { root: 45, scale: [0, 1, 3, 6, 7, 10, 12], chords: [[0, 3, 7], [1, 4, 8], [0, 3, 6], [-1, 3, 6]], tempo: 0.26, pad: 'sawtooth', lead: 'square', density: 0.6, drums: true },
    menu: { root: 52, scale: [0, 2, 3, 7, 9, 12, 14], chords: [[0, 3, 7], [-4, 0, 3], [-2, 2, 5], [-5, -1, 2]], tempo: 0.48, pad: 'triangle', lead: 'sine', density: 0.4 },
  };
  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
  function padChord(notes, dur, type) {
    const t = ctx.currentTime;
    for (const n of notes) {
      const o = ctx.createOscillator(); const g = ctx.createGain(); const f = ctx.createBiquadFilter();
      o.type = type; o.frequency.value = mtof(n); o.detune.value = V.rand(-6, 6);
      f.type = 'lowpass'; f.frequency.value = type === 'sawtooth' ? 700 : 1600;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.07, t + dur * 0.3);
      g.gain.linearRampToValueAtTime(0.0001, t + dur * 1.05);
      o.connect(f); f.connect(g); g.connect(musGain);
      o.start(t); o.stop(t + dur * 1.1);
    }
  }
  function musicStep() {
    const M = MODES[musicMode];
    if (!M || !ctx) return;
    const beat = M.tempo;
    const bar = Math.floor(step / 8);
    if (step % 8 === 0) {
      const ch = M.chords[bar % M.chords.length];
      padChord(ch.map((x) => M.root + x - 12), beat * 8, M.pad);
      tone(mtof(M.root + ch[0] - 24), 'sine', 0.05, beat * 6, 0.12, 0, musGain);
    }
    if (Math.random() < M.density) {
      const deg = M.scale[Math.floor(Math.random() * M.scale.length)];
      const oct = Math.random() < 0.25 ? 12 : 0;
      tone(mtof(M.root + deg + oct), M.lead, 0.01, beat * V.rand(1.5, 3), 0.06, 0, musGain);
    }
    if (M.drums) {
      if (step % 4 === 0) { tone(80, 'sine', 0.002, 0.25, 0.35, 40, musGain); }
      if (step % 4 === 2) {
        const s = ctx.createBufferSource(); s.buffer = noiseBuf; const g = ctx.createGain(); const f = ctx.createBiquadFilter();
        f.type = 'highpass'; f.frequency.value = 3000; env(g, ctx.currentTime, 0.002, 0.08, 0.1);
        s.connect(f); f.connect(g); g.connect(musGain); s.start(); s.stop(ctx.currentTime + 0.12);
      }
    }
    step++;
    musicTimer = setTimeout(musicStep, beat * 1000);
  }
  A.music = function (mode) {
    if (mode === musicMode) return;
    musicMode = mode;
    if (musicTimer) { clearTimeout(musicTimer); musicTimer = null; }
    if (!ctx || !mode) return;
    step = 0;
    musicTimer = setTimeout(musicStep, 300);
  };
})(window.V);
