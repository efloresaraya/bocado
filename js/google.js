// Conexión opcional con Google: respaldo/sincronización en Drive (carpeta oculta de la app)
// y eventos de comidas en Google Calendar. Sin servidor: OAuth por redirección desde el teléfono.
import { state, replaceState } from './store.js';
import { dayView } from './engine.js';
import { ymd, addDays, parseYmd, pad, r0, norm, uid } from './util.js';

export const CLIENT_ID = '998593010548-dqdm4a4t65rfl7g7k79obdo7e2r3871t.apps.googleusercontent.com';
const SCOPE_DRIVE = 'https://www.googleapis.com/auth/drive.appdata';
const SCOPE_CAL = 'https://www.googleapis.com/auth/calendar.events';
const SCOPES = `${SCOPE_DRIVE} ${SCOPE_CAL} email`;
const FILE = 'bocado-data.json';
const DAYS = 14; // días de eventos hacia adelante
const GKEY = 'bocado.google'; // datos de este dispositivo (no se suben a Drive)

function loadG() {
  try { return { drive: true, calendar: true, ask: true, calProfiles: null, events: {}, ...JSON.parse(localStorage.getItem(GKEY) || '{}') }; }
  catch { return { drive: true, calendar: true, ask: true, calProfiles: null, events: {} }; }
}
export const g = loadG();
export function saveG() { try { localStorage.setItem(GKEY, JSON.stringify(g)); } catch {} }

export const hasToken = () => !!g.token && Date.now() < (g.exp || 0) - 60000;
export const needsSync = () => g.connected && (!g.lastSyncAt || Date.now() - g.lastSyncAt > 20 * 3600 * 1000);

const redirectUri = () => location.origin + location.pathname.replace(/index\.html$/, '');

/** Va a Google para pedir permiso; regresa a la app con el token. */
export function startAuth(after = 'sync') {
  g.nonce = uid();
  saveG();
  const p = new URLSearchParams({
    client_id: CLIENT_ID, redirect_uri: redirectUri(), response_type: 'token', scope: SCOPES,
    include_granted_scopes: 'true', state: `${g.nonce}.${after}`,
  });
  if (g.email) p.set('login_hint', g.email);
  if (!g.connected) p.set('prompt', 'consent select_account');
  location.assign('https://accounts.google.com/o/oauth2/v2/auth?' + p);
}

