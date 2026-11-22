// Importa planes generados por Claude / ChatGPT (JSON tolerante a variaciones).
import { norm, num, diffDays, parseYmd } from './util.js';
import { normCat, CATEGORIES } from './foods.js';

export const PROMPT = `Convierte el plan de alimentación que te doy (o créame uno si te lo pido) al siguiente formato JSON. Responde SOLO con el JSON, sin explicaciones.

Reglas:
- "kcal" y "proteina" son números por la porción indicada en "cantidad".
- "categoria" debe ser una de: ${Object.keys(CATEGORIES).join(', ')}.
- Para cada alimento principal agrega 1 o 2 "alternativas" de la MISMA categoría con MENOS calorías.
- Marca "opcional": true en lo que se pueda quitar sin problema (aderezos, postres, extras).
- Si el plan es por día de la semana usa "dia": "lunes"…"domingo". Si es un ciclo, usa "dia": 1, 2, 3…
- Si el plan es para varias personas, usa "personas": [{"nombre": "...", "calorias_diarias": ..., "dias": [...]}].

Formato:
{
  "nombre": "Plan semana 1",
  "calorias_diarias": 1800,
  "dias": [
    {
      "dia": "lunes",
      "comidas": [
        {
          "nombre": "Desayuno",
          "hora": "08:00",
          "alimentos": [
            {
              "alimento": "Avena cocida con leche descremada",
              "cantidad": "40 g + 1 taza",
              "kcal": 233,
              "proteina": 13,
              "categoria": "carbohidrato",
              "opcional": false,
              "alternativas": [
                {"alimento": "Pan integral", "cantidad": "2 rebanadas", "kcal": 140, "proteina": 6, "categoria": "carbohidrato"}
              ]
            }
          ]
        }
      ]
    }
  ]
}`;

