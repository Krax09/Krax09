// Вельмора — построение мира: рельеф, зоны, растительность, деревня, лагерь, шахта-подземелье, коллизии.
'use strict';
(function (V) {
  const W = {};
  V.World = W;
  const SIZE = 440, HALF = 220, SEG = 176, CELL = SIZE / SEG;
  W.HALF = HALF;
  W.WATER_Y = -0.7;
  W.DUNGEON_X = 700;

  // ───── Зоны и дороги ─────
  const ZW = ['village', 'forest', 'camp', 'marsh', 'hills', 'pass', 'meadow'];
  const ROADS = [
    [[0, 110], [-40, 96], [-75, 92], [-110, 70], [-140, 45]],
    [[0, 110], [40, 92], [75, 72], [105, 62]],
    [[0, 110], [0, 70], [2, 20], [-10, -10]],
    [[-10, -10], [-40, -30], [-62, -34], [-95, -60]],
    [[-10, -10], [30, -35], [62, -48], [95, -80]],
    [[-10, -10], [-2, -60], [0, -100], [3, -150]],
  ];
  W.ROADS = ROADS;
  function segDist(px, pz, ax, az, bx, bz) {
    const dx = bx - ax, dz = bz - az;
    const t = V.clamp(((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz), 0, 1);
    return V.d2xz(px, pz, ax + dx * t, az + dz * t);
  }
  W.roadDist = function (x, z) {
    let best = 1e9;
    for (const r of ROADS) for (let i = 0; i < r.length - 1; i++) {
      const d = segDist(x, z, r[i][0], r[i][1], r[i + 1][0], r[i + 1][1]);
      if (d < best) best = d;
    }
    return best;
  };
  function zoneWeights(x, z) {
    const w = {}; let s = 0;
    for (const id of ZW) {
      const Z = V.ZONES[id];
      const d = V.d2xz(x, z, Z.x, Z.z) / Z.r;
      const v = Math.exp(-d * d * 2.2);
      w[id] = v; s += v;
    }
    if (s < 1e-4) { w.meadow = 1; s = 1; }
    for (const id of ZW) w[id] /= s;
    return w;
  }
  W.zoneWeights = zoneWeights;
  W.zoneAt = function (x, z) {
    if (x > W.DUNGEON_X) return 'mine';
    const vd = V.d2xz(x, z, V.ZONES.village.x, V.ZONES.village.z);
    if (vd < 44) return 'village';
    let best = 'meadow', bv = 1e9;
    for (const id of ZW) {
      if (id === 'village') continue;
      const Z = V.ZONES[id];
      const d = V.d2xz(x, z, Z.x, Z.z) / Z.r;
      if (d < bv) { bv = d; best = id; }
    }
    return best;
  };

  // ───── Высоты ─────
  function rawHeight(x, z) {
    const w = zoneWeights(x, z);
    let h = (V.fbm(x * 0.012 + 50, z * 0.012 + 50, 4) - 0.5) * 14 + (V.fbm(x * 0.05 + 100, z * 0.05, 2) - 0.5) * 2.5;
    // холмы — гребни
    const ridge = 1 - Math.abs(V.fbm(x * 0.02 + 7, z * 0.02 + 3, 3) * 2 - 1);
    h += w.hills * (ridge * 15 + 3);
    h += w.forest * 1.5;
    // топь — низина с лужами
    h = h * (1 - w.marsh * 0.8) - w.marsh * (1.3 + (V.fbm(x * 0.06, z * 0.06, 2) - 0.5) * 2.2);
    h *= 1 - w.camp * 0.5;
    h += w.pass * 4;
    // озеро в долине
    const ld = V.d2xz(x, z, 48, 12);
    if (ld < 26) h -= V.smooth(1 - ld / 26) * 5.5;
    // деревня — ровное плато
    const vd = V.d2xz(x, z, 0, 110);
    const vf = V.smooth(V.clamp(1 - (vd - 30) / 22, 0, 1));
    h = V.lerp(h, 1.2, vf);
    // лагерь — площадка
    const cd = V.d2xz(x, z, 115, 58);
    h = V.lerp(h, 0.8, V.smooth(V.clamp(1 - (cd - 18) / 14, 0, 1)));
    // дороги чуть сглажены
    const rd = W.roadDist(x, z);
    if (rd < 5) h = V.lerp(h, h * 0.75 + 0.3, (1 - rd / 5));
    // окраины — горы
    const e = Math.max(Math.abs(x), Math.abs(z));
    if (e > 178) h += Math.pow((e - 178) / 42, 2) * 40 + V.fbm(x * 0.05, z * 0.05, 2) * 8 * V.clamp((e - 178) / 20, 0, 1);
    // скала над входом в шахту
    const md = V.d2xz(x, z, 0, -178);
    if (md < 26 && z < -160) h += V.smooth(V.clamp((-160 - z) / 10, 0, 1)) * 22 * V.smooth(1 - md / 26);
    // площадка у шахты
    const mp = V.d2xz(x, z, 0, -150);
    h = V.lerp(h, 2.5, V.smooth(V.clamp(1 - (mp - 8) / 8, 0, 1)));
    return h;
  }
  W.rawHeight = rawHeight;
  let hgrid = null;
  function buildGrid() {
    hgrid = new Float32Array((SEG + 1) * (SEG + 1));
    for (let iz = 0; iz <= SEG; iz++) for (let ix = 0; ix <= SEG; ix++) {
      hgrid[iz * (SEG + 1) + ix] = rawHeight(-HALF + ix * CELL, -HALF + iz * CELL);
    }
  }
  W.height = function (x, z) {
    if (x > W.DUNGEON_X) return 0;
    const gx = V.clamp((x + HALF) / CELL, 0, SEG - 0.001), gz = V.clamp((z + HALF) / CELL, 0, SEG - 0.001);
    const ix = Math.floor(gx), iz = Math.floor(gz), fx = gx - ix, fz = gz - iz;
    const i = iz * (SEG + 1) + ix;
    const a = hgrid[i], b = hgrid[i + 1], c = hgrid[i + SEG + 1], d = hgrid[i + SEG + 2];
    // та же триангуляция, что у PlaneGeometry (диагональ b–c)
    if (fx + fz <= 1) return a + (b - a) * fx + (c - a) * fz;
    return d + (c - d) * (1 - fx) + (b - d) * (1 - fz);
  };
  W.inDungeon = (p) => p.x > W.DUNGEON_X;
  W.inWater = (p) => !W.inDungeon(p) && W.height(p.x, p.z) < W.WATER_Y - 0.25;

  // ───── Коллизии ─────
  const circles = [], boxes = [];
  const GRID = 8, cgrid = new Map();
  function addCircle(x, z, r) {
    const c = { x, z, r }; circles.push(c);
    const gx0 = Math.floor((x - r) / GRID), gx1 = Math.floor((x + r) / GRID);
    const gz0 = Math.floor((z - r) / GRID), gz1 = Math.floor((z + r) / GRID);
    for (let gx = gx0; gx <= gx1; gx++) for (let gz = gz0; gz <= gz1; gz++) {
      const k = gx * 10007 + gz; let a = cgrid.get(k); if (!a) { a = []; cgrid.set(k, a); } a.push(c);
    }
  }
  function addBox(x, z, hw, hd) { boxes.push({ x, z, hw, hd }); }
  W.addCircle = addCircle;
  W.blocked = function (x, z, r) {
    const k = Math.floor(x / GRID) * 10007 + Math.floor(z / GRID);
    const a = cgrid.get(k);
    if (a) for (const c of a) if (V.d2xz(x, z, c.x, c.z) < c.r + r) return true;
    for (const b of boxes) if (Math.abs(x - b.x) < b.hw + r && Math.abs(z - b.z) < b.hd + r) return true;
    return false;
  };
  // Выталкивает позицию из препятствий. old — предыдущая позиция (для подземелья)
  W.collide = function (pos, r, old) {
    if (pos.x > W.DUNGEON_X) { dungeonClamp(pos, r, old); return; }
    const gx = Math.floor(pos.x / GRID), gz = Math.floor(pos.z / GRID);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      const a = cgrid.get((gx + dx) * 10007 + gz + dz);
      if (!a) continue;
      for (const c of a) {
        const ddx = pos.x - c.x, ddz = pos.z - c.z, d = Math.sqrt(ddx * ddx + ddz * ddz), m = c.r + r;
        if (d < m && d > 1e-4) { pos.x = c.x + ddx / d * m; pos.z = c.z + ddz / d * m; }
      }
    }
    for (const b of boxes) {
      const ox = b.hw + r - Math.abs(pos.x - b.x), oz = b.hd + r - Math.abs(pos.z - b.z);
      if (ox > 0 && oz > 0) {
        if (ox < oz) pos.x += pos.x > b.x ? ox : -ox; else pos.z += pos.z > b.z ? oz : -oz;
      }
    }
    const lim = HALF - 8;
    pos.x = V.clamp(pos.x, -lim, lim); pos.z = V.clamp(pos.z, -lim, lim);
  };

  // ───── Подземелье: комнаты-прямоугольники [x0, x1, z0, z1] ─────
  const DX = 1000;
  W.ROOMS = [
    [DX - 12, DX + 12, -30, 0],
    [DX - 4, DX + 4, -40, -29],
    [DX - 20, DX + 20, -76, -38],
    [DX - 5, DX + 5, -87, -74],
    [DX - 20, DX + 22, -131, -85],
    [DX - 5, DX + 5, -140, -129],
    [DX - 16, DX + 16, -170, -138],
    [DX - 4, DX + 4, -180, -168],
    [DX - 14, DX + 14, -214, -178],
    [DX - 5, DX + 5, -224, -212],
    [DX - 22, DX + 22, -270, -222],
  ];
  function inRooms(x, z, r) {
    for (const R of W.ROOMS) if (x >= R[0] + r && x <= R[1] - r && z >= R[2] + r && z <= R[3] - r) return true;
    return false;
  }
  W.inRooms = inRooms;
  function dungeonClamp(pos, r, old) {
    if (inRooms(pos.x, pos.z, r)) return;
    if (old) {
      if (inRooms(pos.x, old.z, r)) { pos.z = old.z; return; }
      if (inRooms(old.x, pos.z, r)) { pos.x = old.x; return; }
      if (inRooms(old.x, old.z, r)) { pos.x = old.x; pos.z = old.z; return; }
    }
    // аварийно — к ближайшей точке ближайшей комнаты
    let best = null, bd = 1e9;
    for (const R of W.ROOMS) {
      const x = V.clamp(pos.x, R[0] + r, R[1] - r), z = V.clamp(pos.z, R[2] + r, R[3] - r);
      const d = V.d2xz(pos.x, pos.z, x, z); if (d < bd) { bd = d; best = [x, z]; }
    }
    pos.x = best[0]; pos.z = best[1];
  }

  // Порталы: вход в шахту ↔ подземелье
  W.PORTALS = [
    { id: 'mine_in', x: 0, z: -162, r: 3.5, to: { x: DX, z: -8, yaw: Math.PI }, label: 'Войти в Расколотую шахту' },
    { id: 'mine_out', x: DX, z: -1.5, r: 3, to: { x: 0, z: -152, yaw: 0 }, label: 'Выйти из шахты' },
    { id: 'mine_end', x: DX, z: -266, r: 3, to: { x: 0, z: -152, yaw: 0 }, label: 'Выйти на поверхность', needBoss: 'varrhem' },
  ];
  W.GRAVEYARDS = [
    { x: 0, z: 135, name: 'Дубравный Брод' },
    { x: -40, z: -20, name: 'Перекрёсток' },
    { x: 40, z: -30, name: 'Перекрёсток' },
    { x: 0, z: -146, name: 'Вход в шахту' },
  ];

  // ───── Случайная точка на суше без препятствий ─────
  W.randomPoint = function (x, z, r, rng) {
    rng = rng || Math.random;
    for (let i = 0; i < 30; i++) {
      const a = rng() * Math.PI * 2, d = Math.sqrt(rng()) * r;
      const px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d;
      if (px > W.DUNGEON_X) { if (inRooms(px, pz, 1)) return { x: px, z: pz }; continue; }
      if (W.height(px, pz) < W.WATER_Y + 0.1) continue;
      if (W.blocked(px, pz, 1)) continue;
      return { x: px, z: pz };
    }
    return { x, z };
  };

  // ───── Построение сцены ─────
  W.build = function (scene, quality) {
    buildGrid();
    W.scene = scene;
    const rng = V.rng(1337);
    W.anim = [];
    W.lights = [];
    W.worldOnly = [];
    W.quality = quality;
    buildTerrain(scene);
    buildWater(scene);
    buildSky(scene);
    buildVillage(scene, rng);
    buildCamp(scene, rng);
    buildMarsh(scene, rng);
    buildHills(scene, rng);
    buildMineEntrance(scene);
    buildDungeon(scene, rng);
    buildVegetation(scene, rng, quality);
    bakeStatic(scene);
    bakeStatic(W.dungeonGroup);
    buildMotes(scene, quality);
    buildMinimap();
  };

  // Склейка статичных мешей по чанкам 48×48 — резко сокращает число вызовов отрисовки
  function bakeStatic(parent) {
    const cand = parent.children.filter((c) => c.isMesh && !c.isInstancedMesh && !c.userData.dynamic && c !== W.terrain && c !== W.water && c !== W.sky && c.material && c.material.isMeshLambertMaterial && !c.material.transparent && !c.material.vertexColors && c.material.emissive.getHex() === 0);
    const chunks = new Map();
    for (const m of cand) {
      const k = Math.floor(m.position.x / 48) + ',' + Math.floor(m.position.z / 48);
      if (!chunks.has(k)) chunks.set(k, []);
      chunks.get(k).push(m);
    }
    for (const list of chunks.values()) {
      const g = new THREE.Group(); parent.add(g);
      for (const m of list) { parent.remove(m); g.add(m); }
      V.Models.bakeGroup(g);
    }
  }

  function terrainColor(x, z, h, slope) {
    const w = zoneWeights(x, z);
    const n = V.fbm(x * 0.08, z * 0.08, 2);
    const col = new THREE.Color(0, 0, 0);
    const add = (hex, k) => { if (k <= 0) return; const c = new THREE.Color(hex); col.r += c.r * k; col.g += c.g * k; col.b += c.b * k; };
    add(0x5f9a3e, w.meadow + w.village);
    add(0x3c6a2c, w.forest);
    add(0x8f8a4c, w.camp);
    add(0x4e5444, w.marsh);
    add(0x6f8a74, w.hills);
    add(0x7a7a6c, w.pass);
    col.multiplyScalar(0.85 + n * 0.3);
    // ил у воды
    if (h < W.WATER_Y + 0.6) col.lerp(new THREE.Color(w.marsh > 0.3 ? 0x3a3a2c : 0x9a8a5a), V.clamp((W.WATER_Y + 0.6 - h) / 1.2, 0, 1));
    // склоны — камень
    if (slope > 0.5) col.lerp(new THREE.Color(0x7a7670), V.clamp((slope - 0.5) * 1.6, 0, 0.9));
    // горы — снег высоко
    if (h > 30) col.lerp(new THREE.Color(0xe8eef2), V.clamp((h - 30) / 10, 0, 1));
    // дороги
    const rd = W.roadDist(x, z);
    if (rd < 3.2) col.lerp(new THREE.Color(0x8a7656), (1 - rd / 3.2) * 0.85);
    // пепел в топи
    if (w.marsh > 0.4 && n > 0.55) col.lerp(new THREE.Color(0x77776e), (n - 0.55) * 2);
    return col;
  }
  W.terrainColor = terrainColor;

  function buildTerrain(scene) {
    const g = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG);
    g.rotateX(-Math.PI / 2);
    const pos = g.attributes.position;
    const cols = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const ix = Math.round((x + HALF) / CELL), iz = Math.round((z + HALF) / CELL);
      const h = hgrid[iz * (SEG + 1) + ix];
      pos.setY(i, h);
      const hx = hgrid[iz * (SEG + 1) + Math.min(SEG, ix + 1)] - hgrid[iz * (SEG + 1) + Math.max(0, ix - 1)];
      const hz = hgrid[Math.min(SEG, iz + 1) * (SEG + 1) + ix] - hgrid[Math.max(0, iz - 1) * (SEG + 1) + ix];
      const slope = Math.sqrt(hx * hx + hz * hz) / (CELL * 2);
      const c = terrainColor(x, z, h, slope);
      cols[i * 3] = c.r; cols[i * 3 + 1] = c.g; cols[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true }));
    m.receiveShadow = true;
    m.name = 'terrain';
    scene.add(m);
    W.terrain = m;
  }

  // Вода: сетка только там, где есть вода; в вершинах — глубина и оттенок (мутная в топи).
  // Шейдер (WebGL1, mediump): три бегущие волны в нормалях, френель к цвету неба, блик солнца/луны,
  // светлая пенная кромка у берега. Координаты в шейдере — относительно камеры (точность mediump),
  // фазы волн считаются на CPU.
  const WAVES = [[0.38, 0.22, 1.1, 0.09], [-0.21, 0.47, 0.9, 0.07], [0.83, -0.61, 1.7, 0.035]];
  function buildWater(scene) {
    const N = 110, step = SIZE / N, NV = N + 1;
    const pos = new Float32Array(NV * NV * 3), dep = new Float32Array(NV * NV), tint = new Float32Array(NV * NV * 4);
    const deep = new THREE.Color(0x1d5878), murky = new THREE.Color(0x34442a), cold = new THREE.Color(0x2a6a90), c = new THREE.Color();
    for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
      const k = j * NV + i, x = -HALF + i * step, z = -HALF + j * step;
      pos[k * 3] = x; pos[k * 3 + 1] = 0; pos[k * 3 + 2] = z;
      dep[k] = W.WATER_Y - W.height(x, z);
      const w = zoneWeights(x, z);
      c.copy(deep).lerp(cold, V.clamp((w.hills + w.pass) * 1.2, 0, 1)).lerp(murky, V.clamp(w.marsh * 1.6, 0, 1));
      tint[k * 4] = c.r; tint[k * 4 + 1] = c.g; tint[k * 4 + 2] = c.b; tint[k * 4 + 3] = 1 - V.clamp(w.marsh * 1.4, 0, 0.6); // отражающая способность
    }
    const idx = [];
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const a0 = j * NV + i, b0 = a0 + 1, c0 = a0 + NV, d0 = c0 + 1;
      if (Math.max(dep[a0], dep[b0], dep[c0], dep[d0]) > -0.35) idx.push(a0, c0, b0, b0, c0, d0);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('depth', new THREE.BufferAttribute(dep, 1));
    g.setAttribute('tint', new THREE.BufferAttribute(tint, 4));
    g.setIndex(idx);
    g.computeBoundingSphere();
    W.waterU = {
      uCam: { value: new THREE.Vector3() }, uPh: { value: new THREE.Vector3() }, uFoam: { value: 0 },
      uSkyTop: { value: new THREE.Color(0x3a78c8) }, uSkyHor: { value: new THREE.Color(0xbcd8e8) },
      uSunDir: { value: new THREE.Vector3(0.5, 0.7, 0.3).normalize() }, uSunCol: { value: new THREE.Color(0xfff2dd) },
      uAmb: { value: new THREE.Color(0.8, 0.8, 0.85) },
      uFogCol: { value: new THREE.Color(0xbcd8e8) }, uFogNear: { value: 60 }, uFogFar: { value: 160 },
    };
    const wv = (i) => 'vec2(' + WAVES[i][0].toFixed(2) + ', ' + WAVES[i][1].toFixed(2) + ')';
    const low = W.quality === 'low'; // на слабом качестве: две волны и без солнечного блика
    const m = new THREE.ShaderMaterial({
      uniforms: W.waterU, transparent: true, depthWrite: false, fog: false,
      vertexShader: [
        'attribute float depth; attribute vec4 tint;',
        'uniform vec3 uCam;',
        'varying float vDepth; varying vec4 vTint; varying vec3 vRel; varying float vFogD;',
        'void main() {',
        '  vec4 w = modelMatrix * vec4(position, 1.0);',
        '  vRel = w.xyz - uCam; vDepth = depth; vTint = tint;',
        '  vec4 mv = viewMatrix * w; vFogD = -mv.z;',
        '  gl_Position = projectionMatrix * mv;',
        '}'].join('\n'),
      fragmentShader: [
        'uniform vec3 uPh; uniform float uFoam; uniform vec3 uSkyTop; uniform vec3 uSkyHor; uniform vec3 uSunDir; uniform vec3 uSunCol;',
        'uniform vec3 uAmb; uniform vec3 uFogCol; uniform float uFogNear; uniform float uFogFar;',
        'varying float vDepth; varying vec4 vTint; varying vec3 vRel; varying float vFogD;',
        'void main() {',
        '  vec2 p = vRel.xz;',
        '  float a1 = dot(p, ' + wv(0) + ') + uPh.x;',
        '  float a2 = dot(p, ' + wv(1) + ') + uPh.y;',
        '  float a3 = dot(p, ' + wv(2) + ') + uPh.z;',
        '  vec2 gr = ' + wv(0) + ' * (cos(a1) * ' + WAVES[0][3].toFixed(3) + ') + ' + wv(1) + ' * (cos(a2) * ' + WAVES[1][3].toFixed(3) + ')' + (low ? '' : ' + ' + wv(2) + ' * (cos(a3) * ' + WAVES[2][3].toFixed(3) + ')') + ';',
        '  vec3 n = normalize(vec3(-gr.x, 1.0, -gr.y));',
        '  vec3 v = normalize(-vRel);',
        '  float ndv = max(dot(n, v), 0.0);',
        '  float f1 = 1.0 - ndv; float f2 = f1 * f1;',
        '  float fres = 0.06 + 0.94 * f2 * f2;',
        '  float dk = clamp(vDepth / 2.5, 0.0, 1.0);',
        '  vec3 shallow = vTint.rgb * 1.5 + vec3(0.03, 0.08, 0.06);',
        '  vec3 body = mix(shallow, vTint.rgb, dk) * (uAmb * 1.1 + 0.05);',
        '  vec3 r = reflect(-v, n);',
        '  vec3 refl = mix(uSkyHor, uSkyTop, clamp(r.y * 1.6, 0.0, 1.0));',
        '  vec3 col = mix(body, refl, fres * 0.85 * vTint.a);',
        '  vec3 h = normalize(uSunDir + v);',
        low ? '' : '  col += uSunCol * pow(max(dot(n, h), 0.0), 90.0) * 1.3 * vTint.a;',
        '  float shore = 1.0 - smoothstep(0.0, 0.32, vDepth);',
        '  float band = 0.5 + 0.5 * sin(vDepth * 9.0 - uFoam + sin(a1 * 2.0) * 0.7);',
        '  float foam = shore * (0.5 + 0.5 * band);',
        '  col = mix(col, vec3(0.93, 0.97, 1.0) * (uAmb * 0.9 + 0.08), foam * 0.6 * vTint.a);',
        '  float alpha = max(mix(0.6, 0.9, dk), foam * 0.8) * smoothstep(-0.04, 0.07, vDepth);',
        '  col = mix(col, uFogCol, smoothstep(uFogNear, uFogFar, vFogD));',
        '  gl_FragColor = vec4(col, alpha);',
        '}'].join('\n'),
    });
    const mesh = new THREE.Mesh(g, m);
    mesh.position.y = W.WATER_Y;
    mesh.userData.dynamic = true;
    scene.add(mesh);
    W.water = mesh;
  }
  function updateWater(cam, t) {
    if (!W.waterU) return;
    const U = W.waterU, c = cam.position, TAU = Math.PI * 2;
    U.uCam.value.copy(c);
    const ph = (i) => (((WAVES[i][0] * c.x + WAVES[i][1] * c.z + WAVES[i][2] * t) % TAU) + TAU) % TAU;
    U.uPh.value.set(ph(0), ph(1), ph(2));
    U.uFoam.value = (t * 1.6) % TAU;
  }

  function buildSky(scene) {
    const g = new THREE.SphereGeometry(400, 16, 10);
    W.skyU = {
      top: { value: new THREE.Color(0x3a78c8) }, horizon: { value: new THREE.Color(0xbcd8e8) }, bottom: { value: new THREE.Color(0x6a8a9a) },
      sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunCol: { value: new THREE.Color(0, 0, 0) },
      moonDir: { value: new THREE.Vector3(0, -1, 0) }, moonK: { value: 0 },
    };
    const m = new THREE.ShaderMaterial({
      uniforms: W.skyU, side: THREE.BackSide, depthWrite: false, fog: false,
      vertexShader: 'varying vec3 vW; void main(){ vec4 w = modelMatrix*vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix*viewMatrix*w; }',
      fragmentShader: [
        'uniform vec3 top; uniform vec3 horizon; uniform vec3 bottom; uniform vec3 sunDir; uniform vec3 sunCol; uniform vec3 moonDir; uniform float moonK;',
        'varying vec3 vW;',
        'void main(){',
        '  vec3 d = normalize(vW - cameraPosition); float h = d.y;',
        '  vec3 c = h > 0.0 ? mix(horizon, top, pow(min(1.0, h * 1.4), 0.7)) : mix(horizon, bottom, min(1.0, -h * 4.0));',
        '  float s = max(dot(d, sunDir), 0.0); float s2 = s * s; float s4 = s2 * s2;',
        '  c += sunCol * (s4 * s4 * 0.22 + smoothstep(0.9965, 0.998, s) * 1.4) * step(-0.02, h);',
        '  float m = max(dot(d, moonDir), 0.0);',
        '  c += vec3(0.78, 0.85, 1.0) * moonK * (smoothstep(0.9975, 0.9988, m) * 0.85 + pow(m, 40.0) * 0.1) * step(-0.02, h);',
        '  gl_FragColor = vec4(c, 1.0);',
        '}'].join('\n'),
    });
    const sky = new THREE.Mesh(g, m); sky.renderOrder = -10; sky.frustumCulled = false;
    scene.add(sky); W.sky = sky;
    // звёзды
    const n = 500, pts = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, y = Math.random() * 0.9 + 0.1, r = Math.sqrt(1 - y * y);
      pts[i * 3] = Math.cos(a) * r * 380; pts[i * 3 + 1] = y * 380; pts[i * 3 + 2] = Math.sin(a) * r * 380;
    }
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(pts, 3));
    W.stars = new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false }));
    W.stars.frustumCulled = false;
    scene.add(W.stars);
  }

  // ───── Помощники для построек ─────
  const mat = (c, o) => V.Models.mat(c, o);
  function box(scene, w, h, d, color, x, y, z, ry, opts) {
    const m = new THREE.Mesh(V.Models.geo('box', w, h, d), mat(color, opts));
    m.position.set(x, y, z); if (ry) m.rotation.y = ry; scene.add(m); return m;
  }
  function onGround(x, z, off) { return W.height(x, z) + (off || 0); }
  function house(scene, x, z, w, d, wall, roof, opts) {
    opts = opts || {};
    const g = onGround(x, z) - 0.2;
    const hgt = opts.h || 3.4;
    box(scene, w, hgt, d, wall, x, g + hgt / 2, z);
    // фахверк
    const beam = 0x4a3020;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(scene, 0.3, hgt, 0.3, beam, x + sx * (w / 2), g + hgt / 2, z + sz * (d / 2));
    box(scene, w + 0.1, 0.25, d + 0.1, beam, x, g + hgt, z);
    // крыша
    const r = new THREE.Mesh(new THREE.ConeGeometry(Math.max(w, d) * 0.78, 2.6, 4), mat(roof));
    r.position.set(x, g + hgt + 1.3, z); r.rotation.y = Math.PI / 4; r.scale.set(w / Math.max(w, d), 1, d / Math.max(w, d));
    scene.add(r);
    // дверь и окна
    const front = opts.front || 1; // +z
    box(scene, 1.2, 2.0, 0.1, 0x3a2410, x, g + 1.0, z + front * (d / 2 + 0.05));
    box(scene, 0.8, 0.7, 0.1, 0xffd27a, x - w / 3, g + 2.0, z + front * (d / 2 + 0.05), 0, { emissive: 0x6a4a10 });
    box(scene, 0.8, 0.7, 0.1, 0xffd27a, x + w / 3, g + 2.0, z + front * (d / 2 + 0.05), 0, { emissive: 0x6a4a10 });
    if (opts.chimney) box(scene, 0.7, 2.2, 0.7, 0x6a6a6a, x + w / 4, g + hgt + 1.6, z - d / 5);
    addBox(x, z, w / 2 + 0.2, d / 2 + 0.2);
  }
  function lantern(scene, x, z, light) {
    const g = onGround(x, z);
    box(scene, 0.15, 3, 0.15, 0x3a2a1a, x, g + 1.5, z);
    box(scene, 0.8, 0.1, 0.1, 0x3a2a1a, x + 0.35, g + 2.95, z);
    const l = box(scene, 0.3, 0.4, 0.3, 0xffd27a, x + 0.7, g + 2.7, z, 0, { emissive: 0xffaa33 });
    W.anim.push({ type: 'lamp', mesh: l });
    addCircle(x, z, 0.3);
    if (light) addLight(x + 0.7, g + 2.6, z, 0xffb050, 1.2, 18);
  }
  function addLight(x, y, z, color, inten, dist) {
    const L = new THREE.PointLight(color, inten, dist, 2);
    L.position.set(x, y, z); W.scene.add(L); W.lights.push({ L, base: inten, flicker: true });
    return L;
  }
  function campfire(scene, x, z, big) {
    const g = onGround(x, z);
    for (let i = 0; i < 7; i++) {
      const a = i / 7 * Math.PI * 2;
      box(scene, 0.35, 0.25, 0.35, 0x6a6a6a, x + Math.cos(a) * 0.8, g + 0.12, z + Math.sin(a) * 0.8, a);
    }
    box(scene, 1.2, 0.15, 0.15, 0x4a2a10, x, g + 0.2, z, 0.5);
    box(scene, 1.2, 0.15, 0.15, 0x4a2a10, x, g + 0.2, z, -0.6);
    const f = new THREE.Mesh(V.Models.geo('cone', 0.45, 1.1, 5), mat(0xff8a22, { emissive: 0xff5500 }));
    f.position.set(x, g + 0.7, z); scene.add(f);
    const f2 = new THREE.Mesh(V.Models.geo('cone', 0.25, 0.8, 5), mat(0xffdd55, { emissive: 0xffaa00 }));
    f2.position.set(x, g + 0.6, z); scene.add(f2);
    W.anim.push({ type: 'fire', mesh: f, m2: f2, base: g });
    addLight(x, g + 1.5, z, 0xff8830, big ? 2.0 : 1.5, big ? 26 : 20);
    addCircle(x, z, 1.1);
  }
  function tent(scene, x, z, color, rot) {
    const g = onGround(x, z);
    const t = new THREE.Mesh(new THREE.ConeGeometry(2.4, 3, 4), mat(color));
    t.position.set(x, g + 1.5, z); t.rotation.y = rot || Math.PI / 4; scene.add(t);
    addCircle(x, z, 2.0);
  }
  function fenceLine(scene, pts, gaps) {
    const posts = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
      const len = V.d2xz(ax, az, bx, bz), n = Math.max(1, Math.round(len / 2.5));
      for (let k = 0; k < n; k++) {
        const t = k / n, x = V.lerp(ax, bx, t), z = V.lerp(az, bz, t);
        if (gaps && gaps.some((g) => V.d2xz(x, z, g[0], g[1]) < g[2])) continue;
        posts.push([x, z, Math.atan2(bx - ax, bz - az), len / n]);
      }
    }
    const pm = new THREE.InstancedMesh(V.Models.geo('box', 0.2, 1.4, 0.2), mat(0x6a4a2a), posts.length);
    const rm = new THREE.InstancedMesh(V.Models.geo('box', 0.08, 0.12, 1), mat(0x7a5a3a), posts.length * 2);
    const o = new THREE.Object3D();
    posts.forEach((p, i) => {
      const g = onGround(p[0], p[1]);
      o.position.set(p[0], g + 0.6, p[1]); o.rotation.set(0, p[2], 0); o.scale.set(1, 1, 1); o.updateMatrix(); pm.setMatrixAt(i, o.matrix);
      for (let r = 0; r < 2; r++) {
        o.position.set(p[0] + Math.sin(p[2]) * p[3] / 2, g + 0.5 + r * 0.5, p[1] + Math.cos(p[2]) * p[3] / 2);
        o.scale.set(1, 1, p[3]); o.updateMatrix(); rm.setMatrixAt(i * 2 + r, o.matrix);
      }
      addCircle(p[0], p[1], 0.4);
    });
    scene.add(pm); scene.add(rm);
  }

  // ───── Деревня ─────
  function buildVillage(scene) {
    const VX = 0, VZ = 110;
    // колодец
    const g = onGround(VX, 108);
    const well = new THREE.Mesh(V.Models.geo('cyl', 1.2, 1.3, 1.0, 10), mat(0x8a8a8a)); well.position.set(VX, g + 0.5, 108); scene.add(well);
    box(scene, 0.15, 2.4, 0.15, 0x4a3020, VX - 1, g + 1.2, 108); box(scene, 0.15, 2.4, 0.15, 0x4a3020, VX + 1, g + 1.2, 108);
    const wr = new THREE.Mesh(new THREE.ConeGeometry(1.8, 1.0, 4), mat(0x8a3a2a)); wr.position.set(VX, g + 2.8, 108); wr.rotation.y = Math.PI / 4; scene.add(wr);
    addCircle(VX, 108, 1.5);
    // дома
    house(scene, -24, 90, 8, 6, 0xd8c8a0, 0x8a3a2a, { chimney: true });
    house(scene, 24, 92, 9, 6, 0xc8b890, 0x5a5a6a, {});
    house(scene, -26, 124, 7, 7, 0xd8c8a0, 0x7a4a2a, { front: -1, chimney: true });
    house(scene, -6, 134, 8, 6, 0xe0d0b0, 0x8a3a2a, { front: -1 });
    house(scene, 34, 110, 6, 8, 0xd0c0a0, 0x6a4a3a, { chimney: true });
    house(scene, -36, 106, 6, 6, 0xc8b890, 0x5a6a3a, {});
    // прилавок Эльзы
    const sg = onGround(-12, 115);
    box(scene, 3.2, 1.0, 1.2, 0x6a4a2a, -12, sg + 0.5, 115);
    box(scene, 3.6, 0.1, 2.0, 0xcc3333, -12, sg + 2.6, 114.6);
    for (const sx of [-1.6, 1.6]) box(scene, 0.12, 2.6, 0.12, 0x4a3020, -12 + sx, sg + 1.3, 115.4);
    box(scene, 0.5, 0.4, 0.5, 0xd9b36a, -12.8, sg + 1.2, 115); box(scene, 0.4, 0.5, 0.4, 0x8a5a2a, -11.4, sg + 1.25, 115);
    addBox(-12, 115, 1.7, 0.7);
    // столик алхимика
    const ag = onGround(-18, 99);
    box(scene, 2.2, 0.9, 1.0, 0x5a3a20, -18, ag + 0.45, 99.5);
    for (let i = 0; i < 4; i++) {
      const b = new THREE.Mesh(V.Models.geo('cyl', 0.09, 0.12, 0.35, 6), mat([0x44ff88, 0xff4466, 0x66aaff, 0xffcc33][i], { emissive: [0x116633, 0x661122, 0x113366, 0x664400][i] }));
      b.position.set(-18.8 + i * 0.5, ag + 1.08, 99.5); scene.add(b);
    }
    addBox(-18, 99.5, 1.2, 0.6);
    // тренировочные чучела
    for (const [x, z] of [[6, 124], [14, 126]]) {
      const tg = onGround(x, z);
      box(scene, 0.2, 2, 0.2, 0x5a3a20, x, tg + 1, z);
      box(scene, 0.6, 0.8, 0.4, 0xc8a860, x, tg + 1.5, z);
      box(scene, 1.4, 0.15, 0.15, 0x5a3a20, x, tg + 1.6, z);
      const hd = new THREE.Mesh(V.Models.geo('sph', 0.25, 6, 5), mat(0xc8a860)); hd.position.set(x, tg + 2.15, z); scene.add(hd);
      addCircle(x, z, 0.5);
    }
    // конюшня — навес
    const stg = onGround(30, 130);
    for (const [sx, sz] of [[-4, -3], [4, -3], [-4, 3], [4, 3]]) box(scene, 0.3, 3, 0.3, 0x4a3020, 30 + sx, stg + 1.5, 130 + sz);
    box(scene, 9, 0.3, 7, 0x7a4a2a, 30, stg + 3.1, 130);
    box(scene, 2, 0.6, 0.8, 0xc8b060, 33, stg + 0.3, 132);
    const horse = V.Models.build('horse', { color: 0x8a5a3a });
    horse.root.position.set(28, stg, 131); horse.root.rotation.y = 1.2; scene.add(horse.root);
    W.anim.push({ type: 'horse', P: horse });
    addBox(30, 131, 3, 2);
    // забор с проходами по дорогам
    const fp = [];
    for (let i = 0; i <= 36; i++) { const a = i / 36 * Math.PI * 2; fp.push([VX + Math.cos(a) * 44, VZ + Math.sin(a) * 40]); }
    fenceLine(scene, fp, [[-40, 96, 9], [40, 92, 9], [0, 70, 9], [-30, 140, 6]]);
    // фонари
    for (const [x, z, l] of [[4, 104, true], [-6, 118, false], [16, 116, true], [-30, 98, false], [6, 76, false], [-36, 94, false], [36, 94, false]]) lantern(scene, x, z, l);
    campfire(scene, 8, 112, false);
    // флаг-знамя
    const fg = onGround(-3, 101);
    box(scene, 0.15, 6, 0.15, 0x5a4a3a, -3, fg + 3, 101);
    const flag = box(scene, 1.6, 1.0, 0.05, 0x2a5aaa, -2.2, fg + 5.3, 101);
    flag.userData.dynamic = true;
    W.anim.push({ type: 'flag', mesh: flag });
    addCircle(-3, 101, 0.3);
    // ящики и бочки
    for (const [x, z] of [[-15, 112], [-9, 111], [20, 102], [27, 106], [-20, 94]]) {
      const bg = onGround(x, z);
      const b = new THREE.Mesh(V.Models.geo('cyl', 0.45, 0.45, 1.0, 8), mat(0x7a5a3a)); b.position.set(x, bg + 0.5, z); scene.add(b);
      addCircle(x, z, 0.5);
    }
  }

  // ───── Лагерь бандитов ─────
  function buildCamp(scene, rng) {
    const CX = 115, CZ = 58;
    const pal = [];
    for (let i = 0; i < 44; i++) {
      const a = i / 44 * Math.PI * 2;
      const x = CX + Math.cos(a) * 26, z = CZ + Math.sin(a) * 22;
      if (V.d2xz(x, z, 92, 64) < 9 || V.d2xz(x, z, CX, CZ + 22) < 6) continue; // ворота
      pal.push([x, z]);
    }
    const im = new THREE.InstancedMesh(V.Models.geo('cyl', 0.35, 0.4, 4, 6), mat(0x5a3a20), pal.length);
    const tip = new THREE.InstancedMesh(V.Models.geo('cone', 0.35, 0.7, 6), mat(0x4a2a10), pal.length);
    const o = new THREE.Object3D();
    pal.forEach((p, i) => {
      const g = onGround(p[0], p[1]);
      o.position.set(p[0], g + 1.8, p[1]); o.rotation.set(0, 0, (rng() - 0.5) * 0.1); o.updateMatrix(); im.setMatrixAt(i, o.matrix);
      o.position.y = g + 4.1; o.updateMatrix(); tip.setMatrixAt(i, o.matrix);
      addCircle(p[0], p[1], 0.5);
    });
    scene.add(im); scene.add(tip);
    tent(scene, 128, 48, 0x6a2a20); tent(scene, 104, 44, 0x5a3a2a, 0.3); tent(scene, 132, 70, 0x6a2a20, 0.9); tent(scene, 100, 72, 0x4a3a2a);
    campfire(scene, 118, 58, true);
    // вышка
    const tg = onGround(96, 60);
    for (const [sx, sz] of [[-1.2, -1.2], [1.2, -1.2], [-1.2, 1.2], [1.2, 1.2]]) box(scene, 0.25, 6, 0.25, 0x4a3020, 96 + sx, tg + 3, 60 + sz);
    box(scene, 3, 0.3, 3, 0x6a4a2a, 96, tg + 5.5, 60);
    addBox(96, 60, 1.5, 1.5);
    // знамя Чёрного Клыка
    const fg = onGround(122, 52);
    box(scene, 0.15, 5, 0.15, 0x2a2a2a, 122, fg + 2.5, 52);
    const flag = box(scene, 1.5, 1.0, 0.05, 0x111111, 122.8, fg + 4.4, 52);
    flag.userData.dynamic = true;
    W.anim.push({ type: 'flag', mesh: flag });
    box(scene, 0.5, 0.4, 0.06, 0xcc2222, 122.8, fg + 4.4, 52.04);
  }

  // ───── Топь ─────
  function buildMarsh(scene, rng) {
    // хижина Ольвина
    house(scene, -68, -40, 5, 5, 0x6a6a5a, 0x3a4a2a, { h: 2.8, front: 1 });
    campfire(scene, -58, -36, false);
    // руины
    for (let i = 0; i < 9; i++) {
      const x = -110 + Math.cos(i * 0.7) * 22, z = -110 + Math.sin(i * 0.7) * 18;
      const h = 2 + rng() * 4, g = onGround(x, z);
      box(scene, 1.1, h, 1.1, 0x7a7a72, x, g + h / 2 - 0.3, z, rng());
      addCircle(x, z, 0.8);
    }
    // ядовитые испарения — светящиеся лужи
    for (let i = 0; i < 10; i++) {
      const p = { x: -100 + (rng() - 0.5) * 100, z: -85 + (rng() - 0.5) * 90 };
      const m = new THREE.Mesh(new THREE.CircleGeometry(2 + rng() * 3, 12), mat(0x88ff66, { basic: true, opacity: 0.18 }));
      m.rotation.x = -Math.PI / 2; m.position.set(p.x, Math.max(W.WATER_Y, onGround(p.x, p.z)) + 0.08, p.z); scene.add(m);
    }
  }

  // ───── Холмы ─────
  function buildHills(scene, rng) {
    tent(scene, 66, -54, 0x3a5a3a, 0.2);
    campfire(scene, 58, -44, false);
    // древний алтарь на вершине
    const ag = onGround(150, -140);
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * Math.PI * 2, x = 150 + Math.cos(a) * 9, z = -140 + Math.sin(a) * 9;
      box(scene, 1.2, 5, 1.2, 0x8a8a90, x, onGround(x, z) + 2.2, z);
      addCircle(x, z, 0.9);
    }
    const core = new THREE.Mesh(V.Models.geo('oct', 1.2), mat(0x66ddff, { emissive: 0x2288aa }));
    core.position.set(150, ag + 3, -140); scene.add(core);
    W.anim.push({ type: 'spin', mesh: core });
  }

  // ───── Вход в шахту ─────
  function buildMineEntrance(scene) {
    const g = onGround(0, -160);
    box(scene, 6, 5.5, 3, 0x0a0806, 0, g + 2.4, -164);
    box(scene, 0.5, 5, 0.5, 0x5a3a20, -3, g + 2.5, -162.3); box(scene, 0.5, 5, 0.5, 0x5a3a20, 3, g + 2.5, -162.3);
    box(scene, 7, 0.6, 0.6, 0x5a3a20, 0, g + 5.1, -162.3);
    addCircle(-3.4, -162.5, 0.6); addCircle(3.4, -162.5, 0.6);
    // рельсы
    for (let i = 0; i < 6; i++) box(scene, 2.2, 0.12, 0.3, 0x4a3020, 0, onGround(0, -158 + i * 1.6) + 0.06, -158 + i * 1.6);
    box(scene, 0.1, 0.12, 10, 0x6a6a6a, -0.7, g + 0.15, -154); box(scene, 0.1, 0.12, 10, 0x6a6a6a, 0.7, g + 0.15, -154);
    // вагонетка
    box(scene, 1.8, 1.0, 1.4, 0x5a4a3a, 3.5, g + 0.7, -152);
    for (const c of [0x66ddff]) { const k = new THREE.Mesh(V.Models.geo('oct', 0.4), mat(c, { emissive: 0x2288aa })); k.position.set(3.5, g + 1.4, -152); scene.add(k); }
    addBox(3.5, -152, 1, 0.8);
    lantern(scene, -4.5, -158, true); lantern(scene, 5, -158, false);
    campfire(scene, 9, -144, false);
    // мерцающий проём портала
    const pm = new THREE.Mesh(new THREE.PlaneGeometry(5, 4.5), mat(0x66ddff, { basic: true, opacity: 0.25 }));
    pm.position.set(0, g + 2.4, -162.4); scene.add(pm);
    W.anim.push({ type: 'pulse', mesh: pm });
  }

  // ───── Подземелье ─────
  function buildDungeon(scene, rng) {
    const D = new THREE.Group(); scene.add(D); W.dungeonGroup = D;
    const floorMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    for (const R of W.ROOMS) {
      const w = R[1] - R[0], d = R[3] - R[2];
      const g = new THREE.PlaneGeometry(w, d, Math.ceil(w / 2), Math.ceil(d / 2)); g.rotateX(-Math.PI / 2);
      const p = g.attributes.position; const cols = new Float32Array(p.count * 3);
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i) + (R[0] + R[1]) / 2, z = p.getZ(i) + (R[2] + R[3]) / 2;
        const n = V.fbm(x * 0.2, z * 0.2, 2);
        const c = new THREE.Color(0x3a3430).multiplyScalar(0.7 + n * 0.6);
        if (z < -222) c.lerp(new THREE.Color(0x3a2a4a), 0.5);
        cols[i * 3] = c.r; cols[i * 3 + 1] = c.g; cols[i * 3 + 2] = c.b;
      }
      g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
      const m = new THREE.Mesh(g, floorMat); m.position.set((R[0] + R[1]) / 2, 0, (R[2] + R[3]) / 2); D.add(m);
    }
    // стены по периметру
    const segs = [];
    const step = 2;
    for (const R of W.ROOMS) {
      const edges = [[R[0], R[2], R[1], R[2], 0, -1], [R[0], R[3], R[1], R[3], 0, 1], [R[0], R[2], R[0], R[3], -1, 0], [R[1], R[2], R[1], R[3], 1, 0]];
      for (const [ax, az, bx, bz, nx, nz] of edges) {
        const len = Math.max(Math.abs(bx - ax), Math.abs(bz - az));
        const n = Math.max(1, Math.round(len / step));
        for (let k = 0; k < n; k++) {
          const t = (k + 0.5) / n;
          const mx = V.lerp(ax, bx, t), mz = V.lerp(az, bz, t);
          const px = mx + nx * 0.6, pz = mz + nz * 0.6;
          if (inRooms(px, pz, 0)) continue;
          segs.push([mx + nx * 0.9, mz + nz * 0.9, nx !== 0, len / n]);
        }
      }
    }
    const wm = new THREE.InstancedMesh(V.Models.geo('box', 1, 1, 1), mat(0x4a423a), segs.length);
    const o = new THREE.Object3D();
    segs.forEach((s, i) => {
      const h = 6 + rng() * 3;
      o.position.set(s[0], h / 2 - 0.5, s[1]);
      o.scale.set(s[2] ? 1.8 + rng() * 0.6 : s[3] + 0.3, h, s[2] ? s[3] + 0.3 : 1.8 + rng() * 0.6);
      o.rotation.set(0, (rng() - 0.5) * 0.1, 0);
      o.updateMatrix(); wm.setMatrixAt(i, o.matrix);
    });
    D.add(wm);
    // кристаллы на стенах
    const cr = segs.filter(() => rng() < 0.18);
    const cm = new THREE.InstancedMesh(V.Models.geo('oct', 0.6), mat(0x66ddff, { emissive: 0x2288aa }), cr.length);
    const glintPts = [];
    cr.forEach((s, i) => {
      o.position.set(s[0] + (rng() - 0.5), 1 + rng() * 3, s[1] + (rng() - 0.5)); o.scale.set(0.6, 1.5 + rng(), 0.6); o.rotation.set(rng(), rng(), rng());
      o.updateMatrix(); cm.setMatrixAt(i, o.matrix);
      const deep = o.position.z < -222;
      glintPts.push([o.position.x, o.position.y + 0.3, o.position.z, 2.2 + rng() * 1.6, deep || rng() < 0.3 ? 0xb47cff : 0x66ddff]);
      glintPts.push([o.position.x + (rng() - 0.5) * 2, 0.4 + rng() * 5, o.position.z + (rng() - 0.5) * 2, 0.5 + rng() * 0.5, rng() < 0.5 ? 0x9fe8ff : 0xd8a8ff]);
    });
    D.add(cm);
    // опорные балки и факелы
    const beams = [[DX, -38], [DX, -76], [DX, -86], [DX, -130], [DX, -140], [DX, -170], [DX, -180], [DX, -212], [DX, -223]];
    for (const [x, z] of beams) {
      box(D, 0.4, 5, 0.4, 0x5a3a20, x - 4.3, 2.5, z); box(D, 0.4, 5, 0.4, 0x5a3a20, x + 4.3, 2.5, z); box(D, 9.2, 0.5, 0.5, 0x5a3a20, x, 5, z);
    }
    const torches = [[DX - 10, -10], [DX + 10, -20], [DX - 18, -55], [DX + 18, -60], [DX - 18, -105], [DX + 20, -110], [DX - 14, -150], [DX + 14, -150], [DX - 12, -195], [DX + 12, -195]];
    torches.forEach(([x, z], i) => {
      box(D, 0.15, 1.0, 0.15, 0x3a2a1a, x, 2.2, z);
      const f = new THREE.Mesh(V.Models.geo('cone', 0.18, 0.5, 5), mat(0xff9a33, { emissive: 0xff6600 })); f.position.set(x, 2.9, z); D.add(f);
      W.anim.push({ type: 'fire', mesh: f, base: 2.2, small: true });
      if (i % 2 === 0) { const L = new THREE.PointLight(0xff9a50, 1.6, 30, 2); L.position.set(x, 3.4, z); D.add(L); W.lights.push({ L, base: 1.6, flicker: true }); }
    });
    // зал Пожирателя — кристальные колонны
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * Math.PI * 2, x = DX + Math.cos(a) * 15, z = -246 + Math.sin(a) * 15;
      const c = new THREE.Mesh(V.Models.geo('oct', 1.5), mat(0x9a50e0, { emissive: 0x3a1268 }));
      c.position.set(x, 3, z); c.scale.set(0.8, 3, 0.8); D.add(c);
      addCircle(x, z, 1.2);
    }
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * Math.PI * 2;
      glintPts.push([DX + Math.cos(a) * 15, 3.2, -246 + Math.sin(a) * 15, 6, 0xb45cff]);
      glintPts.push([DX + Math.cos(a) * 15, 5.6, -246 + Math.sin(a) * 15, 2.5, 0xe0c0ff]);
    }
    buildGlints(D, glintPts, 1);
    const BL = new THREE.PointLight(0xb45cff, 2.2, 50, 2); BL.position.set(DX, 8, -246); D.add(BL);
    const BL2 = new THREE.PointLight(0x66ddff, 1.6, 40, 2); BL2.position.set(DX, 6, -120); D.add(BL2);
    // порталы выхода
    for (const P of W.PORTALS.filter((p) => p.x > W.DUNGEON_X)) {
      const pm = new THREE.Mesh(new THREE.CircleGeometry(2.2, 20), mat(0x66ddff, { basic: true, opacity: 0.4 }));
      pm.rotation.x = -Math.PI / 2; pm.position.set(P.x, 0.06, P.z); D.add(pm);
      W.anim.push({ type: 'pulse', mesh: pm });
      if (P.needBoss) { pm.visible = false; W.endPortalMesh = pm; }
    }
  }

  // ───── Растительность и камни ─────
  function buildVegetation(scene, rng, quality) {
    const trees = [], pines = [], dead = [], rocks = [], crystals = [], grass = [];
    const tries = quality === 'low' ? 5000 : 8000;
    for (let i = 0; i < tries; i++) {
      const x = (rng() - 0.5) * (SIZE - 20), z = (rng() - 0.5) * (SIZE - 20);
      const h = W.height(x, z);
      if (h < W.WATER_Y + 0.3) continue;
      if (W.roadDist(x, z) < 4.5) continue;
      if (V.d2xz(x, z, 0, 110) < 50) continue;
      if (V.d2xz(x, z, 115, 58) < 30) continue;
      if (V.d2xz(x, z, 0, -152) < 16) continue;
      if (V.d2xz(x, z, -65, -38) < 12 || V.d2xz(x, z, 62, -48) < 12) continue;
      const w = zoneWeights(x, z);
      const e = Math.max(Math.abs(x), Math.abs(z));
      const r = rng();
      if (e > 200) { if (r < 0.15) pines.push([x, h, z, 1 + rng()]); continue; }
      if (w.forest > 0.4 && r < 0.11 * w.forest + 0.02) (rng() < 0.6 ? trees : pines).push([x, h, z, 0.8 + rng() * 0.7]);
      else if (w.marsh > 0.4 && r < 0.035) dead.push([x, h, z, 0.8 + rng() * 0.6]);
      else if (w.hills > 0.4 && r < 0.03) crystals.push([x, h, z, 0.6 + rng() * 1.2]);
      else if ((w.meadow > 0.4 || w.camp > 0.3) && r < 0.012) trees.push([x, h, z, 0.8 + rng() * 0.6]);
      else if (w.pass > 0.4 && r < 0.02) pines.push([x, h, z, 0.8 + rng() * 0.5]);
      if (rng() < (w.hills > 0.4 || w.pass > 0.4 ? 0.03 : 0.008)) rocks.push([x, h, z, 0.5 + rng() * 1.5]);
      if (quality !== 'low' && rng() < 0.35 && w.marsh < 0.5 && h < 25) grass.push([x, h, z, 0.6 + rng() * 0.6]);
    }
    const o = new THREE.Object3D();
    function inst(geom, material, list, fn, colorFn) {
      if (!list.length) return null;
      const m = new THREE.InstancedMesh(geom, material, list.length);
      list.forEach((t, i) => { fn(o, t); o.updateMatrix(); m.setMatrixAt(i, o.matrix); if (colorFn) m.setColorAt(i, colorFn(t)); });
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
      scene.add(m); W.worldOnly.push(m); return m;
    }
    const white = (c) => new THREE.MeshLambertMaterial({ color: c });
    // лиственные
    inst(new THREE.CylinderGeometry(0.22, 0.32, 3, 5), white(0x5a3e28), trees, (o, t) => { o.position.set(t[0], t[1] + 1.4 * t[3], t[2]); o.scale.setScalar(t[3]); o.rotation.set(0, 0, 0); });
    inst(new THREE.IcosahedronGeometry(1.9, 0), white(0xffffff), trees, (o, t) => { o.position.set(t[0], t[1] + 3.9 * t[3], t[2]); o.scale.set(t[3], t[3] * 1.1, t[3]); o.rotation.set(t[0], t[2], 0); },
      (t) => new THREE.Color().setHSL(0.24 + V.noise(t[0], t[2]) * 0.08, 0.5, 0.27 + V.noise(t[2], t[0]) * 0.1));
    // хвойные
    inst(new THREE.CylinderGeometry(0.18, 0.28, 2, 5), white(0x4a3220), pines, (o, t) => { o.position.set(t[0], t[1] + 0.9 * t[3], t[2]); o.scale.setScalar(t[3]); o.rotation.set(0, 0, 0); });
    inst(new THREE.ConeGeometry(1.8, 3.2, 6), white(0xffffff), pines, (o, t) => { o.position.set(t[0], t[1] + 3.0 * t[3], t[2]); o.scale.setScalar(t[3]); o.rotation.set(0, t[0], 0); },
      (t) => new THREE.Color().setHSL(0.36, 0.45, 0.2 + V.noise(t[0] * 0.3, t[2]) * 0.08));
    inst(new THREE.ConeGeometry(1.3, 2.6, 6), white(0xffffff), pines, (o, t) => { o.position.set(t[0], t[1] + 4.6 * t[3], t[2]); o.scale.setScalar(t[3]); o.rotation.set(0, t[2], 0); },
      (t) => new THREE.Color().setHSL(0.36, 0.45, 0.24 + V.noise(t[2], t[0] * 0.3) * 0.08));
    // мёртвые деревья
    inst(new THREE.CylinderGeometry(0.15, 0.35, 5, 5), white(0x3a3430), dead, (o, t) => { o.position.set(t[0], t[1] + 2.3 * t[3], t[2]); o.scale.setScalar(t[3]); o.rotation.set((t[0] % 1) * 0.3, 0, (t[2] % 1) * 0.3); });
    inst(new THREE.BoxGeometry(2.4, 0.18, 0.18), white(0x3a3430), dead, (o, t) => { o.position.set(t[0], t[1] + 3.4 * t[3], t[2]); o.scale.setScalar(t[3]); o.rotation.set(0, t[0], 0.5); });
    // камни
    inst(new THREE.DodecahedronGeometry(1, 0), white(0xffffff), rocks, (o, t) => { o.position.set(t[0], t[1] + 0.2 * t[3], t[2]); o.scale.set(t[3], t[3] * 0.7, t[3] * 0.9); o.rotation.set(t[0], t[2], t[0] * t[2]); },
      (t) => new THREE.Color(0x8a8780).multiplyScalar(0.8 + V.noise(t[0], t[2]) * 0.4));
    // кристаллы
    inst(new THREE.OctahedronGeometry(1, 0), new THREE.MeshLambertMaterial({ color: 0x88e8ff, emissive: 0x1a6a8a }), crystals, (o, t) => { o.position.set(t[0], t[1] + 1.2 * t[3], t[2]); o.scale.set(0.5 * t[3], 1.8 * t[3], 0.5 * t[3]); o.rotation.set((t[0] % 1) * 0.5, t[2], (t[2] % 1) * 0.5); });
    // трава
    if (grass.length) inst(new THREE.ConeGeometry(0.18, 0.7, 3), white(0xffffff), grass, (o, t) => { o.position.set(t[0], t[1] + 0.3 * t[3], t[2]); o.scale.setScalar(t[3]); o.rotation.set(0, t[0], 0); },
      (t) => new THREE.Color().setHSL(0.25, 0.5, 0.32 + V.noise(t[0] * 0.5, t[2] * 0.5) * 0.12));
    for (const t of trees) addCircle(t[0], t[2], 0.45 * t[3]);
    for (const t of pines) addCircle(t[0], t[2], 0.4 * t[3]);
    for (const t of dead) addCircle(t[0], t[2], 0.4 * t[3]);
    for (const t of rocks) if (t[3] > 0.9) addCircle(t[0], t[2], 0.8 * t[3]);
    for (const t of crystals) addCircle(t[0], t[2], 0.5 * t[3]);
    // блики кристаллов холмов (сильнее ночью)
    const gp = crystals.map((t) => [t[0], t[1] + 2.4 * t[3], t[2], 2.4 * t[3], (t[0] * 7 + t[2]) % 3 < 1 ? 0xc89cff : 0x8fe6ff]);
    const hg = buildGlints(scene, gp, 0.4);
    if (hg) { W.worldOnly.push(hg); W.hillGlints = hg; }
    W.treeCount = trees.length + pines.length + dead.length;
  }

  // ───── Миникарта (изображение рельефа сверху) ─────
  function buildMinimap() {
    const N = 256, c = document.createElement('canvas'); c.width = c.height = N;
    const g = c.getContext('2d'); const img = g.createImageData(N, N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const x = -HALF + (i + 0.5) / N * SIZE, z = -HALF + (j + 0.5) / N * SIZE;
      const h = W.height(x, z);
      let col;
      if (h < W.WATER_Y) col = new THREE.Color(0x2a5a7a);
      else {
        const hx = W.height(x + 2, z) - h, hz = W.height(x, z + 2) - h;
        col = terrainColor(x, z, h, Math.sqrt(hx * hx + hz * hz) / 2);
        const shade = V.clamp(1 + (hx + hz) * -0.12, 0.6, 1.3);
        col.multiplyScalar(shade);
      }
      const k = (j * N + i) * 4;
      img.data[k] = Math.min(255, col.r * 255); img.data[k + 1] = Math.min(255, col.g * 255); img.data[k + 2] = Math.min(255, col.b * 255); img.data[k + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    // постройки
    g.fillStyle = '#5a3a2a';
    for (const b of boxes) {
      if (b.x > W.DUNGEON_X) continue;
      g.fillRect((b.x - b.hw + HALF) / SIZE * N, (b.z - b.hd + HALF) / SIZE * N, b.hw * 2 / SIZE * N + 1, b.hd * 2 / SIZE * N + 1);
    }
    W.mapCanvas = c;
    // карта подземелья
    const d = document.createElement('canvas'); d.width = d.height = N;
    const dg = d.getContext('2d'); dg.fillStyle = '#0c0a10'; dg.fillRect(0, 0, N, N);
    dg.fillStyle = '#5a5048';
    for (const R of W.ROOMS) dg.fillRect((R[0] - DX + 140) / 280 * N, (R[2] + 275) / 280 * N, (R[1] - R[0]) / 280 * N, (R[3] - R[2]) / 280 * N);
    W.dungeonMapCanvas = d;
  }
  // перевод мировых координат в координаты карты (0..1)
  W.toMap = function (x, z) {
    if (x > W.DUNGEON_X) return { u: (x - DX + 140) / 280, v: (z + 275) / 280, dungeon: true };
    return { u: (x + HALF) / SIZE, v: (z + HALF) / SIZE, dungeon: false };
  };

  // ───── Блики кристаллов: мерцающие светящиеся точки (1 вызов отрисовки на набор) ─────
  // pts: [x, y, z, размер, цвет]; k — базовая яркость (для холмов меняется днём/ночью).
  W.glintU = { uTime: { value: 0 }, uScale: { value: 300 }, uNear: { value: 20 }, uFar: { value: 80 } };
  const SOFT_DOT_FS = [
    'varying vec3 vC; varying float vA;',
    'void main() {',
    '  vec2 d = gl_PointCoord - vec2(0.5);',
    '  float r = 1.0 - dot(d, d) * 4.0;',
    '  if (r <= 0.0) discard;',
    '  gl_FragColor = vec4(mix(vC, vec3(1.0), r * r * r * 0.5), r * r * vA);',
    '}'].join('\n');
  function buildGlints(parent, pts, k) {
    if (!pts.length) return null;
    const n = pts.length, pos = new Float32Array(n * 3), col = new Float32Array(n * 3), sz = new Float32Array(n), sd = new Float32Array(n);
    const c = new THREE.Color();
    pts.forEach((p, i) => {
      pos[i * 3] = p[0]; pos[i * 3 + 1] = p[1]; pos[i * 3 + 2] = p[2];
      c.setHex(p[4]); col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
      sz[i] = p[3]; sd[i] = (Math.sin(i * 12.9898 + p[0] * 78.233) * 43758.5453) % 1;
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('pcol', new THREE.BufferAttribute(col, 3));
    g.setAttribute('psize', new THREE.BufferAttribute(sz, 1));
    g.setAttribute('seed', new THREE.BufferAttribute(sd, 1));
    g.computeBoundingSphere();
    const U = { uTime: W.glintU.uTime, uScale: W.glintU.uScale, uNear: W.glintU.uNear, uFar: W.glintU.uFar, uK: { value: k } };
    const m = new THREE.ShaderMaterial({
      uniforms: U, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
      vertexShader: [
        'attribute vec3 pcol; attribute float psize; attribute float seed;',
        'uniform float uTime; uniform float uScale; uniform float uNear; uniform float uFar; uniform float uK;',
        'varying vec3 vC; varying float vA;',
        'void main() {',
        '  vec4 mv = modelViewMatrix * vec4(position, 1.0);',
        '  gl_Position = projectionMatrix * mv;',
        '  float dz = max(0.3, -mv.z);',
        '  float tw = 0.55 + 0.45 * sin(uTime * (1.2 + abs(seed) * 2.5) + seed * 50.0);',
        '  gl_PointSize = clamp(psize * (0.8 + 0.3 * tw) * uScale / dz, 1.0, 64.0);',
        '  vC = pcol; vA = uK * tw * (1.0 - smoothstep(uNear, uFar, dz));',
        '}'].join('\n'),
      fragmentShader: SOFT_DOT_FS,
    });
    const pts3 = new THREE.Points(g, m);
    pts3.userData.dynamic = true; pts3.renderOrder = 4;
    parent.add(pts3);
    return pts3;
  }

  // ───── Частицы в воздухе вокруг камеры: пыльца, светлячки, пепел, снег, искры кристаллов ─────
  // Одно облако точек (1 вызов отрисовки), координаты зациклены в кубе вокруг камеры прямо в шейдере.
  const MOTES = {
    pollen: { c1: 0xfff6c0, c2: 0xffffff, size: 0.12, fall: -0.12, sway: 0.8, tw: 0.3, add: false, day: 0.45, night: 0.12 },
    firefly: { c1: 0xd8ff60, c2: 0xffe040, size: 0.26, fall: 0.0, sway: 1.4, tw: 1.0, add: true, day: 0.12, night: 1.0 },
    dust: { c1: 0xd8bc94, c2: 0xb89870, size: 0.15, fall: 0.15, sway: 1.2, tw: 0.2, add: false, day: 0.4, night: 0.15 },
    ash: { c1: 0x9a9a90, c2: 0x5a5a52, size: 0.16, fall: 0.45, sway: 0.7, tw: 0.2, add: false, day: 0.6, night: 0.35 },
    crystal: { c1: 0x8fe6ff, c2: 0xc890ff, size: 0.2, fall: -0.18, sway: 0.6, tw: 1.0, add: true, day: 0.35, night: 0.95 },
    snow: { c1: 0xffffff, c2: 0xe0ecff, size: 0.18, fall: 1.5, sway: 0.6, tw: 0.1, add: false, day: 0.8, night: 0.5 },
    mine: { c1: 0x66ddff, c2: 0xb45cff, size: 0.2, fall: -0.08, sway: 0.5, tw: 1.0, add: true, day: 0.85, night: 0.85 },
  };
  function buildMotes(scene, quality) {
    const n = quality === 'low' ? 0 : quality === 'high' ? 320 : 200;
    if (!n) return;
    const pos = new Float32Array(n * 3), sd = new Float32Array(n);
    for (let i = 0; i < n; i++) { pos[i * 3] = Math.random(); pos[i * 3 + 1] = Math.random(); pos[i * 3 + 2] = Math.random(); sd[i] = Math.random(); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('seed', new THREE.BufferAttribute(sd, 1));
    const U = W.moteU = {
      uCam: { value: new THREE.Vector3() }, uBox: { value: 34 }, uTime: { value: 0 }, uScale: { value: 300 },
      uC1: { value: new THREE.Color() }, uC2: { value: new THREE.Color() }, uFall: { value: 0 }, uSway: { value: 1 }, uTw: { value: 0 },
      uSize: { value: 0.15 }, uAlpha: { value: 0 },
    };
    const m = new THREE.ShaderMaterial({
      uniforms: U, transparent: true, depthWrite: false, fog: false,
      vertexShader: [
        'attribute float seed;',
        'uniform vec3 uCam; uniform float uBox; uniform float uTime; uniform float uScale; uniform vec3 uC1; uniform vec3 uC2;',
        'uniform float uFall; uniform float uSway; uniform float uTw; uniform float uSize; uniform float uAlpha;',
        'varying vec3 vC; varying float vA;',
        'void main() {',
        '  vec3 p = position * uBox;',
        '  p.y -= uFall * uTime * (0.6 + seed * 0.8);',
        '  p.x += sin(uTime * 0.7 + seed * 40.0) * uSway; p.z += cos(uTime * 0.53 + seed * 23.0) * uSway;',
        '  vec3 o = uCam - vec3(uBox * 0.5);',
        '  p = mod(p - o, uBox) + o;',
        '  vec4 mv = modelViewMatrix * vec4(p, 1.0);',
        '  gl_Position = projectionMatrix * mv;',
        '  float dz = max(0.5, -mv.z);',
        '  float tw = mix(1.0, 0.5 + 0.5 * sin(uTime * (2.0 + seed * 3.0) + seed * 60.0), uTw);',
        '  gl_PointSize = clamp(uSize * uScale / dz, 1.0, 20.0);',
        '  vC = mix(uC1, uC2, fract(seed * 7.13));',
        '  float edge = 1.0 - smoothstep(uBox * 0.32, uBox * 0.5, length(p - uCam));',
        '  vA = uAlpha * tw * edge;',
        '}'].join('\n'),
      fragmentShader: SOFT_DOT_FS,
    });
    const pts = new THREE.Points(g, m);
    pts.frustumCulled = false; pts.renderOrder = 5; pts.userData.dynamic = true; pts.visible = false;
    scene.add(pts);
    W.motes = pts; W.moteMode = null; W.moteA = 0;
  }
  function setMoteMode(id) {
    const M = MOTES[id], U = W.moteU;
    W.moteMode = id;
    U.uC1.value.setHex(M.c1); U.uC2.value.setHex(M.c2);
    U.uFall.value = M.fall; U.uSway.value = M.sway; U.uTw.value = M.tw; U.uSize.value = M.size;
    W.motes.material.blending = M.add ? THREE.AdditiveBlending : THREE.NormalBlending;
  }

  // ───── Атмосфера зон: туман, небо, свет, день/ночь ─────
  // fd/fn — туман днём/ночью, near/far — доли дальности обзора, top — зенит днём, hemi/gnd — небесный/наземный
  // рассеянный свет, sun — цвет солнца, sk/hk — сила солнца/рассеянного, mote — частицы в воздухе.
  const ATMOS = {
    meadow: { fd: 0xc4dcea, fn: 0x16223c, near: 0.36, far: 1.0, top: 0x3a7ccc, hemi: 0xdde8ff, gnd: 0x4a4030, sun: 0xfff2dd, sk: 1.0, hk: 1.0, mote: 'pollen' },
    village: { fd: 0xcfe0e6, fn: 0x1a2240, near: 0.38, far: 1.0, top: 0x3a80d0, hemi: 0xe6ecff, gnd: 0x5a4a32, sun: 0xfff0d8, sk: 1.0, hk: 1.0, mote: 'pollen' },
    forest: { fd: 0x98b89c, fn: 0x0b1915, near: 0.16, far: 0.78, top: 0x4a8ab8, hemi: 0xc4ecc8, gnd: 0x2a3a1c, sun: 0xfff0c0, sk: 0.85, hk: 0.95, mote: 'firefly' },
    camp: { fd: 0xd8bc98, fn: 0x1e1610, near: 0.28, far: 0.9, top: 0x5a88c0, hemi: 0xffe4c8, gnd: 0x5a3a20, sun: 0xffd8a0, sk: 1.05, hk: 0.95, mote: 'dust' },
    marsh: { fd: 0x8a9282, fn: 0x10140f, near: 0.06, far: 0.56, top: 0x6a7a80, hemi: 0xb8c4b0, gnd: 0x34362a, sun: 0xd8dcc0, sk: 0.6, hk: 0.9, mote: 'ash' },
    hills: { fd: 0xb0ccf0, fn: 0x121334, near: 0.3, far: 1.0, top: 0x4a6ed8, hemi: 0xd4e0ff, gnd: 0x4a4a6a, sun: 0xf4f4ff, sk: 1.0, hk: 1.0, mote: 'crystal' },
    pass: { fd: 0xdfe8f2, fn: 0x182032, near: 0.14, far: 0.72, top: 0x6a90c8, hemi: 0xeef4ff, gnd: 0x8a90a0, sun: 0xeef4ff, sk: 0.9, hk: 1.1, mote: 'snow' },
  };
  const MINE_ATM = { fog: 0x0d0b1a, near: 7, far: 56, hemi: 0x6474c0, hk: 0.58, gnd: 0x1c1228, sun: 0x8a70ff, sk: 0.14 };
  const ATC = {};
  for (const id in ATMOS) {
    const a = ATMOS[id];
    ATC[id] = { fd: new THREE.Color(a.fd), fn: new THREE.Color(a.fn), top: new THREE.Color(a.top), hemi: new THREE.Color(a.hemi), gnd: new THREE.Color(a.gnd), sun: new THREE.Color(a.sun) };
  }
  const SKYC = { nightTop: new THREE.Color(0x060a1c), duskTop: new THREE.Color(0x4a4a8a), duskHor: new THREE.Color(0xe8a070), moon: new THREE.Color(0x7a88c0), duskSun: new THREE.Color(0xff9c66) };
  const AT = { ready: false, dungeon: null, fog: new THREE.Color(), top: new THREE.Color(), hemi: new THREE.Color(), gnd: new THREE.Color(), sun: new THREE.Color(), near: 60, far: 160, hk: 1, sk: 1, hI: 0.8, sI: 0.9 };
  const TG = { fog: new THREE.Color(), top: new THREE.Color(), hemi: new THREE.Color(), gnd: new THREE.Color(), sun: new THREE.Color(), near: 0, far: 0, hI: 0, sI: 0 };
  const SUM = { fd: new THREE.Color(), fn: new THREE.Color(), top: new THREE.Color(), hemi: new THREE.Color(), gnd: new THREE.Color(), sun: new THREE.Color() };
  const tC = new THREE.Color(), sunV = new THREE.Vector3();
  W.ATMOS = ATMOS;
  function addScaled(dst, src, k) { dst.r += src.r * k; dst.g += src.g * k; dst.b += src.b * k; }

  // Вызывается из game.js каждый кадр. o: { dt, scene, renderer, hemi, sun, camera, player, dungeon, dayT, viewDist, center }.
  // Возвращает «дневность» 0..1 (для выбора музыки).
  W.updateAtmos = function (o) {
    const dt = o.dt || 0, scene = o.scene, cam = o.camera, c = o.center || cam.position;
    const h = o.dayT * 24;
    const el = Math.sin((h - 6) / 12 * Math.PI);
    const day = V.clamp(el * 1.6 + 0.35, 0, 1);
    const dusk = V.clamp(1 - Math.abs(el) * 3.5, 0, 1);
    const night = 1 - day;
    const snap = !AT.ready || AT.dungeon !== o.dungeon;
    AT.ready = true; AT.dungeon = o.dungeon;
    let w = null, moteId = 'mine', moteK = 1;
    if (o.dungeon) {
      TG.fog.setHex(MINE_ATM.fog); TG.top.copy(TG.fog); TG.hemi.setHex(MINE_ATM.hemi); TG.gnd.setHex(MINE_ATM.gnd); TG.sun.setHex(MINE_ATM.sun);
      TG.near = MINE_ATM.near; TG.far = MINE_ATM.far; TG.hI = MINE_ATM.hk; TG.sI = MINE_ATM.sk;
    } else {
      w = zoneWeights(c.x, c.z);
      for (const k in SUM) SUM[k].setRGB(0, 0, 0);
      let near = 0, far = 0, sk = 0, hk = 0, best = 0;
      for (const id of ZW) {
        const k = w[id]; if (k < 0.001) continue;
        const a = ATMOS[id], ac = ATC[id];
        addScaled(SUM.fd, ac.fd, k); addScaled(SUM.fn, ac.fn, k); addScaled(SUM.top, ac.top, k);
        addScaled(SUM.hemi, ac.hemi, k); addScaled(SUM.gnd, ac.gnd, k); addScaled(SUM.sun, ac.sun, k);
        near += a.near * k; far += a.far * k; sk += a.sk * k; hk += a.hk * k;
        if (k > best) { best = k; moteId = a.mote; }
      }
      TG.fog.copy(SUM.fn).lerp(SUM.fd, day).lerp(SKYC.duskHor, dusk * 0.5);
      TG.top.copy(SKYC.nightTop).lerp(SUM.fn, 0.25).lerp(SUM.top, day).lerp(SKYC.duskTop, dusk * 0.5);
      TG.hemi.copy(SKYC.moon).lerp(SUM.hemi, day);
      TG.gnd.copy(SUM.gnd).multiplyScalar(0.45 + 0.55 * day);
      TG.sun.copy(SKYC.moon).lerp(SUM.sun, day).lerp(SKYC.duskSun, dusk * 0.55);
      TG.near = o.viewDist * near * (0.75 + 0.25 * day);
      TG.far = o.viewDist * far * (0.8 + 0.2 * day);
      TG.hI = (0.36 + 0.52 * day) * hk;
      TG.sI = (0.12 + 0.8 * day) * sk;
      const M = MOTES[moteId];
      moteK = M.night + (M.day - M.night) * day;
    }
    // плавный переход между зонами (резкий — при входе/выходе из подземелья)
    const k = snap ? 1 : 1 - Math.exp(-dt * 1.4);
    AT.fog.lerp(TG.fog, k); AT.top.lerp(TG.top, k); AT.hemi.lerp(TG.hemi, k); AT.gnd.lerp(TG.gnd, k); AT.sun.lerp(TG.sun, k);
    if (snap) { AT.fog.copy(TG.fog); AT.top.copy(TG.top); AT.hemi.copy(TG.hemi); AT.gnd.copy(TG.gnd); AT.sun.copy(TG.sun); }
    AT.near += (TG.near - AT.near) * k; AT.far += (TG.far - AT.far) * k; AT.hI += (TG.hI - AT.hI) * k; AT.sI += (TG.sI - AT.sI) * k;
    // применить
    scene.fog.color.copy(AT.fog); scene.fog.near = AT.near; scene.fog.far = AT.far;
    o.renderer.setClearColor(AT.fog);
    o.hemi.color.copy(AT.hemi); o.hemi.groundColor.copy(AT.gnd); o.hemi.intensity = AT.hI;
    o.sun.color.copy(AT.sun); o.sun.intensity = AT.sI;
    const sa = (h - 6) / 12 * Math.PI;
    if (o.dungeon) o.sun.position.set(c.x + 30, c.y + 80, c.z + 20);
    else o.sun.position.set(c.x + Math.cos(sa) * 80, c.y + Math.max(20, Math.abs(Math.sin(sa)) * 110), c.z + 40);
    o.sun.target.position.copy(c);
    // небо
    const U = W.skyU;
    U.top.value.copy(AT.top); U.horizon.value.copy(AT.fog); U.bottom.value.copy(AT.fog).multiplyScalar(0.7);
    sunV.set(Math.cos(sa) * 80, Math.sin(sa) * 110, 40).normalize();
    U.sunDir.value.copy(sunV); U.moonDir.value.copy(sunV).negate();
    tC.copy(AT.sun); U.sunCol.value.copy(tC).multiplyScalar(V.clamp(sunV.y * 4 + 0.3, 0, 1) * (w ? 1 - w.marsh * 0.6 : 1));
    U.moonK.value = night * (w ? 1 - w.marsh * 0.7 : 1);
    W.stars.material.opacity = V.clamp(1 - day * 1.6, 0, 1) * (w ? 1 - w.marsh * 0.7 - w.forest * 0.2 : 1);
    W.sky.position.copy(cam.position); W.stars.position.copy(cam.position);
    // вода
    if (W.waterU) {
      const WU = W.waterU;
      WU.uSkyTop.value.copy(AT.top); WU.uSkyHor.value.copy(AT.fog);
      if (sunV.y > 0) WU.uSunDir.value.copy(sunV); else WU.uSunDir.value.copy(sunV).negate();
      WU.uSunCol.value.copy(AT.sun).multiplyScalar(sunV.y > 0 ? Math.min(1, AT.sI * 1.2) : 0.35 * night);
      WU.uAmb.value.copy(AT.hemi).multiplyScalar(AT.hI);
      WU.uFogCol.value.copy(AT.fog); WU.uFogNear.value = AT.near; WU.uFogFar.value = AT.far;
      updateWater(cam, W.time || 0);
    }
    // точки: масштаб, туман, время
    const sc = (o.renderer.domElement.height || 360) * 0.5 * cam.projectionMatrix.elements[5];
    W.glintU.uScale.value = sc; W.glintU.uNear.value = AT.near * 0.5; W.glintU.uFar.value = AT.far;
    W.glintU.uTime.value = (W.time || 0) % 1000;
    if (W.hillGlints) W.hillGlints.material.uniforms.uK.value = 0.3 + 0.7 * night;
    if (W.motes) {
      const MU = W.moteU;
      if (W.moteMode !== moteId) {
        W.moteA = Math.max(0, W.moteA - dt * 1.5);
        if (W.moteA <= 0.01 || !W.moteMode) setMoteMode(moteId);
      } else W.moteA += (moteK - W.moteA) * Math.min(1, dt * 1.2);
      MU.uAlpha.value = W.moteA; MU.uScale.value = sc; MU.uTime.value = (W.time || 0) % 1000;
      MU.uCam.value.copy(cam.position);
      W.motes.visible = W.moteA > 0.01;
    }
    // мир вне подземелья не рисуем, пока мы в шахте
    if (W._worldOnlyDungeon !== o.dungeon) {
      W._worldOnlyDungeon = o.dungeon;
      for (const m of W.worldOnly) m.visible = !o.dungeon;
    }
    return o.dungeon ? 0 : day;
  };

  // ───── Анимация окружения ─────
  W.update = function (dt, t) {
    W.time = (W.time || 0) + dt;
    for (const a of W.anim) {
      if (a.type === 'fire') {
        const s = 0.85 + Math.sin(t * 13 + a.mesh.id) * 0.1 + Math.sin(t * 7.3) * 0.08;
        a.mesh.scale.set(s, s * 1.1, s);
        if (a.m2) a.m2.scale.set(s, 1.2 - s * 0.2, s);
      } else if (a.type === 'flag') {
        a.mesh.rotation.y = Math.sin(t * 2 + a.mesh.id) * 0.25;
      } else if (a.type === 'spin') {
        a.mesh.rotation.y += dt * 0.8; a.mesh.position.y += Math.sin(t * 1.5) * 0.004;
      } else if (a.type === 'pulse') {
        a.mesh.material.opacity = 0.25 + Math.sin(t * 3) * 0.12;
      } else if (a.type === 'horse') {
        V.Models.animate(a.P, { move: 0, attack: -1 }, dt);
      }
    }
    for (const l of W.lights) if (l.flicker) l.L.intensity = l.base * (0.85 + Math.sin(t * 11 + l.L.id) * 0.08 + Math.sin(t * 17.3 + l.L.id * 2) * 0.07);
  };
})(window.V);
