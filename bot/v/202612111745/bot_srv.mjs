// Datos del bot de Telegram (lo que se calcula; el ruteo de comandos está en bot_webhook.mjs).
//   resumenBono   /DNCAO, /DNCAD, /AL30…  TIR, paridad, VT, último precio, vencimiento, cupones
//   textoComparar /comparar A B [C D]
//   textoEmisor   /emisor Edenor (o un ticker del emisor)
//   textoPagos    /pagos [días]  (y el aviso automático de los lunes)
//   textoMercado  /mercado  MEP, CCL, riesgo país, ON que más subieron y bajaron
//   valorDe       valor actual de TIR / paridad / precio (lo usan las alertas)
//
// Mismo cálculo que el listado de la página (enrichLivePrices de app.js): TIR y paridad SIEMPRE con el
// precio en dólares del ticker D y el flujo del bono (cashflowApp); dólar-linked ÷ A3500; con una sola
// punta o puntas muy separadas no se calcula; sin cotización, precio de referencia del CSV (avisado).
// Con el ticker O se muestra además su precio en pesos y el dólar implícito (O ÷ D).
// Los JSON del sitio (universo, emisores, liquidez, montos) se piden a CLUBFCI_BASE.

import { loadInstruments, findInstrument } from "./js/data.mjs";
import { cargarDato } from "./js/fuente.mjs";
import { precioData912, limpiarCacheMercado, getA3500 } from "./js/market.mjs";
import { yieldFromPrice, accruedInterest, valorTecnico, modifiedDuration } from "./js/finance.mjs";
import { cashflowApp } from "./js/flujo.mjs";
import { emisorDeInstrumento } from "./js/emisores.mjs";
import { pagosPorEmisor, hoyISO, masMeses } from "./js/liquidez_datos.mjs";

process.env.TZ = "America/Argentina/Buenos_Aires";

const DIAS_TIR_MIN = 15;   // igual que app.js: a días del vto la TIR anualizada no significa nada
const FRECUENCIA = { 1: "Anual", 2: "Semestral", 4: "Trimestral", 12: "Mensual" };
const MAX_TXT = 3800;      // Telegram corta en 4096
export const escH = (s) => String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
export const num = (v, d = 2) => (v == null || !isFinite(v) ? "—" : v.toLocaleString("es-AR", { minimumFractionDigits: d, maximumFractionDigits: d }));
const fecha = (dt) => (dt ? `${String(dt.getUTCDate()).padStart(2, "0")}/${String(dt.getUTCMonth() + 1).padStart(2, "0")}/${dt.getUTCFullYear()}` : "—");
const sinTilde = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
export const sitio = () => (process.env.URL || globalThis.CLUBFCI_BASE || "https://clubfci2.netlify.app").replace(/\/$/, "");

/* ------------------------------ datos y precios ----------------------------- */
// Cotizaciones: data912 (rápido) y BYMA solo si el ticker no está ahí. No se usa loadQuotes de
// market.js porque siempre espera /api/byma-quotes, que tarda ~6 s (20/11/2026) y la función del
// webhook corta a los 10. Cache de 2 min mientras el proceso siga caliente.
const D912 = ["/live/arg_corp", "/live/arg_bonds", "/live/arg_notes"];
let _q = null, _qHora = 0;
async function cotizaciones() {
  if (_q && Date.now() - _qHora < 120000) return _q;
  const arrs = await Promise.all(D912.map((e) => fetch("https://data912.com" + e).then((r) => (r.ok ? r.json() : [])).catch(() => [])));
  const map = new Map();
  for (const arr of arrs) if (Array.isArray(arr)) for (const x of arr) { const q = precioData912(x); if (q) map.set(x.symbol, q); }
  _q = map; _qHora = Date.now();
  return map;
}
let _byma = null, _bymaHora = 0;
async function cotizacionByma(sym) {
  try {
    if (!_byma || Date.now() - _bymaHora > 120000) {
      const r = await fetch(`${globalThis.CLUBFCI_BASE}/api/byma-quotes`, { signal: AbortSignal.timeout(4000) });
      _byma = r.ok ? await r.json() : {}; _bymaHora = Date.now();
    }
    const q = _byma[sym];
    return q && q.last > 0 ? { ...q, tipo: q.tipo || (q.pct != null ? "operado" : "cierre anterior"), soloPunta: !!q.soloPunta } : null;
  } catch { return null; }
}

let _cargado = 0;
const _json = new Map();
async function universo() {
  // el universo y los JSON del sitio se refrescan cada 6 h mientras el proceso siga caliente
  if (Date.now() - _cargado > 6 * 3600000) { limpiarCacheMercado(); _json.clear(); _cargado = Date.now(); }
  return loadInstruments();
}
function jsonSitio(ruta) {
  if (!_json.has(ruta)) {
    // data/*.json: repo externo clubfci2-datos con respaldo en el sitio (js/fuente.js); lo demás, del sitio.
    const p = /^data\/[^/]+\.json$/.test(ruta) ? cargarDato(ruta.slice(5))
      : fetch(`${globalThis.CLUBFCI_BASE}/${ruta}`).then((r) => { if (!r.ok) throw new Error(`${ruta}: HTTP ${r.status}`); return r.json(); });
    _json.set(ruta, p.catch((e) => { _json.delete(ruta); throw e; }));
  }
  return _json.get(ruta);
}

