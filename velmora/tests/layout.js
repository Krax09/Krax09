// Проверка вёрстки: скриншоты HUD и всех окон на разных размерах экрана, поиск перекрытий,
// выхода за край экрана и слишком мелких кнопок; проверка долгого нажатия, обучения и трекера.
// Запуск из корня репозитория:
//   node velmora/tests/layout.js [папка] [640x300,800x360,...] [--notch] [--quick]
//   --notch  — имитировать вырез экрана (safe-area 30 px слева и справа, 10 px снизу)
//   --quick  — только HUD, без окон и функциональных проверок
//   --scale=1.3 — масштаб интерфейса (настройка uiScale)
// Код выхода 1, если есть ошибки JS или проблемы вёрстки.
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith('--')));
const pos = args.filter((a) => !a.startsWith('--'));
const OUT = path.resolve(pos[0] || 'velmora/tests/out/layout');
const SIZES = (pos[1] || '640x300,800x360,915x412,1280x720,2400x1080').split(',').map((s) => s.split('x').map(Number));
const NOTCH = flags.has('--notch');
const QUICK = flags.has('--quick');
const SCALE = +((args.find((a) => a.startsWith('--scale=')) || '').split('=')[1] || 0);
const INDEX = 'file://' + path.resolve(__dirname, '../www/index.html');
const MIN_TOUCH = 44;
fs.mkdirSync(OUT, { recursive: true });

const problems = [];
const errs = [];
const note = (size, msg) => { problems.push(size + ': ' + msg); console.log('  ✗ ' + msg); };

// ── Проверки внутри страницы ──
function hudCheck(opts) {
  const vis = (el) => { if (!el) return false; const s = getComputedStyle(el); if (s.display === 'none' || s.visibility === 'hidden' || +s.opacity === 0) return false; let e = el; while (e) { if (getComputedStyle(e).display === 'none') return false; e = e.parentElement; } const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const W = innerWidth, H = innerHeight;
  const root = getComputedStyle(document.documentElement);
  const sa = { l: parseFloat(root.getPropertyValue('--sa-l')) || 0, r: parseFloat(root.getPropertyValue('--sa-r')) || 0, t: parseFloat(root.getPropertyValue('--sa-t')) || 0, b: parseFloat(root.getPropertyValue('--sa-b')) || 0 };
  const out = [];
  const fixed = ['#pframe', '#petframe', '#pbuffs', '#tframe', '#minimap', '#menubtns', '#tracker', '#castbar', '#xpbar', '#log', '#abar', '#xbtns', '#btn-interact', '#equipoffer', '#tut'];
  const transient = ['#err', '#alert', '#toast', '#levelup'];
  const R = {};
  for (const s of fixed.concat(transient)) {
    const el = document.querySelector(s);
    if (!vis(el)) continue;
    if (s === '#log' && !el.children.length) continue;
    if (s === '#pbuffs' && !el.children.length) continue;
    // для текстовых сообщений берём фактическую ширину текста
    const r = el.getBoundingClientRect();
    R[s] = { x: r.left, y: r.top, w: r.width, h: r.height };
  }
  const hit = (a, b) => a.x < b.x + b.w - 1 && b.x < a.x + a.w - 1 && a.y < b.y + b.h - 1 && b.y < a.y + a.h - 1;
  const keys = Object.keys(R);
  for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) {
    const a = keys[i], b = keys[j];
    if (transient.includes(a) && transient.includes(b)) continue;
    if (hit(R[a], R[b])) out.push(`перекрытие ${a} и ${b}`);
  }
  // края экрана с учётом выреза (журнал и полосу опыта у края допускаем)
  for (const k of keys) {
    const r = R[k];
    const pad = ['#xpbar'].includes(k) ? 0 : 1;
    if (r.x < sa.l - pad || r.y < sa.t - pad || r.x + r.w > W - sa.r + pad || r.y + r.h > H - sa.b + pad) out.push(`${k} выходит за край/вырез (${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.w)}×${Math.round(r.h)})`);
  }
  // размеры кнопок на телефоне
  if (opts.phone) {
    const sel = '#abar .ab, #xbtns .xb, #menubtns .rb, #btn-interact, #eobtn, #tut button';
    for (const el of document.querySelectorAll(sel)) {
      if (!vis(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < opts.min - 0.5 || r.height < opts.min - 0.5) out.push(`мелкая кнопка ${el.id || el.className} ${Math.round(r.width)}×${Math.round(r.height)}`);
    }
  }
  // мелкий текст
  const small = new Set();
  for (const el of document.querySelectorAll('#hud *')) {
    if (!el.childNodes.length || !vis(el)) continue;
    const hasText = Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim());
    if (!hasText) continue;
    const fs = parseFloat(getComputedStyle(el).fontSize);
    if (fs < opts.minFont) small.add((el.id ? '#' + el.id : el.className || el.tagName) + ' ' + fs.toFixed(1) + 'px');
  }
  if (small.size) out.push('мелкий текст: ' + Array.from(small).slice(0, 6).join(', '));
  return { problems: out, rects: R, rem: parseFloat(getComputedStyle(document.documentElement).fontSize) };
}