export const EXAMPLE = {
  nombre: 'Plan ejemplo (ciclo de 3 días)',
  calorias_diarias: 1800,
  dias: [
    {
      dia: 1,
      comidas: [
        { nombre: 'Desayuno', hora: '08:00', alimentos: [
          { alimento: 'Huevos revueltos', cantidad: '2 piezas', kcal: 180, proteina: 12, categoria: 'proteina', alternativas: [{ alimento: 'Claras de huevo', cantidad: '4 piezas', kcal: 68, proteina: 14, categoria: 'proteina' }] },
          { alimento: 'Tortilla de maíz', cantidad: '2 piezas', kcal: 104, proteina: 2, categoria: 'carbohidrato' },
          { alimento: 'Papaya', cantidad: '1 taza', kcal: 55, proteina: 1, categoria: 'fruta' },
          { alimento: 'Café con leche', cantidad: '1 taza', kcal: 60, proteina: 4, categoria: 'bebida', opcional: true },
        ] },
        { nombre: 'Colación', hora: '11:30', alimentos: [
          { alimento: 'Yogur griego natural', cantidad: '150 g', kcal: 100, proteina: 15, categoria: 'lacteo' },
          { alimento: 'Almendras', cantidad: '15 piezas', kcal: 105, proteina: 4, categoria: 'grasa', opcional: true },
        ] },
        { nombre: 'Comida', hora: '14:30', alimentos: [
          { alimento: 'Pechuga de pollo a la plancha', cantidad: '150 g', kcal: 250, proteina: 46, categoria: 'proteina', alternativas: [{ alimento: 'Tilapia a la plancha', cantidad: '150 g', kcal: 190, proteina: 39, categoria: 'proteina' }] },
          { alimento: 'Arroz integral', cantidad: '1 taza', kcal: 216, proteina: 5, categoria: 'carbohidrato', alternativas: [{ alimento: 'Quinoa', cantidad: '½ taza', kcal: 111, proteina: 4, categoria: 'carbohidrato' }] },
          { alimento: 'Verduras al vapor', cantidad: '1½ taza', kcal: 75, proteina: 3, categoria: 'verdura' },
          { alimento: 'Aguacate', cantidad: '⅓ pieza', kcal: 80, proteina: 1, categoria: 'grasa', opcional: true },
        ] },
        { nombre: 'Colación', hora: '17:30', alimentos: [
          { alimento: 'Manzana', cantidad: '1 pieza', kcal: 95, proteina: 0, categoria: 'fruta' },
          { alimento: 'Crema de cacahuate', cantidad: '1 cucharada', kcal: 95, proteina: 4, categoria: 'grasa', opcional: true },
        ] },
        { nombre: 'Cena', hora: '20:30', alimentos: [
          { alimento: 'Tostadas horneadas de atún', cantidad: '3 piezas', kcal: 300, proteina: 30, categoria: 'platillo', alternativas: [{ alimento: 'Ensalada de atún con pepino', cantidad: '1 plato', kcal: 190, proteina: 28, categoria: 'platillo' }] },
          { alimento: 'Té sin azúcar', cantidad: '1 taza', kcal: 2, proteina: 0, categoria: 'bebida' },
        ] },
      ],
    },
    {
      dia: 2,
      comidas: [
        { nombre: 'Desayuno', hora: '08:00', alimentos: [
          { alimento: 'Avena con leche descremada', cantidad: '40 g + 1 taza', kcal: 233, proteina: 13, categoria: 'carbohidrato' },
          { alimento: 'Plátano', cantidad: '1 pieza', kcal: 105, proteina: 1, categoria: 'fruta', alternativas: [{ alimento: 'Fresas', cantidad: '1 taza', kcal: 50, proteina: 1, categoria: 'fruta' }] },
        ] },
        { nombre: 'Colación', hora: '11:30', alimentos: [
          { alimento: 'Jícama con limón', cantidad: '1 taza', kcal: 45, proteina: 1, categoria: 'verdura' },
          { alimento: 'Queso panela', cantidad: '40 g', kcal: 100, proteina: 7, categoria: 'lacteo' },
        ] },
        { nombre: 'Comida', hora: '14:30', alimentos: [
          { alimento: 'Bistec de res magro', cantidad: '120 g', kcal: 216, proteina: 31, categoria: 'proteina' },
          { alimento: 'Frijoles de olla', cantidad: '½ taza', kcal: 115, proteina: 7, categoria: 'leguminosa' },
          { alimento: 'Tortilla de maíz', cantidad: '3 piezas', kcal: 156, proteina: 3, categoria: 'carbohidrato', alternativas: [{ alimento: 'Tortilla de maíz', cantidad: '1 pieza', kcal: 52, proteina: 1, categoria: 'carbohidrato' }] },
          { alimento: 'Nopales asados', cantidad: '1 taza', kcal: 20, proteina: 1, categoria: 'verdura' },
          { alimento: 'Agua de jamaica natural', cantidad: '1 vaso', kcal: 60, proteina: 0, categoria: 'bebida', opcional: true },
        ] },
        { nombre: 'Cena', hora: '20:30', alimentos: [
          { alimento: 'Sándwich de pavo integral', cantidad: '1 pieza', kcal: 300, proteina: 22, categoria: 'platillo' },
          { alimento: 'Pepino con chile', cantidad: '1 taza', kcal: 16, proteina: 1, categoria: 'verdura' },
          { alimento: 'Gelatina sin azúcar', cantidad: '1 taza', kcal: 10, proteina: 1, categoria: 'snack', opcional: true },
        ] },
      ],
    },
    {
      dia: 3,
      comidas: [
        { nombre: 'Desayuno', hora: '08:00', alimentos: [
          { alimento: 'Chilaquiles verdes horneados con pollo', cantidad: '1 plato', kcal: 420, proteina: 28, categoria: 'platillo' },
          { alimento: 'Melón', cantidad: '1 taza', kcal: 54, proteina: 1, categoria: 'fruta' },
        ] },
        { nombre: 'Comida', hora: '14:30', alimentos: [
          { alimento: 'Salmón al horno', cantidad: '120 g', kcal: 250, proteina: 24, categoria: 'proteina', alternativas: [{ alimento: 'Tilapia al horno', cantidad: '120 g', kcal: 154, proteina: 31, categoria: 'proteina' }] },
          { alimento: 'Papa cocida', cantidad: '1 mediana', kcal: 130, proteina: 3, categoria: 'carbohidrato' },
          { alimento: 'Ensalada verde con aceite de oliva', cantidad: '1 plato', kcal: 135, proteina: 2, categoria: 'verdura' },
        ] },
        { nombre: 'Colación', hora: '17:30', alimentos: [
          { alimento: 'Palomitas naturales', cantidad: '3 tazas', kcal: 93, proteina: 3, categoria: 'carbohidrato' },
        ] },
        { nombre: 'Cena', hora: '20:30', alimentos: [
          { alimento: 'Tacos de pollo asado', cantidad: '2 piezas', kcal: 260, proteina: 20, categoria: 'platillo' },
          { alimento: 'Pico de gallo', cantidad: '½ taza', kcal: 20, proteina: 1, categoria: 'verdura' },
        ] },
      ],
    },
  ],
};