// Métricas de un instrumento al precio de hoy. `pedido` = ticker que escribió el usuario (O o D).
// usarByma=false en listas largas (emisor, mercado): no se espera a BYMA por cada bono.
export async function metricas(it, pedido, { usarByma = true } = {}) {
  const quotes = await cotizaciones();
  const usable = (q) => (q && q.last > 0 ? q : null);
  const t = String(pedido || it.tickerD || it.ticker).toUpperCase();
  const pidioPesos = !!it.tickerO && t === it.tickerO.toUpperCase() && it.tickerO !== it.tickerD;
  let qD = usable(quotes.get(it.tickerD));
  let qO = it.tickerO && it.tickerO !== it.tickerD ? usable(quotes.get(it.tickerO)) : null;
  if (usarByma && !qD) qD = await cotizacionByma(it.tickerD);    // SNABD/YMCRD: solo en la pizarra de BYMA
  if (usarByma && pidioPesos && !qO) qO = await cotizacionByma(it.tickerO);

  const cf = cashflowApp(it.generado);
  const vt = valorTecnico(it, accruedInterest(cf));
  const fut = cf.flows.filter((f) => f.dias > 0);
  const diasVto = fut.length ? fut[fut.length - 1].dias : null;

  let dirty = null, origen = "", nota = "";
  if (qD && !qD.soloPunta) {
    dirty = qD.last; origen = `${it.tickerD} ${qD.tipo}`;
    if (it.dolarLinked) {
      const fx = await getA3500().catch(() => null);
      dirty = fx && fx.valor > 0 ? dirty / fx.valor : null;
      origen += " ÷ A3500";
    }
  } else if (qD && qD.soloPunta) {
    nota = `Sin operaciones hoy en ${it.tickerD} (${qD.tipo}): no hay precio para calcular TIR y paridad.`;
  } else if (it.precioPlanilla) {
    dirty = it.precioPlanilla; origen = "precio de referencia (sin cotización en vivo)";
  }
  let tir = null, paridad = null, md = null;
  if (dirty > 0) {
    tir = yieldFromPrice(cf.flows, dirty);
    if (tir != null && Math.abs(tir) > 1000) tir = null;
    paridad = vt ? (dirty / vt) * 100 : null;
    md = tir != null ? modifiedDuration(cf.flows, tir) : null;
  }
  return { it, t, pidioPesos, qD, qO, qPedido: pidioPesos ? qO : qD, vt, diasVto, tir, paridad, md, origen, nota };
}

export async function buscar(ticker) {
  const { items } = await universo();
  return findInstrument(String(ticker || "").toUpperCase(), items) || null;
}

/* --------------------------------- /TICKER --------------------------------- */
const tirTxt = (m) => (m.tir == null ? "—" : `${num(m.tir)}%${m.diasVto != null && m.diasVto <= DIAS_TIR_MIN ? ` (vence en ${m.diasVto} días: poco significativa)` : ""}`);
const precioTxt = (m) => {
  const q = m.qPedido;
  if (!q) return "sin cotización hoy";
  const pesos = m.pidioPesos || m.it.dolarLinked;
  const v = q.pct != null ? ` (${q.pct >= 0 ? "+" : ""}${num(q.pct)}%)` : "";
  return `${pesos ? "$" : "US$"} ${num(q.last, pesos ? 2 : 3)}${v} · ${escH(q.tipo)}`;
};

// HTML del resumen, o null si el ticker no está en el universo del club.
export async function resumenBono(tickerPedido) {
  const it = await buscar(tickerPedido);
  if (!it) return null;
  const m = await metricas(it, tickerPedido);
  const lineas = [
    `<b>${escH(m.t)}</b> — ${escH(it.nombre)}${it.calif ? ` · ${escH(it.calif)}` : ""}`,
    `TIR: <b>${tirTxt(m)}</b>`,
    `Paridad: <b>${m.paridad == null ? "—" : num(m.paridad) + "%"}</b>`,
    `VT: ${num(m.vt, 4)} c/100 VN${it.valorResidual != null && it.valorResidual < 100 ? ` (residual ${num(it.valorResidual)})` : ""}`,
    `Últ. precio: ${precioTxt(m)}`,
  ];
  if (m.pidioPesos && m.qO && m.qD && !it.dolarLinked) lineas.push(`Dólar implícito (${escH(it.tickerO)} ÷ ${escH(it.tickerD)}): $ ${num(m.qO.last / m.qD.last)}`);
  lineas.push(
    `Vencimiento: ${fecha(it.vto)}${it.amortTipo ? ` · ${escH(it.amortTipo === "Amort." ? "con amortizaciones" : it.amortTipo)}` : ""}`,
    `Cupones: ${FRECUENCIA[it.freq] || (it.freq ? `${it.freq} por año` : "—")}${it.renta != null ? ` · tasa ${num(it.renta)}%` : ""} · próximo ${fecha(it.proxCupon)}`,
  );
  if (m.nota) lineas.push(`<i>${escH(m.nota)}</i>`);
  else if (m.origen) lineas.push(`<i>TIR y paridad con ${escH(m.origen)}.</i>`);
  return lineas.join("\n");
}

