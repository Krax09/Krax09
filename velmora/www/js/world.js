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

  function buildWater(scene) {
    const g = new THREE.PlaneGeometry(SIZE, SIZE, 1, 1); g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: 0x3a6a8a, transparent: true, opacity: 0.72, emissive: 0x0a1a2a }));
    m.position.y = W.WATER_Y;
    scene.add(m);
    W.water = m;
  }

  function buildSky(scene) {
    const g = new THREE.SphereGeometry(400, 16, 10);
    W.skyU = { top: { value: new THREE.Color(0x3a78c8) }, horizon: { value: new THREE.Color(0xbcd8e8) }, bottom: { value: new THREE.Color(0x6a8a9a) } };
    const m = new THREE.ShaderMaterial({
      uniforms: W.skyU, side: THREE.BackSide, depthWrite: false, fog: false,
      vertexShader: 'varying vec3 vW; void main(){ vec4 w = modelMatrix*vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix*viewMatrix*w; }',
      fragmentShader: 'uniform vec3 top; uniform vec3 horizon; uniform vec3 bottom; varying vec3 vW; void main(){ float h = normalize(vW - cameraPosition).y; vec3 c = h > 0.0 ? mix(horizon, top, pow(min(1.0,h*1.4), 0.7)) : mix(horizon, bottom, min(1.0, -h*4.0)); gl_FragColor = vec4(c, 1.0); }',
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
    cr.forEach((s, i) => {
      o.position.set(s[0] + (rng() - 0.5), 1 + rng() * 3, s[1] + (rng() - 0.5)); o.scale.set(0.6, 1.5 + rng(), 0.6); o.rotation.set(rng(), rng(), rng());
      o.updateMatrix(); cm.setMatrixAt(i, o.matrix);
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
      const c = new THREE.Mesh(V.Models.geo('oct', 1.5), mat(0xb45cff, { emissive: 0x5a1a8a }));
      c.position.set(x, 3, z); c.scale.set(0.8, 3, 0.8); D.add(c);
      addCircle(x, z, 1.2);
    }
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
      scene.add(m); return m;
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

  // ───── Анимация окружения ─────
  W.update = function (dt, t) {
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
