// Вельмора — интерфейс: HUD, панели, таблички над головами, всплывающий урон, окна.
'use strict';
(function (V) {
  const UI = {};
  V.UI = UI;
  const $ = (id) => document.getElementById(id);
  const tmpV = new THREE.Vector3();
  let plates = [], fcts = [], logTimer = 0, mmTimer = 0, trackerDirty = true, winName = null, winArg = null, lastFrame = {};

  UI.init = function () {
    UI.resize();
    window.addEventListener('resize', UI.resize);
    // делегирование кликов в окнах
    document.body.addEventListener('click', onAct);
    buildActionBar();
  };
  // Базовый размер шрифта (rem) от размера экрана; настройка «Масштаб интерфейса» умножает его.
  UI.resize = function () {
    const h = window.innerHeight, w = window.innerWidth;
    const sc = V.clamp(+V.settings.uiScale || 1, 0.7, 1.5);
    const base = V.clamp(Math.min(h / 34, w / 62), 11, 22);
    // уменьшение — не мельче 10 px; увеличение ограничено размером экрана, чтобы HUD помещался без наложений
    const fs = sc <= 1 ? Math.max(10, base * sc) : Math.max(base, Math.min(base * sc, h / 27, w / 54));
    document.documentElement.style.fontSize = fs.toFixed(2) + 'px';
    UI.hideTip();
    trackerDirty = true;
  };
  // отступы безопасной зоны (вырезы экрана) в пикселях
  UI.safe = function () {
    const r = $('saprobe').getBoundingClientRect();
    return { l: r.left, t: r.top, r: window.innerWidth - r.right, b: window.innerHeight - r.bottom };
  };

  function onAct(e) {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const act = el.dataset.act, arg = el.dataset.arg, arg2 = el.dataset.arg2;
    V.Audio.init(); V.Audio.sfx('click');
    const G = V.Game;
    switch (act) {
      case 'close': UI.closeWin(); break;
      case 'win': UI.openWin(arg); break;
      case 'npc-quest': UI.openWin('quest', { npc: winArg && winArg.npc, qid: arg }); break;
      case 'npc-back': UI.openWin('dialog', { npc: winArg.npc }); break;
      case 'q-accept': G.acceptQuest(arg); UI.openWin('dialog', { npc: winArg.npc }); break;
      case 'q-complete': {
        const prev = G.rewardPreview(arg);
        if (prev.choice.length && UI.choiceIdx == null) { UI.error('Выберите награду'); break; }
        if (G.completeQuest(arg, UI.choiceIdx)) UI.openWin('dialog', { npc: winArg.npc });
        break;
      }
      case 'q-choice': UI.choiceIdx = +arg; renderWin(); break;
      case 'q-select': winArg = { sel: arg }; renderWin(); break;
      case 'q-abandon': G.abandonQuest(arg); winArg = {}; renderWin(); break;
      case 'service': UI.openWin(arg, { npc: winArg.npc }); break;
      case 'item': UI.itemPopup(arg2 === 'gear' ? { gear: arg } : { bag: +arg }); break;
      case 'ipop-close': UI.closeItemPop(); break;
      case 'i-equip': G.equip(+arg); UI.closeItemPop(); renderWin(); break;
      case 'i-unequip': G.unequip(arg); UI.closeItemPop(); renderWin(); break;
      case 'i-use': G.useItem(+arg); UI.closeItemPop(); renderWin(); break;
      case 'i-sell': G.sellItem(+arg); UI.closeItemPop(); renderWin(); break;
      case 'i-destroy': G.destroyItem(+arg); UI.closeItemPop(); renderWin(); break;
      case 'buy': G.buy(arg); renderWin(); break;
      case 'sell-junk': G.sellJunk(); renderWin(); break;
      case 'craft': G.craft(arg); renderWin(); break;
      case 'tal-pick': G.pickTalent(+arg, +arg2); renderWin(); break;
      case 'tal-reset': G.resetTalents(); renderWin(); break;
      case 'buy-mount': G.buyMount(); renderWin(); break;
      case 'tab': winArg = Object.assign({}, winArg, { tab: arg }); renderWin(); break;
      case 'menu-resume': UI.closeWin(); break;
      case 'menu-save': G.save(true); break;
      case 'menu-exit': G.save(false); UI.closeWin(); G.toMainMenu(); break;
      case 'set': G.setSetting(arg, arg2); if (arg === 'uiScale') UI.resize(); renderWin(); break;
      case 'tut-skip': tutEnd(true); break;
      case 'tut-restart': UI.restartTutorial(); renderWin(); break;
      case 'q-map': UI.openWin('map', { q: arg }); break;
      case 'q-back': UI.openWin('quests', { sel: arg }); break;
      case 'reset-save': if (el.dataset.confirm === '1') { G.wipeSave(); UI.closeWin(); G.toMainMenu(); } else { el.dataset.confirm = '1'; el.textContent = 'Точно? Нажмите ещё раз'; } break;
      case 'respawn': G.respawn(); break;
      case 'track': UI.openWin('quests', { sel: arg }); break;
      default: if (G.onUIAct) G.onUIAct(act, arg, el);
    }
  }

  // ───────────── Экраны ─────────────
  UI.showScreen = function (name) {
    for (const s of ['menu', 'create', 'hud']) $(s).classList.toggle('hidden', s !== name);
    UI.hideTip();
    if (name !== 'hud') UI.closeWin();
  };

  // ───────────── Панель способностей ─────────────
  const AB_SLOTS = 8;
  function buildActionBar() {
    const bar = $('abar');
    bar.innerHTML = '';
    for (let i = 0; i < AB_SLOTS; i++) {
      const b = document.createElement('div');
      b.className = 'ab'; b.dataset.slot = i; b._id = '#';
      b.innerHTML = '<span class="ic"></span><div class="cd"></div><span class="cdt"></span><span class="key">' + (i + 1) + '</span>';
      bar.appendChild(b);
    }
  }
  UI.abButtons = () => Array.from(document.querySelectorAll('#abar .ab'));

  // ───────────── Сообщения ─────────────
  UI.log = function (msg, cls) {
    const el = document.createElement('div');
    el.className = 'logline ' + (cls || '');
    el.innerHTML = msg;
    const L = $('log'); L.appendChild(el);
    const maxLines = window.innerHeight < 420 ? 4 : 6;
    while (L.children.length > maxLines) L.removeChild(L.firstChild);
    setTimeout(() => el.classList.add('fade'), 7000);
    setTimeout(() => el.remove(), 8500);
  };
  let errT = 0;
  UI.error = function (msg) {
    if (!msg) return;
    const el = $('err'); el.textContent = msg; el.classList.add('show');
    clearTimeout(errT); errT = setTimeout(() => el.classList.remove('show'), 1400);
    V.Audio.sfx('error');
  };
  let alertT = 0;
  UI.alert = function (msg) {
    const el = $('alert'); el.textContent = msg; el.classList.add('show');
    clearTimeout(alertT); alertT = setTimeout(() => el.classList.remove('show'), 4000);
    V.Audio.sfx('alert');
  };
  let toastQ = [], toastBusy = false;
  UI.toast = function (html, cls) {
    toastQ.push([html, cls]); if (!toastBusy) nextToast();
  };
  function nextToast() {
    const t = toastQ.shift(); if (!t) { toastBusy = false; return; }
    toastBusy = true;
    const el = $('toast'); el.innerHTML = t[0]; el.className = 'show ' + (t[1] || '');
    setTimeout(() => { el.className = ''; setTimeout(nextToast, 250); }, 2400);
  }
  UI.zoneToast = function (name, sub) {
    const el = $('zonetoast'); el.innerHTML = '<div>' + V.esc(name) + '</div>' + (sub ? '<small>' + V.esc(sub) + '</small>' : '');
    el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
  };
  UI.damageFlash = function () {
    const el = $('dmgflash'); el.classList.remove('on'); void el.offsetWidth; el.classList.add('on');
  };
  UI.levelUp = function (L, unlocks) {
    const el = $('levelup');
    el.innerHTML = '<div class="lv">Уровень ' + L + '!</div>' + unlocks.map((u) => '<div class="lu">' + u + '</div>').join('');
    el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
  };

  // ───────────── Всплывающий урон ─────────────
  UI.fct = function (u, text, kind, school) {
    if (fcts.length > 40) { const o = fcts.shift(); o.el.remove(); }
    const el = document.createElement('div');
    el.className = 'fct ' + kind + (school ? ' s-' + school : '');
    el.textContent = text;
    $('fctlayer').appendChild(el);
    fcts.push({ el, pos: new THREE.Vector3(u.pos.x + V.rand(-0.5, 0.5), u.pos.y + (u.P ? u.P.height : 2) + 0.3, u.pos.z + V.rand(-0.5, 0.5)), t: 0, kind });
  };
  function updateFct(dt, cam) {
    const w = window.innerWidth, h = window.innerHeight;
    for (let i = fcts.length - 1; i >= 0; i--) {
      const f = fcts[i]; f.t += dt;
      const life = f.kind === 'crit' ? 1.5 : 1.1;
      if (f.t >= life) { f.el.remove(); fcts.splice(i, 1); continue; }
      tmpV.copy(f.pos); tmpV.y += f.t * 1.6;
      tmpV.project(cam);
      if (tmpV.z > 1) { f.el.style.display = 'none'; continue; }
      f.el.style.display = '';
      const x = (tmpV.x * 0.5 + 0.5) * w, y = (-tmpV.y * 0.5 + 0.5) * h;
      const sc = f.kind === 'crit' ? (f.t < 0.15 ? 1.6 - f.t * 2 : 1.3) : 1;
      f.el.style.transform = `translate(${x | 0}px,${y | 0}px) translate(-50%,-50%) scale(${sc})`;
      f.el.style.opacity = f.t > life * 0.6 ? (1 - (f.t - life * 0.6) / (life * 0.4)) : 1;
    }
  }

  // ───────────── Таблички над головами ─────────────
  function plateFor(i) {
    if (!plates[i]) {
      const el = document.createElement('div'); el.className = 'plate';
      el.innerHTML = '<div class="pq"></div><div class="pn"></div><div class="ph"><i></i></div><div class="pc"><i></i></div>';
      $('plates').appendChild(el);
      plates[i] = { el, q: el.children[0], n: el.children[1], h: el.children[2], hf: el.children[2].firstChild, c: el.children[3], cf: el.children[3].firstChild, cache: {} };
    }
    return plates[i];
  }
  function setIf(p, key, val, fn) { if (p.cache[key] !== val) { p.cache[key] = val; fn(val); } }
  function updatePlates(cam, player) {
    const w = window.innerWidth, h = window.innerHeight;
    let n = 0;
    const tgt = player.target;
    for (const u of V.units) {
      if (u === player || !u.root) continue;
      const d = V.d2(u.pos, player.pos);
      const isNpc = u.kind === 'npc';
      if (d > (isNpc ? 55 : 42) && (u !== tgt || d > 70)) continue;
      if (u.dead && u !== tgt) continue;
      tmpV.set(u.pos.x, u.pos.y + (u.P ? u.P.height : 2) + 0.35, u.pos.z);
      tmpV.project(cam);
      if (tmpV.z > 1 || tmpV.x < -1.2 || tmpV.x > 1.2 || tmpV.y < -1.2 || tmpV.y > 1.2) continue;
      const p = plateFor(n++);
      p.el.style.display = '';
      const x = (tmpV.x * 0.5 + 0.5) * w, y = (-tmpV.y * 0.5 + 0.5) * h;
      p.el.style.transform = `translate(${x | 0}px,${y | 0}px) translate(-50%,-100%)`;
      // цвет и имя
      let cls = 'f-' + (u.kind === 'pet' ? 'friendly' : u.faction);
      if (u.kind === 'mob' && u.faction === 'neutral' && u.ai.state === 'combat') cls = 'f-hostile';
      if (u.kind === 'mob' && u.ai.state === 'combat' && !u.tagged && u.target !== player && u.target !== player.pet) cls += ' tapped';
      setIf(p, 'cls', cls + (u === tgt ? ' sel' : '') + (u.dead ? ' dead' : ''), (v) => { p.el.className = 'plate ' + v; });
      const nm = (u.elite || u.boss ? '◆ ' : '') + u.name + (u.kind === 'mob' ? ' <b>' + u.level + '</b>' : '') + (isNpc && u.title ? '<small>' + u.title + '</small>' : '');
      setIf(p, 'n', nm, (v) => { p.n.innerHTML = v; });
      // квест-маркер
      let qm = '';
      if (isNpc) {
        const s = V.Game.npcMarker(u.npcId);
        qm = s === 'ready' ? '<span class="qr">?</span>' : s === 'available' ? '<span class="qa">!</span>' : s === 'active' ? '<span class="qp">?</span>' : '';
      }
      setIf(p, 'q', qm, (v) => { p.q.innerHTML = v; });
      // полоса здоровья
      const showHp = !isNpc && (u === tgt || (u.kind === 'mob' && u.ai.state === 'combat') || u.kind === 'pet' || u.hp < u.maxHp);
      setIf(p, 'sh', showHp, (v) => { p.h.style.display = v ? '' : 'none'; });
      if (showHp) setIf(p, 'hp', Math.round(u.hp / u.maxHp * 100), (v) => { p.hf.style.width = v + '%'; });
      const showCast = !!u.cast && !isNpc;
      setIf(p, 'sc', showCast, (v) => { p.c.style.display = v ? '' : 'none'; });
      if (showCast) p.cf.style.width = Math.round(V.clamp((V.T - u.cast.start) / u.cast.total, 0, 1) * 100) + '%';
    }
    for (let i = n; i < plates.length; i++) if (plates[i].el.style.display !== 'none') plates[i].el.style.display = 'none';
  }

  // ───────────── Рамки игрока и цели ─────────────
  function bar(el, cur, max, text) {
    const pct = max > 0 ? V.clamp(cur / max * 100, 0, 100) : 0;
    const k = Math.round(pct * 2) / 2;
    if (el._k !== k) { el._k = k; el.firstElementChild.style.width = k + '%'; }
    if (text !== undefined && el._t !== text) { el._t = text; el.lastElementChild.textContent = text; }
  }
  function auraIcons(el, list) {
    const key = list.map((a) => a.id + Math.ceil(a.end - V.T)).join(',');
    if (el._k === key) return;
    el._k = key;
    el.innerHTML = list.slice(0, 8).map((a) => `<div class="aura ${a.debuff ? 'debuff' : ''}">${a.icon || '✦'}<span>${Math.max(0, Math.ceil(a.end - V.T))}</span></div>`).join('');
  }
  function updateFrames(p) {
    const cls = V.CLASSES[p.cls];
    bar($('php'), p.hp, p.maxHp, Math.round(p.hp) + ' / ' + p.maxHp);
    bar($('pres'), p.res, p.resMax, Math.round(p.res) + ' / ' + p.resMax);
    if (lastFrame.lvl !== p.level || lastFrame.name !== p.name) {
      lastFrame.lvl = p.level; lastFrame.name = p.name;
      $('pname').textContent = p.name; $('plvl').textContent = p.level; $('pico').textContent = cls.icon;
      $('pres').firstElementChild.style.background = cls.resColor;
    }
    const cb = $('pcombo');
    if (cls.combo) { cb.style.display = ''; const k = 'c' + p.combo; if (cb._k !== k) { cb._k = k; cb.innerHTML = [0, 1, 2, 3, 4].map((i) => '<i class="' + (i < p.combo ? 'on' : '') + '"></i>').join(''); } } else cb.style.display = 'none';
    $('pframe').classList.toggle('incombat', p.inCombat);
    auraIcons($('pbuffs'), p.auras.filter((a) => !a.hidden));
    // питомец
    const pf = $('petframe');
    if (p.pet) { pf.style.display = ''; bar($('pethp'), p.pet.dead ? 0 : p.pet.hp, p.pet.maxHp, p.pet.dead ? 'погибла' : Math.round(p.pet.hp) + ''); } else pf.style.display = 'none';
    // цель
    const t = p.target, tf = $('tframe');
    if (!t) { if (!tf.classList.contains('hidden')) tf.classList.add('hidden'); }
    else {
      tf.classList.remove('hidden');
      const nm = (t.elite || t.boss ? '◆ ' : '') + t.name;
      if (tf._n !== nm + t.level) {
        tf._n = nm + t.level;
        $('tname').textContent = nm;
        $('tlvl').textContent = t.kind === 'npc' ? '' : (t.boss ? '💀' : t.level);
        $('ttag').textContent = t.boss ? 'Босс' : t.rare ? 'Редкий элитный' : t.elite ? 'Элитный' : t.kind === 'npc' ? (t.title || '') : '';
      }
      let fc = t.kind === 'npc' || t.kind === 'pet' ? 'friendly' : t.faction;
      if (t.faction === 'neutral' && t.ai && t.ai.state === 'combat') fc = 'hostile';
      tf.className = 'frame f-' + fc + (t.dead ? ' dead' : '');
      const diff = t.level - p.level;
      $('tlvl').className = t.kind === 'npc' ? '' : diff >= 3 ? 'lv-red' : diff >= 1 ? 'lv-orange' : diff >= -2 ? 'lv-yellow' : diff >= -4 ? 'lv-green' : 'lv-grey';
      bar($('thp'), t.hp, t.maxHp, t.dead ? 'Мёртв' : t.kind === 'npc' ? '' : Math.round(t.hp / t.maxHp * 100) + '%');
      const tc = $('tcast');
      if (t.cast) { tc.style.display = ''; bar(tc, V.T - t.cast.start, t.cast.total, t.cast.ab.name); tc.classList.toggle('nonint', t.cast.ab.interruptible === false); } else tc.style.display = 'none';
      auraIcons($('tdebuffs'), t.auras.filter((a) => !a.hidden));
    }
    // свой каст
    const c = p.cast, cb2 = $('castbar');
    if (c) {
      cb2.classList.remove('hidden');
      const k = c.channel ? 1 - (V.T - c.start) / c.total : (V.T - c.start) / c.total;
      bar(cb2, k, 1, c.ab.name);
    } else cb2.classList.add('hidden');
    // опыт
    const need = V.xpNeed(p.level);
    bar($('xpbar'), p.level >= V.LEVEL_CAP ? 1 : p.xp, p.level >= V.LEVEL_CAP ? 1 : need, p.level >= V.LEVEL_CAP ? 'Максимальный уровень' : 'Опыт: ' + p.xp + ' / ' + need);
    $('gold').textContent = p.gold;
  }

  function updateActionBar(p) {
    const btns = UI.abButtons();
    const T = V.T;
    const list = V.Game.barAbilities();
    btns.forEach((b, i) => {
      const id = list[i] || '';
      if (b._id !== id) {
        b._id = id;
        b.style.visibility = id ? '' : 'hidden';
        b.querySelector('.ic').textContent = id ? V.ABILITIES[id].icon : '';
        b.dataset.ab = id || '';
      }
      if (!id) return;
      const ab = V.ABILITIES[id];
      const cdEnd = p.cds[id] || 0;
      const gcd = !ab.offGcd && ab.gcd !== false ? p.gcdUntil : 0;
      const end = Math.max(cdEnd, gcd);
      const total = cdEnd >= gcd ? V.Combat.cdOf(p, ab) : V.GCD;
      const cdEl = b.children[1], cdt = b.children[2];
      if (end > T) {
        const k = V.clamp((end - T) / total, 0, 1);
        cdEl.style.background = `conic-gradient(rgba(0,0,0,0.72) ${k * 360}deg, transparent 0)`;
        const s = end - T;
        cdt.textContent = cdEnd > T && s > 1.5 ? Math.ceil(s) : '';
      } else if (cdEl._clear !== true) { cdEl.style.background = ''; cdt.textContent = ''; }
      cdEl._clear = end <= T;
      const err = V.Combat.canUse(p, id, p.target);
      b.classList.toggle('nores', !!err && err.code === 'res');
      b.classList.toggle('norange', !!err && (err.code === 'range' || err.code === 'minrange'));
      b.classList.toggle('unusable', !!err && (err.code === 'check' || err.code === 'target') && ab.target === 'enemy');
      b.classList.toggle('active', !!p.cast && p.cast.id === id);
    });
    // зелье
    const pot = V.Game.bestPotion();
    const pb = $('btn-potion');
    pb.querySelector('.ic').textContent = pot ? pot.icon : '🧪';
    pb.querySelector('.cnt').textContent = pot ? V.Game.countItem(pot.id) : '0';
    pb.classList.toggle('nores', !pot);
    const pcd = (p.cds.potion || 0) - T;
    pb.querySelector('.cd').style.background = pcd > 0 ? `conic-gradient(rgba(0,0,0,0.72) ${pcd / 30 * 360}deg, transparent 0)` : '';
    $('btn-mount').style.display = V.Game.hasMount() ? '' : 'none';
    $('btn-mount').classList.toggle('active', !!p.mounted);
    // взаимодействие
    const it = V.Game.interactTarget();
    const ib = $('btn-interact');
    if (it) {
      ib.style.display = '';
      if (ib._l !== it.label) { ib._l = it.label; ib.querySelector('span').textContent = it.label; ib.querySelector('.ic').textContent = it.icon; }
    } else ib.style.display = 'none';
  }

  // ───────────── Трекер заданий ─────────────
  UI.refreshTracker = function () { trackerDirty = true; };
  function updateTracker() {
    const tr = $('tracker');
    if (trackerDirty) {
      trackerDirty = false;
      const G = V.Game, p = G.player;
      const act = Object.keys(p.quests.active);
      // на низком экране — коротко: название и первая невыполненная цель
      const compact = window.innerHeight < 430;
      const html = act.slice(0, compact ? 3 : 4).map((qid) => {
        const q = V.QUESTS[qid];
        const prog = G.questProgress(qid);
        const ready = G.questState(qid) === 'ready';
        let objs;
        if (ready) objs = `<div class="tqo">Вернитесь: ${V.esc(V.NPCS[q.turnIn].name)}</div>`;
        else {
          const list = compact ? prog.filter((o) => o.have < o.need).slice(0, 1) : prog;
          objs = list.map((o) => `<div class="tqo ${o.have >= o.need ? 'done' : ''}">${V.esc(o.label)}: ${Math.min(o.have, o.need)}/${o.need}</div>`).join('');
        }
        return `<div class="tq" data-act="track" data-arg="${qid}"><div class="tqn ${ready ? 'ready' : ''}">${ready ? '✔ ' : ''}${V.esc(q.name)}</div>${objs}</div>`;
      }).join('');
      tr.innerHTML = html || '<div class="tq dim">Нет активных заданий.<br>Ищите <b class="qa">!</b> над головами жителей.</div>';
    }
    // если трекер не помещается (мало места или открыто предложение предмета) — плавно обрезаем низ
    tr.classList.toggle('clip', tr.scrollHeight > tr.clientHeight + 2);
  }

  // ───────────── Миникарта ─────────────
  function drawMinimap(p) {
    const cv = $('mm'), g = cv.getContext('2d');
    const N = cv.width;
    const W = V.World;
    const dun = W.inDungeon(p.pos);
    const src = dun ? W.dungeonMapCanvas : W.mapCanvas;
    const m = W.toMap(p.pos.x, p.pos.z);
    const span = dun ? 0.32 : 0.2; // доля карты в окне
    const S = src.width;
    g.save();
    g.clearRect(0, 0, N, N);
    g.beginPath(); g.arc(N / 2, N / 2, N / 2 - 1, 0, Math.PI * 2); g.clip();
    g.fillStyle = '#111'; g.fillRect(0, 0, N, N);
    g.imageSmoothingEnabled = true;
    g.drawImage(src, (m.u - span / 2) * S, (m.v - span / 2) * S, span * S, span * S, 0, 0, N, N);
    const toPx = (x, z) => { const q = W.toMap(x, z); return [(q.u - m.u) / span * N + N / 2, (q.v - m.v) / span * N + N / 2]; };
    // объекты
    for (const u of V.units) {
      if (u === p || u.dead) continue;
      if (W.inDungeon(u.pos) !== dun) continue;
      const [x, y] = toPx(u.pos.x, u.pos.z);
      if (x < 0 || y < 0 || x > N || y > N) continue;
      if (u.kind === 'npc') {
        const s = V.Game.npcMarker(u.npcId);
        g.fillStyle = s === 'ready' || s === 'available' ? '#ffd700' : '#7fd0ff';
        g.font = 'bold ' + (N / 9) + 'px sans-serif'; g.textAlign = 'center';
        if (s === 'ready' || s === 'available') g.fillText(s === 'ready' ? '?' : '!', x, y + 4);
        else { g.beginPath(); g.arc(x, y, 2.5, 0, 7); g.fill(); }
      } else if (u.kind === 'mob') {
        g.fillStyle = u.boss || u.elite ? '#ff44ff' : (u.faction === 'hostile' ? '#ff4433' : u.faction === 'critter' ? '#999' : '#ffd23a');
        g.beginPath(); g.arc(x, y, u.boss || u.elite ? 3.2 : 2, 0, 7); g.fill();
      } else if (u.kind === 'pet') { g.fillStyle = '#5f5'; g.beginPath(); g.arc(x, y, 2, 0, 7); g.fill(); }
    }
    for (const nd of V.Game.nodes) {
      if (!nd.active || W.inDungeon(nd.pos) !== dun) continue;
      if (nd.def.quest && !V.Game.questActive(nd.def.quest)) continue;
      const [x, y] = toPx(nd.pos.x, nd.pos.z);
      if (x < 0 || y < 0 || x > N || y > N) continue;
      g.fillStyle = nd.type === 'moonbloom' ? '#ff9de0' : nd.type === 'crate' ? '#ffcc66' : '#66ddff';
      g.fillRect(x - 2, y - 2, 4, 4);
    }
    for (const P of W.PORTALS) {
      if ((P.x > W.DUNGEON_X) !== dun) continue;
      const [x, y] = toPx(P.x, P.z);
      g.strokeStyle = '#66ddff'; g.lineWidth = 2; g.beginPath(); g.arc(x, y, 4, 0, 7); g.stroke();
    }
    g.restore();
    // стрелка игрока (направление камеры/движения)
    g.save(); g.translate(N / 2, N / 2); g.rotate(-p.yaw + Math.PI);
    g.fillStyle = '#fff'; g.strokeStyle = '#000'; g.lineWidth = 1;
    g.beginPath(); g.moveTo(0, -7); g.lineTo(5, 5); g.lineTo(0, 2); g.lineTo(-5, 5); g.closePath(); g.fill(); g.stroke();
    g.restore();
    // рамка
    g.strokeStyle = '#c8a050'; g.lineWidth = 3; g.beginPath(); g.arc(N / 2, N / 2, N / 2 - 1.5, 0, Math.PI * 2); g.stroke();
  }

  // ───────────── Главное обновление HUD ─────────────
  UI.update = function (dt) {
    const G = V.Game, p = G.player;
    if (!p || $('hud').classList.contains('hidden')) return;
    updateFrames(p);
    updateActionBar(p);
    updatePlates(G.camera, p);
    updateFct(dt, G.camera);
    mmTimer -= dt;
    if (mmTimer <= 0) {
      mmTimer = 0.12; drawMinimap(p); updateTracker();
      $('zonename').textContent = G.zoneName();
      $('clock').textContent = G.clockText();
      if (winName && ['dialog', 'quests', 'char', 'vendor', 'craft'].indexOf(winName) < 0) { /* статичные окна */ }
    }
    if (V.settings.fps) $('fps').textContent = G.fps + ' к/с';
    tutUpdate(dt, p);
  };

  // ───────────── Окна ─────────────
  UI.isWinOpen = () => !!winName;
  UI.winName = () => winName;
  UI.openWin = function (name, arg) {
    if (!winName) V.Audio.sfx('open');
    winName = name; winArg = arg || {};
    if (name === 'quest') UI.choiceIdx = null;
    if (name === 'dialog') UI.tutNote('talk');
    if (name === 'quests') UI.tutNote('quests');
    UI.hideTip();
    $('win').classList.remove('hidden');
    $('wbody').scrollTop = 0;
    renderWin();
  };
  UI.closeWin = function () {
    if (winName) V.Audio.sfx('close');
    winName = null; winArg = null;
    $('win').classList.add('hidden');
    UI.hideTip();
    UI.closeItemPop();
    if (V.Game.onWinClosed) V.Game.onWinClosed();
  };
  UI.refreshWin = function () { if (winName) renderWin(); };
  function renderWin() {
    if (!winName) return;
    const r = WINS[winName];
    if (!r) return;
    const res = r(winArg || {});
    $('wtitle').innerHTML = res.title;
    $('wbody').innerHTML = res.body;
    $('win').className = 'win-' + winName;
    if (res.after) res.after();
  }

  const G = () => V.Game;
  const goldTxt = (n) => `<span class="gold">${n} з.</span>`;
  function itemCell(it, act, arg, extra) {
    if (!it) return `<div class="slot empty">${extra || ''}</div>`;
    return `<div class="slot r${it.type === 'junk' ? 'j' : it.rarity}" data-act="${act}" data-arg="${arg}" ${act === 'item' && typeof arg === 'string' ? 'data-arg2="gear"' : ''}><span>${it.icon}</span>${it.count > 1 ? '<b>' + it.count + '</b>' : ''}</div>`;
  }

  const WINS = {};
  // ── Персонаж и сумка ──
  WINS.char = function () {
    const p = G().player, cls = V.CLASSES[p.cls], st = p.st;
    const gear = V.SLOTS.map((s) => `<div class="gslot"><div class="glabel">${V.SLOT_NAMES[s]}</div>${p.gear[s] ? itemCell(p.gear[s], 'item', s) : `<div class="slot empty"><span class="ghost">${V.SLOT_ICONS[s]}</span></div>`}</div>`).join('');
    const bag = p.bag.map((it, i) => itemCell(it, 'item', i)).join('');
    const dps = V.Combat.wdAvg(p, 1) / p.weapon.speed;
    const stats = `
      <div class="stat"><span>Здоровье</span><b>${p.maxHp}</b></div>
      <div class="stat"><span>${cls.resName}</span><b>${p.resMax}</b></div>
      <div class="stat"><span>Сила</span><b>${st.str}</b></div>
      <div class="stat"><span>Ловкость</span><b>${st.agi}</b></div>
      <div class="stat"><span>Интеллект</span><b>${st.int}</b></div>
      <div class="stat"><span>Выносливость</span><b>${st.sta}</b></div>
      <div class="stat"><span>Броня</span><b>${st.armor} <small>(−${Math.round(V.Combat.armorDR(p, p.level) * 100)}%)</small></b></div>
      <div class="stat"><span>Крит. удар</span><b>${p.critPct().toFixed(1)}%</b></div>
      <div class="stat"><span>Скорость</span><b>${p.haste().toFixed(0)}%</b></div>
      <div class="stat"><span>${cls.caster ? 'Сила заклинаний' : 'Сила атаки'}</span><b>${Math.round(cls.caster ? st.sp : st.ap)}</b></div>
      <div class="stat"><span>Урон оружия/с</span><b>${dps.toFixed(1)}</b></div>`;
    return {
      title: `${V.esc(p.name)} — ${cls.name}, ${p.level} ур.`,
      body: `<div class="cols"><div class="col"><div class="gear">${gear}</div><div class="stats">${stats}</div></div>
        <div class="col"><div class="bagh">Сумка <small>(${p.bag.filter(Boolean).length}/${p.bag.length})</small> ${goldTxt(p.gold)}</div><div class="bag">${bag}</div>
        <div class="hint">Нажмите на предмет, чтобы надеть, использовать или продать его.</div></div></div>`,
    };
  };
  // ── Всплывающее окно предмета ──
  UI.itemPopup = function (ref) {
    const p = G().player;
    const it = ref.gear ? p.gear[ref.gear] : p.bag[ref.bag];
    if (!it) return;
    const vendor = winName === 'vendor';
    let btns = '';
    if (ref.gear) btns += `<button data-act="i-unequip" data-arg="${ref.gear}">Снять</button>`;
    else {
      if (it.type === 'equip') btns += `<button data-act="i-equip" data-arg="${ref.bag}">Надеть</button>`;
      if (it.type === 'consumable') btns += `<button data-act="i-use" data-arg="${ref.bag}">Использовать</button>`;
      if (it.value && (vendor || true)) btns += `<button data-act="i-sell" data-arg="${ref.bag}" ${vendor ? '' : 'class="dim"'}>${vendor ? 'Продать' : 'Продать*'} (${it.value * (it.count || 1)} з.)</button>`;
      if (it.type !== 'quest') btns += `<button class="danger" data-act="i-destroy" data-arg="${ref.bag}">Выбросить</button>`;
    }
    let cmp = '';
    if (it.type === 'equip' && !ref.gear && p.gear[it.slot]) cmp = `<div class="tt cmp"><div class="tt-dim">Надето:</div>${V.Items.tooltip(p.gear[it.slot], p, { equipped: true })}</div>`;
    $('itempop').innerHTML = `<div class="ipwrap"><div class="tt">${V.Items.tooltip(it, p, { equipped: !!ref.gear })}</div>${cmp}</div><div class="ipbtns">${btns}<button data-act="ipop-close">Закрыть</button></div>${!vendor && it.value && !ref.gear ? '<div class="hint">* продажа вдали от торговца — за полцены</div>' : ''}`;
    $('itempop').classList.remove('hidden');
  };
  UI.closeItemPop = function () { $('itempop').classList.add('hidden'); };

  // ── Журнал заданий ──
  WINS.quests = function (a) {
    const p = G().player;
    const act = Object.keys(p.quests.active);
    const sel = a.sel && p.quests.active[a.sel] ? a.sel : act[0];
    const list = act.map((qid) => {
      const st = G().questState(qid);
      return `<div class="qitem ${qid === sel ? 'sel' : ''}" data-act="q-select" data-arg="${qid}">${st === 'ready' ? '✔ ' : ''}${V.esc(V.QUESTS[qid].name)} <small>[${V.QUESTS[qid].lvl}]</small></div>`;
    }).join('') || '<div class="dim">Журнал пуст.</div>';
    let det = '<div class="dim">Выберите задание.</div>';
    if (sel) {
      const q = V.QUESTS[sel];
      const prog = G().questProgress(sel);
      det = `<h3>${V.esc(q.name)}</h3><p>${V.esc(q.text)}</p><h4>Цели</h4>` +
        prog.map((o) => `<div class="qobj ${o.have >= o.need ? 'done' : ''}">• ${V.esc(o.label)}: ${Math.min(o.have, o.need)}/${o.need}</div>`).join('') +
        `<div class="qobj">Сдать: ${V.esc(V.NPCS[q.turnIn].name)}</div>` +
        `<h4>Награда</h4><div>${q.rew.xp} опыта · ${goldTxt(q.rew.gold || 0)}${q.rew.choice ? ' · предмет на выбор' : ''}</div>` +
        `<div class="row"><button data-act="q-map" data-arg="${sel}">🗺 На карте</button><button class="danger" data-act="q-abandon" data-arg="${sel}">Отказаться</button></div>`;
    }
    const done = p.quests.done.length;
    return { title: `Журнал заданий <small>(выполнено: ${done} из ${V.QUEST_ORDER.length})</small>`, body: `<div class="cols"><div class="col qlist">${list}</div><div class="col qdet">${det}</div></div>` };
  };

  // ── Таланты и способности ──
  WINS.talents = function (a) {
    const p = G().player, cls = V.CLASSES[p.cls];
    const tab = a.tab || 'tal';
    const tabs = `<div class="tabs"><button class="${tab === 'tal' ? 'on' : ''}" data-act="tab" data-arg="tal">Таланты</button><button class="${tab === 'ab' ? 'on' : ''}" data-act="tab" data-arg="ab">Способности</button></div>`;
    let body = '';
    if (tab === 'tal') {
      body = V.TALENTS[p.cls].map((tier, ti) => {
        const L = V.TALENT_LEVELS[ti];
        const locked = p.level < L;
        const ch = p.talents[ti];
        return `<div class="ttier ${locked ? 'locked' : ''}"><div class="tlv">${L} ур.</div>` + tier.map((t, i) => {
          const on = ch === i, can = !locked && ch < 0;
          return `<div class="talent ${on ? 'on' : ''} ${can ? 'can' : ''}" ${can ? `data-act="tal-pick" data-arg="${ti}" data-arg2="${i}"` : ''}><div class="ti">${t.icon}</div><div><b>${t.name}</b><div>${t.desc}</div></div></div>`;
        }).join('') + '</div>';
      }).join('') + '<div class="hint">Выбор таланта постоянный. Сбросить таланты можно у Наставницы Ирис в Дубравном Броде.</div>';
    } else {
      body = '<div class="ablist">' + cls.abilities.map((id) => {
        const ab = V.ABILITIES[id];
        const known = p.level >= ab.lvl;
        const info = abMeta(p, ab);
        return `<div class="abrow ${known ? '' : 'locked'}"><div class="abi">${ab.icon}</div><div><b>${ab.name}</b> <small>${known ? '' : '(с ' + ab.lvl + ' ур.)'}</small><div class="tt-dim">${info}</div><div>${ab.desc ? ab.desc(p) : ''}</div></div></div>`;
      }).join('') + '</div>';
    }
    return { title: `${cls.icon} ${cls.name}: таланты и способности`, body: tabs + body };
  };

  // ── Карта мира ──
  WINS.map = function (a) {
    const q = a.q && V.QUESTS[a.q] && G().player.quests.active[a.q] ? a.q : null;
    const qinfo = q ? `<div class="mq">◎ ${V.esc(V.QUESTS[q].name)}</div><div class="tt-dim">${G().questState(q) === 'ready' ? 'Сдайте задание: ' + V.esc(V.NPCS[V.QUESTS[q].turnIn].name) : 'Голубые круги — где искать цели'}</div><button data-act="q-back" data-arg="${q}">← К заданию</button>` : '';
    return {
      title: q ? 'Карта: ' + V.esc(V.QUESTS[q].name) : 'Карта Вельморы',
      body: `<div class="mapwrap"><canvas id="bigmap" width="512" height="512"></canvas><div class="maplegend">${qinfo}<b>Обозначения</b><div><span class="qa">!</span> новое задание</div><div><span class="qa">?</span> задание выполнено</div><div><i class="lg" style="background:#fff"></i> вы</div><div><i class="lg" style="background:#ff44ff"></i> элита / босс</div><div><i class="lg" style="background:#ffcc66"></i> цели заданий</div><div><i class="lg" style="background:#66ddff;border-radius:50%"></i> вход в шахту</div></div></div>`,
      after: () => drawBigMap(q),
    };
  };
  // где на карте искать цели задания: [x, z, радиус]
  function questPoints(qid) {
    const pts = [];
    if (G().questState(qid) === 'ready') { const n = V.NPCS[V.QUESTS[qid].turnIn]; pts.push([n.x, n.z, 6]); return pts; }
    for (const o of V.QUESTS[qid].obj) {
      if (o.type === 'kill') for (const s of V.SPAWNS) if (o.mob.includes(s[0])) pts.push([s[1], s[2], Math.max(10, s[3])]);
      if (o.type === 'gather' || o.type === 'interact') for (const s of V.NODE_SPAWNS) if (V.NODES[s[0]].item === o.item) pts.push([s[1], s[2], s[3]]);
      if (o.type === 'collect') for (const s of V.SPAWNS) { const d = V.MOBS[s[0]]; if (d.questDrop && d.questDrop.item === o.item) pts.push([s[1], s[2], Math.max(10, s[3])]); }
      if (o.type === 'talk') { const n = V.NPCS[o.npc]; pts.push([n.x, n.z, 6]); }
    }
    return pts;
  }
  function drawBigMap(selQ) {
    const cv = $('bigmap'); if (!cv) return;
    const g = cv.getContext('2d'), N = cv.width, W = V.World, p = G().player;
    const dun = W.inDungeon(p.pos);
    g.drawImage(dun ? W.dungeonMapCanvas : W.mapCanvas, 0, 0, N, N);
    const px = (x, z) => { const q = W.toMap(x, z); return [q.u * N, q.v * N]; };
    g.textAlign = 'center';
    if (!dun) {
      for (const id in V.ZONES) {
        const Z = V.ZONES[id]; if (Z.dungeon) continue;
        const [x, y] = px(Z.x, Z.z);
        g.font = 'bold 15px Georgia, serif'; g.fillStyle = 'rgba(0,0,0,0.6)'; g.fillText(Z.name, x + 1, y + 1); g.fillStyle = '#ffe9b0'; g.fillText(Z.name, x, y);
        g.font = '12px sans-serif'; g.fillStyle = '#ddd'; g.fillText('ур. ' + Z.lvl, x, y + 14);
      }
      // цели активных заданий
      g.fillStyle = 'rgba(255,204,102,0.28)'; g.strokeStyle = '#ffcc66'; g.lineWidth = 1;
      for (const qid in p.quests.active) {
        if (qid === selQ || G().questState(qid) === 'ready') continue;
        for (const [x, z, r] of questPoints(qid)) { const [a, b] = px(x, z); g.beginPath(); g.arc(a, b, r / 440 * N, 0, 7); g.fill(); g.stroke(); }
      }
      // выбранное задание — яркие круги с меткой
      if (selQ) {
        const pts = questPoints(selQ);
        g.fillStyle = 'rgba(110,230,255,0.33)'; g.strokeStyle = '#7fe8ff'; g.lineWidth = 3;
        for (const [x, z, r] of pts) { const [a, b] = px(x, z); g.beginPath(); g.arc(a, b, Math.max(9, r / 440 * N), 0, 7); g.fill(); g.stroke(); }
        if (pts.length) {
          const [a, b] = px(pts[0][0], pts[0][1]);
          g.font = 'bold 15px Georgia, serif'; g.lineWidth = 4; g.strokeStyle = 'rgba(0,0,0,0.8)'; g.fillStyle = '#bff4ff';
          const t = V.QUESTS[selQ].name; const y = b - Math.max(12, pts[0][2] / 440 * N) - 6;
          g.strokeText(t, a, y); g.fillText(t, a, y);
        }
        g.lineWidth = 1;
      }
    }
    for (const id in V.NPCS) {
      const n = V.NPCS[id]; const [x, y] = px(n.x, n.z);
      if (dun) break;
      const s = G().npcMarker(id);
      g.font = 'bold 16px sans-serif'; g.fillStyle = s === 'ready' || s === 'available' ? '#ffd700' : '#7fd0ff';
      if (s === 'ready' || s === 'available') g.fillText(s === 'ready' ? '?' : '!', x, y + 5); else { g.beginPath(); g.arc(x, y, 3, 0, 7); g.fill(); }
    }
    for (const u of V.units) {
      if (u.kind !== 'mob' || u.dead || !(u.elite || u.boss) || W.inDungeon(u.pos) !== dun) continue;
      const [x, y] = px(u.pos.x, u.pos.z); g.fillStyle = '#ff44ff'; g.beginPath(); g.arc(x, y, 4, 0, 7); g.fill();
    }
    for (const P of W.PORTALS) { if ((P.x > W.DUNGEON_X) !== dun) continue; const [x, y] = px(P.x, P.z); g.strokeStyle = '#66ddff'; g.lineWidth = 3; g.beginPath(); g.arc(x, y, 6, 0, 7); g.stroke(); }
    const [x, y] = px(p.pos.x, p.pos.z);
    g.save(); g.translate(x, y); g.rotate(-p.yaw + Math.PI); g.fillStyle = '#fff'; g.strokeStyle = '#000'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(0, -10); g.lineTo(7, 7); g.lineTo(0, 3); g.lineTo(-7, 7); g.closePath(); g.fill(); g.stroke(); g.restore();
  }

  // ── Меню паузы и настройки ──
  WINS.menu = function () {
    return { title: 'Меню', body: `<div class="menucol">
      <button data-act="menu-resume">▶ Продолжить</button>
      <button data-act="win" data-arg="settings">⚙ Настройки</button>
      <button data-act="win" data-arg="help">❔ Справка и управление</button>
      <button data-act="menu-save">💾 Сохранить игру</button>
      <button data-act="menu-exit">⏏ Выйти в главное меню</button></div>
      <div class="hint">Игра сохраняется автоматически.</div>` };
  };
  WINS.settings = function () {
    const s = V.settings;
    const opt = (key, val, label) => `<button class="${String(s[key]) === String(val) ? 'on' : ''}" data-act="set" data-arg="${key}" data-arg2="${val}">${label}</button>`;
    const vol = (key) => [0, 0.25, 0.5, 0.75, 1].map((v) => opt(key, v, Math.round(v * 100) + '%')).join('');
    return { title: 'Настройки', body: `<div class="settings">
      <div class="srow"><span>Масштаб интерфейса</span><div>${[0.85, 1, 1.15, 1.3].map((v) => opt('uiScale', v, Math.round(v * 100) + '%')).join('')}</div></div>
      <div class="srow"><span>Графика</span><div>${opt('quality', 'low', 'Низкая')}${opt('quality', 'medium', 'Средняя')}${opt('quality', 'high', 'Высокая')}</div></div>
      <div class="srow"><span>Музыка</span><div>${vol('music')}</div></div>
      <div class="srow"><span>Звуки</span><div>${vol('sfx')}</div></div>
      <div class="srow"><span>Камера</span><div>${opt('sens', 0.6, 'Медленно')}${opt('sens', 1, 'Обычно')}${opt('sens', 1.5, 'Быстро')}</div></div>
      <div class="srow"><span>Автоподход к цели</span><div>${opt('autoApproach', true, 'Вкл')}${opt('autoApproach', false, 'Выкл')}</div></div>
      <div class="srow"><span>Вибрация</span><div>${opt('vibro', true, 'Вкл')}${opt('vibro', false, 'Выкл')}</div></div>
      <div class="srow"><span>Счётчик кадров</span><div>${opt('fps', true, 'Вкл')}${opt('fps', false, 'Выкл')}</div></div>
      <div class="srow"><span>Обучение <small>${tut.on ? '(идёт)' : s.tutorialDone ? '(пройдено)' : ''}</small></span><div><button data-act="tut-restart">Пройти заново</button></div></div>
      <div class="srow"><span>Прогресс</span><div><button class="danger" data-act="reset-save">Удалить сохранение</button></div></div>
      <div class="hint">Качество «Низкая» отключает траву и тени и снижает разрешение — для слабых телефонов. Смена качества полностью применится после перезапуска.</div>
      <div class="row"><button data-act="win" data-arg="menu">← Назад</button></div></div>` };
  };
  WINS.help = function () {
    return { title: 'Справка', body: `<div class="help">
      <h4>Управление на телефоне</h4>
      <p>• <b>Левая половина экрана</b> — виртуальный джойстик. • <b>Правая половина</b> — проведите пальцем, чтобы вращать камеру, двумя пальцами — приблизить/отдалить.<br>
      • <b>Нажмите на врага</b>, чтобы выбрать его целью, затем жмите кнопки способностей. Если враг далеко, герой сам подбежит к нему (можно отключить в настройках).<br>
      • 🎯 — следующая цель, ⤒ — прыжок, 🧪 — лучшее зелье, 🐎 — скакун, кнопка рядом с NPC/травой — взаимодействие.<br>
      • <b>Удерживайте</b> кнопку способности или предмет в сумке — появится подсказка (способность при этом не применится).<br>
      • Нажмите на задание в списке справа, чтобы открыть его в журнале и посмотреть цели на карте.</p>
      <h4>Клавиатура (ПК)</h4>
      <p>WASD / стрелки — движение, мышь — камера, колесо — зум, 1–8 — способности, 9 — зелье, Tab — цель, Пробел — прыжок, F — взаимодействие, C — персонаж, L — задания, N — таланты, M — карта, Esc — меню.</p>
      <h4>Советы</h4>
      <p>• Красные и зелёные круги на земле — атаки, из них нужно выйти до заполнения.<br>
      • Полоса заклинания цели — прерывайте её способностью-прерыванием (Удар щитом, Разрыв чар, Оглушающий выстрел, Удар рукоятью).<br>
      • Вне боя здоровье восстанавливается быстро. Хлеб и зелья — ваши лучшие друзья.<br>
      • На 5, 10 и 15 уровнях открываются таланты. На 8 уровне можно купить скакуна у Конюха Брама.<br>
      • Цвет уровня врага: серый — слишком слаб, зелёный/жёлтый — равный, оранжевый/красный — опасный.</p>
      <div class="row"><button data-act="win" data-arg="menu">← Назад</button></div></div>` };
  };

  // ── Диалог с NPC ──
  WINS.dialog = function (a) {
    const n = V.NPCS[a.npc], G0 = G();
    const qs = G0.npcQuests(a.npc);
    const SV = { vendor: '🛒 Торговля', craft: '⚗️ Алхимия', trainer: '⭐ Обучение и таланты', stable: '🐎 Купить скакуна' };
    const opts = qs.map((q) => {
      const mk = q.state === 'ready' ? '<span class="qa">?</span>' : q.state === 'available' ? '<span class="qa">!</span>' : '<span class="qp">?</span>';
      return `<button class="dopt" data-act="npc-quest" data-arg="${q.qid}">${mk} ${V.esc(V.QUESTS[q.qid].name)}${q.state === 'active' ? ' <small>(в процессе)</small>' : ''}</button>`;
    }).join('') + (n.services || []).map((s) => `<button class="dopt" data-act="service" data-arg="${s}">${SV[s]}</button>`).join('');
    return { title: `${V.esc(n.name)} <small>${V.esc(n.title)}</small>`, body: `<div class="dlg"><p class="greet">«${V.esc(n.greet)}»</p>${opts || '<div class="dim">Мне нечего вам предложить сейчас.</div>'}<div class="row"><button data-act="close">До встречи</button></div></div>` };
  };
  WINS.quest = function (a) {
    const q = V.QUESTS[a.qid], G0 = G(), st = G0.questState(a.qid);
    const p = G0.player;
    let body = `<h3>${V.esc(q.name)}</h3>`;
    if (st === 'ready') body += `<p>${V.esc(q.done)}</p>`;
    else body += `<p>${V.esc(q.text)}</p>`;
    if (st !== 'ready') body += '<h4>Цели</h4>' + G0.questProgress(a.qid).map((o) => `<div class="qobj ${o.have >= o.need ? 'done' : ''}">• ${V.esc(o.label)}${st === 'active' ? ': ' + Math.min(o.have, o.need) + '/' + o.need : (o.need > 1 ? ' ×' + o.need : '')}</div>`).join('');
    const prev = G0.rewardPreview(a.qid);
    body += `<h4>Награда</h4><div>${q.rew.xp} опыта${p.level >= V.LEVEL_CAP ? ' (→ золото)' : ''} · ${goldTxt(q.rew.gold || 0)}</div>`;
    if (prev.items.length) body += '<div class="rewrow">' + prev.items.map((it) => `<div class="rew">${itemCell(it, 'noop', 0)}<span style="color:${V.Items.color(it)}">${V.esc(it.name)}${it.count > 1 ? ' ×' + it.count : ''}</span></div>`).join('') + '</div>';
    if (prev.choice.length) {
      body += `<div class="tt-dim">${st === 'ready' ? 'Выберите одну награду:' : 'Вы сможете выбрать одну награду:'}</div><div class="rewrow">` + prev.choice.map((it, i) => `<div class="rew choice ${UI.choiceIdx === i ? 'on' : ''}" ${st === 'ready' ? `data-act="q-choice" data-arg="${i}"` : ''}>${itemCell(it, 'noop', 0)}<div><span style="color:${V.Items.color(it)}">${V.esc(it.name)}</span><div class="tt-mini">${V.Items.tooltip(it, p)}</div></div></div>`).join('') + '</div>';
    }
    let btn = '';
    if (st === 'available') btn = `<button class="primary" data-act="q-accept" data-arg="${a.qid}">Принять</button>`;
    if (st === 'ready') btn = `<button class="primary" data-act="q-complete" data-arg="${a.qid}">Завершить задание</button>`;
    return { title: V.esc(V.NPCS[a.npc].name), body: `<div class="qwin">${body}</div><div class="row"><button data-act="npc-back">← Назад</button>${btn}</div>` };
  };

  // ── Торговец ──
  V.VENDOR_STOCK = ['potion_minor', 'bread', 'scroll_return'];
  WINS.vendor = function () {
    const p = G().player;
    const buy = V.VENDOR_STOCK.map((id) => {
      const d = V.ITEMS[id];
      return `<div class="vrow"><span class="vic">${d.icon}</span><div class="vn">${d.name}<div class="tt-dim">${d.desc || ''}</div></div><button data-act="buy" data-arg="${id}" ${p.gold < d.price ? 'disabled' : ''}>${d.price} з.</button></div>`;
    }).join('');
    const bag = p.bag.map((it, i) => itemCell(it, 'item', i)).join('');
    return { title: 'Торговка Эльза', body: `<div class="cols"><div class="col"><h4>Купить</h4>${buy}</div><div class="col"><div class="bagh">Продать ${goldTxt(p.gold)}</div><div class="bag">${bag}</div><div class="row"><button data-act="sell-junk">Продать весь хлам</button></div><div class="hint">Нажмите на предмет в сумке, чтобы продать его.</div></div></div><div class="row"><button data-act="npc-back">← Назад</button></div>` };
  };
  // ── Алхимия ──
  WINS.craft = function () {
    const p = G().player, G0 = G();
    if (!p.flags.craft) return { title: 'Алхимик Фенвик', body: '<p>Сначала помоги мне с лунным цветом — тогда научу тебя варить зелья.</p><div class="row"><button data-act="npc-back">← Назад</button></div>' };
    const rows = V.RECIPES.map((r) => {
      const res = V.ITEMS[r.result];
      const need = Object.keys(r.need).map((id) => { const have = G0.countItem(id); return `<span class="${have >= r.need[id] ? 'ok' : 'no'}">${V.ITEMS[id].icon} ${V.ITEMS[id].name} ${have}/${r.need[id]}</span>`; }).join(' ');
      const can = Object.keys(r.need).every((id) => G0.countItem(id) >= r.need[id]) && p.gold >= r.gold;
      return `<div class="vrow"><span class="vic">${res.icon}</span><div class="vn">${r.name}<div class="tt-dim">${res.desc}</div><div class="need">${need} · ${goldTxt(r.gold)}</div></div><button data-act="craft" data-arg="${r.id}" ${can ? '' : 'disabled'}>Сварить</button></div>`;
    }).join('');
    return { title: 'Алхимия', body: rows + '<div class="hint">Лунный цвет растёт в Шепчущем лесу, кристальные жилы — на Кристальных холмах.</div><div class="row"><button data-act="npc-back">← Назад</button></div>' };
  };
  WINS.trainer = function () {
    const p = G().player;
    const any = p.talents.some((t) => t >= 0);
    return { title: 'Наставница Ирис', body: `<p>Таланты определяют твой стиль боя. Я могу сбросить их за 10 золотых — и ты выберешь заново.</p>
      <div class="row"><button data-act="win" data-arg="talents">Открыть таланты</button><button data-act="tal-reset" ${any && p.gold >= 10 ? '' : 'disabled'}>Сбросить таланты (10 з.)</button></div>
      <div class="row"><button data-act="npc-back">← Назад</button></div>` };
  };
  WINS.stable = function () {
    const p = G().player;
    const has = p.flags.mount;
    return { title: 'Конюх Брам', body: has ? '<p>Твой скакун ждёт тебя. Призывай его кнопкой 🐎.</p><div class="row"><button data-act="npc-back">← Назад</button></div>'
      : `<p>Горный скакун удваивает скорость передвижения. Требуется 8 уровень. Цена — 80 золотых.</p><div class="row"><button class="primary" data-act="buy-mount" ${p.level >= 8 && p.gold >= 80 ? '' : 'disabled'}>Купить скакуна (80 з.)</button></div>${p.level < 8 ? '<div class="tt-red">Требуется 8 уровень.</div>' : ''}<div class="row"><button data-act="npc-back">← Назад</button></div>` };
  };
  WINS.finale = function () {
    const p = G().player;
    return { title: '✦ Вельмора спасена ✦', body: `<div class="finale"><p>Сердце Осколка больше не бьётся в глубинах. Пепел оседает, мертвецы топи упокоились, а кристальные холмы затихли.</p>
      <p>Жители Дубравного Брода зажгли костры в твою честь, <b>${V.esc(p.name)}</b>. Твоё имя войдёт в хроники Вельморы.</p>
      <p class="tt-dim">Сюжет пройден! Вы можете продолжать игру: добивать элитных врагов, собирать эпическую экипировку и снова спускаться в Расколотую шахту — её обитатели возрождаются.</p>
      <div class="row"><button class="primary" data-act="close">Продолжить приключение</button></div></div>` };
  };

  WINS.about = function () {
    return { title: 'Об игре', body: `<div class="about">
      <p><b>Вельмора: Хроники Осколков</b> — оригинальная одиночная ролевая игра в жанре фэнтези-RPG с механиками онлайн-ролевых игр: классы и роли, способности с перезарядкой и общим временем восстановления, произнесение и прерывание заклинаний, угроза, элитные враги и боссы с фазами, задания, таланты, редкая добыча, алхимия, скакуны, подземелье, смена дня и ночи.</p>
      <p>4 класса · 32 способности · 36 талантов · 17 заданий · 5 зон и подземелье · 20+ видов противников · 4 босса.</p>
      <p class="tt-dim">Мир, персонажи, графика (процедурные low-poly модели) и музыка (генеративная) созданы специально для этой игры. Движок рендеринга — three.js (лицензия MIT).</p>
      <div class="row"><button data-act="close">Закрыть</button></div></div>` };
  };

  // ───────────── Подсказки по долгому нажатию ─────────────
  const RES_GEN = { 'Ярость': 'ярости', 'Мана': 'маны', 'Концентрация': 'концентрации', 'Энергия': 'энергии' };
  const secTxt = (n) => (n >= 60 && n % 60 === 0 ? (n / 60) + ' мин' : (Math.round(n * 10) / 10).toString().replace('.', ',') + ' с');
  function abMeta(p, ab) {
    const C = V.Combat, cls = V.CLASSES[p.cls];
    const res = RES_GEN[cls.resName] || cls.resName.toLowerCase();
    const cost = C.abCost(p, ab), cd = C.cdOf(p, ab);
    const ct = ab.cast || ab.castf ? C.castTime(p, ab) : 0;
    return [
      cost ? cost + ' ' + res : (ab.gain ? '+' + ab.gain + ' ' + res : ''),
      ct ? 'произнесение ' + secTxt(ct) : ab.channel ? 'поток ' + secTxt(ab.channel) : 'мгновенно',
      cd ? 'восстановление ' + secTxt(cd) : '',
      ab.range === 'melee' ? 'ближний бой' : ab.range ? 'до ' + ab.range + ' м' : '',
    ].filter(Boolean).join(' · ');
  }
  UI.abilityTip = function (id) {
    const p = G().player, ab = V.ABILITIES[id];
    if (!p || !ab) return '';
    let warn = '';
    const left = (p.cds[id] || 0) - V.T;
    if (left > 0.5) warn = 'Будет готово через ' + secTxt(Math.ceil(left));
    else if (V.Combat.abCost(p, ab) > p.res) warn = 'Не хватает: ' + (RES_GEN[V.CLASSES[p.cls].resName] || 'ресурса');
    return `<div class="tip-h"><span class="ic">${ab.icon}</span>${V.esc(ab.name)}</div><div class="tip-meta">${abMeta(p, ab)}${ab.offGcd ? ' · без общего восстановления' : ''}</div>` +
      `<div>${ab.desc ? ab.desc(p) : ''}</div>${warn ? '<div class="tip-warn">' + warn + '</div>' : ''}`;
  };
  UI.itemTip = function (ref) {
    const p = G().player;
    const it = ref.gear ? p.gear[ref.gear] : ref.item || p.bag[ref.bag];
    if (!it) return '';
    return V.Items.tooltip(it, p, { equipped: !!ref.gear });
  };
  UI.potionTip = function () {
    const pot = V.Game.bestPotion();
    return pot ? UI.itemTip({ item: pot }) : '<div class="tip-h"><span class="ic">🧪</span>Зелье</div><div class="tip-meta">В сумке нет зелий. Купите их у Торговки Эльзы или сварите у алхимика.</div>';
  };
  // показать подсказку рядом с элементом: над ним, а если не помещается — под ним
  UI.showTip = function (html, anchor) {
    const el = $('tip');
    el.innerHTML = html;
    el.classList.remove('hidden');
    const a = anchor.getBoundingClientRect(), sa = UI.safe();
    const w = el.offsetWidth, h = el.offsetHeight, W = window.innerWidth, H = window.innerHeight, m = 6;
    const x = V.clamp(a.left + a.width / 2 - w / 2, sa.l + m, W - sa.r - w - m);
    let y = a.top - h - 10;
    if (y < sa.t + m) y = a.bottom + 10;
    if (y + h > H - sa.b - m) y = Math.max(sa.t + m, H - sa.b - h - m);
    el.style.transform = `translate(${Math.round(x)}px,${Math.round(y)}px)`;
  };
  UI.hideTip = function () { const el = $('tip'); if (el) el.classList.add('hidden'); };

  // ───────────── Мягкое обучение ─────────────
  // Шаги идут по порядку, но действие, выполненное раньше времени, засчитывается сразу.
  const TUT = [
    { id: 'move', ic: '🕹️', text: 'Коснитесь <b>левой части экрана</b> и ведите пальцем — герой пойдёт.', pc: 'Ходите клавишами <b>WASD</b> или стрелками.', gesture: 'move' },
    { id: 'cam', ic: '🔄', text: 'Проведите пальцем по <b>правой части экрана</b>, чтобы повернуть камеру.', pc: 'Ведите мышью с зажатой кнопкой, чтобы повернуть камеру.', gesture: 'cam' },
    { id: 'target', ic: '🎯', text: '<b>Коснитесь</b> существа или жителя, чтобы выбрать его целью. Кнопка 🎯 выберет ближайшего врага.', hl: '#btn-target' },
    { id: 'ability', ic: '⚔️', text: 'Нажмите <b>кнопку способности</b> справа внизу. Удерживайте её, чтобы прочитать описание.', hl: '#abar' },
    { id: 'talk', ic: '❗', text: 'Подойдите к жителю с <b class="qa">!</b> над головой и коснитесь его, чтобы поговорить.', hl: '#btn-interact' },
    { id: 'quests', ic: '📜', text: 'Откройте <b>журнал заданий</b> кнопкой 📜 или нажмите на задание в списке справа.', hl: '#menubtns [data-open="quests"]' },
  ];
  const tut = { p: null, on: false, eligible: false, force: false, wait: 0, done: {}, cur: -1, next: 0, fin: 0, moveT: 0, cam0: 0 };
  UI.tutorialActive = () => tut.on;
  UI.tutNote = function (id) {
    if (!tut.on || tut.done[id]) return;
    tut.done[id] = true;
    if (TUT[tut.cur] && TUT[tut.cur].id === id) { $('tut').classList.add('ok'); tut.next = 0.9; V.Audio.sfx('click'); }
  };
  UI.restartTutorial = function () {
    G().setSetting('tutorialDone', false);
    tutEnd(false, true);
    tut.p = null; tut.force = true;
  };
  function tutHighlight(sel) {
    document.querySelectorAll('.tut-hl').forEach((e) => e.classList.remove('tut-hl'));
    if (sel) { const e = document.querySelector(sel); if (e) e.classList.add('tut-hl'); }
  }
  function tutShow() {
    tut.cur = TUT.findIndex((s) => !tut.done[s.id]);
    const el = $('tut'), ge = $('gesture');
    el.classList.remove('ok');
    if (tut.cur < 0) {
      el.innerHTML = '<span class="tut-ic">✨</span><div class="tut-txt">Обучение пройдено! Удачи в Вельморе, ' + V.esc(G().player.name) + '.</div>';
      tutHighlight(null); ge.className = 'hidden';
      tut.fin = 3.5;
      G().setSetting('tutorialDone', true);
      return;
    }
    const st = TUT[tut.cur], touch = !window.matchMedia || window.matchMedia('(pointer:coarse)').matches || 'ontouchstart' in window;
    el.innerHTML = `<span class="tut-ic">${st.ic}</span><div class="tut-txt">${touch || !st.pc ? st.text : st.pc}</div>` +
      `<div class="tut-foot"><span>Шаг ${tut.cur + 1} из ${TUT.length}</span><button data-act="tut-skip">Пропустить</button></div>`;
    tutHighlight(st.hl);
    ge.className = st.gesture && touch ? st.gesture : 'hidden';
    if (st.id === 'cam') tut.cam0 = V.Input.camTurn || 0;
  }
  function tutEnd(skipped, silent) {
    if (skipped) { G().setSetting('tutorialDone', true); if (!silent) UI.log('Обучение пропущено. Справка — в меню ⚙️.', 'sys'); }
    tut.on = false; tut.eligible = false; tut.fin = 0;
    const el = $('tut'); if (el) el.classList.add('hidden');
    const ge = $('gesture'); if (ge) ge.className = 'hidden';
    tutHighlight(null);
  }
  function tutUpdate(dt, p) {
    if (tut.p !== p) {
      if (tut.on) tutEnd(false, true);
      tut.p = p; tut.done = {}; tut.cur = -1; tut.wait = 2.5; tut.moveT = 0; tut.next = 0;
      tut.eligible = !V.settings.tutorialDone && (tut.force || (p.level <= 3 && p.quests.done.length === 0));
      tut.force = false;
    }
    if (!tut.eligible) return;
    const el = $('tut');
    if (!tut.on) {
      tut.wait -= dt;
      if (tut.wait > 0) return;
      tut.on = true; el.classList.remove('hidden'); tutShow();
      return;
    }
    if (tut.fin > 0) {
      tut.fin -= dt;
      if (tut.fin < 0.5) el.classList.add('fade');
      if (tut.fin <= 0) { el.classList.remove('fade'); tutEnd(false); }
      return;
    }
    // действия игрока
    if (V.Input.isMoving()) { tut.moveT += dt; if (tut.moveT > 0.8) UI.tutNote('move'); }
    if ((V.Input.camTurn || 0) - tut.cam0 > 0.8) UI.tutNote('cam');
    if (p.target && p.target !== p) UI.tutNote('target');
    if (tut.next > 0) { tut.next -= dt; if (tut.next <= 0) tutShow(); }
  }

  // предложение надеть найденный предмет получше
  let offerT = 0;
  UI.offerEquip = function (it) {
    const el = $('equipoffer');
    $('eoname').innerHTML = `<span style="color:${V.Items.color(it)}">${it.icon} ${V.esc(it.name)}</span>`;
    el.classList.remove('hidden');
    $('eobtn').onpointerdown = (e) => {
      e.preventDefault(); e.stopPropagation();
      const idx = G().player.bag.indexOf(it);
      if (idx >= 0) G().equip(idx);
      el.classList.add('hidden');
    };
    clearTimeout(offerT); offerT = setTimeout(() => el.classList.add('hidden'), 9000);
  };

  UI.showDeath = function (on, text) {
    $('death').classList.toggle('hidden', !on);
    if (text) $('deathtext').textContent = text;
  };
})(window.V);