/* -------------------------------- /comparar -------------------------------- */
export async function textoComparar(tickers) {
  const pedidos = [...new Set(tickers.map((t) => t.toUpperCase()))].slice(0, 4);
  if (pedidos.length < 2) return "Pasame entre 2 y 4 tickers, por ejemplo: /comparar DNCAD YMCXD";
  const filas = [], faltan = [];
  for (const t of pedidos) {
    const it = await buscar(t);
    if (!it) { faltan.push(t); continue; }
    filas.push(await metricas(it, t));
  }
  if (filas.length < 2) return `No encontré ${faltan.join(", ")} entre los bonos de clubfci2.`;
  const lineas = [`⚖️ <b>Comparación</b>`];
  for (const m of filas) {
    lineas.push("",
      `<b>${escH(m.t)}</b> — ${escH(m.it.nombre)}${m.it.calif ? ` · ${escH(m.it.calif)}` : ""}`,
      `TIR <b>${m.tir == null ? "—" : num(m.tir) + "%"}</b> · Paridad ${m.paridad == null ? "—" : num(m.paridad, 1) + "%"} · MD ${num(m.md, 2)}`,
      `Precio ${precioTxt(m)}`,
      `Vto ${fecha(m.it.vto)} · ${FRECUENCIA[m.it.freq] || "—"} · tasa ${num(m.it.renta)}%${m.it.ley ? ` · ley ${escH(m.it.ley)}` : ""}`);
  }
  const conTir = filas.filter((m) => m.tir != null);
  if (conTir.length >= 2) {
    const mejor = conTir.reduce((a, b) => (b.tir > a.tir ? b : a));
    const otro = conTir.filter((m) => m !== mejor).reduce((a, b) => (b.tir > a.tir ? b : a));
    lineas.push("", `Mayor TIR: <b>${escH(mejor.t)}</b> (+${num(mejor.tir - otro.tir)} pp sobre ${escH(otro.t)}).`);
  }
  if (faltan.length) lineas.push(`<i>No encontré: ${escH(faltan.join(", "))}.</i>`);
  return lineas.join("\n");
}

/* --------------------------------- /emisor --------------------------------- */
// Emisor por nombre, id o ticker: { e (emisores.json), items } o null
export async function buscarEmisor(texto) {
  const q = sinTilde(texto).trim();
  if (!q) return null;
  const [{ items }, doc] = await Promise.all([universo(), jsonSitio("data/emisores.json")]);
  const it = findInstrument(q.toUpperCase(), items);
  let e = it ? emisorDeInstrumento(doc, it) : null;
  if (!e) {
    const cands = doc.emisores.filter((x) => sinTilde(x.id) === q || sinTilde(x.nombre) === q);
    e = cands[0] || doc.emisores.find((x) => sinTilde(x.nombre).includes(q) || sinTilde(x.entidad).includes(q) || sinTilde(x.id).includes(q)) || null;
  }
  if (!e) return null;
  return { e, items: items.filter((x) => emisorDeInstrumento(doc, x)?.id === e.id) };
}

export async function textoEmisor(texto) {
  const r = await buscarEmisor(texto);
  if (!r) return null;
  const { e, items } = r;
  const lineas = [`🏢 <b>${escH(e.nombre)}</b>${e.sector ? ` — ${escH(e.sector)}` : ""}`];
  if (e.rating && e.rating.lp) lineas.push(`Calificación: ${escH(e.rating.lp)}${e.rating.perspectiva ? ` (${escH(e.rating.perspectiva)})` : ""}`);
  // liquidez: caja del último balance contra los pagos de ON de los próximos 12 meses (pantalla Liquidez)
  try {
    const [uni, montos, liq] = await Promise.all([jsonSitio("data/universo.json"), jsonSitio("data/montos_on.json"), jsonSitio("data/liquidez.json")]);
    const el = liq.emisores.find((x) => x.id === e.id);
    if (el) {
      const desde = hoyISO();
      const pg = pagosPorEmisor(uni, montos, liq.emisores, desde, masMeses(desde, 12)).get(e.id);
      const mm = (v) => num(v / 1e6, 0);
      const cob = pg && pg.total ? el.liquidez_usd / pg.total : null;
      lineas.push(`Liquidez US$ ${mm(el.liquidez_usd)} M · pagos de ON 12 m US$ ${pg ? mm(pg.total) : "0"} M${cob != null ? ` · cobertura <b>${num(cob, 2)}x</b>` : ""}`);
      if (el.ratios && el.ratios.deuda_neta_ebitda != null) lineas.push(`Deuda neta / EBITDA: ${num(el.ratios.deuda_neta_ebitda, 2)}x`);
    }
  } catch { /* sin liquidez: se muestra igual el resto */ }
  const ms = [];
  for (const it of items) ms.push(await metricas(it, it.tickerD || it.ticker, { usarByma: false }));
  ms.sort((a, b) => a.it.vto - b.it.vto);
  lineas.push("", `<b>ON vigentes (${ms.length})</b>`);
  for (const m of ms) {
    lineas.push(`${escH(m.it.tickerD || m.it.ticker)} · TIR ${m.tir == null ? "—" : num(m.tir) + "%"} · par ${m.paridad == null ? "—" : num(m.paridad, 1) + "%"} · vto ${fecha(m.it.vto)}`);
  }
  lineas.push("", `Ficha completa: ${sitio()}/#/emisor/${encodeURIComponent(e.id)}`);
  return recortar(lineas.join("\n"));
}

