// Вельмора — главный модуль: цикл, игрок, камера, квесты, лут, уровни, сохранения, день/ночь.
'use strict';
(function (V) {
  const G = {};
  V.Game = G;
  const C = V.Combat;
  const SAVE_KEY = 'velmora_save_v1', BAK_KEY = 'velmora_save_v1_bak', SET_KEY = 'velmora_settings';
  const SAVE_SCHEMA = 2; // версия схемы сохранения (сохранения 1.0.0 — без поля schema, это схема 1)
  const MAX_DT = 0.05; // ограничение шага симуляции (с): при FPS < 20 игра замедляется, а не «прыгает»
  G.SAVE_KEY = SAVE_KEY; G.BAK_KEY = BAK_KEY; G.SAVE_SCHEMA = SAVE_SCHEMA;
  G.state = 'loading';
  G.nodes = [];
  G.spawns = [];
  G.timers = [];
  G.fps = 0;
  G.cam = { yaw: 0, pitch: 0.38, dist: 9, shake: 0 };
  let renderer, scene, camera, hemi, sun, lastTs = 0, frames = 0, fpsT = 0, saveT = 0, cullT = 0, slowT = 0, zone = null, envDungeon = null;
  let preview = null, menuYaw = 0, menuDrag = null;
  let resetDt = true; // следующий кадр начинается с номинального dt (после загрузки, паузы, долгого кадра)
  const tmp = new THREE.Vector3(), camTgt = new THREE.Vector3(), camDir = new THREE.Vector3(), camPos = new THREE.Vector3();
  const unitsBuf = [];

  // Общие материалы и геометрии из кэша V.Models помечаются как общие, чтобы V.dispose их не освобождал.
  (function tagModelCaches() {
    const M = V.Models;
    if (!M || M._sharedTagged) return;
    M._sharedTagged = true;
    const mat = M.mat, geo = M.geo;
    M.mat = function () { return V.markShared(mat.apply(this, arguments)); };
    M.geo = function () { return V.markShared(geo.apply(this, arguments)); };
  })();

  // ───────────── Настройки ─────────────
  // adaptiveRes: 'auto' — адаптивное разрешение включено (кроме автотестов: navigator.webdriver), true/false — принудительно.
  const DEF_SET = { quality: 'medium', music: 0.5, sfx: 0.75, sens: 1, autoApproach: true, vibro: true, fps: false, adaptiveRes: 'auto', uiScale: 1, tutorialDone: false };
  V.settings = Object.assign({}, DEF_SET, V.Store.load(SET_KEY) || {});
  G.setSetting = function (k, v) {
    if (v === 'true') v = true; else if (v === 'false') v = false; else if (!isNaN(+v) && k !== 'quality') v = +v;
    V.settings[k] = v;
    V.Store.save(SET_KEY, V.settings);
    V.Audio.applyVolume();
    if (k === 'quality') applyQuality();
    document.getElementById('fps').style.display = V.settings.fps ? '' : 'none';
  };
  function applyQuality() {
    const q = V.settings.quality;
    const pr = Math.min(window.devicePixelRatio || 1, q === 'high' ? 2 : q === 'medium' ? 1.4 : 1);
    AR.base = pr; AR.cur = pr; AR.min = pr * AR.MIN_K; AR.ceil = pr; AR.ceilUntil = 0;
    renderer.setPixelRatio(pr);
    AR.lastSet = performance.now();
    arReset(3);
    renderer.shadowMap.enabled = q === 'high';
    if (sun) sun.castShadow = q === 'high';
    G.viewDist = q === 'low' ? 110 : q === 'medium' ? 150 : 190;
    onResize();
  }

  // ───────────── Адаптивное разрешение ─────────────
  // Средний FPS за окно WIN секунд: < LOW — pixelRatio понижается шагами до MIN_K от базового (из applyQuality),
  // > HIGH — возвращается к базовому. setPixelRatio — не чаще раза в GAP секунд. Если после повышения FPS снова
  // упал, выше этого значения не поднимаемся CEIL_HOLD секунд (нет «качелей»).
  const AR = { base: 1, cur: 1, min: 0.6, MIN_K: 0.6, LOW: 28, HIGH: 50, WIN: 2.5, GAP: 2, CEIL_HOLD: 30,
    DOWN: 0.85, UP: 1.1, frames: 0, time: 0, warm: 0, avg: 0, lastSet: 0, ceil: 1, ceilUntil: 0, lastDir: 0, changes: 0 };
  G.adaptive = AR;
  function arEnabled() {
    const a = V.settings.adaptiveRes;
    if (a === true || a === false) return a;
    return !navigator.webdriver;
  }
  function arReset(warm) { AR.frames = 0; AR.time = 0; AR.warm = warm || 0; }
  function arSetRatio(pr, now) {
    pr = Math.round(pr * 100) / 100;
    if (Math.abs(pr - AR.cur) < 0.01) return;
    AR.lastDir = pr < AR.cur ? -1 : 1;
    AR.cur = pr; AR.lastSet = now; AR.changes++;
    renderer.setPixelRatio(pr);
  }
  function arUpdate(dtReal) {
    if (!arEnabled()) { if (AR.cur !== AR.base) arSetRatio(AR.base, performance.now()); return; }
    if (AR.warm > 0) { AR.warm -= dtReal; return; }
    AR.frames++; AR.time += dtReal;
    if (AR.time < AR.WIN) return;
    AR.avg = AR.frames / AR.time;
    AR.frames = 0; AR.time = 0;
    const now = performance.now();
    if (now - AR.lastSet < AR.GAP * 1000) return;
    if (AR.avg < AR.LOW && AR.cur > AR.min + 0.005) {
      // упали сразу после повышения — запомнить потолок
      if (AR.lastDir > 0) { AR.ceil = AR.cur; AR.ceilUntil = now + AR.CEIL_HOLD * 1000; }
      arSetRatio(Math.max(AR.min, AR.cur * AR.DOWN), now);
    } else if (AR.avg > AR.HIGH && AR.cur < AR.base - 0.005) {
      const cap = now < AR.ceilUntil ? Math.min(AR.base, AR.ceil * 0.97) : AR.base;
      if (AR.cur < cap - 0.005) arSetRatio(Math.min(cap, AR.cur * AR.UP), now);
    }
  }

  // ───────────── Инициализация ─────────────
  G.init = function () {
    const canvas = document.getElementById('c');
    const q = V.settings.quality;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: q !== 'low', powerPreference: 'high-performance' });
    } catch (e) {
      document.getElementById('loadtext').textContent = 'Ошибка: WebGL недоступен на этом устройстве.';
      return;
    }
    renderer.setClearColor(0x87a8c8);
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    G.renderer = renderer;
    scene = new THREE.Scene(); G.scene = scene;
    scene.fog = new THREE.Fog(0xbcd8e8, 60, 160);
    camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.3, 500);
    G.camera = camera;
    hemi = new THREE.HemisphereLight(0xdde8ff, 0x4a4030, 0.75); scene.add(hemi);
    sun = new THREE.DirectionalLight(0xfff2dd, 0.9); sun.position.set(60, 100, 40); scene.add(sun); scene.add(sun.target);
    sun.shadow.mapSize.set(1024, 1024);
    const sc = sun.shadow.camera; sc.left = -40; sc.right = 40; sc.top = 40; sc.bottom = -40; sc.near = 1; sc.far = 250;
    G.sun = sun; G.hemi = hemi;
    applyQuality();
    window.addEventListener('resize', onResize);
    const steps = [
      ['Создание мира…', () => { V.World.build(scene, q); if (V.Models.vcMat) V.markShared(V.Models.vcMat); }],
      ['Заселение земель…', () => { V.FX.init(scene); spawnNpcs(); spawnMobs(); spawnNodes(); }],
      ['Подготовка интерфейса…', () => { V.UI.init(); V.Input.init(); }],
    ];
    let i = 0;
    const next = () => {
      if (i >= steps.length) { onLoaded(); return; }
      const [txt, fn] = steps[i++];
      document.getElementById('loadtext').textContent = txt;
      document.getElementById('loadbar').style.width = Math.round(i / steps.length * 100) + '%';
      setTimeout(() => { try { fn(); } catch (e) { V.reportError(e, 'загрузка'); document.getElementById('loadtext').textContent = 'Ошибка загрузки: ' + e.message; return; } next(); }, 30);
    };
    next();
  };
  function onLoaded() {
    document.getElementById('loading').classList.add('hidden');
    G.toMainMenu();
    resetDt = true;
    requestAnimationFrame(loop);
    window.onAndroidBack = () => G.onBack();
    // Жизненный цикл: сворачивание (visibilitychange) и пауза Activity (onAndroidPause) останавливают симуляцию.
    // Возврат: страница снова видима, onAndroidResume (если Android-часть его вызывает), фокус или касание.
    window.onAndroidPause = () => G.pause('android');
    window.onAndroidResume = () => G.resume('android');
    document.addEventListener('visibilitychange', () => { if (document.hidden) G.pause('hidden'); else G.resume(); });
    window.addEventListener('pagehide', () => G.pause('hidden'));
    window.addEventListener('pageshow', () => { if (!document.hidden) G.resume(); });
    window.addEventListener('focus', () => { if (!document.hidden) G.resume('android'); });
    const wake = () => { if (pauseReasons.size && !document.hidden) G.resume(); };
    window.addEventListener('pointerdown', wake, true);
    window.addEventListener('keydown', wake, true);
    document.getElementById('fps').style.display = V.settings.fps ? '' : 'none';
    G.dayT = 0.36;
    V.flushErrors();
  }
  function onResize() {
    const w = window.innerWidth, h = window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
    if (V.UI.resize) V.UI.resize();
    arReset(1);
  }

  // ───────────── Пауза при сворачивании ─────────────
  const pauseReasons = new Set();
  G.isPaused = () => pauseReasons.size > 0;
  G.pause = function (reason) {
    reason = reason || 'hidden';
    const was = pauseReasons.size > 0;
    pauseReasons.add(reason);
    if (was) return;
    if (G.state === 'play') { try { G.save(false); } catch (e) { V.reportError(e, 'сохранение при паузе'); } }
    V.call(V.Input, 'reset'); // палец, лежавший на джойстике при сворачивании, не «залипает»
    V.call(V.Audio, 'suspend');
    V.emit('pause', reason);
  };
  // resume(reason) снимает одну причину; без аргумента — все (страница снова видима).
  G.resume = function (reason) {
    if (!pauseReasons.size) return;
    if (reason) pauseReasons.delete(reason); else pauseReasons.clear();
    if (pauseReasons.size) return;
    resetDt = true; // первый кадр после паузы — без скачка времени
    arReset(2);
    V.call(V.Audio, 'resume');
    V.emit('resume');
  };

  // ───────────── NPC, мобы, узлы ─────────────
  function spawnNpcs() {
    for (const id in V.NPCS) {
      const n = V.NPCS[id];
      const u = new V.Unit({ name: n.name, kind: 'npc', faction: 'friendly', level: 20, x: n.x, z: n.z, model: 'humanoid', modelOpts: { look: n.look } });
      u.npcId = id; u.title = n.title; u.maxHp = u.hp = 1000;
      u.yaw = V.yawTo(u.pos, { x: 0, z: 110 }) + (id === 'mirel' ? Math.PI : 0);
      if (id === 'olvin' || id === 'kaira' || id === 'borin') u.yaw = V.yawTo(u.pos, { x: 0, z: 0 });
      V.units.push(u);
    }
  }
  function spawnMobs() {
    const rng = V.rng(777);
    for (const s of V.SPAWNS.concat(V.DUNGEON_SPAWNS)) {
      for (let i = 0; i < s[4]; i++) {
        const p = s[3] > 0 ? V.World.randomPoint(s[1], s[2], s[3], rng) : { x: s[1], z: s[2] };
        const sp = { type: s[0], x: p.x, z: p.z, unit: null, respawnAt: 0 };
        G.spawns.push(sp);
        spawnAt(sp);
      }
    }
  }
  function spawnAt(sp) {
    const u = C.makeMob(sp.type, sp.x, sp.z);
    u.spawn = sp; sp.unit = u; sp.respawnAt = 0;
    if (V.settings.quality === 'high') u.root.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    return u;
  }
  G.spawnAdd = function (type, x, z, level) {
    const p = V.World.randomPoint(x, z, 2);
    const u = C.makeMob(type, p.x, p.z, level);
    u.isAdd = true; u.idleSince = 0;
    return u;
  };
  // Удалить юнита из мира и освободить его GPU-ресурсы (общие материалы/геометрии из кэша не трогаются).
  G.destroyUnit = function (u) {
    if (!u) return;
    u.remove();
    disposeModel(u.P);
    if (u.spawn && u.spawn.unit === u) u.spawn.unit = null;
    if (G.player && G.player.target === u) G.selectTarget(null);
  };
  // У модели V.Models.build собственные только склеенные bakeGroup геометрии (материал V.Models.vcMat)
  // и пятно тени P.shadow; остальное — из общего кэша.
  function disposeModel(P) {
    if (!P || !P.root) return;
    if (P.root.parent) P.root.parent.remove(P.root);
    const own = new Set();
    P.root.traverse((o) => {
      if (!o.isMesh) return;
      if ((o.material === V.Models.vcMat || o.userData.ownRig) && o.geometry && !V.isShared(o.geometry)) own.add(o.geometry);
      if (o.userData.ownRig) own.add(o.material); // склеенный меш модели (V.Models.rig): свой материал
    });
    if (P.shadow) { own.add(P.shadow.geometry); own.add(P.shadow.material); }
    V.dispose(P.root, { test: (r) => own.has(r) && !V.isShared(r) });
  }
  G.disposeModel = disposeModel;
  function nodeMesh(type) {
    const g = new THREE.Group();
    const M = V.Models;
    if (type === 'moonbloom') {
      const stem = new THREE.Mesh(M.geo('box', 0.06, 0.6, 0.06), M.mat(0x3a7a2a)); stem.position.y = 0.3; g.add(stem);
      for (let i = 0; i < 5; i++) {
        const a = i / 5 * Math.PI * 2;
        const pt = new THREE.Mesh(M.geo('box', 0.22, 0.05, 0.12), M.mat(0xf0e0ff, { emissive: 0x6a4a8a }));
        pt.position.set(Math.cos(a) * 0.14, 0.62, Math.sin(a) * 0.14); pt.rotation.y = -a; g.add(pt);
      }
      const c = new THREE.Mesh(M.geo('sph', 0.08, 6, 4), M.mat(0xffffaa, { emissive: 0xaaaa44 })); c.position.y = 0.64; g.add(c);
      for (let i = 0; i < 3; i++) { const l = new THREE.Mesh(M.geo('box', 0.25, 0.03, 0.1), M.mat(0x4a8a3a)); l.position.set(0, 0.15 + i * 0.12, 0); l.rotation.y = i * 2; g.add(l); }
    } else if (type === 'aether_shard') {
      for (let i = 0; i < 4; i++) {
        const k = new THREE.Mesh(M.geo('oct', 0.35), M.mat(0x88e8ff, { emissive: 0x2288aa }));
        k.position.set(V.rand(-0.4, 0.4), 0.4, V.rand(-0.4, 0.4)); k.scale.set(0.6, 1.4 + Math.random(), 0.6); k.rotation.set(V.rand(-0.3, 0.3), Math.random() * 3, V.rand(-0.3, 0.3)); g.add(k);
      }
      const r = new THREE.Mesh(M.geo('ico', 0.7), M.mat(0x6a6a70)); r.position.y = 0.1; r.scale.y = 0.5; g.add(r);
    } else {
      const b = new THREE.Mesh(M.geo('box', 1, 0.8, 0.8), M.mat(0x8a6a3a)); b.position.y = 0.4; g.add(b);
      const s = new THREE.Mesh(M.geo('box', 0.35, 0.35, 0.02), M.mat(0x2a5aaa)); s.position.set(0, 0.45, 0.41); g.add(s);
      for (const y of [0.1, 0.7]) { const st = new THREE.Mesh(M.geo('box', 1.02, 0.08, 0.82), M.mat(0x5a3a1a)); st.position.y = y; g.add(st); }
    }
    return g;
  }
  function spawnNodes() {
    const rng = V.rng(4242);
    for (const s of V.NODE_SPAWNS) {
      for (let i = 0; i < s[4]; i++) {
        const p = V.World.randomPoint(s[1], s[2], s[3], rng);
        const nd = { id: V.uid(), type: s[0], def: V.NODES[s[0]], pos: new THREE.Vector3(p.x, V.World.height(p.x, p.z), p.z), active: true, respawnAt: 0 };
        nd.mesh = nodeMesh(s[0]);
        nd.mesh.position.copy(nd.pos); nd.mesh.rotation.y = rng() * 6;
        scene.add(nd.mesh);
        G.nodes.push(nd);
      }
    }
  }

  // ───────────── Меню и создание персонажа ─────────────
  G.toMainMenu = function () {
    G.state = 'menu';
    for (const u of V.units) if (u.root) u.root.visible = !V.World.inDungeon(u.pos);
    if (G.player) { removePlayer(); }
    V.Input.reset();
    V.UI.showScreen('menu');
    const r = G.readSave();
    const s = r.data;
    const cont = document.getElementById('btn-continue');
    cont.disabled = false;
    if (s) {
      cont.style.display = '';
      cont.innerHTML = `▶ Продолжить <small>${V.esc(s.name)} — ${V.CLASSES[s.cls].name}, ${s.level} ур.${r.source === 'backup' ? ' · резервная копия' : ''}</small>`;
    } else if (r.corrupt) {
      // основное и резервное сохранения не читаются — сообщаем, кнопка неактивна
      cont.style.display = '';
      cont.disabled = true;
      cont.innerHTML = '⚠ Сохранение повреждено <small>восстановить не удалось — начните новую игру</small>';
    } else cont.style.display = 'none';
    V.Audio.music('menu');
    setEnv(false);
  };
  function removePlayer() {
    const p = G.player;
    if (G.mountModel) { disposeModel(G.mountModel); G.mountModel = null; }
    if (p.pet) G.destroyUnit(p.pet);
    G.player = null;
    G.destroyUnit(p);
    G.approach = null; G.queued = null; G.gatherNode = null;
    // сбросить состояние мобов
    for (const u of V.units) if (u.kind === 'mob') { if (u.ai.state === 'combat') C.evade(u); u.threat.clear(); }
  }
  G.menuDrag = function (e, ph) {
    if (G.state !== 'create') return;
    if (ph === 'down') menuDrag = e.clientX;
    else if (ph === 'move' && menuDrag != null) { menuYaw += (e.clientX - menuDrag) * 0.01; menuDrag = e.clientX; }
    else menuDrag = null;
  };
  const SKINS = [0xf0c8a0, 0xd9a87a, 0xa8784a, 0x6a4a30, 0xc8d8b0];
  const HAIRS = [0x2a1a10, 0x6a3a1a, 0xc89a4a, 0xdddddd, 0x8a2a1a, 0x2a2a4a];
  G.create = { cls: 'vanguard', skin: 1, hair: 0, name: '' };
  G.randomName = function () {
    const a = ['Ал', 'Бор', 'Вел', 'Гор', 'Дар', 'Эл', 'Ир', 'Кай', 'Лор', 'Мир', 'Нор', 'Ор', 'Рин', 'Сел', 'Тор', 'Ул', 'Фен', 'Хал', 'Ян', 'Зар', 'Вес', 'Лиа'];
    const b = ['ан', 'ин', 'ор', 'ель', 'ира', 'он', 'ар', 'ис', 'ен', 'ая', 'ард', 'ина', 'ус', 'ея'];
    return V.pick(a) + V.pick(b) + (Math.random() < 0.3 ? V.pick(['', 'ок', 'ет']) : '');
  };
  G.openCreate = function () {
    G.state = 'create';
    V.UI.showScreen('create');
    if (!G.create.name) G.create.name = G.randomName();
    document.getElementById('cname').value = G.create.name;
    renderCreate();
  };
  function renderCreate() {
    const c = G.create;
    document.getElementById('classes').innerHTML = Object.values(V.CLASSES).map((k) => `<div class="ccard ${c.cls === k.id ? 'on' : ''}" data-act="c-class" data-arg="${k.id}"><div class="cic">${k.icon}</div><b>${k.name}</b><small>${k.role}</small></div>`).join('');
    const k = V.CLASSES[c.cls];
    document.getElementById('cdesc').innerHTML = `<b style="color:${k.color}">${k.name}</b> — ${k.desc}<br><small>Ресурс: ${k.resName}. Способности: ${k.abilities.map((a) => V.ABILITIES[a].icon).join(' ')}</small>`;
    document.getElementById('cskin').innerHTML = SKINS.map((s, i) => `<i class="sw ${c.skin === i ? 'on' : ''}" style="background:#${s.toString(16).padStart(6, '0')}" data-act="c-skin" data-arg="${i}"></i>`).join('');
    document.getElementById('chair').innerHTML = HAIRS.map((s, i) => `<i class="sw ${c.hair === i ? 'on' : ''}" style="background:#${s.toString(16).padStart(6, '0')}" data-act="c-hair" data-arg="${i}"></i>`).join('');
    buildPreview();
  }
  function palette() { return { skin: SKINS[G.create.skin], hair: HAIRS[G.create.hair], hood: G.create.cls === 'arcanist' } }
  function dropPreview() { if (preview) { disposeModel(preview); preview = null; } }
  function buildPreview() {
    dropPreview();
    preview = V.Models.build('humanoid', { look: V.Models.playerLook(G.create.cls, palette()) });
    preview.root.position.set(0, V.World.height(0, 120), 120);
    scene.add(preview.root);
    for (const u of V.units) if (u.root) u.root.visible = false;
  }
  G.onUIAct = function (act, arg) {
    if (act === 'c-class') { G.create.cls = arg; renderCreate(); }
    if (act === 'c-skin') { G.create.skin = +arg; renderCreate(); }
    if (act === 'c-hair') { G.create.hair = +arg; renderCreate(); }
    if (act === 'c-random') { G.create.name = G.randomName(); document.getElementById('cname').value = G.create.name; }
    if (act === 'c-back') { dropPreview(); G.toMainMenu(); }
    if (act === 'c-start') {
      const nm = document.getElementById('cname').value.trim().slice(0, 16) || G.randomName();
      dropPreview();
      G.newGame(nm, G.create.cls, palette());
    }
    if (act === 'm-new') {
      const s = G.readSave().data;
      const el = document.getElementById('btn-new');
      if (s && el.dataset.confirm !== '1') { el.dataset.confirm = '1'; el.innerHTML = 'Новая игра <small>сохранение будет перезаписано — нажмите ещё раз</small>'; return; }
      el.dataset.confirm = ''; el.innerHTML = '✦ Новая игра';
      G.openCreate();
    }
    if (act === 'm-continue') G.continueGame();
    if (act === 'm-settings') { V.UI.showScreen('hud'); document.getElementById('hud').classList.add('hidden'); V.UI.openWin('settings'); G._settingsFromMenu = true; }
    if (act === 'm-about') { V.UI.showScreen('hud'); document.getElementById('hud').classList.add('hidden'); V.UI.openWin('about'); G._settingsFromMenu = true; }
  };
  G.onWinClosed = function () {
    if (G._settingsFromMenu) { G._settingsFromMenu = false; V.UI.showScreen('menu'); }
  };

  // ───────────── Игрок ─────────────
  function createPlayer(d) {
    const p = new V.Unit({ name: d.name, kind: 'player', faction: 'player', level: d.level || 1, x: d.pos ? d.pos.x : 3, z: d.pos ? d.pos.z : 86, model: 'humanoid', modelOpts: { look: V.Models.playerLook(d.cls, d.pal) } });
    p.cls = d.cls; p.pal = d.pal;
    p.xp = d.xp || 0; p.gold = d.gold || 0;
    p.gear = d.gear || {};
    p.bag = d.bag || new Array(24).fill(null);
    while (p.bag.length < 24) p.bag.push(null);
    p.talents = d.talents || [-1, -1, -1];
    p.quests = d.quests || { active: {}, done: [] };
    p.flags = d.flags || {};
    p.rewardCache = d.rewardCache || {};
    p.radius = 0.5;
    p.yaw = d.yaw != null ? d.yaw : 0;
    p.playtime = d.playtime || 0;
    if (V.settings.quality === 'high') p.root.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    C.recalc(p);
    p.hp = d.hp ? Math.min(d.hp, p.maxHp) : p.maxHp;
    p.res = d.res != null ? d.res : (p.resType === 'rage' ? 0 : p.resMax);
    V.units.push(p);
    G.player = p;
    if (V.CLASSES[p.cls].pet) {
      const pet = new V.Unit({ name: 'Рысь', kind: 'pet', faction: 'player', level: p.level, x: p.pos.x + 1.5, z: p.pos.z, model: 'lynx' });
      pet.owner = p; pet.radius = 0.5; pet.hp = 1; p.pet = pet;
      C.recalcPet(p); pet.hp = pet.maxHp;
      V.units.push(pet);
    }
    p.pos.y = V.World.height(p.pos.x, p.pos.z);
    return p;
  }
  G.newGame = function (name, cls, pal) {
    V.Store.remove(SAVE_KEY); V.Store.remove(BAK_KEY);
    lastSaveRaw = '';
    const k = V.CLASSES[cls];
    const gear = { weapon: V.Items.genEquip(1, 0, cls, 'weapon'), chest: V.Items.genEquip(1, 0, cls, 'chest') };
    const bag = new Array(24).fill(null);
    bag[0] = V.Items.make('potion_minor', 3); bag[1] = V.Items.make('bread', 3);
    createPlayer({ name, cls, pal, level: 1, gear, bag, gold: 5 });
    startPlay(true);
    V.UI.log(`Добро пожаловать в Вельмору, ${V.esc(name)}! Поговорите со <b>Старейшиной Мирель</b> у колодца (над ней <b class="qa">!</b>).`, 'sys');
    if (k.pet) V.UI.log('Рядом с вами — верная рысь. Она атакует вашу цель.', 'sys');
    G.save(false);
  };
  G.continueGame = function () {
    const r = G.readSave();
    const s = r.data;
    if (!s) { if (r.corrupt) V.UI.error('Сохранение повреждено'); return; }
    V.setUid((s.uidMax || 0) + 1);
    createPlayer(s);
    if (s.dayT != null) G.dayT = s.dayT;
    startPlay(false);
    V.UI.log('С возвращением, ' + V.esc(s.name) + '!', 'sys');
    if (r.source === 'backup') {
      // основное сохранение повреждено — сразу перезаписать его рабочей копией
      V.UI.log('⚠ Основное сохранение было повреждено. Загружена резервная копия' + (s.time ? ' от ' + new Date(s.time).toLocaleString('ru-RU') : '') + '.', 'err');
      setTimeout(() => V.UI.toast('⚠ Сохранение повреждено — загружена резервная копия'), 300);
      G.save(false);
    }
  };
  function startPlay(fresh) {
    G.state = 'play';
    V.UI.showScreen('hud');
    const p = G.player;
    G.cam.yaw = p.yaw; G.cam.pitch = 0.38; G.cam.dist = 9;
    zone = null;
    V.UI.refreshTracker();
    if (fresh && V.settings.tutorialDone) setTimeout(() => V.UI.toast('Совет: левая половина экрана — движение, правая — камера. Нажмите на NPC, чтобы поговорить.'), 4200);
  }
  // ───────────── Сохранения ─────────────
  // Формат: JSON в ключе SAVE_KEY; перед каждой записью прошлое корректное сохранение копируется в BAK_KEY.
  // Поле schema — версия схемы; MIGRATIONS[n] переводит данные со схемы n на n + 1. Сохранения без schema — схема 1.
  let lastSaveRaw = '', saveFailShown = false;
  G.save = function (manual) {
    const p = G.player;
    if (!p || G.state !== 'play') return false;
    const data = {
      v: 1, schema: SAVE_SCHEMA, ver: V.VERSION, name: p.name, cls: p.cls, pal: p.pal, level: p.level, xp: p.xp, gold: p.gold,
      pos: p.dead ? null : { x: p.pos.x, z: p.pos.z }, yaw: p.yaw, hp: p.dead ? p.maxHp * 0.5 : p.hp, res: p.res,
      gear: p.gear, bag: p.bag, talents: p.talents, quests: p.quests, flags: p.flags, rewardCache: p.rewardCache,
      dayT: G.dayT, playtime: p.playtime, uidMax: V.uid(), time: Date.now(),
    };
    let json;
    try { json = JSON.stringify(data); } catch (e) { V.reportError(e, 'сохранение'); return false; }
    // резервная копия: только корректное прошлое сохранение (повреждённое не затирает хороший резерв)
    const prev = V.Store.loadRaw(SAVE_KEY);
    if (prev && prev !== json && (prev === lastSaveRaw || parseSave(prev).data)) V.Store.saveRaw(BAK_KEY, prev);
    const ok = V.Store.saveRaw(SAVE_KEY, json);
    if (ok) lastSaveRaw = json;
    if (!ok && (manual || !saveFailShown)) { saveFailShown = true; V.UI.error('Не удалось сохранить игру'); }
    else if (manual) V.UI.toast('💾 Игра сохранена');
    return ok;
  };
  G.wipeSave = function () { V.Store.remove(SAVE_KEY); V.Store.remove(BAK_KEY); lastSaveRaw = ''; };

  const MIGRATIONS = {
    // 1 → 2: появилось поле schema; данные 1.0.0 переносятся как есть, нормализация ниже — общая для всех схем.
    1: (d) => d,
  };
  const num = (x, def) => (typeof x === 'number' && isFinite(x) ? x : def);
  const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
  G.migrateSave = function (d) {
    if (!isObj(d)) return null;
    let sc = Math.floor(num(d.schema, 1));
    if (sc < 1) sc = 1;
    while (sc < SAVE_SCHEMA) { d = MIGRATIONS[sc] ? MIGRATIONS[sc](d) || d : d; sc++; }
    d.schema = Math.max(sc, SAVE_SCHEMA); // сохранение более новой версии читаем как есть
    return normalizeSave(d);
  };
  // Значения по умолчанию и защита от мусора: битые поля заменяются, неизвестные предметы и задания отбрасываются.
  function normalizeSave(d) {
    d.level = V.clamp(Math.floor(num(d.level, 1)), 1, V.LEVEL_CAP);
    d.xp = Math.max(0, num(d.xp, 0)); d.gold = Math.max(0, Math.floor(num(d.gold, 0)));
    if (!(isObj(d.pos) && isFinite(d.pos.x) && isFinite(d.pos.z) && typeof d.pos.x === 'number' && typeof d.pos.z === 'number')) d.pos = null;
    d.yaw = num(d.yaw, 0);
    if (d.hp != null && !(num(d.hp, -1) > 0)) delete d.hp;
    if (d.res != null && !(num(d.res, -1) >= 0)) delete d.res;
    if (!isObj(d.pal)) d.pal = {};
    if (typeof d.pal.skin !== 'number') d.pal.skin = SKINS[1];
    if (typeof d.pal.hair !== 'number') d.pal.hair = HAIRS[0];
    let dropped = 0;
    const okItem = (it) => {
      if (!isObj(it) || typeof it.type !== 'string') return false;
      if (it.type === 'equip') return V.SLOTS.indexOf(it.slot) >= 0 && isObj(it.stats);
      return !!V.ITEMS[it.id];
    };
    const bag = Array.isArray(d.bag) ? d.bag.slice(0, 24) : [];
    for (let i = 0; i < bag.length; i++) {
      const it = bag[i];
      if (it == null) { bag[i] = null; continue; }
      if (!okItem(it)) { bag[i] = null; dropped++; continue; }
      it.count = Math.max(1, Math.floor(num(it.count, 1)));
    }
    while (bag.length < 24) bag.push(null);
    d.bag = bag;
    const gear = isObj(d.gear) ? d.gear : {};
    for (const k of Object.keys(gear)) if (V.SLOTS.indexOf(k) < 0 || !okItem(gear[k]) || gear[k].type !== 'equip') { if (gear[k]) dropped++; delete gear[k]; }
    d.gear = gear;
    const tal = V.TALENTS[d.cls] || [];
    const t = Array.isArray(d.talents) ? d.talents : [];
    d.talents = [0, 1, 2].map((i) => { const x = Math.floor(num(t[i], -1)); return tal[i] && x >= 0 && x < tal[i].length ? x : -1; });
    const q = isObj(d.quests) ? d.quests : {};
    const active = {};
    if (isObj(q.active)) for (const qid in q.active) if (V.QUESTS[qid]) active[qid] = { c: isObj(q.active[qid] && q.active[qid].c) ? q.active[qid].c : {} };
    d.quests = { active, done: Array.isArray(q.done) ? q.done.filter((x) => typeof x === 'string') : [] };
    if (!isObj(d.flags)) d.flags = {};
    if (!isObj(d.rewardCache)) d.rewardCache = {};
    const dt = num(d.dayT, 0.36); d.dayT = dt >= 0 && dt < 1 ? dt : 0.36;
    d.playtime = Math.max(0, num(d.playtime, 0));
    d.uidMax = Math.max(0, Math.floor(num(d.uidMax, 0)));
    if (dropped) console.warn('[Вельмора] при загрузке отброшено повреждённых предметов: ' + dropped);
    return d;
  }
  // Базовая проверка: без этих полей сохранение не открыть.
  G.validateSave = function (d) {
    if (!isObj(d)) return 'не объект';
    if (typeof d.cls !== 'string' || !V.CLASSES[d.cls]) return 'неизвестный класс';
    if (typeof d.name !== 'string' || !d.name.trim()) return 'нет имени';
    if (!(typeof d.level === 'number' && isFinite(d.level) && d.level >= 1)) return 'неверный уровень';
    if (d.bag != null && !Array.isArray(d.bag)) return 'неверная сумка';
    if (d.gear != null && !isObj(d.gear)) return 'неверное снаряжение';
    return '';
  };
  // Разбор строки сохранения: { data } или { error }.
  function parseSave(raw) {
    if (!raw) return { data: null, error: 'нет данных' };
    let d;
    try { d = JSON.parse(raw); } catch (e) { return { data: null, error: 'JSON: ' + e.message }; }
    const bad = G.validateSave(d);
    if (bad) return { data: null, error: bad };
    try { d = G.migrateSave(d); } catch (e) { return { data: null, error: 'миграция: ' + e.message }; }
    return d ? { data: d } : { data: null, error: 'миграция' };
  }
  // Чтение сохранения с откатом на резерв: { data, source: 'main' | 'backup' | null, corrupt, error }.
  G.readSave = function () {
    const raw = V.Store.loadRaw(SAVE_KEY);
    const main = parseSave(raw);
    if (main.data) return { data: main.data, source: 'main', corrupt: false };
    const bak = parseSave(V.Store.loadRaw(BAK_KEY));
    if (raw) console.warn('[Вельмора] основное сохранение повреждено (' + main.error + ')' + (bak.data ? ', используется резервная копия' : ', резерва нет: ' + bak.error));
    if (bak.data) return { data: bak.data, source: 'backup', corrupt: !!raw, error: main.error };
    return { data: null, source: null, corrupt: !!raw, error: raw ? main.error : '' };
  };

  // ───────────── Вспомогательное ─────────────
  G.later = function (sec, fn) { G.timers.push({ at: V.T + sec, fn }); };
  G.shake = function (s) { G.cam.shake = Math.max(G.cam.shake, s); V.vibrate(Math.round(s * 60)); };
  G.zoom = function (k) { G.cam.dist = V.clamp(G.cam.dist * k, 3.5, 22); };
  G.rotateCam = function (dy, dp) { G.cam.yaw += dy; G.cam.pitch = V.clamp(G.cam.pitch + dp, -0.25, 1.25); };
  G.zoneName = function () { return zone ? V.ZONES[zone].name : ''; };
  G.clockText = function () {
    if (G.player && V.World.inDungeon(G.player.pos)) return '⛏ Подземелье';
    const h = G.dayT * 24, hh = Math.floor(h), mm = Math.floor((h - hh) * 60);
    const ic = h >= 6 && h < 20 ? '☀' : '☾';
    return ic + ' ' + String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0');
  };
  G.barAbilities = function () {
    const p = G.player;
    return V.CLASSES[p.cls].abilities.filter((id) => V.ABILITIES[id].lvl <= p.level);
  };
  G.hasMount = () => G.player && G.player.flags.mount;

  // ───────────── Предметы ─────────────
  G.countItem = function (id) { let n = 0; for (const it of G.player.bag) if (it && it.id === id) n += it.count || 1; return n; };
  G.addItem = function (it, quiet) {
    const p = G.player;
    if (!it) return false;
    markVer++;
    const max = V.Items.stackMax(it);
    if (max > 1) {
      for (const b of p.bag) {
        if (b && b.id === it.id && b.count < max) {
          const t = Math.min(max - b.count, it.count); b.count += t; it.count -= t;
          if (it.count <= 0) break;
        }
      }
    }
    if (it.count > 0) {
      const i = p.bag.indexOf(null);
      if (i < 0) { V.UI.error('Сумка полна!'); V.UI.log('Нет места для: ' + V.esc(it.name), 'err'); return false; }
      p.bag[i] = it;
    }
    if (it.type === 'equip' && (!it.cls || it.cls === p.cls || it.slot !== 'weapon')) {
      const cur = p.gear[it.slot];
      if (!cur || V.Items.score(it, p.cls) > V.Items.score(cur, p.cls) + 0.5) V.UI.offerEquip(it);
    }
    if (!quiet) {
      V.Audio.sfx('item');
      V.UI.log(`Получено: <span style="color:${V.Items.color(it)}">[${V.esc(it.name)}]</span>`);
      if (it.type === 'equip' && it.rarity >= 2) V.UI.toast(`<span style="color:${V.Items.color(it)}">${it.icon} ${V.esc(it.name)}</span>`, 'loot');
    }
    if (it.type === 'quest' || it.type === 'material') V.UI.refreshTracker();
    return true;
  };
  G.removeItem = function (id, n) {
    const p = G.player;
    markVer++;
    for (let i = 0; i < p.bag.length && n > 0; i++) {
      const b = p.bag[i];
      if (b && b.id === id) { const t = Math.min(b.count, n); b.count -= t; n -= t; if (b.count <= 0) p.bag[i] = null; }
    }
    V.UI.refreshTracker();
  };
  G.equip = function (idx) {
    const p = G.player, it = p.bag[idx];
    if (!it || it.type !== 'equip') return;
    if (it.slot === 'weapon' && it.cls && it.cls !== p.cls) { V.UI.error('Не подходит вашему классу'); return; }
    if (p.inCombat && it.slot === 'weapon') { V.UI.error('Нельзя сменить оружие в бою'); return; }
    const old = p.gear[it.slot] || null;
    p.gear[it.slot] = it; p.bag[idx] = old;
    C.recalc(p);
    V.Audio.sfx('loot');
  };
  G.unequip = function (slot) {
    const p = G.player, it = p.gear[slot];
    if (!it) return;
    const i = p.bag.indexOf(null);
    if (i < 0) { V.UI.error('Сумка полна!'); return; }
    p.bag[i] = it; delete p.gear[slot];
    C.recalc(p);
  };
  G.sellItem = function (idx) {
    const p = G.player, it = p.bag[idx];
    if (!it || !it.value || it.type === 'quest') return;
    const near = V.UI.winName() === 'vendor';
    const g = Math.max(1, Math.round(it.value * (it.count || 1) * (near ? 1 : 0.5)));
    p.gold += g; p.bag[idx] = null;
    V.Audio.sfx('coin');
    V.UI.log(`Продано: ${V.esc(it.name)} (+${g} з.)`);
  };
  G.destroyItem = function (idx) { const p = G.player; if (p.bag[idx] && p.bag[idx].type !== 'quest') { V.UI.log('Выброшено: ' + V.esc(p.bag[idx].name)); p.bag[idx] = null; } };
  G.sellJunk = function () {
    const p = G.player; let g = 0;
    p.bag.forEach((it, i) => { if (it && (it.type === 'junk' || (it.type === 'equip' && it.rarity === 0))) { g += it.value * (it.count || 1); p.bag[i] = null; } });
    if (g) { p.gold += g; V.Audio.sfx('coin'); V.UI.log(`Хлам продан: +${g} з.`); } else V.UI.error('Нечего продавать');
  };
  G.buy = function (id) {
    const p = G.player, d = V.ITEMS[id];
    if (p.gold < d.price) { V.UI.error('Недостаточно золота'); return; }
    const it = V.Items.make(id, 1);
    if (G.addItem(it, true)) { p.gold -= d.price; V.Audio.sfx('coin'); V.UI.log('Куплено: ' + d.name); }
  };
  G.craft = function (rid) {
    const p = G.player, r = V.RECIPES.find((x) => x.id === rid);
    if (!r) return;
    for (const id in r.need) if (G.countItem(id) < r.need[id]) { V.UI.error('Не хватает материалов'); return; }
    if (p.gold < r.gold) { V.UI.error('Недостаточно золота'); return; }
    if (p.bag.indexOf(null) < 0 && !p.bag.some((b) => b && b.id === r.result && b.count < V.ITEMS[r.result].stack)) { V.UI.error('Сумка полна!'); return; }
    for (const id in r.need) G.removeItem(id, r.need[id]);
    p.gold -= r.gold;
    G.addItem(V.Items.make(r.result, r.count));
    V.Audio.sfx('heal');
  };
  G.bestPotion = function () {
    const p = G.player; if (!p) return null;
    const order = p.hp / p.maxHp < 0.45 || p.resType !== 'mana' || p.res / p.resMax > 0.4 ? ['potion_major', 'potion_minor', 'elixir_res'] : ['elixir_res', 'potion_major', 'potion_minor'];
    for (const id of order) if (G.countItem(id) > 0) return V.ITEMS[id] && Object.assign({ id }, V.ITEMS[id]);
    return null;
  };
  G.quickPotion = function () {
    const b = G.bestPotion();
    if (!b) { V.UI.error('Нет зелий'); return; }
    const idx = G.player.bag.findIndex((it) => it && it.id === b.id);
    G.useItem(idx);
  };
  G.useItem = function (idx) {
    const p = G.player, it = p.bag[idx];
    if (!it || it.type !== 'consumable' || p.dead) return;
    const d = V.ITEMS[it.id], T = V.T;
    const cdKey = d.use === 'heal' || d.use === 'res' ? 'potion' : it.id;
    if ((p.cds[cdKey] || 0) > T) { V.UI.error('Предмет ещё не готов'); return; }
    if (d.use === 'heal') { C.heal(p, p, p.maxHp * d.amount); V.Audio.sfx('heal'); V.FX.burst(p.pos, 0xff4466, 0.6, 8); }
    else if (d.use === 'res') { C.gainRes(p, p.resMax * d.amount); V.Audio.sfx('buff'); V.FX.burst(p.pos, 0x66aaff, 0.6, 8); }
    else if (d.use === 'food') {
      if (p.inCombat) { V.UI.error('Нельзя есть в бою'); return; }
      C.aura(p, p, { id: 'food', name: 'Трапеза', icon: '🍞', dur: 10, food: true, tick: { every: 1, fn: (u) => { C.heal(u, u, u.maxHp * 0.06, { quiet: true }); if (u.resType !== 'rage') C.gainRes(u, u.resMax * 0.06); } } });
      V.UI.log('Вы едите хлеб. Не двигайтесь 10 секунд.');
    } else if (d.use === 'recall') {
      if (p.inCombat) { V.UI.error('Нельзя в бою'); return; }
      const err = C.use(p, 'recall', p, { moving: V.Input.isMoving() });
      if (err) { V.UI.error(err.msg); return; }
      V.UI.closeWin();
    }
    p.cds[cdKey] = T + (d.cd || 1);
    it.count--; if (it.count <= 0) p.bag[idx] = null;
  };
  G.recall = function () {
    const p = G.player;
    V.FX.burst(p.pos, 0x88ccff, 1.5);
    teleport(0, 104, Math.PI);
    V.Audio.sfx('blink');
  };
  function teleport(x, z, yaw) {
    const p = G.player;
    p.pos.set(x, V.World.height(x, z), z); p.yaw = yaw; p.dash = null; p.vy = 0;
    G.cam.yaw = yaw;
    G.approach = null;
    if (p.pet) { p.pet.pos.set(x + 1.5, V.World.height(x + 1.5, z), z); }
    camera.position.set(x - Math.sin(yaw) * 8, p.pos.y + 4, z - Math.cos(yaw) * 8);
  }

  // ───────────── Скакун ─────────────
  G.buyMount = function () {
    const p = G.player;
    if (p.level < 8) { V.UI.error('Требуется 8 уровень'); return; }
    if (p.gold < 80) { V.UI.error('Недостаточно золота'); return; }
    p.gold -= 80; p.flags.mount = true;
    V.Audio.sfx('questdone');
    V.UI.toast('🐎 Вы приобрели горного скакуна!');
    V.UI.log('Нажмите кнопку 🐎, чтобы призвать скакуна.');
    G.save(false);
  };
  G.toggleMount = function () {
    const p = G.player;
    if (!p || !p.flags.mount) return;
    if (p.mounted) { G.setMounted(false); return; }
    const err = C.use(p, 'mount', p, { moving: V.Input.isMoving() });
    if (err && err.msg) V.UI.error(err.msg);
  };
  G.setMounted = function (on) {
    const p = G.player;
    if (on === !!p.mounted) return;
    p.mounted = on;
    if (on) {
      const h = V.Models.build('horse', { color: 0x7a5a3a });
      h.shadow.visible = false;
      p.root.add(h.root);
      G.mountModel = h;
      p.P.mountY = 1.05;
      V.Audio.sfx('mount');
    } else {
      if (G.mountModel) disposeModel(G.mountModel);
      G.mountModel = null;
      p.P.mountY = 0;
    }
  };

  // ───────────── Таланты ─────────────
  G.pickTalent = function (tier, idx) {
    const p = G.player;
    if (p.level < V.TALENT_LEVELS[tier] || p.talents[tier] >= 0) return;
    p.talents[tier] = idx;
    C.recalc(p);
    V.Audio.sfx('levelup');
    V.UI.toast('⭐ Талант изучен: ' + V.TALENTS[p.cls][tier][idx].name);
    G.save(false);
  };
  G.resetTalents = function () {
    const p = G.player;
    if (p.gold < 10) { V.UI.error('Недостаточно золота'); return; }
    p.gold -= 10; p.talents = [-1, -1, -1];
    C.recalc(p);
    V.UI.toast('Таланты сброшены');
  };

  // ───────────── Задания ─────────────
  G.questActive = (qid) => !!(G.player && G.player.quests.active[qid]);
  G.questProgress = function (qid) {
    const q = V.QUESTS[qid], st = G.player.quests.active[qid];
    return q.obj.map((o, i) => {
      let have = 0;
      if (o.type === 'kill' || o.type === 'talk') have = st ? (st.c[i] || 0) : 0;
      else have = G.countItem(o.item);
      return { label: o.label, have, need: o.count };
    });
  };
  G.questObjDone = function (qid, item) {
    const q = V.QUESTS[qid];
    const o = q.obj.find((x) => x.item === item);
    return o ? G.countItem(item) >= o.count : true;
  };
  G.questState = function (qid) {
    const p = G.player, q = V.QUESTS[qid];
    if (p.quests.done.includes(qid)) return 'done';
    if (p.quests.active[qid]) return G.questProgress(qid).every((o) => o.have >= o.need) ? 'ready' : 'active';
    if ((q.prereq || []).some((r) => !p.quests.done.includes(r))) return 'unavailable';
    if (p.level < (q.minLvl || Math.max(1, q.lvl - 2))) return 'unavailable';
    return 'available';
  };
  G.npcQuests = function (npc) {
    const out = [];
    for (const qid of V.QUEST_ORDER) {
      const q = V.QUESTS[qid], st = G.questState(qid);
      if (st === 'ready' && q.turnIn === npc) out.push({ qid, state: 'ready' });
      else if (st === 'available' && q.giver === npc) out.push({ qid, state: 'available' });
      else if (st === 'active' && (q.turnIn === npc || q.giver === npc)) out.push({ qid, state: 'active' });
    }
    return out;
  };
  // Маркер над NPC запрашивается табличками каждый кадр — кэш на MARK_TTL мс, сброс при изменении заданий/сумки.
  const markCache = {}, MARK_TTL = 400;
  let markVer = 0;
  G.questsChanged = function () { markVer++; };
  G.npcMarker = function (npc) {
    if (!G.player) return '';
    const now = performance.now(), c = markCache[npc];
    if (c && c.ver === markVer && c.p === G.player && now - c.t < MARK_TTL) return c.v;
    let best = '';
    for (const q of G.npcQuests(npc)) {
      if (q.state === 'ready') { best = 'ready'; break; }
      if (q.state === 'available') best = 'available';
      else if (!best) best = 'active';
    }
    markCache[npc] = { v: best, ver: markVer, p: G.player, t: now };
    return best;
  };
  G.rewardPreview = function (qid) {
    const p = G.player, q = V.QUESTS[qid];
    if (!p.rewardCache[qid]) {
      const L = Math.max(q.lvl, Math.min(p.level, q.lvl + 2));
      p.rewardCache[qid] = { choice: (q.rew.choice || []).map((s) => V.Items.genEquip(L, s.rarity, p.cls, s.slot)) };
    }
    const items = (q.rew.items || []).map(([id, n]) => V.Items.make(id, n));
    return { choice: p.rewardCache[qid].choice, items };
  };
  G.acceptQuest = function (qid) {
    const p = G.player;
    if (G.questState(qid) !== 'available') return;
    p.quests.active[qid] = { c: {} }; markVer++;
    V.Audio.sfx('quest');
    V.UI.toast('📜 Новое задание: ' + V.esc(V.QUESTS[qid].name));
    V.UI.refreshTracker();
    talkCredit(V.QUESTS[qid].giver);
    G.save(false);
  };
  G.abandonQuest = function (qid) {
    const p = G.player;
    delete p.quests.active[qid]; markVer++;
    V.UI.refreshTracker();
    V.UI.log('Вы отказались от задания: ' + V.esc(V.QUESTS[qid].name));
  };
  G.completeQuest = function (qid, choice) {
    const p = G.player, q = V.QUESTS[qid];
    if (G.questState(qid) !== 'ready') return false;
    const prev = G.rewardPreview(qid);
    const needSlots = prev.items.length + (prev.choice.length ? 1 : 0);
    if (p.bag.filter((b) => !b).length < needSlots) { V.UI.error('Освободите место в сумке'); return false; }
    for (const o of q.obj) if (o.item) G.removeItem(o.item, o.count);
    delete p.quests.active[qid];
    p.quests.done.push(qid); markVer++;
    p.gold += q.rew.gold || 0;
    for (const it of prev.items) G.addItem(it);
    if (prev.choice.length) G.addItem(prev.choice[choice || 0]);
    delete p.rewardCache[qid];
    if (q.rew.unlock) { p.flags[q.rew.unlock] = true; V.UI.log('Открыта алхимия! Варите зелья у Алхимика Фенвика.', 'sys'); }
    V.Audio.sfx('questdone');
    V.UI.toast('✔ Задание выполнено: ' + V.esc(q.name));
    V.UI.log(`Задание «${V.esc(q.name)}» выполнено. +${q.rew.gold || 0} з.`);
    G.gainXp(q.rew.xp);
    V.UI.refreshTracker();
    G.save(false);
    if (q.rew.final) setTimeout(() => V.UI.openWin('finale'), 600);
    return true;
  };
  function talkCredit(npc) {
    const p = G.player;
    for (const qid in p.quests.active) {
      const q = V.QUESTS[qid];
      q.obj.forEach((o, i) => {
        if (o.type === 'talk' && o.npc === npc && !(p.quests.active[qid].c[i] >= 1)) {
          p.quests.active[qid].c[i] = 1; markVer++;
          V.UI.refreshTracker();
        }
      });
    }
  }
  function killCredit(type) {
    const p = G.player;
    for (const qid in p.quests.active) {
      const q = V.QUESTS[qid], st = p.quests.active[qid];
      q.obj.forEach((o, i) => {
        if (o.type === 'kill' && o.mob.includes(type) && (st.c[i] || 0) < o.count) {
          st.c[i] = (st.c[i] || 0) + 1; markVer++;
          V.UI.toast(`${V.esc(o.label)}: ${st.c[i]}/${o.count}`, 'qprog');
          if (G.questState(qid) === 'ready') { V.Audio.sfx('quest'); V.UI.log(`Задание «${V.esc(q.name)}» готово к сдаче.`, 'sys'); }
          V.UI.refreshTracker();
        }
      });
    }
  }

  // ───────────── Опыт и уровни ─────────────
  G.mobXp = function (m, p) {
    if (m.def.xp === 0) return 0;
    const diff = m.level - p.level;
    if (diff <= -5) return 0;
    return Math.round((25 + m.level * 9) * (1 + 0.08 * V.clamp(diff, -4, 4)) * (m.elite ? 3 : 1) * (m.boss ? 8 : 1) * (m.def.xp || 1));
  };
  G.gainXp = function (n) {
    const p = G.player;
    if (!n) return;
    if (p.level >= V.LEVEL_CAP) { const g = Math.round(n / 20); p.gold += g; return; }
    p.xp += n;
    V.UI.fct(p, '+' + n + ' опыта', 'xp');
    while (p.level < V.LEVEL_CAP && p.xp >= V.xpNeed(p.level)) {
      p.xp -= V.xpNeed(p.level);
      p.level++;
      levelUp(p);
    }
    if (p.level >= V.LEVEL_CAP) p.xp = 0;
  };
  function levelUp(p) {
    markVer++;
    C.recalc(p);
    p.hp = p.maxHp; if (p.resType !== 'rage') p.res = p.resMax;
    V.FX.levelUp(p); V.Audio.sfx('levelup');
    const un = [];
    for (const id of V.CLASSES[p.cls].abilities) if (V.ABILITIES[id].lvl === p.level) un.push('Новая способность: ' + V.ABILITIES[id].icon + ' ' + V.ABILITIES[id].name);
    const ti = V.TALENT_LEVELS.indexOf(p.level);
    if (ti >= 0) un.push('⭐ Доступен новый талант! (кнопка ⭐)');
    if (p.level === 8) un.push('🐎 Можно купить скакуна у Конюха Брама');
    if (p.level === V.LEVEL_CAP) un.push('Достигнут максимальный уровень!');
    V.UI.levelUp(p.level, un);
    V.UI.log(`<b>Вы достигли ${p.level} уровня!</b>`, 'sys');
    V.UI.refreshTracker();
    G.save(false);
  }

  // ───────────── События боя ─────────────
  G.onMobDeath = function (m, killer) {
    const p = G.player;
    const sp = m.spawn;
    if (sp && !m.def.noRespawn) sp.respawnAt = V.T + (m.def.respawn || 45) * V.rand(0.9, 1.15);
    m.removeAt = V.T + 12;
    if (!p || p.dead || !m.tagged) return;
    const xp = G.mobXp(m, p);
    G.gainXp(xp);
    killCredit(m.type);
    const loot = V.Items.lootFor(m, p);
    if (loot.gold) { p.gold += loot.gold; V.UI.fct(m, '+' + loot.gold + ' з.', 'gold'); V.Audio.sfx('coin'); }
    for (const it of loot.items) G.addItem(it);
    if (m.boss || m.elite) {
      V.UI.alert(`${m.name} повержен${m.type === 'spider_queen' ? 'а' : ''}!`);
      V.Audio.sfx('questdone');
    }
    if (m.type === 'varrhem') {
      if (V.World.endPortalMesh) V.World.endPortalMesh.visible = true;
      V.Audio.music('dungeon');
      V.UI.log('В глубине зала открылся портал на поверхность.', 'sys');
      p.flags.varrhemKills = (p.flags.varrhemKills || 0) + 1;
    }
    if (m.script && m.script.reset && m.type !== 'varrhem') m.script.reset(m);
    if (p.target === m) { p.autoAttack = false; }
    G.save(false);
  };
  G.onBossEngage = function (m) {
    if (m.boss) V.UI.alert(m.name + ' вступает в бой!');
  };
  G.onPlayerDeath = function () {
    const p = G.player;
    p.autoAttack = false; G.approach = null;
    if (p.mounted) G.setMounted(false);
    V.Audio.sfx('death');
    V.UI.showDeath(true, 'Вы погибли');
    for (const u of V.units) if (u.kind === 'mob' && u.ai.state === 'combat' && u.target === p) { u.threat.delete(p); }
    if (V.Audio) V.Audio.music(null);
  };
  G.respawn = function () {
    const p = G.player;
    if (!p.dead) return;
    let gy;
    if (V.World.inDungeon(p.pos)) gy = { x: 1000, z: -8 };
    else {
      let best = null, bd = 1e9;
      for (const g of V.World.GRAVEYARDS) { const d = V.d2xz(p.pos.x, p.pos.z, g.x, g.z); if (d < bd) { bd = d; best = g; } }
      gy = best;
    }
    p.dead = false; p.hp = p.maxHp * 0.6; p.res = p.resType === 'rage' ? 0 : p.resMax * 0.6;
    p.auras = []; p.cast = null; p.combatUntil = 0; p.target = null;
    teleport(gy.x, gy.z, Math.PI);
    V.UI.showDeath(false);
    V.FX.burst(p.pos, 0xffffff, 1.5);
    V.Audio.sfx('heal');
    zone = null;
  };

  // ───────────── Цели и взаимодействие ─────────────
  G.selectTarget = function (u) {
    const p = G.player;
    if (p.target !== u) { p.target = u; p.autoAttack = false; G.approach = null; }
  };
  G.tap = function (x, y) {
    const p = G.player;
    if (!p || p.dead) return;
    let best = null, bd = 1e9;
    const w = window.innerWidth, h = window.innerHeight;
    for (const u of V.units) {
      if (u === p || !u.root || !u.root.visible) continue;
      const d3 = V.d2(u.pos, p.pos);
      if (d3 > 60) continue;
      const hh = u.P ? u.P.height : 2;
      for (const k of [0.5, 0.9]) {
        tmp.set(u.pos.x, u.pos.y + hh * k, u.pos.z).project(camera);
        if (tmp.z > 1) continue;
        const sx = (tmp.x * 0.5 + 0.5) * w, sy = (-tmp.y * 0.5 + 0.5) * h;
        const r = Math.max(28, 900 / Math.max(4, d3)) * (u.P ? u.P.scale || 1 : 1);
        const d = Math.hypot(sx - x, sy - y);
        if (d < r && d / r < bd) { bd = d / r; best = u; }
      }
    }
    if (best) {
      if (best.kind === 'npc') {
        G.selectTarget(best);
        if (V.d2(best.pos, p.pos) < 7) G.talkTo(best.npcId); else V.UI.error('Подойдите ближе');
        return;
      }
      const again = p.target === best;
      G.selectTarget(best);
      if (again && C.attackable(p, best)) G.startAttack();
      return;
    }
    // узлы
    for (const nd of G.nodes) {
      if (!nd.active) continue;
      tmp.set(nd.pos.x, nd.pos.y + 0.5, nd.pos.z).project(camera);
      if (tmp.z > 1) continue;
      const sx = (tmp.x * 0.5 + 0.5) * w, sy = (-tmp.y * 0.5 + 0.5) * h;
      if (Math.hypot(sx - x, sy - y) < 40 && V.d2(nd.pos, p.pos) < 5) { startGather(nd); return; }
    }
    if (p.target && (p.target.dead || p.target.kind === 'npc')) G.selectTarget(null);
  };
  G.startAttack = function () {
    const p = G.player, t = p.target;
    if (!C.attackable(p, t)) return;
    p.autoAttack = true;
    if (t.kind === 'mob' && t.ai.state !== 'combat' && !t.def.immobile) { /* атака начнётся при попадании */ }
    const range = V.CLASSES[p.cls].ranged ? 30 : V.MELEE;
    if (C.dist(p, t) > range && V.settings.autoApproach) G.approach = { t, id: null, range };
  };
  G.cycleTarget = function () {
    const p = G.player;
    if (!p || p.dead) return;
    const fwd = Math.atan2(Math.sin(G.cam.yaw), Math.cos(G.cam.yaw));
    const list = V.units.filter((u) => u.kind === 'mob' && !u.dead && C.attackable(p, u) && u.faction !== 'critter' && V.d2(u.pos, p.pos) < 35 && V.World.inDungeon(u.pos) === V.World.inDungeon(p.pos))
      .map((u) => ({ u, s: V.d2(u.pos, p.pos) + Math.abs(V.angDiff(fwd, V.yawTo(p.pos, u.pos))) * 8 }))
      .sort((a, b) => a.s - b.s).map((x) => x.u);
    if (!list.length) { V.UI.error('Врагов поблизости нет'); return; }
    const i = list.indexOf(p.target);
    G.selectTarget(list[(i + 1) % list.length]);
  };
  G.autoTarget = function () {
    const p = G.player;
    let best = null, bs = 1e9;
    for (const u of V.units) {
      if (u.kind !== 'mob' || u.dead || !C.attackable(p, u) || u.faction === 'critter') continue;
      if (u.faction === 'neutral' && u.ai.state !== 'combat') continue;
      const d = V.d2(u.pos, p.pos);
      if (d > 28) continue;
      const s = d + (u.ai.state === 'combat' && u.target === p ? -10 : 0) + Math.abs(V.angDiff(p.yaw, V.yawTo(p.pos, u.pos))) * 4;
      if (s < bs) { bs = s; best = u; }
    }
    return best;
  };
  G.interactTarget = function () {
    const p = G.player;
    if (!p || p.dead) return null;
    let best = null, bd = 1e9;
    for (const u of V.units) {
      if (u.kind !== 'npc') continue;
      const d = V.d2(u.pos, p.pos);
      if (d < 5 && d < bd) { bd = d; best = { label: 'Говорить', icon: '💬', fn: () => { G.selectTarget(u); G.talkTo(u.npcId); } }; }
    }
    for (const nd of G.nodes) {
      if (!nd.active) continue;
      if (nd.def.quest && !G.questActive(nd.def.quest)) continue;
      const d = V.d2(nd.pos, p.pos);
      if (d < 3.5 && d < bd) { bd = d; best = { label: nd.type === 'crate' ? 'Забрать' : 'Собрать', icon: nd.def.icon, fn: () => startGather(nd) }; }
    }
    for (const P of V.World.PORTALS) {
      const d = V.d2xz(p.pos.x, p.pos.z, P.x, P.z);
      if (d < P.r + 2 && d < bd) {
        if (P.needBoss && !(V.World.endPortalMesh && V.World.endPortalMesh.visible)) continue;
        bd = d; best = { label: P.label, icon: '🌀', fn: () => usePortal(P) };
      }
    }
    return best;
  };
  G.interact = function () { const it = G.interactTarget(); if (it) it.fn(); };
  function usePortal(P) {
    const p = G.player;
    if (p.inCombat) { V.UI.error('Нельзя в бою'); return; }
    if (P.id === 'mine_in' && p.level < 11) V.UI.toast('⚠ Шахта рассчитана на героев 12+ уровня');
    if (p.mounted) G.setMounted(false);
    V.FX.burst(p.pos, 0x66ddff, 1.5);
    teleport(P.to.x, P.to.z, P.to.yaw);
    V.Audio.sfx('blink');
    if (P.id === 'mine_end' || P.id === 'mine_out') { /* возвращение */ }
  }
  G.talkTo = function (npcId) {
    talkCredit(npcId);
    V.UI.openWin('dialog', { npc: npcId });
  };
  function startGather(nd) {
    const p = G.player;
    if (V.d2(nd.pos, p.pos) > 4) { V.UI.error('Подойдите ближе'); return; }
    if (nd.def.quest && !G.questActive(nd.def.quest)) { V.UI.error('Сейчас вам это не нужно'); return; }
    if (p.mounted) G.setMounted(false);
    G.gatherNode = nd;
    const err = C.use(p, 'gather', null, { moving: V.Input.isMoving() });
    if (err) { V.UI.error(err.msg); G.gatherNode = null; return; }
    p.yaw = V.yawTo(p.pos, nd.pos);
    V.Audio.sfx('gather');
  }
  G.finishGather = function () {
    const nd = G.gatherNode; G.gatherNode = null;
    if (!nd || !nd.active) return;
    const it = V.Items.make(nd.def.item, nd.type === 'moonbloom' ? V.randi(1, 2) : 1);
    if (!G.addItem(it)) return;
    nd.active = false; nd.mesh.visible = false; nd.respawnAt = V.T + nd.def.respawn;
    V.Audio.sfx('loot');
    V.UI.refreshTracker();
  };

  // ───────────── Способности игрока ─────────────
  G.pressSlot = function (i) {
    const id = G.barAbilities()[i];
    if (id) G.useAbility(id);
  };
  G.useAbility = function (id) {
    const p = G.player;
    if (!p || p.dead) return;
    const ab = V.ABILITIES[id];
    let t = p.target;
    if (ab.target === 'enemy' && !C.attackable(p, t)) {
      t = G.autoTarget();
      if (t) G.selectTarget(t);
    }
    const err = C.use(p, id, t, { moving: V.Input.isMoving() && !(G.approach) });
    if (!err) { G.approach = null; G.queued = null; return; }
    if (err.code === 'range' && V.settings.autoApproach && t && C.dist(p, t) < 45) { G.approach = { t, id, range: err.range }; return; }
    // очередь: за ≤0,4 с до готовности (ГКД, каст, откат) нажатие запоминается; раньше — молча игнорируется
    if (err.wait != null) { if (err.wait <= C.QUEUE_WINDOW) G.queued = { id, until: V.T + err.wait + 0.3 }; else if (err.code === 'cd') C.error(err.msg); return; }
    C.error(err.msg);
  };
  G.toggleWin = function (name) {
    if (G.state !== 'play') return;
    if (V.UI.winName() === name) V.UI.closeWin(); else V.UI.openWin(name);
  };
  G.onBack = function () {
    if (G.state === 'create') { G.onUIAct('c-back'); return; }
    if (G.state === 'menu' && V.UI.isWinOpen()) { V.UI.closeWin(); return true; }
    if (G.state !== 'play') return;
    if (!document.getElementById('itempop').classList.contains('hidden')) { V.UI.closeItemPop(); return; }
    if (V.UI.isWinOpen()) { V.UI.closeWin(); return; }
    V.UI.openWin('menu');
  };

  // ───────────── Обновление игрока ─────────────
  const tmpOld = new THREE.Vector3();
  function updatePlayer(dt) {
    const p = G.player;
    if (p.dead) { V.Models.animate(p.P, { move: 0, attack: -1, dead: true }, dt); syncRoot(p); return; }
    const inp = V.Input.getMove();
    let moving = inp.m > 0.12;
    const T = V.T;
    // ручное движение отменяет автоподход и прерывает касты
    if (moving) {
      G.approach = null;
      if (p.cast && !(p.cast.channel && p.cast.ab.moveable)) { p.cast = null; if (G.gatherNode) G.gatherNode = null; }
      for (const a of p.auras) if (a.food) a.end = 0;
    }
    if (p.inCombat) for (const a of p.auras) if (a.food) a.end = 0;
    let mvx = 0, mvz = 0, mag = 0;
    if (moving && !p.dash) {
      const cy = G.cam.yaw;
      const fx = Math.sin(cy), fz = Math.cos(cy), rx = -Math.cos(cy), rz = Math.sin(cy);
      mvx = fx * inp.y + rx * inp.x; mvz = fz * inp.y + rz * inp.x;
      mag = inp.m;
    } else if (G.approach && !p.dash) {
      const a = G.approach;
      if (!C.attackable(p, a.t)) G.approach = null;
      else {
        const d = C.dist(p, a.t);
        if (d <= a.range - 0.4) {
          G.approach = null;
          if (a.id) G.useAbility(a.id);
        } else {
          const dx = a.t.pos.x - p.pos.x, dz = a.t.pos.z - p.pos.z, l = Math.hypot(dx, dz);
          mvx = dx / l; mvz = dz / l; mag = 1; moving = true;
        }
      }
    }
    // очередь способности после ГКД
    if (G.queued) {
      if (T > G.queued.until) G.queued = null;
      else {
        const id = G.queued.id, e = C.canUse(p, id, p.target);
        if (!(e && e.wait > 0) && !(moving && C.needsStill(p, V.ABILITIES[id]))) { G.queued = null; G.useAbility(id); }
      }
    }
    if (p.isStunned()) { mag = 0; moving = false; }
    const sp = p.speed() * (V.World.inWater(p.pos) ? 0.6 : 1) * mag;
    const old = tmpOld.copy(p.pos);
    if (mag > 0 && sp > 0) {
      p.pos.x += mvx * sp * dt; p.pos.z += mvz * sp * dt;
      V.World.collide(p.pos, p.radius, old);
      const want = Math.atan2(mvx, mvz);
      p.yaw += V.angDiff(p.yaw, want) * Math.min(1, dt * 12);
    }
    // прыжок и гравитация
    const gy = V.World.height(p.pos.x, p.pos.z);
    if (V.Input.jump) {
      V.Input.jump = false;
      if (p.grounded && !p.isRooted() && !p.dash) { p.vy = 8; p.grounded = false; V.Audio.sfx('jump'); if (p.cast && !p.cast.channel) p.cast = null; }
    }
    if (!p.dash) {
      if (!p.grounded) {
        p.vy -= 24 * dt; p.pos.y += p.vy * dt;
        if (p.pos.y <= gy) { p.pos.y = gy; p.grounded = true; p.vy = 0; }
      } else {
        // стабильно по земле (на крутых спусках не «летим»)
        p.pos.y = gy;
      }
    }
    p.moveNow = moving ? sp / 7 : 0;
    // автоатака
    const t = p.target;
    if (p.autoAttack) {
      if (!C.attackable(p, t)) p.autoAttack = false;
      else {
        const ranged = V.CLASSES[p.cls].ranged;
        const range = ranged ? 30 : V.MELEE;
        const d = C.dist(p, t);
        if (!moving && d < range + 4) p.yaw += V.angDiff(p.yaw, V.yawTo(p.pos, t.pos)) * Math.min(1, dt * 10);
        if (T >= p.swingAt && d <= range && !(ranged && (p.cast || moving)) && !p.isStunned()) {
          if (p.mounted) G.setMounted(false);
          C.swing(p, t);
        }
      }
    }
    if (p.cast && p.cast.t && p.cast.t !== p && !moving) p.yaw += V.angDiff(p.yaw, V.yawTo(p.pos, p.cast.t.pos)) * Math.min(1, dt * 10);
    // вошёл в бой — спешиться
    if (p.mounted && p.inCombat && p.hp < p.maxHp * 0.98 && T - (p._lastHit || 0) < 0.1) G.setMounted(false);
    if (p.mounted && V.World.inDungeon(p.pos)) G.setMounted(false);
    // смена зоны
    const z = V.World.zoneAt(p.pos.x, p.pos.z);
    if (z !== zone) {
      const first = zone === null;
      zone = z;
      const Z = V.ZONES[z];
      if (!first || true) V.UI.zoneToast(Z.name, Z.dungeon ? 'Подземелье · ур. ' + Z.lvl : (Z.safe ? 'Безопасная зона' : 'Уровни ' + Z.lvl));
      setEnv(!!Z.dungeon);
    }
    // анимация
    const atkK = T - p.attackT < 0.45 ? (T - p.attackT) / 0.45 : -1;
    V.Models.animate(p.P, { move: p.mounted ? 0 : p.moveNow, attack: atkK, cast: !!p.cast && p.cast.ab !== V.ABILITIES.gather, dead: false, air: !p.grounded, mounted: !!p.mounted, dual: p.cls === 'shadowblade', bow: p.cls === 'ranger' }, dt);
    if (G.mountModel) V.Models.animate(G.mountModel, { move: p.moveNow, attack: -1 }, dt);
    syncRoot(p);
    p.playtime += dt;
  }
  function syncRoot(u) {
    if (!u.root) return;
    u.root.position.copy(u.pos);
    u.root.rotation.y = u.yaw;
  }

  // ───────────── Окружение: день/ночь, подземелье ─────────────
  const SKY = {
    dayTop: new THREE.Color(0x3a78c8), dayHor: new THREE.Color(0xbcd8e8),
    duskTop: new THREE.Color(0x4a4a8a), duskHor: new THREE.Color(0xe8a070),
    nightTop: new THREE.Color(0x070b1e), nightHor: new THREE.Color(0x1a2848),
  };
  const envTop = new THREE.Color(), envHor = new THREE.Color(), envMenuC = new THREE.Vector3(0, 0, 100);
  function setEnv(dungeon) {
    if (envDungeon === dungeon) return;
    envDungeon = dungeon;
    const W = V.World;
    W.terrain.visible = !dungeon; W.water.visible = !dungeon; W.sky.visible = !dungeon; W.stars.visible = !dungeon;
    W.dungeonGroup.visible = dungeon;
    if (dungeon) { V.Audio.music('dungeon'); }
  }
  function updateEnv(dt) {
    G.dayT = (G.dayT + dt / 960) % 1;
    const p = G.player;
    const dungeon = envDungeon;
    if (V.World.updateAtmos) { // палитры зон, туман, свет, небо и вода — в world.js
      const dayK = V.World.updateAtmos({ dt, scene, renderer, hemi, sun, camera, player: p, dungeon, dayT: G.dayT, viewDist: G.viewDist, center: p ? p.pos : envMenuC });
      if (!dungeon && p && G.state === 'play' && !V._bossMusic) V.Audio.music(zone === 'mine' ? 'dungeon' : (dayK < 0.3 ? 'night' : 'world'));
      return;
    }
    if (dungeon) {
      scene.fog.color.setHex(0x07060a); scene.fog.near = 12; scene.fog.far = 75;
      renderer.setClearColor(0x07060a);
      hemi.intensity = 0.55; hemi.color.setHex(0x8a8aaa); hemi.groundColor.setHex(0x2a2018);
      sun.intensity = 0.15;
      return;
    }
    const h = G.dayT * 24;
    const el = Math.sin((h - 6) / 12 * Math.PI); // высота солнца
    const day = V.clamp(el * 1.6 + 0.35, 0, 1);
    const dusk = V.clamp(1 - Math.abs(el) * 3.5, 0, 1);
    const top = envTop.copy(SKY.nightTop).lerp(SKY.dayTop, day).lerp(SKY.duskTop, dusk * 0.5);
    const hor = envHor.copy(SKY.nightHor).lerp(SKY.dayHor, day).lerp(SKY.duskHor, dusk * 0.7);
    V.World.skyU.top.value.copy(top); V.World.skyU.horizon.value.copy(hor);
    V.World.skyU.bottom.value.copy(hor).multiplyScalar(0.7);
    scene.fog.color.copy(hor);
    scene.fog.near = G.viewDist * 0.35; scene.fog.far = G.viewDist;
    renderer.setClearColor(hor);
    hemi.intensity = 0.38 + 0.5 * day;
    hemi.color.setHex(0xdde8ff); hemi.groundColor.setHex(0x4a4030);
    sun.intensity = 0.12 + 0.8 * day;
    sun.color.setRGB(1, 0.85 + 0.15 * (1 - dusk), 0.75 + 0.25 * (1 - dusk));
    const sa = (h - 6) / 12 * Math.PI;
    const c = p ? p.pos : envMenuC;
    sun.position.set(c.x + Math.cos(sa) * 80, c.y + Math.max(20, Math.abs(Math.sin(sa)) * 110), c.z + 40);
    sun.target.position.copy(c);
    V.World.stars.material.opacity = V.clamp(1 - day * 1.6, 0, 1);
    V.World.sky.position.copy(camera.position); V.World.stars.position.copy(camera.position);
    if (p && G.state === 'play') {
      const night = day < 0.3;
      const want = zone === 'mine' ? 'dungeon' : (night ? 'night' : 'world');
      if (!V._bossMusic) V.Audio.music(want);
    }
  }

  // ───────────── Камера ─────────────
  function updateCamera(dt) {
    const p = G.player;
    const c = G.cam;
    // мягкое следование за спиной при движении
    if (p.moveNow > 0.1 && V.T - V.Input.lastCamTouch > 1.8 && !G.approach) {
      const inp = V.Input.getMove();
      if (inp.y > 0.3 || p.mounted) c.yaw += V.angDiff(c.yaw, p.yaw) * Math.min(1, dt * 1.2);
    }
    const tgt = camTgt.set(p.pos.x, p.pos.y + 1.7 + (p.mounted ? 1 : 0), p.pos.z);
    let dist = c.dist;
    const dir = camDir.set(-Math.sin(c.yaw) * Math.cos(c.pitch), Math.sin(c.pitch), -Math.cos(c.yaw) * Math.cos(c.pitch));
    const pos = camPos.copy(tgt).addScaledVector(dir, dist);
    if (V.World.inDungeon(p.pos)) {
      for (let i = 0; i < 12 && !V.World.inRooms(pos.x, pos.z, 0.3); i++) { dist *= 0.85; pos.copy(tgt).addScaledVector(dir, dist); }
      pos.y = Math.min(pos.y, 7.5);
    }
    const gy = V.World.height(pos.x, pos.z) + 0.6;
    if (pos.y < gy) pos.y = gy;
    camera.position.lerp(pos, 1 - Math.exp(-dt * 14));
    if (c.shake > 0) {
      camera.position.x += V.rand(-1, 1) * c.shake * 0.4; camera.position.y += V.rand(-1, 1) * c.shake * 0.4;
      c.shake = Math.max(0, c.shake - dt * 1.8);
    }
    camera.lookAt(tgt);
  }
  function updateMenuCamera(dt) {
    if (G.state === 'create' && preview) {
      const pp = preview.root.position;
      preview.root.rotation.y = menuYaw;
      V.Models.animate(preview, { move: 0, attack: -1 }, dt);
      camera.position.set(pp.x + 1.4, pp.y + 2.0, pp.z + 5.2);
      camera.lookAt(pp.x + 1.4, pp.y + 1.2, pp.z);
      return;
    }
    menuYaw += dt * 0.05;
    camera.position.set(Math.sin(menuYaw) * 55, 26, 110 + Math.cos(menuYaw) * 55);
    camera.lookAt(0, 4, 105);
  }

  // ───────────── Главный цикл ─────────────
  function loop(ts) {
    requestAnimationFrame(loop); // следующий кадр заказан до любой ошибки — цикл не останавливается
    try { frame(ts); } catch (e) { V.reportError(e, 'кадр'); }
  }
  function frame(ts) {
    if (pauseReasons.size) { lastTs = ts; return; } // свёрнуто: ни симуляции, ни отрисовки
    let raw = (ts - lastTs) / 1000;
    lastTs = ts;
    if (resetDt || !(raw > 0) || raw > 1) { raw = 1 / 60; resetDt = false; arReset(1); } // старт, пауза, долгий фриз
    const dt = Math.min(MAX_DT, raw);
    frames++; fpsT += raw;
    if (fpsT >= 1) { G.fps = Math.round(frames / fpsT); frames = 0; fpsT = 0; }
    arUpdate(raw);
    try { step(dt); } catch (e) { V.reportError(e, 'шаг'); }
    try { renderer.render(scene, camera); } catch (e) { V.reportError(e, 'отрисовка'); }
  }
  function step(dt) {
    const play = G.state === 'play' && G.player;
    const paused = play && V.UI.isWinOpen();
    if (!paused) V.T += dt;
    V.World.update(dt, V.T);
    V.call(V.Audio, 'update', dt); // зона → музыка, эмбиент, шаги
    if (!play) { updateEnv(dt); updateMenuCamera(dt); animateIdle(dt); return; }
    if (paused) { updateEnv(0); updateCamera(dt); V.UI.update(0); return; }
    const p = G.player;
    // таймеры
    for (let i = G.timers.length - 1; i >= 0; i--) {
      if (i >= G.timers.length || V.T < G.timers[i].at) continue;
      const t = G.timers[i]; G.timers.splice(i, 1);
      try { t.fn(); } catch (e) { V.reportError(e, 'таймер'); }
    }
    const hpBefore = p.hp;
    // юниты (ошибка в одном юните не останавливает остальных)
    const list = unitsBuf; list.length = 0;
    for (const u of V.units) list.push(u);
    for (const u of list) {
      try { updateUnit(u, p, dt); } catch (e) { V.reportError(e, 'юнит ' + (u.type || u.kind)); }
    }
    list.length = 0;
    if (p.hp < hpBefore) p._lastHit = V.T;
    try { updatePlayer(dt); } catch (e) { V.reportError(e, 'игрок'); }
    for (const nd of G.nodes) if (nd.active && nd.mesh.visible) nd.mesh.rotation.y += dt * 0.4;
    // редкие обновления: отсечение по дистанции (4 раза в секунду), респавн и прочий учёт (2 раза в секунду)
    cullT -= dt;
    if (cullT <= 0) { cullT = 0.25; cull(p); }
    slowT -= dt;
    if (slowT <= 0) { slowT = 0.5; slowTick(p); }
    // выбор цели
    const t = p.target;
    if (t && (t.dead && V.T - t.deathT > 12 || (t.root && !t.root.parent))) G.selectTarget(null);
    const sel = V.FX.sel;
    if (p.target && p.target.root && p.target.root.parent) {
      sel.visible = true;
      sel.position.set(p.target.pos.x, p.target.pos.y + 0.12, p.target.pos.z);
      const s = p.target.radius * 1.5 + 0.4; sel.scale.set(s, s, s);
      sel.material.color.setHex(p.target.kind === 'npc' || p.target.kind === 'pet' ? 0x44ff66 : (p.target.faction === 'neutral' && p.target.ai.state !== 'combat' ? 0xffd23a : 0xff3322));
    } else sel.visible = false;
    try { V.FX.update(dt); } catch (e) { V.reportError(e, 'эффекты'); }
    updateEnv(dt);
    updateCamera(dt);
    try { V.UI.update(dt); } catch (e) { V.reportError(e, 'интерфейс'); }
    saveT += dt;
    if (saveT > 30) { saveT = 0; G.save(false); }
  }
  function updateUnit(u, p, dt) {
    if (u.kind === 'mob') {
      const far = V.d2(u.pos, p.pos) > 120 && u.ai.state === 'idle';
      if (!far) { C.updateUnit(u, dt); C.ai(u, dt, p); }
      if (u.dead && u.removeAt && V.T >= u.removeAt) { G.destroyUnit(u); return; }
      if (!far && u.root && u.root.visible) {
        const atk = V.T - u.attackT < 0.5 ? (V.T - u.attackT) / 0.5 : -1;
        V.Models.animate(u.P, { move: u.moveNow, attack: atk, cast: !!u.cast, dead: u.dead }, dt);
      }
      syncRoot(u);
    } else if (u.kind === 'pet') {
      C.updateUnit(u, dt); C.petAI(u, dt, p);
      const atk = V.T - u.attackT < 0.4 ? (V.T - u.attackT) / 0.4 : -1;
      V.Models.animate(u.P, { move: u.moveNow, attack: atk, dead: u.dead }, dt);
      syncRoot(u);
    } else if (u.kind === 'npc') {
      if (u.root.visible) { V.Models.animate(u.P, { move: 0, attack: -1 }, dt); }
      const pd = V.d2(u.pos, p.pos);
      if (pd < 8 && !p.dead) u.yaw += V.angDiff(u.yaw, V.yawTo(u.pos, p.pos)) * Math.min(1, dt * 3);
      syncRoot(u);
    } else if (u === p) {
      C.updateUnit(p, dt);
    }
  }
  const ADD_IDLE_TTL = 25; // призванные боссом помощники, оставшиеся без боя, исчезают через столько секунд
  function slowTick(p) {
    // респавн мобов и узлов
    for (const sp of G.spawns) {
      if (!sp.unit && sp.respawnAt && V.T >= sp.respawnAt && V.d2xz(sp.x, sp.z, p.pos.x, p.pos.z) > 25) spawnAt(sp);
      else if (sp.unit && sp.unit.dead && !sp.respawnAt) sp.respawnAt = V.T + 45;
    }
    for (const nd of G.nodes) if (!nd.active && V.T >= nd.respawnAt) { nd.active = true; nd.mesh.visible = V.World.inDungeon(nd.pos) === V.World.inDungeon(p.pos) && (!nd.def.quest || G.questActive(nd.def.quest)); }
    // помощники боссов после сброса боя иначе копятся в мире
    let bossOn = false;
    for (let i = V.units.length - 1; i >= 0; i--) {
      const u = V.units[i];
      if (u.boss && !u.dead && u.ai.state === 'combat') bossOn = true;
      if (!u.isAdd || u.dead) continue;
      if (u.ai.state === 'combat') u.idleSince = 0;
      else if (!u.idleSince) u.idleSince = V.T;
      else if (V.T - u.idleSince > ADD_IDLE_TTL) G.destroyUnit(u);
    }
    // боевая музыка босса
    if (bossOn !== !!V._bossMusic) { V._bossMusic = bossOn; if (bossOn) V.Audio.music('boss'); else V.Audio.music(zone === 'mine' ? 'dungeon' : 'world'); }
  }
  function animateIdle(dt) {
    for (const u of V.units) {
      if (u.kind === 'npc' && u.root) V.Models.animate(u.P, { move: 0, attack: -1 }, dt);
      if (u.kind === 'mob' && u.root && u.ai.state === 'idle') { C.ai(u, dt, null); V.Models.animate(u.P, { move: u.moveNow, attack: -1, dead: u.dead }, dt); syncRoot(u); }
    }
  }
  function cull(p) {
    const dun = V.World.inDungeon(p.pos);
    const vd = G.viewDist * 0.75;
    for (const u of V.units) {
      if (!u.root) continue;
      const same = V.World.inDungeon(u.pos) === dun;
      u.root.visible = same && V.d2(u.pos, p.pos) < (u.kind === 'npc' ? vd + 20 : vd);
    }
    for (const nd of G.nodes) nd.mesh.visible = nd.active && V.World.inDungeon(nd.pos) === dun && V.d2(nd.pos, p.pos) < vd && (!nd.def.quest || G.questActive(nd.def.quest));
  }

  window.addEventListener('load', () => G.init());
})(window.V);