/** Lee el token que Google deja en la URL al regresar. */
export function handleAuthRedirect() {
  const h = location.hash;
  if (!/(^|[#&])(access_token|error)=/.test(h)) return null;
  const p = new URLSearchParams(h.slice(1));
  history.replaceState(null, '', location.pathname + location.search + '#perfil');
  const [nonce, after] = String(p.get('state') || '').split('.');
  if (!g.nonce || nonce !== g.nonce) return { error: 'La respuesta de Google no coincide con esta sesión. Intenta de nuevo.' };
  g.nonce = null;
  if (p.get('error')) { saveG(); return { error: p.get('error') === 'access_denied' ? 'No se dio permiso.' : p.get('error') }; }
  const granted = String(p.get('scope') || '');
  g.token = p.get('access_token');
  g.exp = Date.now() + Number(p.get('expires_in') || 3600) * 1000;
  g.connected = true;
  g.canDrive = granted.includes(SCOPE_DRIVE);
  g.canCal = granted.includes(SCOPE_CAL);
  if (!g.calProfiles) g.calProfiles = [state.activeId];
  saveG();
  return { after, granted };
}

class AuthError extends Error {}
export const isAuthError = (e) => e instanceof AuthError;

async function api(url, opts = {}) {
  if (!hasToken()) throw new AuthError('Hace falta volver a conectar con Google.');
  const r = await fetch(url, { ...opts, headers: { Authorization: `Bearer ${g.token}`, ...(opts.headers || {}) } });
  if (r.status === 401) { g.token = null; saveG(); throw new AuthError('La sesión de Google expiró.'); }
  if (!r.ok) {
    const err = new Error(`Google respondió ${r.status}`);
    err.status = r.status;
    try { err.message += ': ' + ((await r.json()).error?.message || ''); } catch {}
    throw err;
  }
  return r.status === 204 ? null : r.headers.get('content-type')?.includes('json') ? r.json() : r.text();
}

export async function fetchEmail() {
  try { const u = await api('https://www.googleapis.com/oauth2/v3/userinfo'); g.email = u.email; saveG(); } catch {}
}

// ---------------- Drive ----------------
function mergeStates(a, b) {
  // a = local, b = remoto. Une registros de ambos; en conflictos gana el más reciente.
  const [older, newer] = (a.updatedAt || 0) >= (b.updatedAt || 0) ? [b, a] : [a, b];
  const out = { ...older, ...newer, activeId: a.activeId };
  const profs = new Map(older.profiles.map((p) => [p.id, p]));
  for (const p of newer.profiles) profs.set(p.id, p);
  out.profiles = [...profs.values()];
  out.logs = {};
  for (const pid of new Set([...Object.keys(older.logs || {}), ...Object.keys(newer.logs || {})])) {
    const O = older.logs?.[pid] || {}, N = newer.logs?.[pid] || {};
    out.logs[pid] = {};
    for (const d of new Set([...Object.keys(O), ...Object.keys(N)])) {
      const o = O[d], n = N[d];
      if (!o || !n) { out.logs[pid][d] = o || n; continue; }
      const ents = new Map(o.entries.map((e) => [e.id, e]));
      for (const e of n.entries) ents.set(e.id, e);
      out.logs[pid][d] = { entries: [...ents.values()], skipped: { ...o.skipped, ...n.skipped }, mods: { ...o.mods, ...n.mods }, adjust: n.adjust ?? o.adjust };
    }
  }
  out.prefs = { ...(older.prefs || {}), ...(newer.prefs || {}) };
  const cust = new Map([...(older.custom || []), ...(newer.custom || [])].map((c) => [norm(c.food) + '|' + norm(c.qty), c]));
  out.custom = [...cust.values()];
  out.updatedAt = Date.now();
  return out;
}

async function pushDrive() {
  const body = JSON.stringify(state);
  if (g.fileId) {
    await api(`https://www.googleapis.com/upload/drive/v3/files/${g.fileId}?uploadType=media`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body });
  } else {
    const boundary = 'bocado' + uid();
    const multipart = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name: FILE, parents: ['appDataFolder'] })}\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n${body}\r\n--${boundary}--`;
    const f = await api('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body: multipart });
    g.fileId = f.id;
  }
  g.lastPushed = g.lastRemote = state.updatedAt || 0;
}

/** Devuelve 'subido' | 'descargado' | 'combinado' | 'al día'. */
export async function syncDrive() {
  const q = encodeURIComponent(`name='${FILE}'`);
  const list = await api(`https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=${q}&fields=files(id,modifiedTime)&orderBy=modifiedTime desc`);
  const file = list.files?.[0];
  const localStamp = state.updatedAt || 0;
  const localChanged = localStamp > (g.lastPushed || 0);
  if (!file) { g.fileId = null; await pushDrive(); return 'subido'; }
  g.fileId = file.id;
  const remote = await api(`https://www.googleapis.com/drive/v3/files/${file.id}?alt=media`);
  const remoteObj = typeof remote === 'string' ? JSON.parse(remote) : remote;
  const remoteStamp = remoteObj?.updatedAt || 0;
  const remoteChanged = remoteStamp > (g.lastRemote || 0);
  if (remoteChanged && !localChanged) {
    replaceState(remoteObj, true);
    g.lastPushed = g.lastRemote = remoteStamp;
    return 'descargado';
  }
  if (remoteChanged && localChanged) {
    replaceState(mergeStates(JSON.parse(JSON.stringify(state)), remoteObj), true);
    await pushDrive();
    return 'combinado';
  }
  if (localChanged) { await pushDrive(); return 'subido'; }
  return 'al día';
}

// ---------------- Calendar ----------------
function fnv(str, seed) {
  let h = 0x811c9dc5 ^ seed;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, '0');
}
// Los IDs de eventos solo admiten [a-v0-9]: hex sirve.
const eventId = (s) => 'bcd' + fnv(s, 1) + fnv(s, 2) + fnv(s, 3);
const localDT = (date, hm, plusMin = 0) => {
  const [h, m] = hm.split(':').map(Number);
  const d = parseYmd(date);
  d.setHours(h, m + plusMin, 0, 0);
  return { d, s: `${ymd(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:00` };
};

