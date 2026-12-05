import { $, $$, esc, ymd, addDays, parseYmd, fmtDate, nowMin, hmToMin, num, norm, r0, sum, download } from './util.js';
import { state, save, activeProfile, addProfile, getDay, replaceState, onSave } from './store.js';
import * as G from './google.js';
import * as WT from './weight.js';
import { FOODS, CATEGORIES, guessCategory } from './foods.js';
import { PROMPT, EXAMPLE, parsePlanText, normalizeImport, planFoods, planDayFor } from './plan.js';
import { dayView, markEaten, unmark, skipItem, logEntry, deleteEntry, setMod, swapCandidates, propose, applyProposal, spreadExcess, rejectPref, targetFor, TOLERANCE } from './engine.js';
import { enableNotifications, scheduleToday, buildICS, setToast } from './notify.js';

const ui = { tab: 'hoy', date: ymd(), month: ymd().slice(0, 7), locks: new Set(), pendingImport: null };
const P = () => activeProfile();
const catLabel = (c) => CATEGORIES[c] || 'Otro';

// ---------------- helpers de UI ----------------
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 4000);
}
setToast(toast);

function openSheet(html) {
  $('#sheet-body').innerHTML = html;
  $('#sheet').classList.add('open');
  $('#sheet').setAttribute('aria-hidden', 'false');
  $('#sheet-body').scrollTop = 0;
}
function closeSheet() {
  $('#sheet').classList.remove('open');
  $('#sheet').setAttribute('aria-hidden', 'true');
}

function bar(value, target) {
  const pct = target > 0 ? Math.min(100, (value / target) * 100) : 0;
  const cls = value > target + TOLERANCE ? 'over' : value >= target * 0.9 ? 'near' : '';
  return `<div class="bar ${cls}"><span style="width:${pct}%"></span></div>`;
}

// ---------------- render ----------------
function avatar(p, cls = '') {
  return p.photo
    ? `<img class="av ${cls}" src="${esc(p.photo)}" alt="" referrerpolicy="no-referrer">`
    : `<span class="av ini ${cls}" aria-hidden="true">${esc((p.name || '?').trim().charAt(0).toUpperCase())}</span>`;
}

function render() {
  const p = P();
  $('#who').innerHTML = `${avatar(p)}<span>${esc(p.name)}</span>`;
  $$('#nav button').forEach((b) => b.classList.toggle('active', b.dataset.tab === ui.tab));
  const views = { hoy: viewHoy, calendario: viewCalendar, diario: viewDiary, plan: viewPlan, perfil: viewProfile };
  $('#main').innerHTML = (views[ui.tab] || viewHoy)();
  WT.bindChart($('#main'));
  history.replaceState(null, '', '#' + ui.tab);
}

function viewHoy() {
  const p = P();
  const d = ui.date;
  const today = ymd();
  const v = dayView(p, d);
  const day = v.day;
  const left = v.target - v.consumed;
  let h = `
  <div class="datebar">
    <button class="icon" data-act="day-prev" aria-label="Día anterior">‹</button>
    <div class="date-title">${d === today ? 'Hoy' : esc(fmtDate(d, { weekday: 'long' }))}<small>${esc(fmtDate(d, { day: 'numeric', month: 'long' }))}${v.planDay ? ` · ${esc(v.planDay.label)}` : ''}</small></div>
    <button class="icon" data-act="day-next" aria-label="Día siguiente">›</button>
  </div>
  ${d !== today ? '<button class="link center" data-act="day-today">Volver a hoy</button>' : ''}
  <section class="card summary">
    <div class="sum-row">
      <div><b>${v.consumed}</b><span>comido</span></div>
      <div><b class="${left < 0 ? 'neg' : ''}">${left}</b><span>${left < 0 ? 'de más' : 'restan'}</span></div>
      <div><b>${v.target}</b><span>meta${day.adjust ? ` (${day.adjust > 0 ? '+' : ''}${day.adjust})` : ''}</span></div>
    </div>
    ${bar(v.consumed, v.target)}
    <p class="muted small">${v.planDay ? `Si sigues el plan terminas en <b>${v.projected}</b> kcal` : 'Sin plan para este día'}${v.protein ? ` · ${v.protein} g proteína` : ''}</p>
  </section>`;

  if (v.over > TOLERANCE) {
    h += `<section class="card alert">
      <p><b>Te pasarías por ${v.over} kcal.</b> Calculé el ajuste con menos cambios para lo que queda del día.</p>
      <button class="btn primary" data-act="adjust">Ver ajuste sugerido</button>
    </section>`;
  } else if (day.adjust < 0 && d >= today) {
    h += `<p class="note">Meta reducida ${-day.adjust} kcal para compensar un día anterior.</p>`;
  }

  if (d === today && WT.needsWeighIn(p)) {
    h += `<section class="card ask"><p><b>¿Cuánto pesas hoy?</b> <span class="muted small">Pésate en ayunas, una vez por semana basta.</span></p>
      <div class="row"><button class="btn primary" data-act="w-add">Registrar peso</button><button class="btn ghost" data-act="w-snooze">Ahora no</button></div></section>`;
  }
  if (G.needsSync() && d === today) {
    h += `<button class="card sync" data-act="g-sync">☁ <b>Sincronizar con Google</b><span class="muted small"> · respaldo y eventos de los próximos días</span></button>`;
  }

  // Preguntas "¿qué comiste?"
  const nm = nowMin();
  const delay = Number(state.settings.askDelay) || 30;
  const asks = v.meals.filter((m) => m.items.some((i) => i.status === 'pending') && !m.extras.length &&
    !m.items.some((i) => i.status === 'eaten') && (d < today || (d === today && nm >= hmToMin(m.time) + delay)));
  for (const m of asks.slice(0, 2)) {
    h += `<section class="card ask">
      <p><b>¿Qué comiste en ${esc(m.name)}?</b> <span class="muted">(${esc(m.time)})</span></p>
      <div class="row wrap">
        <button class="btn primary" data-act="ci-plan" data-meal="${m.key}">Lo del plan</button>
        <button class="btn" data-act="ci-other" data-meal="${m.key}">Otra cosa</button>
        <button class="btn ghost" data-act="ci-none" data-meal="${m.key}">No comí</button>
      </div>
    </section>`;
  }

  for (const m of v.meals) {
    const mk = r0(sum(m.items.filter((i) => i.status !== 'removed' && i.status !== 'skipped'), (i) => (i.entry ? i.entry.kcal : i.kcal)) + sum(m.extras, (e) => e.kcal));
    h += `<section class="card meal">
      <header><div><b>${esc(m.name)}</b> <span class="muted">${esc(m.time)}</span></div><span class="kcal">${mk} kcal</span></header>
      ${m.items.map((i) => itemRow(i, m.key)).join('')}
      ${m.extras.map(entryRow).join('')}
      <button class="link" data-act="log" data-meal="${m.key}">+ Comí otra cosa</button>
    </section>`;
  }
  if (v.extras.length) {
    h += `<section class="card meal"><header><b>Fuera de horario</b></header>${[...v.extras].sort((a, b) => a.at.localeCompare(b.at)).map(entryRow).join('')}</section>`;
  }
  if (!p.plan) {
    h += `<section class="card empty"><p><b>Aún no tienes plan.</b></p><p class="muted">Pide a Claude o ChatGPT tu plan y cárgalo aquí. Mientras, puedes registrar lo que comes.</p>
      <button class="btn primary" data-act="go" data-tab="plan">Cargar plan</button></section>`;
  }
  h += `<button class="fab" data-act="log" aria-label="Registrar comida">+</button>`;
  return h;
}

