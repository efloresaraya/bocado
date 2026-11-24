// Seguimiento de peso: registros por persona, tendencia (promedio 7 días) y gráfico SVG.
import { save } from './store.js';
import { esc, ymd, addDays, diffDays, parseYmd } from './util.js';

const round1 = (n) => Math.round(n * 10) / 10;

export function weights(p) {
  return [...(p.weights || [])].sort((a, b) => a.d.localeCompare(b.d));
}

export function addWeight(p, date, kg) {
  const list = (p.weights || []).filter((w) => w.d !== date);
  list.push({ d: date, kg: round1(kg) });
  p.weights = list.sort((a, b) => a.d.localeCompare(b.d));
  save();
}

export function removeWeight(p, date) {
  p.weights = (p.weights || []).filter((w) => w.d !== date);
  save();
}

/** Promedio de los registros de los 7 días que terminan en cada fecha (suaviza retención de líquido). */
export function trend(list) {
  return list.map((w, i) => {
    const win = list.slice(0, i + 1).filter((x) => diffDays(w.d, x.d) < 7);
    return { d: w.d, kg: round1(win.reduce((a, x) => a + x.kg, 0) / win.length) };
  });
}

/** Cambio entre el promedio actual y el de hace ~n días (null si no hay datos tan antiguos). */
function changeOver(tr, days) {
  if (tr.length < 2) return null;
  const last = tr[tr.length - 1];
  const target = addDays(last.d, -days);
  const past = [...tr].reverse().find((x) => x.d <= target);
  return past ? round1(last.kg - past.kg) : null;
}

export function stats(p) {
  const list = weights(p);
  if (!list.length) return null;
  const tr = trend(list);
  const last = list[list.length - 1];
  const bmi = p.heightCm ? round1(last.kg / (p.heightCm / 100) ** 2) : null;
  return {
    list, tr, last,
    first: list[0],
    avg: tr[tr.length - 1].kg,
    ch7: changeOver(tr, 7),
    ch30: changeOver(tr, 30),
    total: round1(last.kg - list[0].kg),
    toGoal: p.goalKg ? round1(tr[tr.length - 1].kg - p.goalKg) : null,
    bmi,
    daysSince: diffDays(ymd(), last.d),
  };
}

export const needsWeighIn = (p) => {
  if (p.weightSnooze && p.weightSnooze >= ymd()) return false;
  const list = weights(p);
  return !list.length || diffDays(ymd(), list[list.length - 1].d) >= 7;
};

const fmt = (d) => parseYmd(d).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' });
const signed = (n) => (n > 0 ? '+' : n < 0 ? '−' : '±') + Math.abs(n).toLocaleString('es-MX');

/** Gráfico de línea: puntos = registros; línea = promedio 7 días; guiones = meta. Un solo eje. */
export function chart(p, days = 90) {
  const all = weights(p);
  const from = addDays(ymd(), -days);
  const list = all.filter((w) => w.d >= from);
  if (list.length < 2) return '<p class="muted small">Con dos registros o más verás aquí tu gráfico.</p>';
  const tr = trend(all).filter((w) => w.d >= from);
  const W = 340, H = 180, L = 36, R = 10, T = 12, B = 24;
  const x0 = list[0].d, span = Math.max(1, diffDays(list[list.length - 1].d, x0));
  const vals = list.map((w) => w.kg).concat(p.goalKg ? [p.goalKg] : []);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = Math.max(0.5, (hi - lo) * 0.15);
  lo = Math.floor(lo - pad); hi = Math.ceil(hi + pad);
  const X = (d) => L + (diffDays(d, x0) / span) * (W - L - R);
  const Y = (kg) => T + (1 - (kg - lo) / (hi - lo)) * (H - T - B);
  const step = Math.max(1, Math.ceil((hi - lo) / 4));
  let grid = '';
  for (let v = lo; v <= hi; v += step) {
    grid += `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" class="wc-grid"/><text x="${L - 6}" y="${Y(v) + 4}" class="wc-ax" text-anchor="end">${v}</text>`;
  }
  const xt = [list[0].d, list[Math.floor((list.length - 1) / 2)].d, list[list.length - 1].d];
  const xl = [...new Set(xt)].map((d, i, a) => `<text x="${X(d)}" y="${H - 6}" class="wc-ax" text-anchor="${i === 0 ? 'start' : i === a.length - 1 ? 'end' : 'middle'}">${fmt(d)}</text>`).join('');
  const goal = p.goalKg && p.goalKg >= lo && p.goalKg <= hi
    ? `<line x1="${L}" x2="${W - R}" y1="${Y(p.goalKg)}" y2="${Y(p.goalKg)}" class="wc-goal"/><text x="${W - R}" y="${Y(p.goalKg) - 5}" class="wc-lbl" text-anchor="end">Meta ${p.goalKg} kg</text>` : '';
  const path = tr.map((w, i) => `${i ? 'L' : 'M'}${X(w.d).toFixed(1)},${Y(w.kg).toFixed(1)}`).join('');
  const dots = list.map((w) => `<circle cx="${X(w.d)}" cy="${Y(w.kg)}" r="3.5" class="wc-dot"/>`).join('');
  const lastT = tr[tr.length - 1];
  const data = JSON.stringify(list.map((w) => ({ d: w.d, kg: w.kg, t: tr.find((x) => x.d === w.d)?.kg, x: X(w.d) })));
  return `<div class="wchart">
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Peso de los últimos ${days} días: de ${list[0].kg} a ${list[list.length - 1].kg} kg" data-w='${esc(data)}' data-l="${L}" data-r="${W - R}" data-t="${T}" data-b="${H - B}">
      ${grid}${xl}${goal}
      <path d="${path}" class="wc-line"/>
      ${dots}
      <text x="${Math.min(X(lastT.d), W - R)}" y="${Y(lastT.kg) - 12}" class="wc-lbl" text-anchor="end">${lastT.kg} kg</text>
      <line class="wc-cross" x1="0" x2="0" y1="${T}" y2="${H - B}" visibility="hidden"/>
      <rect class="wc-hit" x="${L}" y="${T}" width="${W - L - R}" height="${H - T - B}"/>
    </svg>
    <div class="wc-tip" hidden></div>
    <div class="wc-legend"><span><i class="k-dot"></i>Registro</span><span><i class="k-line"></i>Promedio 7 días</span>${p.goalKg ? '<span><i class="k-goal"></i>Meta</span>' : ''}</div>
  </div>`;
}

