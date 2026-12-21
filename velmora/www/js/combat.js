// Вельмора — юниты, характеристики, боевая система, ауры, касты, ИИ мобов, сценарии боссов.
'use strict';
(function (V) {
  const C = {};
  V.Combat = C;
  V.units = [];

  // ───────────── Юнит ─────────────
  class Unit {
    constructor(o) {
      this.id = V.uid();
      this.name = o.name; this.kind = o.kind; this.faction = o.faction || 'hostile';
      this.level = o.level || 1;
      this.pos = new THREE.Vector3(o.x || 0, 0, o.z || 0);
      this.pos.y = V.World.height(this.pos.x, this.pos.z);
      this.yaw = o.yaw || 0; this.vy = 0; this.grounded = true;
      this.radius = o.radius || 0.6;
      this.auras = []; this.cds = {}; this.gcdUntil = 0; this.cast = null;
      this.swingAt = 0; this.target = null; this.combatUntil = 0; this.dead = false;
      this.threat = new Map();
      this.attackT = -10; this.moveNow = 0; this.combo = 0;
      this.silencedUntil = 0; this.st = {};
      this.def = o.def || null;
      this.elite = !!o.elite; this.boss = !!o.boss; this.rare = !!o.rare;
      this.res = 0; this.resMax = 100; this.resType = o.resType || null;
      this.hp = 1; this.maxHp = 1;
      this.home = this.pos.clone();
      this.ai = { state: 'idle', wanderAt: V.T + V.rand(2, 8), wander: null, abAt: 0 };
      this.dmgMult = 1; this.atkMult = 1;
      if (o.model) {
        this.P = V.Models.build(o.model, o.modelOpts || {});
        this.root = this.P.root;
        V.Game.scene.add(this.root);
        this.root.position.copy(this.pos);
      }
    }
    get inCombat() { return V.T < this.combatUntil; }
    tal(id) { return !!(this.talentSet && this.talentSet[id]); }
    isStunned() { for (const a of this.auras) if (a.stun) return true; return false; }
    isRooted() { for (const a of this.auras) if (a.root || a.stun) return true; return false; }
    auraMod(key) { let s = 0; for (const a of this.auras) if (a.mods && a.mods[key]) s += a.mods[key]; return s; }
    speed() {
      if (this.isRooted()) return 0;
      let base = this.baseSpeed || 7;
      if (this.mounted) base *= 2;
      const m = 1 + this.auraMod('speed') + (this.st.speed || 0);
      return Math.max(0, base * Math.max(0.2, m));
    }
    haste() { return (this.st.haste || 0) + this.auraMod('haste') * 100; }
    critPct() { return (this.st.crit || 5) + this.auraMod('crit'); }
    dodgePct() { return (this.st.dodge || 0) + this.auraMod('dodge'); }
    dmgDone() { return (1 + this.auraMod('dmgDone')) * this.dmgMult; }
    dmgTaken() { return Math.max(0.1, 1 + this.auraMod('dmgTaken') + (this.st.dmgTaken || 0)); }
    remove() { if (this.root) V.Game.scene.remove(this.root); const i = V.units.indexOf(this); if (i >= 0) V.units.splice(i, 1); }
  }
  V.Unit = Unit;

  // ───────────── Характеристики игрока ─────────────
  C.recalc = function (u) {
    const cls = V.CLASSES[u.cls], L = u.level;
    const st = { str: 0, agi: 0, int: 0, sta: 0, armor: 0, crit: 5, haste: 0, dodge: 0, lifesteal: 0, speed: 0, dmgTaken: 0, resRegen: 0, rageGen: 0, petMult: 0, hpPct: 0, armorPct: 0 };
    for (const k of ['str', 'agi', 'int', 'sta']) st[k] = Math.round(cls.base[k] + cls.grow[k] * (L - 1));
    st.armor = Math.round(L * 8 * cls.armorMult + 10);
    if (u.cls === 'shadowblade') { st.dodge = 10; st.lifesteal = 0.04; }
    let weapon = null;
    for (const s of V.SLOTS) {
      const it = u.gear[s]; if (!it) continue;
      for (const k in it.stats) st[k] = (st[k] || 0) + it.stats[k];
      if (it.weapon) weapon = it.weapon;
    }
    u.talentSet = {};
    const tl = V.TALENTS[u.cls];
    u.talents.forEach((choice, tier) => {
      if (choice < 0 || L < V.TALENT_LEVELS[tier]) return;
      const t = tl[tier][choice];
      u.talentSet[t.id] = true;
      if (t.mods) for (const k in t.mods) st[k] = (st[k] || 0) + t.mods[k];
    });
    st.armor = Math.round(st.armor * (1 + st.armorPct));
    const mainV = st[cls.main];
    st.crit += cls.main === 'int' ? st.int / 30 : mainV / 25;
    st.ap = (cls.main === 'int' ? st.str * 0.5 : mainV) + L;
    st.sp = st.int + L * 1.5;
    u.st = st;
    const ws = V.WEAPON_SPEED[cls.weapon];
    u.weapon = weapon || { min: 1 + L, max: 2 + L * 1.5, speed: ws };
    const oldMax = u.maxHp || 1;
    u.maxHp = Math.round((60 + L * 20 + st.sta * 5) * cls.hpMult * (1 + st.hpPct));
    if (u.hp > 0) u.hp = Math.min(u.maxHp, u.hp * (u.maxHp / oldMax));
    u.resType = cls.res;
    u.resMax = cls.res === 'mana' ? Math.round(80 + st.int * 6) : 100;
    u.res = Math.min(u.res, u.resMax);
    u.baseSpeed = 7;
    if (u.pet) C.recalcPet(u);
  };
  C.recalcPet = function (u) {
    const p = u.pet, k = 1 + (u.st.petMult || 0);
    const oldMax = p.maxHp || 1;
    p.level = u.level;
    p.maxHp = Math.round(u.maxHp * 0.6 * k);
    p.hp = Math.min(p.maxHp, p.hp * (p.maxHp / oldMax));
    p.st = { crit: 5, armor: u.st.armor, dodge: 5 };
    p.petDmg = C.wdAvg(u, 1) * 0.42 * k;
  };

  // ───────────── Формулы урона ─────────────
  C.ap = (u) => (u.st && u.st.ap) || u.level * 2;
  C.mobHit = function (u) {
    const d = u.def || {};
    const L = u.level;
    return (2.5 + 1.3 * L) * (d.atkSpd || 2) * (d.dmg == null ? 1 : d.dmg) * (u.elite ? 1.35 : 1) * (u.boss ? 1.5 : 1) * V.rand(0.9, 1.1);
  };
  C.wd = function (u, mult) {
    if (u.kind === 'mob') return C.mobHit(u) * mult;
    if (u.kind === 'pet') return (u.petDmg || 5) * V.rand(0.9, 1.1) * mult;
    const w = u.weapon;
    return (V.rand(w.min, w.max) + C.ap(u) / 5 * w.speed) * mult;
  };
  C.wdAvg = function (u, mult) {
    if (u.kind !== 'player') return C.mobHit(u) * mult;
    const w = u.weapon;
    return ((w.min + w.max) / 2 + C.ap(u) / 5 * w.speed) * mult;
  };
  C.spell = function (u, mult) {
    if (u.kind === 'mob') return C.mobHit(u) * 1.2 * mult;
    return (6 + u.level * 3 + (u.st.sp || 0) * 0.7) * mult * V.rand(0.95, 1.05);
  };
  C.spellAvg = (u, mult) => (6 + u.level * 3 + (u.st.sp || 0) * 0.7) * mult;
  C.armorDR = (tgt, srcLevel) => {
    const a = (tgt.st && tgt.st.armor) || 0;
    return Math.min(0.75, a / (a + 85 * srcLevel + 400));
  };

  C.isEnemy = function (a, b) {
    if (!a || !b || a === b) return false;
    const fa = a.faction, fb = b.faction;
    if (fa === 'player') return fb === 'hostile' || fb === 'neutral' || fb === 'critter';
    if (fb === 'player') return fa === 'hostile' || ((fa === 'neutral' || fa === 'critter') && a.ai.state === 'combat');
    return false;
  };
  C.attackable = (a, b) => b && !b.dead && C.isEnemy(a, b) && !(b.ai && b.ai.state === 'evade');

  C.enemiesNear = function (u, pos, r) {
    const out = [];
    for (const e of V.units) {
      if (e.dead || e === u || !C.isEnemy(u, e)) continue;
      if (e.kind === 'npc') continue;
      if (u.faction === 'player' && e.faction === 'critter' && e.ai.state !== 'combat') continue;
      if (u.faction === 'player' && e.faction === 'neutral' && e.ai.state !== 'combat' && V.d2(pos, e.pos) > r * 0.6) continue;
      if (V.d2(pos, e.pos) <= r + e.radius) out.push(e);
    }
    return out;
  };

  C.dist = (a, b) => V.d2(a.pos, b.pos) - b.radius - a.radius * 0.5;
  C.rangeOf = function (u, ab) {
    if (ab.range === 'melee') return V.MELEE;
    return ab.range || 0;
  };

  // ───────────── Нанесение урона / лечение ─────────────
  C.dmg = function (src, tgt, amount, school, o) {
    o = o || {};
    if (!tgt || tgt.dead || !src) return false;
    if (tgt.ai && tgt.ai.state === 'evade') { V.UI.fct(tgt, 'Уклонение', 'miss'); return false; }
    if (tgt.kind === 'npc') return false;
    let a = amount * src.dmgDone() * tgt.dmgTaken();
    // уклонение от физических ударов
    if (school === 'physical' && !o.dot && tgt.dodgePct() > 0 && Math.random() * 100 < tgt.dodgePct()) {
      V.UI.fct(tgt, 'Уклонение', 'miss'); return false;
    }
    let crit = false;
    if (!o.dot && !o.noCrit && Math.random() * 100 < src.critPct()) { crit = true; a *= school === 'physical' ? 2 : 1.75; }
    if (school === 'physical') a *= 1 - C.armorDR(tgt, src.level);
    // щиты-поглотители
    let absorbed = 0;
    for (const au of tgt.auras) {
      if (au.absorb > 0 && a > 0) { const t = Math.min(au.absorb, a); au.absorb -= t; a -= t; absorbed += t; if (au.absorb <= 0) au.end = 0; }
    }
    a = Math.max(absorbed > 0 ? 0 : 1, Math.round(a));
    tgt.hp -= a;
    const owner = src.owner || src;
    // всплывающий текст
    if (owner.kind === 'player' || tgt.kind === 'player' || tgt.kind === 'pet') {
      if (a > 0) V.UI.fct(tgt, (crit ? a + '!' : a), tgt.kind === 'player' ? 'taken' : (crit ? 'crit' : (o.dot ? 'dot' : 'dmg')), school);
      if (absorbed > 0) V.UI.fct(tgt, 'Поглощено ' + Math.round(absorbed), 'miss');
    }
    if (crit && owner.kind === 'player') V.Audio.sfx('crit');
    // бой
    const T = V.T;
    src.combatUntil = T + 6; tgt.combatUntil = T + 6;
    if (src.owner) src.owner.combatUntil = T + 6;
    if (tgt.kind === 'mob') {
      if (owner.kind === 'player') tgt.tagged = true;
      C.addThreat(tgt, src, a * (o.threatMul || 1) * ((src.kind === 'player' && V.CLASSES[src.cls]) ? V.CLASSES[src.cls].threat : 1) * (src.kind === 'pet' ? 1.6 : 1) + 1);
      if (tgt.ai.state !== 'combat' && !tgt.def.immobile) C.engage(tgt, src);
      else if (tgt.def.immobile) tgt.ai.state = 'combat';
    }
    // ярость Стража от полученного урона
    if (tgt.kind === 'player' && tgt.resType === 'rage') C.gainRes(tgt, a / tgt.maxHp * 60 * (1 + (tgt.st.rageGen || 0)));
    // вампиризм
    if (src.kind === 'player' && src.st.lifesteal > 0 && a > 0) C.heal(src, src, a * src.st.lifesteal, { quiet: true });
    // хрупкие оковы
    for (const au of tgt.auras) if (au.breakOnDmg && a > tgt.maxHp * au.breakOnDmg) au.end = 0;
    if (tgt.kind === 'player') { V.vibrate(crit ? 40 : 15); V.UI.damageFlash(); }
    if (tgt.hp <= 0) C.kill(tgt, src);
    return crit;
  };

  C.heal = function (src, tgt, amount, o) {
    o = o || {};
    if (!tgt || tgt.dead) return;
    const before = tgt.hp;
    tgt.hp = Math.min(tgt.maxHp, tgt.hp + amount);
    const got = Math.round(tgt.hp - before);
    if (!o.quiet && got > 0 && (tgt.kind === 'player' || tgt.kind === 'pet' || (src && src.kind === 'player'))) V.UI.fct(tgt, '+' + got, 'heal');
  };

  C.gainRes = function (u, amt) {
    if (!u.resType) return;
    u.res = V.clamp(u.res + amt, 0, u.resMax);
  };
  C.addCombo = function (u, n) { u.combo = Math.min(5, u.combo + n); };

  C.addThreat = function (mob, src, v) {
    if (!mob.threat) return;
    mob.threat.set(src, (mob.threat.get(src) || 0) + v);
  };

  C.kill = function (u, killer) {
    if (u.dead) return;
    u.dead = true; u.hp = 0; u.cast = null; u.deathT = V.T;
    u.auras = []; u.target = null;
    if (u.kind === 'player') { V.Game.onPlayerDeath(killer); return; }
    if (u.kind === 'pet') { V.UI.log('Ваша рысь погибла.'); u.reviveAt = V.T + 20; return; }
    if (u.kind === 'mob') {
      V.Audio.sfx('mobdie');
      if (u.script && u.script.death) { try { u.script.death(u); } catch (e) { console.error('script death', e); } }
      V.Game.onMobDeath(u, killer && (killer.owner || killer));
    }
  };

  // Сообщение об ошибке игроку без спама: одинаковый текст не чаще раза в 0,9 с
  let lastErr = '', lastErrAt = -1e9;
  C.error = function (msg) {
    if (!msg) return;
    const now = performance.now();
    if (msg === lastErr && now - lastErrAt < 900) return;
    lastErr = msg; lastErrAt = now;
    V.UI.error(msg);
  };

  // ───────────── Ауры ─────────────
  C.aura = function (tgt, src, def) {
    if (!tgt || tgt.dead) return null;
    if (def.debuff && tgt.ai && tgt.ai.state === 'evade') return null; // отступающий моб неуязвим для эффектов
    if (tgt.boss && (def.stun || def.root) && def.debuff) { V.UI.fct(tgt, 'Невосприимчив', 'miss'); if (!def.mods) return null; def = Object.assign({}, def, { stun: false, root: false }); }
    let a = tgt.auras.find((x) => x.id === def.id && x.src === src);
    const T = V.T;
    if (a) { Object.assign(a, def); a.end = T + def.dur; a.t0 = T; return a; }
    a = Object.assign({}, def, { src, t0: T, end: T + def.dur });
    if (def.tick) a.nextTick = T + def.tick.every;
    tgt.auras.push(a);
    if (def.stun && tgt.cast) { tgt.cast = null; }
    if (def.debuff && src && tgt.kind === 'mob') { C.addThreat(tgt, src, 5); if (tgt.ai.state !== 'combat' && !tgt.def.immobile) C.engage(tgt, src); }
    return a;
  };
  C.dot = function (tgt, src, id, name, icon, dur, ticks, total, school) {
    return C.aura(tgt, src, { id, name, icon, dur, debuff: true, school,
      tick: { every: dur / ticks, fn: (u) => C.dmg(src, u, total / ticks, school, { dot: true, ab: name }) } });
  };
  C.stun = (t, src, dur) => C.aura(t, src, { id: 'stun', name: 'Оглушение', icon: '💫', dur, debuff: true, stun: true });
  C.cleanse = function (u) { u.auras = u.auras.filter((a) => !(a.debuff && (a.root || (a.mods && a.mods.speed < 0)))); };

  C.interrupt = function (t, src, lock, silence) {
    if (!t || !t.cast) { if (silence && t) t.silencedUntil = V.T + lock; return false; }
    const ab = t.cast.ab;
    if (t.kind === 'mob' && ab.interruptible === false) return false;
    t.cast = null;
    t.silencedUntil = V.T + lock;
    V.UI.fct(t, 'Прервано', 'miss');
    if (src && src.kind === 'player') V.UI.log('Вы прервали: ' + ab.name);
    return true;
  };

  // ───────────── Перемещения ─────────────
  C.placeOnGround = function (u) { u.pos.y = V.World.height(u.pos.x, u.pos.z); };
  C.dashTo = function (u, t, dur) {
    const from = u.pos.clone();
    const dir = new THREE.Vector3().subVectors(t.pos, from); dir.y = 0;
    const dist = Math.max(0, dir.length() - t.radius - u.radius - 0.8);
    dir.normalize();
    const to = from.clone().addScaledVector(dir, dist);
    u.dash = { from, to, t: 0, dur: dur || 0.25 };
    u.yaw = Math.atan2(dir.x, dir.z);
  };
  C.blink = function (u, d) {
    const old = u.pos.clone();
    const n = 10;
    for (let i = 1; i <= n; i++) {
      const p = old.clone(); p.x += Math.sin(u.yaw) * d * i / n; p.z += Math.cos(u.yaw) * d * i / n;
      const q = p.clone(); V.World.collide(q, u.radius, u.pos);
      if (q.distanceTo(p) > 0.5) break;
      u.pos.x = q.x; u.pos.z = q.z;
    }
    C.placeOnGround(u);
  };
  C.leap = function (u, d) {
    // как у скачка: путь проверяется по шагам, чтобы не перепрыгивать сквозь стены и деревья
    const from = u.pos.clone(), to = from.clone(), n = 12;
    for (let i = 1; i <= n; i++) {
      const p = from.clone(); p.x += Math.sin(u.yaw) * d * i / n; p.z += Math.cos(u.yaw) * d * i / n;
      const q = p.clone(); V.World.collide(q, u.radius, to);
      if (q.distanceTo(p) > 0.5) break;
      to.x = q.x; to.z = q.z;
    }
    u.dash = { from, to, t: 0, dur: 0.45, arc: 3 };
  };
  C.stepBehind = function (u, t) {
    const p = t.pos.clone(); p.x -= Math.sin(t.yaw) * (t.radius + 1.2); p.z -= Math.cos(t.yaw) * (t.radius + 1.2);
    V.World.collide(p, u.radius, t.pos);
    u.pos.x = p.x; u.pos.z = p.z; C.placeOnGround(u);
    u.yaw = V.yawTo(u.pos, t.pos);
  };

  C.proj = function (src, tgt, color, speed, fn, kind) { V.FX.projectile(src, tgt, color, speed, fn, kind); if (kind === 'arrow') V.Audio.sfx('shoot'); else if (kind === 'fire') V.Audio.sfx('fire'); else if (kind === 'frost') V.Audio.sfx('frost'); };

  // Телеграф: по истечении времени fn(список задетых врагов владельца)
  C.teles = [];
  C.tele = function (o) {
    V.FX.telegraph(o);
    o.end = V.T + o.time;
    C.teles.push(o);
    V.Game.later(o.time, () => {
      const ti = C.teles.indexOf(o); if (ti >= 0) C.teles.splice(ti, 1);
      if (o.owner && (o.owner.dead || (o.owner.ai && o.owner.ai.state === 'evade'))) return;
      const c = o.follow && o.owner ? o.owner.pos : o.at;
      const list = [];
      for (const u of V.units) {
        if (u.dead || !C.isEnemy(o.owner, u)) continue;
        if (u.kind !== 'player' && u.kind !== 'pet') continue;
        const d = V.d2(c, u.pos);
        if (d > o.radius + u.radius * 0.5) continue;
        if (o.cone) { const a = V.angDiff(o.yaw, V.yawTo(c, u.pos)); if (Math.abs(a) > o.cone / 2 && d > 1.5) continue; }
        list.push(u);
      }
      o.fn(list);
    });
  };

  // ───────────── Способности: проверка и применение ─────────────
  C.abCost = function (u, ab) {
    if (ab.costPct) return Math.round(u.resMax * ab.costPct);
    return ab.cost || 0;
  };
  C.cdOf = (u, ab) => (ab.cdf ? ab.cdf(u) : (ab.cd || 0));
  C.castTime = function (u, ab) {
    const c = ab.castf ? ab.castf(u) : (ab.cast || 0);
    return c / (1 + u.haste() / 100);
  };
  // Очередь: нажатие не раньше чем за QUEUE_WINDOW с до готовности запоминается и выполняется сразу по готовности
  C.QUEUE_WINDOW = 0.4;
  C.needsStill = (u, ab) => C.castTime(u, ab) > 0 || !!(ab.channel && !ab.moveable);
  C.canUse = function (u, id, t, opts) {
    const ab = V.ABILITIES[id];
    opts = opts || {};
    if (!ab) return { code: 'none', msg: 'Неизвестная способность' };
    if (u.dead) return { code: 'dead', msg: 'Вы мертвы' };
    if (u.isStunned()) return { code: 'stun', msg: 'Вы оглушены' };
    const T = V.T;
    if (u.silencedUntil > T && ab.school && ab.school !== 'physical') return { code: 'silence', msg: 'Нельзя колдовать' };
    // wait — через сколько секунд способность освободится (для очереди нажатий)
    const cdLeft = Math.max(0, (u.cds[id] || 0) - T);
    const castLeft = u.cast && !ab.offGcd ? Math.max(0, u.cast.end - T) : 0;
    const gcdLeft = !ab.offGcd && ab.gcd !== false ? Math.max(0, u.gcdUntil - T) : 0;
    if (cdLeft > 0) return { code: 'cd', msg: 'Способность ещё не готова', wait: Math.max(cdLeft, castLeft, gcdLeft) };
    if (u.cast && !ab.offGcd) return { code: 'busy', msg: 'Вы заняты', wait: Math.max(castLeft, gcdLeft) };
    if (gcdLeft > 0) return { code: 'gcd', msg: '', wait: gcdLeft };
    const cost = C.abCost(u, ab);
    if (cost > 0 && u.res < cost) return { code: 'res', msg: 'Недостаточно: ' + (V.CLASSES[u.cls] ? V.CLASSES[u.cls].resName : 'ресурс') };
    if (ab.target === 'enemy') {
      if (!C.attackable(u, t)) return { code: 'target', msg: 'Нет подходящей цели' };
      const r = C.rangeOf(u, ab), d = C.dist(u, t);
      if (d > r) return { code: 'range', msg: 'Слишком далеко', range: r };
      if (ab.minRange && d < ab.minRange) return { code: 'minrange', msg: 'Слишком близко' };
    }
    if (ab.check) { const m = ab.check(u, t); if (m) return { code: 'check', msg: m }; }
    if (opts.moving && (C.castTime(u, ab) > 0 || (ab.channel && !ab.moveable))) return { code: 'moving', msg: 'Нельзя во время движения' };
    return null;
  };
  C.use = function (u, id, t, opts) {
    const err = C.canUse(u, id, t, opts);
    if (err) return err;
    const ab = V.ABILITIES[id];
    const T = V.T;
    if (ab.target === 'self' || ab.target === 'none') t = ab.target === 'self' ? u : t;
    if (!ab.offGcd && ab.gcd !== false) u.gcdUntil = T + Math.max(0.75, V.GCD / (1 + u.haste() / 100));
    if (t && t !== u && ab.target === 'enemy') u.yaw = V.yawTo(u.pos, t.pos);
    if (u.kind === 'player' && id !== 'mount') { if (u.mounted) V.Game.setMounted(false); }
    const ct = C.castTime(u, ab);
    if (ct > 0) {
      u.cast = { id, ab, t, start: T, end: T + ct, total: ct };
      if (u.kind === 'player' && ab.school) V.Audio.sfx('cast');
      return null;
    }
    if (ab.channel) {
      C.pay(u, ab);
      u.cds[id] = T + C.cdOf(u, ab);
      u.cast = { id, ab, t, start: T, end: T + ab.channel, total: ab.channel, channel: true, i: 0, nextTick: T + ab.channel / ab.ticks };
      if (ab.target === 'enemy' || ab.target === 'none') C.offensive(u, t);
      return null;
    }
    C.execute(u, id, t);
    return null;
  };
  C.pay = function (u, ab) {
    const cost = C.abCost(u, ab);
    if (cost) u.res -= cost;
    if (ab.gain) C.gainRes(u, ab.gain * (u.resType === 'rage' ? 1 + (u.st.rageGen || 0) : 1));
  };
  C.offensive = function (u, t) {
    u.combatUntil = Math.max(u.combatUntil, V.T + 6);
    if (u.kind === 'player' && t && t !== u && C.isEnemy(u, t)) { u.autoAttack = true; if (t.kind === 'mob' && t.ai.state !== 'combat' && !t.def.immobile) C.engage(t, u); }
  };
  C.execute = function (u, id, t) {
    const ab = V.ABILITIES[id];
    C.pay(u, ab);
    const cd = C.cdOf(u, ab);
    if (cd) u.cds[id] = V.T + cd;
    if (ab.target === 'enemy' || (ab.target === 'none' && ab.school)) C.offensive(u, t);
    u.attackT = V.T;
    try { ab.run(u, t, ab); } catch (e) { console.error('ability', id, e); }
  };

  // ───────────── Покадровое обновление юнита ─────────────
  C.updateUnit = function (u, dt) {
    const T = V.T;
    // ауры
    for (let i = u.auras.length - 1; i >= 0; i--) {
      const a = u.auras[i];
      if (!a) continue; // тик мог убить юнита: C.kill заменяет список аур
      // последний тик не теряется из-за накопленной погрешности nextTick ≈ end
      if (a.tick && !u.dead && (T >= a.nextTick || (T >= a.end && a.nextTick <= a.end + 1e-3))) { a.nextTick += a.tick.every; a.tick.fn(u, a); }
      if (T >= a.end || u.dead) { u.auras.splice(i, 1); if (a.onExpire) a.onExpire(u); }
    }
    if (u.dead) return;
    // рывок/прыжок
    if (u.dash) {
      const d = u.dash; d.t += dt;
      const k = Math.min(1, d.t / d.dur);
      u.pos.x = V.lerp(d.from.x, d.to.x, k); u.pos.z = V.lerp(d.from.z, d.to.z, k);
      u.pos.y = V.World.height(u.pos.x, u.pos.z) + (d.arc ? Math.sin(k * Math.PI) * d.arc : 0);
      if (k >= 1) u.dash = null;
    }
    // каст
    if (u.cast) {
      const c = u.cast;
      if (u.isStunned()) u.cast = null;
      else if (c.channel) {
        if (c.ab.target === 'enemy' && (!c.t || c.t.dead || !C.attackable(u, c.t))) u.cast = null;
        else {
          while (u.cast && (T >= c.nextTick || T >= c.end) && c.i < c.ab.ticks) {
            c.i++; c.nextTick += c.total / c.ab.ticks;
            try { c.ab.tick(u, c.t, c.i); } catch (e) { console.error(e); }
          }
          if (u.cast && (T >= c.end || c.i >= c.ab.ticks)) u.cast = null;
        }
      } else if (T >= c.end) {
        u.cast = null;
        if (c.ab.target === 'enemy' && (!c.t || c.t.dead || !C.attackable(u, c.t))) { if (u.kind === 'player') C.error('Цель потеряна'); }
        else if (c.ab.target === 'enemy' && C.dist(u, c.t) > C.rangeOf(u, c.ab) + 2) { if (u.kind === 'player') C.error('Цель вне досягаемости'); }
        else {
          const cost = C.abCost(u, c.ab);
          if (u.res < cost) { if (u.kind === 'player') C.error('Недостаточно ресурса'); }
          else C.execute(u, c.id, c.t);
        }
      }
    }
    // восстановление ресурсов
    if (u.kind === 'player') C.regen(u, dt);
  };

  C.regen = function (u, dt) {
    const ic = u.inCombat, k = 1 + (u.st.resRegen || 0);
    if (u.resType === 'rage') { if (!ic) u.res = Math.max(0, u.res - 3 * dt); }
    else if (u.resType === 'mana') u.res = Math.min(u.resMax, u.res + u.resMax * (ic ? 0.015 : 0.08) * k * dt);
    else if (u.resType === 'focus') u.res = Math.min(u.resMax, u.res + 6 * k * dt);
    else if (u.resType === 'energy') u.res = Math.min(u.resMax, u.res + 10 * k * dt);
    if (!ic && V.T > u.combatUntil + 1) {
      u.hp = Math.min(u.maxHp, u.hp + u.maxHp * 0.04 * dt);
      if (u.resType === 'energy' || u.combo) { if (V.T > u.combatUntil + 8) u.combo = 0; }
    }
  };

  // ───────────── Автоатака ─────────────
  C.swing = function (u, t) {
    const T = V.T;
    if (u.kind === 'player') {
      const ranged = V.CLASSES[u.cls].ranged;
      const sp = u.weapon.speed / (1 + u.haste() / 100);
      u.swingAt = T + sp;
      u.attackT = T;
      if (ranged) {
        C.proj(u, t, 0xfff2b0, 40, () => C.dmg(u, t, C.wd(u, 1), 'physical', { ab: 'Автовыстрел' }), 'arrow');
      } else {
        C.dmg(u, t, C.wd(u, 1), 'physical', { ab: 'Автоатака' });
        V.Audio.sfx(u.cls === 'shadowblade' ? 'stab' : 'hit');
        if (u.resType === 'rage') C.gainRes(u, 10 * (1 + (u.st.rageGen || 0)));
      }
      return;
    }
    const d = u.def || {};
    u.swingAt = T + (d.atkSpd || 2) / u.atkMult;
    u.attackT = T;
    if (u.kind === 'pet') { C.dmg(u, t, C.wd(u, 1), 'physical', {}); return; }
    if (d.ranged && C.dist(u, t) > V.MELEE + 1) {
      C.proj(u, t, d.ranged && d.abilities && d.abilities.includes('m_shot') ? 0xffeeaa : (d.color || 0xff8844), 30, () => C.dmg(u, t, C.mobHit(u) * 0.8, 'physical', {}), 'arrow');
    } else {
      C.dmg(u, t, C.mobHit(u), 'physical', {});
      if (t.kind === 'player') V.Audio.sfx('hit');
    }
  };

  // ───────────── ИИ мобов ─────────────
  C.engage = function (m, tgt, viaSocial) {
    if (m.dead || m.ai.state === 'evade') return;
    if (m.def.faction === 'critter' && !tgt) return;
    const was = m.ai.state;
    m.ai.state = 'combat';
    if (tgt) C.addThreat(m, tgt, 1);
    m.combatUntil = V.T + 6;
    if (was !== 'combat') {
      if (!m.ai.leashFrom) m.ai.leashFrom = m.pos.clone();
      m.swingAt = Math.max(m.swingAt, V.T + 0.6);
      m.ai.abAt = V.T + V.rand(1.5, 3);
      // социальная агрессия
      if (m.faction === 'hostile' && !viaSocial) {
        const r = m.def.social ? 8 : 4.5;
        for (const o of V.units) {
          if (o === m || o.dead || o.kind !== 'mob' || o.faction !== 'hostile' || o.ai.state !== 'idle') continue;
          if (V.d2(o.pos, m.pos) < r && Math.abs(o.pos.y - m.pos.y) < 6) C.engage(o, tgt, true);
        }
      }
      if (m.boss || m.elite) V.Game.onBossEngage(m);
    }
  };
  C.evade = function (m) {
    // призванные помощники босса не возвращаются «домой», а исчезают
    if (m.isAdd) { C.despawn(m); return; }
    const st = m.ai;
    st.state = 'evade'; m.threat.clear(); m.target = null; m.cast = null; m.dash = null;
    st.evadeT = V.T; st.evadeBest = V.d2(m.pos, m.home); st.evadeProgT = V.T;
    m.auras = m.auras.filter((a) => !a.debuff);
    if (m.script && m.script.reset) m.script.reset(m);
  };
  // моб добрался домой (или застрял по дороге и перенесён домой): полное здоровье, снова спокоен
  C.finishEvade = function (m) {
    const st = m.ai;
    st.state = 'idle'; st.leashFrom = null; st.wander = null; st.wanderAt = V.T + V.rand(3, 8);
    m.hp = m.maxHp; m.tagged = false; m.cast = null; m.threat.clear();
    m.auras = m.auras.filter((a) => !a.debuff);
  };
  // Помощники боссов: учёт и удаление
  C.despawn = function (u) {
    if (!u || u.despawned) return;
    u.despawned = true; u.dead = true; u.deathT = V.T; u.cast = null; u.auras = []; u.threat.clear();
    if (u.root && u.root.parent) V.FX.burst(u.pos, 0x9a8aff, 0.8, 8);
    u.remove();
  };
  C.addSpawn = function (boss, type, x, z, level, foe) {
    const a = V.Game.spawnAdd(type, x, z, level);
    if (!a) return null;
    a.addOwner = boss;
    (boss.addList = boss.addList || []).push(a);
    foe = foe || boss.target || V.Game.player;
    if (foe && !foe.dead) C.engage(a, foe);
    return a;
  };
  C.clearAdds = function (boss) {
    for (const a of boss.addList || []) if (!a.dead) C.despawn(a);
    boss.addList = [];
  };
  function pickTarget(m) {
    let best = null, bv = -1;
    for (const [u, v] of m.threat) {
      if (u.dead || (u.kind !== 'player' && u.kind !== 'pet')) { m.threat.delete(u); continue; }
      if (V.d2(u.pos, m.home) > (m.boss ? 70 : 55)) continue;
      if (u.kind === 'player' && V.World.inDungeon(u.pos) !== V.World.inDungeon(m.pos)) { m.threat.delete(u); continue; }
      if (v > bv) { bv = v; best = u; }
    }
    return best;
  }
  function moveToward(m, target, speed, dt, stopAt) {
    const dx = target.x - m.pos.x, dz = target.z - m.pos.z;
    const d = Math.sqrt(dx * dx + dz * dz);
    if (d <= stopAt) return d;
    const step = Math.min(d - stopAt, speed * dt);
    const old = m.pos.clone();
    m.pos.x += dx / d * step; m.pos.z += dz / d * step;
    V.World.collide(m.pos, m.radius, old);
    m.pos.y = V.World.height(m.pos.x, m.pos.z);
    m.yaw = Math.atan2(dx, dz);
    m.moveNow = speed / 7;
    return d;
  }
  C.aggroRange = function (m, p) {
    const base = m.def.aggro || 11;
    return V.clamp(base + (m.level - p.level) * 1.2, 4, 20);
  };

  C.ai = function (m, dt, player) {
    if (m.dead) return;
    const T = V.T;
    m.moveNow = 0;
    if (m.dash) return;
    const st = m.ai;
    if (m.script && m.script.update && st.state === 'combat') m.script.update(m, dt);
    if (st.state === 'evade') {
      const sp = (m.def.speed || 6) * 1.6;
      const d = moveToward(m, m.home, sp, dt, 0.5);
      m.hp = Math.min(m.maxHp, m.hp + m.maxHp * 0.5 * dt);
      // защита от застревания: нет продвижения 1,5 с или отступление дольше 10 с — переносим домой
      if (st.evadeT == null) { st.evadeT = T; st.evadeBest = d; st.evadeProgT = T; }
      if (d < st.evadeBest - 0.25) { st.evadeBest = d; st.evadeProgT = T; }
      const stuck = T - st.evadeProgT > 1.5 || T - st.evadeT > 10;
      if (d <= 0.6 || stuck) {
        if (d > 0.6) { m.pos.x = m.home.x; m.pos.z = m.home.z; C.placeOnGround(m); }
        st.evadeT = null;
        C.finishEvade(m);
      }
      return;
    }
    if (m.isStunned()) return;
    if (st.state === 'idle') {
      if (m.hp < m.maxHp) m.hp = Math.min(m.maxHp, m.hp + m.maxHp * 0.1 * dt);
      // агрессия
      if (m.faction === 'hostile' && player && !player.dead && !player.ghost) {
        const cands = [player]; if (player.pet && !player.pet.dead) cands.push(player.pet);
        for (const c of cands) {
          const d = V.d2(c.pos, m.pos);
          // рысь привлекает внимание с меньшего расстояния, чтобы не тянуть за собой соседние стаи
          if (d < C.aggroRange(m, player) * (c.kind === 'pet' ? C.PET_AGGRO : 1) && Math.abs(c.pos.y - m.pos.y) < 8 && V.World.zoneAt(c.pos.x, c.pos.z) !== 'village') { C.engage(m, c); break; }
        }
        if (st.state === 'combat') return;
      }
      if (m.def.immobile || !m.def.speed) return;
      // блуждание
      if (T >= st.wanderAt) {
        st.wanderAt = T + V.rand(5, 12);
        const p = V.World.randomPoint(m.home.x, m.home.z, m.def.faction === 'critter' ? 10 : 6);
        st.wander = new THREE.Vector3(p.x, 0, p.z);
      }
      if (st.wander) {
        const d = moveToward(m, st.wander, (m.def.speed || 6) * 0.35, dt, 0.3);
        if (d <= 0.35) st.wander = null;
      }
      return;
    }
    // ── бой ──
    if (m.def.faction === 'critter') { // заяц убегает
      const away = new THREE.Vector3(m.pos.x * 2 - player.pos.x, 0, m.pos.z * 2 - player.pos.z);
      moveToward(m, away, m.def.speed * 1.2, dt, 0);
      if (V.d2(m.pos, m.home) > 25) C.evade(m);
      return;
    }
    const tgt = pickTarget(m);
    if (!tgt) { C.evade(m); return; }
    const leash = m.boss ? 60 : (m.elite ? 45 : 40);
    if (V.d2(m.pos, m.home) > leash && !m.def.immobile) { C.evade(m); return; }
    m.target = tgt;
    m.combatUntil = T + 6;
    if (tgt.kind === 'player') tgt.combatUntil = Math.max(tgt.combatUntil, T + 3);
    if (m.cast) { m.yaw = V.yawTo(m.pos, tgt.pos); return; }
    const dist = C.dist(m, tgt);
    // способности
    if (T >= st.abAt && m.def.abilities && m.def.abilities.length && m.silencedUntil <= T) {
      st.abAt = T + V.rand(1.2, 2.5);
      const list = m.def.abilities.slice().sort(() => Math.random() - 0.5);
      for (const id of list) {
        const ab = V.ABILITIES[id];
        if ((m.cds[id] || 0) > T) continue;
        if (ab.target === 'enemy') {
          const r = C.rangeOf(m, ab);
          if (dist > r || (ab.minRange && dist < ab.minRange)) continue;
        } else if (ab.target === 'none' && id !== 'm_devour' && dist > 8) continue;
        m.cds[id] = T + (ab.cd || 8) * V.rand(0.9, 1.2);
        if (ab.cast) {
          m.cast = { id, ab, t: tgt, start: T, end: T + ab.cast, total: ab.cast };
          m.yaw = V.yawTo(m.pos, tgt.pos);
        } else {
          m.attackT = T;
          try { ab.run(m, tgt, ab); } catch (e) { console.error(id, e); }
        }
        return;
      }
    }
    // движение
    if (m.def.immobile || !m.def.speed) { if (dist <= V.MELEE && T >= m.swingAt && m.def.dmg !== 0) C.swing(m, tgt); return; }
    const reach = V.MELEE * 0.85;
    const want = m.def.keepRange ? m.def.keepRange : reach;
    if (dist > want) moveToward(m, tgt.pos, m.speed(), dt, want * 0.9 + tgt.radius);
    else m.yaw = V.yawTo(m.pos, tgt.pos);
    const meleeOK = dist <= V.MELEE + 0.4;
    if (T >= m.swingAt && (meleeOK || (m.def.ranged && dist <= 28)) && m.def.dmg !== 0) C.swing(m, tgt);
  };

  // ───────────── ИИ питомца ─────────────
  C.PET_RANGE = 34;   // рысь атакует врагов не дальше этого расстояния от хозяина
  C.PET_AGGRO = 0.6;  // множитель радиуса агрессии мобов на рысь
  C.petAI = function (p, dt, owner) {
    const T = V.T;
    p.moveNow = 0;
    if (p.dead) {
      if (T >= p.reviveAt && !owner.inCombat && !owner.dead) {
        p.dead = false; p.hp = p.maxHp; p.pos.copy(owner.pos); p.pos.x += 1.5; C.placeOnGround(p);
        V.UI.log('Рысь вернулась к вам.');
      }
      return;
    }
    if (owner.dead) return;
    if (!owner.inCombat) p.hp = Math.min(p.maxHp, p.hp + p.maxHp * 0.05 * dt);
    if (V.World.inDungeon(p.pos) !== V.World.inDungeon(owner.pos) || V.d2(p.pos, owner.pos) > 60) {
      p.pos.copy(owner.pos); p.pos.x += 1.2; C.placeOnGround(p);
    }
    if (p.isStunned()) return;
    // цель хозяина — только если хозяин её атакует и она недалеко от него (не убегать к чужим стаям)
    const ot = owner.target;
    let tgt = ot && C.attackable(owner, ot) && (owner.autoAttack || ot.ai.state === 'combat') && V.d2(ot.pos, owner.pos) <= C.PET_RANGE ? ot : null;
    if (!tgt) {
      // защищать хозяина: ближайший к нему враг, который бьёт хозяина или рысь
      let bd = C.PET_RANGE;
      for (const u of V.units) {
        if (u.kind !== 'mob' || u.dead || u.ai.state !== 'combat' || (u.target !== owner && u.target !== p)) continue;
        const d = V.d2(u.pos, owner.pos);
        if (d <= bd) { bd = d; tgt = u; }
      }
    }
    p.target = tgt;
    if (tgt) {
      p.combatUntil = T + 3;
      const d = C.dist(p, tgt);
      if (d > V.MELEE * 0.8) moveToward(p, tgt.pos, 9 * (owner.mounted ? 2 : 1), dt, V.MELEE * 0.7 + tgt.radius);
      else { p.yaw = V.yawTo(p.pos, tgt.pos); if (T >= p.swingAt) { p.swingAt = T + 1.6; p.attackT = T; C.dmg(p, tgt, C.wd(p, 1), 'physical', {}); } }
      return;
    }
    const follow = new THREE.Vector3(owner.pos.x - Math.sin(owner.yaw + 0.8) * 2.2, 0, owner.pos.z - Math.cos(owner.yaw + 0.8) * 2.2);
    if (V.d2(p.pos, follow) > 1.2) moveToward(p, follow, Math.max(7, owner.speed() * 1.05), dt, 0.6);
  };

  // ───────────── Сценарии боссов ─────────────
  C.SCRIPTS = {
    skarr: {
      reset: (m) => { m.sc = {}; if (!m.dead) C.clearAdds(m); },
      update: (m) => {
        m.sc = m.sc || {};
        if (!m.sc.adds && m.hp / m.maxHp < 0.5) {
          m.sc.adds = true;
          V.UI.alert('Скарр: «Ко мне, псы! Рвите его!»');
          for (let i = 0; i < 2; i++) { const ang = V.rand(0, Math.PI * 2); C.addSpawn(m, 'bandit', m.pos.x + Math.cos(ang) * 14, m.pos.z + Math.sin(ang) * 14, 5); }
        }
      },
    },
    rotroot: {
      reset: (m) => { m.sc = {}; if (!m.dead) C.clearAdds(m); },
      update: (m) => {
        m.sc = m.sc || {};
        for (const th of [0.6, 0.3]) {
          if (!m.sc['s' + th] && m.hp / m.maxHp < th) {
            m.sc['s' + th] = true;
            V.UI.alert('Гнилокорень пробуждает гнилые ростки!');
            for (let i = 0; i < 3; i++) C.addSpawn(m, 'sapling', m.pos.x + V.rand(-7, 7), m.pos.z + V.rand(-7, 7), 9);
          }
        }
      },
    },
    grum: {
      reset: (m) => { m.sc = {}; m.dmgMult = 1; m.atkMult = 1; },
      update: (m) => {
        m.sc = m.sc || {};
        if (!m.sc.enr && m.hp / m.maxHp < 0.3) {
          m.sc.enr = true; m.dmgMult = 1.4; m.atkMult = 1.3;
          V.UI.alert('Надсмотрщик Грюм впадает в ярость!');
          V.FX.ring(m.pos, 0xff2222, 8);
        }
      },
    },
    varrhem: {
      reset: (m) => { m.sc = {}; m.dmgMult = 1; m.atkMult = 1; C.clearAdds(m); for (const u of V.units.slice()) if (u.def === V.MOBS.crystal_shard) C.despawn(u); },
      // осколки без хозяина бесполезны и держали бы игрока в бою — разбиваются вместе с ним
      death: (m) => { C.clearAdds(m); },
      update: (m, dt) => {
        const T = V.T;
        const sc = m.sc = m.sc || { volleyAt: T + 6 };
        if (!sc.volleyAt) sc.volleyAt = T + 6;
        const hpk = m.hp / m.maxHp;
        if (!sc.p1) { sc.p1 = true; V.UI.alert('Варрхем: «Ещё одна искра для моего голода...»'); V.Audio.music('boss'); }
        // фаза 2: осколки
        if (!sc.p2 && hpk < 0.65) {
          sc.p2 = true;
          V.UI.alert('Варрхем призывает пульсирующие осколки! Разбейте их!');
          sc.shards = [];
          for (let i = 0; i < 3; i++) {
            const a = i / 3 * Math.PI * 2 + 0.5;
            const s = C.addSpawn(m, 'crystal_shard', m.home.x + Math.cos(a) * 11, m.home.z + Math.sin(a) * 11, 14);
            if (s) sc.shards.push(s);
          }
        }
        if (sc.shards) {
          const alive = sc.shards.filter((s) => !s.dead).length;
          m.dmgMult = (sc.p3 ? 1.25 : 1) + alive * 0.15;
          if (alive > 0 && T > (sc.shardTick || 0)) { sc.shardTick = T + 3; C.heal(m, m, m.maxHp * 0.006 * alive, { quiet: true }); }
        }
        // фаза 3: неистовство
        if (!sc.p3 && hpk < 0.3) {
          sc.p3 = true; m.atkMult = 1.4;
          V.UI.alert('Варрхем: «Я ПОЖРУ ВСЁ!» — он впадает в неистовство!');
          V.FX.ring(m.pos, 0xb45cff, 12); V.Game.shake(0.6);
        }
        // кристальный залп
        if (T >= sc.volleyAt && m.target) {
          sc.volleyAt = T + (sc.p3 ? 7 : 9.5);
          const n = sc.p3 ? 5 : 3;
          for (let i = 0; i < n; i++) {
            const t = m.target.pos;
            const p = new THREE.Vector3(t.x + (i ? V.rand(-6, 6) : 0), 0, t.z + (i ? V.rand(-6, 6) : 0));
            C.tele({ owner: m, at: p, radius: 3.6, time: 2.0, color: 0xb45cff, label: 'Кристальный залп', fn: (list) => {
              V.FX.burst(p, 0xd28cff, 1.5); V.Audio.sfx('explode');
              for (const x of list) C.dmg(m, x, C.mobHit(m) * 1.3, 'arcane', { ab: 'Кристальный залп' });
            } });
          }
        }
      },
    },
  };

  // ───────────── Создание мобов ─────────────
  C.makeMob = function (type, x, z, level) {
    const d = V.MOBS[type];
    const L = level || V.randi(d.lvl[0], d.lvl[1]);
    const modelOpts = { color: d.color, glow: d.glow, scale: d.scale || 1, look: d.look };
    const u = new Unit({ name: d.name, kind: 'mob', faction: d.faction || 'hostile', level: L, x, z, model: d.model, modelOpts, def: d, elite: d.elite, boss: d.boss, rare: d.rare });
    u.type = type;
    u.radius = 0.6 * (d.scale || 1) * (d.model === 'golem' ? 1.4 : 1);
    u.maxHp = Math.max(5, Math.round((40 + 22 * L) * (d.hp || 1) * (d.elite ? 2.8 : 1) * (d.boss ? 11 : 1)));
    u.hp = u.maxHp;
    u.st = { armor: L * 12 * (d.type === 'crystal' ? 1.4 : 1), crit: 5, dodge: 0 };
    u.baseSpeed = d.speed || 6;
    u.yaw = Math.random() * Math.PI * 2;
    if (d.script) u.script = C.SCRIPTS[d.script];
    V.units.push(u);
    return u;
  };
})(window.V);
