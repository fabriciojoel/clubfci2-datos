// Integración con data912.com (API pública del mercado argentino, CORS habilitado).
// Provee cotización en vivo de ONs/bonos y serie histórica (donde existe).

import { CFG } from "@clubfci/js/config.js";

const API = "https://data912.com";
const SNAP_KEY = "px-snapshots-v1";
// Origen de las rutas /api/... En el navegador queda vacío (rutas relativas al sitio). La tarea del
// seguimiento (seguimiento_srv.mjs, en Node) lo apunta al sitio con globalThis.CLUBFCI_BASE.
const base = () => globalThis.CLUBFCI_BASE || "";

let _quotes = null; // Map<symbol, quote>
const _bymaCache = new Map(); // symbol -> detalle BYMA (evita refetch en la misma sesión)
const _maeCache = new Map(); // symbol -> Promise<ficha MAE> (documentos, resoluciones, avisos de pago)
const _newsCache = new Map(); // empresa -> Promise<noticias> (últimas notas en medios especializados)
const _histCache = new Map(); // symbol -> Promise<serie histórica> (dedup: gráfico y términos comparten fetch)

// Carga y cachea las cotizaciones en vivo (ONs corporativas + bonos + letras).
// data912 manda; BYMA (vía /api/byma-quotes) sólo completa los símbolos que
// data912 no tiene -- pasó con SNABD/YMCRD, que sólo cotizan en la pizarra de
// BYMA. Si BYMA falla o tarda, el listado sigue andando igual con lo que ya
// trajo data912 (no se espera de más).
// Qué precio usar de una fila de data912. Si la especie NO operó en el día (v = 0), el campo `c`
// no es un precio de mercado: es el cierre anterior o, a veces, directamente la punta vendedora
// (CO26D con c = ask = 3,50 y sin compradores daba TIR −98%; TLCKO, PUC2D, RZ9BD, RZBBD igual).
//   - operó hoy            -> `c` (último operado)
//   - no operó, 2 puntas   -> punto medio compra/venta
//   - no operó, 1 punta    -> esa punta, marcada `soloPunta`: se muestra pero no se usa para
//                             calcular TIR/paridad (ver enrichLivePrices y pintarDetalle)
//   - nada                 -> `c` (cierre anterior), marcado sin operar
// `tipo` lo explica en la UI. La variación del día solo vale si operó.
// Spread máximo bid/ask: CFG.mercado.spreadMax (js/config.js)
export function precioData912(x) {
  const bid = x.px_bid > 0 ? x.px_bid : null, ask = x.px_ask > 0 ? x.px_ask : null;
  const operado = x.v > 0 && x.c > 0;
  let last, tipo, soloPunta = false;
  if (operado) { last = x.c; tipo = "operado"; }
  else if (bid != null && ask != null) {
    last = (bid + ask) / 2; tipo = "punta media";
    // Puntas separadas más de un 5%: el medio no es un precio (TLCKO: 130.000 / 154.000 daba TIR 131%).
    if ((ask - bid) / last > CFG.mercado.spreadMax) { tipo = "puntas muy separadas"; soloPunta = true; }
  }
  else if (bid != null || ask != null) { last = bid ?? ask; tipo = bid != null ? "solo punta compradora" : "solo punta vendedora"; soloPunta = true; }
  else if (x.c > 0) { last = x.c; tipo = "cierre anterior"; }
  else return null;
  return { last, bid, ask, vol: x.v, pct: operado ? x.pct_change : null, operado, tipo, soloPunta, cierre: x.c > 0 ? x.c : null };
}