const WEEKDAYS = { domingo: 0, lunes: 1, martes: 2, miercoles: 3, jueves: 4, viernes: 5, sabado: 6,
  sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6 };
const DEFAULT_TIMES = [[/desayun|breakfast/, '08:00'], [/almuerz|brunch/, '10:30'], [/comida|lunch|almuerzo/, '14:30'],
  [/merienda/, '18:00'], [/cena|dinner/, '20:30'], [/colacion|snack|refrigerio|tentempie/, null]];

const pick = (o, ...keys) => { for (const k of keys) if (o && o[k] != null && o[k] !== '') return o[k]; };

/** Extrae JSON de un texto (quita ```json, comillas tipográficas, comas finales). */
export function parsePlanText(text) {
  let t = String(text || '').trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) t = fence[1];
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b < a) throw new Error('No encontré un bloque JSON. Pide a la IA que responda solo con el JSON.');
  t = t.slice(a, b + 1);
  try { return JSON.parse(t); } catch {}
  const fixed = t.replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/,\s*([}\]])/g, '$1');
  try { return JSON.parse(fixed); } catch (e) {
    throw new Error('El JSON tiene un error de formato: ' + e.message);
  }
}

function normFood(f) {
  const food = String(pick(f, 'alimento', 'food', 'nombre', 'name', 'item') || '').trim();
  return {
    food,
    qty: String(pick(f, 'cantidad', 'qty', 'porcion', 'porción', 'portion', 'quantity') || '').trim(),
    kcal: num(pick(f, 'kcal', 'calorias', 'calorías', 'calories', 'cal')),
    protein: num(pick(f, 'proteina', 'proteína', 'protein', 'prot')),
    category: normCat(pick(f, 'categoria', 'categoría', 'category', 'grupo', 'group'), food),
  };
}