function winCheck(opts) {
  const out = [];
  const vis = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
  const W = innerWidth, H = innerHeight;
  const root = getComputedStyle(document.documentElement);
  const sa = { l: parseFloat(root.getPropertyValue('--sa-l')) || 0, r: parseFloat(root.getPropertyValue('--sa-r')) || 0 };
  for (const id of opts.ids) {
    const w = document.getElementById(id);
    if (!w || w.classList.contains('hidden')) continue;
    const r = w.getBoundingClientRect();
    if (r.left < sa.l - 1 || r.top < -1 || r.right > W - sa.r + 1 || r.bottom > H + 1) out.push(`#${id} выходит за экран (${Math.round(r.left)},${Math.round(r.top)}–${Math.round(r.right)},${Math.round(r.bottom)})`);
    const body = id === 'win' ? document.getElementById('wbody') : w;
    if (body.scrollWidth > body.clientWidth + 2) out.push(`#${id}: горизонтальная обрезка содержимого (${body.scrollWidth} > ${body.clientWidth})`);
    // кнопки и слоты
    if (opts.phone) {
      const small = [];
      for (const el of w.querySelectorAll('button, .slot[data-act], .qitem, .talent.can, .rew.choice, .tq')) {
        if (!vis(el)) continue;
        const b = el.getBoundingClientRect();
        if (b.height < opts.min - 0.5 || b.width < opts.min - 0.5) small.push(`${(el.textContent || el.className).trim().slice(0, 18)} ${Math.round(b.width)}×${Math.round(b.height)}`);
      }
      if (small.length) out.push(`#${id}: мелкие кнопки (${small.length}): ` + small.slice(0, 5).join('; '));
    }
    // элементы, вылезающие за правый край окна
    for (const el of w.querySelectorAll('*')) {
      const b = el.getBoundingClientRect();
      if (b.width && b.right > r.right + 2 && getComputedStyle(el).position !== 'fixed') { out.push(`#${id}: элемент ${el.tagName}.${el.className} вылезает вправо на ${Math.round(b.right - r.right)} px`); break; }
    }
  }
  return out;
}

