// Вельмора — генерация предметов, лут, подсказки.
'use strict';
(function (V) {
  const I = {};
  V.Items = I;
  const GENDER = { m: 0, f: 1, n: 2, p: 3 };

  I.make = function (id, count) {
    const d = V.ITEMS[id];
    if (!d) return null;
    return { uid: V.uid(), id, name: d.name, type: d.type, icon: d.icon, rarity: d.rarity || 0, count: Math.min(count || 1, d.stack || 1), value: d.value || 0 };
  };
  I.def = (it) => V.ITEMS[it.id] || null;
  I.stackMax = (it) => (it.type === 'equip' ? 1 : ((V.ITEMS[it.id] && V.ITEMS[it.id].stack) || 1));

  I.genEquip = function (level, rarity, clsId, slot, namedId) {
    const cls = V.CLASSES[clsId];
    const named = namedId ? V.NAMED[namedId] : null;
    if (named) { slot = named.slot; rarity = named.rarity; }
    slot = slot || V.pick(V.SLOTS);
    const ilvl = Math.max(1, Math.round(level + [0, 1, 2, 3, 4][rarity] + (named ? named.ilvlBonus : 0)));
    const R = V.RARITY[rarity];
    const budget = (2 + ilvl * 1.1) * V.SLOT_BUDGET[slot] * R.mult * (slot === 'weapon' && cls.caster ? 1.5 : 1);
    const stats = {};
    const sec = rarity >= 1 ? V.pick(['crit', 'haste']) : null;
    let mainP = budget * (sec ? 0.45 : 0.55), staP = budget * (sec ? 0.35 : 0.45), secP = sec ? budget * 0.2 : 0;
    if (slot === 'trinket' || slot === 'ring') { mainP *= 1.1; staP *= 0.9; }
    stats[cls.main] = Math.max(1, Math.round(mainP));
    stats.sta = Math.max(1, Math.round(staP));
    if (sec) stats[sec] = Math.max(1, Math.round(secP / 4));
    const arm = V.SLOT_ARMOR[slot];
    if (arm) stats.armor = Math.round(ilvl * arm * 6 * cls.armorMult * (1 + rarity * 0.1)) + 2;
    const it = { uid: V.uid(), id: 'equip', type: 'equip', slot, rarity, ilvl, stats, cls: clsId, count: 1 };
    if (slot === 'weapon') {
      const ws = V.WEAPON_SPEED[cls.weapon];
      const dps = (2 + ilvl * 1.15) * R.mult;
      it.weapon = { min: Math.round(dps * ws * 0.8 * 10) / 10, max: Math.round(dps * ws * 1.2 * 10) / 10, speed: ws };
    }
    // название
    if (named) it.name = named.name;
    else {
      const nounList = V.ITEM_NOUNS[slot === 'weapon' ? cls.weapon : slot];
      const [noun, g] = V.pick(nounList);
      const adj = V.pick(V.ITEM_ADJ[Math.min(rarity, V.ITEM_ADJ.length - 1)])[GENDER[g]];
      let suffix = '';
      if (sec) suffix = V.ITEM_SUFFIX[sec];
      else if (rarity >= 1) suffix = V.ITEM_SUFFIX.main;
      it.name = adj + ' ' + noun.toLowerCase() + suffix;
      it.name = it.name.charAt(0).toUpperCase() + it.name.slice(1);
    }
    it.icon = slot === 'weapon' ? { sword: '🗡️', staff: '🪄', bow: '🏹', daggers: '🔪' }[cls.weapon] : V.SLOT_ICONS[slot];
    it.value = Math.round(ilvl * (1 + rarity) * 1.5);
    return it;
  };

  I.dps = (w) => (w ? (w.min + w.max) / 2 / w.speed : 0);
  I.score = function (it, clsId) {
    if (!it || it.type !== 'equip') return 0;
    const cls = V.CLASSES[clsId], s = it.stats;
    return (s[cls.main] || 0) * 1 + (s.sta || 0) * 0.6 + (s.crit || 0) * 2.5 + (s.haste || 0) * 2.5 + (s.armor || 0) * 0.02 + I.dps(it.weapon) * 2.5;
  };

  // ───── Лут ─────
  I.lootFor = function (m, p) {
    const d = m.def, out = { gold: 0, items: [] };
    if (d.noLoot) return out;
    const L = m.level;
    if (Math.random() < 0.8 || m.elite || m.boss) out.gold = V.randi(L, L * 2 + 2) * (m.elite ? 4 : 1) * (m.boss ? 10 : 1);
    if (Math.random() < 0.32) { const j = V.JUNK_BY_TYPE[d.type]; if (j) out.items.push(I.make(V.pick(j), 1)); }
    if (Math.random() < 0.06) out.items.push(I.make('potion_minor', 1));
    if (d.type === 'crystal' && Math.random() < 0.15) out.items.push(I.make('aether_shard', 1));
    // квестовые
    if (d.questDrop && V.Game.questActive(d.questDrop.quest) && !V.Game.questObjDone(d.questDrop.quest, d.questDrop.item) && Math.random() < d.questDrop.chance) out.items.push(I.make(d.questDrop.item, 1));
    if (m.type === 'varrhem' && V.Game.questActive('q_varrhem')) out.items.push(I.make('shard_heart', 1));
    // экипировка
    const cls = p.cls;
    if (m.boss) {
      out.items.push(I.genEquip(L, 3, cls, null, 'dawn'));
      if (Math.random() < 0.6) out.items.push(I.genEquip(L, 3, cls, null, 'devourer_eye'));
      if (Math.random() < 0.18) out.items.push(I.genEquip(L, 4, cls, null, 'shard_crown'));
      out.items.push(I.genEquip(L, Math.random() < 0.4 ? 3 : 2, cls));
    } else if (m.elite) {
      if (d.named) out.items.push(I.genEquip(L, 2, cls, null, d.named));
      if (Math.random() < 0.6) out.items.push(I.genEquip(L, Math.random() < 0.3 ? 2 : 1, cls));
    } else if (Math.random() < 0.1) {
      out.items.push(I.genEquip(L, Math.random() < 0.13 ? 2 : 1, cls));
    } else if (Math.random() < 0.06) {
      out.items.push(I.genEquip(L, 0, cls));
    }
    return out;
  };

  // ───── Подсказка ─────
  I.color = (it) => (it.type === 'junk' ? V.JUNK_COLOR : V.RARITY[it.rarity || 0].color);
  I.tooltip = function (it, p, opts) {
    opts = opts || {};
    const h = [];
    h.push(`<div class="tt-name" style="color:${I.color(it)}">${V.esc(it.name)}</div>`);
    if (it.type === 'equip') {
      h.push(`<div class="tt-sub">${V.RARITY[it.rarity].name} · ${V.SLOT_NAMES[it.slot]} · ур. предмета ${it.ilvl}</div>`);
      if (it.weapon) h.push(`<div>${it.weapon.min.toFixed(0)}–${it.weapon.max.toFixed(0)} урона · скорость ${it.weapon.speed.toFixed(1)}</div><div class="tt-dim">(${I.dps(it.weapon).toFixed(1)} ед. урона в секунду)</div>`);
      if (it.stats.armor) h.push(`<div>Броня: ${it.stats.armor}</div>`);
      for (const k of ['str', 'agi', 'int', 'sta']) if (it.stats[k]) h.push(`<div class="tt-stat">+${it.stats[k]} ${V.STAT_NAMES[k]}</div>`);
      if (it.stats.crit) h.push(`<div class="tt-green">+${it.stats.crit}% к вероятности крит. удара</div>`);
      if (it.stats.haste) h.push(`<div class="tt-green">+${it.stats.haste}% к скорости</div>`);
      if (it.cls && it.slot === 'weapon' && p && it.cls !== p.cls) h.push(`<div class="tt-red">Класс: ${V.CLASSES[it.cls].name}</div>`);
      if (p && !opts.equipped) {
        const cur = p.gear[it.slot];
        if (cur && cur !== it) {
          const ds = I.score(it, p.cls) - I.score(cur, p.cls);
          h.push(`<div class="tt-cmp ${ds >= 0 ? 'tt-green' : 'tt-red'}">${ds >= 0 ? '▲ Лучше надетого' : '▼ Хуже надетого'} (${ds >= 0 ? '+' : ''}${ds.toFixed(1)})</div>`);
        } else if (!cur) h.push('<div class="tt-cmp tt-green">▲ Слот пуст</div>');
      }
    } else {
      const d = V.ITEMS[it.id];
      const tname = { consumable: 'Расходуемое', quest: 'Предмет для задания', material: 'Материал', junk: 'Хлам' }[it.type] || '';
      h.push(`<div class="tt-sub">${tname}${it.count > 1 ? ' · ×' + it.count : ''}</div>`);
      if (d && d.desc) h.push(`<div class="tt-green">${d.desc}</div>`);
    }
    if (it.value) h.push(`<div class="tt-dim">Цена продажи: ${it.value} з.${it.count > 1 ? ' (за шт.)' : ''}</div>`);
    return h.join('');
  };
})(window.V);
