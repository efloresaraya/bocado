// Conexión con la cuenta de ChatGPT (la misma que usa Codex), sin API key.
// Inicio de sesión con código de dispositivo y chat contra el servicio de Codex de ChatGPT.
// Los tokens se guardan solo en este dispositivo (clave aparte: no van al respaldo ni a Drive).
// Nota: el servicio de chat solo acepta páginas abiertas desde http://localhost con ciertos puertos (no 127.0.0.1 ni github.io).

const ISSUER = 'https://auth.openai.com';
const CLIENT_ID = 'app_EMoamEEZ73f0CkXaXp7hrann'; // cliente público de Codex
const BACKEND = 'https://chatgpt.com/backend-api/codex';
const CLIENT_VERSION = '0.160.1';
const KEY = 'bocado.chatgpt';

function load() {
  try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; }
}
export const cg = load();
export function saveCg() { try { localStorage.setItem(KEY, JSON.stringify(cg)); } catch {} }

export const isConnected = () => !!cg.refresh;
// ChatGPT solo acepta ciertos puertos de http://localhost (probado: 3000, 3002, 5000, 5001, 5173, 8000).
const PORTS = ['3000', '3002', '5000', '5001', '5173', '8000'];
export const originAllowed = () => location.protocol === 'http:' && location.hostname === 'localhost' && PORTS.includes(location.port);

function jwtClaims(t) {
  try {
    const b = t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(decodeURIComponent(escape(atob(b + '='.repeat((4 - (b.length % 4)) % 4)))));
  } catch { return {}; }
}

function storeTokens(tok) {
  if (tok.access_token) cg.access = tok.access_token;
  if (tok.refresh_token) cg.refresh = tok.refresh_token;
  if (tok.id_token) {
    const c = jwtClaims(tok.id_token);
    const a = c['https://api.openai.com/auth'] || {};
    cg.accountId = a.chatgpt_account_id || cg.accountId;
    cg.plan = a.chatgpt_plan_type || cg.plan;
    cg.email = c.email || cg.email;
  }
  cg.exp = (jwtClaims(cg.access).exp || 0) * 1000 || Date.now() + 3600e3;
  saveCg();
}

async function jsonOrThrow(r, what) {
  let body = null;
  try { body = await r.json(); } catch {}
  if (!r.ok) {
    const msg = body?.error?.message || body?.error_description || body?.detail || (typeof body?.error === 'string' ? body.error : '') || `HTTP ${r.status}`;
    const e = new Error(`${what}: ${msg}`);
    e.status = r.status;
    throw e;
  }
  return body;
}

// ---------- inicio de sesión con código de dispositivo ----------
/** Pide un código. Devuelve { url, code, id, interval }. */
export async function requestDeviceCode() {
  const r = await fetch(`${ISSUER}/api/accounts/deviceauth/usercode`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_id: CLIENT_ID }),
  });
  if (r.status === 404) throw new Error('El inicio con código no está disponible. Actívalo en ChatGPT → Configuración → Seguridad.');
  const b = await jsonOrThrow(r, 'No se pudo pedir el código');
  return { url: `${ISSUER}/codex/device`, code: b.user_code || b.usercode, id: b.device_auth_id, interval: Number(b.interval) || 5 };
}

/** Espera a que el usuario apruebe el código y guarda los tokens. signal permite cancelar. */
export async function completeDeviceLogin(dc, signal) {
  const until = Date.now() + 15 * 60e3;
  let res;
  for (;;) {
    if (signal?.aborted) throw new Error('Cancelado');
    const r = await fetch(`${ISSUER}/api/accounts/deviceauth/token`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
      body: JSON.stringify({ device_auth_id: dc.id, user_code: dc.code }),
    });
    if (r.ok) { res = await r.json(); break; }
    if (r.status !== 403 && r.status !== 404) await jsonOrThrow(r, 'Falló el inicio de sesión');
    if (Date.now() > until) throw new Error('El código venció (15 min). Intenta de nuevo.');
    await new Promise((ok) => setTimeout(ok, dc.interval * 1000));
  }
  const form = new URLSearchParams({
    grant_type: 'authorization_code', code: res.authorization_code, redirect_uri: `${ISSUER}/deviceauth/callback`,
    client_id: CLIENT_ID, code_verifier: res.code_verifier,
  });
  const t = await fetch(`${ISSUER}/oauth/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form });
  storeTokens(await jsonOrThrow(t, 'No se pudo obtener la sesión'));
  cg.model = null;
  saveCg();
}

async function refresh() {
  const r = await fetch(`${ISSUER}/oauth/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_id: CLIENT_ID, grant_type: 'refresh_token', refresh_token: cg.refresh }),
  });
  if (r.status === 400 || r.status === 401) { disconnect(); throw new Error('La sesión de ChatGPT expiró. Vuelve a conectar.'); }
  storeTokens(await jsonOrThrow(r, 'No se pudo renovar la sesión'));
}

