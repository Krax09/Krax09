// Вельмора — игровые данные: классы, способности, таланты, предметы, мобы, NPC, квесты.
'use strict';
(function (V) {
  const C = () => V.Combat; // боевой модуль подключается позже

  V.LEVEL_CAP = 15;
  V.xpNeed = (L) => Math.round(180 + L * 110 + L * L * 6);
  V.GCD = 1.2;
  V.MELEE = 3.0;

  V.RARITY = [
    { name: 'Обычный', color: '#e8e8e8', mult: 1.0 },
    { name: 'Необычный', color: '#3ee83e', mult: 1.12 },
    { name: 'Редкий', color: '#3d8bff', mult: 1.26 },
    { name: 'Эпический', color: '#b45cff', mult: 1.42 },
    { name: 'Легендарный', color: '#ff9a2e', mult: 1.65 },
  ];
  V.JUNK_COLOR = '#9a9a9a';

  V.STAT_NAMES = { str: 'Сила', agi: 'Ловкость', int: 'Интеллект', sta: 'Выносливость', armor: 'Броня', crit: 'Крит. удар', haste: 'Скорость' };

  // ───────────────────────── КЛАССЫ ─────────────────────────
  V.CLASSES = {
    vanguard: {
      id: 'vanguard', name: 'Страж', role: 'Танк / ближний бой', icon: '🛡️', color: '#c9883a',
      desc: 'Закованный в сталь защитник. Копит Ярость в бою, держит удары и бьёт щитом. Самый живучий класс.',
      res: 'rage', resName: 'Ярость', resColor: '#d33b2c', main: 'str',
      base: { str: 12, agi: 8, int: 5, sta: 13 }, grow: { str: 3, agi: 1.4, int: 0.8, sta: 3.3 },
      hpMult: 1.12, armorMult: 2.0, threat: 2.2, weapon: 'sword', ranged: false,
      abilities: ['v_bash', 'v_slash', 'v_charge', 'v_thunder', 'v_bastion', 'v_rally', 'v_execute', 'v_whirl'],
    },
    arcanist: {
      id: 'arcanist', name: 'Арканист', role: 'Маг / дальний бой', icon: '🔥', color: '#5aa8ff',
      desc: 'Повелитель огня, льда и эфира. Мощные заклинания с дистанции, но хрупкое тело — держите врагов на расстоянии.',
      res: 'mana', resName: 'Мана', resColor: '#2f6fe0', main: 'int',
      base: { str: 5, agi: 6, int: 14, sta: 9 }, grow: { str: 0.8, agi: 0.9, int: 3.3, sta: 2.6 },
      hpMult: 1.0, armorMult: 0.6, threat: 1, weapon: 'staff', ranged: false, caster: true,
      abilities: ['a_firebolt', 'a_frost', 'a_counter', 'a_nova', 'a_blink', 'a_barrier', 'a_meteor', 'a_beam'],
    },
    ranger: {
      id: 'ranger', name: 'Следопыт', role: 'Стрелок / питомец', icon: '🏹', color: '#7fc24a',
      desc: 'Лучник с верной рысью-спутницей. Рысь отвлекает врагов, а вы осыпаете их стрелами. Ресурс — Концентрация.',
      res: 'focus', resName: 'Концентрация', resColor: '#e0a02f', main: 'agi',
      base: { str: 7, agi: 13, int: 6, sta: 10 }, grow: { str: 1, agi: 3.1, int: 0.8, sta: 2.8 },
      hpMult: 1.0, armorMult: 1.2, threat: 1, weapon: 'bow', ranged: true, pet: true,
      abilities: ['r_aimed', 'r_steady', 'r_venom', 'r_disengage', 'r_concuss', 'r_mend', 'r_volley', 'r_rapid'],
    },
    shadowblade: {
      id: 'shadowblade', name: 'Теневой клинок', role: 'Убийца / ближний бой', icon: '🗡️', color: '#b08cff',
      desc: 'Быстрый убийца с парными кинжалами. Копит приёмы серии и добивает мощными завершающими ударами.',
      res: 'energy', resName: 'Энергия', resColor: '#e8d33a', main: 'agi',
      base: { str: 8, agi: 13, int: 5, sta: 10 }, grow: { str: 1.2, agi: 3.2, int: 0.7, sta: 2.7 },
      hpMult: 1.08, armorMult: 1.35, threat: 1, weapon: 'daggers', ranged: false, combo: true,
      abilities: ['s_stab', 's_evis', 's_kick', 's_toxin', 's_step', 's_drain', 's_fan', 's_sever'],
    },
  };

  V.WEAPON_SPEED = { sword: 2.4, staff: 3.0, bow: 2.6, daggers: 1.8, claw: 1.6 };

  // ───────────────────────── СПОСОБНОСТИ ─────────────────────────
  // run(u, t) — эффект; tick(u, t, i) — тик потокового заклинания; check(u, t) → строка ошибки или null
  const A = {};
  V.ABILITIES = A;
  const wd = (u, m) => C().wd(u, m);
  const sp = (u, m) => C().spell(u, m);
  const est = (u, kind, m) => Math.round(kind === 'wd' ? C().wdAvg(u, m) : C().spellAvg(u, m));
  // Формулы урона: f(u, avg) — один источник чисел и для эффекта (avg = false, со случайным разбросом),
  // и для подсказки (avg = true, среднее значение без крита и брони).
  const W = (u, m, avg) => (avg ? C().wdAvg(u, m) : C().wd(u, m));
  const N = (id, u, x) => Math.round(A[id].f(u, true, x));
  const rg = (u, n) => Math.round(n * (u.resType === 'rage' ? 1 + (u.st.rageGen || 0) : 1)); // ярость с учётом талантов

  // ── Страж ──
  A.v_bash = { name: 'Удар щитом', icon: '🛡️', lvl: 1, cd: 6, gain: 15, range: 'melee', target: 'enemy', school: 'physical',
    f: (u, avg) => W(u, 0.9, avg) + u.level * 1.5,
    desc: (u) => `Бьёт щитом на ${N('v_bash', u)} ед. урона, прерывает заклинание цели (3 с) и даёт ${rg(u, 15)} Ярости.`,
    run: (u, t) => { C().dmg(u, t, A.v_bash.f(u), 'physical', { ab: 'Удар щитом' }); C().interrupt(t, u, 3); V.FX.hit(t, 0xffd27a); V.Audio.sfx('shield'); } };
  A.v_slash = { name: 'Рассечение', icon: '⚔️', lvl: 1, cost: 30, range: 'melee', target: 'enemy', school: 'physical',
    f: (u, avg) => W(u, 1.8, avg) + u.level * 2,
    desc: (u) => `Мощный удар клинком: ${N('v_slash', u)} ед. урона.`,
    run: (u, t) => { C().dmg(u, t, A.v_slash.f(u), 'physical', { ab: 'Рассечение' }); V.FX.slash(u, 0xffffff); V.Audio.sfx('slash'); } };
  A.v_charge = { name: 'Рывок', icon: '💨', lvl: 2, cd: 15, gain: 20, range: 25, minRange: 6, target: 'enemy', school: 'physical',
    cdf: (u) => (u.tal('chargeCd') ? 8 : 15),
    desc: (u) => `Бросается к цели (6–25 м), оглушает её на 1,5 с и даёт ${rg(u, 20)} Ярости.`,
    run: (u, t) => { C().dashTo(u, t, 0.28); C().stun(t, u, 1.5); V.Audio.sfx('charge'); } };
  A.v_thunder = { name: 'Громовой раскат', icon: '⚡', lvl: 4, cd: 8, cost: 20, range: 0, target: 'none', school: 'physical',
    f: (u, avg) => W(u, 0.8, avg) + u.level * 2,
    desc: (u) => `Удар по земле: ${N('v_thunder', u)} ед. урона всем врагам в радиусе 8 м и замедление на 30% (6 с).`,
    run: (u) => {
      V.FX.ring(u.pos, 0xffe680, 8); V.Audio.sfx('thunder'); V.Game.shake(0.25);
      for (const e of C().enemiesNear(u, u.pos, 8)) {
        C().dmg(u, e, A.v_thunder.f(u), 'physical', { ab: 'Громовой раскат', threatMul: 1.6 });
        C().aura(e, u, { id: 'thunder_slow', name: 'Громовой раскат', icon: '⚡', dur: 6, debuff: true, mods: { speed: -0.3 } });
      }
    } };
  A.v_bastion = { name: 'Бастион', icon: '🏰', lvl: 6, cd: 45, offGcd: true, range: 0, target: 'self',
    cdf: (u) => (u.tal('ironWill') ? 35 : 45),
    desc: (u) => `Получаемый урон снижен на ${u.tal('ironWill') ? 55 : 40}% на 8 с. Не тратит общее время восстановления.`,
    run: (u) => { C().aura(u, u, { id: 'bastion', name: 'Бастион', icon: '🏰', dur: 8, mods: { dmgTaken: u.tal('ironWill') ? -0.55 : -0.4 } }); V.FX.ring(u.pos, 0x9fd4ff, 3); V.Audio.sfx('buff'); } };
  A.v_rally = { name: 'Неукротимость', icon: '❤️', lvl: 8, cd: 30, cost: 25, range: 0, target: 'self',
    desc: (u) => `Восстанавливает ${u.tal('unbending') ? 45 : 30}% здоровья за 6 с.`,
    run: (u) => {
      const total = u.maxHp * (u.tal('unbending') ? 0.45 : 0.3);
      C().aura(u, u, { id: 'rally', name: 'Неукротимость', icon: '❤️', dur: 6, tick: { every: 1, fn: (x) => C().heal(u, x, total / 6, { ab: 'Неукротимость' }) } });
      V.Audio.sfx('heal');
    } };
  A.v_execute = { name: 'Казнь', icon: '🪓', lvl: 10, cost: 40, range: 'melee', target: 'enemy', school: 'physical',
    check: (u, t) => (t && t.hp / t.maxHp <= (u.tal('executioner') ? 0.35 : 0.25) ? null : 'Цель должна быть ослаблена'),
    f: (u, avg) => W(u, 3.5, avg) + u.level * 4,
    desc: (u) => `Добивает раненого врага (здоровье ниже ${u.tal('executioner') ? 35 : 25}%): ${N('v_execute', u)} ед. урона.`,
    run: (u, t) => { C().dmg(u, t, A.v_execute.f(u), 'physical', { ab: 'Казнь' }); V.FX.slash(u, 0xff5544); V.Audio.sfx('heavy'); V.Game.shake(0.2); } };
  A.v_whirl = { name: 'Стальной вихрь', icon: '🌪️', lvl: 12, cd: 40, channel: 3, ticks: 6, range: 0, target: 'none', school: 'physical', moveable: true,
    cdf: (u) => (u.tal('steelStorm') ? 25 : 40),
    desc: (u) => `Вращается 3 с, нанося ${est(u, 'wd', 0.6)} ед. урона всем врагам рядом каждые 0,5 с. Можно двигаться.`,
    tick: (u) => {
      V.FX.ring(u.pos, 0xdddddd, 7); V.Audio.sfx('slash');
      for (const e of C().enemiesNear(u, u.pos, 7.5)) C().dmg(u, e, wd(u, 0.6), 'physical', { ab: 'Стальной вихрь' });
    } };

  // ── Арканист ──
  A.a_firebolt = { name: 'Огненная стрела', icon: '🔥', lvl: 1, cast: 1.8, costPct: 0.06, range: 30, target: 'enemy', school: 'fire',
    castf: (u) => (u.tal('endlessFlame') ? 1.4 : 1.8),
    desc: (u) => `Метает огненную стрелу: ${est(u, 'sp', u.tal('flameHeart') ? 1.15 : 1)} ед. урона огнём.` + (u.tal('ignite') ? ` Крит поджигает цель: ещё ${est(u, 'sp', 0.35)} ед. за 4 с.` : ''),
    run: (u, t) => C().proj(u, t, 0xff7a2a, 26, () => {
      const crit = C().dmg(u, t, sp(u, u.tal('flameHeart') ? 1.15 : 1), 'fire', { ab: 'Огненная стрела' });
      if (crit && u.tal('ignite')) C().dot(t, u, 'ignite', 'Возгорание', '🔥', 4, 4, sp(u, 0.35), 'fire');
      V.FX.burst(t.pos, 0xff7a2a, 1.2);
    }, 'fire') };
  A.a_frost = { name: 'Морозная хватка', icon: '❄️', lvl: 1, cast: 1.4, costPct: 0.05, range: 30, target: 'enemy', school: 'frost',
    desc: (u) => `Ледяной снаряд: ${est(u, 'sp', 0.7)} ед. урона и замедление на 40% (5 с).`,
    run: (u, t) => C().proj(u, t, 0x8fe6ff, 24, () => {
      C().dmg(u, t, sp(u, 0.7), 'frost', { ab: 'Морозная хватка' });
      C().aura(t, u, { id: 'chill', name: 'Озноб', icon: '❄️', dur: 5, debuff: true, mods: { speed: -0.4 } });
      V.FX.burst(t.pos, 0x8fe6ff, 1);
    }, 'frost') };
  A.a_counter = { name: 'Разрыв чар', icon: '✋', lvl: 2, cd: 20, offGcd: true, range: 30, target: 'enemy', school: 'arcane',
    desc: (u) => `Мгновенно прерывает заклинание врага, не даёт колдовать 4 с и наносит ${est(u, 'sp', 0.2)} ед. урона.`,
    run: (u, t) => { C().interrupt(t, u, 4, true); C().dmg(u, t, sp(u, 0.2), 'arcane', { ab: 'Разрыв чар' }); V.FX.burst(t.pos, 0xd28cff, 1); V.Audio.sfx('arcane'); } };
  A.a_nova = { name: 'Ледяной импульс', icon: '💠', lvl: 4, cd: 15, costPct: 0.07, range: 0, target: 'none', school: 'frost',
    desc: (u) => `Волна холода: ${est(u, 'sp', 0.5)} ед. урона врагам в радиусе 10 м и сковывание на 4 с. Сильный удар (больше 15% здоровья цели) снимает сковывание.`,
    run: (u) => {
      V.FX.ring(u.pos, 0xaef3ff, 10); V.Audio.sfx('frost');
      for (const e of C().enemiesNear(u, u.pos, 10)) {
        C().dmg(u, e, sp(u, 0.5), 'frost', { ab: 'Ледяной импульс' });
        C().aura(e, u, { id: 'frozen', name: 'Скованность', icon: '💠', dur: 4, debuff: true, root: true, breakOnDmg: 0.15 });
      }
    } };
  A.a_blink = { name: 'Скачок', icon: '✨', lvl: 6, cd: 15, offGcd: true, costPct: 0.03, range: 0, target: 'self',
    desc: () => 'Телепортируется на 14 м вперёд и снимает замедления и оковы.',
    run: (u) => { V.FX.burst(u.pos, 0xd28cff, 1.5); C().blink(u, 14); C().cleanse(u); V.FX.burst(u.pos, 0xd28cff, 1.5); V.Audio.sfx('blink'); } };
  A.a_barrier = { name: 'Эфирный щит', icon: '🔮', lvl: 8, cd: 25, costPct: 0.08, range: 0, target: 'self',
    desc: (u) => `Щит поглощает ${Math.round(u.maxHp * (u.tal('unbreakable') ? 0.45 : 0.3))} ед. урона (${u.tal('unbreakable') ? 45 : 30}% здоровья) на 15 с.`,
    run: (u) => { C().aura(u, u, { id: 'barrier', name: 'Эфирный щит', icon: '🔮', dur: 15, absorb: u.maxHp * (u.tal('unbreakable') ? 0.45 : 0.3) }); V.Audio.sfx('buff'); } };
  A.a_meteor = { name: 'Метеор', icon: '☄️', lvl: 10, cd: 20, costPct: 0.1, range: 30, target: 'enemy', school: 'fire',
    cdf: (u) => (u.tal('overcharge') ? 12 : 20),
    desc: (u) => `Вызывает метеор: через 1,2 с ${est(u, 'sp', 2.4)} ед. урона в радиусе 7 м и горение — ещё ${est(u, 'sp', 0.6)} ед. за 6 с.`,
    run: (u, t) => {
      const p = t.pos.clone();
      V.FX.meteor(p);
      V.Game.later(1.2, () => {
        V.FX.ring(p, 0xff6a1a, 7); V.FX.burst(p, 0xff6a1a, 3); V.Audio.sfx('explode'); V.Game.shake(0.3);
        for (const e of C().enemiesNear(u, p, 7)) {
          C().dmg(u, e, sp(u, 2.4), 'fire', { ab: 'Метеор' });
          C().dot(e, u, 'meteor_burn', 'Горение', '☄️', 6, 3, sp(u, 0.6), 'fire');
        }
      });
    } };
  A.a_beam = { name: 'Поток эфира', icon: '🌀', lvl: 12, cd: 12, costPct: 0.09, channel: 3, ticks: 6, range: 30, target: 'enemy', school: 'arcane',
    desc: (u) => `Поток чистого эфира 3 с: ${est(u, 'sp', 0.48)} ед. урона каждые 0,5 с.`,
    tick: (u, t) => { if (!t || t.dead) return; C().dmg(u, t, sp(u, 0.48), 'arcane', { ab: 'Поток эфира' }); V.FX.beam(u, t, 0xd28cff); } };

  // ── Следопыт ──
  A.r_aimed = { name: 'Меткий выстрел', icon: '🎯', lvl: 1, cost: 25, range: 30, target: 'enemy', school: 'physical',
    f: (u, avg) => (W(u, 1.4, avg) + u.level * 1.5) * (u.tal('sniper') ? 1.3 : 1),
    desc: (u) => `Точный выстрел: ${N('r_aimed', u)} ед. урона.`,
    run: (u, t) => C().proj(u, t, 0xfff2b0, 40, () => C().dmg(u, t, A.r_aimed.f(u), 'physical', { ab: 'Меткий выстрел' }), 'arrow') };
  A.r_steady = { name: 'Ровный выстрел', icon: '🏹', lvl: 1, cast: 1.5, gain: 15, range: 30, target: 'enemy', school: 'physical',
    desc: (u) => `Выстрел с прицеливанием: ${est(u, 'wd', 0.9)} ед. урона и 15 Концентрации.`,
    run: (u, t) => C().proj(u, t, 0xfff2b0, 40, () => C().dmg(u, t, wd(u, 0.9), 'physical', { ab: 'Ровный выстрел' }), 'arrow') };
  A.r_venom = { name: 'Ядовитая стрела', icon: '🐍', lvl: 2, cost: 15, range: 30, target: 'enemy', school: 'nature',
    desc: (u) => `Отравляет цель: ${est(u, 'wd', u.tal('deadlyVenom') ? 3.1 : 2.2)} ед. урона ядом за 12 с.`,
    run: (u, t) => C().proj(u, t, 0x7cff5a, 40, () => C().dot(t, u, 'venom', 'Ядовитая стрела', '🐍', 12, 4, C().wdAvg(u, u.tal('deadlyVenom') ? 3.1 : 2.2), 'nature'), 'arrow') };
  A.r_disengage = { name: 'Отскок', icon: '🦘', lvl: 4, cd: 18, offGcd: true, range: 0, target: 'self',
    desc: () => 'Отпрыгивает на 12 м назад, разрывая дистанцию.',
    run: (u) => { C().leap(u, -12); V.Audio.sfx('jump'); } };
  A.r_concuss = { name: 'Оглушающий выстрел', icon: '💫', lvl: 6, cd: 18, offGcd: true, range: 30, target: 'enemy', school: 'physical',
    desc: (u) => `Прерывает заклинание цели (3 с), наносит ${est(u, 'wd', 0.4)} ед. урона и замедляет её на 50% (4 с).`,
    run: (u, t) => { C().interrupt(t, u, 3); C().dmg(u, t, wd(u, 0.4), 'physical', { ab: 'Оглушающий выстрел' }); C().aura(t, u, { id: 'concuss', name: 'Оглушающий выстрел', icon: '💫', dur: 4, debuff: true, mods: { speed: -0.5 } }); V.FX.burst(t.pos, 0xffffaa, 1); } };
  A.r_mend = { name: 'Целебный бальзам', icon: '🌿', lvl: 8, cd: 20, cost: 30, range: 0, target: 'self',
    desc: (u) => `Лечит вас на ${u.tal('secondWind') ? 40 : 25}% здоровья за 8 с, рысь — на 40%.`,
    run: (u) => {
      const tot = u.maxHp * (u.tal('secondWind') ? 0.4 : 0.25);
      C().aura(u, u, { id: 'mend', name: 'Целебный бальзам', icon: '🌿', dur: 8, tick: { every: 1, fn: (x) => C().heal(u, x, tot / 8, { ab: 'Бальзам' }) } });
      if (u.pet && !u.pet.dead) { const p = u.pet; C().aura(p, u, { id: 'mend', name: 'Целебный бальзам', icon: '🌿', dur: 8, tick: { every: 1, fn: (x) => C().heal(u, x, p.maxHp * 0.05, { quiet: true }) } }); }
      V.Audio.sfx('heal');
    } };
  A.r_volley = { name: 'Град стрел', icon: '🌧️', lvl: 10, cd: 12, cost: 40, range: 30, target: 'enemy', school: 'physical',
    desc: (u) => `Ливень стрел в радиусе 8 м вокруг цели: ${u.tal('deathRain') ? 5 : 3} волны по ${est(u, 'wd', 0.7)} ед. урона.`,
    run: (u, t) => {
      const p = t.pos.clone(); const n = u.tal('deathRain') ? 5 : 3;
      for (let i = 0; i < n; i++) V.Game.later(0.3 + i * 0.6, () => {
        V.FX.arrowRain(p, 8); V.Audio.sfx('arrow');
        for (const e of C().enemiesNear(u, p, 8)) C().dmg(u, e, wd(u, 0.7), 'physical', { ab: 'Град стрел' });
      });
    } };
  A.r_rapid = { name: 'Шквальная стрельба', icon: '⚡', lvl: 12, cd: 20, channel: 2.5, ticks: 5, range: 30, target: 'enemy', school: 'physical',
    desc: (u) => `Пять быстрых выстрелов за 2,5 с, по ${est(u, 'wd', 0.75)} ед. урона.`,
    tick: (u, t) => { if (!t || t.dead) return; C().proj(u, t, 0xfff2b0, 50, () => C().dmg(u, t, wd(u, 0.75), 'physical', { ab: 'Шквальная стрельба' }), 'arrow'); } };

  // ── Теневой клинок ──
  A.s_stab = { name: 'Колющий удар', icon: '🗡️', lvl: 1, cost: 40, range: 'melee', target: 'enemy', school: 'physical', combo: 1,
    f: (u, avg) => W(u, 1.1, avg) + u.level * 1.5,
    desc: (u) => `Удар кинжалом: ${N('s_stab', u)} ед. урона. +1 приём серии.`,
    run: (u, t) => { C().dmg(u, t, A.s_stab.f(u), 'physical', { ab: 'Колющий удар' }); C().addCombo(u, 1); V.FX.slash(u, 0xccbbff); V.Audio.sfx('stab'); } };
  A.s_evis = { name: 'Потрошение', icon: '💀', lvl: 1, cost: 35, range: 'melee', target: 'enemy', school: 'physical', finisher: true,
    check: (u) => (u.combo > 0 ? null : 'Нужны приёмы серии'),
    f: (u, avg, cp) => ((5 + u.level * 3 + C().ap(u) * 0.15) * cp + W(u, 0.5, avg)) * (u.tal('lethal') ? 1.2 : 1),
    desc: (u) => `Завершающий удар: урон растёт с каждым приёмом серии (${N('s_evis', u, 1)} при 1, ${N('s_evis', u, 5)} при 5).`,
    run: (u, t) => {
      const cp = u.combo; u.combo = 0;
      C().dmg(u, t, A.s_evis.f(u, false, cp), 'physical', { ab: 'Потрошение' }); V.FX.slash(u, 0xff4466); V.Audio.sfx('heavy');
    } };
  A.s_kick = { name: 'Удар рукоятью', icon: '👊', lvl: 2, cd: 12, cost: 15, offGcd: true, range: 'melee', target: 'enemy', school: 'physical',
    desc: (u) => `Прерывает заклинание цели, блокирует его на 4 с и наносит ${est(u, 'wd', 0.3)} ед. урона.`,
    run: (u, t) => { C().interrupt(t, u, 4); C().dmg(u, t, wd(u, 0.3), 'physical', { ab: 'Удар рукоятью' }); V.Audio.sfx('shield'); } };
  A.s_toxin = { name: 'Ядовитый порез', icon: '🧪', lvl: 4, cost: 30, range: 'melee', target: 'enemy', school: 'nature', combo: 1,
    desc: (u) => `Отравленный порез: ${est(u, 'wd', u.tal('poisonMaster') ? 3 : 2)} ед. урона ядом за 12 с. +1 приём серии.`,
    run: (u, t) => { C().dot(t, u, 'toxin', 'Ядовитый порез', '🧪', 12, 4, C().wdAvg(u, u.tal('poisonMaster') ? 3 : 2), 'nature'); C().addCombo(u, 1); V.FX.slash(u, 0x7cff5a); V.Audio.sfx('stab'); } };
  A.s_step = { name: 'Шаг в тень', icon: '👤', lvl: 6, cd: 20, range: 25, target: 'enemy', school: 'shadow', offGcd: true,
    cdf: (u) => (u.tal('shadowDance') ? 8 : 20),
    desc: () => 'Мгновенно переносится за спину врага и получает +30% к скорости бега на 3 с.',
    run: (u, t) => { V.FX.burst(u.pos, 0x6a3aa8, 1.2); C().stepBehind(u, t); C().aura(u, u, { id: 'shadowstep', name: 'Шаг в тень', icon: '👤', dur: 3, mods: { speed: 0.3 } }); V.FX.burst(u.pos, 0x6a3aa8, 1.2); V.Audio.sfx('blink'); } };
  A.s_drain = { name: 'Глоток тьмы', icon: '🦇', lvl: 8, cd: 30, cost: 25, range: 'melee', target: 'enemy', school: 'shadow',
    desc: (u) => `Удар тьмой на ${est(u, 'wd', 1)} ед. урона; лечит вас на ${u.tal('shadowWard') ? 40 : 25}% здоровья.`,
    run: (u, t) => { C().dmg(u, t, wd(u, 1), 'shadow', { ab: 'Глоток тьмы' }); C().heal(u, u, u.maxHp * (u.tal('shadowWard') ? 0.4 : 0.25), { ab: 'Глоток тьмы' }); V.FX.beam(t, u, 0x8a3aff); V.Audio.sfx('heal'); } };
  A.s_fan = { name: 'Веер клинков', icon: '🌀', lvl: 10, cost: 40, range: 0, target: 'none', school: 'physical', combo: 1,
    desc: (u) => `Метает клинки во всех врагов в радиусе 8 м: ${est(u, 'wd', 0.8)} ед. урона. +${u.tal('fanOfDeath') ? 3 : 1} приём серии.`,
    run: (u) => {
      V.FX.ring(u.pos, 0xccbbff, 8); V.Audio.sfx('slash');
      let hit = false;
      for (const e of C().enemiesNear(u, u.pos, 8)) { C().dmg(u, e, wd(u, 0.8), 'physical', { ab: 'Веер клинков' }); hit = true; }
      if (hit) C().addCombo(u, u.tal('fanOfDeath') ? 3 : 1);
    } };
  A.s_sever = { name: 'Подсечка', icon: '🦶', lvl: 12, cd: 20, cost: 25, range: 'melee', target: 'enemy', school: 'physical', finisher: true,
    check: (u) => (u.combo > 0 ? null : 'Нужны приёмы серии'),
    desc: (u) => `Завершающий приём: оглушает цель на 1 с за каждый приём серии и наносит ${est(u, 'wd', 0.5)} ед. урона.`,
    run: (u, t) => { const cp = u.combo; u.combo = 0; C().stun(t, u, cp); C().dmg(u, t, wd(u, 0.5), 'physical', { ab: 'Подсечка' }); V.Audio.sfx('heavy'); } };

  // ── Общие (зелья и пр.) ──
  A.mount = { name: 'Скакун', icon: '🐎', lvl: 1, cast: 1.5, range: 0, target: 'self', gcd: true,
    desc: () => 'Призывает горного скакуна: скорость передвижения +100%. Спешивание — при атаке.',
    check: (u) => (u.inCombat ? 'Нельзя в бою' : (V.World.inDungeon(u.pos) ? 'Здесь нельзя' : null)),
    run: (u) => V.Game.setMounted(true) };
  A.recall = { name: 'Свиток возвращения', icon: '📜', lvl: 1, cast: 6, range: 0, target: 'self',
    check: (u) => (u.inCombat ? 'Нельзя в бою' : null),
    run: () => V.Game.recall() };
  A.gather = { name: 'Сбор', icon: '🌿', lvl: 1, cast: 1.6, range: 0, target: 'none', gcd: false,
    run: () => V.Game.finishGather() };

  // ── Способности мобов ──
  A.m_bleed = { name: 'Рваная рана', icon: '🩸', mob: true, cd: 10, range: 'melee', target: 'enemy',
    run: (u, t) => C().dot(t, u, 'bleed', 'Рваная рана', '🩸', 6, 3, C().mobHit(u) * 0.9, 'physical') };
  A.m_gore = { name: 'Таран', icon: '🐗', mob: true, cd: 12, range: 'melee', target: 'enemy',
    run: (u, t) => { C().dmg(u, t, C().mobHit(u) * 1.6, 'physical', { ab: 'Таран' }); V.Audio.sfx('heavy'); } };
  A.m_venom = { name: 'Паучий яд', icon: '🕷️', mob: true, cd: 9, range: 'melee', target: 'enemy',
    run: (u, t) => C().dot(t, u, 'spider_venom', 'Паучий яд', '🕷️', 8, 4, C().mobHit(u) * 1.2, 'nature') };
  A.m_web = { name: 'Паутина', icon: '🕸️', mob: true, cd: 14, cast: 1.0, range: 25, target: 'enemy', school: 'nature',
    run: (u, t) => { C().aura(t, u, { id: 'web', name: 'Паутина', icon: '🕸️', dur: 3, debuff: true, root: true }); V.FX.burst(t.pos, 0xffffff, 1); } };
  A.m_poisonNova = { name: 'Ядовитый выброс', icon: '☣️', mob: true, cd: 13, range: 0, target: 'none',
    run: (u) => C().tele({ owner: u, at: u.pos, radius: 8, time: 2.0, color: 0x66ff44, label: 'Ядовитый выброс', fn: (list) => { for (const x of list) C().dmg(u, x, C().mobHit(u) * 2.2, 'nature', { ab: 'Ядовитый выброс' }); V.FX.ring(u.pos, 0x66ff44, 8); } }) };
  A.m_fireball = { name: 'Огненный шар', icon: '🔥', mob: true, cd: 3.5, cast: 2.0, range: 28, target: 'enemy', school: 'fire', interruptible: true,
    run: (u, t) => C().proj(u, t, 0xff6a1a, 22, () => C().dmg(u, t, C().mobHit(u) * 1.7, 'fire', { ab: 'Огненный шар' }), 'fire') };
  A.m_whirl = { name: 'Кровавый вихрь', icon: '🌪️', mob: true, cd: 12, range: 0, target: 'none',
    run: (u) => C().tele({ owner: u, at: u.pos, radius: 7, time: 1.8, follow: true, color: 0xff3322, label: 'Кровавый вихрь', fn: (list) => { for (const x of list) C().dmg(u, x, C().mobHit(u) * 2.4, 'physical', { ab: 'Кровавый вихрь' }); V.FX.ring(u.pos, 0xff3322, 7); V.Audio.sfx('slash'); } }) };
  A.m_claw = { name: 'Трупный яд', icon: '🦴', mob: true, cd: 11, range: 'melee', target: 'enemy',
    run: (u, t) => C().dot(t, u, 'corpse_venom', 'Трупный яд', '🦴', 9, 3, C().mobHit(u) * 1.2, 'shadow') };
  A.m_rootSlam = { name: 'Хватка корней', icon: '🌳', mob: true, cd: 10, range: 30, target: 'enemy',
    run: (u, t) => { const p = t.pos.clone(); C().tele({ owner: u, at: p, radius: 5, time: 2.0, color: 0x9aff55, label: 'Хватка корней', fn: (list) => { for (const x of list) { C().dmg(u, x, C().mobHit(u) * 2.0, 'nature', { ab: 'Хватка корней' }); C().aura(x, u, { id: 'roots', name: 'Корни', icon: '🌳', dur: 2.5, debuff: true, root: true }); } V.FX.burst(p, 0x6a8a2a, 2); } }); } };
  A.m_slam = { name: 'Сокрушающий удар', icon: '💥', mob: true, cd: 9, range: 'melee', target: 'enemy',
    run: (u, t) => { u.yaw = V.yawTo(u.pos, t.pos); C().tele({ owner: u, at: u.pos, radius: 9, cone: Math.PI / 2.2, yaw: u.yaw, time: 1.5, color: 0xff5522, label: 'Сокрушающий удар', fn: (list) => { for (const x of list) C().dmg(u, x, C().mobHit(u) * 2.4, 'physical', { ab: 'Сокрушающий удар' }); V.Game.shake(0.3); V.Audio.sfx('thunder'); } }); } };
  A.m_frostbolt = { name: 'Ледяная игла', icon: '❄️', mob: true, cd: 3.5, cast: 2.0, range: 28, target: 'enemy', school: 'frost', interruptible: true,
    run: (u, t) => C().proj(u, t, 0x8fe6ff, 22, () => { C().dmg(u, t, C().mobHit(u) * 1.6, 'frost', { ab: 'Ледяная игла' }); C().aura(t, u, { id: 'm_chill', name: 'Озноб', icon: '❄️', dur: 4, debuff: true, mods: { speed: -0.35 } }); }, 'frost') };
  A.m_rock = { name: 'Бросок валуна', icon: '🪨', mob: true, cd: 8, range: 30, minRange: 6, target: 'enemy',
    run: (u, t) => { const p = t.pos.clone(); C().tele({ owner: u, at: p, radius: 4, time: 1.6, color: 0xff7733, label: 'Бросок валуна', fn: (list) => { for (const x of list) C().dmg(u, x, C().mobHit(u) * 2.2, 'physical', { ab: 'Бросок валуна' }); V.FX.burst(p, 0x9a8a7a, 2); V.Audio.sfx('explode'); } }); } };
  A.m_quake = { name: 'Землетрясение', icon: '🌋', mob: true, cd: 11, range: 0, target: 'none',
    run: (u) => C().tele({ owner: u, at: u.pos, radius: 10, time: 2.2, follow: true, color: 0xff4411, label: 'Землетрясение', fn: (list) => { for (const x of list) C().dmg(u, x, C().mobHit(u) * 2.1, 'physical', { ab: 'Землетрясение' }); V.FX.ring(u.pos, 0xaa7744, 10); V.Game.shake(0.5); V.Audio.sfx('thunder'); } }) };
  A.m_devour = { name: 'Пожирание', icon: '🕳️', mob: true, cd: 22, cast: 3.0, range: 0, target: 'none', school: 'shadow', interruptible: true,
    run: (u) => { C().heal(u, u, u.maxHp * 0.08, { ab: 'Пожирание' }); V.FX.ring(u.pos, 0x8a3aff, 12); V.UI.alert('Варрхем поглощает силу осколков!'); } };
  A.m_shot = { name: 'Выстрел', icon: '🏹', mob: true, cd: 5, range: 28, target: 'enemy',
    run: (u, t) => C().proj(u, t, 0xffeeaa, 36, () => C().dmg(u, t, C().mobHit(u) * 1.2, 'physical', { ab: 'Выстрел' }), 'arrow') };

  // ───────────────────────── ТАЛАНТЫ ─────────────────────────
  // Ярусы на 5, 10, 15 уровнях. mods — модификаторы характеристик, flag — особый эффект.
  V.TALENT_LEVELS = [5, 10, 15];
  V.TALENTS = {
    vanguard: [
      [{ id: 'thickSkin', name: 'Толстокожий', icon: '🐘', desc: '+10% к максимальному здоровью.', mods: { hpPct: 0.1 } },
        { id: 'furious', name: 'Неистовство', icon: '😤', desc: 'Генерация Ярости +25%.', mods: { rageGen: 0.25 } },
        { id: 'chargeCd', name: 'Стремительность', icon: '💨', desc: 'Перезарядка Рывка сокращена до 8 с.', flag: true }],
      [{ id: 'ironWill', name: 'Железная воля', icon: '🏰', desc: 'Бастион снижает урон на 55%, перезарядка 35 с.', flag: true },
        { id: 'bloodthirst', name: 'Кровожадность', icon: '🩸', desc: '6% нанесённого урона исцеляет вас.', mods: { lifesteal: 0.06 } },
        { id: 'crusher', name: 'Сокрушитель', icon: '🔨', desc: '+6% к вероятности крит. удара.', mods: { crit: 6 } }],
      [{ id: 'executioner', name: 'Палач', icon: '🪓', desc: 'Казнь доступна при здоровье цели ниже 35%.', flag: true },
        { id: 'unbending', name: 'Несгибаемый', icon: '❤️', desc: 'Неукротимость лечит 45% здоровья.', flag: true },
        { id: 'steelStorm', name: 'Буря стали', icon: '🌪️', desc: 'Перезарядка Стального вихря — 25 с.', flag: true }],
    ],
    arcanist: [
      [{ id: 'flameHeart', name: 'Пламенное сердце', icon: '🔥', desc: 'Огненная стрела наносит на 15% больше урона.', flag: true },
        { id: 'iceArmor', name: 'Ледяная броня', icon: '🧊', desc: '+40% к броне и −6% получаемого урона.', mods: { armorPct: 0.4, dmgTaken: -0.06 } },
        { id: 'quickMind', name: 'Быстрая мысль', icon: '⏩', desc: '+8% к скорости произнесения заклинаний.', mods: { haste: 8 } }],
      [{ id: 'aetherLeech', name: 'Пиявка эфира', icon: '🦠', desc: '8% нанесённого урона исцеляет вас.', mods: { lifesteal: 0.08 } },
        { id: 'overcharge', name: 'Сверхзаряд', icon: '☄️', desc: 'Перезарядка Метеора — 12 с.', flag: true },
        { id: 'manaSpring', name: 'Мана-родник', icon: '💧', desc: 'Восстановление маны +40%.', mods: { resRegen: 0.4 } }],
      [{ id: 'ignite', name: 'Возгорание', icon: '🔥', desc: 'Критический удар Огненной стрелы поджигает цель: ещё 35% её базового урона за 4 с.', flag: true },
        { id: 'unbreakable', name: 'Нерушимый щит', icon: '🔮', desc: 'Эфирный щит поглощает 45% здоровья.', flag: true },
        { id: 'endlessFlame', name: 'Пламя без конца', icon: '⚡', desc: 'Огненная стрела произносится 1,4 с.', flag: true }],
    ],
    ranger: [
      [{ id: 'keenEye', name: 'Зоркий глаз', icon: '👁️', desc: '+6% к вероятности крит. удара.', mods: { crit: 6 } },
        { id: 'loyalPet', name: 'Верный спутник', icon: '🐈', desc: 'Здоровье и урон рыси +35%.', mods: { petMult: 0.35 } },
        { id: 'lightStep', name: 'Лёгкий шаг', icon: '🍃', desc: '+12% к скорости бега.', mods: { speed: 0.12 } }],
      [{ id: 'focusFlow', name: 'Поток концентрации', icon: '🎐', desc: 'Восстановление Концентрации +35%.', mods: { resRegen: 0.35 } },
        { id: 'deadlyVenom', name: 'Смертельный яд', icon: '🐍', desc: 'Ядовитая стрела наносит на 40% больше урона.', flag: true },
        { id: 'secondWind', name: 'Второе дыхание', icon: '🌿', desc: 'Целебный бальзам лечит 40% здоровья.', flag: true }],
      [{ id: 'deathRain', name: 'Дождь смерти', icon: '🌧️', desc: 'Град стрел — 5 волн вместо 3.', flag: true },
        { id: 'beastBond', name: 'Связь со зверем', icon: '🔗', desc: '5% нанесённого урона исцеляет вас.', mods: { lifesteal: 0.05 } },
        { id: 'sniper', name: 'Снайпер', icon: '🎯', desc: 'Меткий выстрел наносит на 30% больше урона.', flag: true }],
    ],
    shadowblade: [
      [{ id: 'nimble', name: 'Расторопность', icon: '⚡', desc: 'Восстановление энергии +20%.', mods: { resRegen: 0.2 } },
        { id: 'evasion', name: 'Увёртливость', icon: '💨', desc: '+12% к шансу уклониться от физических атак.', mods: { dodge: 12 } },
        { id: 'sharpBlades', name: 'Острые клинки', icon: '🔪', desc: '+6% к вероятности крит. удара.', mods: { crit: 6 } }],
      [{ id: 'bloodsucker', name: 'Кровопийца', icon: '🦇', desc: '6% нанесённого урона исцеляет вас.', mods: { lifesteal: 0.06 } },
        { id: 'lethal', name: 'Смертельный приём', icon: '💀', desc: 'Потрошение наносит на 20% больше урона.', flag: true },
        { id: 'shadowWard', name: 'Тень-хранитель', icon: '🌑', desc: 'Глоток тьмы лечит 40% здоровья.', flag: true }],
      [{ id: 'poisonMaster', name: 'Мастер ядов', icon: '🧪', desc: 'Ядовитый порез наносит на 50% больше урона.', flag: true },
        { id: 'shadowDance', name: 'Танец теней', icon: '👤', desc: 'Перезарядка Шага в тень — 8 с.', flag: true },
        { id: 'fanOfDeath', name: 'Веер смерти', icon: '🌀', desc: 'Веер клинков даёт 3 приёма серии.', flag: true }],
    ],
  };

  // ───────────────────────── ПРЕДМЕТЫ ─────────────────────────
  V.SLOTS = ['weapon', 'head', 'chest', 'hands', 'legs', 'feet', 'ring', 'trinket'];
  V.SLOT_NAMES = { weapon: 'Оружие', head: 'Голова', chest: 'Грудь', hands: 'Кисти рук', legs: 'Ноги', feet: 'Ступни', ring: 'Палец', trinket: 'Аксессуар' };
  V.SLOT_ICONS = { weapon: '⚔️', head: '⛑️', chest: '🥋', hands: '🧤', legs: '👖', feet: '🥾', ring: '💍', trinket: '📿' };
  V.SLOT_BUDGET = { weapon: 1.0, head: 1.0, chest: 1.1, hands: 0.75, legs: 1.0, feet: 0.75, ring: 0.6, trinket: 0.65 };
  V.SLOT_ARMOR = { weapon: 0, head: 1.0, chest: 1.4, hands: 0.7, legs: 1.2, feet: 0.8, ring: 0, trinket: 0 };
  // существительные: [название, род m/f/n/p]
  V.ITEM_NOUNS = {
    head: [['Шлем', 'm'], ['Капюшон', 'm'], ['Венец', 'm']],
    chest: [['Кираса', 'f'], ['Кольчуга', 'f'], ['Мантия', 'f'], ['Куртка', 'f']],
    hands: [['Перчатки', 'p'], ['Рукавицы', 'p'], ['Наручи', 'p']],
    legs: [['Поножи', 'p'], ['Штаны', 'p']],
    feet: [['Сапоги', 'p'], ['Ботинки', 'p']],
    ring: [['Кольцо', 'n'], ['Перстень', 'm']],
    trinket: [['Амулет', 'm'], ['Талисман', 'm'], ['Оберег', 'm']],
    sword: [['Меч', 'm'], ['Клинок', 'm'], ['Палаш', 'm']],
    staff: [['Посох', 'm'], ['Жезл', 'm']],
    bow: [['Лук', 'm'], ['Самострел', 'm']],
    daggers: [['Кинжалы', 'p'], ['Парные клинки', 'p']],
  };
  // прилагательные по редкости: [м, ж, ср, мн]
  V.ITEM_ADJ = [
    [['Потёртый', 'Потёртая', 'Потёртое', 'Потёртые'], ['Простой', 'Простая', 'Простое', 'Простые'], ['Крепкий', 'Крепкая', 'Крепкое', 'Крепкие']],
    [['Закалённый', 'Закалённая', 'Закалённое', 'Закалённые'], ['Лесной', 'Лесная', 'Лесное', 'Лесные'], ['Охотничий', 'Охотничья', 'Охотничье', 'Охотничьи']],
    [['Рунический', 'Руническая', 'Руническое', 'Рунические'], ['Сияющий', 'Сияющая', 'Сияющее', 'Сияющие'], ['Гранёный', 'Гранёная', 'Гранёное', 'Гранёные']],
    [['Эфирный', 'Эфирная', 'Эфирное', 'Эфирные'], ['Осколочный', 'Осколочная', 'Осколочное', 'Осколочные'], ['Звёздный', 'Звёздная', 'Звёздное', 'Звёздные']],
    [['Предвечный', 'Предвечная', 'Предвечное', 'Предвечные']],
  ];
  V.ITEM_SUFFIX = { crit: ' точности', haste: ' бури', sta: ' медведя', main: ' мастера' };

  // Готовые расходуемые / квестовые / материалы
  V.ITEMS = {
    potion_minor: { name: 'Зелье малого исцеления', type: 'consumable', icon: '🧪', stack: 20, value: 3, price: 10, use: 'heal', amount: 0.3, cd: 30, desc: 'Мгновенно восстанавливает 30% здоровья.' },
    potion_major: { name: 'Великое зелье исцеления', type: 'consumable', icon: '❤️‍🔥', stack: 20, value: 8, price: 0, use: 'heal', amount: 0.55, cd: 30, desc: 'Мгновенно восстанавливает 55% здоровья.', rarity: 1 },
    elixir_res: { name: 'Эфирный эликсир', type: 'consumable', icon: '💠', stack: 20, value: 6, price: 0, use: 'res', amount: 0.6, cd: 30, desc: 'Восстанавливает 60% маны / концентрации / энергии.', rarity: 1 },
    bread: { name: 'Свежий хлеб', type: 'consumable', icon: '🍞', stack: 20, value: 1, price: 3, use: 'food', amount: 0.6, cd: 1, desc: 'Вне боя: восстанавливает 60% здоровья и ресурса за 10 с.' },
    scroll_return: { name: 'Свиток возвращения', type: 'consumable', icon: '📜', stack: 5, value: 5, price: 25, use: 'recall', cd: 120, desc: 'За 6 с переносит вас в Дубравный Брод. Нельзя в бою.' },
    boar_hide: { name: 'Кабанья шкура', type: 'quest', icon: '🟫', stack: 20, value: 0 },
    moonbloom: { name: 'Лунный цвет', type: 'material', icon: '🌸', stack: 40, value: 2, desc: 'Серебристый цветок. Нужен алхимикам.' },
    ghoul_ash: { name: 'Прах упыря', type: 'quest', icon: '⚱️', stack: 20, value: 0 },
    aether_shard: { name: 'Осколок эфира', type: 'material', icon: '💎', stack: 40, value: 4, desc: 'Пульсирующий кристалл. Нужен алхимикам.' },
    shard_heart: { name: 'Сердце Осколка', type: 'quest', icon: '💠', stack: 1, value: 0, rarity: 3, desc: 'Сердце древнего кристалла, которое питало Пожирателя.' },
    supply_crate: { name: 'Ящик с припасами', type: 'quest', icon: '📦', stack: 10, value: 0 },
    junk_fang: { name: 'Сломанный клык', type: 'junk', icon: '🦷', stack: 20, value: 2 },
    junk_cloth: { name: 'Рваная ткань', type: 'junk', icon: '🧶', stack: 20, value: 2 },
    junk_bone: { name: 'Обугленная кость', type: 'junk', icon: '🦴', stack: 20, value: 3 },
    junk_pebble: { name: 'Тусклый кристалл', type: 'junk', icon: '🔹', stack: 20, value: 5 },
    junk_silk: { name: 'Липкий шёлк', type: 'junk', icon: '🕸️', stack: 20, value: 3 },
    junk_coin: { name: 'Старинная монета', type: 'junk', icon: '🪙', stack: 20, value: 8 },
  };
  V.JUNK_BY_TYPE = { beast: ['junk_fang'], spider: ['junk_silk'], humanoid: ['junk_cloth', 'junk_coin'], undead: ['junk_bone'], crystal: ['junk_pebble'], plant: ['junk_bone'] };

  V.RECIPES = [
    { id: 'r_potion', result: 'potion_minor', count: 2, need: { moonbloom: 2 }, gold: 2, name: 'Зелье малого исцеления ×2' },
    { id: 'r_major', result: 'potion_major', count: 1, need: { moonbloom: 2, aether_shard: 1 }, gold: 5, name: 'Великое зелье исцеления' },
    { id: 'r_elixir', result: 'elixir_res', count: 1, need: { moonbloom: 1, aether_shard: 1 }, gold: 4, name: 'Эфирный эликсир' },
  ];

  // Именные предметы с боссов/элит
  V.NAMED = {
    queen_silk: { name: 'Шёлковый покров Ткачихи', slot: 'chest', rarity: 2, ilvlBonus: 2 },
    skarr_fang: { name: 'Клык Скарра', slot: 'weapon', rarity: 2, ilvlBonus: 2 },
    rot_heart: { name: 'Сердцевина Гнилокорня', slot: 'trinket', rarity: 2, ilvlBonus: 2 },
    guard_core: { name: 'Ядро Древнего Стража', slot: 'ring', rarity: 3, ilvlBonus: 1 },
    grum_chains: { name: 'Кандалы Надсмотрщика', slot: 'hands', rarity: 2, ilvlBonus: 3 },
    dawn: { name: 'Расколотая Заря', slot: 'weapon', rarity: 3, ilvlBonus: 3 },
    devourer_eye: { name: 'Око Пожирателя', slot: 'trinket', rarity: 3, ilvlBonus: 3 },
    shard_crown: { name: 'Корона Осколков', slot: 'head', rarity: 4, ilvlBonus: 4 },
  };

  // ───────────────────────── МОБЫ ─────────────────────────
  // model: wolf/boar/spider/humanoid/golem/wraith/treant/rabbit/elemental
  V.MOBS = {
    rabbit: { name: 'Луговой заяц', model: 'rabbit', lvl: [1, 1], faction: 'critter', hp: 0.15, dmg: 0, speed: 6, type: 'beast', xp: 0, noLoot: true },
    wolf: { name: 'Лесной волк', model: 'wolf', lvl: [1, 2], hp: 0.9, dmg: 0.9, speed: 7.2, atkSpd: 1.8, abilities: ['m_bleed'], type: 'beast', color: 0x7a6a5a, aggro: 10 },
    boar: { name: 'Дикий кабан', model: 'boar', lvl: [1, 3], faction: 'neutral', hp: 1.05, dmg: 1, speed: 6.5, atkSpd: 2.0, abilities: ['m_gore'], type: 'beast', color: 0x6a4a3a, questDrop: { item: 'boar_hide', quest: 'q_hides', chance: 0.7 } },
    spider: { name: 'Ткач чащи', model: 'spider', lvl: [3, 4], hp: 0.95, dmg: 1, speed: 6.8, atkSpd: 1.7, abilities: ['m_venom'], type: 'spider', color: 0x3a2a3a, aggro: 13 },
    spider_queen: { name: 'Королева Ткачей', model: 'spider', lvl: [5, 5], elite: true, hp: 1, dmg: 1, speed: 6.5, atkSpd: 2.0, abilities: ['m_web', 'm_poisonNova', 'm_venom'], type: 'spider', color: 0x5a1a4a, scale: 2.0, named: 'queen_silk', respawn: 180 },
    bandit: { name: 'Головорез Чёрного Клыка', model: 'humanoid', lvl: [4, 6], hp: 1, dmg: 1, speed: 7, atkSpd: 2.2, type: 'humanoid', look: { body: 0x2a2a30, skin: 0xd9a87a, hair: 0x2a1a10, weapon: 'axe', hood: true }, social: true },
    bandit_caster: { name: 'Поджигатель Чёрного Клыка', model: 'humanoid', lvl: [5, 6], hp: 0.8, dmg: 1, speed: 7, atkSpd: 2.4, ranged: true, keepRange: 20, abilities: ['m_fireball'], type: 'humanoid', look: { body: 0x6a1a14, skin: 0xd9a87a, hair: 0x101010, weapon: 'staff', hood: true }, social: true },
    bandit_archer: { name: 'Стрелок Чёрного Клыка', model: 'humanoid', lvl: [5, 6], hp: 0.85, dmg: 0.95, speed: 7, atkSpd: 2.5, ranged: true, keepRange: 18, abilities: ['m_shot'], type: 'humanoid', look: { body: 0x3a4a2a, skin: 0xc9986a, hair: 0x5a3a20, weapon: 'bow' }, social: true },
    skarr: { name: 'Скарр Чёрный Клык', model: 'humanoid', lvl: [7, 7], elite: true, hp: 1.1, dmg: 1, speed: 7, atkSpd: 2.4, abilities: ['m_whirl', 'm_bleed'], type: 'humanoid', look: { body: 0x1a1a1a, skin: 0xb98a5a, hair: 0x881111, weapon: 'axe', shoulders: true }, scale: 1.35, named: 'skarr_fang', respawn: 240, script: 'skarr' },
    ghoul: { name: 'Пепельный упырь', model: 'humanoid', lvl: [7, 9], hp: 1, dmg: 1, speed: 6.6, atkSpd: 2.0, abilities: ['m_claw'], type: 'undead', look: { body: 0x4a4a42, skin: 0x8a9a7a, hair: 0x2a2a2a, weapon: 'none', hunch: true }, questDrop: { item: 'ghoul_ash', quest: 'q_ash', chance: 0.75 } },
    bog_horror: { name: 'Трясинник', model: 'treant', lvl: [8, 9], hp: 1.15, dmg: 1, speed: 5.5, atkSpd: 2.4, abilities: [], type: 'plant', color: 0x3a4a2a, scale: 0.8 },
    rotroot: { name: 'Гнилокорень', model: 'treant', lvl: [10, 10], elite: true, hp: 1.1, dmg: 1, speed: 5.5, atkSpd: 2.6, abilities: ['m_rootSlam'], type: 'plant', color: 0x4a3a2a, scale: 1.6, named: 'rot_heart', respawn: 240, script: 'rotroot' },
    sapling: { name: 'Гнилой росток', model: 'treant', lvl: [9, 9], hp: 0.35, dmg: 0.6, speed: 6, atkSpd: 2, type: 'plant', color: 0x5a6a2a, scale: 0.45, xp: 0.2, noLoot: true, noRespawn: true },
    golem: { name: 'Кристальный голем', model: 'golem', lvl: [10, 12], hp: 1.25, dmg: 1.05, speed: 5.4, atkSpd: 2.6, abilities: ['m_slam'], type: 'crystal', color: 0x6a7a8a, scale: 1.1 },
    wraith: { name: 'Осколочный призрак', model: 'wraith', lvl: [11, 12], hp: 0.85, dmg: 1, speed: 6.8, atkSpd: 2.2, ranged: true, keepRange: 18, abilities: ['m_frostbolt'], type: 'crystal', color: 0x8fe6ff },
    guardian: { name: 'Древний Страж Холмов', model: 'golem', lvl: [13, 13], elite: true, rare: true, hp: 1.2, dmg: 1, speed: 5.5, atkSpd: 2.8, abilities: ['m_slam', 'm_rock'], type: 'crystal', color: 0x8a7a5a, scale: 2.0, named: 'guard_core', respawn: 300 },
    miner: { name: 'Одержимый шахтёр', model: 'humanoid', lvl: [12, 13], hp: 1, dmg: 1, speed: 6.8, atkSpd: 2.2, abilities: ['m_bleed'], type: 'humanoid', look: { body: 0x4a3a2a, skin: 0x9ac0d0, hair: 0x2a2a2a, weapon: 'pick', helmet: true, glow: 0x66ddff }, social: true, respawn: 400 },
    cave_spider: { name: 'Кристальный паук', model: 'spider', lvl: [12, 13], hp: 0.9, dmg: 1, speed: 7, atkSpd: 1.8, abilities: ['m_venom'], type: 'spider', color: 0x3a6a8a, glow: 0x66ddff, scale: 1.2, social: true, respawn: 400 },
    shard_elem: { name: 'Осколочный элементаль', model: 'elemental', lvl: [13, 13], hp: 1.1, dmg: 1, speed: 6, atkSpd: 2.2, ranged: true, keepRange: 16, abilities: ['m_frostbolt'], type: 'crystal', color: 0x66ddff, social: true, respawn: 400 },
    grum: { name: 'Надсмотрщик Грюм', model: 'humanoid', lvl: [13, 13], elite: true, hp: 1.25, dmg: 1, speed: 6.5, atkSpd: 2.6, abilities: ['m_quake', 'm_bleed'], type: 'humanoid', look: { body: 0x3a2a1a, skin: 0x8ab0c0, hair: 0x111111, weapon: 'pick', helmet: true, shoulders: true, glow: 0x66ddff }, scale: 1.6, named: 'grum_chains', respawn: 600, script: 'grum' },
    varrhem: { name: 'Варрхем, Пожиратель Осколков', model: 'golem', lvl: [15, 15], boss: true, hp: 1, dmg: 1, speed: 5, atkSpd: 2.6, abilities: ['m_slam', 'm_devour'], type: 'crystal', color: 0x3a3a5a, glow: 0xb45cff, scale: 3.0, respawn: 900, script: 'varrhem' },
    crystal_shard: { name: 'Пульсирующий осколок', model: 'elemental', lvl: [14, 14], hp: 0.45, dmg: 0, speed: 0, atkSpd: 99, type: 'crystal', color: 0xd28cff, glow: 0xd28cff, xp: 0.2, noLoot: true, noRespawn: true, immobile: true },
  };

  // Точки появления мобов: [тип, x, z, радиус, количество]
  V.SPAWNS = [
    ['rabbit', 30, 140, 30, 5], ['rabbit', -60, 140, 25, 4],
    ['wolf', -58, 95, 26, 7], ['wolf', -85, 130, 20, 5],
    ['boar', -40, 60, 25, 7], ['boar', -110, 105, 20, 4],
    ['spider', -140, 55, 20, 7], ['spider', -120, 30, 14, 4], ['spider_queen', -158, 28, 0, 1],
    ['bandit', 105, 70, 18, 6], ['bandit', 130, 45, 12, 3], ['bandit_caster', 115, 55, 14, 4], ['bandit_archer', 95, 50, 16, 4], ['skarr', 128, 60, 0, 1],
    ['ghoul', -95, -60, 25, 8], ['ghoul', -125, -95, 20, 5], ['bog_horror', -75, -95, 20, 5], ['rotroot', -140, -130, 0, 1],
    ['golem', 95, -80, 25, 6], ['golem', 135, -105, 16, 3], ['wraith', 75, -110, 20, 5], ['guardian', 150, -140, 0, 1],
    ['wolf', 20, -100, 20, 0],
  ];
  // Подземелье «Расколотая шахта» (смещено далеко на восток): x = 1000 + ...
  V.DUNGEON_SPAWNS = [
    ['miner', 1002, -50, 4, 3], ['cave_spider', 990, -66, 4, 3],
    ['miner', 1010, -96, 4, 3], ['shard_elem', 990, -102, 3, 2], ['cave_spider', 1002, -120, 4, 3],
    ['grum', 1000, -155, 0, 1],
    ['shard_elem', 1000, -188, 3, 2], ['miner', 1000, -204, 3, 2],
    ['varrhem', 1000, -248, 0, 1],
  ];

  // ───────────────────────── NPC ─────────────────────────
  V.NPCS = {
    mirel: { name: 'Старейшина Мирель', title: 'Глава Дубравного Брода', x: 0, z: 98, look: { body: 0x5a4a8a, skin: 0xe8c09a, hair: 0xdddddd, robe: true, weapon: 'staff' },
      greet: 'Добро пожаловать, путник. Тяжёлые времена настали для Брода — нам нужна каждая пара рук.' },
    doran: { name: 'Капитан Доран', title: 'Стража Брода', x: 14, z: 104, look: { body: 0x8a7a6a, skin: 0xd9a87a, hair: 0x4a2a1a, weapon: 'sword', shoulders: true, helmet: true },
      greet: 'Стой ровно, новобранец. Если держишь оружие — для тебя есть работа.' },
    elsa: { name: 'Торговка Эльза', title: 'Товары и припасы', x: -12, z: 112, services: ['vendor'], look: { body: 0x8a5a2a, skin: 0xf0c8a0, hair: 0xaa5522, weapon: 'none' },
      greet: 'Зелья, хлеб, свитки! Всё, что нужно в дороге, и даже немного больше.' },
    fenwick: { name: 'Алхимик Фенвик', title: 'Зелья и эликсиры', x: -16, z: 96, services: ['craft'], look: { body: 0x2a6a5a, skin: 0xe0b890, hair: 0x888888, robe: true, weapon: 'none' },
      greet: 'Осторожно, не задень колбы! Принеси мне травы — и я научу тебя варить зелья.' },
    iris: { name: 'Наставница Ирис', title: 'Учитель боевых искусств', x: 10, z: 120, services: ['trainer'], look: { body: 0x7a2a2a, skin: 0xd0a080, hair: 0x1a1a1a, weapon: 'sword' },
      greet: 'Сила без умения — ничто. Я помогу тебе перераспределить таланты.' },
    bram: { name: 'Конюх Брам', title: 'Горные скакуны', x: 24, z: 126, services: ['stable'], look: { body: 0x6a5a3a, skin: 0xd9a87a, hair: 0x6a4a2a, weapon: 'none' },
      greet: 'Лучшие скакуны в долине! С восьмого уровня — за 80 золотых.' },
    olvin: { name: 'Отшельник Ольвин', title: 'Знаток Пепельной топи', x: -62, z: -34, look: { body: 0x3a4a3a, skin: 0xc0a080, hair: 0xbbbbbb, robe: true, weapon: 'staff' },
      greet: 'Пепел... Он повсюду. Топь умирает, и мёртвые не лежат в своих могилах.' },
    kaira: { name: 'Разведчица Кайра', title: 'Дозор Кристальных холмов', x: 62, z: -48, look: { body: 0x3a5a3a, skin: 0xe0b890, hair: 0xddaa44, weapon: 'bow' },
      greet: 'Тише. Големы чувствуют шаги. Ты пришёл помочь или поглазеть?' },
    borin: { name: 'Шахтёр Борин', title: 'Последний из бригады', x: 7, z: -148, look: { body: 0x5a4a3a, skin: 0xd9a87a, hair: 0x8a3a1a, weapon: 'pick', helmet: true },
      greet: 'Шахта... Мы копали слишком глубоко. Там, внизу, что-то проснулось.' },
  };

  // ───────────────────────── КВЕСТЫ ─────────────────────────
  // obj: kill{mob(s)} / collect{item} / gather{node,item} / interact{obj} / talk{npc}
  V.QUESTS = {
    q_wolves: { name: 'Волки у ворот', giver: 'mirel', turnIn: 'mirel', lvl: 1,
      text: 'Голодные волки из Шепчущего леса подходят всё ближе к нашим воротам. Вчера они загрызли двух овец, завтра — кого-то из детей. Отгони их, путник: убей шестерых лесных волков к западу от деревни.',
      done: 'Ты справился быстрее, чем я надеялась. Возьми это — пусть служит тебе верно.',
      obj: [{ type: 'kill', mob: ['wolf'], count: 6, label: 'Лесной волк' }],
      rew: { xp: 160, gold: 6, choice: [{ slot: 'chest', rarity: 1 }, { slot: 'feet', rarity: 1 }, { slot: 'weapon', rarity: 1 }] } },
    q_hides: { name: 'Шкуры для зимы', giver: 'elsa', turnIn: 'elsa', lvl: 2,
      text: 'Зима близко, а у половины деревни нет тёплой одежды. Дикие кабаны пасутся на опушке к югу от леса. Принеси мне пять кабаньих шкур — заплачу честно.',
      done: 'Отличные шкуры! Вот твоя плата и хлеб в дорогу.',
      obj: [{ type: 'collect', item: 'boar_hide', count: 5, label: 'Кабанья шкура' }],
      rew: { xp: 180, gold: 10, items: [['bread', 4]] } },
    q_herbs: { name: 'Лунный цвет', giver: 'fenwick', turnIn: 'fenwick', lvl: 2,
      text: 'Мои запасы на исходе! Лунный цвет — серебристые цветы — растёт в Шепчущем лесу. Собери пять штук, и я научу тебя варить целебные зелья.',
      done: 'Чудесно! Теперь ты можешь варить зелья у меня — приноси цветы и кристаллы.',
      obj: [{ type: 'gather', item: 'moonbloom', count: 5, label: 'Лунный цвет' }],
      rew: { xp: 180, gold: 4, items: [['potion_minor', 4]], unlock: 'craft' } },
    q_spiders: { name: 'Паучья чаща', giver: 'doran', turnIn: 'doran', lvl: 3, prereq: ['q_wolves'],
      text: 'В глубине Шепчущего леса расплодились ткачи — пауки размером с телёнка. Охотники боятся туда ходить. Убей восьмерых ткачей чащи на западе леса.',
      done: 'Хорошая работа. Но это лишь выводок — их мать всё ещё жива.',
      obj: [{ type: 'kill', mob: ['spider'], count: 8, label: 'Ткач чащи' }],
      rew: { xp: 260, gold: 10, choice: [{ slot: 'hands', rarity: 1 }, { slot: 'legs', rarity: 1 }] } },
    q_queen: { name: 'Королева Ткачей', giver: 'doran', turnIn: 'doran', lvl: 5, prereq: ['q_spiders'],
      text: 'Королева Ткачей прячется в самом сердце чащи, на дальнем западе. Это сильный противник — запасись зельями. Убей её, и лес вздохнёт свободно.',
      done: 'Королева мертва?! Ты — настоящий герой Брода. Выбирай награду.',
      obj: [{ type: 'kill', mob: ['spider_queen'], count: 1, label: 'Королева Ткачей' }],
      rew: { xp: 480, gold: 18, choice: [{ slot: 'weapon', rarity: 2 }, { slot: 'ring', rarity: 2 }, { slot: 'head', rarity: 2 }] } },
    q_bandits: { name: 'Чёрный Клык', giver: 'doran', turnIn: 'doran', lvl: 5, minLvl: 4, prereq: ['q_wolves'],
      text: 'К востоку от деревни обосновалась банда «Чёрный Клык». Грабят торговцев, жгут фермы. Разгроми их лагерь — убей восьмерых бандитов.',
      done: 'Лагерь трещит по швам. Но пока жив их главарь, они вернутся.',
      obj: [{ type: 'kill', mob: ['bandit', 'bandit_caster', 'bandit_archer'], count: 8, label: 'Бандит Чёрного Клыка' }],
      rew: { xp: 420, gold: 16, choice: [{ slot: 'legs', rarity: 1 }, { slot: 'hands', rarity: 1 }, { slot: 'trinket', rarity: 1 }] } },
    q_crates: { name: 'Украденные припасы', giver: 'elsa', turnIn: 'elsa', lvl: 5, minLvl: 4,
      text: 'Бандиты увели мой обоз! В их лагере на востоке должны быть ящики с моей меткой. Верни четыре ящика — и я в долгу не останусь.',
      done: 'Мои припасы! Спасибо, спасибо! Вот твоя доля.',
      obj: [{ type: 'interact', obj: 'crate', item: 'supply_crate', count: 4, label: 'Ящик с припасами' }],
      rew: { xp: 380, gold: 25, items: [['potion_minor', 3], ['scroll_return', 1]] } },
    q_skarr: { name: 'Голова Скарра', giver: 'doran', turnIn: 'doran', lvl: 7, prereq: ['q_bandits'],
      text: 'Скарр Чёрный Клык — жестокий и хитрый вожак. Он прячется в центре лагеря. Будь осторожен: когда его ранят, он зовёт подмогу и крутит смертельный вихрь — держись подальше от красного круга.',
      done: 'Скарр повержен! Банда разбежится. Брод в долгу перед тобой.',
      obj: [{ type: 'kill', mob: ['skarr'], count: 1, label: 'Скарр Чёрный Клык' }],
      rew: { xp: 700, gold: 30, choice: [{ slot: 'chest', rarity: 2 }, { slot: 'legs', rarity: 2 }, { slot: 'trinket', rarity: 2 }] } },
    q_marsh: { name: 'Пепел на ветру', giver: 'mirel', turnIn: 'olvin', lvl: 7, prereq: ['q_skarr'],
      text: 'С севера ветер приносит серый пепел. Отшельник Ольвин живёт на краю Пепельной топи, к северо-западу. Найди его — он знает, что творится в тех землях.',
      done: 'Мирель прислала тебя? Хорошо. Значит, ещё не всё потеряно.',
      obj: [{ type: 'talk', npc: 'olvin', count: 1, label: 'Поговорить с Ольвином' }],
      rew: { xp: 240, gold: 5 } },
    q_ash: { name: 'Прах мертвецов', giver: 'olvin', turnIn: 'olvin', lvl: 8, prereq: ['q_marsh'],
      text: 'Мертвецы поднимаются из топи — пепельные упыри. Их прах несёт на себе отпечаток силы, что их подняла. Принеси мне восемь горстей праха, и я узнаю её источник.',
      done: 'Этот прах... он светится. Кристальная энергия. Источник где-то на северо-востоке.',
      obj: [{ type: 'collect', item: 'ghoul_ash', count: 8, label: 'Прах упыря' }],
      rew: { xp: 640, gold: 20, choice: [{ slot: 'feet', rarity: 1 }, { slot: 'head', rarity: 1 }, { slot: 'ring', rarity: 1 }] } },
    q_rotroot: { name: 'Сердце гнили', giver: 'olvin', turnIn: 'olvin', lvl: 10, prereq: ['q_ash'],
      text: 'Гнилокорень — древнее дерево, отравленное пеплом. Он отравляет всю топь. Его корни бьют из-под земли — уходи из зелёных кругов. Убей его на северо-западе топи.',
      done: 'Топь затихла. Ты освободил её. Теперь иди к разведчице Кайре на Кристальные холмы.',
      obj: [{ type: 'kill', mob: ['rotroot'], count: 1, label: 'Гнилокорень' }],
      rew: { xp: 950, gold: 35, choice: [{ slot: 'weapon', rarity: 2 }, { slot: 'hands', rarity: 2 }, { slot: 'feet', rarity: 2 }] } },
    q_shards: { name: 'Свет кристаллов', giver: 'kaira', turnIn: 'kaira', lvl: 11, prereq: ['q_marsh'], minLvl: 9,
      text: 'Холмы светятся по ночам, а кристаллы растут на глазах. Мне нужны образцы: добудь шесть осколков эфира из кристальных жил. Големы будут недовольны.',
      done: 'Они тёплые... и пульсируют, как сердце. Здесь замешано что-то живое.',
      obj: [{ type: 'gather', item: 'aether_shard', count: 6, label: 'Осколок эфира' }],
      rew: { xp: 760, gold: 30, items: [['potion_minor', 3]] } },
    q_golems: { name: 'Каменные стражи', giver: 'kaira', turnIn: 'kaira', lvl: 12, prereq: ['q_shards'],
      text: 'Големы и призраки стягиваются к старой шахте, будто охраняют её. Проредим их ряды: уничтожь десятерых кристальных големов или осколочных призраков.',
      done: 'Путь к шахте свободен. Шахтёр Борин ждёт у входа — он единственный, кто выбрался оттуда живым.',
      obj: [{ type: 'kill', mob: ['golem', 'wraith'], count: 10, label: 'Голем или призрак' }],
      rew: { xp: 1050, gold: 40, choice: [{ slot: 'chest', rarity: 2 }, { slot: 'ring', rarity: 2 }, { slot: 'head', rarity: 2 }] } },
    q_guardian: { name: 'Древний Страж', giver: 'kaira', turnIn: 'kaira', lvl: 13, prereq: ['q_shards'],
      text: '(Дополнительно) На восточной вершине бродит Древний Страж Холмов — гигант из камня и кристалла. Если ты по-настоящему силён, одолей его. Он мечет валуны — следи за кругами на земле.',
      done: 'Невероятно! Даже легенды не рассказывали о таком подвиге.',
      obj: [{ type: 'kill', mob: ['guardian'], count: 1, label: 'Древний Страж Холмов' }],
      rew: { xp: 1100, gold: 50, choice: [{ slot: 'trinket', rarity: 2 }, { slot: 'legs', rarity: 2 }] } },
    q_mine: { name: 'Голос из глубин', giver: 'kaira', turnIn: 'borin', lvl: 12, prereq: ['q_golems'],
      text: 'Шахтёр Борин сидит у входа в Расколотую шахту, на севере за перевалом. Поговори с ним.',
      done: 'Ты пришёл... Значит, кто-то ещё не сошёл с ума от этого шёпота.',
      obj: [{ type: 'talk', npc: 'borin', count: 1, label: 'Поговорить с Борином' }],
      rew: { xp: 320, gold: 10 } },
    q_grum: { name: 'Надсмотрщик', giver: 'borin', turnIn: 'borin', lvl: 13, prereq: ['q_mine'],
      text: 'Наш надсмотрщик Грюм первым коснулся того кристалла. Теперь он командует одержимыми. Он в главном зале шахты. Его землетрясение крушит всё рядом — отбегай, когда земля краснеет.',
      done: 'Грюм... прости его, Свет. Но это ещё не конец — я слышу, как бьётся оно.',
      obj: [{ type: 'kill', mob: ['grum'], count: 1, label: 'Надсмотрщик Грюм' }],
      rew: { xp: 1300, gold: 45, choice: [{ slot: 'weapon', rarity: 2 }, { slot: 'chest', rarity: 2 }, { slot: 'legs', rarity: 2 }] } },
    q_varrhem: { name: 'Пожиратель Осколков', giver: 'borin', turnIn: 'mirel', lvl: 15, prereq: ['q_grum'],
      text: 'В самой глубине — Варрхем, Пожиратель Осколков. Он пожирает кристаллы и становится сильнее. Прерывай его «Пожирание», бей пульсирующие осколки и не стой в кругах. Убей его и отнеси его сердце старейшине Мирель.',
      done: 'Сердце Осколка... Ты сделал невозможное. Вельмора свободна от скверны — по крайней мере, этой. Твоё имя будут петь у каждого очага.',
      obj: [{ type: 'kill', mob: ['varrhem'], count: 1, label: 'Варрхем' }, { type: 'collect', item: 'shard_heart', count: 1, label: 'Сердце Осколка' }],
      rew: { xp: 2200, gold: 120, choice: [{ slot: 'chest', rarity: 3 }, { slot: 'legs', rarity: 3 }, { slot: 'ring', rarity: 3 }], final: true } },
  };
  V.QUEST_ORDER = Object.keys(V.QUESTS);

  // Узлы сбора и объекты
  V.NODES = {
    moonbloom: { name: 'Лунный цвет', item: 'moonbloom', icon: '🌸', respawn: 40, color: 0xe0d8ff },
    aether_shard: { name: 'Кристальная жила', item: 'aether_shard', icon: '💎', respawn: 50, color: 0x66ddff },
    crate: { name: 'Ящик с меткой Эльзы', item: 'supply_crate', icon: '📦', respawn: 60, quest: 'q_crates' },
  };
  V.NODE_SPAWNS = [
    ['moonbloom', -70, 80, 30, 8], ['moonbloom', -120, 60, 25, 6], ['moonbloom', -50, 30, 20, 4],
    ['aether_shard', 95, -90, 30, 7], ['aether_shard', 130, -120, 18, 4], ['aether_shard', 70, -125, 15, 3],
    ['crate', 115, 62, 18, 6],
  ];

  // Зоны мира
  V.ZONES = {
    village: { name: 'Дубравный Брод', x: 0, z: 110, r: 42, safe: true, lvl: '1+' },
    forest: { name: 'Шепчущий лес', x: -95, z: 80, r: 70, lvl: '1–5' },
    camp: { name: 'Лагерь Чёрного Клыка', x: 110, z: 60, r: 55, lvl: '4–7' },
    marsh: { name: 'Пепельная топь', x: -100, z: -85, r: 75, lvl: '7–10' },
    hills: { name: 'Кристальные холмы', x: 100, z: -95, r: 75, lvl: '10–13' },
    pass: { name: 'Северный перевал', x: 0, z: -130, r: 45, lvl: '12+' },
    meadow: { name: 'Долина Брода', x: 0, z: 30, r: 60, lvl: '1–6' },
    mine: { name: 'Расколотая шахта', x: 1000, z: -140, r: 200, dungeon: true, lvl: '12–15' },
  };
})(window.V);
