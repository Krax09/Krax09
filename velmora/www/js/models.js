// Вельмора — процедурные low-poly модели (из примитивов) с процедурной анимацией.
'use strict';
(function (V) {
  const M = {};
  V.Models = M;
  const matCache = {}, geoCache = {};

  M.mat = function (color, opts) {
    opts = opts || {};
    const key = color + '|' + (opts.emissive || 0) + '|' + (opts.opacity || 1) + '|' + (opts.basic ? 1 : 0);
    if (matCache[key]) return matCache[key];
    let m;
    if (opts.basic) m = new THREE.MeshBasicMaterial({ color, transparent: opts.opacity < 1, opacity: opts.opacity || 1, depthWrite: !(opts.opacity < 1) });
    else m = new THREE.MeshLambertMaterial({ color, emissive: opts.emissive || 0, transparent: opts.opacity < 1, opacity: opts.opacity || 1 });
    matCache[key] = m;
    return m;
  };
  function geo(kind, a, b, c, d) {
    const key = kind + a + ',' + b + ',' + c + ',' + d;
    if (geoCache[key]) return geoCache[key];
    let g;
    if (kind === 'box') g = new THREE.BoxGeometry(a, b, c);
    else if (kind === 'sph') g = new THREE.SphereGeometry(a, b || 8, c || 6);
    else if (kind === 'cyl') g = new THREE.CylinderGeometry(a, b, c, d || 7);
    else if (kind === 'cone') g = new THREE.ConeGeometry(a, b, c || 7);
    else if (kind === 'oct') g = new THREE.OctahedronGeometry(a, 0);
    else if (kind === 'ico') g = new THREE.IcosahedronGeometry(a, 0);
    geoCache[key] = g;
    return g;
  }
  M.geo = geo;
  function mesh(g, m, x, y, z) {
    const o = new THREE.Mesh(g, m);
    o.position.set(x || 0, y || 0, z || 0);
    return o;
  }
  function pivot(parent, x, y, z) {
    const p = new THREE.Group(); p.position.set(x, y, z); parent.add(p); return p;
  }

  // Тень-«пятно» под юнитом. Все пятна рисуются одним InstancedMesh (1 вызов отрисовки на всех юнитов):
  // P.shadow — пустой узел-«якорь» (его visible по-прежнему управляет видимостью пятна).
  let blobTex = null;
  function getBlobTex() {
    if (!blobTex) {
      const c = document.createElement('canvas'); c.width = c.height = 64;
      const g = c.getContext('2d');
      const grd = g.createRadialGradient(32, 32, 4, 32, 32, 32);
      grd.addColorStop(0, 'rgba(0,0,0,0.55)'); grd.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
      blobTex = new THREE.CanvasTexture(c);
    }
    return blobTex;
  }
  const SH = { mesh: null, list: [], max: 0, mt: new THREE.Matrix4(), v: new THREE.Vector3() };
  function blobShadow(r) {
    const o = new THREE.Object3D();
    o.position.y = 0.05; o.userData.r = r * 2.4; o.userData.blob = true;
    return o;
  }
  function shadowMesh(scene, need) {
    if (SH.mesh && SH.max >= need) return SH.mesh;
    const max = Math.max(128, Math.ceil(need * 1.5));
    if (SH.mesh) { if (SH.mesh.parent) SH.mesh.parent.remove(SH.mesh); SH.mesh.dispose(); }
    let g = SH.geo;
    if (!g) { g = SH.geo = new THREE.PlaneGeometry(1, 1); g.rotateX(-Math.PI / 2); if (V.markShared) V.markShared(g); }
    if (!SH.mat) { SH.mat = new THREE.MeshBasicMaterial({ map: getBlobTex(), transparent: true, depthWrite: false }); if (V.markShared) V.markShared(SH.mat); }
    const m = new THREE.InstancedMesh(g, SH.mat, max);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false; m.matrixAutoUpdate = false; m.renderOrder = 1; m.count = 0; m.userData.dynamic = true;
    scene.add(m);
    SH.mesh = m; SH.max = max;
    return m;
  }
  function chainVisible(o, scene) {
    while (o) { if (!o.visible) return false; if (o === scene) return true; o = o.parent; }
    return false;
  }
  // Раз в кадр (перед отрисовкой): собрать пятна теней всех видимых моделей.
  M.updateShadows = function (scene) {
    const L = SH.list;
    const m = shadowMesh(scene, L.length);
    if (m.parent !== scene) scene.add(m);
    let n = 0;
    for (let i = L.length - 1; i >= 0; i--) {
      const P = L[i], o = P.shadow;
      if (!P.root.parent) {
        // модель убрана со сцены: через ~10 с забываем её совсем
        P._shLost = (P._shLost || 0) + 1;
        if (P._shLost > 600) { L[i] = L[L.length - 1]; L.pop(); }
        continue;
      }
      P._shLost = 0;
      if (!o || !chainVisible(o, scene)) continue;
      SH.v.setFromMatrixPosition(o.matrixWorld); // matrixWorld уже обновлён рендером перед onBeforeRender
      const r = o.userData.r;
      SH.mt.makeScale(r, 1, r); SH.mt.setPosition(SH.v);
      SH.mt.toArray(m.instanceMatrix.array, n * 16);
      n++;
    }
    m.count = n; m.visible = n > 0;
    if (n) { m.instanceMatrix.updateRange.offset = 0; m.instanceMatrix.updateRange.count = n * 16; m.instanceMatrix.needsUpdate = true; }
  };
  function installHook() {
    const sc = V.Game && V.Game.scene;
    if (!sc || sc.userData.modelsHook) return;
    sc.userData.modelsHook = true;
    const prev = sc.onBeforeRender;
    sc.onBeforeRender = function (r, s, c, t) {
      try { M.updateShadows(sc); } catch (e) { if (V.reportError) V.reportError(e, 'тени моделей'); }
      if (prev) prev.call(this, r, s, c, t);
    };
  }

  // ───── Оружие ─────
  function weapon(type, glow) { // glow — цвет свечения (посох) или цвет поля (щит)
    const g = new THREE.Group();
    const wood = M.mat(0x6a4a2a), steel = M.mat(0xc8ccd4), dark = M.mat(0x2a2a2a);
    if (type === 'sword') {
      g.add(mesh(geo('box', 0.1, 1.1, 0.03), steel, 0, -0.75, 0));
      g.add(mesh(geo('box', 0.32, 0.06, 0.08), M.mat(0xb08a3a), 0, -0.2, 0));
      g.add(mesh(geo('box', 0.06, 0.22, 0.06), M.mat(0x4a2a1a), 0, -0.07, 0));
    } else if (type === 'axe') {
      g.add(mesh(geo('box', 0.07, 1.0, 0.07), wood, 0, -0.5, 0));
      g.add(mesh(geo('box', 0.36, 0.3, 0.04), steel, 0.14, -0.9, 0));
    } else if (type === 'staff') {
      // навершие сверху: при опущенной руке посох стоит, кристалл над головой
      g.add(mesh(geo('cyl', 0.04, 0.05, 1.7, 5), wood, 0, 0.3, 0));
      g.add(mesh(geo('oct', 0.14), M.mat(glow || 0x88ccff, { emissive: glow || 0x2266aa }), 0, 1.22, 0));
    } else if (type === 'crownStaff') {
      // посох Арканиста: длинное древко, три «когтя» и крупный светящийся кристалл
      const gl = glow || 0xff8844;
      g.add(mesh(geo('cyl', 0.035, 0.05, 2.0, 5), M.mat(0x4a2e1a), 0, 0.4, 0));
      g.add(mesh(geo('cyl', 0.06, 0.06, 0.12, 6), M.mat(0xc8a040), 0, 1.3, 0));
      g.add(mesh(geo('cyl', 0.06, 0.06, 0.1, 6), M.mat(0xc8a040), 0, -0.1, 0));
      for (let i = 0; i < 3; i++) {
        const a = i / 3 * Math.PI * 2;
        const c = mesh(geo('box', 0.035, 0.36, 0.035), M.mat(0xc8a040), Math.cos(a) * 0.1, 1.5, Math.sin(a) * 0.1);
        c.rotation.set(Math.sin(a) * 0.45, 0, -Math.cos(a) * 0.45);
        g.add(c);
      }
      const gem = mesh(geo('oct', 0.17), M.mat(gl, { emissive: gl }), 0, 1.56, 0); gem.scale.set(0.8, 1.3, 0.8); g.add(gem);
      const tip = new THREE.Object3D(); tip.position.set(0, 1.56, 0); g.add(tip);
      g.userData.glowTip = tip; g.userData.glowColor = gl;
    } else if (type === 'bow') {
      const arc = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.035, 4, 12, Math.PI * 1.1), wood);
      arc.rotation.z = Math.PI / 2 + 0.17; arc.position.set(0, -0.3, 0);
      g.add(arc);
      g.add(mesh(geo('box', 0.01, 1.2, 0.01), M.mat(0xeeeeee), -0.0, -0.3, 0));
    } else if (type === 'dagger') {
      g.add(mesh(geo('box', 0.07, 0.5, 0.02), M.mat(0xb0a8d0), 0, -0.38, 0));
      g.add(mesh(geo('box', 0.16, 0.04, 0.05), dark, 0, -0.12, 0));
    } else if (type === 'pick') {
      g.add(mesh(geo('box', 0.07, 1.0, 0.07), wood, 0, -0.5, 0));
      g.add(mesh(geo('box', 0.6, 0.07, 0.07), M.mat(0x777777), 0, -0.95, 0));
    } else if (type === 'blade') {
      // клинок Теневого клинка: длинный, со скосом на конце и светящейся кромкой
      g.add(mesh(geo('box', 0.075, 0.62, 0.02), M.mat(0x9a96b8), 0, -0.44, 0));
      const tip = mesh(geo('box', 0.075, 0.2, 0.02), M.mat(0x9a96b8), 0.03, -0.8, 0); tip.rotation.z = 0.45; g.add(tip);
      g.add(mesh(geo('box', 0.02, 0.6, 0.024), M.mat(0xb47cff, { emissive: 0x8a4ad8 }), -0.03, -0.46, 0));
      g.add(mesh(geo('box', 0.22, 0.045, 0.06), dark, 0, -0.12, 0));
      g.add(mesh(geo('box', 0.05, 0.16, 0.05), M.mat(0x3a2440), 0, -0.03, 0));
    } else if (type === 'kite') {
      // каплевидный щит Стража: рама, нижний клин и герб-кристалл
      const face = M.mat(glow || 0x8a2a22), trim = M.mat(0xc8a040);
      g.add(mesh(geo('box', 0.08, 0.72, 0.68), face, 0, 0.08, 0));
      const tipM = mesh(geo('box', 0.08, 0.48, 0.48), face, 0, -0.28, 0); tipM.rotation.x = Math.PI / 4; g.add(tipM);
      g.add(mesh(geo('box', 0.1, 0.06, 0.74), trim, 0.01, 0.45, 0));
      g.add(mesh(geo('box', 0.1, 0.7, 0.05), trim, 0.01, 0.1, 0.35));
      g.add(mesh(geo('box', 0.1, 0.7, 0.05), trim, 0.01, 0.1, -0.35));
      const em = mesh(geo('oct', 0.16), trim, 0.06, 0.08, 0); em.scale.set(0.4, 1.3, 1); g.add(em);
    } else if (type === 'shield') {
      g.add(mesh(geo('box', 0.08, 0.75, 0.6), M.mat(0x8a5a2a), 0, 0, 0));
      g.add(mesh(geo('box', 0.1, 0.25, 0.25), M.mat(0xc8a040), 0.02, 0, 0));
    }
    return g;
  }

  // ───── Гуманоид ─────
  // look: body, skin, hair, weapon, offhand, robe, hood, helmet, shoulders, hunch, glow, scale
  M.humanoid = function (look) {
    const root = new THREE.Group();
    const body = new THREE.Group(); root.add(body);
    const cloth = M.mat(look.body || 0x555555);
    const cloth2 = M.mat(look.body2 || shade(look.body || 0x555555, 0.7));
    const skin = M.mat(look.skin || 0xd9a87a);
    const hair = M.mat(look.hair || 0x2a1a10);
    const hip = 0.95;
    const P = { root, body };
    // ноги
    P.legL = pivot(body, -0.17, hip, 0); P.legR = pivot(body, 0.17, hip, 0);
    for (const L of [P.legL, P.legR]) {
      L.add(mesh(geo('box', 0.22, 0.9, 0.24), cloth2, 0, -0.45, 0));
      L.add(mesh(geo('box', 0.24, 0.16, 0.34), M.mat(0x3a2a1a), 0, -0.88, 0.05));
    }
    // торс
    P.torso = pivot(body, 0, hip, 0);
    P.torso.add(mesh(geo('box', 0.62, 0.75, 0.34), cloth, 0, 0.38, 0));
    P.torso.add(mesh(geo('box', 0.64, 0.12, 0.36), M.mat(0x3a2a1a), 0, 0.03, 0)); // пояс
    if (look.robe) {
      const skirt = mesh(geo('cyl', 0.34, 0.5, 0.85, 8), cloth, 0, -0.38, 0);
      P.torso.add(skirt);
    }
    if (look.pauldrons) {
      // массивные наплечники в два яруса с кромкой и шипом
      const met = M.mat(look.metal || 0xb0b6c6), trim = M.mat(look.trim || 0xc8a040);
      for (const sx of [-1, 1]) {
        P.torso.add(mesh(geo('box', 0.44, 0.22, 0.54), met, sx * 0.46, 0.74, 0));
        P.torso.add(mesh(geo('box', 0.36, 0.14, 0.46), met, sx * 0.48, 0.9, 0));
        P.torso.add(mesh(geo('box', 0.46, 0.05, 0.56), trim, sx * 0.46, 0.62, 0));
        const sp = mesh(geo('cone', 0.07, 0.24, 4), trim, sx * 0.54, 1.04, 0); sp.rotation.z = -sx * 0.55; P.torso.add(sp);
      }
      P.torso.add(mesh(geo('box', 0.5, 0.42, 0.06), met, 0, 0.45, 0.18)); // нагрудник
      if (look.tabard) P.torso.add(mesh(geo('box', 0.3, 0.55, 0.04), M.mat(look.tabard), 0, -0.05, 0.2));
    } else if (look.shoulders) {
      P.torso.add(mesh(geo('box', 0.3, 0.16, 0.42), M.mat(look.metal || 0x9a9aa8), -0.4, 0.72, 0));
      P.torso.add(mesh(geo('box', 0.3, 0.16, 0.42), M.mat(look.metal || 0x9a9aa8), 0.4, 0.72, 0));
    }
    if (look.mantle) {
      // накидка-пелерина на плечах и высокий воротник
      const mm = M.mat(look.mantle);
      P.torso.add(mesh(geo('cyl', 0.34, 0.56, 0.34, 8), mm, 0, 0.66, 0));
      P.torso.add(mesh(geo('cyl', 0.26, 0.3, 0.2, 8), mm, 0, 0.86, -0.03));
      P.torso.add(mesh(geo('box', 0.08, 0.5, 0.05), M.mat(look.trim || 0xc8a040), 0, 0.3, 0.18));
    }
    if (look.wrap) {
      // кожаная обмотка на одном плече (асимметричный силуэт)
      P.torso.add(mesh(geo('box', 0.34, 0.18, 0.44), M.mat(look.wrap), -0.42, 0.74, 0));
      const st = mesh(geo('box', 0.08, 0.8, 0.05), M.mat(look.wrap), 0, 0.4, 0.19); st.rotation.z = 0.6; P.torso.add(st);
    }
    // голова
    P.head = pivot(P.torso, 0, 0.8, 0);
    P.head.add(mesh(geo('box', 0.36, 0.4, 0.36), skin, 0, 0.2, 0));
    P.head.add(mesh(geo('box', 0.38, 0.14, 0.38), hair, 0, 0.38, -0.01));
    P.head.add(mesh(geo('box', 0.38, 0.3, 0.08), hair, 0, 0.24, -0.17));
    const eyeM = look.glow ? M.mat(look.glow, { emissive: look.glow }) : M.mat(0x1a1a1a);
    P.head.add(mesh(geo('box', 0.07, 0.05, 0.02), eyeM, -0.08, 0.23, 0.185));
    P.head.add(mesh(geo('box', 0.07, 0.05, 0.02), eyeM, 0.08, 0.23, 0.185));
    if (look.hood === 'deep') {
      // глубокий остроконечный капюшон с боковинами
      const hm = look.hoodColor ? M.mat(look.hoodColor) : cloth;
      const hc = mesh(geo('cone', 0.33, 0.8, 6), hm, 0, 0.5, -0.08); hc.rotation.x = -0.25; P.head.add(hc);
      P.head.add(mesh(geo('box', 0.46, 0.46, 0.07), hm, 0, 0.22, -0.21));
      P.head.add(mesh(geo('box', 0.06, 0.46, 0.4), hm, -0.22, 0.22, -0.02));
      P.head.add(mesh(geo('box', 0.06, 0.46, 0.4), hm, 0.22, 0.22, -0.02));
    } else if (look.hood) {
      P.head.add(mesh(geo('cone', 0.3, 0.6, 6), cloth, 0, 0.45, -0.04));
      P.head.add(mesh(geo('box', 0.42, 0.42, 0.06), cloth, 0, 0.22, -0.2));
    }
    if (look.mask) P.head.add(mesh(geo('box', 0.39, 0.17, 0.05), M.mat(look.mask), 0, 0.1, 0.18)); // повязка на лице
    if (look.helmet) {
      P.head.add(mesh(geo('box', 0.42, 0.2, 0.42), M.mat(look.metal || 0x8a8a96), 0, 0.42, 0));
      P.head.add(mesh(geo('box', 0.06, 0.22, 0.06), M.mat(look.metal || 0x8a8a96), 0, 0.28, 0.2));
    }
    if (look.crest) P.head.add(mesh(geo('box', 0.07, 0.16, 0.44), M.mat(look.crest), 0, 0.58, -0.02)); // гребень шлема
    if (look.beard && !look.mask) P.head.add(mesh(geo('box', 0.3, 0.18, 0.06), hair, 0, 0.05, 0.19));
    // руки
    P.armL = pivot(P.torso, -0.4, 0.68, 0); P.armR = pivot(P.torso, 0.4, 0.68, 0);
    for (const Ar of [P.armL, P.armR]) {
      Ar.add(mesh(geo('box', 0.18, 0.66, 0.2), cloth, 0, -0.3, 0));
      Ar.add(mesh(geo('box', 0.16, 0.16, 0.18), skin, 0, -0.68, 0));
    }
    // оружие
    P.handR = pivot(P.armR, 0, -0.7, 0.02);
    P.handL = pivot(P.armL, 0, -0.7, 0.02);
    const w = look.weapon || 'none';
    if (w === 'sword' || w === 'axe' || w === 'pick') { const wp = weapon(w); wp.rotation.x = Math.PI / 2; P.handR.add(wp); }
    if (w === 'staff') { const wp = weapon('staff', look.staffGlow); P.handR.add(wp); }
    if (w === 'crownStaff') {
      const wp = weapon('crownStaff', look.staffGlow); P.handR.add(wp);
      (P.glows = P.glows || []).push({ o: wp.userData.glowTip, c: wp.userData.glowColor, s: 0.9 });
    }
    if (w === 'blades') {
      const a = weapon('blade'); a.rotation.x = Math.PI / 2; P.handR.add(a);
      const b = weapon('blade'); b.rotation.x = Math.PI / 2; b.rotation.y = Math.PI; P.handL.add(b);
    }
    if (w === 'bow') { const wp = weapon('bow'); wp.position.y = 0.3; P.handL.add(wp); }
    if (w === 'daggers') {
      const a = weapon('dagger'); a.rotation.x = Math.PI / 2; P.handR.add(a);
      const b = weapon('dagger'); b.rotation.x = Math.PI / 2; P.handL.add(b);
    }
    if (look.shield === 'kite') { const s = weapon('kite', look.shieldColor); s.position.set(-0.14, 0.2, 0.05); P.armL.add(s); }
    else if (look.shield) { const s = weapon('shield'); s.position.set(-0.12, 0.25, 0.05); P.armL.add(s); }
    if (look.quiver === 'full') {
      // колчан через плечо со стрелами и оперением
      const q = new THREE.Group(); q.position.set(0.18, 0.5, -0.3); q.rotation.z = -0.35; P.torso.add(q);
      q.add(mesh(geo('cyl', 0.11, 0.09, 0.75, 6), M.mat(0x6a4a2a), 0, 0, 0));
      q.add(mesh(geo('cyl', 0.12, 0.12, 0.06, 6), M.mat(0xb08a3a), 0, 0.36, 0));
      for (let i = 0; i < 4; i++) {
        const x = (i - 1.5) * 0.045, z = (i % 2) * 0.04 - 0.02;
        q.add(mesh(geo('box', 0.02, 0.3, 0.02), M.mat(0xd8c8a0), x, 0.5, z));
        q.add(mesh(geo('box', 0.012, 0.12, 0.06), M.mat(i % 2 ? 0xe8e0d0 : 0xb8382a), x, 0.62, z));
      }
    } else if (look.quiver) P.torso.add(mesh(geo('cyl', 0.1, 0.1, 0.7, 6), M.mat(0x6a4a2a), 0.15, 0.45, -0.25));
    if (look.cape) {
      P.cape = pivot(P.torso, 0, 0.72, -0.19);
      const cm = M.mat(look.cape);
      if (look.cloak) {
        // длинный плащ с откинутым капюшоном и рваным краем
        P.cape.add(mesh(geo('box', 0.7, 1.3, 0.04), cm, 0, -0.65, 0));
        P.cape.add(mesh(geo('box', 0.22, 0.2, 0.04), cm, -0.22, -1.38, 0));
        P.cape.add(mesh(geo('box', 0.2, 0.14, 0.04), cm, 0.16, -1.35, 0));
        P.cape.add(mesh(geo('box', 0.5, 0.2, 0.2), cm, 0, 0.02, -0.06));
      } else if (look.tails) {
        // два хвоста шарфа
        P.cape.add(mesh(geo('box', 0.16, 1.1, 0.03), cm, -0.12, -0.55, 0));
        P.cape.add(mesh(geo('box', 0.14, 0.9, 0.03), cm, 0.13, -0.45, 0.01));
        P.cape.add(mesh(geo('box', 0.5, 0.14, 0.12), cm, 0, 0.04, 0.02));
      } else P.cape.add(mesh(geo('box', 0.6, 1.2, 0.04), cm, 0, -0.6, 0));
    }
    if (look.hunch) { P.torso.rotation.x = 0.45; P.head.rotation.x = -0.3; }
    P.kind = 'humanoid';
    P.height = 2.0;
    P.hunch = look.hunch ? 0.45 : 0;
    return P;
  };

  function shade(hex, k) {
    const c = new THREE.Color(hex); c.multiplyScalar(k); return c.getHex();
  }

  // ───── Четвероногие ─────
  M.quadruped = function (o) {
    const root = new THREE.Group();
    const body = new THREE.Group(); root.add(body);
    const fur = M.mat(o.color), fur2 = M.mat(shade(o.color, 0.7));
    const P = { root, body, kind: 'quad' };
    const L = o.len || 1.3, H = o.h || 0.75;
    body.add(mesh(geo('box', o.w || 0.55, o.bh || 0.5, L), fur, 0, H, 0));
    P.head = pivot(body, 0, H + 0.12, L / 2);
    P.head.add(mesh(geo('box', 0.42, 0.38, 0.42), fur, 0, 0.05, 0.15));
    P.head.add(mesh(geo('box', 0.24, 0.2, 0.32), fur2, 0, -0.04, 0.48));
    const eye = M.mat(o.eye || 0x111111, o.eye ? { emissive: o.eye } : undefined);
    P.head.add(mesh(geo('box', 0.06, 0.06, 0.02), eye, -0.12, 0.12, 0.37));
    P.head.add(mesh(geo('box', 0.06, 0.06, 0.02), eye, 0.12, 0.12, 0.37));
    if (o.ears) {
      P.head.add(mesh(geo('cone', 0.08, 0.22, 4), fur2, -0.13, 0.33, 0.05));
      P.head.add(mesh(geo('cone', 0.08, 0.22, 4), fur2, 0.13, 0.33, 0.05));
    }
    if (o.tusks) {
      const t = M.mat(0xf0ead0);
      const a = mesh(geo('cone', 0.035, 0.2, 4), t, -0.14, -0.05, 0.62); a.rotation.x = -0.9; P.head.add(a);
      const b = mesh(geo('cone', 0.035, 0.2, 4), t, 0.14, -0.05, 0.62); b.rotation.x = -0.9; P.head.add(b);
    }
    if (o.mane) body.add(mesh(geo('box', 0.12, 0.3, L * 0.6), M.mat(o.mane), 0, H + 0.35, L * 0.25));
    P.legs = [];
    const lx = (o.w || 0.55) / 2 - 0.08, lz = L / 2 - 0.15;
    for (const [x, z] of [[-lx, lz], [lx, lz], [-lx, -lz], [lx, -lz]]) {
      const p = pivot(body, x, H - 0.15, z);
      p.add(mesh(geo('box', 0.14, H - 0.05, 0.16), fur2, 0, -(H - 0.05) / 2, 0));
      P.legs.push(p);
    }
    P.tail = pivot(body, 0, H + 0.1, -L / 2);
    P.tail.add(mesh(geo('box', 0.08, 0.08, o.tail || 0.45), fur2, 0, 0, -(o.tail || 0.45) / 2));
    P.tail.rotation.x = 0.5;
    P.height = H + 0.6;
    return P;
  };

  M.spider = function (o) {
    const root = new THREE.Group(); const body = new THREE.Group(); root.add(body);
    const c = M.mat(o.color), c2 = M.mat(shade(o.color, 0.6));
    const P = { root, body, kind: 'spider', legs: [] };
    body.add(mesh(geo('sph', 0.45, 8, 6), c, 0, 0.6, -0.45));
    body.add(mesh(geo('sph', 0.3, 8, 6), c2, 0, 0.55, 0.15));
    P.head = pivot(body, 0, 0.55, 0.4);
    const eye = M.mat(o.glow || 0xff2222, { emissive: o.glow || 0xaa0000 });
    for (const x of [-0.1, -0.04, 0.04, 0.1]) P.head.add(mesh(geo('box', 0.04, 0.04, 0.02), eye, x, 0.08, 0.05));
    if (o.glow) body.add(mesh(geo('oct', 0.18), M.mat(o.glow, { emissive: o.glow }), 0, 1.0, -0.5));
    for (let i = 0; i < 8; i++) {
      const side = i < 4 ? -1 : 1; const k = i % 4;
      const p = pivot(body, side * 0.22, 0.6, 0.25 - k * 0.18);
      p.rotation.y = side * (0.4 + k * 0.35) * (k < 2 ? -1 : 1) + (side < 0 ? Math.PI : 0);
      const seg = mesh(geo('box', 0.7, 0.06, 0.06), c2, -0.35, 0.1, 0); seg.rotation.z = -0.5;
      p.add(seg);
      const seg2 = mesh(geo('box', 0.06, 0.7, 0.06), c2, -0.7, -0.15, 0);
      p.add(seg2);
      P.legs.push(p);
    }
    P.height = 1.2;
    return P;
  };

  M.golem = function (o) {
    const root = new THREE.Group(); const body = new THREE.Group(); root.add(body);
    const stone = M.mat(o.color), stone2 = M.mat(shade(o.color, 0.75));
    const crys = M.mat(o.glow || 0x66ddff, { emissive: shade(o.glow || 0x66ddff, 0.6) });
    const P = { root, body, kind: 'humanoid' };
    P.legL = pivot(body, -0.35, 1.1, 0); P.legR = pivot(body, 0.35, 1.1, 0);
    for (const L of [P.legL, P.legR]) L.add(mesh(geo('box', 0.45, 1.1, 0.5), stone2, 0, -0.55, 0));
    P.torso = pivot(body, 0, 1.1, 0);
    P.torso.add(mesh(geo('box', 1.2, 1.1, 0.8), stone, 0, 0.6, 0));
    P.torso.add(mesh(geo('oct', 0.35), crys, -0.45, 1.3, -0.1));
    P.torso.add(mesh(geo('oct', 0.42), crys, 0.4, 1.35, -0.15));
    P.torso.add(mesh(geo('oct', 0.25), crys, 0, 1.2, -0.4));
    P.torso.add(mesh(geo('box', 0.3, 0.3, 0.05), crys, 0, 0.7, 0.41));
    P.head = pivot(P.torso, 0, 1.2, 0.2);
    P.head.add(mesh(geo('box', 0.5, 0.4, 0.45), stone2, 0, 0.1, 0));
    P.head.add(mesh(geo('box', 0.32, 0.07, 0.03), crys, 0, 0.12, 0.23));
    P.armL = pivot(P.torso, -0.78, 1.0, 0); P.armR = pivot(P.torso, 0.78, 1.0, 0);
    for (const Ar of [P.armL, P.armR]) {
      Ar.add(mesh(geo('box', 0.42, 1.2, 0.45), stone2, 0, -0.55, 0));
      Ar.add(mesh(geo('box', 0.55, 0.45, 0.55), stone, 0, -1.2, 0));
    }
    P.height = 2.7;
    return P;
  };

  M.wraith = function (o) {
    const root = new THREE.Group(); const body = new THREE.Group(); root.add(body);
    const ghost = M.mat(o.color || 0x8fe6ff, { emissive: 0x225566, opacity: 0.75 });
    const P = { root, body, kind: 'float' };
    body.add(mesh(geo('cone', 0.55, 1.8, 7), ghost, 0, 1.3, 0)).rotation.x = Math.PI;
    P.torso = pivot(body, 0, 1.6, 0);
    P.head = pivot(P.torso, 0, 0.55, 0);
    P.head.add(mesh(geo('sph', 0.3, 8, 6), ghost, 0, 0, 0));
    const eye = M.mat(0xffffff, { emissive: 0xaaffff });
    P.head.add(mesh(geo('box', 0.08, 0.05, 0.02), eye, -0.1, 0.02, 0.27));
    P.head.add(mesh(geo('box', 0.08, 0.05, 0.02), eye, 0.1, 0.02, 0.27));
    P.armL = pivot(P.torso, -0.45, 0.3, 0); P.armR = pivot(P.torso, 0.45, 0.3, 0);
    for (const Ar of [P.armL, P.armR]) Ar.add(mesh(geo('box', 0.14, 0.8, 0.14), ghost, 0, -0.4, 0));
    P.height = 2.4;
    return P;
  };

  M.treant = function (o) {
    const root = new THREE.Group(); const body = new THREE.Group(); root.add(body);
    const bark = M.mat(o.color || 0x4a3a2a), bark2 = M.mat(shade(o.color || 0x4a3a2a, 0.7));
    const leaf = M.mat(o.leaf || 0x4a5a22);
    const P = { root, body, kind: 'humanoid' };
    P.legL = pivot(body, -0.3, 1.0, 0); P.legR = pivot(body, 0.3, 1.0, 0);
    for (const L of [P.legL, P.legR]) L.add(mesh(geo('cyl', 0.16, 0.26, 1.0, 5), bark2, 0, -0.5, 0));
    P.torso = pivot(body, 0, 1.0, 0);
    P.torso.add(mesh(geo('cyl', 0.45, 0.55, 1.6, 6), bark, 0, 0.8, 0));
    P.torso.add(mesh(geo('ico', 0.9), leaf, 0, 2.0, -0.1));
    P.head = pivot(P.torso, 0, 1.3, 0.38);
    const eye = M.mat(0xbbff44, { emissive: 0x88cc22 });
    P.head.add(mesh(geo('box', 0.12, 0.08, 0.04), eye, -0.14, 0, 0.05));
    P.head.add(mesh(geo('box', 0.12, 0.08, 0.04), eye, 0.14, 0, 0.05));
    P.armL = pivot(P.torso, -0.55, 1.3, 0); P.armR = pivot(P.torso, 0.55, 1.3, 0);
    for (const Ar of [P.armL, P.armR]) {
      Ar.add(mesh(geo('cyl', 0.1, 0.18, 1.3, 5), bark2, 0, -0.6, 0));
      Ar.add(mesh(geo('cone', 0.2, 0.4, 4), bark2, 0, -1.35, 0)).rotation.x = Math.PI;
    }
    P.height = 3.0;
    return P;
  };

  M.elemental = function (o) {
    const root = new THREE.Group(); const body = new THREE.Group(); root.add(body);
    const c = M.mat(o.color || 0x66ddff, { emissive: shade(o.glow || o.color || 0x66ddff, 0.5) });
    const P = { root, body, kind: 'elemental', shards: [] };
    P.core = mesh(geo('oct', 0.5), c, 0, 1.5, 0); body.add(P.core);
    for (let i = 0; i < 5; i++) {
      const s = mesh(geo('oct', 0.22 + Math.random() * 0.12), c, 0, 1.5, 0);
      s.userData.a = i / 5 * Math.PI * 2; s.userData.r = 0.75; s.userData.y = (Math.random() - 0.5) * 0.8;
      body.add(s); P.shards.push(s);
    }
    P.height = 2.3;
    return P;
  };

  M.rabbit = function () {
    const root = new THREE.Group(); const body = new THREE.Group(); root.add(body);
    const f = M.mat(0xb8a890), f2 = M.mat(0xe8e0d0);
    body.add(mesh(geo('sph', 0.22, 7, 5), f, 0, 0.22, 0));
    body.add(mesh(geo('sph', 0.15, 7, 5), f, 0, 0.34, 0.18));
    body.add(mesh(geo('box', 0.05, 0.22, 0.04), f, -0.05, 0.55, 0.16));
    body.add(mesh(geo('box', 0.05, 0.22, 0.04), f, 0.05, 0.55, 0.16));
    body.add(mesh(geo('sph', 0.07, 5, 4), f2, 0, 0.25, -0.22));
    return { root, body, kind: 'hop', height: 0.6 };
  };

  M.horse = function (color) {
    const P = M.quadruped({ color: color || 0x6a4a2a, len: 1.9, h: 1.2, w: 0.6, bh: 0.65, mane: 0x2a1a10, tail: 0.7 });
    P.head.position.y += 0.35; P.head.position.z += 0.1;
    P.head.rotation.x = -0.3;
    P.body.add(mesh(geo('box', 0.65, 0.12, 0.7), M.mat(0x7a2a1a), 0, 1.5, -0.05)); // седло
    return P;
  };

  // ───── Склейка мешей группы в один (вершинные цвета) — меньше вызовов отрисовки ─────
  M.vcMat = null;
  M.bakeGroup = function (g, mat) {
    mat = mat || (M.vcMat = M.vcMat || new THREE.MeshLambertMaterial({ vertexColors: true }));
    const meshes = g.children.filter((c) => c.isMesh && !c.isInstancedMesh && !c.userData.dynamic && c.material && c.material.isMeshLambertMaterial && !c.material.transparent && !c.material.vertexColors && c.material.emissive.getHex() === 0);
    if (meshes.length < 2) return null;
    const parts = []; let total = 0;
    for (const m of meshes) {
      m.updateMatrix();
      const geo = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      geo.applyMatrix4(m.matrix);
      parts.push([geo, m.material.color]); total += geo.attributes.position.count;
    }
    const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), col = new Float32Array(total * 3);
    let o = 0;
    for (const [geo, c] of parts) {
      const n = geo.attributes.position.count;
      pos.set(geo.attributes.position.array, o * 3); nor.set(geo.attributes.normal.array, o * 3);
      for (let i = 0; i < n; i++) { col[(o + i) * 3] = c.r; col[(o + i) * 3 + 1] = c.g; col[(o + i) * 3 + 2] = c.b; }
      o += n; geo.dispose();
    }
    const bg = new THREE.BufferGeometry();
    bg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    bg.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    bg.setAttribute('color', new THREE.BufferAttribute(col, 3));
    bg.computeBoundingSphere();
    const mesh = new THREE.Mesh(bg, mat);
    for (const m of meshes) g.remove(m);
    g.add(mesh);
    return mesh;
  };
  M.bakeModel = function (root) {
    const groups = [];
    root.traverse((o) => { if (o.isGroup || o === root) groups.push(o); });
    for (const g of groups) M.bakeGroup(g);
  };

  // ───── «Жёсткая» склейка модели в один меш ─────
  // Все непрозрачные части модели (и отдельно — полупрозрачные) склеиваются в один меш с цветами вершин.
  // Узлы, которые двигает M.animate (ноги, руки, торс, голова, плащ, хвост, осколки…), становятся «костями»:
  // у каждой вершины атрибут rigI — номер кости, матрицы костей передаются uniform-массивом rigB (без текстур
  // с плавающей точкой, работает в WebGL1). Свечение частей (emissive) сохраняется атрибутом rigG.
  // Итог: 1 вызов отрисовки на модель вместо 8–12.
  const RIG_MAX = 12;
  const RIG_VS_HEAD = 'uniform mat4 rigB[' + RIG_MAX + '];\nattribute float rigI;\n';
  function rigCompile(shader) {
    shader.uniforms.rigB = this.userData.rigB;
    shader.vertexShader = RIG_VS_HEAD + 'attribute float rigG;\nvarying float vRigG;\n' + shader.vertexShader
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n\tmat4 rigM = rigB[int(rigI + 0.5)];\n\tobjectNormal = mat3(rigM) * objectNormal;\n\tvRigG = rigG;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n\ttransformed = (rigM * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = 'varying float vRigG;\n' + shader.fragmentShader
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += diffuseColor.rgb * vRigG;');
  }
  function rigDepthCompile(shader) {
    shader.uniforms.rigB = this.userData.rigB;
    shader.vertexShader = RIG_VS_HEAD + shader.vertexShader
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n\ttransformed = (rigB[int(rigI + 0.5)] * vec4(transformed, 1.0)).xyz;');
  }
  function maxc(c) { return Math.max(c.r, c.g, c.b); }
  M.RIG_MAX = RIG_MAX;
  M.rig = function (P) {
    const root = P.root;
    const bones = [];
    const addBone = (o) => { if (o && o.isObject3D && o !== root && bones.indexOf(o) < 0 && bones.length < RIG_MAX) bones.push(o); };
    addBone(P.body);
    for (const k of ['torso', 'legL', 'legR', 'armL', 'armR', 'head', 'cape', 'tail', 'core']) addBone(P[k]);
    if (P.legs) P.legs.forEach(addBone);
    if (P.shards) P.shards.forEach(addBone);
    if (P.extraBones) P.extraBones.forEach(addBone);
    root.updateMatrixWorld(true);
    const rootInv = new THREE.Matrix4().copy(root.matrixWorld).invert();
    const boneOf = (o) => { while (o && o !== root) { const i = bones.indexOf(o); if (i >= 0) return i; o = o.parent; } return -1; };
    // части по классам материала: 'o' — непрозрачные, 't<opacity>' — полупрозрачные
    const classes = {};
    const parts = [];
    root.traverse((o) => {
      if (!o.isMesh || o.isInstancedMesh || o.userData.noRig || !o.material || !o.material.isMeshLambertMaterial || o.material.vertexColors) return;
      const bi = boneOf(o);
      if (bi < 0) return;
      parts.push([o, bi]);
    });
    if (!parts.length) return [];
    const tmpM = new THREE.Matrix4();
    for (const [o, bi] of parts) {
      const mt = o.material;
      const key = mt.transparent ? 't' + mt.opacity.toFixed(2) : 'o';
      const c = classes[key] || (classes[key] = { opacity: mt.opacity, transparent: mt.transparent, list: [], n: 0 });
      tmpM.multiplyMatrices(rootInv, o.matrixWorld);
      const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
      g.applyMatrix4(tmpM);
      let col = mt.color, glow = 0;
      const e = mt.emissive, ce = maxc(e);
      if (ce > 0.004) {
        const cc = maxc(col);
        if (cc < 0.1) { col = e; glow = 1; } else glow = Math.min(1.6, ce / cc);
      }
      c.list.push([g, col, glow, bi]); c.n += g.attributes.position.count;
    }
    // матрицы связывания (поза покоя)
    const bindInv = bones.map((b) => new THREE.Matrix4().multiplyMatrices(rootInv, b.matrixWorld).invert());
    const meshes = [];
    for (const key in classes) {
      const c = classes[key];
      const pos = new Float32Array(c.n * 3), nor = new Float32Array(c.n * 3), col = new Float32Array(c.n * 3), bi = new Float32Array(c.n), gl = new Float32Array(c.n);
      let off = 0;
      for (const [g, cl, glow, b] of c.list) {
        const n = g.attributes.position.count;
        pos.set(g.attributes.position.array, off * 3); nor.set(g.attributes.normal.array, off * 3);
        for (let i = 0; i < n; i++) { const j = (off + i) * 3; col[j] = cl.r; col[j + 1] = cl.g; col[j + 2] = cl.b; bi[off + i] = b; gl[off + i] = glow; }
        off += n; g.dispose();
      }
      const bg = new THREE.BufferGeometry();
      bg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      bg.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      bg.setAttribute('color', new THREE.BufferAttribute(col, 3));
      bg.setAttribute('rigI', new THREE.BufferAttribute(bi, 1));
      bg.setAttribute('rigG', new THREE.BufferAttribute(gl, 1));
      bg.computeBoundingSphere();
      bg.boundingSphere.radius = bg.boundingSphere.radius * 1.3 + 0.3; // запас на анимацию и падение
      const rigB = { value: new Float32Array(RIG_MAX * 16) };
      for (let i = 0; i < RIG_MAX; i++) { const a = rigB.value; a[i * 16] = a[i * 16 + 5] = a[i * 16 + 10] = a[i * 16 + 15] = 1; }
      const mat = new THREE.MeshLambertMaterial({ vertexColors: true, transparent: c.transparent, opacity: c.opacity, depthWrite: !c.transparent });
      mat.userData.rigB = rigB;
      mat.onBeforeCompile = rigCompile;
      const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
      depth.userData.rigB = rigB;
      depth.onBeforeCompile = rigDepthCompile;
      mat.addEventListener('dispose', () => depth.dispose());
      const mm = new THREE.Mesh(bg, mat);
      mm.customDepthMaterial = depth;
      mm.userData.ownRig = true;
      const invRoot = new THREE.Matrix4(), bm = new THREE.Matrix4();
      mm.onBeforeRender = function () {
        invRoot.copy(root.matrixWorld).invert();
        const a = rigB.value;
        for (let i = 0; i < bones.length; i++) {
          bm.multiplyMatrices(invRoot, bones[i].matrixWorld).multiply(bindInv[i]);
          bm.toArray(a, i * 16);
        }
      };
      meshes.push(mm);
    }
    // исходные части убрать (узлы-кости остаются, меши-кости — невидимые носители трансформации)
    for (const [o] of parts) {
      if (bones.indexOf(o) >= 0) { o.visible = false; o.userData.rigHidden = true; } else if (o.parent) o.parent.remove(o);
    }
    for (const mm of meshes) root.add(mm);
    P.rigMeshes = meshes;
    return meshes;
  };

  // ───── Сборка модели по типу ─────
  M.build = function (kind, o) {
    o = o || {};
    let P;
    if (kind === 'humanoid') P = M.humanoid(o.look || o);
    else if (kind === 'wolf') P = M.quadruped({ color: o.color || 0x7a6a5a, ears: true, eye: 0xffcc44, len: 1.3, h: 0.7 });
    else if (kind === 'lynx') P = M.quadruped({ color: 0xc8a060, ears: true, eye: 0x88ff44, len: 1.1, h: 0.6, tail: 0.2 });
    else if (kind === 'boar') P = M.quadruped({ color: o.color || 0x6a4a3a, tusks: true, len: 1.2, h: 0.6, w: 0.7, bh: 0.6, mane: 0x2a1a10, tail: 0.2 });
    else if (kind === 'spider') P = M.spider(o);
    else if (kind === 'golem') P = M.golem(o);
    else if (kind === 'wraith') P = M.wraith(o);
    else if (kind === 'treant') P = M.treant(o);
    else if (kind === 'elemental') P = M.elemental(o);
    else if (kind === 'rabbit') P = M.rabbit(o);
    else if (kind === 'horse') P = M.horse(o.color);
    else P = M.humanoid(o);
    const s = o.scale || 1;
    P.body.scale.setScalar(s);
    P.height *= s;
    P.scale = s;
    M.rig(P);
    P.shadow = blobShadow(0.6 * s * (kind === 'golem' ? 1.5 : 1));
    P.root.add(P.shadow);
    SH.list.push(P);
    installHook();
    if (P.glows && V.FX && V.FX.addGlow) for (const gw of P.glows) V.FX.addGlow(P, gw.o, gw.c, gw.s);
    P.phase = Math.random() * 10;
    P.deadK = 0;
    return P;
  };

  // Внешность игрока по классу
  M.playerLook = function (cls, pal) {
    const skin = pal.skin, hair = pal.hair;
    // Страж: массивные наплечники, нагрудник, каплевидный щит, шлем с гребнем
    if (cls === 'vanguard') return { body: 0x8a92a8, body2: 0x5a6070, metal: 0xb0b6c6, skin, hair, weapon: 'sword', shield: 'kite', shieldColor: pal.cape || 0x8a1a1a, pauldrons: true, tabard: pal.cape || 0x8a1a1a, helmet: pal.helmet !== false, crest: pal.cape || 0x8a1a1a, cape: pal.cape || 0x8a1a1a, beard: pal.beard };
    // Арканист: мантия с пелериной, глубокий капюшон (по выбору), посох со светящимся навершием
    if (cls === 'arcanist') return { body: pal.cloth || 0x3a3a9a, body2: 0x2a2a6a, skin, hair, weapon: 'crownStaff', robe: true, mantle: 0x24245e, trim: 0xc8a040, hood: pal.hood ? 'deep' : false, hoodColor: 0x24245e, staffGlow: 0xff8844, beard: pal.beard };
    // Следопыт: длинный плащ, колчан со стрелами
    if (cls === 'ranger') return { body: 0x4a6a3a, body2: 0x3a3a2a, skin, hair, weapon: 'bow', quiver: 'full', hood: pal.hood, cape: 0x2a4a2a, cloak: true, beard: pal.beard };
    // Теневой клинок: капюшон, маска со светящимися глазами, обмотка на плече, два клинка, хвосты шарфа
    return { body: 0x2a2236, body2: 0x1a1622, skin, hair, weapon: 'blades', hood: 'deep', hoodColor: 0x1e1828, mask: 0x141018, glow: 0xc080ff, wrap: 0x4a3428, shoulders: false, cape: 0x3a1a4a, tails: true };
  };

  // ───── Анимация ─────
  // st: { move (0..1+), attack (0..1 прогресс удара или -1), cast (bool), dead (bool), air (bool), mounted (bool) }
  M.animate = function (P, st, dt) {
    P.phase += dt * (st.move > 0.05 ? 9 * Math.min(1.6, 0.6 + st.move) : 2);
    const ph = P.phase;
    const sw = st.move > 0.05 ? Math.sin(ph) * 0.75 * Math.min(1, st.move) : 0;
    if (st.dead) {
      P.deadK = Math.min(1, P.deadK + dt * 2.5);
    } else P.deadK = Math.max(0, P.deadK - dt * 4);
    const dk = V.smooth(P.deadK);
    if (P.kind === 'humanoid') {
      if (st.mounted) {
        P.legL.rotation.x = -1.2; P.legR.rotation.x = -1.2; P.legL.rotation.z = -0.35; P.legR.rotation.z = 0.35;
        P.body.position.y = (P.mountY || 0) + (st.move > 0.05 ? Math.abs(Math.sin(ph * 0.5)) * 0.1 : 0);
      } else {
        P.legL.rotation.z = 0; P.legR.rotation.z = 0;
        P.legL.rotation.x = st.air ? -0.6 : sw; P.legR.rotation.x = st.air ? 0.3 : -sw;
        P.body.position.y = st.move > 0.05 ? Math.abs(Math.cos(ph)) * 0.08 * P.scale : Math.sin(ph * 0.5) * 0.015;
      }
      let ar = -sw * 0.8, al = sw * 0.8;
      if (st.cast) { ar = -1.3 + Math.sin(ph * 2) * 0.08; al = -1.3 - Math.sin(ph * 2) * 0.08; }
      if (st.attack >= 0) {
        const a = st.attack; // 0..1
        ar = a < 0.35 ? V.lerp(0, -2.6, a / 0.35) : V.lerp(-2.6, 0.3, Math.min(1, (a - 0.35) / 0.4));
        if (st.dual) al = a < 0.5 ? V.lerp(0, -2.2, a / 0.5) : V.lerp(-2.2, 0.3, Math.min(1, (a - 0.5) / 0.4));
        if (st.bow) { al = -1.5; ar = -1.5 + (a < 0.6 ? -0.2 : 0); }
      }
      P.armR.rotation.x = ar; P.armL.rotation.x = al;
      if (P.cape) P.cape.rotation.x = 0.1 + Math.min(0.7, st.move * 0.5) + Math.sin(ph * 0.7) * 0.05;
      P.torso.rotation.x = (P.hunch || 0);
    } else if (P.kind === 'quad') {
      const s4 = st.move > 0.05 ? Math.sin(ph) * 0.8 : 0;
      P.legs[0].rotation.x = s4; P.legs[3].rotation.x = s4; P.legs[1].rotation.x = -s4; P.legs[2].rotation.x = -s4;
      P.body.position.y = st.move > 0.05 ? Math.abs(Math.cos(ph)) * 0.06 : 0;
      P.head.rotation.x = st.attack >= 0 ? -Math.sin(st.attack * Math.PI) * 0.6 : (P.head.userData.baseX || 0);
      P.tail.rotation.y = Math.sin(ph * 1.3) * 0.4;
    } else if (P.kind === 'spider') {
      for (let i = 0; i < P.legs.length; i++) P.legs[i].rotation.x = st.move > 0.05 ? Math.sin(ph + i * 1.3) * 0.35 : 0;
      P.head.rotation.x = st.attack >= 0 ? -Math.sin(st.attack * Math.PI) * 0.5 : 0;
    } else if (P.kind === 'float') {
      P.body.position.y = Math.sin(ph * 0.6) * 0.15 + 0.2;
      let ar = -0.3, al = -0.3;
      if (st.cast) { ar = -1.4; al = -1.4; }
      if (st.attack >= 0) ar = -Math.sin(st.attack * Math.PI) * 2;
      P.armR.rotation.x = ar; P.armL.rotation.x = al;
    } else if (P.kind === 'elemental') {
      P.core.rotation.y += dt * 1.5; P.core.position.y = 1.5 + Math.sin(ph * 0.5) * 0.15;
      for (const s of P.shards) {
        s.userData.a += dt * (st.cast ? 4 : 1.4);
        s.position.set(Math.cos(s.userData.a) * s.userData.r, 1.5 + s.userData.y + Math.sin(ph * 0.5 + s.userData.a) * 0.15, Math.sin(s.userData.a) * s.userData.r);
        s.rotation.x += dt * 2;
      }
    } else if (P.kind === 'hop') {
      P.body.position.y = st.move > 0.05 ? Math.abs(Math.sin(ph * 0.8)) * 0.25 : 0;
    }
    // смерть: заваливается набок
    P.body.rotation.z = dk * 1.45;
    if (dk > 0) P.body.position.y = -dk * 0.25 * P.scale;
    if (P.shadow) P.shadow.visible = dk < 0.9;
  };
})(window.V);