async function token() {
  if (!cg.refresh) throw new Error('Primero conecta tu cuenta de ChatGPT.');
  if (!cg.access || Date.now() > (cg.exp || 0) - 120e3) await refresh();
  return cg.access;
}

export function disconnect() {
  for (const k of Object.keys(cg)) delete cg[k];
  saveCg();
}

async function backend(path, opts = {}, retry = true) {
  if (!originAllowed()) throw new Error('El chat solo funciona abriendo Bocado desde http://localhost (en la Mac).');
  const headers = { Authorization: `Bearer ${await token()}`, ...(opts.headers || {}) };
  if (cg.accountId) headers['chatgpt-account-id'] = cg.accountId;
  let r;
  try { r = await fetch(BACKEND + path, { ...opts, headers }); }
  catch { throw new Error('No hay conexión con ChatGPT (¿sin internet, o Bocado no está abierto desde http://localhost?).'); }
  if (r.status === 401 && retry) { await refresh(); return backend(path, opts, false); }
  return r;
}

/** Elige el modelo de Codex disponible para la cuenta. */
export async function pickModel() {
  if (cg.model) return cg.model;
  const r = await backend(`/models?client_version=${CLIENT_VERSION}`);
  const b = await jsonOrThrow(r, 'No se pudo leer la lista de modelos');
  const list = (b.models || []).filter((m) => m.visibility === 'list' || m.visibility === undefined);
  list.sort((a, b2) => (a.priority ?? 99) - (b2.priority ?? 99));
  const m = list[0] || (b.models || [])[0];
  if (!m) throw new Error('Tu cuenta no tiene modelos de Codex disponibles.');
  cg.model = m.slug;
  cg.modelName = m.display_name || m.slug;
  saveCg();
  return cg.model;
}

/**
 * Una vuelta del modelo (con streaming). Devuelve { text, items } donde items son los
 * elementos de salida (mensajes, llamadas a funciones, razonamiento) para reenviarlos.
 */
export async function respond({ input, tools, onDelta, signal }) {
  const model = await pickModel();
  const body = {
    model, stream: true, store: false, input, tools: tools || [], tool_choice: 'auto', parallel_tool_calls: false,
    reasoning: null, include: [],
  };
  const r = await backend('/responses', {
    method: 'POST', signal, headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' }, body: JSON.stringify(body),
  });
  if (!r.ok) {
    if (r.status === 404 || r.status === 400) cg.model = null, saveCg();
    let t = '';
    try { t = await r.text(); } catch {}
    let msg = t;
    try { const j = JSON.parse(t); msg = j.detail || j.error?.message || t; } catch {}
    if (r.status === 429) msg = 'Llegaste al límite de uso de tu plan de ChatGPT por ahora. ' + (msg || '');
    throw new Error(`ChatGPT respondió ${r.status}: ${String(msg).slice(0, 300)}`);
  }
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = '', text = '';
  const items = [];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const data = chunk.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('\n');
      if (!data || data === '[DONE]') continue;
      let ev;
      try { ev = JSON.parse(data); } catch { continue; }
      if (ev.type === 'response.output_text.delta') { text += ev.delta || ''; onDelta?.(text); }
      else if (ev.type === 'response.output_item.done' && ev.item) items.push(ev.item);
      else if (ev.type === 'response.failed' || ev.type === 'error') {
        throw new Error(ev.response?.error?.message || ev.error?.message || ev.message || 'ChatGPT no pudo responder');
      }
    }
  }
  return { text, items };
}