function defaultTime(name, idx, count) {
  const n = norm(name);
  for (const [re, t] of DEFAULT_TIMES) if (re.test(n) && t) return t;
  const start = 8 * 60, end = 20.5 * 60;
  const m = count > 1 ? start + ((end - start) * idx) / (count - 1) : 13 * 60;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(Math.round(m % 60)).padStart(2, '0')}`;
}

function normTime(t) {
  const m = String(t || '').match(/(\d{1,2})(?:[:.h](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?/i);
  if (!m) return null;
  let h = Number(m[1]); const mi = Number(m[2] || 0);
  if (h > 23 || mi > 59) return null;
  const ap = (m[3] || '').toLowerCase();
  if (ap.startsWith('p') && h < 12) h += 12;
  if (ap.startsWith('a') && h === 12) h = 0;
  return `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`;
}

function normDay(d, di, warnings) {
  const rawDia = pick(d, 'dia', 'día', 'day', 'weekday', 'nombre', 'label');
  const date = String(pick(d, 'fecha', 'date') || '').match(/\d{4}-\d{2}-\d{2}/)?.[0] || null;
  const wd = typeof rawDia === 'string' ? WEEKDAYS[norm(rawDia)] : undefined;
  const rawMeals = pick(d, 'comidas', 'meals', 'tiempos') || [];
  const meals = rawMeals.map((m, mi) => {
    const name = String(pick(m, 'nombre', 'name', 'tipo', 'tiempo', 'meal') || `Comida ${mi + 1}`);
    let rawItems = pick(m, 'alimentos', 'items', 'foods', 'platillos') || [];
    if (!rawItems.length && pick(m, 'kcal', 'calorias', 'calories')) rawItems = [{ ...m, alimento: pick(m, 'descripcion', 'description') || name }];
    const key = `d${di}m${mi}`;
    const items = rawItems.map((it, ii) => {
      const f = typeof it === 'string' ? normFood({ alimento: it }) : normFood(it);
      if (!f.kcal) warnings.add(`"${f.food || 'alimento'}" no trae calorías (se tomará como 0).`);
      return {
        ...f,
        id: `${key}i${ii}`,
        optional: !!pick(it, 'opcional', 'optional'),
        swaps: (pick(it, 'alternativas', 'swaps', 'alternatives', 'sustitutos') || []).map(normFood).filter((s) => s.food),
      };
    }).filter((i) => i.food);
    return { key, name, time: normTime(pick(m, 'hora', 'time', 'horario')) || null, items };
  });
  meals.forEach((m, i) => { if (!m.time) m.time = defaultTime(m.name, i, meals.length); });
  meals.sort((a, b) => a.time.localeCompare(b.time));
  return {
    idx: di,
    label: typeof rawDia === 'number' ? `Día ${rawDia}` : String(rawDia || `Día ${di + 1}`),
    weekday: wd ?? (typeof pick(d, 'weekday') === 'number' ? d.weekday : null),
    date,
    meals,
  };
}

function normOnePlan(raw, fallbackName) {
  const warnings = new Set();
  let rawDays = pick(raw, 'dias', 'días', 'days', 'semana', 'week', 'plan') || [];
  if (!Array.isArray(rawDays) && typeof rawDays === 'object') {
    rawDays = Object.entries(rawDays).map(([k, v]) => (Array.isArray(v) ? { dia: k, comidas: v } : { dia: k, ...v }));
  }
  if (!rawDays.length && pick(raw, 'comidas', 'meals')) rawDays = [raw];
  const days = rawDays.map((d, i) => normDay(d, i, warnings));
  if (!days.length) throw new Error('El plan no tiene días ("dias").');
  const dayK = days.map((d) => d.meals.reduce((a, m) => a + m.items.reduce((b, i) => b + i.kcal, 0), 0));
  const avg = Math.round(dayK.reduce((a, b) => a + b, 0) / days.length);
  let target = num(pick(raw, 'calorias_diarias', 'calorías_diarias', 'dailyTarget', 'meta', 'target', 'kcal_diarias', 'calorias'));
  if (!target) { target = avg; warnings.add(`No traía meta diaria; usé el promedio del plan (${avg} kcal).`); }
  const mode = days.every((d) => d.date) ? 'date' : days.every((d) => d.weekday != null) ? 'weekday' : 'cycle';
  return {
    name: String(pick(raw, 'nombre', 'name', 'titulo', 'title') || fallbackName || 'Mi plan'),
    person: pick(raw, 'nombre_persona', 'persona', 'person') || null,
    dailyTarget: Math.round(target),
    avgKcal: avg,
    mode,
    days,
    foods: (pick(raw, 'equivalentes', 'foods', 'catalogo', 'catálogo') || []).map(normFood).filter((f) => f.food && f.kcal),
    warnings: [...warnings],
    importedAt: new Date().toISOString(),
  };
}

/** Devuelve una lista de planes [{personName|null, plan}] */
export function normalizeImport(raw) {
  const people = pick(raw, 'personas', 'people', 'perfiles', 'profiles');
  if (Array.isArray(people) && people.length) {
    return people.map((p, i) => {
      const plan = normOnePlan({ ...p, nombre: pick(raw, 'nombre', 'name') || pick(p, 'plan') || 'Plan' }, 'Plan');
      return { personName: String(pick(p, 'nombre', 'name', 'persona') || `Persona ${i + 1}`), plan };
    });
  }
  return [{ personName: null, plan: normOnePlan(raw) }];
}

/** Día del plan que toca en una fecha. */
export function planDayFor(profile, date) {
  const p = profile.plan;
  if (!p || !p.days.length) return null;
  if (profile.planStart && date < profile.planStart) return null;
  if (p.mode === 'date') return p.days.find((d) => d.date === date) || null;
  if (p.mode === 'weekday') return p.days.find((d) => d.weekday === parseYmd(date).getDay()) || null;
  const n = p.days.length;
  const i = ((diffDays(date, profile.planStart || date) % n) + n) % n;
  return p.days[i];
}

/** Todos los alimentos mencionados en el plan (para el buscador). */
export function planFoods(plan) {
  if (!plan) return [];
  const out = [];
  for (const d of plan.days) for (const m of d.meals) for (const i of m.items) { out.push(i); out.push(...i.swaps); }
  out.push(...(plan.foods || []));
  return out;
}
