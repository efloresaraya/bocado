// Chat con ChatGPT sobre lo que vas comiendo. Se suma a la interfaz con un botón en la barra
// superior y un panel propio; no cambia las pestañas existentes.
// El modelo lee tus datos reales (registro, plan, metas, peso) y puede PROPONER cambios,
// que solo se aplican si tocas "Aplicar".
import { $, esc, ymd, addDays, fmtDate, norm, r0, sum } from './util.js';
import { state, save, activeProfile } from './store.js';
import { dayView, logEntry, deleteEntry } from './engine.js';
import { planDayFor } from './plan.js';
import { FOODS, CATEGORIES } from './foods.js';
import { addWeight } from './weight.js';
import * as CG from './chatgpt.js';

const HKEY = 'bocado.chat';
const chat = { open: false, busy: false, login: null, abort: null, proposals: {}, photo: null }; // photo: { full, thumb } por enviar
let history = loadHistory(); // elementos de entrada para el modelo (mensajes y llamadas a funciones)
let view = loadView(); // lo que se muestra: { role: 'user'|'assistant'|'note'|'proposal', text, pid }

function loadHistory() { try { return JSON.parse(localStorage.getItem(HKEY) || '{}').history || []; } catch { return []; } }
function loadView() {
  try {
    const o = JSON.parse(localStorage.getItem(HKEY) || '{}');
    chat.proposals = o.proposals || {};
    return o.view || [];
  } catch { return []; }
}
function persist() {
  // Guarda solo lo último para no llenar el almacenamiento.
  if (view.length > 80) view = view.slice(-80);
  if (history.length > 120) {
    let cut = history.length - 120;
    while (cut < history.length && history[cut].type === 'function_call_output') cut++;
    history = history.slice(cut);
  }
  try { localStorage.setItem(HKEY, JSON.stringify({ history, view, proposals: chat.proposals })); } catch {}
}

// ---------- datos para el modelo ----------
const P = () => activeProfile();
const findProfile = (name) => (name ? state.profiles.find((p) => norm(p.name) === norm(name)) : null) || P();
const hm = (iso) => { try { const d = new Date(iso); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; } catch { return ''; } };

function compactDay(p, date) {
  const v = dayView(p, date);
  const mealName = Object.fromEntries(v.meals.map((m) => [m.key, m.name]));
  const out = {
    fecha: date, meta: v.target, comido: v.consumed, proteina_g: v.protein,
    comidas: v.day.entries.map((e) => ({
      id: e.id, comida: mealName[e.meal] || e.meal || 'fuera de horario', hora: hm(e.at), alimento: e.food,
      cantidad: e.qty || '', kcal: e.kcal, proteina: e.protein || 0, origen: e.planItemId ? 'plan' : 'extra',
    })),
  };
  if (v.day.adjust) out.ajuste_meta = v.day.adjust;
  if (date >= ymd() && v.planDay) {
    out.pendiente_del_plan = v.meals.flatMap((m) => m.items.filter((i) => i.status === 'pending').map((i) => `${m.name} ${m.time}: ${i.food} ${i.qty || ''} (${i.kcal} kcal)`));
    out.proyeccion_si_sigue_plan = v.projected;
  }
  const skipped = v.meals.flatMap((m) => m.items.filter((i) => i.status === 'skipped').map((i) => i.food));
  if (skipped.length) out.no_comio = skipped;
  return out;
}

function planForDate(p, date) {
  const pd = planDayFor(p, date);
  if (!pd) return { fecha: date, plan: null };
  return {
    fecha: date, dia_del_plan: pd.label,
    comidas: pd.meals.map((m) => ({ clave: m.key, nombre: m.name, hora: m.time, items: m.items.map((i) => ({ alimento: i.food, cantidad: i.qty, kcal: i.kcal, proteina: i.protein || 0, opcional: !!i.optional })) })),
  };
}

function profileInfo(p) {
  const w = (p.weights || []).slice(-8);
  return {
    nombre: p.name, meta_kcal: p.target, minimo_kcal: p.floor, meta_peso_kg: p.goalKg || null, estatura_cm: p.heightCm || null,
    pesos_recientes: w.map((x) => `${x.d}: ${x.kg} kg`), tiene_plan: !!p.plan, plan_desde: p.planStart,
  };
}

