// Бот проходит всю цепочку заданий выбранным классом и печатает итоги боёв.
// Запуск из корня репозитория: node velmora/tests/playthrough.js <vanguard|arcanist|ranger|shadowblade> [папка_для_скриншотов]
// Длится 8–15 минут (бой идёт в реальном времени).
const { chromium } = require('playwright');
const CLS = process.argv[2] || 'vanguard';
const path = require('path');
const OUT = path.resolve(process.argv[3] || 'velmora/tests/out') + '/';
require('fs').mkdirSync(OUT, { recursive: true });
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 640, height: 300 } });
  const errs = [];
  page.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  page.on('pageerror', e => errs.push('pageerror: ' + e.message + ' @ ' + (e.stack || '').split('\n')[1]));
  await page.goto('file://' + path.resolve(__dirname, '../www/index.html'));
  await page.waitForFunction(() => window.V && V.Game && V.Game.state === 'menu', null, { timeout: 60000 });
  await page.evaluate((cls) => { localStorage.clear(); V.Game.create.cls = cls; V.Game.newGame('Тест', cls, { skin: 0xd9a87a, hair: 0x2a1a10 }); }, CLS);
  await page.waitForTimeout(1500);
  const calls = await page.evaluate(() => V.Game.renderer.info.render.calls);
  await page.screenshot({ path: OUT + CLS + '_start.png' });
  // хелперы в странице
  await page.evaluate(() => {
    window.T = {
      tp(x, z) { const p = V.Game.player; p.pos.set(x, V.World.height(x, z), z); V.Game.cam.yaw = p.yaw; },
      // бой с конкретным мобом с использованием способностей (симуляция ~реального времени ускорена)
      async fight(m, maxSec) {
        const p = V.Game.player; const G = V.Game, C = V.Combat;
        G.selectTarget(m);
        const bar = G.barAbilities();
        const INT = ['v_bash', 'a_counter', 'r_concuss', 's_kick'];
        const ranged = V.CLASSES[p.cls].ranged || p.cls === 'arcanist';
        let t = 0, stuck = 0, unstuck = 0;
        while (!m.dead && !p.dead && t < maxSec) {
          // уклонение от телеграфов
          let dodging = false;
          for (const o of C.teles) {
            if (o.owner && !C.isEnemy(o.owner, p)) continue;
            const c = o.follow && o.owner ? o.owner.pos : o.at;
            const d = V.d2(c, p.pos);
            if (d < o.radius + 1) {
              const dx = (p.pos.x - c.x) / (d || 1), dz = (p.pos.z - c.z) / (d || 1);
              const step = Math.min(0.75, o.radius + 1.5 - d);
              const old = p.pos.clone(); p.pos.x += (d ? dx : 1) * step; p.pos.z += (d ? dz : 0) * step; V.World.collide(p.pos, p.radius, old); p.pos.y = V.World.height(p.pos.x, p.pos.z);
              p.cast = p.cast && p.cast.ab.moveable ? p.cast : null;
              dodging = true;
            }
          }
          let tg = m;
          if (m.boss || m.elite) { const ad = V.units.find(u => !u.dead && u.isAdd && (u.type === 'crystal_shard') && V.d2(u.pos, p.pos) < 40); if (ad) tg = ad; }
          if (V.Game.target !== tg) G.selectTarget(tg);
          if (!dodging) {
            // шагом к цели (0.7 м за 0.1 с ≈ скорость бега)
            const want = ranged ? 18 : 2.0;
            const d = V.d2(p.pos, tg.pos) - tg.radius;
            if (d > want) {
              const st = Math.min(0.7, d - want); const k = st / (d + tg.radius); const old = p.pos.clone(); p.pos.x += (tg.pos.x - p.pos.x) * k; p.pos.z += (tg.pos.z - p.pos.z) * k; V.World.collide(p.pos, p.radius, old); p.pos.y = V.World.height(p.pos.x, p.pos.z);
              // застрял на препятствии — «обойти» (переставить ближе)
              if (V.d2(old, p.pos) < 0.15) { stuck++; if (stuck > 6) { const a = Math.atan2(p.pos.x - tg.pos.x, p.pos.z - tg.pos.z); T.tp(tg.pos.x + Math.sin(a) * (want + tg.radius * 0.5), tg.pos.z + Math.cos(a) * (want + tg.radius * 0.5)); stuck = 0; unstuck++; } } else stuck = 0;
            }
            else {
              if (!p.autoAttack) G.startAttack();
              // прерывание
              if (tg.cast && tg.cast.ab.interruptible !== false) for (const id of INT) if (bar.includes(id) && !C.canUse(p, id, m)) { G.useAbility(id); break; }
              for (const id of bar) {
                const ab = V.ABILITIES[id];
                if (INT.includes(id) && id !== 'v_bash') continue;
                if (ab.target === 'self' && p.hp / p.maxHp > 0.6) continue;
                if (id === 'r_disengage' || id === 'a_blink') continue;
                if (!C.canUse(p, id, ab.target === 'enemy' ? tg : p)) { G.useAbility(id); break; }
              }
            }
          }
          if (p.hp / p.maxHp < 0.35) G.quickPotion();
          await new Promise(r => setTimeout(r, 100)); t += 0.1;
        }
        // автоэкипировка
        p.bag.forEach((it, i) => { if (it && it.type === 'equip' && (it.slot !== 'weapon' || it.cls === p.cls)) { const cur = p.gear[it.slot]; if (!cur || V.Items.score(it, p.cls) > V.Items.score(cur, p.cls)) G.equip(i); } });
        p.bag.forEach((it, i) => { if (it && (it.type === 'junk' || (it.type === 'equip'))) { p.gold += it.value; p.bag[i] = null; } });
        const foes = V.units.filter(u => u.kind === 'mob' && !u.dead && u.ai.state === 'combat').map(u => u.type + u.level).join(' ');
        return { dead: m.dead, pdead: p.dead, t, hp: Math.round(p.hp / p.maxHp * 100), info: (p.dead || t >= maxSec) ? `[${p.dead ? 'DIED' : 'TIMEOUT'} L${p.level} vs ${m.type}${m.level} mhp=${Math.round(m.hp)}/${m.maxHp} foes=${foes} unstuck=${unstuck}]` : '' };
      },
      // безопасная точка подхода: в 22 м от цели, где меньше всего других врагов
      safeSpot(m) {
        let best = null, bs = 1e9;
        for (let a = 0; a < 16; a++) {
          const ang = a / 16 * Math.PI * 2, x = m.pos.x + Math.cos(ang) * 22, z = m.pos.z + Math.sin(ang) * 22;
          if (V.World.inDungeon(m.pos) && !V.World.inRooms(x, z, 1)) continue;
          let s = 0;
          for (const u of V.units) if (u.kind === 'mob' && !u.dead && u !== m && u.faction === 'hostile') { const d = Math.min(V.d2xz(x, z, u.pos.x, u.pos.z), V.d2xz((x + m.pos.x) / 2, (z + m.pos.z) / 2, u.pos.x, u.pos.z)); if (d < 14) s += 14 - d; }
          if (s < bs) { bs = s; best = { x, z }; }
        }
        return best || { x: m.pos.x + 20, z: m.pos.z };
      },
      nearest(type) { const p = V.Game.player; let b = null, bd = 1e9; for (const u of V.units) if (u.type === type && !u.dead && u.kind === 'mob') { const d = V.d2(u.pos, p.pos); if (d < bd) { bd = d; b = u; } } return b; },
      heal() { const p = V.Game.player; if (p.dead) V.Game.respawn(); p.hp = p.maxHp; if (p.resType !== 'rage') p.res = p.resMax; },
    };
  });
  const log = { push(x) { console.log(new Date().toISOString().slice(11, 19) + ' ' + x); }, join() { return ''; } };
  async function killN(type, n, maxSec = 60) {
    let won = 0, lost = 0, tt = 0; const hpEnd = [];
    for (let i = 0; i < n; i++) {
      const r = await page.evaluate(async ([type, maxSec]) => {
        if (V.UI.isWinOpen()) V.UI.closeWin();
        T.heal(); const m = T.nearest(type); if (!m) return { none: true };
        for (const u of V.units) if (u.kind === 'mob' && u.ai.state === 'combat') V.Combat.evade(u);
        V.Game.player.combatUntil = 0;
        const sp = T.safeSpot(m); T.tp(sp.x, sp.z);
        return await T.fight(m, maxSec);
      }, [type, maxSec]);
      if (r.none) { await page.waitForTimeout(500); continue; }
      if (r.dead) won++; if (r.pdead) lost++; tt += r.t; hpEnd.push(r.hp); if (r.info) log.push(r.info);
    }
    log.push(`${type} x${n}: won ${won}, deaths ${lost}, avg ${(tt / n).toFixed(1)}s, hp% left ${hpEnd.join(',')}`);
  }
  async function quest(npc, qid) {
    return await page.evaluate(([npc, qid]) => { V.Game.talkTo(npc); const st = V.Game.questState(qid); if (st === 'available') V.Game.acceptQuest(qid); V.UI.closeWin(); return V.Game.questState(qid); }, [npc, qid]);
  }
  async function turnIn(npc, qid) {
    return await page.evaluate(([npc, qid]) => {
      const G = V.Game, p = G.player; G.talkTo(npc);
      let ch = 0;
      if (G.questState(qid) === 'ready') { const pr = G.rewardPreview(qid); let best = -1e9; pr.choice.forEach((it, i) => { const cur = p.gear[it.slot]; const gain = V.Items.score(it, p.cls) - (cur ? V.Items.score(cur, p.cls) : 0); if (gain > best) { best = gain; ch = i; } }); }
      const ok = G.completeQuest(qid, ch); V.UI.closeWin();
      p.bag.forEach((it, i) => { if (it && it.type === 'equip' && it.cls === p.cls) { const cur = p.gear[it.slot]; if (!cur || V.Items.score(it, p.cls) > V.Items.score(cur, p.cls)) G.equip(i); } });
      return ok + ' L' + p.level;
    }, [npc, qid]);
  }
  async function gather(type, n) {
    for (let i = 0; i < n + 3; i++) {
      const ok = await page.evaluate(async (type) => {
        const p = V.Game.player; let nd = null, bd = 1e9;
        for (const x of V.Game.nodes) if (x.type === type && x.active) { const d = V.d2(x.pos, p.pos); if (d < bd) { bd = d; nd = x; } }
        if (!nd) return false;
        T.tp(nd.pos.x + 1.5, nd.pos.z); T.heal();
        V.Game.interact();
        await new Promise(r => setTimeout(r, (V.ABILITIES.gather.cast + 0.4) * 1000));
        return true;
      }, type);
      if (!ok) await page.waitForTimeout(1000);
    }
  }
  const setLvl = (L) => page.evaluate((L) => { const p = V.Game.player; while (p.level < L) V.Game.gainXp(V.xpNeed(p.level) - p.xp); }, L);
  const q = async (s) => log.push(s);
  await q('start calls=' + calls);
  await q(await quest('mirel', 'q_wolves'));
  await killN('wolf', 6);
  await q('q_wolves ' + await turnIn('mirel', 'q_wolves'));
  await quest('elsa', 'q_hides'); await killN('boar', 6); for (let i = 0; i < 6 && await page.evaluate(() => V.Game.countItem('boar_hide')) < 5; i++) await killN('boar', 1);
  await q('q_hides ' + await turnIn('elsa', 'q_hides') + ' hides=' + await page.evaluate(() => V.Game.countItem('boar_hide')));
  await quest('fenwick', 'q_herbs'); await gather('moonbloom', 5);
  await q('q_herbs ' + await turnIn('fenwick', 'q_herbs'));
  await quest('doran', 'q_spiders'); await killN('spider', 8);
  await q('q_spiders ' + await turnIn('doran', 'q_spiders'));
  await setLvl(5);
  await page.evaluate(() => { V.Game.pickTalent(0, 0); });
  await quest('doran', 'q_queen'); await killN('spider_queen', 1, 120);
  await q('q_queen ' + await turnIn('doran', 'q_queen'));
  await quest('doran', 'q_bandits'); await quest('elsa', 'q_crates');
  await killN('bandit', 4); await killN('bandit_caster', 2); await killN('bandit_archer', 3);
  await q('q_bandits ' + await turnIn('doran', 'q_bandits'));
  await gather('crate', 4); await q('q_crates ' + await turnIn('elsa', 'q_crates'));
  await setLvl(7);
  await quest('doran', 'q_skarr'); await killN('skarr', 1, 150);
  await q('q_skarr ' + await turnIn('doran', 'q_skarr'));
  await quest('mirel', 'q_marsh'); await q('q_marsh ' + await turnIn('olvin', 'q_marsh'));
  await page.evaluate(() => { const p = V.Game.player; p.gold += 100; });
  await setLvl(8);
  await page.evaluate(async () => { for (const u of V.units) if (u.kind === 'mob' && u.ai.state === 'combat') V.Combat.evade(u); const p = V.Game.player; for (let i = 0; i < 80 && (p.dead || V.T < p.combatUntil); i++) { if (p.dead) V.Game.respawn && V.Game.respawn(); await new Promise(r => setTimeout(r, 100)); } });
  await q('mount: ' + await page.evaluate(() => { const p = V.Game.player; V.Game.buyMount(); const e = V.Combat.canUse(p, 'mount', p, { moving: false }); V.Game.toggleMount(); return JSON.stringify({ e, win: V.UI.winName(), cast: p.cast && p.cast.id, combat: p.combatUntil - V.T, has: !!(p.flags && p.flags.mount) }); }));
  await page.waitForTimeout(1800);
  await q('mounted=' + await page.evaluate(() => !!V.Game.player.mounted + ' speed=' + V.Game.player.speed()));
  await page.screenshot({ path: OUT + CLS + '_mount.png' });
  await quest('olvin', 'q_ash'); await killN('ghoul', 10); for (let i = 0; i < 8 && await page.evaluate(() => V.Game.countItem('ghoul_ash')) < 8; i++) await killN('ghoul', 1);
  await q('q_ash ' + await turnIn('olvin', 'q_ash'));
  await setLvl(10); await page.evaluate(() => { V.Game.pickTalent(1, 1); });
  await quest('olvin', 'q_rotroot'); await killN('rotroot', 1, 180);
  await q('q_rotroot ' + await turnIn('olvin', 'q_rotroot'));
  await quest('kaira', 'q_shards'); await gather('aether_shard', 6);
  await q('q_shards ' + await turnIn('kaira', 'q_shards'));
  await quest('kaira', 'q_golems'); await killN('golem', 5); await killN('wraith', 5);
  await q('q_golems ' + await turnIn('kaira', 'q_golems'));
  await setLvl(12);
  await quest('kaira', 'q_guardian'); await killN('guardian', 1, 200); await q('q_guardian ' + await turnIn('kaira', 'q_guardian'));
  await quest('kaira', 'q_mine'); await q('q_mine ' + await turnIn('borin', 'q_mine'));
  await quest('borin', 'q_grum');
  // вход в шахту через портал
  await page.evaluate(() => { for (const u of V.units) if (u.kind === 'mob' && u.ai.state === 'combat') V.Combat.evade(u); V.Game.player.combatUntil = 0; T.tp(0, -160); V.Game.interact(); });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: OUT + CLS + '_dungeon.png' });
  await q('inDungeon=' + await page.evaluate(() => V.World.inDungeon(V.Game.player.pos) + ' calls=' + V.Game.renderer.info.render.calls));
  await setLvl(13); await killN('miner', 3); await killN('grum', 1, 200);
  await page.evaluate(() => { T.tp(0, -152); });
  await q('q_grum ' + await turnIn('borin', 'q_grum'));
  await setLvl(15); await page.evaluate(() => { V.Game.pickTalent(2, 2); });
  await quest('borin', 'q_varrhem');
  await page.evaluate(() => { T.tp(1000, -215); });
  await page.waitForTimeout(500);
  await killN('varrhem', 1, 300);
  await page.screenshot({ path: OUT + CLS + '_boss.png' });
  await q('heart=' + await page.evaluate(() => V.Game.countItem('shard_heart')));
  await page.evaluate(() => { T.tp(0, 95); });
  await q('q_varrhem ' + await turnIn('mirel', 'q_varrhem'));
  const fin = await page.evaluate(() => { const p = V.Game.player; return { lvl: p.level, gold: p.gold, done: p.quests.done.length, hp: p.maxHp, gear: Object.values(p.gear).map(i => i.name + '[' + i.rarity + ']').join(', '), st: p.st }; });
  await q(JSON.stringify(fin));
  // сохранение и загрузка
  await page.evaluate(() => { V.Game.save(); V.Game.toMainMenu(); V.Game.continueGame(); });
  await page.waitForTimeout(800);
  await q('reload: ' + await page.evaluate(() => V.Game.player.level + ' ' + V.Game.player.quests.done.length));
  await page.evaluate(() => V.UI.openWin('char')); await page.waitForTimeout(300);
  await page.screenshot({ path: OUT + CLS + '_char.png' });
  await page.evaluate(() => V.UI.openWin('talents')); await page.waitForTimeout(300);
  await page.screenshot({ path: OUT + CLS + '_talents.png' });
  await page.evaluate(() => V.UI.openWin('map')); await page.waitForTimeout(300);
  await page.screenshot({ path: OUT + CLS + '_map.png' });
  console.log(log.join('\n'));
  console.log('ERRORS (' + errs.length + '):\n' + [...new Set(errs)].slice(0, 20).join('\n'));
  await browser.close();
})();
