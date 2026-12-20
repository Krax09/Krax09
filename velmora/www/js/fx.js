// Вельмора — визуальные эффекты: снаряды, вспышки, кольца, телеграфы атак, круг выбора цели.
'use strict';
(function (V) {
  const FX = {};
  V.FX = FX;
  let scene = null;
  const parts = [], effects = [], projs = [];
  const tmp = new THREE.Vector3();

  FX.init = function (sc) {
    scene = sc;
    // круг выделения цели
    const sel = new THREE.Mesh(new THREE.RingGeometry(0.9, 1.1, 32), new THREE.MeshBasicMaterial({ color: 0xff3322, transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide }));
    sel.rotation.x = -Math.PI / 2; sel.visible = false; sel.renderOrder = 2;
    scene.add(sel); FX.sel = sel;
  };

  function chestPos(u, out) {
    out = out || new THREE.Vector3();
    out.copy(u.pos); out.y += (u.P ? u.P.height * 0.6 : 1.2);
    return out;
  }
  FX.chestPos = chestPos;

  // ── частицы ──
  FX.burst = function (pos, color, size, n) {
    size = size || 1; n = n || Math.round(8 + size * 4);
    const m = V.Models.mat(color, { basic: true });
    for (let i = 0; i < n; i++) {
      const p = new THREE.Mesh(V.Models.geo('oct', 0.12 * size), m);
      p.position.copy(pos); if (pos.y === undefined || pos.isUnit) p.position.y += 1;
      p.position.y += 0.8;
      const v = new THREE.Vector3(V.rand(-1, 1), V.rand(0.2, 1.4), V.rand(-1, 1)).normalize().multiplyScalar(V.rand(2, 6) * size);
      scene.add(p);
      parts.push({ m: p, v, life: V.rand(0.35, 0.7), t: 0, g: 6 });
    }
  };
  FX.hit = function (u, color) { FX.burst(new THREE.Vector3(u.pos.x, u.pos.y, u.pos.z), color || 0xffffff, 0.6, 6); };

  // ── расширяющееся кольцо ──
  FX.ring = function (pos, color, radius) {
    const mt = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide });
    const m = new THREE.Mesh(new THREE.RingGeometry(0.85, 1, 40), mt);
    m.rotation.x = -Math.PI / 2; m.position.set(pos.x, pos.y + 0.3, pos.z);
    scene.add(m);
    effects.push({ m, t: 0, life: 0.45, upd: (e, k) => { const s = V.lerp(0.5, radius, V.smooth(k)); e.m.scale.set(s, s, s); mt.opacity = 0.8 * (1 - k); } });
  };

  // ── дуга удара ──
  FX.slash = function (u, color) {
    const mt = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide });
    const m = new THREE.Mesh(new THREE.RingGeometry(1.2, 1.9, 16, 1, -0.9, 1.8), mt);
    m.rotation.x = -Math.PI / 2;
    m.position.set(u.pos.x, u.pos.y + 1.2, u.pos.z);
    m.rotation.z = u.yaw + Math.PI / 2;
    scene.add(m);
    effects.push({ m, t: 0, life: 0.22, upd: (e, k) => { mt.opacity = 0.8 * (1 - k); e.m.scale.setScalar(1 + k * 0.4); } });
  };

  // ── луч ──
  FX.beam = function (a, b, color) {
    const pa = chestPos(a), pb = chestPos(b);
    const len = pa.distanceTo(pb);
    const mt = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, depthWrite: false });
    const m = new THREE.Mesh(V.Models.geo('box', 0.18, 0.18, 1), mt);
    m.position.copy(pa).lerp(pb, 0.5); m.scale.z = len; m.lookAt(pb);
    scene.add(m);
    effects.push({ m, t: 0, life: 0.3, upd: (e, k) => { mt.opacity = 0.85 * (1 - k); } });
  };

  // ── метеор ──
  FX.meteor = function (pos) {
    const m = new THREE.Mesh(V.Models.geo('ico', 1.2), V.Models.mat(0xff6a1a, { emissive: 0xff3300 }));
    scene.add(m);
    const from = new THREE.Vector3(pos.x - 12, pos.y + 30, pos.z - 6);
    effects.push({ m, t: 0, life: 1.2, upd: (e, k) => { e.m.position.copy(from).lerp(pos, k * k); e.m.rotation.x += 0.2; if (Math.random() < 0.5) FX.burst(e.m.position.clone().setY(e.m.position.y - 1), 0xffaa33, 0.5, 1); } });
  };

  // ── дождь стрел ──
  FX.arrowRain = function (pos, r) {
    const mt = V.Models.mat(0xfff2b0, { basic: true });
    for (let i = 0; i < 14; i++) {
      const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * r;
      const x = pos.x + Math.cos(a) * d, z = pos.z + Math.sin(a) * d, gy = V.World.height(x, z);
      const m = new THREE.Mesh(V.Models.geo('box', 0.05, 1.2, 0.05), mt);
      scene.add(m);
      const delay = Math.random() * 0.25;
      effects.push({ m, t: -delay, life: 0.35, upd: (e, k) => { e.m.position.set(x, gy + V.lerp(14, 0.4, k), z); } });
    }
  };

  // ── луч света при повышении уровня ──
  FX.levelUp = function (u) {
    const mt = new THREE.MeshBasicMaterial({ color: 0xffe680, transparent: true, opacity: 0.6, depthWrite: false });
    const m = new THREE.Mesh(V.Models.geo('cyl', 1.4, 1.4, 12, 16), mt);
    scene.add(m);
    effects.push({ m, t: 0, life: 1.6, upd: (e, k) => { e.m.position.set(u.pos.x, u.pos.y + 6, u.pos.z); mt.opacity = 0.6 * (1 - k); e.m.scale.set(1 + k, 1, 1 + k); } });
    FX.ring(u.pos, 0xffe680, 6);
  };

  // ── снаряд (самонаводящийся) ──
  FX.projectile = function (src, tgt, color, speed, onHit, kind) {
    let m;
    if (kind === 'arrow') m = new THREE.Mesh(V.Models.geo('box', 0.06, 0.06, 0.9), V.Models.mat(color, { basic: true }));
    else m = new THREE.Mesh(V.Models.geo('ico', kind === 'fire' ? 0.35 : 0.28), V.Models.mat(color, { basic: true }));
    m.position.copy(chestPos(src));
    scene.add(m);
    projs.push({ m, tgt, speed, onHit, kind, color, t: 0 });
  };

  // ── телеграф атаки на земле ──
  FX.telegraph = function (o) {
    const grp = new THREE.Group();
    const col = o.color || 0xff3322;
    const mtFill = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.35, depthWrite: false, depthTest: false, side: THREE.DoubleSide });
    const mtEdge = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.85, depthWrite: false, depthTest: false, side: THREE.DoubleSide });
    let fill, edge;
    if (o.cone) {
      const a0 = -o.cone / 2;
      edge = new THREE.Mesh(new THREE.RingGeometry(o.radius * 0.97, o.radius, 32, 1, a0, o.cone), mtEdge);
      fill = new THREE.Mesh(new THREE.CircleGeometry(o.radius, 32, a0, o.cone), mtFill);
      const back = new THREE.Mesh(new THREE.CircleGeometry(o.radius, 32, a0, o.cone), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.12, depthWrite: false, depthTest: false, side: THREE.DoubleSide }));
      grp.add(back);
    } else {
      edge = new THREE.Mesh(new THREE.RingGeometry(o.radius * 0.94, o.radius, 48), mtEdge);
      fill = new THREE.Mesh(new THREE.CircleGeometry(o.radius, 40), mtFill);
    }
    grp.add(edge); grp.add(fill);
    grp.children.forEach((c) => { c.rotation.x = -Math.PI / 2; c.renderOrder = 3; });
    if (o.cone) grp.children.forEach((c) => { c.rotation.z = Math.PI / 2 - o.yaw; });
    scene.add(grp);
    const ob = { grp, fill, o, t: 0 };
    const place = () => {
      const p = o.follow && o.owner ? o.owner.pos : o.at;
      grp.position.set(p.x, V.World.height(p.x, p.z) + 0.15, p.z);
    };
    place();
    effects.push({ m: grp, t: 0, life: o.time, keep: true, upd: (e, k) => { place(); fill.scale.setScalar(Math.max(0.01, k)); mtEdge.opacity = 0.6 + Math.sin(k * 30) * 0.25; }, done: () => { scene.remove(grp); } });
    return ob;
  };

  FX.update = function (dt) {
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i]; p.t += dt;
      p.v.y -= p.g * dt; p.m.position.addScaledVector(p.v, dt);
      const k = p.t / p.life;
      p.m.scale.setScalar(Math.max(0.01, 1 - k));
      if (k >= 1) { scene.remove(p.m); parts.splice(i, 1); }
    }
    for (let i = effects.length - 1; i >= 0; i--) {
      const e = effects[i]; e.t += dt;
      if (e.t < 0) { e.m.visible = false; continue; }
      e.m.visible = true;
      const k = Math.min(1, e.t / e.life);
      e.upd(e, k);
      if (e.t >= e.life) {
        if (e.done) e.done(); else scene.remove(e.m);
        if (e.m.material && e.m.material !== V.Models.mat(0xfff2b0, { basic: true }) && !e.m.material.isShared) { /* общий материал не удаляем */ }
        effects.splice(i, 1);
      }
    }
    for (let i = projs.length - 1; i >= 0; i--) {
      const p = projs[i]; p.t += dt;
      const target = chestPos(p.tgt, tmp);
      const d = p.m.position.distanceTo(target);
      const step = p.speed * dt;
      if (d <= step || p.t > 4) {
        scene.remove(p.m); projs.splice(i, 1);
        if (!p.tgt.dead && p.onHit) p.onHit();
        if (p.kind !== 'arrow') FX.burst(target.clone().setY(target.y - 0.8), p.color, 0.5, 5);
        continue;
      }
      p.m.lookAt(target);
      p.m.position.addScaledVector(target.sub(p.m.position).normalize(), step);
    }
  };

  FX.clear = function () {
    for (const p of parts) scene.remove(p.m); parts.length = 0;
    for (const e of effects) { if (e.done) e.done(); else scene.remove(e.m); } effects.length = 0;
    for (const p of projs) scene.remove(p.m); projs.length = 0;
  };
})(window.V);