function context() {
  const p = P();
  const today = ymd();
  const now = new Date();
  const days = [];
  for (let k = 6; k >= 0; k--) days.push(compactDay(p, addDays(today, -k)));
  return `Eres el asistente de nutrición de Bocado, la app de plan de comidas y calorías del usuario. Habla en español, cálido y breve (2-6 frases salvo que pida detalle). Usa SIEMPRE los datos reales de abajo y de las herramientas; no inventes registros. Si te falta un dato, usa las herramientas (leer_dias, leer_plan, buscar_alimento).
Para registrar, borrar o cambiar algo usa la herramienta proponer_cambios: el usuario verá un botón "Aplicar" y decide. Nunca digas que ya lo cambiaste; di que lo dejaste propuesto. Si te dice que comió algo, propón registrarlo con kcal estimadas (usa buscar_alimento si sirve).
Si el usuario manda una FOTO de comida: identifica cada alimento, estima la porción (en gramos o unidades caseras) y las kcal y proteína de cada uno; di brevemente qué ves y qué tan seguro estás. Luego propón registrarla con proponer_cambios (hora actual salvo que diga otra), un cambio agregar_comida por alimento. Si la foto no es comida o no se ve bien, dilo y pregunta. La foto no se guarda: después solo queda tu descripción.
Las calorías son estimaciones; no des diagnósticos médicos.

Ahora: ${fmtDate(today)} ${today}, ${now.toTimeString().slice(0, 5)}.
Persona activa: ${JSON.stringify(profileInfo(p))}
Otras personas en la app: ${JSON.stringify(state.profiles.filter((x) => x.id !== p.id).map((x) => x.name))}
Plan de hoy: ${JSON.stringify(planForDate(p, today))}
Últimos 7 días (el último es hoy): ${JSON.stringify(days)}`;
}

// ---------- herramientas ----------
const TOOLS = [
  {
    type: 'function', name: 'leer_dias', strict: false,
    description: 'Lee el registro de comidas de un rango de fechas (máx. 62 días): meta, kcal comidas, proteína y cada alimento con su id.',
    parameters: { type: 'object', properties: { desde: { type: 'string', description: 'AAAA-MM-DD' }, hasta: { type: 'string', description: 'AAAA-MM-DD' }, persona: { type: 'string', description: 'Nombre; por defecto la persona activa' } }, required: ['desde', 'hasta'] },
  },
  {
    type: 'function', name: 'leer_plan', strict: false,
    description: 'Lee el plan de comidas de una fecha (comidas, horas, alimentos y kcal).',
    parameters: { type: 'object', properties: { fecha: { type: 'string', description: 'AAAA-MM-DD' }, persona: { type: 'string' } }, required: ['fecha'] },
  },
  {
    type: 'function', name: 'buscar_alimento', strict: false,
    description: 'Busca kcal y proteína por porción en la base de alimentos de Bocado y en los alimentos guardados por el usuario.',
    parameters: { type: 'object', properties: { texto: { type: 'string' } }, required: ['texto'] },
  },
  {
    type: 'function', name: 'proponer_cambios', strict: false,
    description: 'Propone cambios en los datos de Bocado. El usuario los ve y decide si aplicarlos. Tipos: agregar_comida (fecha, comida, hora, alimento, cantidad, kcal, proteina), borrar_comida (fecha, id), cambiar_meta (kcal), registrar_peso (fecha, kg).',
    parameters: {
      type: 'object',
      properties: {
        resumen: { type: 'string', description: 'Qué cambia, en una frase para el usuario' },
        persona: { type: 'string' },
        cambios: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              tipo: { type: 'string', enum: ['agregar_comida', 'borrar_comida', 'cambiar_meta', 'registrar_peso'] },
              fecha: { type: 'string' }, comida: { type: 'string', description: 'Nombre o clave de la comida del plan (ej. Almuerzo)' },
              hora: { type: 'string', description: 'HH:MM' }, alimento: { type: 'string' }, cantidad: { type: 'string' },
              kcal: { type: 'number' }, proteina: { type: 'number' }, id: { type: 'string' }, kg: { type: 'number' },
            },
            required: ['tipo'],
          },
        },
      },
      required: ['resumen', 'cambios'],
    },
  },
];