function desiredEvents() {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const appUrl = redirectUri();
  const delay = Number(state.settings.askDelay) || 30;
  const today = ymd();
  const out = {};
  const ids = new Set(g.calProfiles || [state.activeId]);
  const multi = state.profiles.filter((p) => ids.has(p.id)).length > 1;
  for (const p of state.profiles.filter((x) => ids.has(x.id))) {
    const who = multi ? `${p.name}: ` : '';
    for (let i = 0; i < DAYS; i++) {
      const date = addDays(today, i);
      const v = dayView(p, date);
      for (const m of v.meals) {
        const items = m.items.filter((x) => x.status !== 'removed' && x.status !== 'skipped');
        if (!items.length) continue;
        const kcal = r0(items.reduce((a, x) => a + x.kcal, 0));
        const st = localDT(date, m.time), en = localDT(date, m.time, 20);
        const base = { extendedProperties: { private: { bocado: p.id } }, source: { title: 'Bocado', url: appUrl + '#hoy' }, status: 'confirmed' };
        out[eventId(`${p.id}|${date}|${m.key}|meal`)] = { d: date, p: p.id, start: st.d, body: { ...base,
          summary: `${who}🍽 ${m.name} · ${kcal} kcal`,
          description: items.map((x) => `• ${x.food}${x.qty ? ` (${x.qty})` : ''} — ${r0(x.kcal)} kcal`).join('\n') + `\n\nRegistra lo que comiste: ${appUrl}#hoy`,
          start: { dateTime: st.s, timeZone: tz }, end: { dateTime: en.s, timeZone: tz },
          reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 0 }] },
        } };
        if (g.ask) {
          const as = localDT(date, m.time, delay), ae = localDT(date, m.time, delay + 5);
          out[eventId(`${p.id}|${date}|${m.key}|ask`)] = { d: date, p: p.id, start: as.d, body: { ...base,
            summary: `${who}¿Qué comiste en ${m.name}?`,
            description: `Regístralo en Bocado y ajusta el resto del día: ${appUrl}#hoy`,
            start: { dateTime: as.s, timeZone: tz }, end: { dateTime: ae.s, timeZone: tz },
            transparency: 'transparent', colorId: '8',
            reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 0 }] },
          } };
        }
      }
    }
  }
  return out;
}

const CAL = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';

async function upsert(id, body) {
  try { await api(`${CAL}/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); }
  catch (e) {
    if (e.status !== 404) throw e;
    try { await api(CAL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, ...body }) }); }
    catch (e2) { if (e2.status !== 409) throw e2; await api(`${CAL}/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); }
  }
}
async function remove(id) {
  try { await api(`${CAL}/${id}`, { method: 'DELETE' }); } catch (e) { if (![404, 410].includes(e.status)) throw e; }
}
async function pool(tasks, n = 4) {
  let i = 0;
  await Promise.all([...Array(Math.min(n, tasks.length))].map(async () => { while (i < tasks.length) await tasks[i++](); }));
}

/** Crea/actualiza solo los eventos que cambiaron y borra los que ya no van. */
export async function syncCalendar() {
  const want = desiredEvents();
  const today = ymd();
  const now = Date.now();
  const tasks = [];
  let up = 0, del = 0;
  for (const [id, ev] of Object.entries(want)) {
    const h = fnv(JSON.stringify(ev.body), 7);
    if (g.events[id]?.h === h) continue;
    if (ev.start.getTime() < now - 3600000) continue; // no tocar eventos ya pasados
    tasks.push(async () => { await upsert(id, ev.body); g.events[id] = { h, d: ev.d, p: ev.p }; up++; });
  }
  for (const [id, meta] of Object.entries(g.events)) {
    if (meta.d < addDays(today, -1)) { delete g.events[id]; continue; }
    if (!want[id] && meta.d >= today) tasks.push(async () => { await remove(id); delete g.events[id]; del++; });
  }
  try { await pool(tasks); } finally { saveG(); }
  return { up, del };
}

/** Borra de Calendar los eventos futuros creados por Bocado en este teléfono. */
export async function clearCalendar() {
  const today = ymd();
  const tasks = Object.entries(g.events).filter(([, m]) => m.d >= today).map(([id]) => async () => { await remove(id); delete g.events[id]; });
  try { await pool(tasks); } finally { saveG(); }
  return tasks.length;
}

// ---------------- todo junto ----------------
let running = null;
export function syncAll() {
  if (running) return running;
  running = (async () => {
    const res = {};
    try {
      if (g.drive && g.canDrive) res.drive = await syncDrive();
      if (g.calendar && g.canCal) res.cal = await syncCalendar();
      g.lastSyncAt = Date.now();
      g.lastError = null;
      return res;
    } catch (e) {
      g.lastError = e.message;
      throw e;
    } finally {
      saveG();
      running = null;
    }
  })();
  return running;
}

export async function disconnect() {
  if (g.token) { try { await fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(g.token), { method: 'POST' }); } catch {} }
  Object.assign(g, { token: null, exp: 0, connected: false, email: null, fileId: null, lastPushed: 0, lastRemote: 0, lastSyncAt: 0, canDrive: false, canCal: false });
  saveG();
}
