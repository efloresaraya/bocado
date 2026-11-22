// Recordatorios: (1) notificaciones mientras la app está abierta/en segundo plano,
// (2) exportación .ics para que el calendario del teléfono avise aunque la app esté cerrada.
import { state } from './store.js';
import { planDayFor } from './plan.js';
import { dayView } from './engine.js';
import { ymd, addDays, hmToMin, nowMin, r0 } from './util.js';

let timers = [];
let toastFn = () => {};
export const setToast = (f) => (toastFn = f);

export async function enableNotifications() {
  if (!('Notification' in window)) return 'unsupported';
  const r = await Notification.requestPermission();
  state.settings.notify = r === 'granted';
  return r;
}

export async function notify(title, body, tag) {
  if (state.settings.notify && 'Notification' in window && Notification.permission === 'granted') {
    try {
      const reg = await navigator.serviceWorker?.getRegistration();
      if (reg) return reg.showNotification(title, { body, tag, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', data: { url: './#hoy' } });
      return new Notification(title, { body, tag });
    } catch {}
  }
  toastFn(`${title} — ${body}`);
}

/** Programa avisos de hoy para todos los perfiles del teléfono. */
export function scheduleToday() {
  timers.forEach(clearTimeout);
  timers = [];
  const today = ymd();
  const now = nowMin();
  const delay = Number(state.settings.askDelay) || 30;
  for (const p of state.profiles) {
    const pd = planDayFor(p, today);
    if (!pd) continue;
    const who = state.profiles.length > 1 ? `${p.name}: ` : '';
    for (const m of pd.meals) {
      const t = hmToMin(m.time);
      const kcal = r0(m.items.reduce((a, i) => a + i.kcal, 0));
      const at = (min, fn) => { if (min > now) timers.push(setTimeout(fn, (min - now) * 60000 - new Date().getSeconds() * 1000)); };
      at(t, () => notify(`${who}🍽 ${m.name} (${m.time})`, `${m.items.map((i) => i.food).join(', ')} · ${kcal} kcal`, `meal-${p.id}-${m.key}`));
      at(t + delay, () => {
        const v = dayView(p, today);
        const vm = v.meals.find((x) => x.key === m.key);
        if (vm && vm.items.some((i) => i.status === 'pending') && !vm.extras.length) {
          notify(`${who}¿Qué comiste en ${m.name}?`, 'Toca para registrarlo y ajustar el resto del día.', `ask-${p.id}-${m.key}`);
        }
      });
    }
  }
}

// ---------- .ics ----------
const icsEsc = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
function fold(line) {
  const out = [];
  let cur = '';
  for (const ch of line) {
    if (new TextEncoder().encode(cur + ch).length > 74) { out.push(cur); cur = ' ' + ch; } else cur += ch;
  }
  out.push(cur);
  return out.join('\r\n');
}
const stamp = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

export function buildICS(profile, days = 14, appUrl = location.href.split('#')[0]) {
  const delay = Number(state.settings.askDelay) || 30;
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Bocado//ES', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:Bocado · ${profile.name}`];
  const today = ymd();
  const now = stamp(new Date());
  for (let i = 0; i < days; i++) {
    const date = addDays(today, i);
    const pd = planDayFor(profile, date);
    if (!pd) continue;
    for (const m of pd.meals) {
      const kcal = r0(m.items.reduce((a, x) => a + x.kcal, 0));
      const desc = m.items.map((x) => `• ${x.food}${x.qty ? ` (${x.qty})` : ''} — ${r0(x.kcal)} kcal`).join('\n') + `\n\nRegistra lo que comiste: ${appUrl}#hoy`;
      L.push('BEGIN:VEVENT',
        `UID:${profile.id}-${date}-${m.key}@bocado`,
        `DTSTAMP:${now}`,
        `DTSTART:${date.replace(/-/g, '')}T${m.time.replace(':', '')}00`,
        'DURATION:PT20M',
        `SUMMARY:${icsEsc(`🍽 ${m.name} · ${kcal} kcal`)}`,
        `DESCRIPTION:${icsEsc(desc)}`,
        `URL:${appUrl}#hoy`,
        'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:PT0M', `DESCRIPTION:${icsEsc(`Hora de ${m.name}`)}`, 'END:VALARM',
        'BEGIN:VALARM', 'ACTION:DISPLAY', `TRIGGER:PT${delay}M`, `DESCRIPTION:${icsEsc(`¿Qué comiste en ${m.name}? Regístralo en Bocado`)}`, 'END:VALARM',
        'END:VEVENT');
    }
  }
  L.push('END:VCALENDAR');
  return L.map(fold).join('\r\n') + '\r\n';
}