const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));

function runTool(name, args) {
  if (name === 'leer_dias') {
    const p = findProfile(args.persona);
    let d = isDate(args.desde) ? args.desde : ymd();
    const h = isDate(args.hasta) ? args.hasta : d;
    const out = [];
    for (let k = 0; d <= h && k < 62; k++, d = addDays(d, 1)) out.push(compactDay(p, d));
    return { persona: p.name, dias: out, promedio_kcal: out.length ? r0(sum(out, (x) => x.comido) / out.length) : 0 };
  }
  if (name === 'leer_plan') return planForDate(findProfile(args.persona), isDate(args.fecha) ? args.fecha : ymd());
  if (name === 'buscar_alimento') {
    const q = norm(args.texto).split(' ').filter(Boolean);
    const all = [...state.custom.map((f) => ({ ...f, de: 'guardado por el usuario' })), ...FOODS];
    const hits = all.filter((f) => q.every((w) => norm(f.food).includes(w))).slice(0, 12);
    return hits.map((f) => ({ alimento: f.food, porcion: f.qty, kcal: f.kcal, proteina: f.protein, categoria: CATEGORIES[f.category] || f.category, ...(f.de ? { de: f.de } : {}) }));
  }
  if (name === 'proponer_cambios') {
    const p = findProfile(args.persona);
    const id = Math.random().toString(36).slice(2, 9);
    const cambios = (Array.isArray(args.cambios) ? args.cambios : []).map(checkChange(p)).filter(Boolean);
    if (!cambios.length) return { error: 'Ningún cambio válido. Revisa los campos (fecha AAAA-MM-DD, kcal numéricas, id existente).' };
    chat.proposals[id] = { pid: p.id, resumen: String(args.resumen || 'Cambios propuestos'), cambios, estado: 'pendiente' };
    view.push({ role: 'proposal', pid: id });
    return { ok: true, mostrado: 'El usuario ve la propuesta con botones Aplicar / Descartar. Aún NO está aplicada.', cambios_validos: cambios.length };
  }
  return { error: 'Herramienta desconocida' };
}

const checkChange = (p) => (c) => {
  if (!c || typeof c !== 'object') return null;
  const fecha = isDate(c.fecha) ? c.fecha : ymd();
  if (c.tipo === 'agregar_comida' && c.alimento && Number(c.kcal) >= 0) {
    return { tipo: c.tipo, fecha, comida: c.comida || '', hora: /^\d{1,2}:\d{2}$/.test(c.hora || '') ? c.hora : '', alimento: String(c.alimento), cantidad: String(c.cantidad || ''), kcal: r0(c.kcal), proteina: Math.max(0, Number(c.proteina) || 0) };
  }
  if (c.tipo === 'borrar_comida' && c.id) {
    const e = (state.logs[p.id]?.[fecha]?.entries || []).find((x) => x.id === c.id);
    return e ? { tipo: c.tipo, fecha, id: c.id, alimento: e.food, kcal: e.kcal } : null;
  }
  if (c.tipo === 'cambiar_meta' && Number(c.kcal) >= 800 && Number(c.kcal) <= 6000) return { tipo: c.tipo, kcal: r0(c.kcal), antes: p.target };
  if (c.tipo === 'registrar_peso' && Number(c.kg) >= 25 && Number(c.kg) <= 350) return { tipo: c.tipo, fecha, kg: Number(c.kg) };
  return null;
};

function describe(c) {
  if (c.tipo === 'agregar_comida') return `➕ ${fmtDate(c.fecha, { weekday: 'short', day: 'numeric', month: 'short' })}${c.hora ? ' ' + c.hora : ''}${c.comida ? ` · ${/^extra$/i.test(c.comida) ? 'fuera de horario' : esc(c.comida)}` : ''}: <b>${esc(c.alimento)}</b>${c.cantidad ? ` (${esc(c.cantidad)})` : ''} — ${c.kcal} kcal${c.proteina ? `, ${c.proteina} g prot.` : ''}`;
  if (c.tipo === 'borrar_comida') return `🗑 ${fmtDate(c.fecha, { weekday: 'short', day: 'numeric', month: 'short' })}: quitar <b>${esc(c.alimento)}</b> (${c.kcal} kcal)`;
  if (c.tipo === 'cambiar_meta') return `🎯 Meta diaria: ${c.antes} → <b>${c.kcal} kcal</b>`;
  if (c.tipo === 'registrar_peso') return `⚖️ Peso ${fmtDate(c.fecha, { day: 'numeric', month: 'short' })}: <b>${c.kg} kg</b>`;
  return '';
}

