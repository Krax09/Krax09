// Быстрая проверка: игра запускается, нет ошибок JS, draw calls в бюджете, скриншоты меню/создания/игры.
// Запуск из корня репозитория: node velmora/tests/smoke.js [папка_для_скриншотов] [класс]
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');
const OUT = path.resolve(process.argv[2] || 'velmora/tests/out');
const CLS = process.argv[3] || 'vanguard';
const INDEX = 'file://' + path.resolve(__dirname, '../www/index.html');
fs.mkdirSync(OUT, { recursive: true });
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 800, height: 360 }, deviceScaleFactor: 1 });
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  page.on('pageerror', (e) => errs.push('pageerror: ' + e.message + '\n' + e.stack));
  const t0 = Date.now();
  await page.goto(INDEX);
  await page.waitForFunction(() => window.V && V.Game && V.Game.state === 'menu', null, { timeout: 60000 });
  console.log('menu after', Date.now() - t0, 'ms');
  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(OUT, '01_menu.png') });
  await page.click('#btn-new');
  await page.waitForTimeout(500);
  await page.evaluate((cls) => { const b = document.querySelector(`[data-act="c-class"][data-arg="${cls}"]`); if (b) b.click(); }, CLS);
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(OUT, '02_create.png') });
  await page.click('[data-act="c-start"]');
  await page.waitForTimeout(2500);
  await page.screenshot({ path: path.join(OUT, '03_play.png') });
  const info = await page.evaluate(() => ({ cls: V.Game.player.cls, units: V.units.length, calls: V.Game.renderer.info.render.calls, tris: V.Game.renderer.info.render.triangles }));
  console.log(JSON.stringify(info));
  // подземелье
  await page.evaluate(() => { const p = V.Game.player; p.pos.set(1000, 0, -8); p.pos.y = V.World.height(1000, -8); });
  await page.waitForTimeout(1500);
  const dcalls = await page.evaluate(() => V.Game.renderer.info.render.calls);
  await page.screenshot({ path: path.join(OUT, '04_dungeon.png') });
  console.log('dungeon calls', dcalls);
  const bad = info.calls > 150 || dcalls > 250;
  console.log(errs.length ? 'ERRORS:\n' + errs.slice(0, 30).join('\n') : 'ERRORS: none');
  if (bad) console.log('WARN: draw calls over budget');
  await browser.close();
  process.exit(errs.length ? 1 : 0);
})();
