/**
 * Gamexdrive API — Cloudflare Worker (gratis)
 * ------------------------------------------------------------
 * Un solo programa con dos funciones para tu web:
 *
 *   GET  /tasa            → tasa oficial del dólar leída de https://www.bcv.org.ve/
 *                           { "usd": 904.4485, "fecha": "2026-11-12", "fuente": "bcv.org.ve" }
 *   POST /visto?id=5      → suma una visita al producto 5 (la web lo llama al abrir un producto)
 *   GET  /top?n=12        → productos más vistos del mes
 *                           { "mes": "2026-11", "top": [ { "id": 5, "visitas": 42 }, ... ] }
 *   POST /evento?tipo=visita&src=instagram   → cuenta una visita a la web (o tipo=pedido)
 *   GET  /stats?clave=TU_CLAVE&dias=30       → estadísticas privadas (para stats.html)
 *   GET  /inventario                         → stock en vivo { items: { "27": { cantidad: 0, stock: false } } }
 *   POST /admin/stock   (cabecera X-Clave)   → guarda el stock de un producto y, si es venta, la anota (admin.html)
 *   GET  /admin/ventas  (cabecera X-Clave)   → ventas anotadas por día { dias: [ { fecha, ventas: [...] } ] }
 *
 * PUBLICACIÓN AUTOMÁTICA (recomendada)
 *   Este archivo se publica solo junto con la web gracias a wrangler.jsonc:
 *   Cloudflare → Workers & Pages → Create → Import a repository → josecolinar/gamexdrive.
 *   Cada cambio en GitHub se publica solo. Solo falta crear el secreto STATS_CLAVE (paso 5).
 *
 * PUBLICACIÓN MANUAL (alternativa)
 *   1. dash.cloudflare.com → Storage & Databases → KV → Create namespace → nombre: VISITAS
 *   2. Workers & Pages → Create → Create Worker → nombre: gamexdrive-api → Deploy → Edit code
 *   3. Borra el código de ejemplo, pega TODO este archivo y presiona Deploy.
 *   4. En el worker: Settings → Bindings → Add → KV namespace
 *        Variable name: VISITAS    ·   KV namespace: VISITAS   → Save / Deploy
 *   5. Settings → Variables and Secrets → Add → Type: Secret
 *        Name: STATS_CLAVE   ·   Value: una clave que solo tú sepas (para ver tus estadísticas)
 *   6. Copia la dirección (ej: https://gamexdrive-api.TUUSUARIO.workers.dev)
 *      y pégala en la web en CONFIG.api
 */

const BCV_URL = "https://www.bcv.org.ve/";
const CACHE_TASA = 3600; // 1 hora

// Sitios que pueden usar este worker
const ORIGENES = [
  "https://gamexdrive.work",
  "https://www.gamexdrive.work",
  "https://josecolinar.github.io",
  "https://gamexdrive.pages.dev",
  "https://gamexdrive.netlify.app",
];

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "";
    const permitido = ORIGENES.includes(origin) || origin === url.origin;
    const cors = {
      "Access-Control-Allow-Origin": permitido ? (origin || url.origin) : ORIGENES[0],
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, X-Clave, X-Usuario",
      "Vary": "Origin",
    };
    if (request.method === "OPTIONS") return new Response(null, { headers: cors });

    try {
      if (url.pathname === "/tasa") return await tasa(ctx, cors, url.searchParams.get("debug") === "1");
      if (url.pathname === "/visto" && request.method === "POST") return await visto(url, env, request, cors);
      if (url.pathname === "/top") return await top(url, env, cors);
      if (url.pathname === "/evento" && request.method === "POST") return await evento(url, env, request, cors);
      if (url.pathname === "/stats") return await stats(url, env, cors);
      if (url.pathname === "/inventario") return await inventario(env, cors);
      if (url.pathname === "/admin/stock" && request.method === "POST") return await adminStock(request, env, cors);
      if (url.pathname === "/admin/ventas") return await adminVentas(url, request, env, cors);
      if (url.pathname === "/feria/estado") return await feriaEstado(url, request, env, cors);
      if (url.pathname === "/feria/sync" && request.method === "POST") return await feriaSync(url, request, env, cors);
      // Cualquier otra ruta: la web (cuando el worker se publica junto con los archivos)
      if (env.ASSETS) return env.ASSETS.fetch(request);
      if (url.pathname === "/") return await tasa(ctx, cors);
      return json({ error: "Ruta no encontrada" }, cors, 404);
    } catch (err) {
      return json({ error: String(err.message || err) }, cors, 500);
    }
  },
};

