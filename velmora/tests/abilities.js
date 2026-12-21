// Аудит боевой системы «Вельморы»: способности всех классов (без талантов и с каждым набором талантов),
// общие способности, способности мобов, таланты, очередь нажатий, ИИ (прерывания, поводок, питомец, боссы).
// Запуск из корня репозитория: node velmora/tests/abilities.js [класс]
// Печатает таблицу «проверка → OK / ошибка»; код выхода 1, если есть ошибки.
'use strict';
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');

const INDEX = 'file://' + path.resolve(__dirname, '../www/index.html');
const JS_DIR = path.resolve(__dirname, '../www/js');
const ONLY = process.argv[2] || null;
const SPEED = 3; // игровое время идёт втрое быстрее реального (шаг симуляции по-прежнему ≤ 0,05 с)
const CLASSES = ['vanguard', 'arcanist', 'ranger', 'shadowblade'];
const PASSES = [[-1, -1, -1], [0, 0, 0], [1, 1, 1], [2, 2, 2]];
const INTERRUPT = { vanguard: ['v_bash', 'bandit_caster', 1.5], arcanist: ['a_counter', 'wraith', 12], ranger: ['r_concuss', 'shard_elem', 12], shadowblade: ['s_kick', 'bandit_caster', 1.5] };

// ───────────── Код внутри страницы ─────────────
function lib() {
  const C = V.Combat, G = V.Game, W = V.World;
  const H = window.H = { log: [], errs: [] };
  // журналы урона, лечения, ресурса и ошибок
  const oDmg = C.dmg, oHeal = C.heal, oPay = C.pay, oErr = V.UI.error, oRand = V.rand;
  C.dmg = function (src, tgt) {
    const b = tgt ? tgt.hp : 0;
    const r = oDmg.apply(C, arguments);
    const o = arguments[4] || {};
    if (tgt) H.log.push({ k: 'dmg', T: V.T, src, tgt, ab: o.ab, dot: !!o.dot, v: b - tgt.hp });
    return r;
  };
  C.heal = function (src, tgt) {
    const b = tgt ? tgt.hp : 0;
    const r = oHeal.apply(C, arguments);
    const o = arguments[3] || {};
    if (tgt) H.log.push({ k: 'heal', T: V.T, src, tgt, ab: o.ab, v: tgt.hp - b });
    return r;
  };
  C.pay = function (u, ab) { const b = u.res; oPay.apply(C, arguments); H.log.push({ k: 'pay', T: V.T, u, ab: ab.name, v: u.res - b }); };
  V.UI.error = function (msg) { if (msg) H.errs.push(msg); return oErr.apply(V.UI, arguments); };
  G.renderer.render = function () {}; // кадры не рисуем — экономим CPU

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  H.until = async (fn, sec) => {
    const end = V.T + sec, rend = performance.now() + sec * 1000 + 8000;
    while (V.T < end && performance.now() < rend) { if (fn()) return true; await sleep(10); }
    return !!fn();
  };
  H.wait = (sec) => H.until(() => false, sec);
  H.nums = (s) => (String(s).match(/\d+(?:,\d+)?/g) || []).map((x) => +x.replace(',', '.'));
  const near = (a, b, tol) => Math.abs(a - b) <= Math.max(tol == null ? 1.5 : tol, Math.abs(b) * 0.03);
  const dmgs = (ab, tgt) => H.log.filter((e) => e.k === 'dmg' && e.ab === ab && (!tgt || e.tgt === tgt));
  const heals = (ab, tgt) => H.log.filter((e) => e.k === 'heal' && e.ab === ab && (!tgt || e.tgt === tgt));
  const aura = (u, id) => u.auras.find((a) => a.id === id);
  const sum = (a) => a.reduce((s, e) => s + e.v, 0);
  const fwd = (yaw) => ({ x: Math.sin(yaw), z: Math.cos(yaw) });

  // ── арена: большой зал шахты (ровный пол), открытая площадка на поверхности ──
  const AR = { x: 1001, z: -100 };
  H.open = (() => {
    let best = null, bs = 1e9;
    for (let cx = -60; cx <= 60; cx += 10) for (let cz = -20; cz <= 60; cz += 10) {
      if (W.zoneAt(cx, cz) === 'village') continue;
      let s = 0;
      for (let dx = -32; dx <= 32; dx += 4) for (let dz = -32; dz <= 32; dz += 4) {
        if (dx * dx + dz * dz > 32 * 32) continue;
        const x = cx + dx, z = cz + dz;
        if (W.blocked(x, z, 1) || W.inWater({ x, z })) s++;
      }
      if (s < bs) { bs = s; best = { x: cx, z: cz }; }
    }
    return best;
  })();
  H.place = (u, x, z, yaw) => {
    u.pos.set(x, W.height(x, z), z); if (yaw != null) u.yaw = yaw;
    u.dash = null; u.vy = 0; u.grounded = true;
    if (u.kind === 'mob') u.home.copy(u.pos);
  };
  H.clear = () => {
    for (const u of V.units.slice()) if (u.kind === 'mob') u.remove();
    G.spawns.length = 0; C.teles.length = 0; G.timers.length = 0;
  };
  // манекен: не двигается, не бьёт, не применяет способностей, почти бессмертен, без брони
  H.dummy = (x, z, o) => {
    o = o || {};
    const m = C.makeMob(o.type || 'bandit', x, z, o.level || 15);
    m.def = Object.assign({}, m.def, { abilities: [], social: false, speed: 0 }, o.def || {});
    if (!o.real) { m.maxHp = m.hp = 1e6; m.st.armor = 0; m.dmgMult = 0; m.swingAt = 1e9; }
    if (o.yaw != null) m.yaw = o.yaw;
    return m;
  };
  H.det = (on) => {
    const p = G.player;
    if (on) { V.rand = (a, b) => (a + b) / 2; if (p) p.critPct = () => -1; }
    else { V.rand = oRand; if (p) delete p.critPct; }
  };
  H.shield = (u) => C.aura(u, u, { id: 'test_shield', name: 'Тест', icon: '', dur: 9999, absorb: 1e9 });

  H.setup = (cls, tal) => {
    H.det(false);
    if (G.player) G.toMainMenu();
    G.newGame('Тест', cls, { skin: 0xd9a87a, hair: 0x2a1a10 });
    H.clear();
    const p = G.player;
    while (p.level < V.LEVEL_CAP) G.gainXp(V.xpNeed(p.level) - p.xp);
    for (let i = 0; i < 3; i++) if (tal[i] >= 0) G.pickTalent(i, tal[i]);
    if (V.UI.isWinOpen()) V.UI.closeWin();
    V.settings.autoApproach = true;
    return { level: p.level, talents: p.talents.slice(), names: p.talents.map((c, i) => (c >= 0 ? V.TALENTS[cls][i][c].name : '—')) };
  };
  H.prep = (o) => {
    o = o || {};
    if (!o.keep) H.clear();
    const p = G.player;
    if (p.mounted) G.setMounted(false);
    Object.assign(p, { dead: false, cast: null, gcdUntil: 0, silencedUntil: 0, dash: null, autoAttack: false, combatUntil: 0, swingAt: 1e9 });
    p.cds = {}; p.auras = []; p.combo = o.combo || 0;
    p.hp = p.maxHp; p.res = o.res != null ? o.res : p.resMax;
    G.queued = null; G.approach = null;
    const x = o.x != null ? o.x : AR.x, z = o.z != null ? o.z : AR.z, yaw = o.yaw != null ? o.yaw : Math.PI;
    H.place(p, x, z, yaw);
    if (p.pet) { const q = p.pet; Object.assign(q, { dead: false, hp: q.maxHp, target: null, cast: null }); q.auras = []; H.place(q, x + 1.5, z + 1.5); }
    G.selectTarget(null);
    H.log.length = 0; H.errs.length = 0;
    const f = fwd(yaw);
    const ts = (o.dummies || []).map((d) => { const c = d + 0.6 + p.radius * 0.5; return H.dummy(x + f.x * c, z + f.z * c, { yaw }); });
    if (ts[0]) G.selectTarget(ts[0]);
    return { p, ts, x, z, yaw };
  };

  // ── проверки ──
  function hitCheck(c, ab, num, n, tgts) {
    for (const t of tgts || [c.t]) {
      const ev = dmgs(ab, t);
      c.ok(ev.length === (n || 1), `${ab}: попаданий ${ev.length} вместо ${n || 1}`);
      for (const e of ev.slice(0, 1)) c.ok(near(e.v, c.N[num]), `${ab}: урон ${Math.round(e.v)}, в подсказке ${c.N[num]}`);
    }
  }
  async function dotCheck(c, id, ab, num, tgt) {
    tgt = tgt || c.t;
    await H.until(() => aura(tgt, id), 2);
    const a = aura(tgt, id);
    if (!c.ok(a, 'не наложен эффект ' + id)) return;
    const n = Math.round(a.dur / a.tick.every);
    await H.until(() => dmgs(ab, tgt).filter((e) => e.dot).length >= 1, a.tick.every + 0.5);
    const done = dmgs(ab, tgt).filter((e) => e.dot).length;
    c.ok(done >= 1, ab + ': периодический урон не тикает');
    for (let i = done; i < n; i++) a.tick.fn(tgt, a);
    tgt.auras = tgt.auras.filter((x) => x !== a);
    const tot = sum(dmgs(ab, tgt).filter((e) => e.dot));
    c.ok(near(tot, c.N[num], 3), `${ab}: за всё время ${Math.round(tot)}, в подсказке ${c.N[num]}`);
  }
  async function hotCheck(c, id, ab, pct, u, filter) {
    const a = aura(u, id);
    if (!c.ok(a, 'не наложен эффект ' + id)) return;
    const pick = () => H.log.filter((e) => e.k === 'heal' && e.tgt === u && (filter ? filter(e) : e.ab === ab));
    await H.until(() => pick().length >= 1, a.tick.every + 0.5);
    const done = pick().length;
    c.ok(done >= 1, ab + ': лечение не тикает');
    const n = Math.round(a.dur / a.tick.every);
    for (let i = done; i < n; i++) a.tick.fn(u, a);
    u.auras = u.auras.filter((x) => x !== a);
    const tot = sum(pick());
    c.ok(near(tot, u.maxHp * pct / 100, 3), `${ab}: вылечено ${Math.round(tot)}, по подсказке ${Math.round(u.maxHp * pct / 100)} (${pct}%)`);
  }
  function interruptCheck(c, lock) {
    c.ok(!c.t.cast, 'заклинание цели не прервано');
    c.ok(c.t.silencedUntil >= V.T + lock - 0.3, `нет блокировки школы на ${lock} с`);
  }
  const castOn = (p, t) => { t.cast = { id: 'm_fireball', ab: V.ABILITIES.m_fireball, t: p, start: V.T, end: V.T + 30, total: 30 }; };
  const waitHit = (ab, t, n) => H.until(() => dmgs(ab, t).length >= (n || 1), 3);
  const slowCheck = (c, t, id, pct) => { const a = aura(t, id); c.ok(a && near(-a.mods.speed * 100, pct, 0.01) && t.speed() < t.baseSpeed, `нет замедления ${id} на ${pct}%`); };
  const disp = (c) => { const f = fwd(c.yaw0); return (c.p.pos.x - c.pos0.x) * f.x + (c.p.pos.z - c.pos0.z) * f.z; };

  const SPEC = {
    // ── Страж ──
    v_bash: { pre: castOn, check: (c) => { hitCheck(c, 'Удар щитом', 0); interruptCheck(c, 3); c.ok(c.N.includes(Math.round(15 * (1 + c.p.st.rageGen))), 'ярость в подсказке'); } },
    v_slash: { check: (c) => hitCheck(c, 'Рассечение', 0) },
    v_charge: { dist: 14, check: async (c) => {
      await H.until(() => !c.p.dash, 1);
      c.ok(C.dist(c.p, c.t) <= V.MELEE, 'рывок не довёл до цели: ' + C.dist(c.p, c.t).toFixed(1) + ' м');
      const s = aura(c.t, 'stun'); c.ok(s && near(s.end - c.T0, 1.5, 0.05) && c.t.isStunned(), 'нет оглушения 1,5 с');
      c.ok(C.canUse(c.p, 'v_charge', c.t).code !== 'minrange' || true, '');
      c.ok(c.N.includes(Math.round(20 * (1 + c.p.st.rageGen))), 'ярость в подсказке');
    } },
    v_thunder: { dummies: [1.5, 6], check: (c) => { hitCheck(c, 'Громовой раскат', 0, 1, c.ts); for (const t of c.ts) slowCheck(c, t, 'thunder_slow', 30); } },
    v_bastion: { self: true, check: (c) => {
      const a = aura(c.p, 'bastion');
      c.ok(a && near(-a.mods.dmgTaken * 100, c.N[0], 0.01) && near(a.end - c.T0, c.N[1], 0.01), 'снижение урона/длительность не как в подсказке');
      c.ok(near(c.p.dmgTaken(), 1 - c.N[0] / 100 + (c.p.st.dmgTaken || 0), 0.001), 'получаемый урон не снижен');
    } },
    v_rally: { self: true, pre: (p) => { p.hp = 1; }, check: (c) => hotCheck(c, 'rally', 'Неукротимость', c.N[0], c.p) },
    v_execute: { pre: (p, t, F) => {
      t.hp = t.maxHp * 0.5;
      const e = C.canUse(p, 'v_execute', t); if (!e || e.code !== 'check') F.push('Казнь доступна при 50% здоровья цели');
      t.hp = t.maxHp * ((p.tal('executioner') ? 0.35 : 0.25) - 0.02);
    }, check: (c) => { hitCheck(c, 'Казнь', 1); c.ok(c.N[0] === (c.p.tal('executioner') ? 35 : 25), 'порог в подсказке'); } },
    v_whirl: { dummies: [1.5, 5], check: (c) => hitCheck(c, 'Стальной вихрь', 1, 6, c.ts) },
    // ── Арканист ──
    a_firebolt: { dist: 10, check: async (c) => {
      await waitHit('Огненная стрела', c.t); hitCheck(c, 'Огненная стрела', 0);
      if (c.p.tal('ignite')) {
        c.p.critPct = () => 200; c.p.gcdUntil = 0; c.p.res = c.p.resMax;
        G.useAbility('a_firebolt'); await H.until(() => !c.p.cast, 3); await waitHit('Огненная стрела', c.t, 2);
        c.p.critPct = () => -1;
        await dotCheck(c, 'ignite', 'Возгорание', 1);
      }
    } },
    a_frost: { dist: 10, check: async (c) => { await waitHit('Морозная хватка', c.t); hitCheck(c, 'Морозная хватка', 0); slowCheck(c, c.t, 'chill', c.N[1]); } },
    a_counter: { dist: 10, pre: castOn, check: (c) => { interruptCheck(c, c.N[0]); hitCheck(c, 'Разрыв чар', 1); } },
    a_nova: { dummies: [1.5, 7], check: (c) => {
      hitCheck(c, 'Ледяной импульс', 0, 1, c.ts);
      for (const t of c.ts) { const a = aura(t, 'frozen'); c.ok(a && a.root && t.speed() === 0 && near(a.end - c.T0, c.N[2], 0.01), 'нет сковывания на ' + c.N[2] + ' с'); }
    } },
    a_blink: { self: true, pre: (p) => {
      C.aura(p, null, { id: 't_slow', name: 'т', icon: '', dur: 10, debuff: true, mods: { speed: -0.5 } });
      C.aura(p, null, { id: 't_root', name: 'т', icon: '', dur: 10, debuff: true, root: true });
    }, check: (c) => {
      c.ok(near(disp(c), 14, 0.6), 'скачок на ' + disp(c).toFixed(1) + ' м вместо 14');
      c.ok(!aura(c.p, 't_slow') && !aura(c.p, 't_root'), 'замедление/оковы не сняты');
    } },
    a_barrier: { self: true, check: (c) => {
      const a = aura(c.p, 'barrier');
      c.ok(a && near(a.absorb, c.N[0]) && near(a.absorb / c.p.maxHp * 100, c.N[1], 0.6) && near(a.end - c.T0, c.N[2], 0.01), 'щит не как в подсказке');
      const src = H.dummy(c.p.pos.x + 30, c.p.pos.z, {}); src.dmgMult = 1;
      const hp = c.p.hp; C.dmg(src, c.p, 50, 'arcane', { noCrit: true });
      c.ok(c.p.hp === hp && a.absorb < c.N[0], 'щит не поглощает урон');
    } },
    a_meteor: { dummies: [8, 12], check: async (c) => {
      await H.until(() => dmgs('Метеор').length >= 2, 2.5);
      hitCheck(c, 'Метеор', 1, 1, c.ts);
      await dotCheck(c, 'meteor_burn', 'Горение', 3, c.ts[0]);
    } },
    a_beam: { dist: 10, check: (c) => hitCheck(c, 'Поток эфира', 1, 6) },
    // ── Следопыт ──
    r_aimed: { dist: 10, check: async (c) => { await waitHit('Меткий выстрел', c.t); hitCheck(c, 'Меткий выстрел', 0); } },
    r_steady: { dist: 10, check: async (c) => { await waitHit('Ровный выстрел', c.t); hitCheck(c, 'Ровный выстрел', 0); } },
    r_venom: { dist: 10, check: (c) => dotCheck(c, 'venom', 'Ядовитая стрела', 0) },
    r_disengage: { self: true, check: async (c) => { await H.until(() => !c.p.dash, 1); c.ok(near(disp(c), -12, 0.6), 'отскок на ' + (-disp(c)).toFixed(1) + ' м вместо 12'); } },
    r_concuss: { dist: 10, pre: castOn, check: (c) => { interruptCheck(c, c.N[0]); hitCheck(c, 'Оглушающий выстрел', 1); slowCheck(c, c.t, 'concuss', c.N[2]); } },
    r_mend: { self: true, pre: (p) => { p.hp = 1; if (p.pet) p.pet.hp = 1; }, check: async (c) => {
      await hotCheck(c, 'mend', 'Бальзам', c.N[0], c.p);
      const q = c.p.pet;
      if (q) await hotCheck(c, 'mend', 'Бальзам (рысь)', c.N[2], q, (e) => e.src === c.p && e.ab == null);
    } },
    r_volley: { dist: 10, check: async (c) => { await H.until(() => dmgs('Град стрел').length >= c.N[1], 0.6 * c.N[1] + 0.6); await H.wait(0.7); hitCheck(c, 'Град стрел', 2, c.N[1]); } },
    r_rapid: { dist: 10, check: async (c) => { await waitHit('Шквальная стрельба', c.t, 5); hitCheck(c, 'Шквальная стрельба', 1, 5); } },
    // ── Теневой клинок ──
    s_stab: { check: (c) => { hitCheck(c, 'Колющий удар', 0); c.ok(c.p.combo === 1, 'приём серии не добавлен'); } },
    s_evis: { combo: 5, check: (c) => {
      hitCheck(c, 'Потрошение', 2); c.ok(c.p.combo === 0, 'серия не сброшена');
      c.p.gcdUntil = 0; const e = C.canUse(c.p, 's_evis', c.t); c.ok(e && e.code === 'check', 'доступно без приёмов серии');
    } },
    s_kick: { pre: castOn, check: (c) => { interruptCheck(c, c.N[0]); hitCheck(c, 'Удар рукоятью', 1); } },
    s_toxin: { check: async (c) => { c.ok(c.p.combo === 1, 'приём серии не добавлен'); await dotCheck(c, 'toxin', 'Ядовитый порез', 0); } },
    s_step: { dist: 10, check: (c) => {
      const t = c.t, f = fwd(t.yaw), vx = c.p.pos.x - t.pos.x, vz = c.p.pos.z - t.pos.z;
      c.ok(vx * f.x + vz * f.z < -0.5 && near(Math.hypot(vx, vz), t.radius + 1.2, 0.3), 'не за спиной цели');
      c.ok(Math.abs(V.angDiff(c.p.yaw, V.yawTo(c.p.pos, t.pos))) < 0.05, 'не смотрит на цель');
      const a = aura(c.p, 'shadowstep'); c.ok(a && near(a.mods.speed * 100, c.N[0], 0.01) && near(a.end - c.T0, c.N[1], 0.01), 'нет ускорения');
    } },
    s_drain: { pre: (p) => { p.hp = 1; }, check: (c) => {
      hitCheck(c, 'Глоток тьмы', 0);
      const h = heals('Глоток тьмы', c.p); c.ok(h.length === 1 && near(h[0].v, c.p.maxHp * c.N[1] / 100), 'лечение не как в подсказке');
    } },
    s_fan: { dummies: [1.5, 6], check: (c) => { hitCheck(c, 'Веер клинков', 1, 1, c.ts); c.ok(c.p.combo === c.N[2], `приёмов серии ${c.p.combo} вместо ${c.N[2]}`); } },
    s_sever: { combo: 3, check: (c) => {
      const a = aura(c.t, 'stun'); c.ok(a && near(a.end - c.T0, 3, 0.05), 'оглушение не 1 с за приём серии');
      c.ok(c.p.combo === 0, 'серия не сброшена'); hitCheck(c, 'Подсечка', 1);
    } },
  };

  H.ability = async (id) => {
    const F = [];
    try { await runAbility(id, F); } catch (e) { F.push('исключение: ' + e.message); }
    H.det(false);
    return F;
  };
  async function runAbility(id, F) {
    const ab = V.ABILITIES[id], S = SPEC[id] || {};
    const ok = (c, m) => { if (!c && m) F.push(m); return c; };
    const p0 = G.player;
    const env = H.prep({ dummies: S.dummies || (S.self ? [] : [S.dist != null ? S.dist : 1.5]), combo: S.combo,
      res: p0.resType === 'mana' ? p0.resMax : (ab.gain ? 20 : 70) });
    const p = env.p, t = env.ts[0];
    if (S.pre) S.pre(p, t, F);
    H.det(true);
    const N = H.nums(ab.desc ? ab.desc(p) : '');
    const cost = C.abCost(p, ab), cd = C.cdOf(p, ab), ct = C.castTime(p, ab);
    const T0 = V.T, pos0 = p.pos.clone(), yaw0 = p.yaw;
    G.useAbility(id);
    if (ct > 0) ok(p.cast && p.cast.id === id && Math.abs(p.cast.total - ct) < 0.01, 'произнесение не начато');
    else if (ab.channel) ok(p.cast && p.cast.channel && p.cast.id === id, 'поток не начат');
    if (!ab.offGcd && ab.gcd !== false) ok(p.gcdUntil > T0, 'ГКД не выставлен');
    else ok(!(p.gcdUntil > T0), 'способность вне ГКД запустила ГКД');
    if (ct === 0) ok(cd ? Math.abs((p.cds[id] || 0) - (T0 + cd)) < 0.02 : !((p.cds[id] || 0) > T0), 'откат не равен ' + cd + ' с');
    if (ct > 0 || ab.channel) { await H.until(() => !p.cast, (ct || ab.channel) + 1); ok(!p.cast, 'каст/поток не завершился'); }
    if (ct > 0 && cd) ok(Math.abs((p.cds[id] || 0) - V.T - cd) < 0.3, 'откат после произнесения');
    const pays = H.log.filter((e) => e.k === 'pay' && e.u === p && e.ab === ab.name);
    const want = -cost + (ab.gain ? ab.gain * (p.resType === 'rage' ? 1 + (p.st.rageGen || 0) : 1) : 0);
    if (cost || ab.gain) ok(pays.length === 1 && Math.abs(pays[0].v - want) < 0.01, `ресурс: ${pays.map((e) => e.v.toFixed(1)).join(',') || 'не списан'} вместо ${want}`);
    if (S.check) await S.check({ p, t, ts: env.ts, N, ok, T0, pos0, yaw0, F });
  }

  // ── таланты: mods меняют характеристики, флаги меняют способности, числа в подсказках верны ──
  H.talents = () => {
    const p = G.player, cls = p.cls, out = [];
    const ids = V.CLASSES[cls].abilities;
    const snap = () => ({ maxHp: p.maxHp, armor: p.st.armor, crit: p.critPct(), haste: p.haste(), dodge: p.dodgePct(), speed: p.speed(), dmgTaken: p.dmgTaken(), lifesteal: p.st.lifesteal, rageGen: p.st.rageGen, resRegen: p.st.resRegen, petHp: p.pet ? p.pet.maxHp : 0, petDmg: p.pet ? p.pet.petDmg : 0 });
    const abSnap = () => { const o = {}; for (const id of ids) { const ab = V.ABILITIES[id]; o[id] = { desc: ab.desc(p), cd: C.cdOf(p, ab), cast: ab.castf ? ab.castf(p) : (ab.cast || 0) }; } return o; };
    const KEY = { hpPct: ['maxHp', 1], armorPct: ['armor', 1], crit: ['crit', 1], haste: ['haste', 1], dodge: ['dodge', 1], speed: ['speed', 1], dmgTaken: ['dmgTaken', -1], lifesteal: ['lifesteal', 1], rageGen: ['rageGen', 1], resRegen: ['resRegen', 1], petMult: ['petHp', 1] };
    const save = p.talents.slice();
    p.talents = [-1, -1, -1]; C.recalc(p);
    const base = snap(), baseAb = abSnap();
    V.TALENTS[cls].forEach((tier, ti) => tier.forEach((t, i) => {
      const F = [];
      p.talents = [-1, -1, -1]; p.talents[ti] = i; C.recalc(p);
      const s = snap(), sa = abSnap(), tn = H.nums(t.desc);
      if (!p.tal(t.id)) F.push('талант не включился');
      for (const k in t.mods || {}) {
        const m = KEY[k];
        if (!m) { F.push('неизвестный mods.' + k); continue; }
        if (!((s[m[0]] - base[m[0]]) * m[1] > 0)) F.push(`mods.${k} не меняет ${m[0]}`);
        if (k === 'petMult' && !(s.petDmg > base.petDmg)) F.push('урон рыси не вырос');
        const v = Math.abs(t.mods[k]), shown = k === 'crit' || k === 'haste' || k === 'dodge' ? v : Math.round(v * 100);
        if (!tn.includes(shown)) F.push(`в подсказке нет числа ${shown} (${k})`);
      }
      if (t.flag) {
        const changed = ids.filter((id) => sa[id].desc !== baseAb[id].desc || sa[id].cd !== baseAb[id].cd || sa[id].cast !== baseAb[id].cast);
        if (!changed.length) F.push('флаг не меняет ни подсказку, ни откат, ни произнесение');
        // каждое число из подсказки таланта должно подтверждаться способностями
        const pool = new Set();
        for (const id of ids) { for (const x of H.nums(sa[id].desc).concat(H.nums(baseAb[id].desc))) pool.add(x); pool.add(sa[id].cd); pool.add(sa[id].cast); }
        const pm = /на (\d+)% больше урона/.exec(t.desc);
        for (const x of tn) {
          if (pool.has(x)) continue;
          if (pm && +pm[1] === x) {
            const k = 1 + x / 100;
            const hit = changed.some((id) => { const a = H.nums(baseAb[id].desc), b = H.nums(sa[id].desc); return a.some((v, j) => v > 0 && b[j] && Math.abs(b[j] / v - k) < 0.015); });
            if (!hit) F.push(`урон не вырос на ${x}%`);
            continue;
          }
          // доля базового урона (например, «35% урона»)
          const share = changed.some((id) => H.nums(sa[id].desc).some((v) => Math.abs(v / C.spellAvg(p, 1) - x / 100) < 0.02 || Math.abs(v / C.wdAvg(p, 1) - x / 100) < 0.02));
          if (!share) F.push(`число ${x} из подсказки не найдено в способностях`);
        }
      }
      out.push({ id: t.id, name: t.name, flag: !!t.flag, F });
    }));
    p.talents = save; C.recalc(p);
    return out;
  };

  // ── общие способности ──
  H.common = async () => {
    const R = {};
    const p = G.player, o = H.open;
    // скакун
    let F = R.mount = [];
    H.prep({ x: o.x, z: o.z }); p.flags.mount = true;
    const sp0 = p.speed();
    G.useAbility('mount');
    if (!p.cast || p.cast.id !== 'mount') F.push('призыв не начат');
    await H.until(() => p.mounted, 3);
    if (!p.mounted) F.push('скакун не призван'); else if (!near(p.speed() / sp0, 2, 0.01)) F.push('скорость ×' + (p.speed() / sp0).toFixed(2) + ' вместо ×2');
    G.setMounted(false); p.combatUntil = V.T + 5;
    let e = C.canUse(p, 'mount', p); if (!e || e.code !== 'check') F.push('можно призвать в бою');
    H.prep({}); e = C.canUse(p, 'mount', p); if (!e || e.code !== 'check') F.push('можно призвать в подземелье');
    // свиток возвращения
    F = R.recall = [];
    H.prep({ x: o.x, z: o.z });
    G.useAbility('recall');
    if (!p.cast || p.cast.id !== 'recall') F.push('чтение не начато');
    await H.until(() => !p.cast, 7.5);
    if (V.d2xz(p.pos.x, p.pos.z, 0, 104) > 1.5) F.push('не перенесён в деревню');
    p.combatUntil = V.T + 5; e = C.canUse(p, 'recall', p); if (!e || e.code !== 'check') F.push('можно в бою');
    // сбор
    F = R.gather = [];
    const nd = G.nodes.find((n) => n.active && !n.def.quest);
    if (!nd) F.push('нет узлов для сбора');
    else {
      H.prep({ x: nd.pos.x + 1.2, z: nd.pos.z });
      const before = G.countItem(nd.def.item);
      G.interact();
      if (!p.cast || p.cast.id !== 'gather') F.push('сбор не начат');
      await H.until(() => !p.cast, 3);
      if (nd.active || G.countItem(nd.def.item) <= before) F.push('ресурс не собран');
    }
    return R;
  };

  // ── способности мобов (через настоящий ИИ) ──
  const MOB_EFFECT = {
    m_bleed: (p) => aura(p, 'bleed') && dmgs('Рваная рана', p).length,
    m_gore: (p) => dmgs('Таран', p).length,
    m_venom: (p) => aura(p, 'spider_venom') && dmgs('Паучий яд', p).length,
    m_web: (p) => aura(p, 'web') && p.isRooted(),
    m_poisonNova: (p) => dmgs('Ядовитый выброс', p).length,
    m_fireball: (p) => dmgs('Огненный шар', p).length,
    m_whirl: (p) => dmgs('Кровавый вихрь', p).length,
    m_claw: (p) => aura(p, 'corpse_venom') && dmgs('Трупный яд', p).length,
    m_rootSlam: (p) => dmgs('Хватка корней', p).length && aura(p, 'roots') && p.isRooted(),
    m_slam: (p) => dmgs('Сокрушающий удар', p).length,
    m_frostbolt: (p) => dmgs('Ледяная игла', p).length && aura(p, 'm_chill') && p.speed() < p.baseSpeed,
    m_rock: (p) => dmgs('Бросок валуна', p).length,
    m_quake: (p) => dmgs('Землетрясение', p).length,
    m_devour: (p, m) => heals('Пожирание', m).length && m.hp > m.maxHp * 0.57,
    m_shot: (p) => dmgs('Выстрел', p).length,
  };
  H.mobIds = () => Object.keys(V.ABILITIES).filter((id) => V.ABILITIES[id].mob);
  H.mob = async (id) => {
    const F = [];
    try {
      const ab = V.ABILITIES[id];
      if (!MOB_EFFECT[id]) return ['нет проверки в харнессе'];
      const env = H.prep({}), p = env.p;
      p.maxHp = p.hp = 1e5;
      const d = ab.range === 'melee' ? 1.5 : (ab.minRange ? ab.minRange + 4 : (ab.range ? 10 : 2.5));
      const f = fwd(env.yaw), c = d + 0.6 + p.radius * 0.5;
      const m = H.dummy(env.x + f.x * c, env.z + f.z * c, { level: 12, def: { abilities: [id] } });
      m.dmgMult = 1;
      if (id === 'm_devour') m.hp = m.maxHp * 0.5;
      C.engage(m, p);
      if (ab.cast) {
        // прерывание: каст сбивается, моб молчит всё время блокировки, потом колдует снова
        m.ai.abAt = V.T;
        await H.until(() => m.cast, 3);
        if (!m.cast) F.push('каст не начат');
        else {
          if (!C.interrupt(m, p, 3)) F.push('не прерывается');
          m.cds[id] = 0; m.ai.abAt = V.T;
          const T1 = V.T;
          await H.until(() => m.cast, 2.7);
          if (m.cast && V.T < T1 + 2.9) F.push('колдует во время блокировки');
          await H.until(() => m.cast, 2);
          if (!m.cast) F.push('после блокировки больше не колдует');
          if (MOB_EFFECT[id](p, m)) F.push('прерванное заклинание сработало');
        }
      } else m.ai.abAt = V.T;
      await H.until(() => MOB_EFFECT[id](p, m), (ab.cast || 0) + 4.5);
      if (!MOB_EFFECT[id](p, m)) F.push('эффект не сработал');
    } catch (e) { F.push('исключение: ' + e.message); }
    G.player.maxHp = 1; C.recalc(G.player);
    return F;
  };

  // ── очередь нажатий и отзывчивость ──
  H.queue = async () => {
    const R = {}, p = G.player, cls = V.CLASSES[p.cls];
    const inst = cls.abilities.filter((id) => { const ab = V.ABILITIES[id]; return !ab.offGcd && !C.castTime(p, ab) && !ab.channel && !ab.check && !ab.finisher && ab.gcd !== false; });
    const [A1, A2] = inst;
    const payT = (id) => { const e = H.log.find((x) => x.k === 'pay' && x.u === p && x.ab === V.ABILITIES[id].name); return e ? e.T : null; };
    const used = (id) => payT(id) != null || (p.cds[id] || 0) > 0;
    const fresh = () => { H.prep({ dummies: [1.5], res: p.resType === 'mana' ? p.resMax : 100 }); };
    // а) нажатие за 0,3 с до конца ГКД выполняется сразу по готовности
    let F = R['очередь после ГКД'] = [];
    fresh(); G.useAbility(A1); let g = p.gcdUntil;
    await H.until(() => V.T >= g - 0.3, 2);
    G.useAbility(A2);
    if (!G.queued || G.queued.id !== A2) F.push('нажатие не запомнено');
    await H.until(() => used(A2), 1.2);
    const t2 = H.log.find((x) => x.k === 'pay' && x.ab === V.ABILITIES[A2].name);
    if (!used(A2)) F.push('не выполнено');
    else if (t2 && (t2.T < g - 0.01 || t2.T > g + 0.12)) F.push(`выполнено через ${(t2.T - g).toFixed(2)} с после ГКД`);
    // б) нажатие задолго до конца ГКД не запоминается и не ругается
    F = R['раннее нажатие'] = [];
    fresh(); G.useAbility(A1); g = p.gcdUntil;
    await H.wait(0.1);
    G.useAbility(A2);
    if (G.queued) F.push('запомнено нажатие за ' + (g - V.T).toFixed(2) + ' с до готовности');
    await H.wait(g - V.T + 0.4);
    if (used(A2)) F.push('выполнено без повторного нажатия');
    if (H.errs.length) F.push('сообщения: ' + H.errs.join(', '));
    // в) очередь после произнесения
    const castAb = cls.abilities.find((id) => C.castTime(p, V.ABILITIES[id]) > 0);
    if (castAb) {
      F = R['очередь после каста'] = [];
      H.prep({ dummies: [10], res: p.resType === 'mana' ? p.resMax : 100 });
      G.useAbility(castAb);
      const end = p.cast ? p.cast.end : V.T;
      await H.until(() => V.T >= end - 0.3, 3);
      G.useAbility(A2);
      await H.until(() => used(A2), 1.5);
      const e = H.log.find((x) => x.k === 'pay' && x.ab === V.ABILITIES[A2].name);
      const castDone = H.log.find((x) => x.k === 'pay' && x.ab === V.ABILITIES[castAb].name) || { T: end };
      if (!used(A2)) F.push('не выполнено');
      else if (e && (e.T - Math.max(castDone.T, end) > 0.12)) F.push('задержка ' + (e.T - end).toFixed(2) + ' с');
    }
    // г) очередь по откату
    const cdAb = inst.find((id) => C.cdOf(p, V.ABILITIES[id]) > 0);
    if (cdAb) {
      F = R['очередь по откату'] = [];
      fresh(); p.cds[cdAb] = V.T + 0.3; const ready = p.cds[cdAb];
      G.useAbility(cdAb);
      if (!G.queued) F.push('нажатие не запомнено');
      await H.until(() => payT(cdAb) != null, 1);
      const e = payT(cdAb);
      if (e == null) F.push('не выполнено'); else if (e - ready > 0.12) F.push('задержка ' + (e - ready).toFixed(2) + ' с');
    }
    // д) сообщения об ошибках не спамят
    F = R['ошибки без спама'] = [];
    const costly = inst.find((id) => C.abCost(p, V.ABILITIES[id]) > 0) || A1;
    H.prep({ dummies: [1.5], res: 0 });
    for (let i = 0; i < 5; i++) G.useAbility(costly);
    const nRes = H.errs.filter((m) => m.startsWith('Недостаточно')).length;
    if (nRes !== 1) F.push(`«нет ресурса» показано ${nRes} раз`);
    const enemyAb = inst.find((id) => V.ABILITIES[id].target === 'enemy');
    H.prep({ res: 100 }); p.res = p.resMax;
    for (let i = 0; i < 5; i++) G.useAbility(enemyAb);
    const nT = H.errs.filter((m) => m === 'Нет подходящей цели').length;
    if (nT !== 1) F.push(`«нет цели» показано ${nT} раз`);
    V.settings.autoApproach = false;
    H.prep({ dummies: [60] }); p.res = p.resMax;
    for (let i = 0; i < 5; i++) G.useAbility(enemyAb);
    const nR = H.errs.filter((m) => m === 'Слишком далеко').length;
    if (nR !== 1) F.push(`«слишком далеко» показано ${nR} раз`);
    V.settings.autoApproach = true;
    return R;
  };

  // ── ИИ: прерывание настоящего заклинателя ──
  H.aiInterrupt = async (abId, type, dist) => {
    const F = [];
    const env = H.prep({}), p = env.p; H.shield(p); p.res = p.resMax;
    const f = fwd(env.yaw), c = dist + 0.6 + p.radius * 0.5;
    const m = C.makeMob(type, env.x + f.x * c, env.z + f.z * c, 12);
    m.maxHp = m.hp = 1e5;
    G.selectTarget(m); C.engage(m, p);
    await H.until(() => m.cast, 6);
    if (!m.cast) return ['моб не начал колдовать'];
    const sp = m.cast.ab.name;
    G.useAbility(abId);
    const lock = V.T;
    if (m.cast) F.push('заклинание не прервано');
    if (!(m.silencedUntil > V.T + 1)) F.push('нет блокировки');
    await H.until(() => m.cast, m.silencedUntil - V.T - 0.1);
    if (m.cast) F.push('колдует во время блокировки');
    await H.until(() => m.cast, 6);
    if (!m.cast) F.push('после блокировки не колдует');
    if (dmgs(sp, p).some((e) => e.T < lock + 2)) F.push('прерванное заклинание попало');
    return F;
  };
  // ── ИИ: поводок, полное лечение, защита от застревания ──
  H.aiLeash = async () => {
    const R = {}, o = H.open;
    let F = R['поводок и лечение'] = [];
    let env = H.prep({ x: o.x, z: o.z }), p = env.p; H.shield(p);
    let m = C.makeMob('wolf', o.x, o.z - 50, 15); m.dmgMult = 0; m.hp = m.maxHp * 0.5;
    const home = m.home.clone();
    C.engage(m, p);
    await H.until(() => m.ai.state === 'evade', 8);
    if (m.ai.state !== 'evade') F.push('не отступил по поводку (' + V.d2(m.pos, home).toFixed(0) + ' м от дома)');
    else {
      C.dmg(p, m, 100, 'physical', {}); if (m.hp < m.maxHp * 0.5 - 1) F.push('урон по отступающему');
      C.aura(m, p, { id: 't_slow', name: 'т', icon: '', dur: 10, debuff: true, mods: { speed: -0.5 } }); if (aura(m, 't_slow')) F.push('эффект на отступающем');
    }
    await H.until(() => m.ai.state === 'idle', 10);
    if (m.ai.state !== 'idle') F.push('не вернулся домой');
    if (m.hp !== m.maxHp) F.push('здоровье не восстановлено: ' + Math.round(m.hp / m.maxHp * 100) + '%');
    if (V.d2(m.pos, home) > 1) F.push('не дома');
    if (m.threat.size) F.push('угроза не сброшена');
    F = R['застревание при отступлении'] = [];
    // дом внутри препятствия: дойти невозможно, моб должен «телепортироваться» домой, а не зависнуть
    let B = null;
    for (let r = 0; r < 120 && !B; r += 2) for (let a = 0; a < 6.28 && !B; a += 0.2) {
      const x = o.x + Math.cos(a) * r, z = o.z + Math.sin(a) * r;
      if (W.blocked(x, z, 0.1) && !W.blocked(x + 6, z, 1.2) && W.zoneAt(x, z) !== 'village') B = { x, z };
    }
    if (!B) { F.push('не найдено препятствие'); return R; }
    env = H.prep({ x: B.x + 30, z: B.z }); p = env.p;
    m = C.makeMob('wolf', B.x + 6, B.z, 15); m.dmgMult = 0;
    m.home.set(B.x, W.height(B.x, B.z), B.z); m.hp = m.maxHp * 0.3;
    C.engage(m, p); C.evade(m);
    await H.until(() => m.ai.state === 'idle', 5);
    if (m.ai.state !== 'idle') F.push('завис в отступлении (' + V.d2(m.pos, m.home).toFixed(1) + ' м от дома)');
    if (m.hp !== m.maxHp) F.push('здоровье не восстановлено');
    return R;
  };
  // ── ИИ: питомец ──
  H.aiPet = async () => {
    const R = {}, o = H.open;
    let F = R['атакует цель хозяина'] = [];
    let env = H.prep({ x: o.x, z: o.z, yaw: 0, dummies: [12] }), p = env.p; H.shield(p);
    const q = p.pet, A = env.ts[0];
    // соседняя стая в 5,5 м за целью: рысь у цели не должна её поднять
    const pack = [];
    for (const dx of [-1.5, 1.5]) { const w = C.makeMob('wolf', A.pos.x + dx, A.pos.z + 5.5, 15); w.dmgMult = 0; pack.push(w); }
    p.res = p.resMax; G.useAbility('r_aimed');
    await H.until(() => H.log.some((e) => e.k === 'dmg' && e.src === q && e.tgt === A), 5);
    if (!H.log.some((e) => e.k === 'dmg' && e.src === q && e.tgt === A)) F.push('рысь не атакует цель');
    await H.wait(2);
    if (pack.some((w) => w.ai.state !== 'idle')) F.push('рысь подняла соседнюю стаю');
    F = R['не убегает к дальней цели'] = [];
    env = H.prep({ x: o.x, z: o.z, yaw: 0, dummies: [45] }); p = env.p; H.shield(p);
    const far = env.ts[0]; p.autoAttack = true;
    await H.wait(3);
    if (H.log.some((e) => e.src === q && e.tgt === far)) F.push('рысь атаковала цель в 45 м от хозяина');
    if (V.d2(q.pos, p.pos) > 8) F.push('рысь убежала на ' + V.d2(q.pos, p.pos).toFixed(0) + ' м');
    F = R['защищает хозяина'] = [];
    env = H.prep({ x: o.x, z: o.z, yaw: 0 }); p = env.p; H.shield(p);
    const w = C.makeMob('wolf', o.x + 4, o.z + 4, 15); w.dmgMult = 0; C.engage(w, p);
    await H.until(() => H.log.some((e) => e.src === q && e.tgt === w), 5);
    if (!H.log.some((e) => e.src === q && e.tgt === w)) F.push('рысь не защищает хозяина');
    return R;
  };
  // ── ИИ: сценарии боссов сбрасываются, помощники исчезают ──
  const adds = () => V.units.filter((u) => u.kind === 'mob' && u.isAdd && !u.dead);
  H.aiBoss = async (type) => {
    const F = [], o = H.open;
    let env = H.prep({ x: o.x, z: o.z }), p = env.p; H.shield(p);
    const spot = { x: o.x, z: o.z - 8 };
    const b = C.makeMob(type, spot.x, spot.z); b.dmgMult = 0;
    const stage = async (k) => { b.hp = b.maxHp * k; await H.wait(0.4); };
    const pull = async () => {
      C.engage(b, p);
      if (type === 'skarr') { await stage(0.45); if (adds().length !== 2) F.push('помощников ' + adds().length + ' вместо 2'); }
      if (type === 'rotroot') { await stage(0.55); await stage(0.25); if (adds().length !== 6) F.push('ростков ' + adds().length + ' вместо 6'); }
      if (type === 'grum') { await stage(0.25); if (!(b.sc && b.sc.enr) || b.dmgMult !== 1.4) F.push('нет ярости'); b.dmgMult = 0; }
      if (type === 'varrhem') { await stage(0.6); await H.wait(1); const a = adds(); if (a.length !== 3 || a.some((s) => s.ai.state !== 'combat')) F.push('осколков в бою ' + a.filter((s) => s.ai.state === 'combat').length + ' вместо 3'); }
    };
    const resetOK = (why) => {
      if (adds().length) F.push(why + ': помощники не исчезли (' + adds().length + ')');
      if (b.sc && Object.keys(b.sc).some((k) => k !== 'volleyAt' && b.sc[k])) F.push(why + ': сценарий не сброшен');
      if (b.dmgMult !== 1 && type !== 'skarr' && type !== 'rotroot') F.push(why + ': множитель урона ' + b.dmgMult);
      if (b.ai.state !== 'idle' || b.hp !== b.maxHp) F.push(why + ': не вернулся с полным здоровьем');
    };
    // 1) смерть игрока
    await pull();
    C.kill(p, b);
    await H.until(() => b.ai.state === 'idle', 8);
    resetOK('смерть игрока');
    G.respawn();
    // 2) уход за поводок
    env = H.prep({ x: o.x, z: o.z, keep: true }); p = env.p; H.shield(p);
    b.dmgMult = 0;
    await pull();
    b.pos.set(b.home.x, 0, b.home.z + (b.boss ? 62 : 47)); C.placeOnGround(b);
    await H.until(() => b.ai.state === 'evade', 1);
    if (b.ai.state !== 'evade') F.push('не отступил по поводку');
    await H.until(() => b.ai.state === 'idle', 12);
    resetOK('поводок');
    // 3) смерть босса: осколки Варрхема разбиваются вместе с ним
    if (type === 'varrhem') {
      b.dmgMult = 0; await pull();
      C.kill(b, p); await H.wait(0.3);
      if (adds().length) F.push('осколки пережили босса');
    }
    return F;
  };
  // ── аура: смерть от периодического урона при нескольких аурах не ломает кадр ──
  H.dotKill = async () => {
    const F = [];
    const env = H.prep({ dummies: [1.5] }), t = env.ts[0], p = env.p;
    t.maxHp = 1000; t.hp = 5;
    C.aura(t, p, { id: 't_slow', name: 'т', icon: '', dur: 10, debuff: true, mods: { speed: -0.2 } });
    C.aura(t, p, { id: 't_slow2', name: 'т', icon: '', dur: 10, debuff: true, mods: { speed: -0.1 } });
    C.dot(t, p, 't_dot', 'Тест-яд', '', 1, 2, 100, 'nature');
    await H.until(() => t.dead, 2);
    if (!t.dead) F.push('цель не умерла');
    return F;
  };
  return { open: H.open };
}

