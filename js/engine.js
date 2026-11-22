// Lógica del día: qué toca, qué se comió, proyección y ajustes óptimos.
import { state, save, getDay, ensureDay } from './store.js';
import { planDayFor } from './plan.js';
import { FOODS } from './foods.js';
import { optimize } from './optimizer.js';
import { norm, sum, uid, addDays, r0 } from './util.js';

export const TOLERANCE = 15; // kcal de margen antes de avisar

function effective(base, mod) {
  if (!mod) return { ...base, base, mod: null };
  if (mod.type === 'swap') return { ...base, ...mod.swap, id: base.id, swaps: base.swaps, optional: base.optional, base, mod };
  return { ...base, kcal: base.kcal * mod.factor, protein: (base.protein || 0) * mod.factor, base, mod };
}

export function targetFor(profile, date) {
  return r0((profile.target || profile.plan?.dailyTarget || 2000) + (getDay(profile.id, date).adjust || 0));
}

export function dayView(profile, date) {
  const day = getDay(profile.id, date);
  const pd = planDayFor(profile, date);
  const target = targetFor(profile, date);
  const eatenBy = {};
  for (const e of day.entries) if (e.planItemId) eatenBy[e.planItemId] = e;
  const meals = (pd?.meals || []).map((m) => {
    const items = m.items.map((base) => {
      const mod = day.mods[base.id] || null;
      const eff = effective(base, mod);
      let status = 'pending';
      if (eatenBy[base.id]) status = 'eaten';
      else if (day.skipped[base.id]) status = 'skipped';
      else if (mod?.type === 'remove') status = 'removed';
      return { ...eff, status, entry: eatenBy[base.id] || null };
    });
    const extras = day.entries.filter((e) => !e.planItemId && e.meal === m.key);
    return { ...m, items, extras };
  });
  const keys = new Set(meals.map((m) => m.key));
  const extras = day.entries.filter((e) => !e.planItemId && !keys.has(e.meal));
  const consumed = r0(sum(day.entries, (e) => e.kcal));
  const plannedRemaining = r0(sum(meals.flatMap((m) => m.items).filter((i) => i.status === 'pending'), (i) => i.kcal));
  const projected = consumed + plannedRemaining;
  const protein = r0(sum(day.entries, (e) => e.protein));
  return { date, day, planDay: pd, target, meals, extras, consumed, plannedRemaining, projected, protein, over: projected - target };
}

// ---------- registro ----------
export function logEntry(profile, date, e) {
  const day = ensureDay(profile.id, date);
  const entry = { id: uid(), at: new Date().toISOString(), source: 'extra', protein: 0, category: 'otro', ...e };
  entry.kcal = r0(entry.kcal);
  entry.protein = Math.round((entry.protein || 0) * 10) / 10;
  if (entry.planItemId) day.entries = day.entries.filter((x) => x.planItemId !== entry.planItemId);
  day.entries.push(entry);
  if (entry.planItemId) delete day.skipped[entry.planItemId];
  save();
  return entry;
}

export function markEaten(profile, date, item, mealKey, factor = 1) {
  return logEntry(profile, date, {
    planItemId: item.id, meal: mealKey, source: item.mod?.type === 'swap' ? 'swap' : 'plan',
    food: item.food, qty: factor === 1 ? item.qty : `${factor}× ${item.qty}`,
    kcal: item.kcal * factor, protein: (item.protein || 0) * factor, category: item.category, factor,
  });
}

export function unmark(profile, date, itemId) {
  const day = ensureDay(profile.id, date);
  day.entries = day.entries.filter((x) => x.planItemId !== itemId);
  delete day.skipped[itemId];
  save();
}

export function skipItem(profile, date, itemId) {
  const day = ensureDay(profile.id, date);
  day.entries = day.entries.filter((x) => x.planItemId !== itemId);
  day.skipped[itemId] = true;
  save();
}

export function deleteEntry(profile, date, entryId) {
  const day = ensureDay(profile.id, date);
  day.entries = day.entries.filter((x) => x.id !== entryId);
  save();
}

export function setMod(profile, date, itemId, mod) {
  const day = ensureDay(profile.id, date);
  if (!mod || mod.type === 'keep') delete day.mods[itemId];
  else day.mods[itemId] = mod;
  save();
}

// ---------- alternativas ----------
const CAT_W = { proteina: 1.6, verdura: 2, leguminosa: 1.2, fruta: 1, lacteo: 1, carbohidrato: 0.8, grasa: 0.7, snack: 0.5, bebida: 0.6, platillo: 1, otro: 1 };
const SRC_COST = { plan: 1.5, mio: 2, base: 3.5 };

/** Alimentos de la misma categoría con menos calorías (primero los que sugiere el plan). */
export function swapCandidates(item, profile, max = 6) {
  const base = item.base || item;
  const out = [];
  const seen = new Set([norm(base.food)]);
  const add = (f, src) => {
    const k = norm(f.food);
    if (seen.has(k) || !(f.kcal >= 0) || f.kcal >= base.kcal * 0.95) return;
    seen.add(k);
    out.push({ food: f.food, qty: f.qty, kcal: f.kcal, protein: f.protein || 0, category: f.category, src });
  };
  (base.swaps || []).forEach((f) => add(f, 'plan'));
  const cat = base.category;
  if (cat && cat !== 'otro') {
    (profile.plan?.foods || []).filter((f) => f.category === cat).forEach((f) => add(f, 'plan'));
    state.custom.filter((f) => f.category === cat).forEach((f) => add(f, 'mio'));
    // De la base general: prioriza los que conservan proteína y no son ridículamente pequeños.
    FOODS.filter((f) => f.category === cat && f.kcal >= base.kcal * 0.25)
      .sort((a, b) => (b.protein || 0) - (a.protein || 0) || b.kcal - a.kcal)
      .forEach((f) => add(f, 'base'));
  }
  return out.slice(0, max);
}