/* ---------------------------------- /pagos --------------------------------- */
const pad = (n) => String(n).padStart(2, "0");
const isoLocal = (dt) => `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
const DIAS_SEM = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
// La fecha nominal que cae sábado, domingo o feriado (argentinadatos) se cobra el día hábil siguiente.
// Sin respuesta de feriados, solo se corren los fines de semana (como el Calendario de la página).
function aHabil(dt, feriados = new Set()) {
  const d = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate());
  while (d.getDay() === 0 || d.getDay() === 6 || feriados.has(isoLocal(d))) d.setDate(d.getDate() + 1);
  return d;
}
async function feriadosAR(anios) {
  const out = new Set();
  for (const a of anios) { const f = await jsonExt(`https://api.argentinadatos.com/v1/feriados/${a}`); if (Array.isArray(f)) for (const x of f) if (x && x.fecha) out.add(x.fecha); }
  return out;
}
const base100 = (v) => v.toFixed(4).replace(/\.?0+$/, "").replace(".", ",");

// Resumido (pedido de Fabricio 20/11): próximos 7 días, por día "TICKER total (C+I | I)".
export async function textoPagos(dias = 7) {
  dias = Math.min(31, Math.max(1, dias || 7));
  const { items } = await universo();
  const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
  const hasta = new Date(hoy); hasta.setDate(hasta.getDate() + dias);
  const feriados = await feriadosAR([...new Set([hoy.getFullYear(), hasta.getFullYear()])]);
  const porDia = new Map();
  for (const it of items) {
    let fl;
    try { fl = cashflowApp(it.generado).flows; } catch { continue; }
    for (const f of fl) {
      if (!f.fecha || (!(f.amort > 0) && !(f.interes > 0))) continue;
      const nominal = new Date(f.fecha.getUTCFullYear(), f.fecha.getUTCMonth(), f.fecha.getUTCDate());
      const d = aHabil(nominal, feriados);
      // Entra si se cobra dentro de la ventana o si su fecha nominal cae dentro (ej. vence el sábado del
      // final de la ventana y se cobra el lunes siguiente: antes quedaba afuera, YM40D 28/11/2026).
      if ((d < hoy || d > hasta) && (nominal < hoy || nominal > hasta)) continue;
      const k = isoLocal(d);
      if (!porDia.has(k)) porDia.set(k, []);
      porDia.get(k).push({ it, cap: f.amort > 0 ? f.amort : 0, int: f.interes > 0 ? f.interes : 0, nominal: isoLocal(nominal) !== k ? nominal : null });
    }
  }
  const dias_ = [...porDia.keys()].sort();
  const total = dias_.reduce((s, k) => s + porDia.get(k).length, 0);
  const lineas = [`📅 <b>Pagos de los próximos ${dias} días</b> (${total})`, `<i>Total por cada 100 VN · I = interés · C+I = capital + interés</i>`];
  if (!total) lineas.push("", "No hay pagos en esos días.");
  for (const k of dias_) {
    const [y, m, d] = k.split("-").map(Number);
    lineas.push("", `<b>${DIAS_SEM[new Date(y, m - 1, d).getDay()]} ${pad(d)}/${pad(m)}</b>`);
    const evs = porDia.get(k).sort((a, b) => (a.it.tickerD || a.it.ticker).localeCompare(b.it.tickerD || b.it.ticker));
    for (const e of evs) lineas.push(`${escH(e.it.tickerD || e.it.ticker)} ${base100(e.cap + e.int)} (${e.cap > 0 ? (e.int > 0 ? "C+I" : "C") : "I"})${e.nominal ? ` <i>vence ${DIAS_SEM[e.nominal.getDay()]} ${pad(e.nominal.getDate())}/${pad(e.nominal.getMonth() + 1)}</i>` : ""}`);
  }
  lineas.push("", `Calendario completo: ${sitio()}/#/calendario`);
  return recortar(lineas.join("\n"), `\n…\nCalendario completo: ${sitio()}/#/calendario`);
}