/* ---------------- Tasa BCV ---------------- */
async function tasa(ctx, cors, debug = false) {
  const cache = caches.default;
  const clave = new Request("https://cache.local/tasa-bcv");
  const ultimaClave = new Request("https://cache.local/tasa-bcv-ultima");
  if (!debug) { const guardada = await cache.match(clave); if (guardada) return conCors(guardada, cors); }
  const h = { "Content-Type": "application/json; charset=utf-8" };
  const errores = [];
  let dato = null;
  // 1) Página oficial del BCV
  try {
    const r = await fetch(BCV_URL, { headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
      "Accept": "text/html,application/xhtml+xml", "Accept-Language": "es-VE,es;q=0.9" } });
    const html = await r.text();
    if (debug) errores.push({ bcv_status: r.status, largo: html.length });
    if (!r.ok) throw new Error("BCV respondió " + r.status);
    const m = html.match(/id="dolar"[\s\S]*?<strong[^>]*>\s*([\d.,]+)\s*<\/strong>/i)
           || html.match(/>\s*USD\s*<[\s\S]{0,400}?<strong[^>]*>\s*([\d.,]+)\s*<\/strong>/i);
    if (!m) throw new Error("No se encontró la tasa en la página del BCV");
    const usd = parseFloat(m[1].replace(/\./g, "").replace(",", "."));
    if (!(usd > 0)) throw new Error("Tasa inválida");
    const f = html.match(/Fecha Valor[\s\S]*?content="([^"]+)"/i);
    dato = { usd, fecha: f ? f[1].slice(0, 10) : "", fuente: "bcv.org.ve" };
  } catch (e) { errores.push(String(e.message || e)); }
  // 2) Respaldo: dolarapi (publica la tasa oficial del BCV)
  if (!dato) {
    try {
      const r = await fetch("https://ve.dolarapi.com/v1/dolares/oficial", { headers: { "Accept": "application/json" } });
      const j = await r.json();
      const usd = Number(j.promedio || j.venta || j.compra);
      if (!(usd > 0)) throw new Error("dolarapi sin tasa");
      dato = { usd, fecha: String(j.fechaActualizacion || "").slice(0, 10), fuente: "BCV (vía dolarapi)" };
    } catch (e) { errores.push("dolarapi: " + String(e.message || e)); }
  }
  if (debug) return json({ dato, errores }, cors);
  if (dato) {
    const cuerpo = JSON.stringify({ ...dato, actualizado: new Date().toISOString() });
    ctx.waitUntil(cache.put(clave, new Response(cuerpo, { headers: { ...h, "Cache-Control": `public, max-age=${CACHE_TASA}` } })));
    ctx.waitUntil(cache.put(ultimaClave, new Response(cuerpo, { headers: { ...h, "Cache-Control": "public, max-age=604800" } })));
    return new Response(cuerpo, { headers: { ...h, ...cors } });
  }
  const ultima = await cache.match(ultimaClave);
  if (ultima) return conCors(ultima, cors);
  return json({ error: errores.join(" | ") }, cors, 502);
}

/* ---------------- Visitas ---------------- */
function mesCaracas() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Caracas", year: "numeric", month: "2-digit" }).format(new Date()).slice(0, 7);
}
function mesAnterior(mes) {
  const [y, m] = mes.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 2, 1));
  return d.toISOString().slice(0, 7);
}

