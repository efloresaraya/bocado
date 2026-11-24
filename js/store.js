// Todo se guarda en el teléfono (localStorage). Nada sale a internet.
import { uid, ymd } from './util.js';

const KEY = 'bocado.v1';

function blank() {
  const id = uid();
  return {
    v: 1,
    activeId: id,
    profiles: [{ id, name: 'Yo', target: 1800, floor: 1200, plan: null, planStart: ymd() }],
    logs: {}, // logs[profileId][fecha] = { entries, skipped, mods, adjust }
    prefs: {}, // prefs[profileId][alimento] = { remove, reduce, swap } (aprendizaje de rechazos)
    custom: [], // alimentos guardados por el usuario
    settings: { notify: false, askDelay: 30 },
  };
}

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s && Array.isArray(s.profiles) && s.profiles.length) {
      const b = blank();
      return { ...b, ...s, settings: { ...b.settings, ...(s.settings || {}) } };
    }
  } catch {}
  return blank();
}

export const state = load();

const listeners = [];
export const onSave = (f) => listeners.push(f);

function persist() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { console.warn('No se pudo guardar', e); }
}

export function save() {
  state.updatedAt = Date.now();
  persist();
  for (const f of listeners) try { f(); } catch {}
}

/** keepStamp: conserva updatedAt del objeto (al bajar datos de Drive). */
export function replaceState(obj, keepStamp = false) {
  if (!obj || !Array.isArray(obj.profiles) || !obj.profiles.length) throw new Error('Respaldo inválido');
  for (const k of Object.keys(state)) delete state[k];
  Object.assign(state, blank(), obj);
  if (keepStamp) persist(); else save();
}

export const activeProfile = () => state.profiles.find((p) => p.id === state.activeId) || state.profiles[0];

export function addProfile(name) {
  const p = { id: uid(), name, target: 1800, floor: 1200, plan: null, planStart: ymd() };
  state.profiles.push(p);
  save();
  return p;
}

const emptyDay = () => ({ entries: [], skipped: {}, mods: {}, adjust: 0 });
export const getDay = (pid, date) => state.logs[pid]?.[date] || emptyDay();
export function ensureDay(pid, date) {
  const L = (state.logs[pid] ||= {});
  return (L[date] ||= emptyDay());
}
