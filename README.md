# Bocado — plan de comidas y calorías

App web instalable (PWA) para Android e iPhone. Pesa ~130 KB, funciona sin internet y guarda todo en el teléfono.

## Qué hace
- **Importa tu plan** de Claude o ChatGPT (pestaña *Plan* → "Copiar prompt" → pégalo en la IA con tu plan → pega la respuesta). Acepta ciclos (día 1, 2, 3…), días de la semana o fechas, y planes para varias personas a la vez.
- **Hoy**: las comidas del día; toca ✓ para marcar lo que comiste, o toca un alimento para elegir porción, cambiarlo por algo más ligero o quitarlo.
- **Te pregunta qué comiste** cuando ya pasó la hora de una comida ("Lo del plan / Otra cosa / No comí").
- **Ajuste en el momento**: si con lo que registraste te pasarías, calcula el ajuste *óptimo exacto* para lo que queda del día (programación dinámica, knapsack de elección múltiple): reducir porciones, cambiar por alternativas de la misma categoría con menos calorías o quitar opcionales, con la menor alteración posible y cuidando la proteína. Si rechazas un cambio (✕) recalcula y aprende que no te gusta ese cambio.
- Nunca propone recortar más de la mitad de lo que queda ni bajar del mínimo diario; el exceso se puede **repartir en los próximos 3 días** (máx. 10% por día).
- **Calendario** mensual (verde en meta, rojo excedido) y **Diario** con el historial.
- **Recordatorios**: notificaciones de la app y archivo `.ics` para el calendario del teléfono (avisos a la hora de cada comida y "¿qué comiste?" después).
- Varias personas en el mismo teléfono, o cada quien en el suyo. Respaldo/restauración en JSON.

## Probar en la Mac
```bash
cd ~/app_calorias_calendario && python3 -m http.server 5173
```
Abre http://localhost:5173

## Instalar en los teléfonos
La app necesita estar publicada en HTTPS (gratis) para instalarse:
1. Sube esta carpeta a GitHub Pages, Netlify o Cloudflare Pages.
2. **iPhone** (Safari): abrir el enlace → Compartir → *Agregar a inicio*. Después, en Perfil → *Activar notificaciones* (requiere iOS 16.4+).
3. **Android** (Chrome): abrir el enlace → menú ⋮ → *Instalar app*.

### Sobre las notificaciones
Una web app no puede programar avisos con la app totalmente cerrada sin un servidor. Por eso hay dos capas:
- Notificaciones de la app (cuando está abierta o en segundo plano).
- **Perfil → Descargar recordatorios (.ics)**: se agregan al Calendario de Apple o Google y avisan siempre. (Google Calendar ignora las alarmas del archivo y usa tus avisos predeterminados.) Vuelve a descargarlo cada 2 semanas o al cambiar de plan.

## Archivos
- `js/optimizer.js` — optimizador exacto (DP).
- `js/engine.js` — lógica del día, opciones de ajuste y reparto de excesos.
- `js/plan.js` — prompt para la IA e importador tolerante.
- `js/foods.js` — base local de ~150 alimentos comunes.
- `ejemplos/plan-ejemplo.json` — plan de muestra.

Las calorías son estimaciones; para metas personalizadas consulta a un profesional de la salud.