async function visto(url, env, request, cors) {
  if (!env.VISITAS) return json({ error: "Falta conectar el KV 'VISITAS'" }, cors, 500);
  const origin = request.headers.get("Origin") || "";
  if (!ORIGENES.includes(origin) && origin !== url.origin) return json({ ok: false }, cors, 403); // solo cuenta visitas desde tu web
  const id = parseInt(url.searchParams.get("id"), 10);
  if (!(id > 0) || id > 100000) return json({ error: "id inválido" }, cors, 400);
  const clave = "mes:" + mesCaracas();
  const datos = (await env.VISITAS.get(clave, "json")) || {};
  datos[id] = (datos[id] || 0) + 1;
  await env.VISITAS.put(clave, JSON.stringify(datos), { expirationTtl: 60 * 60 * 24 * 120 });
  return json({ ok: true }, cors);
}

async function top(url, env, cors) {
  if (!env.VISITAS) return json({ mes: mesCaracas(), top: [] }, cors);
  const n = Math.min(parseInt(url.searchParams.get("n"), 10) || 10, 50);
  const mes = mesCaracas();
  let datos = (await env.VISITAS.get("mes:" + mes, "json")) || {};
  // A principio de mes, si hay pocos datos, se completa con el mes anterior
  if (Object.keys(datos).length < n) {
    const ant = (await env.VISITAS.get("mes:" + mesAnterior(mes), "json")) || {};
    for (const [id, v] of Object.entries(ant)) if (!(id in datos)) datos[id] = v / 1000; // pesa menos que el mes actual
  }
  const lista = Object.entries(datos)
    .map(([id, v]) => ({ id: Number(id), visitas: Math.round(v) }))
    .sort((a, b) => b.visitas - a.visitas || a.id - b.id)
    .slice(0, n);
  return json({ mes, top: lista }, { ...cors, "Cache-Control": "public, max-age=300" });
}

/* ---------------- Estadísticas ---------------- */
function diaCaracas(d = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Caracas" }).format(d);
}
const FUENTES_OK = /^[a-z0-9_-]{1,20}$/;

async function evento(url, env, request, cors) {
  if (!env.VISITAS) return json({ ok: false }, cors, 500);
  const origin = request.headers.get("Origin") || "";
  if (!ORIGENES.includes(origin) && origin !== url.origin) return json({ ok: false }, cors, 403);
  const tipo = url.searchParams.get("tipo") === "pedido" ? "pedidos" : "visitas";
  let src = (url.searchParams.get("src") || "otro").toLowerCase();
  if (!FUENTES_OK.test(src)) src = "otro";
  const clave = "dia:" + diaCaracas();
  const d = (await env.VISITAS.get(clave, "json")) || { visitas: 0, pedidos: 0, fuentes: {}, pedidosPorFuente: {} };
  d[tipo] = (d[tipo] || 0) + 1;
  const mapa = tipo === "visitas" ? "fuentes" : "pedidosPorFuente";
  d[mapa][src] = (d[mapa][src] || 0) + 1;
  await env.VISITAS.put(clave, JSON.stringify(d), { expirationTtl: 60 * 60 * 24 * 400 });
  return json({ ok: true }, cors);
}

async function stats(url, env, cors) {
  const privado = { ...cors, "Cache-Control": "no-store" };
  if (!env.STATS_CLAVE || url.searchParams.get("clave") !== env.STATS_CLAVE) return json({ error: "Clave incorrecta" }, privado, 401);
  if (!env.VISITAS) return json({ error: "Falta conectar el KV 'VISITAS'" }, privado, 500);
  const n = Math.min(parseInt(url.searchParams.get("dias"), 10) || 30, 120);
  const dias = [];
  for (let i = n - 1; i >= 0; i--) {
    const fecha = diaCaracas(new Date(Date.now() - i * 86400000));
    const d = (await env.VISITAS.get("dia:" + fecha, "json")) || { visitas: 0, pedidos: 0, fuentes: {}, pedidosPorFuente: {} };
    dias.push({ fecha, ...d });
  }
  const mes = mesCaracas();
  const vistos = (await env.VISITAS.get("mes:" + mes, "json")) || {};
  const productos = Object.entries(vistos).map(([id, v]) => ({ id: Number(id), visitas: v })).sort((a, b) => b.visitas - a.visitas).slice(0, 20);
  return json({ mes, dias, productos }, privado);
}

