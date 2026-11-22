/**
 * Knapsack de elección múltiple resuelto EXACTO con programación dinámica.
 *
 * Cada alimento pendiente del día tiene varias opciones (mantener, ¾, ½,
 * cambiar por algo más ligero de su categoría, quitar), cada una con kcal y
 * un "costo de cambio" (qué tanto altera el plan: penaliza perder proteína,
 * quitar verdura, cambios que ya rechazaste, etc.).
 *
 * Minimiza:  Σ costo(opción_i) + λ · (presupuesto − Σ kcal)
 * sujeto a:  Σ kcal ≤ presupuesto
 *
 * λ pequeño hace que, a igual alteración, prefiera quedarse cerca de la meta
 * (no recortar de más). Complejidad O(n · opciones · kcal/paso): con 30
 * alimentos y 3000 kcal son ~200k operaciones (<5 ms en un teléfono).
 */
export const STEP = 5; // resolución en kcal
export const SLACK = 0.004; // costo por kcal que quedaría sin usar

export function optimize(items, budget) {
  const n = items.length;
  const U = items.map((it) => it.options.map((o) => Math.max(0, Math.round(o.kcal / STEP))));
  const maxSum = U.reduce((a, u) => a + Math.max(0, ...u), 0);
  const size = maxSum + 1;
  let cost = new Float64Array(size).fill(Infinity);
  cost[0] = 0;
  const choice = [];
  for (let i = 0; i < n; i++) {
    const next = new Float64Array(size).fill(Infinity);
    const ch = new Int16Array(size).fill(-1);
    const opts = items[i].options, u = U[i];
    for (let s = 0; s < size; s++) {
      const c = cost[s];
      if (c === Infinity) continue;
      for (let k = 0; k < opts.length; k++) {
        const t = s + u[k];
        if (t >= size) continue;
        const nc = c + opts[k].cost;
        if (nc < next[t] - 1e-9) { next[t] = nc; ch[t] = k; }
      }
    }
    cost = next;
    choice.push(ch);
  }
  const Bu = Math.floor(budget / STEP);
  let best = -1, bestScore = Infinity;
  for (let s = 0; s <= Math.min(Bu, maxSum); s++) {
    if (cost[s] === Infinity) continue;
    const score = cost[s] + SLACK * (Bu - s) * STEP;
    if (score < bestScore - 1e-9) { bestScore = score; best = s; }
  }
  let feasible = true;
  if (best < 0) {
    // Ni con el máximo ajuste cabe: devuelve el mínimo de kcal posible.
    feasible = false;
    for (let s = 0; s < size; s++) if (cost[s] < Infinity) { best = s; break; }
  }
  const pick = new Array(n);
  let s = best;
  for (let i = n - 1; i >= 0; i--) {
    const k = choice[i][s];
    pick[i] = items[i].options[k];
    s -= U[i][k];
  }
  return {
    choice: pick,
    total: pick.reduce((a, o) => a + o.kcal, 0),
    cost: pick.reduce((a, o) => a + o.cost, 0),
    feasible,
  };
}