const prefOf = (pid, food) => state.prefs[pid]?.[norm(food)] || {};
export function rejectPref(pid, food, type) {
  const P = (state.prefs[pid] ||= {});
  const k = norm(food);
  P[k] = P[k] || {};
  P[k][type] = (P[k][type] || 0) + 2;
  save();
}

const sameMod = (o, m) => m && o.type === m.type && (o.type !== 'swap' ? o.factor === m.factor : o.swap.food === m.swap?.food);

export function itemOptions(item, profile, locked) {
  const base = item.base || item;
  const P = base.protein || 0;
  const w = CAT_W[base.category] ?? 1;
  const pr = prefOf(profile.id, base.food);
  const loss = (p) => Math.max(0, P - p) * 0.25;
  const opts = [{ type: 'keep', factor: 1, kcal: base.kcal, protein: P, cost: 0, label: 'Mantener' }];
  if (!locked && base.kcal > 0) {
    opts.push({ type: 'reduce', factor: 0.75, kcal: base.kcal * 0.75, protein: P * 0.75, cost: 2 * w + loss(P * 0.75) + (pr.reduce || 0), label: '¾ de porción' });
    opts.push({ type: 'reduce', factor: 0.5, kcal: base.kcal * 0.5, protein: P * 0.5, cost: 5 * w + loss(P * 0.5) + (pr.reduce || 0), label: 'Media porción' });
    if (base.category !== 'verdura') {
      opts.push({ type: 'remove', factor: 0, kcal: 0, protein: 0, cost: (base.optional ? 3 : 9) * w + loss(0) + (pr.remove || 0), label: 'Quitar' });
    }
    for (const s of swapCandidates(base, profile)) {
      opts.push({ type: 'swap', factor: 1, kcal: s.kcal, protein: s.protein, swap: s,
        cost: SRC_COST[s.src] * Math.min(w, 1.3) + loss(s.protein) + (pr.swap || 0),
        label: `Cambiar por ${s.food}${s.qty ? ` (${s.qty})` : ''}` });
    }
  }
  // Lo que ya aceptaste antes no cuesta volver a elegirlo.
  for (const o of opts) if (sameMod(o, item.mod)) o.cost = 0;
  return opts;
}

/** Propuesta óptima para lo que queda del día. */
export function propose(profile, date, locks = new Set()) {
  const v = dayView(profile, date);
  const pending = v.meals.flatMap((m) => m.items.filter((i) => i.status === 'pending' || i.status === 'removed').map((i) => ({ ...i, mealName: m.name })));
  const budget = v.target - v.consumed;
  const items = pending.map((i) => ({ ref: i, options: itemOptions(i, profile, locks.has(i.id)) }));
  // Nunca proponer recortar más de la mitad de lo que queda ni bajar del mínimo diario:
  // si no alcanza, el resto del exceso se reparte en los próximos días.
  const planned = sum(items, (it) => it.options[0].kcal);
  const minRest = Math.min(planned, Math.max(planned * 0.5, (profile.floor || 1200) - v.consumed));
  const r = optimize(items, Math.max(0, budget, minRest));
  const rows = items.map((it, k) => ({ item: it.ref, opt: r.choice[k], changed: !sameMod(r.choice[k], it.ref.mod) && !(r.choice[k].type === 'keep' && !it.ref.mod) }));
  const after = r0(v.consumed + r.total);
  return {
    target: v.target, consumed: v.consumed, budget: r0(budget), before: v.projected, after,
    feasible: r.feasible && v.consumed <= v.target + TOLERANCE,
    excess: Math.max(0, after - v.target),
    rows, changes: rows.filter((x) => x.opt.type !== 'keep'),
  };
}

export function applyProposal(profile, date, prop) {
  for (const { item, opt } of prop.rows) {
    setMod(profile, date, item.id, opt.type === 'keep' ? null : { type: opt.type, factor: opt.factor, swap: opt.swap || null });
  }
}

/** Reparte un exceso en los próximos días (máx. 10% por día y nunca debajo del mínimo). */
export function spreadExcess(profile, fromDate, excess, days = 3) {
  const target = profile.target || profile.plan?.dailyTarget || 2000;
  const floor = profile.floor || 1200;
  const perDayCap = Math.min(target * 0.1, Math.max(0, target - floor));
  let left = excess;
  const res = [];
  for (let i = 1; i <= days && left > 1; i++) {
    const d = addDays(fromDate, i);
    const x = r0(Math.min(left / (days - i + 1), perDayCap));
    if (x <= 0) break;
    ensureDay(profile.id, d).adjust = (getDay(profile.id, d).adjust || 0) - x;
    res.push({ date: d, kcal: x });
    left -= x;
  }
  save();
  return { applied: res, left: r0(left) };
}
