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

  // Тень-«пятно» под юнитом
  let blobTex = null;
  function blobShadow(r) {
    if (!blobTex) {
      const c = document.createElement('canvas'); c.width = c.height = 64;
      const g = c.getContext('2d');
      const grd = g.createRadialGradient(32, 32, 4, 32, 32, 32);
      grd.addColorStop(0, 'rgba(0,0,0,0.55)'); grd.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
      blobTex = new THREE.CanvasTexture(c);
    }
    const m = new THREE.Mesh(new THREE.PlaneGeometry(r * 2.4, r * 2.4), new THREE.MeshBasicMaterial({ map: blobTex, transparent: true, depthWrite: false }));
    m.rotation.x = -Math.PI / 2; m.position.y = 0.05; m.renderOrder = 1;
    return m;
  }

  // ───── Оружие ─────
  function weapon(type, glow) {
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
      g.add(mesh(geo('cyl', 0.04, 0.05, 1.7, 5), wood, 0, -0.55, 0));
      g.add(mesh(geo('oct', 0.14), M.mat(glow || 0x88ccff, { emissive: glow || 0x2266aa }), 0, -1.45, 0));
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
    if (look.shoulders) {
      P.torso.add(mesh(geo('box', 0.3, 0.16, 0.42), M.mat(look.metal || 0x9a9aa8), -0.4, 0.72, 0));
      P.torso.add(mesh(geo('box', 0.3, 0.16, 0.42), M.mat(look.metal || 0x9a9aa8), 0.4, 0.72, 0));
    }
    // голова
    P.head = pivot(P.torso, 0, 0.8, 0);
    P.head.add(mesh(geo('box', 0.36, 0.4, 0.36), skin, 0, 0.2, 0));
    P.head.add(mesh(geo('box', 0.38, 0.14, 0.38), hair, 0, 0.38, -0.01));
    P.head.add(mesh(geo('box', 0.38, 0.3, 0.08), hair, 0, 0.24, -0.17));
    const eyeM = look.glow ? M.mat(look.glow, { emissive: look.glow }) : M.mat(0x1a1a1a);
    P.head.add(mesh(geo('box', 0.07, 0.05, 0.02), eyeM, -0.08, 0.23, 0.185));
    P.head.add(mesh(geo('box', 0.07, 0.05, 0.02), eyeM, 0.08, 0.23, 0.185));
    if (look.hood) {
      P.head.add(mesh(geo('cone', 0.3, 0.6, 6), cloth, 0, 0.45, -0.04));
      P.head.add(mesh(geo('box', 0.42, 0.42, 0.06), cloth, 0, 0.22, -0.2));
    }
    if (look.helmet) {
      P.head.add(mesh(geo('box', 0.42, 0.2, 0.42), M.mat(look.metal || 0x8a8a96), 0, 0.42, 0));
      P.head.add(mesh(geo('box', 0.06, 0.22, 0.06), M.mat(look.metal || 0x8a8a96), 0, 0.28, 0.2));
    }
    if (look.beard) P.head.add(mesh(geo('box', 0.3, 0.18, 0.06), hair, 0, 0.05, 0.19));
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
    if (w === 'staff') { const wp = weapon('staff', look.staffGlow); wp.position.y = 0.6; P.handR.add(wp); }
    if (w === 'bow') { const wp = weapon('bow'); wp.position.y = 0.3; P.handL.add(wp); }
    if (w === 'daggers') {
      const a = weapon('dagger'); a.rotation.x = Math.PI / 2; P.handR.add(a);
      const b = weapon('dagger'); b.rotation.x = Math.PI / 2; P.handL.add(b);
    }
    if (look.shield) { const s = weapon('shield'); s.position.set(-0.12, 0.25, 0.05); P.armL.add(s); }
    if (look.quiver) P.torso.add(mesh(geo('cyl', 0.1, 0.1, 0.7, 6), M.mat(0x6a4a2a), 0.15, 0.45, -0.25));
    if (look.cape) {
      P.cape = pivot(P.torso, 0, 0.72, -0.19);
      P.cape.add(mesh(geo('box', 0.6, 1.2, 0.04), M.mat(look.cape), 0, -0.6, 0));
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
    M.bakeModel(P.root);
    const s = o.scale || 1;
    P.body.scale.setScalar(s);
    P.height *= s;
    P.scale = s;
    P.shadow = blobShadow(0.6 * s * (kind === 'golem' ? 1.5 : 1));
    P.root.add(P.shadow);
    P.phase = Math.random() * 10;
    P.deadK = 0;
    return P;
  };

  // Внешность игрока по классу
  M.playerLook = function (cls, pal) {
    const skin = pal.skin, hair = pal.hair;
    if (cls === 'vanguard') return { body: 0x8a92a8, body2: 0x5a6070, metal: 0xb0b6c6, skin, hair, weapon: 'sword', shield: true, shoulders: true, helmet: pal.helmet !== false, cape: pal.cape || 0x8a1a1a, beard: pal.beard };
    if (cls === 'arcanist') return { body: pal.cloth || 0x3a3a9a, body2: 0x2a2a6a, skin, hair, weapon: 'staff', robe: true, hood: pal.hood, staffGlow: 0xff8844, beard: pal.beard };
    if (cls === 'ranger') return { body: 0x4a6a3a, body2: 0x3a3a2a, skin, hair, weapon: 'bow', quiver: true, hood: pal.hood, cape: 0x2a4a2a, beard: pal.beard };
    return { body: 0x2a2236, body2: 0x1a1622, skin, hair, weapon: 'daggers', hood: true, shoulders: false, cape: 0x3a1a4a };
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
