// Проверка звука «Вельморы»: режимы и темы по зонам, ночь, sfx, лимит голосов, эмбиент, шаги, пауза, громкость 0.
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');
// Запуск из корня репозитория: node velmora/tests/audio.js [папка_для_скриншотов]
const ROOT = path.resolve(__dirname, '../..');
const OUT = path.resolve(process.argv[2] || 'velmora/tests/out/audio');
fs.mkdirSync(OUT, { recursive: true });
const INDEX = 'file://' + path.resolve(ROOT, 'velmora/www/index.html');
// Все имена звуков, которые вызываются в коде через sfx('…')
const JS = path.join(ROOT, 'velmora/www/js');
const used = [...new Set(fs.readdirSync(JS).filter((f) => f.endsWith('.js')).flatMap((f) => [...fs.readFileSync(path.join(JS, f), 'utf8').matchAll(/sfx\('([a-z_]+)'/g)].map((m) => m[1])))];
let fails = 0;
const check = (ok, msg) => { console.log((ok ? 'ok   ' : 'FAIL ') + msg); if (!ok) fails++; };
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 800, height: 360 }, deviceScaleFactor: 1 });
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.type() + ': ' + m.text()); });
  page.on('pageerror', (e) => errs.push('pageerror: ' + e.message + '\n' + e.stack));
  await page.goto(INDEX);
  await page.waitForFunction(() => window.V && V.Game && V.Game.state === 'menu', null, { timeout: 60000 });
  await page.evaluate(() => V.Audio.init());
  await page.waitForTimeout(600);
  let s = await page.evaluate(() => V.Audio.stats());
  console.log('menu', JSON.stringify(s));
  check(s.ctx === 'running' && s.theme === 'menu' && s.sched, 'меню: тема menu играет');
  await page.evaluate(() => { localStorage.clear(); V.Game.newGame('Тест', 'vanguard', { skin: 0xd9a87a, hair: 0x2a1a10 }); V.Game.dayT = 0.45; const p = V.Game.player; p.maxHp = p.hp = 1e9; });
  await page.waitForTimeout(1500);
  s = await page.evaluate(() => V.Audio.stats());
  console.log('start', JSON.stringify(s));
  check(s.zone === 'village' && s.theme === 'village', 'старт: деревня, тема village');
  // телепорт по зонам днём
  const zones = await page.evaluate(() => { const r = {}; for (const id in V.ZONES) r[id] = { x: V.ZONES[id].x, z: V.ZONES[id].z, dungeon: !!V.ZONES[id].dungeon }; return r; });
  const tp = (x, z) => page.evaluate(([x, z]) => { const p = V.Game.player; p.maxHp = p.hp = 1e9; p.pos.set(x, 0, z); p.pos.y = V.World.height(x, z); }, [x, z]);
  for (const id of ['meadow', 'forest', 'camp', 'marsh', 'hills', 'pass', 'village']) {
    await tp(zones[id].x, zones[id].z);
    await page.waitForTimeout(1800);
    s = await page.evaluate(() => V.Audio.stats());
    check(s.zone === id && s.theme === id, `день ${id}: zone=${s.zone} theme=${s.theme} fading=${s.fading} bus=${s.bus} nodes=${s.nodes} notes=${s.notes}`);
  }
  // кроссфейд: через 2.6 с шина новой темы = 1, старые темы освобождены
  await page.waitForTimeout(3200);
  s = await page.evaluate(() => V.Audio.stats());
  check(s.bus >= 0.99 && s.fading === 0, `кроссфейд завершён: bus=${s.bus} fading=${s.fading}`);
  // ночь
  await page.evaluate(() => { V.Game.dayT = 0.02; });
  for (const id of ['village', 'forest', 'marsh', 'hills', 'camp']) {
    await tp(zones[id].x, zones[id].z);
    await page.waitForTimeout(1800);
    s = await page.evaluate(() => V.Audio.stats());
    check(s.mode === 'night' && s.theme === id + '_n', `ночь ${id}: mode=${s.mode} theme=${s.theme} dayK=${s.dayK}`);
  }
  // эмбиент ночью в топи (сверчки, лягушки, бульканье)
  await tp(zones.marsh.x, zones.marsh.z);
  await page.waitForTimeout(1500);
  let a0 = (await page.evaluate(() => V.Audio.stats())).amb;
  await page.waitForTimeout(6000);
  s = await page.evaluate(() => V.Audio.stats());
  check(s.amb > a0, `эмбиент топи ночью: +${s.amb - a0} звуков за 6 с, голосов ${s.ambVoices}`);
  // день у костра деревни
  await page.evaluate(() => { V.Game.dayT = 0.45; });
  await tp(9.5, 113.5);
  await page.waitForTimeout(2500);
  a0 = (await page.evaluate(() => V.Audio.stats())).amb;
  await page.waitForTimeout(3000);
  s = await page.evaluate(() => V.Audio.stats());
  check(s.fireProx > 0 && s.amb - a0 > 5, `костёр деревни: близость ${s.fireProx}, +${s.amb - a0} звуков за 3 с`);
  await page.screenshot({ path: path.join(OUT, 'a1_campfire.png') });
  // шаги пешком: держим W
  await tp(zones.meadow.x, zones.meadow.z);
  await page.waitForTimeout(1600);
  let st0 = (await page.evaluate(() => V.Audio.stats())).steps;
  await page.keyboard.down('KeyW'); await page.waitForTimeout(2000); await page.keyboard.up('KeyW');
  s = await page.evaluate(() => V.Audio.stats());
  const walk = s.steps - st0;
  console.log('player', JSON.stringify(await page.evaluate(() => { const p = V.Game.player; return { dead: p.dead, hp: p.hp, mv: p.moveNow, ph: p.P && p.P.phase, gr: p.grounded, win: V.UI.isWinOpen() }; })));
  check(walk >= 4 && walk <= 16, `шаги пешком: ${walk} за 2 с`);
  // верхом
  await page.evaluate(() => { const p = V.Game.player; p.flags.mount = true; V.Game.setMounted(true); });
  await page.waitForTimeout(300);
  st0 = (await page.evaluate(() => V.Audio.stats())).steps;
  await page.keyboard.down('KeyW'); await page.waitForTimeout(2000); await page.keyboard.up('KeyW');
  s = await page.evaluate(() => V.Audio.stats());
  const ride = s.steps - st0;
  check(ride >= 6, `копыта верхом: ${ride} за 2 с (пешком было ${walk})`);
  await page.screenshot({ path: path.join(OUT, 'a2_mounted.png') });
  await page.evaluate(() => V.Game.setMounted(false));
  // подземелье и босс
  await tp(1000, -8);
  await page.waitForTimeout(1800);
  s = await page.evaluate(() => V.Audio.stats());
  check(s.mode === 'dungeon' && s.theme === 'dungeon' && s.zone === 'mine', `шахта: mode=${s.mode} theme=${s.theme} zone=${s.zone}`);
  a0 = s.amb;
  await page.waitForTimeout(5000);
  s = await page.evaluate(() => V.Audio.stats());
  check(s.amb > a0, `капли в шахте: +${s.amb - a0}`);
  s = await page.evaluate(() => { V._bossMusic = true; V.Audio.music('boss'); return V.Audio.stats(); });
  check(s.theme === 'boss', `босс: theme=${s.theme}`);
  await page.evaluate(() => { V._bossMusic = false; });
  // все используемые sfx и новые
  const res = await page.evaluate((names) => {
    const missing = names.filter((n) => !V.Audio.has(n));
    const all = V.Audio.names();
    let i = 0;
    return new Promise((ok) => {
      const t = setInterval(() => { V.Audio.sfx(all[i++]); if (i >= all.length) { clearInterval(t); ok({ missing, n: all.length }); } }, 60);
    });
  }, used);
  check(res.missing.length === 0, `все вызываемые sfx существуют (${used.length} шт.), отсутствуют: ${res.missing.join(',') || 'нет'}; всего в банке ${res.n}`);
  await page.waitForTimeout(500);
  // лимит голосов: 40 разных ударов разом
  s = await page.evaluate(() => { const b = V.Audio.stats().dropped; const L = ['hit', 'slash', 'heavy', 'stab', 'crit', 'explode', 'thunder', 'shield', 'fire', 'frost', 'arcane', 'arrow', 'shoot', 'swing', 'charge', 'blink', 'cast', 'buff', 'heal', 'mobdie']; for (const n of L) V.Audio.sfx(n); const st = V.Audio.stats(); st.dropNew = st.dropped - b; return st; });
  check(s.sfxVoices <= 14 && s.dropNew > 0, `лимит голосов: активных ${s.sfxVoices}, отброшено ${s.dropNew}`);
  // окна: открытие/закрытие
  s = await page.evaluate(() => { const b = V.Audio.stats().sfx; V.UI.openWin('char'); V.UI.closeWin(); return V.Audio.stats().sfx - b; });
  check(s >= 1, `окно: звуков открытия/закрытия ${s}`);
  // пауза при сворачивании
  await page.evaluate(() => V.Game.pause('test'));
  await page.waitForTimeout(300);
  s = await page.evaluate(() => V.Audio.stats());
  check(s.ctx === 'suspended' && !s.sched && s.paused, `пауза: ctx=${s.ctx} sched=${s.sched}`);
  const n0 = s.nodes;
  await page.waitForTimeout(1200);
  s = await page.evaluate(() => { V.Audio.sfx('hit'); V.Audio.update(0.016); return V.Audio.stats(); });
  check(s.nodes === n0, `на паузе узлы не создаются: ${n0} → ${s.nodes}`);
  await page.evaluate(() => V.Game.resume('test'));
  await page.waitForTimeout(500);
  s = await page.evaluate(() => V.Audio.stats());
  check(s.ctx === 'running' && s.sched && !s.paused, `возобновление: ctx=${s.ctx} sched=${s.sched}`);
  // громкость: музыка 0 — тема снята, звуки 0 — эмбиент и sfx молчат, обе 0 — контекст спит
  await page.evaluate(() => V.Game.setSetting('music', 0));
  await page.waitForTimeout(800);
  s = await page.evaluate(() => V.Audio.stats());
  check(!s.theme && !s.sched && s.ctx === 'running', `музыка 0: theme=${s.theme} sched=${s.sched} musGain=${s.musGain}`);
  await page.evaluate(() => V.Game.setSetting('sfx', 0));
  await page.waitForTimeout(800);
  s = await page.evaluate(() => V.Audio.stats());
  const n1 = s.nodes;
  check(s.muted && s.ctx === 'suspended', `обе 0: muted=${s.muted} ctx=${s.ctx}`);
  await tp(zones.marsh.x, zones.marsh.z);
  await page.evaluate(() => { for (const n of V.Audio.names()) V.Audio.sfx(n); });
  await page.keyboard.down('KeyW'); await page.waitForTimeout(2500); await page.keyboard.up('KeyW');
  s = await page.evaluate(() => V.Audio.stats());
  check(s.nodes === n1, `громкость 0: новых узлов нет (${n1} → ${s.nodes})`);
  await page.evaluate(() => { V.Game.setSetting('sfx', 0.75); V.Game.setSetting('music', 0.5); });
  await page.waitForTimeout(1500);
  s = await page.evaluate(() => V.Audio.stats());
  check(s.ctx === 'running' && s.theme && s.sched, `громкость вернули: ctx=${s.ctx} theme=${s.theme} musGain=${s.musGain} sfxGain=${s.sfxGain}`);
  // смерть → музыка снимается; меню → menu
  s = await page.evaluate(() => { V.Audio.music(null); return V.Audio.stats(); });
  check(!s.theme && s.fading >= 1, `music(null): theme=${s.theme} fading=${s.fading}`);
  await page.screenshot({ path: path.join(OUT, 'a3_end.png') });
  console.log(errs.length ? 'ERRORS:\n' + errs.slice(0, 30).join('\n') : 'ERRORS: none');
  console.log(fails ? `FAILED: ${fails}` : 'ALL OK');
  await browser.close();
  process.exit(errs.length || fails ? 1 : 0);
})();