// ── Подготовка состояния игры ──
function setupHero() {
  const G = V.Game, C = V.Combat;
  const p = G.player;
  p.level = 12; p.xp = 1234; C.recalc(p); if (p.pet) { p.pet.level = 12; C.recalcPet(p); p.pet.hp = p.pet.maxHp * 0.7; }
  p.hp = p.maxHp * 0.82; p.res = p.resMax * 0.6; p.gold = 140;
  const slots = ['head', 'shoulders', 'legs', 'feet', 'hands', 'ring', 'trinket', 'weapon'];
  let k = 2;
  for (const s of slots) { if (V.SLOTS.includes(s)) { p.bag[k++] = V.Items.genEquip(11, (k % 4) + 1, p.cls, s); } }
  p.bag[k++] = V.Items.make('potion_minor', 5);
  for (const id of ['moonbloom', 'aether_shard', 'elixir_res']) if (V.ITEMS[id]) p.bag[k++] = V.Items.make(id, 3);
  for (const id in V.ITEMS) { if (V.ITEMS[id].type === 'junk') { p.bag[k++] = V.Items.make(id, 2); if (k > 16) break; } }
  // несколько заданий
  for (const qid of V.QUEST_ORDER.slice(0, 4)) p.quests.active[qid] = { c: {} };
  V.UI.refreshTracker();
}
function tp(x, z, yaw) { const p = V.Game.player; p.pos.set(x, V.World.height(x, z), z); if (yaw != null) { p.yaw = yaw; V.Game.cam.yaw = yaw; } if (p.pet) p.pet.pos.set(x + 1.5, V.World.height(x + 1.5, z), z); }
function setupCombat() {
  const G = V.Game, C = V.Combat, p = G.player;
  const mobs = V.units.filter((u) => u.kind === 'mob' && !u.dead && u.type === 'wolf' && u.pos.z > 50).sort((a, b) => V.d2xz(a.pos.x, a.pos.z, -58, 95) - V.d2xz(b.pos.x, b.pos.z, -58, 95));
  const m = mobs[0];
  const x = m.pos.x + 9, z = m.pos.z + 3;
  p.pos.set(x, V.World.height(x, z), z);
  const yaw = V.yawTo(p.pos, m.pos); p.yaw = yaw; G.cam.yaw = yaw;
  if (p.pet) p.pet.pos.set(x - 1, V.World.height(x - 1, z + 1), z + 1);
  G.selectTarget(m);
  m.cast = { id: 'fake', ab: { name: 'Призывный вой', interruptible: true }, start: V.T - 3000, end: V.T + 7000, total: 10000 };
  p.cast = { id: 'r_steady', ab: V.ABILITIES.r_steady, t: m, start: V.T - 4000, end: V.T + 6000, total: 10000 };
  for (const [id, ic] of [['b1', '🔥'], ['b2', '🌿'], ['b3', '🛡️'], ['b4', '💨'], ['b5', '✨']]) C.aura(p, p, { id, name: id, icon: ic, dur: 50 });
  C.aura(m, null, { id: 'venom', name: 'Яд', icon: '🐍', dur: 30, debuff: true });
  C.aura(m, null, { id: 'slow', name: 'Замедление', icon: '❄️', dur: 20, debuff: true });
  p.combatUntil = V.T + 30;
  V.UI.log('Получено: <span style="color:#3d8bff">[Плащ лесного дозора]</span>');
  V.UI.log('Рысь кусает Волк: 12 ед. урона.');
  V.UI.log('Задание «Волчья напасть» готово к сдаче.', 'sys');
  V.UI.log('Вы достигли 12 уровня! Открыта новая способность «Шквальная стрельба».', 'sys');
  V.UI.toast('📜 Новое задание: Тень над холмами');
  V.UI.error('Слишком далеко');
}
function setupVillage() {
  const G = V.Game, p = G.player;
  G.selectTarget(null); p.cast = null; p.combatUntil = 0;
  const n = V.NPCS.mirel;
  const x = n.x + 2.5, z = n.z - 3;
  p.pos.set(x, V.World.height(x, z), z);
  const yaw = V.yawTo(p.pos, { x: n.x, z: n.z }); p.yaw = yaw; G.cam.yaw = yaw;
  if (p.pet) p.pet.pos.set(x + 1.2, V.World.height(x + 1.2, z), z);
  const it = p.bag.find((b) => b && b.type === 'equip');
  if (it) V.UI.offerEquip(it);
  V.UI.alert('Вожак стаи вступает в бой!');
}