export async function loadQuotes() {
  if (_quotes) return _quotes;
  const eps = ["/live/arg_corp", "/live/arg_bonds", "/live/arg_notes"];
  // data912 y BYMA en paralelo: antes BYMA arrancaba recién cuando terminaba data912 y las
  // métricas en vivo del listado llegaban ~2 s más tarde.
  const pedirByma = fetch(base() + "/api/byma-quotes", { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const arrs = await Promise.all(eps.map((e) =>
    fetch(API + e, { cache: "no-store" }).then((r) => (r.ok ? r.json() : [])).catch(() => [])
  ));
  const map = new Map();
  for (const arr of arrs) {
    if (!Array.isArray(arr)) continue;
    for (const x of arr) {
      const q = precioData912(x);
      if (q) map.set(x.symbol, q);
    }
  }
  // BYMA solo completa lo que data912 no tiene. Si falla o tarda, se sigue con data912.
  const byma = await pedirByma;
  for (const [symbol, q] of Object.entries(byma || {})) {
    if (map.has(symbol) || !q || q.last == null) continue;
    const operado = q.pct != null;   // bymalive.js solo informa variación si hubo precio de hoy
    map.set(symbol, Object.assign({}, q, {
      operado,
      tipo: q.tipo || (operado ? "operado" : "cierre anterior"),
      soloPunta: !!q.soloPunta,
    }));
  }
  _quotes = map;
  return map;
}

// Vacía las cotizaciones y los históricos guardados en memoria. En el navegador no hace falta (cada
// sesión arranca de cero); la tarea programada corre en un proceso que puede seguir vivo entre
// pasadas y, sin esto, compararía siempre contra los precios de la primera.
export function limpiarCacheMercado() { _quotes = null; _histCache.clear(); }

export async function getQuote(symbol) {
  const m = await loadQuotes();
  return m.get(symbol) || null;
}

// Sanea una serie histórica: la fuente (Rava) a veces trae ruedas con valores
// erróneos cercanos a 0 (típicamente en Apertura/Máximo/Mínimo, con el Cierre
// intacto). Ningún bono vale legítimamente ~0, así que:
//  - si el CIERRE de una rueda es inválido (nulo/≤0/muy por debajo del resto de
//    la serie), se descarta esa rueda completa (no se puede confiar en nada de ese día);
//  - si sólo Apertura/Máximo/Mínimo son inválidos pero el cierre es normal, se
//    anulan esos campos puntuales para que el gráfico caiga al cierre (mismo
//    fallback que ya usa candleChartSVG), evitando que un 0 aislado aplaste la escala.
function sanitizeSeries(series) {
  if (!Array.isArray(series) || series.length < 3) return series || [];
  const closes = series.map((d) => d.c).filter((c) => c != null && c > 0).sort((a, b) => a - b);
  if (!closes.length) return series;
  const median = closes[Math.floor(closes.length / 2)];
  const floor = median * 0.15; // por debajo del 15% de la mediana: dato espurio, no un precio real
  const valid = (v) => v != null && v > 0 && v >= floor;
  return series
    .filter((d) => valid(d.c))
    .map((d) => ({
      ...d,
      o: valid(d.o) ? d.o : null,
      h: valid(d.h) ? d.h : null,
      l: valid(d.l) ? d.l : null,
    }));
}

// Serie histórica OHLC diaria. Devuelve [{date, c}] o null si no hay datos.
// Cacheada en memoria por sesión (la piden el gráfico y el cálculo de volumen promedio).
// 1) Nuestra función /api/iol (IOL, mismo dato que Rava pero desde la emisión, no sólo 1 año).
// 2) Respaldo: /api/historico (Rava), por si IOL no tiene el ticker.
// 3) Respaldo final: data912 /historical/bonds (soberanos).
export function getHistory(symbol) {
  if (_histCache.has(symbol)) return _histCache.get(symbol);
  const p = _fetchHistory(symbol).catch(() => null);
  _histCache.set(symbol, p);
  return p;
}

async function _fetchHistory(symbol) {
  const ohlc = (d) => ({ date: d.date, o: d.o, h: d.h, l: d.l, c: d.c, v: d.v });

  try {
    const r = await fetch(`${base()}/api/iol?ticker=${encodeURIComponent(symbol)}`, { cache: "no-store" });
    if (r.ok) {
      const j = await r.json();
      if (Array.isArray(j) && j.length) return sanitizeSeries(j.map(ohlc));
    }
  } catch { /* sin función disponible (p.ej. abierto sin server) */ }

  try {
    const r = await fetch(`${base()}/api/historico?ticker=${encodeURIComponent(symbol)}`, { cache: "no-store" });
    if (r.ok) {
      const j = await r.json();
      if (Array.isArray(j) && j.length) return sanitizeSeries(j.map(ohlc));
    }
  } catch { /* sin función disponible */ }

  try {
    const r = await fetch(`${API}/historical/bonds/${encodeURIComponent(symbol)}`, { cache: "no-store" });
    if (!r.ok) return null;
    const j = await r.json();
    if (!Array.isArray(j) || !j.length) return null; // {Error:"..."} cuando no existe
    return sanitizeSeries(j.filter((d) => d && d.date && d.c != null).map(ohlc));
  } catch {
    return null;
  }
}

// Tipo de cambio mayorista A3500 del BCRA. Es el TC con el que liquidan los
// dólar-linked: cotizan en pesos pero su nominal es en dólares, así que sin esto
// la paridad y la TIR salen absurdas. La API del BCRA admite CORS: va directo.
let _a3500 = null;
export function getA3500() {
  if (_a3500) return _a3500;
  _a3500 = (async () => {
    const hasta = new Date();
    const desde = new Date(hasta); desde.setDate(desde.getDate() - 12);  // días hábiles
    // Fecha LOCAL: con toISOString (UTC), de 21 a 24 h en Argentina `hasta` ya era "mañana" y
    // el BCRA respondía 400, así que los dólar-linked quedaban sin métricas a la noche.
    const f = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    try {
      const r = await fetch(`https://api.bcra.gob.ar/estadisticascambiarias/v1.0/Cotizaciones/USD?fechadesde=${f(desde)}&fechahasta=${f(hasta)}`);
      if (!r.ok) return null;
      const j = await r.json();
      for (const x of (j.results || [])) {
        const v = ((x.detalle || [])[0] || {}).tipoCotizacion;
        if (v > 0) return { fecha: x.fecha, valor: Number(v) };
      }
    } catch { /* sin conexión al BCRA: los DL quedan sin métricas */ }
    return null;
  })();
  return _a3500;
}

// Dólar MEP en vivo (dolarapi.com, admite CORS: va directo, sin proxy). Se usa
// el punto medio de compra/venta como "MEP Actual" -- mismo criterio que usaba
// el valor fijo de la planilla, que tampoco distinguía punta.
let _mep = null;
export function getMep() {
  if (_mep) return _mep;
  _mep = (async () => {
    try {
      const r = await fetch("https://dolarapi.com/v1/dolares/bolsa");
      if (!r.ok) return null;
      const j = await r.json();
      if (!(j.compra > 0) || !(j.venta > 0)) return null;
      return { valor: (j.compra + j.venta) / 2, compra: j.compra, venta: j.venta, fecha: j.fechaActualizacion };
    } catch { return null; }
  })();
  return _mep;
}

// MEP de un día (AAAA-MM-DD) para pasar a dólares los gastos cargados en pesos (Mi Portafolio): cierre
// histórico de api.argentinadatos.com (casa "bolsa", tiene CORS); si el día no tiene dato (feriado, fin
// de semana) el último anterior; hoy sin cierre todavía → el vivo de getMep. Punto medio de compra y
// venta, como getMep. Devuelve { valor, fecha, fuente } o null.
let _mepHist = null;
export async function mepDelDia(fecha) {
  if (!_mepHist) _mepHist = fetch("https://api.argentinadatos.com/v1/cotizaciones/dolares/bolsa")
    .then((r) => (r.ok ? r.json() : [])).then((l) => (Array.isArray(l) ? l.filter((x) => x && x.fecha && x.compra > 0 && x.venta > 0) : []))
    .catch(() => []);
  const lista = await _mepHist;
  if (!lista.length) _mepHist = null;   // reintenta la próxima vez
  let mejor = null;
  for (const x of lista) if (x.fecha <= fecha && (!mejor || x.fecha > mejor.fecha)) mejor = x;
  const hoy = new Date(); const hoyISO = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, "0")}-${String(hoy.getDate()).padStart(2, "0")}`;
  if (fecha >= hoyISO && (!mejor || mejor.fecha < hoyISO)) {
    const v = await getMep();
    if (v && v.valor > 0) return { valor: v.valor, fecha: hoyISO, fuente: "dolarapi.com (en vivo)" };
  }
  return mejor ? { valor: (mejor.compra + mejor.venta) / 2, fecha: mejor.fecha, fuente: "argentinadatos.com" } : null;
}

// Riesgo país (EMBI Argentina) en vivo. Primero Ámbito (mercados.ambito.com, admite CORS): da el
// valor del día durante la rueda. argentinadatos queda de respaldo: solo publica el cierre del día
// anterior (el 20/11/2026 a las 15 h daba 931 del 19/11 y Ámbito ya daba 1050 de ese día).
// Ámbito responde {"ultimo":"1050","fecha":"20-11-2026","variacion":"12,78%",...} (texto, coma decimal).
let _riesgoPais = null;
export function getRiesgoPais() {
  if (_riesgoPais) return _riesgoPais;
  _riesgoPais = (async () => {
    try {
      const r = await fetch("https://mercados.ambito.com//riesgopais/variacion");
      if (r.ok) {
        const j = await r.json();
        const valor = Number(String(j.ultimo || "").replace(/\./g, "").replace(",", "."));
        const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(j.fecha || "");
        if (valor > 0) return { valor, fecha: m ? `${m[3]}-${m[2]}-${m[1]}` : j.fecha, variacion: j.variacion || null, fuente: "ambito.com" };
      }
    } catch {}
    try {
      const r = await fetch("https://api.argentinadatos.com/v1/finanzas/indices/riesgo-pais/ultimo");
      if (!r.ok) return null;
      const j = await r.json();
      if (!(j.valor > 0)) return null;
      return { valor: Number(j.valor), fecha: j.fecha, variacion: null, fuente: "argentinadatos.com" };
    } catch { return null; }
  })();
  return _riesgoPais;
}

// Ficha técnica de BYMA (monto de emisión, monto residual, ISIN) vía nuestra función proxy.
// Se cachea en memoria por símbolo: no se refetchea si volvés al mismo bono en la sesión.
export async function getBymaDetail(symbol) {
  if (!symbol) return null;
  if (_bymaCache.has(symbol)) return _bymaCache.get(symbol);
  let detail = null;
  try {
    const r = await fetch(`/api/byma?ticker=${encodeURIComponent(symbol)}`, { cache: "no-store" });
    if (r.ok) {
      const j = await r.json();
      if (j && !j.error) detail = j;
    }
  } catch { /* sin función disponible */ }
  _bymaCache.set(symbol, detail);
  return detail;
}

// Ficha de emisión en MAE (marketdata.mae.com.ar) vía nuestra función proxy: link a la
// cotización, link a la ficha de emisión y, si responde, avisos de pago/resoluciones/documentos
// (prospecto, avisos de suscripción, etc.) para mostrar sin salir de la app.
// Cacheada en memoria por símbolo: no se refetchea si volvés al mismo bono en la sesión.
export function getMaeInfo(symbol) {
  if (!symbol) return Promise.resolve(null);
  if (_maeCache.has(symbol)) return _maeCache.get(symbol);
  const p = (async () => {
    try {
      const r = await fetch(`/api/mae?ticker=${encodeURIComponent(symbol)}`, { cache: "no-store" });
      if (!r.ok) return null;
      const j = await r.json();
      return j && !j.error ? j : null;
    } catch { return null; }
  })();
  _maeCache.set(symbol, p);
  return p;
}

// Últimas noticias del emisor en medios especializados argentinos (Clarín, La
// Nación, Ámbito, BAE Negocios, El Economista, El Cronista, Data Clave,
// Infobae, iProfesional, Bloomberg Línea), vía nuestra función proxy sobre el
// RSS de búsqueda de Google Noticias. Cacheada en memoria por nombre de
// empresa: no se refetchea si volvés al mismo bono en la sesión.
export function getNews(empresa) {
  if (!empresa) return Promise.resolve([]);
  if (_newsCache.has(empresa)) return _newsCache.get(empresa);
  const p = (async () => {
    try {
      const r = await fetch(`/api/news?empresa=${encodeURIComponent(empresa)}`, { cache: "no-store" });
      if (!r.ok) return [];
      const j = await r.json();
      return Array.isArray(j) ? j : [];
    } catch { return []; }
  })();
  _newsCache.set(empresa, p);
  return p;
}

/* ---- Snapshots locales: construyen historia "hacia adelante" para tickers sin histórico ---- */
function loadSnaps() { try { return JSON.parse(localStorage.getItem(SNAP_KEY)) || {}; } catch { return {}; } }

export function recordSnapshot(symbol, close, dateISO) {
  if (close == null) return;
  const all = loadSnaps();
  (all[symbol] = all[symbol] || {})[dateISO] = close;
  localStorage.setItem(SNAP_KEY, JSON.stringify(all));
}

export function storedSeries(symbol) {
  const s = loadSnaps()[symbol] || {};
  return Object.keys(s).sort().map((date) => ({ date, c: s[date] }));
}
