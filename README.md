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
- **Google (opcional)**: nombre y foto de la cuenta, respaldo/sincronización en Google Drive (carpeta oculta de la app) y eventos de comidas en Google Calendar.
- **Peso**: registro, promedio de 7 días, meta, IMC y gráfico (pestaña *Diario*).
- **Productos chilenos**: el buscador incluye ~5.000 productos vendidos en Chile, con marca, porción, tiendas (Jumbo, Santa Isabel, Líder, Unimarc cuando se conoce) y sellos "ALTO EN" calculados.

## Chat con ChatGPT (botón 💬 arriba)
Conversa sobre lo que comes con tu cuenta de ChatGPT (la misma de Codex; **sin API key**).
- **Conectar con ChatGPT** pide un código: ábrelo en `auth.openai.com/codex/device` y apruébalo. Antes, activa en ChatGPT → Configuración → Seguridad el *inicio de sesión con código de dispositivo*.
- El chat lee tu registro, plan, metas y peso; si propone registrar o cambiar algo, aparece una tarjeta con **Aplicar / Descartar**.
- **Funciona en la app de Android o abriendo la web desde `http://localhost:5173` en la Mac.** ChatGPT solo acepta ciertos puertos de `localhost` (5173, 8000, 3000, 3002, 5000, 5001); rechaza `127.0.0.1`, otros puertos (como 8080) y GitHub Pages.

## App de Android
Descarga **[bocado.apk](https://github.com/efloresaraya/bocado/releases/latest/download/bocado.apk)** desde el teléfono e instálala (Android pedirá permitir instalar apps de esa fuente).
- Es la misma web de Bocado dentro de una app, servida internamente como `http://localhost:5173`, así que el chat con ChatGPT funciona en el teléfono.
- Se compila sola con GitHub Actions (`.github/workflows/android.yml`) cada vez que cambia la web o `android/`; cada APK nuevo se instala encima sin borrar tus datos si el repo tiene los secretos `ANDROID_KEYSTORE_B64` y `ANDROID_KEYSTORE_PASSWORD` (la llave de firma; nunca se sube al código).
- Sus datos son aparte de los del navegador: pásalos con *Perfil → Exportar respaldo* en el navegador e *Importar respaldo* en la app.
- Conectar con Google usa el inicio de sesión de Android (Google no permite iniciar sesión dentro de la vista web) y el mismo respaldo de Drive que la web. Requiere, una sola vez, un ID de cliente **Android** en el mismo proyecto de Google Cloud que el de la web: paquete `cl.bocado.app` y la huella SHA-1 de la llave de firma (`keytool -list -v -keystore android/llave-local/bocado.keystore`).
- Las notificaciones de la web no funcionan dentro de la app; los recordatorios `.ics` sí se pueden guardar.
- La sesión queda solo en ese navegador (no va al respaldo ni a Drive). Usa un acceso no oficial de Codex: podría dejar de funcionar si OpenAI lo cambia.
- Archivos: `js/chatgpt.js` (inicio de sesión y conexión), `js/chat.js` (panel y herramientas sobre tus datos).

## Base de alimentos de Chile (`data/alimentos-cl.json`)
Generada con `scripts/actualizar_alimentos.py` a partir de **Open Food Facts**, la base colaborativa y abierta de productos envasados. Se actualiza sola el día 1 de cada mes con GitHub Actions (`.github/workflows/alimentos.yml`) o manualmente desde la pestaña *Actions*.

- No se extraen datos de los sitios de los supermercados: sus términos lo prohíben. La tienda aparece cuando la comunidad de Open Food Facts la registró, por eso solo una parte de los productos la tiene.
- Los sellos "ALTO EN" se **calculan** con los límites de la Ley 20.606 a partir de la tabla nutricional; pueden diferir del envase.
- Datos de Open Food Facts © sus colaboradores, bajo licencia [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). La base derivada `data/alimentos-cl.json` se publica bajo la misma licencia.
- Si un producto no está o tiene datos malos, se puede agregar o corregir en la app de Open Food Facts escaneando el código de barras; aparecerá en la siguiente actualización.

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
- `js/google.js` — conexión con Google (Drive y Calendar).
- `js/weight.js` — seguimiento de peso y gráfico.
- `scripts/actualizar_alimentos.py` — genera la base de productos chilenos.
- `ejemplos/plan-ejemplo.json` — plan de muestra.

Las calorías son estimaciones; para metas personalizadas consulta a un profesional de la salud.
