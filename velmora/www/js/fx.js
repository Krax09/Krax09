// Вельмора — визуальные эффекты: частицы, снаряды со шлейфами, искры попаданий, вспышки, кольца,
// телеграфы атак, круг выбора цели.
// Все частицы рисуются тремя общими пулами (3 вызова отрисовки на любое их число):
//   chunk — InstancedMesh октаэдров (осколки, угольки, капли, ядра снарядов);
//   streak — InstancedMesh вытянутых брусков (искры, стрелы, «дождь стрел»);
//   glow — THREE.Points с аддитивным смешиванием (свечение, шлейфы, вспышки).
// Кольца, дуги, лучи и телеграфы берут меши из пула с общими геометриями: при удалении ничего не создаётся
// и не утекает (renderer.info.memory.geometries не растёт).
'use strict';
(function (V) {
  const FX = {};
  V.FX = FX;
  let scene = null;
  const effects = [], projs = [];
  const tmp = new THREE.Vector3(), tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3();
  const qM = new THREE.Matrix4(), qQ = new THREE.Quaternion(), qE = new THREE.Euler(), qP = new THREE.Vector3(), qS = new THREE.Vector3(), qD = new THREE.Vector3();
  const ZAX = new THREE.Vector3(0, 0, 1);

  // ── качество: множитель количества частиц ──
  let QK = 1, LOW = false;
  function refreshQuality() {
    const q = (V.settings && V.settings.quality) || 'medium';
    LOW = q === 'low';
    QK = LOW ? 0.4 : q === 'high' ? 1.2 : 0.8;
  }
  function cnt(n) { return Math.max(1, Math.round(n * QK)); }

  // ── общие геометрии (создаются один раз, помечены общими) ──
  const GEO = {};
  function shared(g) { return V.markShared ? V.markShared(g) : g; }
  function geoRing() { return GEO.ring || (GEO.ring = shared(new THREE.RingGeometry(0.85, 1, 40))); }
  function geoSlash() { return GEO.slash || (GEO.slash = shared(new THREE.RingGeometry(1.2, 1.9, 16, 1, -0.9, 1.8))); }
  function geoDisk() { return GEO.disk || (GEO.disk = shared(new THREE.CircleGeometry(1, 40))); }
  function geoEdge() { return GEO.edge || (GEO.edge = shared(new THREE.RingGeometry(0.94, 1, 48))); }
  function geoFront() { return GEO.front || (GEO.front = shared(new THREE.RingGeometry(0.88, 1, 40))); }
  function geoCone(kind, cone) {
    const key = kind + (Math.round(cone * 1000) / 1000);
    if (GEO[key]) return GEO[key];
    const a0 = -cone / 2;
    let g;
    if (kind === 'cd') g = new THREE.CircleGeometry(1, 28, a0, cone);
    else if (kind === 'ce') g = new THREE.RingGeometry(0.96, 1, 28, 1, a0, cone);
    else g = new THREE.RingGeometry(0.88, 1, 28, 1, a0, cone);
    GEO[key] = shared(g);
    return g;
  }

  // ── пул мешей для колец/дуг/лучей/телеграфов: у каждого свой материал, геометрии общие ──
  const meshPools = {};
  function makeMat(kind) {
    const o = { color: 0xffffff, transparent: true, opacity: 1, depthWrite: false, side: THREE.DoubleSide };
    if (kind === 'tele') o.depthTest = false;
    if (kind === 'add') o.blending = THREE.AdditiveBlending;
    return new THREE.MeshBasicMaterial(o);
  }
  function takeMesh(kind, geo, color, opacity) {
    const pool = meshPools[kind] || (meshPools[kind] = []);
    let m = pool.pop();
    if (!m) { m = new THREE.Mesh(geo, makeMat(kind)); m.userData.fxKind = kind; m.matrixAutoUpdate = true; }
    m.geometry = geo;
    m.material.color.setHex(color);
    m.material.opacity = opacity;
    m.position.set(0, 0, 0); m.rotation.set(0, 0, 0); m.scale.set(1, 1, 1);
    m.renderOrder = 0; m.visible = true;
    return m;
  }
  function giveMesh(m) {
    if (!m) return;
    if (m.parent) m.parent.remove(m);
    const pool = meshPools[m.userData.fxKind];
    if (pool && pool.length < 40) pool.push(m);
    else m.material.dispose();
  }
  // группы телеграфов тоже переиспользуются
  const groupPool = [];
  function takeGroup() { const g = groupPool.pop() || new THREE.Group(); g.position.set(0, 0, 0); g.visible = true; return g; }
  function giveGroup(g) {
    for (let i = g.children.length - 1; i >= 0; i--) giveMesh(g.children[i]);
    if (g.parent) g.parent.remove(g);
    if (groupPool.length < 16) groupPool.push(g);
  }

  // ───────────── Пулы частиц ─────────────
  const P_MAX = 1100, CH_MAX = 320, ST_MAX = 320, GL_MAX = 640;
  const live = [], freeP = [];
  let chunk = null, streak = null, glow = null, glowU = null;
  const K_CHUNK = 0, K_STREAK = 1, K_GLOW = 2;

  function makeInst(geo, max) {
    const m = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ color: 0xffffff }), max);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.setColorAt(0, new THREE.Color(1, 1, 1));
    m.instanceColor.setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false; m.count = 0; m.visible = false;
    m.userData.dynamic = true; m.userData.n = 0;
    return m;
  }
  function makeGlow() {
    const g = new THREE.BufferGeometry();
    const mk = (n) => { const a = new THREE.BufferAttribute(new Float32Array(GL_MAX * n), n); a.setUsage(THREE.DynamicDrawUsage); return a; };
    g.setAttribute('position', mk(3)); g.setAttribute('pcol', mk(3)); g.setAttribute('psize', mk(1)); g.setAttribute('palpha', mk(1));
    g.setDrawRange(0, 0);
    glowU = { uScale: { value: 300 }, uNear: { value: 60 }, uFar: { value: 160 } };
    const mat = new THREE.ShaderMaterial({
      uniforms: glowU, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
      vertexShader: [
        'attribute vec3 pcol; attribute float psize; attribute float palpha;',
        'uniform float uScale; uniform float uNear; uniform float uFar;',
        'varying vec3 vC; varying float vA;',
        'void main() {',
        '  vec4 mv = modelViewMatrix * vec4(position, 1.0);',
        '  gl_Position = projectionMatrix * mv;',
        '  float dz = max(0.2, -mv.z);',
        '  gl_PointSize = clamp(psize * uScale / dz, 1.0, 64.0);',
        '  vC = pcol; vA = palpha * (1.0 - smoothstep(uNear, uFar, dz));',
        '}'].join('\n'),
      fragmentShader: [
        'varying vec3 vC; varying float vA;',
        'void main() {',
        '  vec2 d = gl_PointCoord - vec2(0.5);',
        '  float r = 1.0 - dot(d, d) * 4.0;',
        '  if (r <= 0.0) discard;',
        '  float a = r * r * vA;',
        '  gl_FragColor = vec4(mix(vC, vec3(1.0), r * r * r * 0.3), a);',
        '}'].join('\n'),
    });
    const pts = new THREE.Points(g, mat);
    pts.frustumCulled = false; pts.renderOrder = 4; pts.visible = false; pts.userData.dynamic = true; pts.userData.n = 0;
    return pts;
  }

  function hexR(h) { return ((h >> 16) & 255) / 255; }
  function hexG(h) { return ((h >> 8) & 255) / 255; }
  function hexB(h) { return (h & 255) / 255; }

  // Новая частица. kind: K_CHUNK | K_STREAK | K_GLOW. Возвращает объект (или null, если пул полон).
  function emit(kind, x, y, z, vx, vy, vz, life, s0, s1, c0, c1, grav) {
    if (live.length >= P_MAX) return null;
    const p = freeP.pop() || {};
    p.kind = kind; p.x = x; p.y = y; p.z = z; p.vx = vx; p.vy = vy; p.vz = vz;
    p.t = 0; p.life = life; p.s0 = s0; p.s1 = s1;
    p.r0 = hexR(c0); p.g0 = hexG(c0); p.b0 = hexB(c0);
    if (c1 == null) c1 = c0;
    p.r1 = hexR(c1); p.g1 = hexG(c1); p.b1 = hexB(c1);
    p.grav = grav || 0; p.drag = 0; p.alpha = 1; p.fadeIn = 0;
    p.rx = Math.random() * 6.28; p.ry = Math.random() * 6.28; p.spin = (Math.random() - 0.5) * 14;
    p.len = 0; p.lenK = 0.06; p.floor = -1e9; p.die = 0; p.dx = 0; p.dy = -1; p.dz = 0;
    live.push(p);
    return p;
  }
  const rnd = (a, b) => a + Math.random() * (b - a);
  // случайное направление в полусфере вверх
  function rdir(out, up) {
    const a = Math.random() * 6.283, c = rnd(up == null ? -0.2 : up, 1), s = Math.sqrt(1 - c * c);
    out.set(Math.cos(a) * s, c, Math.sin(a) * s);
    return out;
  }

  // запись экземпляров в пулы
  function putChunk(x, y, z, s, rx, ry, r, g, b) {
    const m = chunk, n = m.userData.n;
    if (n >= CH_MAX || s <= 0.003) return;
    qE.set(rx, ry, 0); qQ.setFromEuler(qE); qP.set(x, y, z); qS.set(s, s, s);
    qM.compose(qP, qQ, qS); qM.toArray(m.instanceMatrix.array, n * 16);
    const ca = m.instanceColor.array; ca[n * 3] = r; ca[n * 3 + 1] = g; ca[n * 3 + 2] = b;
    m.userData.n = n + 1;
  }
  function putStreak(x, y, z, dx, dy, dz, len, w, r, g, b) {
    const m = streak, n = m.userData.n;
    if (n >= ST_MAX || w <= 0.002) return;
    qD.set(dx, dy, dz); const l = qD.length(); if (l < 1e-5) return; qD.multiplyScalar(1 / l);
    qQ.setFromUnitVectors(ZAX, qD); qP.set(x, y, z); qS.set(w, w, len);
    qM.compose(qP, qQ, qS); qM.toArray(m.instanceMatrix.array, n * 16);
    const ca = m.instanceColor.array; ca[n * 3] = r; ca[n * 3 + 1] = g; ca[n * 3 + 2] = b;
    m.userData.n = n + 1;
  }
  function putGlow(x, y, z, s, r, g, b, a) {
    const n = glow.userData.n;
    if (n >= GL_MAX || a <= 0.003) return;
    const at = glow.geometry.attributes;
    at.position.array[n * 3] = x; at.position.array[n * 3 + 1] = y; at.position.array[n * 3 + 2] = z;
    at.pcol.array[n * 3] = r; at.pcol.array[n * 3 + 1] = g; at.pcol.array[n * 3 + 2] = b;
    at.psize.array[n] = s; at.palpha.array[n] = a;
    glow.userData.n = n + 1;
  }
  function flushPools() {
    for (const m of [chunk, streak]) {
      const n = m.userData.n;
      m.count = n; m.visible = n > 0;
      if (n > 0) {
        m.instanceMatrix.updateRange.offset = 0; m.instanceMatrix.updateRange.count = n * 16; m.instanceMatrix.needsUpdate = true;
        m.instanceColor.updateRange.offset = 0; m.instanceColor.updateRange.count = n * 3; m.instanceColor.needsUpdate = true;
      }
    }
    const n = glow.userData.n, at = glow.geometry.attributes;
    glow.visible = n > 0;
    glow.geometry.setDrawRange(0, n);
    if (n > 0) {
      for (const k of ['position', 'pcol', 'psize', 'palpha']) {
        const a = at[k]; a.updateRange.offset = 0; a.updateRange.count = n * a.itemSize; a.needsUpdate = true;
      }
    }
  }

  FX.init = function (sc) {
    scene = sc;
    refreshQuality();
    // круг выделения цели
    const sel = new THREE.Mesh(new THREE.RingGeometry(0.9, 1.1, 32), new THREE.MeshBasicMaterial({ color: 0xff3322, transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide }));
    sel.rotation.x = -Math.PI / 2; sel.visible = false; sel.renderOrder = 2;
    scene.add(sel); FX.sel = sel;
    chunk = makeInst(shared(new THREE.OctahedronGeometry(1, 0)), CH_MAX);
    streak = makeInst(shared(new THREE.BoxGeometry(1, 1, 1)), ST_MAX);
    glow = makeGlow();
    scene.add(chunk); scene.add(streak); scene.add(glow);
    FX.hookCombat();
  };

  function chestPos(u, out) {
    out = out || new THREE.Vector3();
    out.copy(u.pos); out.y += (u.P ? u.P.height * 0.6 : 1.2);
    return out;
  }
  FX.chestPos = chestPos;

  // далеко от камеры мелкие эффекты не нужны
  function nearCam(x, z, r) {
    const cam = V.Game && V.Game.camera;
    if (!cam) return true;
    const dx = cam.position.x - x, dz = cam.position.z - z;
    return dx * dx + dz * dz < r * r;
  }

  // ───────────── Базовые эффекты частиц ─────────────
  // разлёт осколков + свечение (API прежний: pos — точка у земли, эффект на ~0.8 выше)
  FX.burst = function (pos, color, size, n) {
    if (!chunk) return;
    size = size || 1; n = cnt(n || Math.round(8 + size * 4));
    const x = pos.x, y = (pos.y || 0) + 0.8, z = pos.z;
    for (let i = 0; i < n; i++) {
      rdir(tmpA, 0.15);
      const sp = rnd(2, 6) * size;
      const p = emit(K_CHUNK, x, y, z, tmpA.x * sp, tmpA.y * sp * 1.2, tmpA.z * sp, rnd(0.35, 0.7), 0.12 * size * rnd(0.7, 1.3), 0, color, null, 6);
      if (p) p.floor = (pos.y || 0) + 0.05;
    }
    const ng = LOW ? 1 : Math.max(2, Math.round(n / 3));
    for (let i = 0; i < ng; i++) {
      rdir(tmpA, 0);
      const sp = rnd(0.5, 2.5) * size;
      emit(K_GLOW, x, y, z, tmpA.x * sp, tmpA.y * sp, tmpA.z * sp, rnd(0.3, 0.55), 0.9 * size, 0.2 * size, color, null, -0.5);
    }
    flash(x, y, z, 1.8 * size, color, 0.18);
  };
  // короткая вспышка-ореол
  function flash(x, y, z, s, color, life) {
    const p = emit(K_GLOW, x, y, z, 0, 0, 0, life || 0.16, s, s * 1.4, color, null, 0);
    if (p) p.alpha = 0.9;
    return p;
  }
  // искры: тонкие яркие штрихи по скорости
  function sparks(x, y, z, color, n, speed) {
    n = cnt(n);
    for (let i = 0; i < n; i++) {
      rdir(tmpA, -0.3);
      const sp = rnd(0.6, 1.2) * (speed || 9);
      const p = emit(K_STREAK, x, y, z, tmpA.x * sp, tmpA.y * sp + 2, tmpA.z * sp, rnd(0.14, 0.28), 0.035, 0.01, 0xffffff, color, 18);
      if (p) { p.lenK = 0.045; p.drag = 3; }
    }
  }
  FX.sparks = function (pos, color, n) { sparks(pos.x, pos.y, pos.z, color || 0xffe2a0, n || 8); };
  FX.hit = function (u, color) {
    if (!chunk) return;
    const c = chestPos(u, tmp);
    sparks(c.x, c.y, c.z, color || 0xffffff, 9, 10);
    flash(c.x, c.y, c.z, 2.2, color || 0xffffff, 0.18);
    FX.burst({ x: u.pos.x, y: u.pos.y, z: u.pos.z }, color || 0xffffff, 0.6, 5);
  };
  // Попадание по юниту (цвет по школе урона). Вызывается автоматически после успешного C.dmg.
  const SCHOOL = { physical: 0xffe6b0, fire: 0xff7a2a, frost: 0x9fe8ff, arcane: 0xd28cff, nature: 0x7cff5a, shadow: 0x9a5aff, holy: 0xfff0a0 };
  FX.impact = function (u, school, crit) {
    if (!chunk || !u || !u.pos || !nearCam(u.pos.x, u.pos.z, 55)) return;
    const c = chestPos(u, tmp);
    const col = SCHOOL[school] || SCHOOL.physical;
    const ox = rnd(-0.25, 0.25), oz = rnd(-0.25, 0.25);
    sparks(c.x + ox, c.y, c.z + oz, col, crit ? 10 : 5, crit ? 12 : 8);
    flash(c.x + ox, c.y, c.z + oz, crit ? 2.6 : 1.5, col, crit ? 0.22 : 0.14);
  };
  // Прозрачная обёртка над V.Combat.dmg: после успешного прямого урона — искры попадания.
  FX.hookCombat = function () {
    const C = V.Combat;
    if (!C || typeof C.dmg !== 'function' || C.dmg._fx) return;
    const orig = C.dmg;
    const wrapped = function (src, tgt, amount, school, o) {
      const hp0 = tgt ? tgt.hp : 0;
      const r = orig.apply(this, arguments);
      try { if (tgt && tgt.hp < hp0 && !(o && o.dot)) FX.impact(tgt, school, r === true); } catch (e) { /* визуальный эффект не должен ломать бой */ }
      return r;
    };
    wrapped._fx = true;
    C.dmg = wrapped;
  };

  // ── расширяющееся кольцо ──
  FX.ring = function (pos, color, radius) {
    if (!scene) return;
    const m = takeMesh('flat', geoRing(), color, 0.8);
    const py = pos.y || 0;
    m.rotation.x = -Math.PI / 2; m.position.set(pos.x, py + 0.3, pos.z);
    scene.add(m);
    const inner = LOW ? null : takeMesh('add', geoDisk(), color, 0.35);
    if (inner) { inner.rotation.x = -Math.PI / 2; inner.position.set(pos.x, py + 0.25, pos.z); scene.add(inner); }
    effects.push({ objs: inner ? [m, inner] : [m], t: 0, life: 0.45, upd: (e, k) => {
      const s = V.lerp(0.5, radius, V.smooth(k));
      m.scale.set(s, s, s); m.material.opacity = 0.8 * (1 - k);
      if (inner) { const si = s * 0.95; inner.scale.set(si, si, si); inner.material.opacity = 0.3 * (1 - k) * (1 - k); }
    } });
    // искры по окружности
    const n = cnt(Math.min(18, 6 + radius * 1.2));
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.283 + Math.random() * 0.3, sp = radius / 0.45 * rnd(0.7, 1);
      emit(K_GLOW, pos.x + Math.cos(a) * 0.5, py + 0.4, pos.z + Math.sin(a) * 0.5, Math.cos(a) * sp, rnd(0.5, 2), Math.sin(a) * sp, rnd(0.35, 0.5), 0.8, 0.15, color, null, 0);
    }
  };

  // ── дуга удара ──
  FX.slash = function (u, color) {
    if (!scene) return;
    const m = takeMesh('flat', geoSlash(), color, 0.85);
    m.rotation.x = -Math.PI / 2;
    m.position.set(u.pos.x, u.pos.y + 1.2, u.pos.z);
    m.rotation.z = u.yaw + Math.PI / 2;
    scene.add(m);
    effects.push({ objs: [m], t: 0, life: 0.22, upd: (e, k) => { m.material.opacity = 0.85 * (1 - k); m.scale.setScalar(1 + k * 0.4); } });
    // искры вдоль дуги
    const n = cnt(7);
    for (let i = 0; i < n; i++) {
      const a = u.yaw + rnd(-0.9, 0.9), r = rnd(1.3, 1.9);
      const x = u.pos.x + Math.sin(a) * r, z = u.pos.z + Math.cos(a) * r, y = u.pos.y + 1.2 + rnd(-0.2, 0.2);
      const p = emit(K_STREAK, x, y, z, Math.cos(a) * 6, rnd(0, 2), -Math.sin(a) * 6, rnd(0.12, 0.22), 0.03, 0.01, 0xffffff, color, 8);
      if (p) p.lenK = 0.05;
      if (i % 2 === 0) emit(K_GLOW, x, y, z, 0, 0.5, 0, 0.2, 0.7, 0.1, color, null, 0);
    }
  };

  // ── луч ──
  FX.beam = function (a, b, color) {
    if (!scene) return;
    const pa = chestPos(a, tmpA), pb = chestPos(b, tmpB);
    const len = pa.distanceTo(pb);
    const m = takeMesh('add', V.Models.geo('box', 0.18, 0.18, 1), color, 0.85);
    m.position.copy(pa).lerp(pb, 0.5); m.scale.set(1, 1, len); m.lookAt(pb);
    scene.add(m);
    effects.push({ objs: [m], t: 0, life: 0.3, upd: (e, k) => { m.material.opacity = 0.85 * (1 - k); const w = 1 + Math.sin(k * 20) * 0.25; m.scale.x = w; m.scale.y = w; } });
    flash(pb.x, pb.y, pb.z, 1.6, color, 0.2);
    const n = cnt(5);
    for (let i = 0; i < n; i++) {
      const k = Math.random();
      emit(K_GLOW, V.lerp(pa.x, pb.x, k), V.lerp(pa.y, pb.y, k), V.lerp(pa.z, pb.z, k), rnd(-0.6, 0.6), rnd(0, 1), rnd(-0.6, 0.6), rnd(0.25, 0.4), 0.5, 0.05, color, null, 0);
    }
  };

  // ── метеор ──
  FX.meteor = function (pos) {
    if (!scene) return;
    const m = new THREE.Mesh(V.Models.geo('ico', 1.2), V.Models.mat(0xff6a1a, { emissive: 0xff3300 }));
    scene.add(m);
    const from = new THREE.Vector3(pos.x - 12, pos.y + 30, pos.z - 6), to = new THREE.Vector3(pos.x, pos.y, pos.z);
    let acc = 0;
    effects.push({ objs: [], m, t: 0, life: 1.2, upd: (e, k, dt) => {
      m.position.copy(from).lerp(to, k * k); m.rotation.x += 0.2; m.rotation.y += 0.13;
      acc += dt * (LOW ? 25 : 60);
      while (acc >= 1) {
        acc -= 1;
        const x = m.position.x + rnd(-0.6, 0.6), y = m.position.y + rnd(-0.6, 0.6), z = m.position.z + rnd(-0.6, 0.6);
        emit(K_GLOW, x, y, z, rnd(-1, 1), rnd(0, 2), rnd(-1, 1), rnd(0.3, 0.6), rnd(1.4, 2.4), 0.3, 0xffc060, 0xff3010, 0);
        if (Math.random() < 0.3) emit(K_CHUNK, x, y, z, rnd(-2, 2), rnd(0, 3), rnd(-2, 2), 0.6, 0.12, 0, 0xff5a1a, 0x401008, 9);
      }
      putGlow(m.position.x, m.position.y, m.position.z, 5, 1, 0.55, 0.2, 0.9);
    }, done: () => { scene.remove(m); flash(to.x, to.y + 1, to.z, 8, 0xffa040, 0.35); } });
  };

  // ── дождь стрел ──
  FX.arrowRain = function (pos, r) {
    if (!chunk) return;
    const n = LOW ? 10 : 16;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * r;
      const x = pos.x + Math.cos(a) * d, z = pos.z + Math.sin(a) * d, gy = V.World.height(x, z);
      const life = 0.35;
      const p = emit(K_STREAK, x + 1.2, gy + 14, z + 0.6, -1.2 / life, -(14 - 0.4) / life, -0.6 / life, life, 0.05, 0.05, 0xfff2b0, null, 0);
      if (p) { p.t = -Math.random() * 0.25; p.len = 1.2; p.die = 1; p.floor = gy; }
    }
  };
  // пыль от стрелы, воткнувшейся в землю
  function dust(x, y, z) {
    for (let i = 0; i < 2; i++) emit(K_CHUNK, x, y + 0.1, z, rnd(-1.5, 1.5), rnd(1, 3), rnd(-1.5, 1.5), 0.35, 0.07, 0, 0xb8a888, null, 9);
    if (!LOW) emit(K_GLOW, x, y + 0.2, z, 0, 0.3, 0, 0.2, 0.9, 1.2, 0xfff2b0, null, 0);
  }

  // ── луч света при повышении уровня ──
  FX.levelUp = function (u) {
    if (!scene) return;
    const m = takeMesh('add', V.Models.geo('cyl', 1.4, 1.4, 12, 16), 0xffe680, 0.5);
    scene.add(m);
    let acc = 0;
    effects.push({ objs: [m], t: 0, life: 1.6, upd: (e, k, dt) => {
      m.position.set(u.pos.x, u.pos.y + 6, u.pos.z); m.material.opacity = 0.5 * (1 - k); m.scale.set(1 + k, 1, 1 + k);
      acc += dt * (LOW ? 12 : 30);
      while (acc >= 1) {
        acc -= 1;
        const a = Math.random() * 6.283, r = rnd(0.3, 1.6);
        emit(K_GLOW, u.pos.x + Math.cos(a) * r, u.pos.y + rnd(0, 1), u.pos.z + Math.sin(a) * r, 0, rnd(3, 6), 0, rnd(0.6, 1), 0.7, 0.1, 0xfff0a0, 0xffc040, 0);
      }
    } });
    FX.ring(u.pos, 0xffe680, 6);
  };

  // ── снаряд (самонаводящийся) со шлейфом ──
  // kind: 'arrow' | 'fire' | 'frost' | иное (по цвету: зелёный — яд, фиолетовый — тайная магия)
  function styleOf(kind, color) {
    if (kind === 'fire') return 'fire';
    if (kind === 'frost') return 'frost';
    const r = hexR(color), g = hexG(color), b = hexB(color);
    const poison = g > 0.7 && r < 0.65 && b < 0.5;
    if (kind === 'arrow') return poison ? 'poisonArrow' : 'arrow';
    if (poison) return 'poison';
    return 'magic';
  }
  FX.projectile = function (src, tgt, color, speed, onHit, kind) {
    const pos = chestPos(src);
    const style = styleOf(kind, color);
    projs.push({ pos, tgt, speed, onHit, kind, color, style, t: 0, acc: 0, dx: 0, dy: 0, dz: 1, spin: Math.random() * 6 });
  };
  function trail(p, x, y, z, dt) {
    const st = p.style, rate = (st === 'arrow' ? 30 : st === 'poisonArrow' ? 40 : 70) * (LOW ? 0.35 : QK);
    p.acc += dt * rate;
    while (p.acc >= 1) {
      p.acc -= 1;
      const k = Math.random();
      const px = x - p.dx * k * 0.6, py = y - p.dy * k * 0.6, pz = z - p.dz * k * 0.6;
      if (st === 'fire') {
        emit(K_GLOW, px + rnd(-0.1, 0.1), py + rnd(-0.1, 0.1), pz + rnd(-0.1, 0.1), rnd(-0.4, 0.4), rnd(0.8, 2), rnd(-0.4, 0.4), rnd(0.25, 0.45), rnd(0.9, 1.3), 0.2, 0xffd060, 0xff2a08, 0);
        if (Math.random() < 0.18) emit(K_CHUNK, px, py, pz, rnd(-1, 1), rnd(0, 1.5), rnd(-1, 1), 0.5, 0.05, 0, 0xffa030, 0x501008, 5);
      } else if (st === 'frost') {
        emit(K_GLOW, px + rnd(-0.12, 0.12), py + rnd(-0.12, 0.12), pz + rnd(-0.12, 0.12), rnd(-0.3, 0.3), rnd(-0.3, 0.3), rnd(-0.3, 0.3), rnd(0.35, 0.55), rnd(0.6, 0.9), 0.1, 0xe8fbff, 0x5ac8ff, 0);
        if (Math.random() < 0.3) emit(K_CHUNK, px, py, pz, rnd(-0.6, 0.6), rnd(-0.5, 0.5), rnd(-0.6, 0.6), 0.5, 0.06, 0, 0xffffff, 0x8fe6ff, 2);
      } else if (st === 'poison' || st === 'poisonArrow') {
        emit(K_GLOW, px, py, pz, rnd(-0.2, 0.2), rnd(-0.2, 0.3), rnd(-0.2, 0.2), rnd(0.3, 0.5), 0.55, 0.1, 0xb8ff80, 0x3a9a20, 0);
        if (Math.random() < 0.35) emit(K_CHUNK, px, py, pz, rnd(-0.4, 0.4), rnd(-0.5, 0), rnd(-0.4, 0.4), 0.45, 0.05, 0.02, 0x7cff5a, 0x2a7a1a, 10);
      } else if (st === 'arrow') {
        const q = emit(K_GLOW, px, py, pz, 0, 0, 0, 0.14, 0.35, 0.1, 0xfff6d0, null, 0);
        if (q) q.alpha = 0.45;
      } else {
        emit(K_GLOW, px + rnd(-0.1, 0.1), py + rnd(-0.1, 0.1), pz + rnd(-0.1, 0.1), rnd(-0.3, 0.3), rnd(-0.3, 0.5), rnd(-0.3, 0.3), rnd(0.3, 0.5), 0.8, 0.1, p.color, null, 0);
      }
    }
  }
  function drawHead(p, x, y, z) {
    const st = p.style, r = hexR(p.color), g = hexG(p.color), b = hexB(p.color);
    if (st === 'arrow' || st === 'poisonArrow') {
      putStreak(x, y, z, p.dx, p.dy, p.dz, 0.9, 0.06, r, g, b);
      putChunk(x + p.dx * 0.45, y + p.dy * 0.45, z + p.dz * 0.45, 0.07, p.spin, 0, 0.75, 0.75, 0.8);
      if (st === 'poisonArrow') putGlow(x, y, z, 0.9, 0.5, 1, 0.3, 0.7);
    } else if (st === 'fire') {
      putChunk(x, y, z, 0.3, p.spin, p.spin * 0.7, 1, 0.85, 0.45);
      putGlow(x, y, z, 2.1, 1, 0.45, 0.12, 0.85);
    } else if (st === 'frost') {
      putChunk(x, y, z, 0.3, p.spin, p.spin * 0.6, 0.85, 0.97, 1);
      putGlow(x, y, z, 1.7, 0.45, 0.85, 1, 0.75);
    } else {
      putChunk(x, y, z, 0.26, p.spin, p.spin * 0.6, r, g, b);
      putGlow(x, y, z, 2.0, r, g, b, 0.85);
    }
  }
  function projImpact(p, t) {
    const st = p.style, x = t.x, y = t.y, z = t.z;
    if (st === 'fire') {
      flash(x, y, z, 4, 0xff8a30, 0.25);
      sparks(x, y, z, 0xffa040, 8, 9);
      for (let i = 0, n = cnt(8); i < n; i++) { rdir(tmpA, 0); const s = rnd(1, 3); emit(K_GLOW, x, y, z, tmpA.x * s, tmpA.y * s + 1, tmpA.z * s, rnd(0.3, 0.5), 1.3, 0.2, 0xffd060, 0xff3010, 0); }
    } else if (st === 'frost') {
      flash(x, y, z, 3, 0x9fe8ff, 0.22);
      for (let i = 0, n = cnt(9); i < n; i++) {
        rdir(tmpA, -0.2); const s = rnd(2, 5);
        const q = emit(K_CHUNK, x, y, z, tmpA.x * s, tmpA.y * s + 1, tmpA.z * s, rnd(0.4, 0.7), rnd(0.08, 0.14), 0, 0xffffff, 0x8fe6ff, 9);
        if (q) q.floor = y - 1.3;
      }
      sparks(x, y, z, 0xcff6ff, 5, 7);
    } else if (st === 'poison' || st === 'poisonArrow') {
      flash(x, y, z, 2.2, 0x7cff5a, 0.2);
      for (let i = 0, n = cnt(7); i < n; i++) { rdir(tmpA, 0.2); const s = rnd(1.5, 3.5); emit(K_CHUNK, x, y, z, tmpA.x * s, tmpA.y * s, tmpA.z * s, rnd(0.4, 0.6), 0.07, 0.03, 0x9aff6a, 0x2a7a1a, 12); }
    } else if (st === 'arrow') {
      sparks(x, y, z, 0xfff0c0, 4, 6);
    } else {
      flash(x, y, z, 3, p.color, 0.22);
      FX.burst({ x, y: y - 0.8, z }, p.color, 0.5, 5);
    }
  }

  // ── телеграф атаки на земле ──
  // Слои: подложка всей области, растущая заливка, яркое «кольцо заполнения» на её фронте и пульсирующая кромка.
  FX.telegraph = function (o) {
    const grp = takeGroup();
    const col = o.color || 0xff3322;
    const R = o.radius;
    let base = null, fill, front, edge;
    if (o.cone) {
      base = takeMesh('tele', geoCone('cd', o.cone), col, 0.12);
      fill = takeMesh('tele', geoCone('cd', o.cone), col, 0.3);
      front = takeMesh('tele', geoCone('cf', o.cone), col, 0.9);
      edge = takeMesh('tele', geoCone('ce', o.cone), col, 0.85);
    } else {
      if (!LOW) base = takeMesh('tele', geoDisk(), col, 0.1);
      fill = takeMesh('tele', geoDisk(), col, 0.3);
      front = takeMesh('tele', geoFront(), col, 0.9);
      edge = takeMesh('tele', geoEdge(), col, 0.85);
    }
    const layers = base ? [base, fill, front, edge] : [fill, front, edge];
    layers.forEach((c, i) => {
      c.rotation.x = -Math.PI / 2; c.renderOrder = 3 + i;
      if (o.cone) c.rotation.z = Math.PI / 2 - o.yaw;
      c.scale.set(R, R, R);
      grp.add(c);
    });
    scene.add(grp);
    const ob = { grp, fill, o, t: 0 };
    const place = () => {
      const p = o.follow && o.owner ? o.owner.pos : o.at;
      grp.position.set(p.x, V.World.height(p.x, p.z) + 0.15, p.z);
    };
    place();
    let tt = 0;
    effects.push({ objs: [], t: 0, life: o.time, upd: (e, k, dt) => {
      place();
      tt += dt;
      const s = Math.max(0.01, k) * R;
      fill.scale.set(s, s, s);
      front.scale.set(s, s, s);
      front.material.opacity = 0.55 + 0.4 * k;
      fill.material.opacity = 0.22 + 0.18 * k;
      edge.material.opacity = 0.6 + Math.sin(tt * (8 + 22 * k)) * 0.25 + 0.15 * k;
    }, done: () => { giveGroup(grp); } });
    return ob;
  };

  // ── постоянные огоньки на узлах моделей (навершие посоха и т. п.), рисуются пулом свечения ──
  const glows = [];
  let glowT = 0;
  FX.addGlow = function (P, o, color, size) {
    if (!P || !o) return;
    glows.push({ P, o, r: hexR(color), g: hexG(color), b: hexB(color), c: color, s: size || 1, lost: 0, ph: Math.random() * 6 });
  };
  function chainVisible(o) {
    while (o) { if (!o.visible) return false; if (o === scene) return true; o = o.parent; }
    return false;
  }
  function updateGlows(dt) {
    glowT += dt;
    for (let i = glows.length - 1; i >= 0; i--) {
      const G = glows[i];
      if (!G.P.root.parent) { if (++G.lost > 600) glows.splice(i, 1); continue; }
      G.lost = 0;
      if (!chainVisible(G.o)) continue;
      G.o.getWorldPosition(tmpB);
      if (!nearCam(tmpB.x, tmpB.z, 70)) continue;
      const pulse = 0.85 + 0.15 * Math.sin(glowT * 3 + G.ph);
      putGlow(tmpB.x, tmpB.y, tmpB.z, G.s * pulse, G.r, G.g, G.b, 0.6);
      if (!LOW && Math.random() < dt * 5) emit(K_GLOW, tmpB.x + rnd(-0.1, 0.1), tmpB.y, tmpB.z + rnd(-0.1, 0.1), rnd(-0.2, 0.2), rnd(0.4, 0.9), rnd(-0.2, 0.2), rnd(0.5, 0.8), 0.45, 0.05, G.c, null, 0);
    }
  }

  // ───────────── Обновление ─────────────
  function release(e) {
    for (const m of e.objs) giveMesh(m);
    e.objs.length = 0;
    if (e.done) e.done();
  }
  FX.update = function (dt) {
    if (!chunk) return;
    refreshQuality();
    chunk.userData.n = 0; streak.userData.n = 0; glow.userData.n = 0;
    // эффекты-меши (могут сами дописывать экземпляры в пулы)
    for (let i = effects.length - 1; i >= 0; i--) {
      const e = effects[i]; e.t += dt;
      const k = Math.min(1, e.t / e.life);
      e.upd(e, k, dt);
      if (e.t >= e.life) { release(e); effects.splice(i, 1); }
    }
    // снаряды
    for (let i = projs.length - 1; i >= 0; i--) {
      const p = projs[i]; p.t += dt;
      const target = chestPos(p.tgt, tmp);
      const d = p.pos.distanceTo(target);
      const step = p.speed * dt;
      if (d <= step || p.t > 4) {
        projs.splice(i, 1);
        if (!p.tgt.dead && p.onHit) p.onHit();
        projImpact(p, target);
        continue;
      }
      tmpA.copy(target).sub(p.pos).multiplyScalar(1 / Math.max(1e-4, d));
      p.dx = tmpA.x; p.dy = tmpA.y; p.dz = tmpA.z;
      p.pos.addScaledVector(tmpA, step);
      p.spin += dt * 9;
      trail(p, p.pos.x, p.pos.y, p.pos.z, dt);
      drawHead(p, p.pos.x, p.pos.y, p.pos.z);
    }
    // частицы
    for (let i = live.length - 1; i >= 0; i--) {
      const p = live[i];
      p.t += dt;
      if (p.t < 0) continue;
      if (p.t >= p.life) {
        if (p.die) dust(p.x, p.floor, p.z);
        live[i] = live[live.length - 1]; live.pop(); freeP.push(p);
        continue;
      }
      p.vy -= p.grav * dt;
      if (p.drag) { const f = Math.max(0, 1 - p.drag * dt); p.vx *= f; p.vy *= f; p.vz *= f; }
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.y < p.floor) {
        if (p.die) { p.t = p.life; continue; }
        p.y = p.floor; p.vy = Math.abs(p.vy) * 0.3; p.vx *= 0.5; p.vz *= 0.5;
      }
      const k = p.t / p.life;
      const s = p.s0 + (p.s1 - p.s0) * k;
      const r = p.r0 + (p.r1 - p.r0) * k, g = p.g0 + (p.g1 - p.g0) * k, b = p.b0 + (p.b1 - p.b0) * k;
      if (p.kind === K_CHUNK) putChunk(p.x, p.y, p.z, s * (1 - k * 0.3), p.rx + p.spin * p.t, p.ry + p.spin * 0.7 * p.t, r, g, b);
      else if (p.kind === K_STREAK) {
        const len = p.len || Math.max(0.08, Math.sqrt(p.vx * p.vx + p.vy * p.vy + p.vz * p.vz) * p.lenK);
        putStreak(p.x, p.y, p.z, p.vx, p.vy, p.vz, len, s, r, g, b);
      } else {
        const fa = k < 0.15 ? 0.4 + k * 4 : 1;
        putGlow(p.x, p.y, p.z, s, r, g, b, p.alpha * fa * (1 - k));
      }
    }
    updateGlows(dt);
    // параметры свечения: масштаб точек и затухание в тумане
    const G = V.Game;
    if (G && G.camera && G.renderer) {
      const h = G.renderer.domElement.height || 360;
      glowU.uScale.value = h * 0.5 * G.camera.projectionMatrix.elements[5];
      const f = G.scene && G.scene.fog;
      if (f) { glowU.uNear.value = f.near; glowU.uFar.value = f.far * 1.1; }
    }
    flushPools();
  };

  FX.clear = function () {
    for (const e of effects) release(e); effects.length = 0;
    projs.length = 0;
    for (const p of live) freeP.push(p); live.length = 0;
    if (chunk) { chunk.userData.n = 0; streak.userData.n = 0; glow.userData.n = 0; flushPools(); }
  };
  FX.stats = function () {
    let pooled = 0; for (const k in meshPools) pooled += meshPools[k].length;
    return { particles: live.length, effects: effects.length, projectiles: projs.length, pooledMeshes: pooled, geos: Object.keys(GEO).length };
  };
})(window.V);