/* --------------------------------- /mercado -------------------------------- */
async function jsonExt(url) {
  try { const r = await fetch(url, { signal: AbortSignal.timeout(4000) }); return r.ok ? await r.json() : null; } catch { return null; }
}
// Riesgo país: Ámbito (valor del día, en rueda) y argentinadatos de respaldo (cierre de ayer).
// Mismo criterio que getRiesgoPais() en js/market.js.
async function riesgoPais() {
  // Ámbito devuelve 403 al User-Agent de Node: se manda uno de navegador (autorizado por Fabricio 20/11/2026).
  let a = null;
  try {
    const r = await fetch("https://mercados.ambito.com//riesgopais/variacion", { signal: AbortSignal.timeout(4000),
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36" } });
    a = r.ok ? await r.json() : null;
  } catch {}
  const aNum = (s) => Number(String(s || "").replace(/\./g, "").replace(",", ".").replace("%", ""));
  const v = a ? aNum(a.ultimo) : 0;
  // `variacion` de Ámbito = % contra el cierre anterior ("5,89%")
  if (v > 0) {
    const p = a.variacion != null ? aNum(a.variacion) : NaN;
    // El valor de Ámbito durante el día es parcial y el cierre lo ajusta más tarde (01/12/2026: el bot
    // informó 1.008 a la tarde y el cierre quedó en 969). La variación de Ámbito es contra ese cierre
    // final del día anterior: se busca en su histórico para mostrarlo y que se entienda contra qué compara.
    let ant = null;
    try {
      const f = (d) => d.toLocaleDateString("sv-SE", { timeZone: "America/Argentina/Buenos_Aires" });
      const r = await fetch(`https://mercados.ambito.com//riesgopais/historico-general/${f(new Date(Date.now() - 15 * 86400000))}/${f(new Date(Date.now() + 86400000))}`,
        { signal: AbortSignal.timeout(4000), headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36" } });
      const h = r.ok ? await r.json() : [];
      const iso = (dmy) => dmy.split("-").reverse().join("-");
      const hoyA = a.fecha ? iso(a.fecha) : null;
      const prev = (Array.isArray(h) ? h.slice(1) : []).map((x) => ({ fecha: iso(x[0]), v: aNum(x[1]) })).filter((x) => x.v > 0 && (!hoyA || x.fecha < hoyA)).sort((x, y) => (x.fecha < y.fecha ? 1 : -1))[0];
      if (prev) ant = prev;
    } catch {}
    return { valor: v, pct: isFinite(p) ? p : null, fecha: a.fecha, ant };
  }
  return jsonExt("https://api.argentinadatos.com/v1/finanzas/indices/riesgo-pais/ultimo");
}

// Dólar MEP y CCL con el AL30 (convención de mercado): AL30 ÷ AL30D y AL30 ÷ AL30C, con el último
// precio (`c`) de data912. El cierre anterior sale de su `pct_change` (c ÷ (1 + pct)), así la
// variación del día no necesita guardar nada. Si el AL30 no tiene precio, se usa el GD30.
async function dolaresBolsa() {
  const arr = await fetch("https://data912.com/live/arg_bonds", { signal: AbortSignal.timeout(6000) }).then((r) => (r.ok ? r.json() : [])).catch(() => []);
  const by = new Map((Array.isArray(arr) ? arr : []).map((x) => [x.symbol, x]));
  const par = (b, suf) => {
    const p = by.get(b), u = by.get(b + suf);
    if (!p || !u || !(p.c > 0) || !(u.c > 0)) return null;
    const ant = (x) => (isFinite(x.pct_change) ? x.c / (1 + x.pct_change / 100) : null);
    const hoy = p.c / u.c, pa = ant(p), ua = ant(u);
    return { valor: hoy, ant: pa && ua ? pa / ua : null, bono: b };
  };
  return { mep: par("AL30", "D") || par("GD30", "D"), ccl: par("AL30", "C") || par("GD30", "C") };
}
// Dólar oficial mayorista Comunicación A3500 (BCRA) de hoy y del día hábil anterior. Lo publica
// el BCRA a la tarde (a las 16 ya está el del día).
async function a3500() {
  const f = (d) => d.toLocaleDateString("sv-SE", { timeZone: "America/Argentina/Buenos_Aires" });
  const hasta = new Date(), desde = new Date(Date.now() - 12 * 86400000);
  const j = await jsonExt(`https://api.bcra.gob.ar/estadisticascambiarias/v1.0/Cotizaciones/USD?fechadesde=${f(desde)}&fechahasta=${f(hasta)}`);
  const r = ((j && j.results) || []).map((x) => ({ fecha: x.fecha, valor: Number(((x.detalle || [])[0] || {}).tipoCotizacion) })).filter((x) => x.valor > 0);
  r.sort((a, b) => (a.fecha < b.fecha ? 1 : -1));
  return r.length ? { valor: r[0].valor, fecha: r[0].fecha, ant: r[1] ? r[1].valor : null } : null;
}
// Cauciones de BYMA (open.bymadata.com.ar, API pública de su pizarra; pasada de A3 a BYMA el
// 30/11/2026 a pedido de Fabricio: la caución se opera casi toda en BYMA). Una sola llamada trae todos
// los contratos (PESOS-DDMM-U-CT-ARS, DOLAR-DDMM-U-CT-USD…) con último, cierre, máx, mín y promedio
// ponderado (vwap), en tanto por uno. Por moneda se toma el plazo MÁS CORTO operado hoy (1 día; viernes
// o antes de un feriado, 3 o 4). BYMA no tiene historia de cauciones y su "cierre anterior" es del
// mismo contrato (que ayer tenía otro plazo), así que el cierre de cada día se guarda en el store
// "visitas" (`mercado/caucion/AAAA-MM-DD`) cuando el mercado ya cerró, y se compara contra el último
// día guardado. Sin store (o sin día anterior guardado) sale sin comparación.
const BYMA = "https://open.bymadata.com.ar/vanoms-be-core/rest/api/bymadata/free/";
const BYMA_H = { "Content-Type": "application/json", "Accept": "application/json", "User-Agent": "Mozilla/5.0 (compatible; ClubDeBonosFCI/1.0)" };   // mismo que bymalive.js
async function bymaPost(ruta, body) {
  try { const r = await fetch(BYMA + ruta, { method: "POST", headers: BYMA_H, body: JSON.stringify(body), signal: AbortSignal.timeout(6000) }); return r.ok ? await r.json() : null; } catch { return null; }
}
async function bymaAbierto() {
  try { const r = await fetch(BYMA + "market-open", { headers: BYMA_H, signal: AbortSignal.timeout(4000) }); return r.ok ? (await r.text()).trim() === "true" : null; } catch { return null; }
}
const PREF_CAU = { pesos: "PESOS-", dolares: "DOLAR-" };
function caucionCorta(filas, pref) {
  const f = filas.filter((x) => String(x.symbol || "").startsWith(pref) && x.daysToMaturity > 0 && x.volume > 0 && (x.trade > 0 || x.closingPrice > 0))
    .sort((a, b) => a.daysToMaturity - b.daysToMaturity)[0];
  if (!f) return null;
  const pc = (v) => (v > 0 ? v * 100 : null);
  return { plazo: f.daysToMaturity, ultima: pc(f.closingPrice > 0 ? f.closingPrice : f.trade), max: pc(f.tradingHighPrice), min: pc(f.tradingLowPrice), prom: pc(f.vwap) };
}
async function cauciones(store) {
  const j = await bymaPost("cauciones", { excludeZeroPxAndQty: false, T2: true, T1: false, T0: false });
  const filas = Array.isArray(j) ? j : (j && Array.isArray(j.data) ? j.data : []);
  const hoy = hoyAR(), out = {};
  for (const k of Object.keys(PREF_CAU)) out[k] = caucionCorta(filas, PREF_CAU[k]);
  if (!store) return out;
  try {
    const previas = (await store.list("mercado/caucion/")).map(String).filter((k) => k.slice(-10) < hoy).sort();
    const ant = previas.length ? JSON.parse((await store.get(previas[previas.length - 1])) || "null") : null;
    if (ant) for (const k of Object.keys(PREF_CAU)) if (out[k] && ant[k] && ant[k].ultima > 0) { out[k].ant = ant[k].ultima; out[k].fechaAnt = previas[previas.length - 1].slice(-10); }
    // Se guarda el cierre de hoy solo con el mercado ya cerrado (BYMA dice que no está abierto y son
    // más de las 17, el cierre más temprano del año) y si hubo operaciones.
    const hhmm = new Date().toLocaleTimeString("sv-SE", { timeZone: "America/Argentina/Buenos_Aires" }).slice(0, 5);
    if ((out.pesos || out.dolares) && hhmm >= "17:00" && (await bymaAbierto()) === false && (await huboMercadoHoy())) {
      const g = {};
      for (const k of Object.keys(PREF_CAU)) if (out[k]) g[k] = { plazo: out[k].plazo, ultima: out[k].ultima, max: out[k].max, min: out[k].min, prom: out[k].prom };
      await store.set(`mercado/caucion/${hoy}`, JSON.stringify(g));
    }
  } catch (e) { console.log("cauciones (store):", e.message); }
  return out;
}
const lineaCaucion = (nombre, c) => (c
  ? `${nombre} ${c.plazo} ${c.plazo === 1 ? "día" : "días"} <b>${num(c.ultima)}%</b>${c.ant > 0 ? ` (${c.ultima - c.ant >= 0 ? "+" : ""}${num(c.ultima - c.ant)} pp)` : ""}${c.prom ? ` · prom ${num(c.prom)}%` : ""} · máx ${num(c.max)}% mín ${num(c.min)}%`
  : `${nombre} — <i>sin operaciones hoy</i>`);

// A3 Mercados (ex MAE): solo para la hora de cierre del día (horaCierreMercado).
const A3 = "https://api.marketdata.mae.com.ar/api/mercado/";
const a3 = (ruta, o) => jsonExt(A3 + ruta + (o ? "?oTitulo=" + encodeURIComponent(JSON.stringify(o)) : ""));

const signo = (p) => (p == null || !isFinite(p) ? "" : ` (${p >= 0 ? "+" : ""}${num(p, 1)}%)`);
const varPct = (hoy, ant) => (hoy > 0 && ant > 0 ? (hoy / ant - 1) * 100 : null);
const hoyAR = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Argentina/Buenos_Aires" });

// ¿Hoy hubo mercado? (lo usa el envío automático para no mandar en feriados)
export async function huboMercadoHoy() {
  const fer = await jsonExt(`https://api.argentinadatos.com/v1/feriados/${hoyAR().slice(0, 4)}`);
  if (Array.isArray(fer) && fer.some((x) => x.fecha === hoyAR())) return false;
  const fx = await a3500();
  return !fx || fx.fecha === hoyAR();   // sin respuesta del BCRA, se manda igual
}

// Hora de cierre del día según A3 ("17:00:00"); null si no responde. La usa el envío automático
// para mandar 5 minutos después del cierre aunque el horario cambie según la época.
export async function horaCierreMercado() {
  const e = await a3("estado");
  return e && /^\d{2}:\d{2}/.test(e.horaHasta || "") ? e.horaHasta.slice(0, 5) : null;
}

// Riesgo país del día = valor parcial (Ámbito fija el cierre más tarde, y puede cambiar mucho: 01/12/2026
// el bot dio 1.008 a las 18 y cerró 969). Si la fecha del dato es anterior a hoy, es un cierre.
function etiquetaRP(rp) {
  if (!rp || !rp.fecha) return "";
  const f = /^\d{2}-\d{2}-\d{4}$/.test(rp.fecha) ? rp.fecha.split("-").reverse().join("-") : String(rp.fecha).slice(0, 10);
  if (f === hoyAR()) return ` <i>(parcial, ${new Date().toLocaleTimeString("sv-SE", { timeZone: "America/Argentina/Buenos_Aires" }).slice(0, 5)})</i>`;
  return ` <i>(cierre del ${f.slice(8, 10)}/${f.slice(5, 7)})</i>`;
}

export async function textoMercado(titulo = "📈 <b>Mercado</b>", store = null) {
  const [{ mep, ccl }, fx, rp, cau, { items }, quotes] = await Promise.all([dolaresBolsa(), a3500(), riesgoPais(), cauciones(store).catch(() => ({})), universo(), cotizaciones()]);
  const brecha = (a, b) => (a > 0 && b > 0 ? `brecha ${num((a / b - 1) * 100, 1)}%` : "");
  const lin = (nombre, x, extra) => (x ? `${nombre} <b>$ ${num(x.valor)}</b>${signo(varPct(x.valor, x.ant))}${extra ? ` · ${extra}` : ""}` : `${nombre} —`);
  const lineas = [titulo,
    lin("MEP", mep, fx && mep ? `${brecha(mep.valor, fx.valor)} con el oficial` : ""),
    lin("CCL", ccl, mep && ccl ? `${brecha(ccl.valor, mep.valor)} con el MEP` : ""),
    fx ? `Oficial A3500 $ ${num(fx.valor)}${signo(varPct(fx.valor, fx.ant))}${fx.fecha !== hoyAR() ? ` <i>(del ${fx.fecha.slice(8, 10)}/${fx.fecha.slice(5, 7)})</i>` : ""}` : "Oficial A3500 —",
    `Riesgo país${etiquetaRP(rp)}: ${rp && rp.valor > 0 ? `<b>${num(Number(rp.valor), 0)}</b> pb${rp.pct != null && isFinite(rp.pct)
      ? ` (${rp.pct >= 0 ? "+" : ""}${num(rp.pct, 1)}%, ${(() => { const d = Math.round(rp.valor - rp.valor / (1 + rp.pct / 100)); return `${d >= 0 ? "+" : ""}${d} pb`; })()}${rp.ant ? ` vs cierre del ${rp.ant.fecha.slice(8, 10)}/${rp.ant.fecha.slice(5, 7)}: ${num(rp.ant.v, 0)}` : ""})` : ""}` : "—"}`,
    "", "<b>Cauciones</b> <i>(BYMA, TNA)</i>", lineaCaucion("Pesos", cau.pesos), lineaCaucion("Dólares", cau.dolares)];
  // ON hard dollar con operaciones hoy en su ticker D
  const movs = [];
  for (const it of items) {
    if (it.grupo !== "on") continue;
    const q = quotes.get(it.tickerD);
    if (q && q.operado && q.pct != null && isFinite(q.pct)) movs.push({ t: it.tickerD, n: it.nombre, pct: q.pct });
  }
  movs.sort((a, b) => b.pct - a.pct);
  const linea = (x) => `${escH(x.t)} ${escH(x.n)} ${x.pct >= 0 ? "+" : ""}${num(x.pct)}%`;
  if (movs.length >= 6) {
    lineas.push("", "<b>ON que más subieron hoy</b>", ...movs.slice(0, 3).map(linea),
      "", "<b>ON que más bajaron hoy</b>", ...movs.slice(-3).reverse().map(linea));
    lineas.push("", `<i>${movs.length} ON operadas hoy en dólares.</i>`);
  } else lineas.push("", "<i>Todavía no hay suficientes ON operadas hoy.</i>");
  return lineas.join("\n");
}

/* ------------------------- tenencia (cierre de Fabricio) ------------------------- */
// Pedido de Fabricio 11/12/2026: el cierre del día que le llega por privado lista su portafolio con el
// resultado del día. El portafolio es el de su cuenta del sitio (store de cuentas, u/<usuario>/portafolio
// = { rev, data: { ticker: [{ fecha, precio, nominales }] } }, precios por 100 VN en USD) y llega por el
// kv que la función bot-cierre ya le pasa a textoCierre. Precio = último del ticker D (data912, si no
// BYMA), como /TICKER; resultado del día = nominales × (precio − cierre anterior), con el cierre anterior
// sacado de la variación del día. No se muestra resultado contra el costo: sin los cupones y amortizaciones
// cobrados engaña en los bonos que amortizan (eso está en Mi Portafolio del sitio).
const USUARIO_PORTAFOLIO = process.env.BOT_PORTAFOLIO_USUARIO || "fabricio264";
export async function textoTenencia(kv, usuario = USUARIO_PORTAFOLIO) {
  if (!kv) return "";
  const doc = await kv.get(`u/${usuario}/portafolio`);
  const p = (doc && doc.data) || {};
  const claves = Object.keys(p).filter((k) => Array.isArray(p[k]) && p[k].length);
  if (!claves.length) return "💼 Portafolio: sin tenencias cargadas.";
  const { items } = await universo();
  const filas = [];
  let valor = 0, dia = 0, ant = 0, costo = 0, costoValuado = 0, sinPrecio = 0;
  for (const k of claves) {
    const it = findInstrument(k, items);
    const nom = p[k].reduce((a, l) => a + (Number(l.nominales) || 0), 0);
    const cst = p[k].reduce((a, l) => a + (Number(l.nominales) || 0) * (Number(l.precio) || 0) / 100, 0);
    costo += cst;
    const tk = (it && (it.tickerD || it.ticker)) || k;
    let px = null, pct = null;
    if (it) {
      try {
        const m = await metricas(it, it.tickerD);
        if (m.qD && m.qD.last > 0) {
          px = m.qD.last;
          if (it.dolarLinked) { const fx = await getA3500().catch(() => null); px = fx && fx.valor > 0 ? px / fx.valor : null; }
          if (m.qD.tipo === "operado" && m.qD.pct != null && isFinite(m.qD.pct)) pct = m.qD.pct;
        }
      } catch {}
    }
    if (!(px > 0)) { sinPrecio++; filas.push(`${escH(tk)} ${num(nom, 0)} VN · <i>sin precio</i>`); continue; }
    const v = nom * px / 100, va = pct != null ? v / (1 + pct / 100) : v;
    valor += v; ant += va; dia += v - va; costoValuado += cst;
    const sg = (x) => (x >= 0 ? "+" : "−") + num(Math.abs(x));
    filas.push(`${escH(tk)} ${num(nom, 0)} VN · ${num(px)}${pct != null ? ` (${pct >= 0 ? "+" : ""}${num(pct)}%)` : " <i>(sin operar hoy)</i>"} · US$ ${num(v)}${pct != null ? ` · día ${sg(v - va)}` : ""}`);
  }
  const sg = (x) => (x >= 0 ? "+" : "−") + num(Math.abs(x));
  const pctDia = ant > 0 ? (dia / ant) * 100 : null;
  return [`💼 <b>Tu portafolio</b> <i>(USD, precio por 100 VN)</i>`, ...filas,
    `<b>Total US$ ${num(valor)}</b> · día <b>${sg(dia)}</b>${pctDia != null ? ` (${pctDia >= 0 ? "+" : ""}${num(pctDia)}%)` : ""}${sinPrecio ? ` · ${sinPrecio} sin precio` : ""}`].join("\n");
}

/* --------------------------------- alertas --------------------------------- */
// Valor actual de un campo para una alerta: tir | paridad | precio (precio del ticker pedido)
export async function valorDe(ticker, campo) {
  const it = await buscar(ticker);
  if (!it) return null;
  const m = await metricas(it, ticker);
  const v = campo === "tir" ? m.tir : campo === "paridad" ? m.paridad : m.qPedido && !m.qPedido.soloPunta ? m.qPedido.last : null;
  return { it, m, v };
}

function recortar(txt, cola = "\n…") {
  return txt.length <= MAX_TXT ? txt : txt.slice(0, txt.lastIndexOf("\n", MAX_TXT - cola.length)) + cola;
}