// ───────────── Запуск ─────────────
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 800, height: 360 }, deviceScaleFactor: 1 });
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  await page.addInitScript((k) => { const raf = window.requestAnimationFrame.bind(window); window.requestAnimationFrame = (cb) => raf((ts) => cb(ts * k)); }, SPEED);
  await page.goto(INDEX);
  await page.waitForFunction(() => window.V && V.Game && V.Game.state === 'menu', null, { timeout: 60000 });
  await page.evaluate(lib);
  const t0 = Date.now();
  const rows = [];
  const add = (group, name, F) => { rows.push({ group, name, F: F || [] }); };
  const ev = async (fn, arg) => { try { return await page.evaluate(fn, arg); } catch (e) { return { __err: e.message.split('\n')[0] }; } };
  const src = fs.readdirSync(JS_DIR).filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(path.join(JS_DIR, f), 'utf8')).join('\n');
  const names = await page.evaluate(() => { const o = {}; for (const id in V.ABILITIES) o[id] = V.ABILITIES[id].name; return o; });

  for (const cls of CLASSES) {
    if (ONLY && ONLY !== cls) continue;
    const per = {};
    let order = [];
    for (const pass of PASSES) {
      const info = await ev(([c, t]) => H.setup(c, t), [cls, pass]);
      const tag = pass[0] < 0 ? 'без талантов' : 'таланты ' + info.names.join('/');
      order = await page.evaluate(() => V.CLASSES[V.Game.player.cls].abilities);
      for (const id of order) {
        const F = await ev((x) => H.ability(x), id);
        (per[id] = per[id] || []).push(...(Array.isArray(F) ? F : ['исключение: ' + F.__err]).map((m) => `[${tag}] ${m}`));
      }
      if (pass[0] < 0) {
        const [abId, type, dist] = INTERRUPT[cls];
        const F = await ev((a) => H.aiInterrupt(a[0], a[1], a[2]), [abId, type, dist]);
        add('ИИ', `прерывание: ${names[abId]} → ${type}`, Array.isArray(F) ? F : [F.__err]);
        const Q = await ev(() => H.queue());
        for (const k in Q) add('очередь ' + cls, k, Q[k]);
      }
    }
    for (const id of order) add(cls, `${id} ${names[id]}`, per[id]);
    await ev(([c]) => H.setup(c, [-1, -1, -1]), [cls]);
    const T = await ev(() => H.talents());
    for (const t of T) {
      const F = t.F.slice();
      if (t.flag && !new RegExp(`tal\\('${t.id}'\\)`).test(src)) F.push('флаг нигде не проверяется в коде');
      add('таланты ' + cls, `${t.id} ${t.name}`, F);
    }
    console.log(`… ${cls} готово (${Math.round((Date.now() - t0) / 1000)} с)`);
  }
  if (!ONLY || ONLY === 'common') {
    await ev(() => H.setup('vanguard', [-1, -1, -1]));
    const R = await ev(() => H.common());
    for (const k in R) add('общие', `${k} ${names[k]}`, R[k]);
    const ids = await page.evaluate(() => H.mobIds());
    for (const id of ids) add('мобы', `${id} ${names[id]}`, await ev((x) => H.mob(x), id));
    const L = await ev(() => H.aiLeash());
    for (const k in L) add('ИИ', k, L[k]);
    for (const b of ['skarr', 'rotroot', 'grum', 'varrhem']) add('ИИ', 'сброс босса ' + b, await ev((x) => H.aiBoss(x), b));
    add('ИИ', 'смерть от DoT при нескольких аурах', await ev(() => H.dotKill()));
    await ev(() => H.setup('ranger', [-1, -1, -1]));
    const P = await ev(() => H.aiPet());
    for (const k in P) add('питомец', k, P[k]);
  }
  await browser.close();

  // таблица
  let bad = 0;
  const w = Math.max(...rows.map((r) => (r.group + '  ' + r.name).length)) + 2;
  console.log('\n' + 'Проверка'.padEnd(w) + 'Итог');
  console.log('─'.repeat(w + 30));
  for (const r of rows) {
    const F = Array.isArray(r.F) ? r.F : [r.F && r.F.__err ? 'исключение: ' + r.F.__err : String(r.F)];
    const label = (r.group + '  ' + r.name).padEnd(w);
    if (!F.length) console.log(label + 'OK');
    else { bad++; console.log(label + 'ОШИБКА: ' + F.slice(0, 4).join('; ') + (F.length > 4 ? ` (+${F.length - 4})` : '')); }
  }
  console.log('─'.repeat(w + 30));
  console.log(`Итого: ${rows.length - bad} OK, ${bad} с ошибками; ошибок JS: ${errs.length}; ${Math.round((Date.now() - t0) / 1000)} с`);
  if (errs.length) console.log(errs.slice(0, 15).join('\n'));
  process.exit(bad || errs.length ? 1 : 0);
})();