function mealKeyFor(p, fecha, comida, hora) {
  const v = dayView(p, fecha);
  const n = norm(comida);
  const m = n && v.meals.find((x) => norm(x.key) === n || norm(x.name) === n || norm(x.name).includes(n) || n.includes(norm(x.name)));
  if (m) return m.key;
  if (/extra|fuera|snack|colacion/.test(n)) return 'extra';
  if (hora && v.meals.length) {
    // La comida del plan con la hora más cercana.
    const mins = (s) => { const [a, b] = String(s || '0:0').split(':').map(Number); return (a || 0) * 60 + (b || 0); };
    const t = mins(hora);
    return v.meals.reduce((best, x) => (Math.abs(mins(x.time) - t) <= Math.abs(mins(best.time) - t) ? x : best)).key;
  }
  return 'extra';
}

function applyProposal(id) {
  const pr = chat.proposals[id];
  if (!pr || pr.estado !== 'pendiente') return;
  const p = state.profiles.find((x) => x.id === pr.pid) || P();
  for (const c of pr.cambios) {
    if (c.tipo === 'agregar_comida') {
      const at = c.hora ? new Date(`${c.fecha}T${c.hora.padStart(5, '0')}:00`).toISOString() : new Date().toISOString();
      logEntry(p, c.fecha, { meal: mealKeyFor(p, c.fecha, c.comida, c.hora), food: c.alimento, qty: c.cantidad, kcal: c.kcal, protein: c.proteina, at, source: 'chat' });
    } else if (c.tipo === 'borrar_comida') deleteEntry(p, c.fecha, c.id);
    else if (c.tipo === 'cambiar_meta') { p.target = c.kcal; save(); }
    else if (c.tipo === 'registrar_peso') addWeight(p, c.fecha, c.kg);
  }
  pr.estado = 'aplicada';
  history.push({ role: 'user', content: [{ type: 'input_text', text: `[Bocado] El usuario APLICÓ la propuesta: ${pr.resumen}` }] });
  persist();
  window.__bocado?.render?.();
  draw();
}

function discardProposal(id) {
  const pr = chat.proposals[id];
  if (!pr || pr.estado !== 'pendiente') return;
  pr.estado = 'descartada';
  history.push({ role: 'user', content: [{ type: 'input_text', text: `[Bocado] El usuario DESCARTÓ la propuesta: ${pr.resumen}` }] });
  persist();
  draw();
}