/** Tooltip con línea vertical que se ajusta al registro más cercano (toque o mouse). */
export function bindChart(root) {
  const svg = root.querySelector('.wchart svg');
  if (!svg) return;
  const tip = root.querySelector('.wc-tip');
  const cross = svg.querySelector('.wc-cross');
  const pts = JSON.parse(svg.dataset.w);
  const move = (ev) => {
    const r = svg.getBoundingClientRect();
    const vx = ((ev.clientX - r.left) / r.width) * svg.viewBox.baseVal.width;
    const pt = pts.reduce((a, b) => (Math.abs(b.x - vx) < Math.abs(a.x - vx) ? b : a));
    cross.setAttribute('x1', pt.x); cross.setAttribute('x2', pt.x); cross.setAttribute('visibility', 'visible');
    tip.hidden = false;
    tip.replaceChildren();
    const v = document.createElement('b'); v.textContent = `${pt.kg} kg`;
    const s = document.createElement('span'); s.textContent = ` · promedio ${pt.t} kg · ${fmt(pt.d)}`;
    tip.append(v, s);
    const left = (pt.x / svg.viewBox.baseVal.width) * r.width;
    tip.style.left = `${Math.max(0, Math.min(left - tip.offsetWidth / 2, r.width - tip.offsetWidth))}px`;
  };
  const hide = () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); };
  svg.addEventListener('pointermove', move);
  svg.addEventListener('pointerdown', move);
  svg.addEventListener('pointerleave', hide);
}

export function summaryHtml(p) {
  const s = stats(p);
  if (!s) return '<p class="muted">Aún no registras tu peso.</p>';
  const tile = (v, l) => `<div><b>${v}</b><span>${l}</span></div>`;
  return `<div class="sum-row w4">
    ${tile(`${s.last.kg}`, `kg · ${fmt(s.last.d)}`)}
    ${tile(s.ch7 == null ? '—' : signed(s.ch7), '7 días')}
    ${tile(s.ch30 == null ? '—' : signed(s.ch30), '30 días')}
    ${tile(s.toGoal == null ? '—' : s.toGoal <= 0 ? '✓' : s.toGoal, s.toGoal == null ? 'sin meta' : s.toGoal <= 0 ? 'meta lograda' : 'kg a la meta')}
  </div>
  <p class="muted small">Desde el ${fmt(s.first.d)}: <b>${signed(s.total)} kg</b>${s.bmi ? ` · IMC ${s.bmi}` : ''}. El promedio de 7 días suaviza los cambios diarios por agua.</p>`;
}

export function tableHtml(p) {
  const list = weights(p).reverse().slice(0, 30);
  if (!list.length) return '';
  const tr = trend(weights(p));
  return `<details class="wtable"><summary>Ver registros (${(p.weights || []).length})</summary>
    <table><thead><tr><th>Fecha</th><th>Peso</th><th>Promedio 7 d</th><th></th></tr></thead><tbody>
    ${list.map((w) => `<tr><td>${fmt(w.d)}</td><td>${w.kg} kg</td><td>${tr.find((x) => x.d === w.d)?.kg ?? ''} kg</td><td><button class="icon sm" data-act="w-del" data-d="${w.d}" aria-label="Borrar registro">✕</button></td></tr>`).join('')}
    </tbody></table></details>`;
}