/* ---------------- Inventario en vivo + registro de ventas (panel admin.html) ---------------- */
function claveOk(request, env) {
  const c = request.headers.get("X-Clave") || "";
  return !!env.STATS_CLAVE && c === env.STATS_CLAVE;
}

// Público: la web lo lee al abrir y aplica el stock encima del catálogo del código
async function inventario(env, cors) {
  if (!env.VISITAS) return json({ items: {} }, { ...cors, "Cache-Control": "no-store" });
  const items = (await env.VISITAS.get("inv", "json")) || {};
  return json({ items }, { ...cors, "Cache-Control": "no-store" });
}

// Privado: { id, cantidad, stock, venta?: { nombre, precio } }
async function adminStock(request, env, cors) {
  const privado = { ...cors, "Cache-Control": "no-store" };
  if (!claveOk(request, env)) return json({ error: "Clave incorrecta" }, privado, 401);
  if (!env.VISITAS) return json({ error: "Falta conectar el KV 'VISITAS'" }, privado, 500);
  const b = await request.json().catch(() => ({}));
  const id = Number(b.id);
  if (!Number.isFinite(id)) return json({ error: "Falta el id" }, privado, 400);
  const cantidad = Number.isFinite(Number(b.cantidad)) ? Math.max(0, Math.floor(Number(b.cantidad))) : null;
  const inv = (await env.VISITAS.get("inv", "json")) || {};
  inv[id] = { stock: cantidad === null ? !!b.stock : cantidad > 0, ...(cantidad === null ? {} : { cantidad }) };
  await env.VISITAS.put("inv", JSON.stringify(inv));
  if (b.venta) {
    const dia = "ventas:" + diaCaracas(new Date());
    const lista = (await env.VISITAS.get(dia, "json")) || [];
    lista.push({ id, nombre: String(b.venta.nombre || "").slice(0, 160), precio: Number(b.venta.precio) || 0, hora: new Date().toISOString() });
    await env.VISITAS.put(dia, JSON.stringify(lista), { expirationTtl: 60 * 60 * 24 * 800 });
  }
  return json({ ok: true, item: inv[id] }, privado);
}

// Privado: ventas anotadas de los últimos N días (para el reporte / Google Sheets)
async function adminVentas(url, request, env, cors) {
  const privado = { ...cors, "Cache-Control": "no-store" };
  if (!claveOk(request, env)) return json({ error: "Clave incorrecta" }, privado, 401);
  if (!env.VISITAS) return json({ error: "Falta conectar el KV 'VISITAS'" }, privado, 500);
  const n = Math.min(parseInt(url.searchParams.get("dias"), 10) || 7, 90);
  const dias = [];
  for (let i = 0; i < n; i++) {
    const fecha = diaCaracas(new Date(Date.now() - i * 86400000));
    const ventas = (await env.VISITAS.get("ventas:" + fecha, "json")) || [];
    dias.push({ fecha, ventas });
  }
  return json({ dias }, privado);
}

/* Usuarios del inventario del evento: solo sirven para /feria/* (no dan acceso al admin ni a las estadísticas).
   Se guarda el hash SHA-256 de "gx-feria:usuario:clave", no la clave. Tu clave maestra (STATS_CLAVE) también entra. */
const USUARIOS_FERIA = {
  jc: "03a1548248bf907177b53a5141d789c9c43bf83f53ca4e55b75a93cd8fae4535",
  santi: "216b117fa2cd3875998726caab644ccc9bff35ca78d8cb929c6ea65d9b99c2b5",
};
async function feriaAutorizado(request, env) {
  if (claveOk(request, env)) return true;
  const u = (request.headers.get("X-Usuario") || "").trim().toLowerCase();
  const c = request.headers.get("X-Clave") || "";
  if (!USUARIOS_FERIA[u] || !c) return false;
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`gx-feria:${u}:${c}`));
  const hex = [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return hex === USUARIOS_FERIA[u];
}

