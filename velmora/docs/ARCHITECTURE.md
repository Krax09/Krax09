# Вельмора: архитектура для разработчиков и агентов

Прочитайте этот файл целиком, прежде чем менять код игры. Состав команды агентов и порядок их работы — в `AGENTS.md`.

## Главные правила проекта

1. **Оригинальная игра.** «Вельмора: Хроники Осколков» — самостоятельная одиночная 3D-RPG в жанре фэнтези-MMORPG.
   Нельзя использовать названия, персонажей, расы, локации, способности, тексты, музыку, логотипы или узнаваемый
   визуальный стиль существующих игр (World of Warcraft, Warcraft и любых других). Всё новое придумывайте сами.
2. **Только офлайн.** Игра грузится в Android WebView из `file:///android_asset/www/index.html`. Нет сервера, нет сети,
   нет CDN, нет ES-модулей (`import`), нет `fetch` локальных файлов. Только классические `<script>` в порядке из
   `index.html`, всё в глобальном пространстве имён `window.V`.
3. **Слабые телефоны.** WebGL 1/2 через three.js r149 (`www/vendor/three.min.js`, глобальный `THREE`). Бюджет:
   ≤ 150 draw calls в обычной сцене, ≤ 250 в подземелье. Без постобработки, требующей float-текстур. Новые меши
   статики пропускайте через `V.Models.bakeGroup` или используйте `THREE.InstancedMesh`.
4. **Язык игры — русский.** Все тексты для игрока на русском, с правильными склонениями (`V.plural`).
5. **Сохранения совместимы.** Ключ `velmora_save_v1`. Новые поля сохранения добавляйте с значениями по умолчанию при
   загрузке, старые сохранения должны открываться.
6. **Нет внешних ассетов.** Модели процедурные (low-poly, цвета вершин), звук — WebAudio-синтез, иконки — эмодзи.

## Файлы

| Файл | Модуль | Что внутри |
|---|---|---|
| `www/index.html` | — | весь CSS и DOM: загрузка, меню, создание героя, HUD, окна, джойстик |
| `www/js/core.js` | `V` | утилиты (`rand`, `clamp`, `d2`, `yawTo`), ГПСЧ `V.rng`, шум `noise/fbm`, шина событий `V.on/V.emit`, `V.Store` (Android SharedPreferences → localStorage), `V.vibrate` |
| `www/js/data.js` | данные | `V.CLASSES`, `V.ABILITIES` (игрок, общие, мобы), `V.TALENTS`, `V.SLOTS`, `V.ITEMS`, `V.RECIPES`, `V.NAMED`, `V.MOBS`, `V.SPAWNS`, `V.DUNGEON_SPAWNS`, `V.NPCS`, `V.QUESTS`, `V.NODES`, `V.NODE_SPAWNS`, `V.ZONES` |
| `www/js/audio.js` | `V.Audio` | процедурные звуки `sfx(name)` и генеративная музыка `music(mode)`: world/night/dungeon/boss/menu |
| `www/js/models.js` | `V.Models` | кэш материалов/геометрии, сборщики моделей (гуманоид, четвероногие, паук, голем, призрак, древень, элементаль, заяц), `build`, `animate`, `bakeGroup` |
| `www/js/world.js` | `V.World` | карта высот (`height(x,z)`), зоны, дороги, вода, небо, деревня, лагерь, топь, холмы, шахта-подземелье (`ROOMS`, `PORTALS`), коллизии (`collide`), растительность, мини-карта |
| `www/js/fx.js` | `V.FX` | частицы, вспышки, снаряды, телеграфы атак по площади, кольцо выбора цели |
| `www/js/combat.js` | `V.Combat` | класс `Unit`, характеристики (`recalc`), урон/лечение, ауры, угроза, применение способностей, ИИ мобов и питомца, сценарии боссов `C.SCRIPTS`, `makeMob` |
| `www/js/items.js` | `V.Items` | генерация снаряжения, оценка, добыча, подсказки |
| `www/js/ui.js` | `V.UI` | HUD, рамки, панель способностей, всплывающий урон, таблички имён, окна `WINS.*` |
| `www/js/input.js` | `V.Input` | джойстик, камера пальцем, щипок, кнопки HUD, клавиатура |
| `www/js/game.js` | `V.Game` | инициализация, игровой цикл, игрок, задания, опыт, инвентарь, сохранения, камера, день/ночь |

## Ключевые механики

- Время: `V.T` — игровые секунды. Цикл в `game.js` (`loop`) обновляет мир, юнитов, ИИ, FX и UI.
  Пока открыто окно, симуляция стоит на паузе.
- Классы: Страж (ярость), Арканист (мана), Следопыт (концентрация, питомец-рысь), Теневой клинок (энергия + приёмы
  серии). По 8 способностей, открываются на уровнях 1, 1, 2, 4, 6, 8, 10, 12. Таланты на 5/10/15 (3 ряда × 3).
- Бой: ГКД 1.2 с, `C.canUse` → `C.use` → `ab.run`. Урон через `C.dmg` (уклонение, крит, броня, поглощение,
  угроза, вампиризм). Ауры `C.aura` с `mods`, DoT/HoT `C.dot`, контроль `C.stun`, прерывание `C.interrupt`.
- Телеграфы: `C.tele({owner, at, radius, cone?, yaw?, time, follow?, color, label, fn})`, активные в `C.teles`.
- ИИ: `C.ai` (idle → combat → evade), агрессия `C.aggroRange`, социальная агрессия в `C.engage`,
  сброс по поводку. Боссы: `C.SCRIPTS[id].update(m, dt)`.
- Мир 440×440 единиц, деревня около (0, 110). Подземелье — отдельная область около x = 1000.
- Уровень максимум 15, `V.xpNeed(L)`.

## Как проверять

Тесты — Playwright в headless Chromium (в окружении уже установлен, `require('playwright')`, `playwright install`
не запускать). WebGL работает через SwiftShader:

```js
const { chromium } = require('playwright');
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 800, height: 360 } });
page.on('pageerror', (e) => console.log('pageerror', e.message));
await page.goto('file://' + require('path').resolve('velmora/www/index.html'));
await page.waitForFunction(() => window.V && V.Game && V.Game.state === 'menu', null, { timeout: 60000 });
await page.evaluate(() => { localStorage.clear(); V.Game.newGame('Тест', 'vanguard', { skin: 0xd9a87a, hair: 0x2a1a10 }); });
```

Полезно: `V.Game.player`, `V.units`, `V.Game.renderer.info.render.calls`, `V.Game.selectTarget(u)`,
`V.Game.useAbility(id)`, `V.Game.gainXp(n)`, `V.Game.save()`, `V.UI.openWin('char')`.
Готовые сценарии: `velmora/tests/smoke.js` (запуск, ошибки, draw calls, скриншоты) и
`velmora/tests/playthrough.js <класс>` (бот проходит всю цепочку заданий).

Перед сдачей работы:
1. `node --check` для каждого изменённого JS-файла.
2. `node velmora/tests/smoke.js` — без `pageerror`, draw calls в бюджете.
3. Посмотреть скриншот(ы) своей области.
4. Сборка APK: `./velmora/tools/build_apk.sh` (Debian-пакеты Android SDK; см. README).