function itemRow(i, mealKey) {
  const badge = i.mod ? (i.mod.type === 'swap' ? '<span class="tag swap">cambio</span>' : i.mod.type === 'remove' ? '<span class="tag rm">quitado</span>' : `<span class="tag red">${i.mod.factor === 0.5 ? '½' : '¾'} porción</span>`) : '';
  const kc = i.entry ? i.entry.kcal : i.kcal;
  const icon = { eaten: '✓', skipped: '–', removed: '×', pending: '' }[i.status];
  return `<div class="item st-${i.status}">
    <button class="tick" data-act="toggle" data-id="${i.id}" data-meal="${mealKey}" aria-label="Marcar como comido">${icon}</button>
    <div class="it-main" data-act="item" data-id="${i.id}" data-meal="${mealKey}">
      <div class="it-name">${esc(i.food)} ${badge}</div>
      <div class="it-sub">${esc(i.entry?.qty || i.qty)}${i.optional ? ' · opcional' : ''}${i.mod && i.mod.type === 'swap' ? ` · en vez de ${esc(i.base.food)}` : ''}</div>
    </div>
    <div class="it-kcal">${r0(kc)}</div>
  </div>`;
}

function entryRow(e) {
  return `<div class="item st-eaten extra">
    <span class="tick">✓</span>
    <div class="it-main"><div class="it-name">${esc(e.food)}</div><div class="it-sub">${esc(new Date(e.at).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' }))} · ${e.qty ? esc(e.qty) + ' · ' : ''}${esc(catLabel(e.category))}</div></div>
    <div class="it-kcal">${r0(e.kcal)}</div>
    <button class="icon sm" data-act="del-entry" data-id="${e.id}" aria-label="Borrar">✕</button>
  </div>`;
}

function viewCalendar() {
  const p = P();
  const [y, m] = ui.month.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const startPad = (first.getDay() + 6) % 7; // lunes primero
  const daysIn = new Date(y, m, 0).getDate();
  const today = ymd();
  let cells = '';
  for (let i = 0; i < startPad; i++) cells += '<div></div>';
  for (let dd = 1; dd <= daysIn; dd++) {
    const d = `${ui.month}-${String(dd).padStart(2, '0')}`;
    const day = getDay(p.id, d);
    const total = r0(sum(day.entries, (e) => e.kcal));
    const tgt = targetFor(p, d);
    const hasPlan = !!planDayFor(p, d);
    let cls = hasPlan ? 'plan' : '';
    if (day.entries.length) cls = total > tgt + TOLERANCE ? 'over' : total >= tgt * 0.8 ? 'ok' : 'low';
    cells += `<button class="cal-d ${cls} ${d === today ? 'today' : ''}" data-act="cal-day" data-date="${d}">
      <span>${dd}</span>${day.entries.length ? `<small>${total}</small>` : hasPlan && d >= today ? '<i></i>' : ''}</button>`;
  }
  const title = first.toLocaleDateString('es-MX', { month: 'long', year: 'numeric' });
  // Resumen semanal
  const last7 = [...Array(7)].map((_, i) => addDays(today, -i)).filter((d) => getDay(p.id, d).entries.length);
  const avg = last7.length ? r0(sum(last7, (d) => sum(getDay(p.id, d).entries, (e) => e.kcal)) / last7.length) : 0;
  const overDays = last7.filter((d) => sum(getDay(p.id, d).entries, (e) => e.kcal) > targetFor(p, d) + TOLERANCE).length;
  return `
  <div class="datebar">
    <button class="icon" data-act="mon-prev" aria-label="Mes anterior">‹</button>
    <div class="date-title cap">${esc(title)}</div>
    <button class="icon" data-act="mon-next" aria-label="Mes siguiente">›</button>
  </div>
  <section class="card">
    <div class="cal-head">${['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((x) => `<span>${x}</span>`).join('')}</div>
    <div class="cal">${cells}</div>
    <div class="legend"><span class="dot ok"></span>en meta <span class="dot over"></span>excedido <span class="dot low"></span>bajo / incompleto <span class="dot plan"></span>con plan</div>
  </section>
  <section class="card">
    <p><b>Últimos 7 días</b></p>
    <p class="muted">${last7.length ? `Promedio ${avg} kcal en ${last7.length} días registrados · ${overDays} día(s) excedido(s).` : 'Aún no hay registros.'}</p>
  </section>
  <button class="btn block" data-act="ics">📅 Agregar recordatorios al calendario del teléfono</button>`;
}

function viewWeight(p) {
  return `<h2 class="h">Peso</h2>
  <section class="card summary">
    ${WT.summaryHtml(p)}
    ${WT.chart(p)}
    <div class="row wrap"><button class="btn primary grow" data-act="w-add">+ Registrar peso</button><button class="btn" data-act="w-goal">Meta y estatura</button></div>
    ${WT.tableHtml(p)}
  </section>`;
}

function viewDiary() {
  const p = P();
  const L = state.logs[p.id] || {};
  const dates = Object.keys(L).filter((d) => L[d].entries.length).sort().reverse().slice(0, 60);
  if (!dates.length) return viewWeight(p) + `<h2 class="h">Comidas</h2><section class="card empty"><p><b>Tu diario está vacío.</b></p><p class="muted">Marca lo que comes en "Hoy" y aparecerá aquí.</p></section>`;
  return viewWeight(p) + `<h2 class="h">Comidas de ${esc(p.name)}</h2>` + dates.map((d) => {
    const day = L[d];
    const total = r0(sum(day.entries, (e) => e.kcal));
    const tgt = targetFor(p, d);
    const entries = [...day.entries].sort((a, b) => a.at.localeCompare(b.at));
    return `<details class="card day">
      <summary><div><b class="cap">${esc(fmtDate(d, { weekday: 'short', day: 'numeric', month: 'short' }))}</b><span class="muted"> · ${total} / ${tgt} kcal</span></div>${bar(total, tgt)}</summary>
      ${entries.map((e) => `<div class="item st-eaten extra"><span class="time">${new Date(e.at).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}</span>
        <div class="it-main"><div class="it-name">${esc(e.food)}</div><div class="it-sub">${esc(e.qty || '')} ${e.source === 'extra' ? '· fuera del plan' : e.source === 'swap' ? '· cambio' : ''}</div></div>
        <div class="it-kcal">${r0(e.kcal)}</div></div>`).join('')}
      <button class="link" data-act="cal-day" data-date="${d}">Abrir este día</button>
    </details>`;
  }).join('');
}