// Проходит обучение настоящими касаниями: джойстик, поворот камеры, цель, способность, NPC, журнал.
async function tutorialFlow(page, cdp, w, h, tag) {
  const step = () => page.evaluate(() => { const t = document.getElementById('tut'); const m = /Шаг (\d)/.exec(t.textContent); return t.classList.contains('hidden') ? 'hidden' : m ? +m[1] : t.textContent.slice(0, 30); });
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
  const drag = async (x0, y0, dx, dy, holdMs) => {
    await touch('touchStart', [{ x: x0, y: y0, id: 3 }]);
    for (let i = 1; i <= 10; i++) { await touch('touchMove', [{ x: x0 + dx * i / 10, y: y0 + dy * i / 10, id: 3 }]); await page.waitForTimeout(30); }
    await page.waitForTimeout(holdMs);
    await touch('touchEnd', []);
  };
  const waitStep = async (n, what) => {
    const ok = await page.waitForFunction((k) => { const t = document.getElementById('tut'); return k === 'done' ? /пройдено/.test(t.textContent) : new RegExp('Шаг ' + k + ' ').test(t.textContent); }, n, { timeout: 25000 }).then(() => true, () => false);
    if (!ok) note(tag, `обучение: после «${what}» нет перехода к ${n} (сейчас ${await step()})`);
    return ok;
  };
  if ((await step()) !== 1) note(tag, 'обучение начинается не с шага 1');
  await drag(w * 0.18, h * 0.72, 0, -h * 0.15, 1800);
  await waitStep(2, 'ходьба');
  await drag(w * 0.62, h * 0.45, w * 0.25, 0, 100);
  await waitStep(3, 'камера');
  await page.screenshot({ path: path.join(OUT, `${tag}_03b_tutorial_target.png`) });
  await page.evaluate(() => { const u = V.units.find((x) => x.kind === 'npc'); V.Game.selectTarget(u); });
  await waitStep(4, 'цель');
  const ab = await page.locator('#abar .ab[data-slot="0"]').boundingBox();
  await page.touchscreen.tap(ab.x + ab.width / 2, ab.y + ab.height / 2);
  await waitStep(5, 'способность');
  await page.evaluate(() => { V.Game.selectTarget(null); V.Game.talkTo('mirel'); });
  await page.waitForTimeout(200);
  await page.evaluate(() => V.UI.closeWin());
  await waitStep(6, 'разговор');
  await page.screenshot({ path: path.join(OUT, `${tag}_03c_tutorial_quests.png`) });
  const qb = await page.locator('#menubtns [data-open="quests"]').boundingBox();
  await page.touchscreen.tap(qb.x + qb.width / 2, qb.y + qb.height / 2);
  await page.waitForTimeout(200);
  await page.evaluate(() => V.UI.closeWin());
  await waitStep('done', 'журнал');
  const fin = await page.waitForFunction(() => document.getElementById('tut').classList.contains('hidden') && V.settings.tutorialDone, null, { timeout: 25000 }).then(() => true, () => false);
  if (!fin) note(tag, 'обучение не завершилось / флаг не сохранён');
  else console.log('  обучение пройдено касаниями');
}

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  for (const [w, h] of SIZES) {
    const tag = w + 'x' + h + (NOTCH ? 'n' : '') + (SCALE ? '_s' + Math.round(SCALE * 100) : '');
    const phone = h <= 500;
    console.log(`── ${tag} ──`);
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, hasTouch: true, isMobile: true });
    const page = await ctx.newPage();
    page.on('console', (m) => { if (m.type() === 'error') errs.push(tag + ' console: ' + m.text()); });
    page.on('pageerror', (e) => errs.push(tag + ' pageerror: ' + e.message + '\n' + e.stack));
    await page.goto(INDEX);
    await page.waitForFunction(() => window.V && V.Game && V.Game.state === 'menu', null, { timeout: 90000 });
    if (NOTCH) await page.addStyleTag({ content: ':root{--sa-l:30px!important;--sa-r:30px!important;--sa-b:10px!important}' });
    await page.evaluate((sc) => { if (sc) V.Game.setSetting('uiScale', sc); V.UI.resize(); }, SCALE);
    const shot = (name) => page.screenshot({ path: path.join(OUT, `${tag}_${name}.png`) });
    const check = async (name) => {
      const res = await page.evaluate(hudCheck, { phone, min: MIN_TOUCH, minFont: (phone ? 8.5 : 9.5) * Math.min(1, SCALE || 1) });
      for (const pr of res.problems) note(tag, name + ': ' + pr);
      return res;
    };
    const wcheck = async (name) => {
      const res = await page.evaluate(winCheck, { phone, min: MIN_TOUCH, ids: ['win', 'itempop'] });
      for (const pr of res) note(tag, name + ': ' + pr);
    };
    await page.waitForTimeout(400);
    await shot('01_menu');
    await page.evaluate(() => V.Game.openCreate());
    await page.waitForTimeout(300);
    await shot('02_create');
    await page.evaluate(() => { V.Game.onUIAct('c-back'); });
    // новая игра Следопытом: обучение
    await page.evaluate(() => { localStorage.removeItem('velmora_save_v1'); V.Game.create.cls = 'ranger'; V.Game.newGame('Тестировщица', 'ranger', { skin: 0xd9a87a, hair: 0x2a1a10 }); });
    const tutOn = await page.waitForFunction(() => { const t = document.getElementById('tut'); return t && !t.classList.contains('hidden'); }, null, { timeout: 30000 }).then(() => true, () => false);
    if (!tutOn) note(tag, 'обучение не появилось');
    await shot('03_tutorial');
    await check('tutorial');
    const rem = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
    console.log('  rem =', rem);
    if (tutOn && !QUICK) {
      const cdp0 = await ctx.newCDPSession(page);
      if (w === SIZES[0][0] && h === SIZES[0][1]) await tutorialFlow(page, cdp0, w, h, tag);
      else { // кнопка «Пропустить»
        const sk = await page.locator('#tut [data-act="tut-skip"]').boundingBox();
        await page.touchscreen.tap(sk.x + sk.width / 2, sk.y + sk.height / 2);
        await page.waitForTimeout(250);
        const r = await page.evaluate(() => ({ hidden: document.getElementById('tut').classList.contains('hidden'), done: V.settings.tutorialDone }));
        if (!r.hidden || !r.done) note(tag, '«Пропустить» не закрыло обучение ' + JSON.stringify(r));
      }
    }
    // бой
    await page.evaluate(setupHero);
    await page.evaluate(setupCombat);
    await page.waitForTimeout(350);
    await shot('04_hud_combat');
    await check('hud_combat');
    // деревня
    await page.evaluate(setupVillage);
    await page.waitForTimeout(1600);
    await shot('05_hud_village');
    await check('hud_village');
    if (QUICK) { await ctx.close(); continue; }

    // ── долгое нажатие на способность ──
    const cdp = await ctx.newCDPSession(page);
    const touchHold = async (sel, ms, during) => {
      const b = await page.locator(sel).first().boundingBox();
      if (!b) return false;
      const x = b.x + b.width / 2, y = b.y + b.height / 2;
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
      await page.waitForTimeout(ms);
      if (during) await during();
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await page.waitForTimeout(120);
      return true;
    };
    await page.evaluate(() => { const p = V.Game.player; p.cds = {}; p.gcdUntil = 0; p.res = p.resMax; });
    const slot = await page.evaluate(() => V.Game.barAbilities().indexOf('r_mend'));
    const abSel = `#abar .ab[data-slot="${slot}"]`;
    let tipSeen = false;
    await touchHold(abSel, 750, async () => {
      tipSeen = await page.evaluate(() => { const t = document.getElementById('tip'); return !!t && !t.classList.contains('hidden'); });
      await shot('06_tip_ability');
      const pr = await page.evaluate(winCheck, { phone: false, min: 0, ids: ['tip'] });
      for (const x of pr) note(tag, 'tip_ability: ' + x);
    });
    const afterHold = await page.evaluate(() => ({ cd: V.Game.player.cds.r_mend || 0, tip: !document.getElementById('tip') || document.getElementById('tip').classList.contains('hidden') }));
    if (!tipSeen) note(tag, 'подсказка способности не показана при долгом нажатии');
    if (afterHold.cd) note(tag, 'долгое нажатие применило способность');
    if (!afterHold.tip) note(tag, 'подсказка не спряталась после отпускания');
    const b = await page.locator(abSel).boundingBox();
    await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
    await page.waitForTimeout(150);
    const afterTap = await page.evaluate(() => V.Game.player.cds.r_mend || 0);
    if (!afterTap) note(tag, 'короткое нажатие не применило способность');

    // ── трекер → журнал → карта ──
    const trk = await page.locator('#tracker .tq[data-arg]').first().boundingBox().catch(() => null);
    if (trk) {
      await page.touchscreen.tap(trk.x + Math.min(30, trk.width / 2), trk.y + Math.min(10, trk.height / 2));
      await page.waitForTimeout(250);
      const wn = await page.evaluate(() => V.UI.winName());
      if (wn !== 'quests') note(tag, 'тап по трекеру не открыл журнал (' + wn + ')');
      await shot('07_tracker_quests');
      await wcheck('quests_from_tracker');
      const mapBtn = page.locator('#wbody [data-act="q-map"]');
      if (await mapBtn.count()) {
        await mapBtn.first().click();
        await page.waitForTimeout(250);
        await shot('08_quest_map');
        await wcheck('quest_map');
      } else note(tag, 'в журнале нет кнопки «На карте»');
      await page.evaluate(() => V.UI.closeWin());
    } else note(tag, 'трекер заданий не виден');

    // ── окна ──
    const wins = [
      ['char'], ['quests'], ['talents'], ['talents', { tab: 'ab' }], ['map'], ['menu'], ['settings'], ['help'], ['about'],
      ['dialog', { npc: 'mirel' }], ['quest', { npc: 'mirel', qid: '__first' }], ['vendor', { npc: 'elsa' }], ['craft', { npc: 'fenwick' }],
      ['trainer', { npc: 'iris' }], ['stable', { npc: 'bram' }], ['finale'],
    ];
    for (const [name, arg] of wins) {
      await page.evaluate(([n, a]) => {
        const p = V.Game.player;
        if (n === 'craft') p.flags.craft = true;
        if (n === 'quest') { // задание с выбором награды
          const qid = V.QUEST_ORDER.find((q) => V.QUESTS[q].rew.choice) || V.QUEST_ORDER[0];
          p.quests.active[qid] = { c: {} };
          a = { npc: V.QUESTS[qid].giver, qid };
        }
        V.UI.openWin(n, a);
      }, [name, arg || null]);
      await page.waitForTimeout(name === 'map' ? 300 : 150);
      const nm = 'win_' + name + (arg && arg.tab ? '_' + arg.tab : '');
      await shot(nm);
      await wcheck(nm);
    }
    // предмет: долгое нажатие → подсказка, короткое → окно предмета
    await page.evaluate(() => V.UI.openWin('char'));
    await page.waitForTimeout(150);
    let itemTip = false;
    await touchHold('#wbody .bag .slot[data-act="item"]', 750, async () => {
      itemTip = await page.evaluate(() => { const t = document.getElementById('tip'); return !!t && !t.classList.contains('hidden'); });
      await shot('win_char_tip');
    });
    const popAfterHold = await page.evaluate(() => !document.getElementById('itempop').classList.contains('hidden'));
    if (!itemTip) note(tag, 'подсказка предмета не показана при долгом нажатии');
    if (popAfterHold) note(tag, 'долгое нажатие на предмет открыло окно предмета');
    await page.evaluate(() => V.UI.closeItemPop());
    const sb = await page.locator('#wbody .bag .slot[data-act="item"]').nth(2).boundingBox();
    await page.touchscreen.tap(sb.x + sb.width / 2, sb.y + sb.height / 2);
    await page.waitForTimeout(200);
    const popAfterTap = await page.evaluate(() => !document.getElementById('itempop').classList.contains('hidden'));
    if (!popAfterTap) note(tag, 'короткое нажатие на предмет не открыло окно предмета');
    await shot('win_itempop');
    await wcheck('itempop');
    await page.evaluate(() => { V.UI.closeItemPop(); V.UI.closeWin(); });
    await ctx.close();
  }
  await browser.close();
  console.log(errs.length ? 'ERRORS:\n' + errs.slice(0, 30).join('\n') : 'ERRORS: none');
  console.log(problems.length ? `LAYOUT PROBLEMS: ${problems.length}` : 'LAYOUT PROBLEMS: none');
  console.log('screenshots:', OUT);
  process.exit(errs.length || problems.length ? 1 : 0);
})();