/* ---------------- Inventario del evento (feria) ----------------
   Cada dispositivo guarda SOLO su propia lista de movimientos (clave feria:EVENTO:dev:ID), así dos personas
   nunca se pisan. La página suma los movimientos de todos. Los movimientos nunca se borran: anular = otro movimiento. */
const TIPOS_MOV = new Set(["ajuste", "venta", "anula"]);
const idSeguro = (v, max) => String(v ?? "").replace(/[^\w.-]/g, "").slice(0, max);

async function feriaLeer(env, ev) {
  const devs = (await env.VISITAS.get(`feria:${ev}:devs`, "json")) || [];
  const out = {};
  await Promise.all(devs.map(async (id) => {
    const d = await env.VISITAS.get(`feria:${ev}:dev:${id}`, "json");
    if (d) out[id] = d;
  }));
  return out;
}

async function feriaEstado(url, request, env, cors) {
  const privado = { ...cors, "Cache-Control": "no-store" };
  if (!(await feriaAutorizado(request, env))) return json({ error: "Clave incorrecta" }, privado, 401);
  if (!env.VISITAS) return json({ error: "Falta conectar el KV 'VISITAS'" }, privado, 500);
  const ev = idSeguro(url.searchParams.get("e"), 40) || "evento";
  return json({ devs: await feriaLeer(env, ev), ahora: Date.now() }, privado);
}

async function feriaSync(url, request, env, cors) {
  const privado = { ...cors, "Cache-Control": "no-store" };
  if (!(await feriaAutorizado(request, env))) return json({ error: "Clave incorrecta" }, privado, 401);
  if (!env.VISITAS) return json({ error: "Falta conectar el KV 'VISITAS'" }, privado, 500);
  const ev = idSeguro(url.searchParams.get("e"), 40) || "evento";
  const b = await request.json().catch(() => ({}));
  const dev = idSeguro(b.dev, 40);
  if (!dev) return json({ error: "Falta el dispositivo" }, privado, 400);
  const entrantes = (Array.isArray(b.movs) ? b.movs : []).slice(0, 5000).map((m) => ({
    id: idSeguro(m.id, 50),
    t: Number(m.t) || Date.now(),
    tipo: TIPOS_MOV.has(m.tipo) ? m.tipo : "ajuste",
    pid: idSeguro(m.pid, 30),
    n: Math.trunc(Number(m.n)) || 0,
    precio: Math.round((Number(m.precio) || 0) * 100) / 100,
    pago: String(m.pago || "").slice(0, 30),
    nota: String(m.nota || "").slice(0, 120),
    ref: idSeguro(m.ref, 50),
  })).filter((m) => m.id);
  const clave = `feria:${ev}:dev:${dev}`;
  const previo = (await env.VISITAS.get(clave, "json")) || { movs: [] };
  // Unión por id (nunca se pierde nada aunque un teléfono haya borrado sus datos)
  const mapa = new Map((previo.movs || []).map((m) => [m.id, m]));
  let cambio = false;
  for (const m of entrantes) { if (!mapa.has(m.id)) cambio = true; mapa.set(m.id, m); }
  const nombre = String(b.nombre || previo.nombre || "").slice(0, 30);
  if (cambio || nombre !== previo.nombre) {
    await env.VISITAS.put(clave, JSON.stringify({ nombre, movs: [...mapa.values()].sort((a, c) => a.t - c.t) }));
  }
  const claveDevs = `feria:${ev}:devs`;
  const devs = (await env.VISITAS.get(claveDevs, "json")) || [];
  if (!devs.includes(dev)) { devs.push(dev); await env.VISITAS.put(claveDevs, JSON.stringify(devs)); }
  return json({ devs: await feriaLeer(env, ev), ahora: Date.now() }, privado);
}

/* ---------------- Utilidades ---------------- */
function json(obj, headers, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json; charset=utf-8", ...headers } });
}
function conCors(resp, cors) {
  const r = new Response(resp.body, resp);
  for (const [k, v] of Object.entries(cors)) r.headers.set(k, v);
  return r;
}