// ---------- foto de la comida ----------
async function shrink(file, max, quality) {
  let src;
  try { src = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch {
    src = await new Promise((ok, bad) => { const im = new Image(); im.onload = () => ok(im); im.onerror = () => bad(new Error('No se pudo leer la foto.')); im.src = URL.createObjectURL(file); });
  }
  const w = src.width, h = src.height;
  const k = Math.min(1, max / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * k); c.height = Math.round(h * k);
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  src.close?.();
  return c.toDataURL('image/jpeg', quality);
}

async function pickPhoto(file) {
  if (!file) return;
  if (!/^image\//.test(file.type || 'image/')) { view.push({ role: 'note', text: '⚠️ Eso no es una imagen.' }); draw(); return; }
  try {
    chat.photo = { full: await shrink(file, 1280, 0.82), thumb: await shrink(file, 240, 0.7) };
  } catch (e) { chat.photo = null; view.push({ role: 'note', text: '⚠️ ' + (e.message || 'No se pudo leer la foto.') }); }
  draw();
}

// ---------- conversación ----------
const clean = (it) => {
  if (it.type === 'function_call') return { type: 'function_call', call_id: it.call_id, name: it.name, arguments: it.arguments };
  if (it.type === 'message') return { role: 'assistant', content: (it.content || []).filter((c) => c.type === 'output_text').map((c) => ({ type: 'output_text', text: c.text })) };
  return null; // razonamiento y otros: no se reenvían (store: false)
};

async function send(text) {
  const photo = chat.photo;
  if (chat.busy || (!text.trim() && !photo)) return;
  chat.busy = true;
  chat.error = null;
  chat.photo = null;
  const ask = text.trim() || 'Esta es una foto de lo que comí.';
  const msg = { role: 'user', content: [{ type: 'input_text', text: ask }] };
  if (photo) msg.content.push({ type: 'input_image', image_url: photo.full });
  history.push(msg);
  view.push(photo ? { role: 'user', text: text.trim(), img: photo.thumb } : { role: 'user', text });
  let live = { role: 'assistant', text: '' };
  view.push(live);
  draw();
  chat.abort = new AbortController();
  try {
    for (let round = 0; round < 6; round++) {
      const input = [{ role: 'developer', content: [{ type: 'input_text', text: context() }] }, ...history];
      const { text: out, items } = await CG.respond({ input, tools: TOOLS, signal: chat.abort.signal, onDelta: (t) => { live.text = t; drawMessages(); } });
      const calls = items.filter((i) => i.type === 'function_call');
      for (const it of items) { const c = clean(it); if (c && (c.type || c.content?.length)) history.push(c); }
      if (out) live.text = out;
      if (!calls.length) break;
      for (const call of calls) {
        let args = {};
        try { args = JSON.parse(call.arguments || '{}'); } catch {}
        let result;
        try { result = runTool(call.name, args); } catch (e) { result = { error: String(e.message || e) }; }
        history.push({ type: 'function_call_output', call_id: call.call_id, output: JSON.stringify(result) });
      }
      // La continuación va en un globo nuevo, después de las propuestas que se hayan mostrado.
      if (live.text) live = { role: 'assistant', text: '' };
      else view.splice(view.indexOf(live), 1);
      view.push(live);
      drawMessages();
    }
    if (!live.text) view.splice(view.indexOf(live), 1);
  } catch (e) {
    if (!live.text) view.splice(view.indexOf(live), 1);
    if (e.name !== 'AbortError') view.push({ role: 'note', text: '⚠️ ' + (e.message || e) });
  } finally {
    // La foto completa solo se manda en este mensaje; no se guarda en el historial.
    if (photo) msg.content = msg.content.map((c) => (c.type === 'input_image' ? { type: 'input_text', text: '[Aquí iba una foto de comida; ya no está disponible. Usa tu descripción anterior.]' } : c));
    chat.busy = false;
    chat.abort = null;
    persist();
    draw();
  }
}

// ---------- interfaz ----------
function md(s) {
  let h = esc(s);
  h = h.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|\n)#{1,4} (.+)/g, '$1<b>$2</b>');
  h = h.replace(/(^|\n)[-*•] /g, '$1• ');
  return h.replace(/\n/g, '<br>');
}

function messagesHtml() {
  if (!view.length) {
    return `<div class="chat-empty"><p><b>Pregúntame sobre lo que vas comiendo.</b></p>
      <p class="muted small">También puedes mandar una 📷 foto de tu plato.</p>
      ${['¿Cómo voy hoy?', '¿Qué me conviene cenar con lo que me queda?', 'Resume mi semana', 'Comí una empanada de pino a las 13:00'].map((q) => `<button class="chip" data-chat="ask" data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div>`;
  }
  return view.map((m) => {
    if (m.role === 'proposal') {
      const pr = chat.proposals[m.pid];
      if (!pr) return '';
      return `<div class="chat-prop card">
        <p><b>${esc(pr.resumen)}</b></p><ul>${pr.cambios.map((c) => `<li>${describe(c)}</li>`).join('')}</ul>
        ${pr.estado === 'pendiente' ? `<div class="row"><button class="btn primary sm" data-chat="apply" data-id="${m.pid}">Aplicar</button><button class="btn ghost sm" data-chat="discard" data-id="${m.pid}">Descartar</button></div>` : `<p class="muted small">${pr.estado === 'aplicada' ? '✓ Aplicada' : 'Descartada'}</p>`}
      </div>`;
    }
    if (m.role === 'note') return `<p class="note">${esc(m.text)}</p>`;
    const img = m.img && /^data:image\/jpeg;base64,/.test(m.img) ? `<img class="chat-img" src="${m.img}" alt="Foto de comida">` : '';
    return `<div class="msg ${m.role}">${img}${m.text ? md(m.text) : img ? '' : '<span class="dots">…</span>'}</div>`;
  }).join('');
}

function connectHtml() {
  const lg = chat.login;
  const warnOrigin = CG.originAllowed() ? '' : `<p class="note">El chat de ChatGPT solo funciona abriendo Bocado desde <b>http://localhost:5173</b> en la Mac (ChatGPT no acepta otras páginas). Tus datos de este teléfono llegan allá con <b>Perfil → Google → Sincronizar</b> o con un respaldo.</p>`;
  if (lg?.code) {
    return `<section class="card">
      <p><b>1.</b> Abre esta página y entra con tu cuenta de ChatGPT:</p>
      <a class="btn block" href="${esc(lg.url)}" target="_blank" rel="noopener">Abrir ${esc(lg.url.replace('https://', ''))}</a>
      <p><b>2.</b> Escribe este código:</p>
      <button class="code" data-chat="copy" title="Copiar">${esc(lg.code)}</button>
      <p class="muted small">${esc(lg.status || 'Esperando que lo apruebes…')}</p>
      <button class="btn ghost block" data-chat="cancel">Cancelar</button>
    </section>`;
  }
  return `${warnOrigin}<section class="card">
    <p><b>Conecta tu cuenta de ChatGPT</b> para conversar sobre lo que comes. Usa tu plan de ChatGPT (no hace falta API key).</p>
    <ul class="steps small"><li>ChatGPT lee tu registro, plan, metas y peso de esta app.</li><li>Si propone registrar o cambiar algo, tú decides con “Aplicar”.</li>
    <li>Antes, activa en ChatGPT → Configuración → Seguridad el <b>inicio de sesión con código de dispositivo</b>.</li></ul>
    ${lg?.error ? `<p class="note">${esc(lg.error)}</p>` : ''}
    <button class="btn primary block" data-chat="connect">Conectar con ChatGPT</button>
  </section>`;
}

function drawMessages() {
  const box = $('#chat-msgs');
  if (!box) return;
  const atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  box.innerHTML = messagesHtml();
  if (atEnd) box.scrollTop = box.scrollHeight;
}

function draw() {
  const root = $('#chat');
  if (!root) return;
  root.classList.toggle('open', chat.open);
  root.setAttribute('aria-hidden', chat.open ? 'false' : 'true');
  $('#chat-btn')?.classList.toggle('on', CG.isConnected());
  if (!chat.open) return;
  const connected = CG.isConnected();
  const typed = $('#chat-form textarea')?.value || ''; // no perder lo escrito al redibujar
  root.innerHTML = `<div class="chat-panel" role="dialog" aria-modal="true" aria-label="Chat con ChatGPT">
    <header><button class="icon" data-chat="close" aria-label="Cerrar">‹</button>
      <div class="grow"><b>ChatGPT</b><small>${connected ? esc([CG.cg.email, CG.cg.modelName].filter(Boolean).join(' · ') || 'Conectado') : 'Sin conectar'} · ${esc(P().name)}</small></div>
      ${connected ? `<button class="btn ghost sm" data-chat="new">Nueva</button><button class="btn ghost sm" data-chat="logout">Salir</button>` : ''}</header>
    ${connected ? `<div id="chat-msgs" class="chat-msgs"></div>
      ${chat.photo ? `<div class="chat-attach"><img src="${chat.photo.thumb}" alt="Foto por enviar"><span class="small">Foto lista. Agrega un comentario si quieres (ej. “la mitad”) y envía.</span><button type="button" class="icon" data-chat="unphoto" aria-label="Quitar foto">✕</button></div>` : ''}
      <form id="chat-form" class="chat-form">
      <input type="file" id="chat-file" accept="image/*" hidden>
      <button type="button" class="btn ghost sm chat-cam" data-chat="photo" aria-label="Foto de la comida" title="Foto de la comida" ${chat.busy ? 'disabled' : ''}>📷</button>
      <textarea name="q" rows="1" placeholder="${chat.photo ? 'Comentario (opcional)…' : 'Escribe sobre lo que comiste…'}" ${chat.busy ? 'disabled' : ''}></textarea>
      ${chat.busy ? '<button type="button" class="btn sm" data-chat="stop">Detener</button>' : '<button class="btn primary sm" aria-label="Enviar">Enviar</button>'}</form>`
    : `<div class="chat-msgs">${connectHtml()}</div>`}
  </div>`;
  if (connected) {
    const box = $('#chat-msgs');
    box.innerHTML = messagesHtml();
    box.scrollTop = box.scrollHeight;
    if (!chat.busy) { const ta = $('#chat-form textarea'); ta.value = typed; ta.focus({ preventScroll: true }); }
  }
}

async function connect() {
  chat.login = { status: 'Pidiendo código…' };
  draw();
  try {
    const dc = await CG.requestDeviceCode();
    const ctl = new AbortController();
    chat.login = { ...dc, ctl };
    draw();
    await CG.completeDeviceLogin(dc, ctl.signal);
    chat.login = null;
    draw();
    try { await CG.pickModel(); } catch (e) { view.push({ role: 'note', text: '⚠️ ' + e.message }); }
    draw();
  } catch (e) {
    chat.login = e.message === 'Cancelado' || e.name === 'AbortError' ? null : { error: e.message };
    draw();
  }
}

function mount() {
  const btn = document.createElement('button');
  btn.id = 'chat-btn';
  btn.className = 'chip chat-chip';
  btn.setAttribute('aria-label', 'Chat con ChatGPT');
  btn.innerHTML = '<span aria-hidden="true">💬</span><span>ChatGPT</span>';
  $('#who').before(btn);
  const root = document.createElement('div');
  root.id = 'chat';
  root.setAttribute('aria-hidden', 'true');
  document.body.appendChild(root);

  btn.addEventListener('click', () => { chat.open = true; draw(); });
  root.addEventListener('click', async (ev) => {
    const el = ev.target.closest('[data-chat]');
    if (!el) return;
    const a = el.dataset.chat;
    if (a === 'close') { chat.open = false; draw(); }
    if (a === 'connect') connect();
    if (a === 'cancel') { chat.login?.ctl?.abort(); chat.login = null; draw(); }
    if (a === 'copy') { try { await navigator.clipboard.writeText(chat.login.code); el.textContent = 'Copiado ✓'; setTimeout(() => draw(), 1200); } catch {} }
    if (a === 'ask') send(el.dataset.q);
    if (a === 'apply') applyProposal(el.dataset.id);
    if (a === 'discard') discardProposal(el.dataset.id);
    if (a === 'stop') chat.abort?.abort();
    if (a === 'photo') $('#chat-file')?.click();
    if (a === 'unphoto') { chat.photo = null; draw(); }
    if (a === 'new' && !chat.busy && (!view.length || confirm('¿Empezar una conversación nueva? Se borra esta conversación (tus datos de Bocado no).'))) { history = []; view = []; chat.proposals = {}; persist(); draw(); }
    if (a === 'logout' && confirm('¿Desconectar tu cuenta de ChatGPT de este dispositivo?')) { chat.abort?.abort(); CG.disconnect(); draw(); }
  });
  root.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const ta = ev.target.q;
    const t = ta.value;
    ta.value = '';
    send(t);
  });
  root.addEventListener('keydown', (ev) => {
    if (ev.target.name === 'q' && ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); ev.target.form.requestSubmit(); }
    if (ev.key === 'Escape') { chat.open = false; draw(); }
  });
  root.addEventListener('change', (ev) => {
    if (ev.target.id === 'chat-file') { const f = ev.target.files?.[0]; ev.target.value = ''; pickPhoto(f); }
  });
  root.addEventListener('input', (ev) => {
    if (ev.target.name === 'q') { ev.target.style.height = 'auto'; ev.target.style.height = Math.min(140, ev.target.scrollHeight) + 'px'; }
  });
  draw();
}

mount();