function viewPlan() {
  const p = P();
  if (!p.plan) {
    return `<h2 class="h">Plan de ${esc(p.name)}</h2>
    <section class="card">
      <ol class="steps">
        <li>Copia el prompt de abajo.</li>
        <li>Pégalo en <b>Claude</b> o <b>ChatGPT</b> junto con tu plan (o pídele que te haga uno).</li>
        <li>Copia la respuesta y pégala aquí.</li>
      </ol>
      <button class="btn block" data-act="copy-prompt">📋 Copiar prompt</button>
      <button class="btn primary block" data-act="import">Pegar / cargar plan</button>
      <button class="link center" data-act="example">Probar con un plan de ejemplo</button>
    </section>`;
  }
  const pl = p.plan;
  const modeTxt = { cycle: `ciclo de ${pl.days.length} día(s)`, weekday: 'por día de la semana', date: 'por fechas' }[pl.mode];
  return `<h2 class="h">Plan de ${esc(p.name)}</h2>
  <section class="card">
    <p><b>${esc(pl.name)}</b></p>
    <p class="muted">${modeTxt} · ~${pl.avgKcal} kcal/día · meta ${p.target || pl.dailyTarget}</p>
    <label class="field">Empieza el <input type="date" data-change="plan-start" value="${esc(p.planStart)}"></label>
    ${pl.warnings?.length ? `<details class="warn"><summary>${pl.warnings.length} aviso(s) al importar</summary><ul>${pl.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></details>` : ''}
    <div class="row wrap">
      <button class="btn" data-act="import">Reemplazar</button>
      <button class="btn" data-act="share-plan">Compartir</button>
      <button class="btn ghost" data-act="del-plan">Quitar</button>
    </div>
  </section>
  ${pl.days.map((d) => `<details class="card day"><summary><b>${esc(d.label)}</b><span class="muted"> · ${r0(sum(d.meals, (m) => sum(m.items, (i) => i.kcal)))} kcal</span></summary>
    ${d.meals.map((m) => `<p class="meal-h">${esc(m.time)} · ${esc(m.name)}</p>${m.items.map((i) => `<div class="item plain"><div class="it-main"><div class="it-name">${esc(i.food)}</div><div class="it-sub">${esc(i.qty)} · ${esc(catLabel(i.category))}${i.swaps.length ? ` · ${i.swaps.length} alternativa(s)` : ''}</div></div><div class="it-kcal">${r0(i.kcal)}</div></div>`).join('')}`).join('')}
  </details>`).join('')}`;
}

function viewProfile() {
  const p = P();
  const notifState = !('Notification' in window) ? 'No disponible en este navegador' : Notification.permission === 'granted' && state.settings.notify ? 'Activadas' : Notification.permission === 'denied' ? 'Bloqueadas (actívalas en ajustes del teléfono)' : 'Desactivadas';
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  return `<h2 class="h">Personas</h2>
  ${state.profiles.map((x) => `<section class="card ${x.id === p.id ? 'sel' : ''}">
    <div class="row between">${avatar(x, 'lg')}<input class="name grow" data-change="pname" data-id="${x.id}" value="${esc(x.name)}" aria-label="Nombre">
      ${x.id === p.id ? '<span class="tag">activa</span>' : `<button class="btn sm" data-act="use-profile" data-id="${x.id}">Usar</button>`}</div>
    <div class="row">
      <label class="field">Meta kcal <input type="number" inputmode="numeric" data-change="ptarget" data-id="${x.id}" value="${x.target || ''}"></label>
      <label class="field">Mínimo diario <input type="number" inputmode="numeric" data-change="pfloor" data-id="${x.id}" value="${x.floor || ''}"></label>
    </div>
    ${x.googleEmail ? `<p class="muted small">Cuenta de Google: ${esc(x.googleEmail)}</p>` : ''}
    ${state.profiles.length > 1 ? `<button class="link danger" data-act="del-profile" data-id="${x.id}">Eliminar persona</button>` : ''}
  </section>`).join('')}
  <button class="btn block" data-act="add-profile">+ Agregar persona</button>
  <p class="muted small">Lo ideal: cada quien instala la app en su teléfono. Si comparten teléfono, agrega a ambos aquí; los recordatorios incluyen el nombre.</p>

  <h2 class="h">Recordatorios</h2>
  <section class="card">
    <p>Notificaciones: <b>${notifState}</b></p>
    ${isIOS && !standalone ? '<p class="note">En iPhone primero instala la app: botón Compartir → “Agregar a inicio”.</p>' : ''}
    <button class="btn" data-act="notif">Activar notificaciones</button>
    <label class="field">Preguntar qué comí
      <select data-change="askDelay">${[15, 30, 45, 60, 90].map((n) => `<option value="${n}" ${Number(state.settings.askDelay) === n ? 'selected' : ''}>${n} min después</option>`).join('')}</select></label>
    <p class="muted small">Las notificaciones de la app funcionan mientras está abierta o en segundo plano. Para avisos garantizados aunque el teléfono la cierre, agrega los recordatorios al calendario:</p>
    <button class="btn block" data-act="ics">📅 Descargar recordatorios (.ics, 14 días)</button>
  </section>

  <h2 class="h">Google</h2>
  ${viewGoogle()}

  <h2 class="h">Respaldo</h2>
  <section class="card">
    <p class="muted small">${G.g.connected && G.g.drive ? 'Además del respaldo en Google Drive, puedes guardar una copia como archivo.' : 'Tus datos viven solo en este teléfono. Haz un respaldo de vez en cuando o conecta Google Drive.'}</p>
    <div class="row wrap"><button class="btn" data-act="backup">Exportar respaldo</button>
    <label class="btn">Importar respaldo<input type="file" accept=".json,application/json" data-change="restore" hidden></label></div>
  </section>
  <p class="muted small center">Bocado · las calorías son estimaciones. Consulta a un profesional de la salud para metas personalizadas.</p>`;
}

function ago(t) {
  if (!t) return 'nunca';
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? 'hace un momento' : m < 60 ? `hace ${m} min` : m < 1440 ? `hace ${Math.round(m / 60)} h` : `hace ${Math.round(m / 1440)} día(s)`;
}

function viewGoogle() {
  const g = G.g;
  if (!g.connected) {
    return `<section class="card">
      <p><b>Conecta tu cuenta de Google</b> para:</p>
      <ul class="steps small"><li><b>Drive:</b> respaldo automático y los mismos datos en otros dispositivos con tu cuenta.</li>
      <li><b>Calendar:</b> cada comida como evento con aviso, aunque la app esté cerrada.</li></ul>
      <p class="muted small">Cada quien conecta su propia cuenta. Bocado solo ve su carpeta oculta en Drive (no tus archivos) y solo crea sus propios eventos.</p>
      <button class="btn primary block" data-act="g-connect">Conectar con Google</button>
    </section>`;
  }
  const chk = (key, label, extra = '') => `<label class="check"><input type="checkbox" data-change="g-opt" data-key="${key}" ${g[key] ? 'checked' : ''} ${extra}> ${label}</label>`;
  const calIds = new Set(g.calProfiles || [state.activeId]);
  return `<section class="card">
    <div class="row">${g.picture ? `<img class="av lg" src="${esc(g.picture)}" alt="" referrerpolicy="no-referrer">` : ''}<p class="grow">Conectado${g.name ? ` como <b>${esc(g.name)}</b>` : ''}${g.email ? `<br><span class="muted small">${esc(g.email)}</span>` : ''}</p></div>
    ${!g.name ? '<p class="note">Toca “Volver a conectar” para traer tu nombre y foto de Google.</p>' : ''}
    ${state.profiles.length > 1 ? `<label class="field">Esta cuenta es de <select data-change="g-owner">${state.profiles.map((x) => `<option value="${x.id}" ${x.id === g.profileId ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>` : ''}
    ${chk('drive', 'Respaldo y sincronización en Google Drive', g.canDrive ? '' : 'disabled')}
    ${chk('calendar', 'Comidas como eventos en Google Calendar', g.canCal ? '' : 'disabled')}
    ${g.calendar && state.profiles.length > 1 ? `<p class="lbl">Eventos de:</p>${state.profiles.map((x) => `<label class="check"><input type="checkbox" data-change="g-calprof" data-id="${x.id}" ${calIds.has(x.id) ? 'checked' : ''}> ${esc(x.name)}</label>`).join('')}` : ''}
    ${g.calendar ? chk('ask', 'Agregar evento “¿Qué comiste?” después de cada comida') : ''}
    ${!g.canDrive || !g.canCal ? '<p class="note">No diste todos los permisos. Toca “Volver a conectar” y marca las casillas de Drive y Calendar.</p>' : ''}
    <p class="muted small">Última sincronización: ${ago(g.lastSyncAt)}${g.lastError ? ` · <span class="neg">${esc(g.lastError)}</span>` : ''}</p>
    <button class="btn primary block" data-act="g-sync">☁ Sincronizar ahora</button>
    <div class="row wrap">
      <button class="btn" data-act="g-connect">Volver a conectar</button>
      ${Object.keys(g.events || {}).length ? '<button class="btn ghost" data-act="g-clear">Quitar eventos</button>' : ''}
      <button class="btn ghost" data-act="g-disconnect">Desconectar</button>
    </div>
  </section>`;
}

function sheetWeight() {
  const p = P();
  const last = WT.weights(p).slice(-1)[0];
  openSheet(`<h3>Registrar peso</h3>
  <form id="wform" class="form">
    <div class="row">
      <label class="field">Peso (kg) <input name="kg" type="number" step="0.1" min="25" max="350" inputmode="decimal" required value="${last ? last.kg : ''}"></label>
      <label class="field">Fecha <input name="d" type="date" required value="${ymd()}" max="${ymd()}"></label>
    </div>
    <button class="btn primary block" type="submit">Guardar</button>
  </form>`);
  setTimeout(() => { const i = $('#wform').kg; i.focus(); i.select(); }, 250);
}

function sheetGoal() {
  const p = P();
  openSheet(`<h3>Meta y estatura</h3>
  <form id="gform" class="form">
    <div class="row">
      <label class="field">Peso meta (kg) <input name="goal" type="number" step="0.1" min="25" max="350" inputmode="decimal" value="${p.goalKg || ''}"></label>
      <label class="field">Estatura (cm) <input name="h" type="number" step="1" min="100" max="230" inputmode="numeric" value="${p.heightCm || ''}"></label>
    </div>
    <p class="muted small">La estatura solo se usa para calcular el IMC.</p>
    <button class="btn primary block" type="submit">Guardar</button>
  </form>`);
}

let syncTimer = null;
async function doSync(interactive) {
  if (!G.g.connected) return;
  if (!G.hasToken()) { G.startAuth(interactive ? 'sync' : 'silent'); return; } // en la web, 'silent' no hace nada
  if (interactive) toast('Sincronizando con Google…');
  try {
    if (!G.g.name && await G.fetchProfile()) save();
    const r = await G.syncAll();
    if (r.drive === 'descargado' || r.drive === 'combinado') { scheduleToday(); }
    if (r.cal?.pending) { clearTimeout(syncTimer); syncTimer = setTimeout(() => doSync(false), 20000); }
    render();
    if (interactive || r.drive === 'descargado' || r.drive === 'combinado') {
      const parts = [];
      if (r.drive) parts.push(`Drive: ${r.drive}`);
      if (r.cal) parts.push(`Calendar: ${r.cal.up} evento(s) listos${r.cal.del ? `, ${r.cal.del} quitados` : ''}${r.cal.pending ? `, faltan ${r.cal.pending} (sigo en un momento)` : ''}`);
      if (r.calError) parts.push(r.calError);
      toast(parts.join(' · ') || 'Sincronizado ✓');
    }
  } catch (e) {
    render();
    if (G.isAuthError(e)) { if (interactive) G.startAuth('sync'); }
    else if (interactive) toast('No se pudo sincronizar: ' + e.message);
  }
}
onSave(() => {
  if (!G.g.connected || (!G.hasToken() && !G.isNative())) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => doSync(false), 6000);
});

// ---------------- sheets ----------------
function findItem(id) {
  const v = dayView(P(), ui.date);
  for (const m of v.meals) for (const i of m.items) if (i.id === id) return { item: i, meal: m };
  return {};
}

function eatItem(id, mealKey, factor) {
  let { item } = findItem(id);
  if (!item) return;
  if (item.mod?.type === 'remove') { setMod(P(), ui.date, id, null); item = findItem(id).item; }
  markEaten(P(), ui.date, item, mealKey, factor);
}

function sheetItem(id) {
  const { item, meal } = findItem(id);
  if (!item) return;
  const cands = swapCandidates(item, P(), 8);
  const done = item.status === 'eaten' || item.status === 'skipped';
  openSheet(`<h3>${esc(item.food)}</h3>
  <p class="muted">${esc(item.qty)} · ${r0(item.kcal)} kcal · ${esc(catLabel(item.category))} · ${esc(meal.name)}</p>
  <p class="lbl">¿Cuánto comiste?</p>
  <div class="row wrap">${[0.5, 0.75, 1, 1.5, 2].map((f) => `<button class="btn ${f === 1 ? 'primary' : ''}" data-act="eat" data-id="${id}" data-meal="${meal.key}" data-f="${f}">${f === 0.5 ? '½' : f === 0.75 ? '¾' : f === 1.5 ? '1½' : f}</button>`).join('')}</div>
  ${done ? `<button class="btn block" data-act="unmark" data-id="${id}">Desmarcar</button>` : `<button class="btn ghost block" data-act="skip" data-id="${id}">No lo comí</button>`}
  ${item.status !== 'eaten' ? `
    <p class="lbl">Cambiar por algo más ligero (${esc(catLabel(item.category))})</p>
    ${cands.length ? cands.map((c, k) => `<button class="opt" data-act="swap" data-id="${id}" data-k="${k}"><span>${esc(c.food)} <small class="muted">${esc(c.qty || '')}${c.src === 'plan' ? ' · del plan' : ''}</small></span><b>${r0(c.kcal)} <small class="neg">−${r0((item.base || item).kcal - c.kcal)}</small></b></button>`).join('') : '<p class="muted small">No hay alternativas más ligeras en esta categoría.</p>'}
    <div class="row wrap">
      ${item.mod ? `<button class="btn" data-act="restore" data-id="${id}">Volver al original</button>` : ''}
      <button class="btn" data-act="reduce" data-id="${id}" data-f="0.5">Media porción</button>
      ${item.category !== 'verdura' ? `<button class="btn ghost" data-act="remove" data-id="${id}">Quitar de hoy</button>` : ''}
    </div>` : ''}`);
  sheetItem.cands = cands;
}

function allFoods() {
  const seen = new Set();
  const out = [];
  for (const [list, src] of [[state.custom, 'mio'], [planFoods(P().plan), 'plan'], [FOODS, 'base']]) {
    for (const f of list) {
      const k = norm(f.food) + '|' + norm(f.qty);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ ...f, src, _k: norm(f.food) });
    }
  }
  return out;
}

const hhmm = (min) => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
/** Comida del plan más cercana a una hora (±60 min); si no hay, es "fuera de horario". */
function mealForTime(meals, min) {
  let best = null, bd = 61;
  for (const m of meals) { const d = Math.abs(hmToMin(m.time) - min); if (d < bd) { bd = d; best = m; } }
  return best ? best.key : '';
}

function sheetLog(mealKey, replace = false) {
  const v = dayView(P(), ui.date);
  const meal = v.meals.find((m) => m.key === mealKey);
  const time = ui.date === ymd() ? hhmm(nowMin()) : meal ? meal.time : '12:00';
  const preset = mealKey || mealForTime(v.meals, hmToMin(time));
  ui.logMealManual = !!mealKey;
  openSheet(`<h3>¿Qué estás comiendo?</h3>
  <label class="field timefield">Hora <input type="time" name="time" form="logform" value="${time}" data-input="logtime" required></label>
  <input class="search" id="q" placeholder="Escribe: taco, manzana, refresco…" autocomplete="off" data-input="search">
  <div id="results" class="results"></div>
  <form id="logform" class="form" hidden>
    <p class="lbl" id="formtitle"></p>
    <label class="field wide">Alimento <input name="food" required placeholder="Ej. Tacos al pastor"></label>
    <div class="row">
      <label class="field">Porción <input name="qty" placeholder="1 pieza"></label>
      <label class="field">Porciones <input name="mult" type="number" step="0.5" min="0.5" value="1" inputmode="decimal"></label>
    </div>
    <div class="row">
      <label class="field">kcal por porción <input name="kcal" type="number" inputmode="numeric" min="0" required></label>
      <label class="field">Proteína g <input name="protein" type="number" inputmode="decimal" value="0"></label>
    </div>
    <div class="row">
      <label class="field">Categoría <select name="category">${Object.entries(CATEGORIES).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select></label>
      <label class="field">Cuenta como <select name="meal" data-input="logmeal">${v.meals.map((m) => `<option value="${m.key}" ${m.key === preset ? 'selected' : ''}>${esc(m.name)} ${esc(m.time)}</option>`).join('')}<option value="" ${!preset ? 'selected' : ''}>Fuera de horario</option></select></label>
    </div>
    ${v.meals.length ? `<label class="check"><input type="checkbox" name="replace" ${replace ? 'checked' : ''}> Reemplaza lo que faltaba de esa comida</label>` : ''}
    <label class="check"><input type="checkbox" name="saveMine"> Guardar en mis alimentos</label>
    <p class="total" id="logtotal"></p>
    <div class="row"><button class="btn ghost" type="button" data-act="log-back">‹ Buscar otro</button><button class="btn primary grow" type="submit">Guardar</button></div>
  </form>`);
  renderResults('');
  setTimeout(() => $('#q')?.focus(), 250);
}

function showLogForm(title) {
  const f = $('#logform');
  f.hidden = false;
  $('#formtitle').textContent = title;
  $('#q').hidden = true;
  $('#results').hidden = true;
  updateLogTotal();
}

// Base de productos chilenos (Open Food Facts): se descarga la primera vez que se busca.
const STORE_NAMES = { jumbo: 'Jumbo', 'santa-isabel': 'Santa Isabel', lider: 'Líder', unimarc: 'Unimarc' };
const SELLOS = { calorias: 'CALORÍAS', azucares: 'AZÚCARES', 'grasas saturadas': 'GRASAS SATURADAS', sodio: 'SODIO' };
let CL = null, clLoading = null;
function loadCL() {
  if (CL || clLoading) return;
  clLoading = fetch('data/alimentos-cl.json').then((r) => r.json()).then((d) => {
    CL = d.productos.map((x) => {
      const per = x.por || 100;
      return {
        food: x.n, brand: x.b, qty: x.por ? (x.pt || `${x.por} ${x.liq ? 'ml' : 'g'}`) : `100 ${x.liq ? 'ml' : 'g'}`,
        kcal: Math.round((x.k * per) / 100), protein: x.p != null ? Math.round(x.p * per) / 100 : 0,
        category: x.cat || 'otro', src: 'cl', stores: x.s || [], sellos: x.sel || [], _k: norm(`${x.n} ${x.b || ''}`),
      };
    });
    renderResults($('#q')?.value || '');
  }).catch(() => { clLoading = null; });
}

function renderResults(q) {
  const box = $('#results');
  if (!box) return;
  const n = norm(q);
  const list = allFoods();
  const match = (f) => f._k.includes(n) || n.split(' ').every((w) => f._k.includes(w));
  if (n.length >= 2) loadCL();
  let res = n ? list.filter(match).slice(0, 20) : list.filter((f) => f.src !== 'base').slice(0, 8);
  if (n.length >= 2 && CL) res = res.concat(CL.filter(match).slice(0, 25));
  const exact = res.some((f) => f._k === n);
  box.innerHTML = (n && !res.length ? `<p class="muted small">No encontré «${esc(q.trim())}» en tus alimentos.</p>` : '')
    + res.map((f, k) => `<button class="opt" data-act="pick" data-k="${k}"><span>${esc(f.food)} <small class="muted">${f.brand ? esc(f.brand) + ' · ' : ''}${esc(f.qty || '')}${f.src === 'plan' ? ' · plan' : f.src === 'mio' ? ' · mío' : ''}${f.stores?.length ? ' · ' + f.stores.map((x) => STORE_NAMES[x]).join(', ') : ''}</small>${f.sellos?.length ? `<span class="sellos">${f.sellos.map((x) => `<i>ALTO EN ${esc(SELLOS[x] || x.toUpperCase())}</i>`).join('')}</span>` : ''}</span><b>${r0(f.kcal)}</b></button>`).join('')
    + (n.length >= 2 && !CL ? '<p class="muted small">Buscando también en productos de supermercados chilenos…</p>' : '')
    + (n && !exact ? `<button class="opt new" data-act="new-food"><span>➕ Agregar «${esc(q.trim())}» como alimento nuevo</span></button>` : '');
  renderResults.list = res;
}

function updateLogTotal() {
  const f = $('#logform');
  if (!f) return;
  const t = r0(num(f.kcal.value) * (num(f.mult.value) || 1));
  $('#logtotal').textContent = t ? `Total: ${t} kcal` : '';
}

function submitLog(f) {
  const p = P();
  const mult = num(f.mult.value) || 1;
  const kcal = num(f.kcal.value);
  const food = f.food.value.trim();
  if (!food || !(kcal >= 0)) return toast('Escribe el alimento y sus calorías');
  const meal = f.meal.value || null;
  const qty = f.qty.value.trim();
  const [hh, mm] = (f.elements.time?.value || hhmm(nowMin())).split(':').map(Number);
  const at = parseYmd(ui.date); at.setHours(hh || 0, mm || 0, 0, 0);
  logEntry(p, ui.date, {
    at: at.toISOString(), meal, food, qty: mult === 1 ? qty : `${mult}× ${qty || 'porción'}`, kcal: kcal * mult,
    protein: num(f.protein.value) * mult, category: f.category.value, source: 'extra',
  });
  if (f.saveMine.checked && !state.custom.some((c) => norm(c.food) === norm(food) && norm(c.qty) === norm(qty))) {
    state.custom.push({ food, qty, kcal, protein: num(f.protein.value), category: f.category.value });
  }
  if (meal && f.replace?.checked) {
    const v = dayView(p, ui.date);
    v.meals.find((m) => m.key === meal)?.items.filter((i) => i.status === 'pending').forEach((i) => skipItem(p, ui.date, i.id));
  }
  save();
  closeSheet();
  afterChange(true);
}

/** Tras cada registro: si te pasarías, ofrece el ajuste de inmediato. */
function afterChange(auto = false) {
  render();
  const v = dayView(P(), ui.date);
  if (auto && v.over > TOLERANCE) sheetAdjust(true);
}

function sheetAdjust(fresh = false) {
  if (fresh) ui.locks = new Set();
  const p = P();
  const pr = propose(p, ui.date, ui.locks);
  sheetAdjust.last = pr;
  const rows = pr.changes.map((c) => {
    const base = c.item.base || c.item;
    const nk = r0(c.opt.kcal);
    return `<div class="chg">
      <div><small class="muted">${esc(c.item.mealName)}</small><div><b>${esc(base.food)}</b> → ${esc(c.opt.type === 'remove' ? 'quitar' : c.opt.type === 'reduce' ? c.opt.label.toLowerCase() : c.opt.swap.food + (c.opt.swap.qty ? ` (${c.opt.swap.qty})` : ''))}</div>
      <small class="neg">−${r0(base.kcal - nk)} kcal</small></div>
      <button class="icon sm" data-act="adj-reject" data-id="${c.item.id}" data-type="${c.opt.type}" aria-label="No quiero este cambio">✕</button>
    </div>`;
  }).join('');
  const over = pr.consumed - pr.target;
  openSheet(`<h3>Ajuste sugerido</h3>
  <p class="muted">Meta ${pr.target} · comido ${pr.consumed} · ${pr.budget >= 0 ? `te quedan ${pr.budget} kcal` : `ya vas ${-pr.budget} kcal arriba`}.
  Con el plan llegarías a <b>${pr.before}</b>.</p>
  ${rows ? `<p class="lbl">Cambios con la menor alteración posible (toca ✕ si no te late uno y recalculo):</p>${rows}` : '<p>No hay nada que ajustar en lo que queda del día.</p>'}
  <p class="total">Terminarías el día en <b>${pr.after}</b> kcal</p>
  ${pr.excess > TOLERANCE ? `<div class="note">${over > 0 ? `Ya comiste ${over} kcal más que tu meta.` : `Aun con el ajuste máximo quedarías ${pr.excess} kcal arriba.`} No te recomiendo saltarte comidas: mejor repartir el exceso.
    <button class="btn block" data-act="spread" data-x="${pr.excess}">Repartir ${pr.excess} kcal en los próximos 3 días</button></div>` : ''}
  <div class="row"><button class="btn ghost" data-act="close">Ahora no</button>${rows ? '<button class="btn primary grow" data-act="adj-apply">Aplicar cambios</button>' : ''}</div>`);
}

function sheetImport() {
  openSheet(`<h3>Cargar plan</h3>
  <p class="muted small">Pega la respuesta de Claude/ChatGPT (JSON) o sube el archivo.</p>
  <textarea id="plantext" rows="8" placeholder='{"nombre": "...", "dias": [...]}'></textarea>
  <div class="row wrap">
    <label class="btn">Subir archivo<input type="file" accept=".json,.txt,.md,application/json,text/plain" data-change="planfile" hidden></label>
    <button class="btn" data-act="copy-prompt">📋 Copiar prompt</button>
    <button class="btn primary grow" data-act="parse-plan">Revisar</button>
  </div>
  <div id="preview"></div>`);
}

function showPreview(text) {
  try {
    const plans = normalizeImport(parsePlanText(text));
    ui.pendingImport = plans;
    const prof = P();
    $('#preview').innerHTML = `<div class="card inner">${plans.map(({ personName, plan }, k) => `
      <p><b>${esc(plan.name)}</b>${personName ? ` · para <b>${esc(personName)}</b>` : ''}</p>
      <p class="muted small">${plan.days.length} día(s) · ${sum(plan.days, (d) => d.meals.length)} comidas · ~${plan.avgKcal} kcal/día · meta ${plan.dailyTarget}</p>
      ${plan.warnings.length ? `<ul class="small warnlist">${plan.warnings.slice(0, 5).map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
      ${personName ? `<label class="field">Guardar en <select data-k="${k}" class="imp-target">
        ${state.profiles.map((x) => `<option value="${x.id}" ${norm(x.name) === norm(personName) ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}
        <option value="new" ${state.profiles.some((x) => norm(x.name) === norm(personName)) ? '' : 'selected'}>Nueva persona: ${esc(personName)}</option></select></label>` : ''}`).join('<hr>')}
      <label class="field">Empieza el <input type="date" id="impstart" value="${ymd()}"></label>
      <label class="check"><input type="checkbox" id="imptarget" checked> Usar la meta del plan como meta diaria</label>
      <button class="btn primary block" data-act="save-plan">Guardar${plans.length === 1 ? ` en ${esc(prof.name)}` : ''}</button>
    </div>`;
  } catch (e) {
    ui.pendingImport = null;
    $('#preview').innerHTML = `<p class="note">${esc(e.message)}</p>`;
  }
}

function savePlan() {
  const plans = ui.pendingImport;
  if (!plans) return;
  const start = $('#impstart').value || ymd();
  const useTarget = $('#imptarget').checked;
  const sel = $$('.imp-target');
  plans.forEach(({ personName, plan }, k) => {
    let prof = P();
    if (personName) {
      const val = sel.find((s) => Number(s.dataset.k) === k)?.value;
      prof = val === 'new' ? addProfile(personName) : state.profiles.find((x) => x.id === val) || prof;
    }
    prof.plan = plan;
    prof.planStart = start;
    if (useTarget) prof.target = plan.dailyTarget;
  });
  save();
  ui.pendingImport = null;
  closeSheet();
  ui.tab = 'hoy';
  ui.date = ymd();
  render();
  scheduleToday();
  toast('Plan guardado ✓');
}

async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Copiado. Pégalo en Claude o ChatGPT.'); }
  catch { openSheet(`<h3>Prompt</h3><textarea rows="14" readonly>${esc(text)}</textarea>`); }
}

// ---------------- eventos ----------------
const actions = {
  go: (el) => { ui.tab = el.dataset.tab; render(); },
  close: closeSheet,
  'day-prev': () => { ui.date = addDays(ui.date, -1); render(); },
  'day-next': () => { ui.date = addDays(ui.date, 1); render(); },
  'day-today': () => { ui.date = ymd(); render(); },
  'mon-prev': () => { const d = parseYmd(ui.month + '-01'); d.setMonth(d.getMonth() - 1); ui.month = ymd(d).slice(0, 7); render(); },
  'mon-next': () => { const d = parseYmd(ui.month + '-01'); d.setMonth(d.getMonth() + 1); ui.month = ymd(d).slice(0, 7); render(); },
  'cal-day': (el) => { ui.date = el.dataset.date; ui.tab = 'hoy'; render(); window.scrollTo(0, 0); },
  toggle: (el) => {
    const { item } = findItem(el.dataset.id);
    if (!item) return;
    if (item.status === 'pending' || item.status === 'removed') eatItem(item.id, el.dataset.meal, 1);
    else unmark(P(), ui.date, item.id);
    afterChange(true);
  },
  item: (el) => sheetItem(el.dataset.id),
  eat: (el) => { eatItem(el.dataset.id, el.dataset.meal, Number(el.dataset.f)); closeSheet(); afterChange(true); },
  unmark: (el) => { unmark(P(), ui.date, el.dataset.id); closeSheet(); render(); },
  skip: (el) => { skipItem(P(), ui.date, el.dataset.id); closeSheet(); render(); },
  swap: (el) => { const c = sheetItem.cands[Number(el.dataset.k)]; setMod(P(), ui.date, el.dataset.id, { type: 'swap', factor: 1, swap: c }); closeSheet(); render(); toast(`Cambiado por ${c.food}`); },
  reduce: (el) => { setMod(P(), ui.date, el.dataset.id, { type: 'reduce', factor: Number(el.dataset.f) }); closeSheet(); render(); },
  remove: (el) => { setMod(P(), ui.date, el.dataset.id, { type: 'remove', factor: 0 }); closeSheet(); render(); },
  restore: (el) => { setMod(P(), ui.date, el.dataset.id, null); closeSheet(); afterChange(true); },
  log: (el) => sheetLog(el.dataset.meal || null, !!el.dataset.meal),
  'del-entry': (el) => { deleteEntry(P(), ui.date, el.dataset.id); render(); },
  pick: (el) => {
    const f = renderResults.list[Number(el.dataset.k)];
    const form = $('#logform');
    form.food.value = f.brand ? `${f.food} (${f.brand})` : f.food; form.qty.value = f.qty || ''; form.kcal.value = r0(f.kcal);
    form.protein.value = f.protein || 0; form.category.value = f.category || 'otro';
    form.saveMine.checked = false;
    showLogForm('¿Cuánto comiste?');
    form.mult.focus();
  },
  'new-food': () => {
    const q = $('#q').value.trim();
    const form = $('#logform');
    form.food.value = q; form.qty.value = ''; form.kcal.value = ''; form.protein.value = 0;
    form.category.value = guessCategory(q);
    form.saveMine.checked = true;
    showLogForm('Alimento nuevo: ¿cuántas calorías tiene una porción?');
    form.kcal.focus();
  },
  'log-back': () => {
    $('#logform').hidden = true; $('#q').hidden = false; $('#results').hidden = false; $('#q').focus();
  },
  'ci-plan': (el) => {
    const v = dayView(P(), ui.date);
    v.meals.find((m) => m.key === el.dataset.meal)?.items.filter((i) => i.status === 'pending').forEach((i) => markEaten(P(), ui.date, i, el.dataset.meal, 1));
    afterChange(true);
  },
  'ci-other': (el) => sheetLog(el.dataset.meal, true),
  'ci-none': (el) => {
    const v = dayView(P(), ui.date);
    v.meals.find((m) => m.key === el.dataset.meal)?.items.filter((i) => i.status === 'pending').forEach((i) => skipItem(P(), ui.date, i.id));
    render();
  },
  adjust: () => sheetAdjust(true),
  'adj-reject': (el) => { ui.locks.add(el.dataset.id); const { item } = findItem(el.dataset.id); if (item) rejectPref(P().id, (item.base || item).food, el.dataset.type); sheetAdjust(); },
  'adj-apply': () => { applyProposal(P(), ui.date, sheetAdjust.last); closeSheet(); render(); toast('Ajuste aplicado ✓'); },
  spread: (el) => {
    const r = spreadExcess(P(), ui.date, Number(el.dataset.x));
    closeSheet(); render();
    toast(r.applied.length ? `Meta reducida ${r.applied.map((a) => a.kcal).join(' / ')} kcal en los próximos días${r.left ? ` (${r.left} kcal no los reparto: no conviene recortar más de 10% por día)` : ''}` : 'No se pudo repartir sin bajar del mínimo diario');
  },
  import: sheetImport,
  example: () => { sheetImport(); $('#plantext').value = JSON.stringify(EXAMPLE, null, 2); showPreview($('#plantext').value); },
  'copy-prompt': () => copy(PROMPT),
  'parse-plan': () => showPreview($('#plantext').value),
  'save-plan': savePlan,
  'share-plan': async () => {
    const p = P();
    const text = JSON.stringify({ ...p.plan, warnings: undefined }, null, 2);
    const file = new File([text], 'plan-bocado.json', { type: 'application/json' });
    if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], title: p.plan.name }); return; } catch {} }
    download('plan-bocado.json', text);
  },
  'del-plan': () => { if (confirm('¿Quitar el plan? Tu diario se conserva.')) { P().plan = null; save(); render(); } },
  'add-profile': () => { const n = prompt('Nombre de la persona'); if (n) { const p = addProfile(n.trim()); state.activeId = p.id; save(); render(); } },
  'use-profile': (el) => { state.activeId = el.dataset.id; save(); ui.date = ymd(); render(); },
  'del-profile': (el) => {
    const x = state.profiles.find((q) => q.id === el.dataset.id);
    if (!x || !confirm(`¿Eliminar a ${x.name} y todo su diario? No se puede deshacer.`)) return;
    state.profiles = state.profiles.filter((q) => q.id !== x.id);
    delete state.logs[x.id];
    if (state.activeId === x.id) state.activeId = state.profiles[0].id;
    save(); render();
  },
  'switch-profile': () => {
    if (state.profiles.length < 2) { ui.tab = 'perfil'; return render(); }
    const i = state.profiles.findIndex((q) => q.id === state.activeId);
    state.activeId = state.profiles[(i + 1) % state.profiles.length].id;
    save(); render(); toast(`Ahora: ${P().name}`);
  },
  notif: async () => {
    const r = await enableNotifications();
    save(); render(); scheduleToday();
    toast(r === 'granted' ? 'Notificaciones activadas ✓' : r === 'unsupported' ? 'Este navegador no soporta notificaciones. En iPhone instala la app primero.' : 'No se dio permiso');
  },
  ics: () => {
    const p = P();
    if (!p.plan) return toast('Primero carga un plan');
    download(`recordatorios-${norm(p.name).replace(/\W+/g, '-')}.ics`, buildICS(p), 'text/calendar');
    toast('Abre el archivo para agregarlo a tu calendario');
  },
  'w-add': sheetWeight,
  'w-goal': sheetGoal,
  'w-del': (el) => { WT.removeWeight(P(), el.dataset.d); render(); },
  'w-snooze': () => { P().weightSnooze = addDays(ymd(), 3); save(); render(); },
  'g-connect': () => G.startAuth('sync'),
  'g-sync': () => doSync(true),
  'g-disconnect': async () => {
    if (!confirm('¿Desconectar Google? Tus datos en este teléfono no se borran; los eventos ya creados se quedan en tu calendario.')) return;
    await G.disconnect(); render(); toast('Google desconectado');
  },
  'g-clear': async () => {
    if (!G.hasToken()) return G.startAuth('clear');
    try { const n = await G.clearCalendar(); toast(`${n} evento(s) quitados de tu calendario`); G.g.calendar = false; G.saveG(); render(); }
    catch (e) { toast('No se pudo: ' + e.message); }
  },
  backup: () => download(`bocado-respaldo-${ymd()}.json`, JSON.stringify(state)),
};

document.addEventListener('click', (ev) => {
  const nav = ev.target.closest('#nav button');
  if (nav) { ui.tab = nav.dataset.tab; if (ui.tab === 'hoy') ui.date = ui.date || ymd(); render(); window.scrollTo(0, 0); return; }
  if (ev.target.id === 'sheet') return closeSheet();
  const el = ev.target.closest('[data-act]');
  if (el && actions[el.dataset.act]) { ev.preventDefault(); actions[el.dataset.act](el); }
});

document.addEventListener('input', (ev) => {
  if (ev.target.dataset.input === 'search') renderResults(ev.target.value);
  if (ev.target.dataset.input === 'logmeal') ui.logMealManual = true;
  if (ev.target.dataset.input === 'logtime' && !ui.logMealManual && ev.target.value) {
    const sel = $('#logform')?.meal;
    if (sel) sel.value = mealForTime(dayView(P(), ui.date).meals, hmToMin(ev.target.value));
  }
  if (ev.target.form?.id === 'logform') updateLogTotal();
});

document.addEventListener('submit', (ev) => {
  if (ev.target.id === 'logform') { ev.preventDefault(); submitLog(ev.target); }
  if (ev.target.id === 'wform') {
    ev.preventDefault();
    const f = ev.target, kg = num(f.kg.value);
    if (!(kg >= 25 && kg <= 350)) return toast('Escribe un peso válido en kg');
    WT.addWeight(P(), f.d.value || ymd(), kg);
    closeSheet(); render();
    const st = WT.stats(P());
    toast(st?.ch7 != null ? `Guardado ✓ · promedio ${st.avg} kg (${st.ch7 > 0 ? '+' : ''}${st.ch7} en 7 días)` : 'Peso guardado ✓');
  }
  if (ev.target.id === 'gform') {
    ev.preventDefault();
    const f = ev.target, p = P();
    p.goalKg = num(f.goal.value) || null; p.heightCm = num(f.h.value) || null;
    save(); closeSheet(); render();
  }
});

document.addEventListener('change', async (ev) => {
  const el = ev.target;
  const ch = el.dataset.change;
  if (!ch) return;
  const prof = state.profiles.find((q) => q.id === el.dataset.id);
  if (ch === 'pname' && prof) prof.name = el.value.trim() || prof.name;
  if (ch === 'ptarget' && prof) prof.target = Math.max(800, r0(num(el.value))) || prof.target;
  if (ch === 'pfloor' && prof) prof.floor = Math.max(800, r0(num(el.value))) || prof.floor;
  if (ch === 'g-owner') { G.g.profileId = el.value; G.saveG(); if (G.hasToken()) await G.fetchProfile(); save(); render(); return; }
  if (ch === 'g-opt') { G.g[el.dataset.key] = el.checked; G.saveG(); render(); return doSync(false); }
  if (ch === 'g-calprof') {
    const ids = new Set(G.g.calProfiles || [state.activeId]);
    el.checked ? ids.add(el.dataset.id) : ids.delete(el.dataset.id);
    G.g.calProfiles = [...ids]; G.saveG(); render(); return doSync(false);
  }
  if (ch === 'askDelay') { state.settings.askDelay = Number(el.value); scheduleToday(); }
  if (ch === 'plan-start') { P().planStart = el.value || ymd(); scheduleToday(); }
  if (ch === 'planfile' && el.files[0]) { const t = await el.files[0].text(); $('#plantext').value = t; showPreview(t); return; }
  if (ch === 'restore' && el.files[0]) {
    try { replaceState(JSON.parse(await el.files[0].text())); toast('Respaldo restaurado ✓'); scheduleToday(); }
    catch (e) { toast('No pude leer el respaldo: ' + e.message); }
  }
  save();
  render();
});

window.addEventListener('hashchange', () => {
  const t = location.hash.slice(1);
  if (t !== ui.tab && ['hoy', 'calendario', 'diario', 'plan', 'perfil'].includes(t)) { ui.tab = t; if (t === 'hoy') ui.date = ymd(); render(); }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    if (ui.date < ymd() && ui.tab === 'hoy' && ui._lastVisible === ui.date) ui.date = ymd();
    render(); scheduleToday();
  } else ui._lastVisible = ymd();
});

// ---------------- inicio ----------------
const auth = G.handleAuthRedirect();
const initialTab = location.hash.slice(1);
if (['hoy', 'calendario', 'diario', 'plan', 'perfil'].includes(initialTab)) ui.tab = initialTab;
render();
scheduleToday();
function afterAuth(auth) {
  if (!auth) return;
  if (auth.error) { if (auth.after !== 'silent') toast(auth.error); return; }
  (async () => {
    if (auth.after === 'silent') { await doSync(false); return; } // token renovado sin mostrar nada (app de Android)
    if (await G.fetchProfile()) { save(); render(); }
    if (auth.after === 'clear') { await actions['g-clear'](); return; }
    toast('Google conectado ✓ Sincronizando…');
    await doSync(true);
  })();
}
window.__bocadoGoogle = (r) => afterAuth(G.handleNativeAuth(r)); // respuesta del inicio de sesión de Android
if (auth) afterAuth(auth);
else if (G.g.connected) doSync(false);
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
navigator.storage?.persist?.().catch(() => {});
window.__bocado = { state, ui, render, G };
import('./chat.js').catch((e) => console.warn('Chat no disponible', e));
