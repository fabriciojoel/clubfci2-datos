import { nvNota, nvPuntaje } from "@clubfci/js/niveles.js";
import { loadInstruments, findInstrument } from "@clubfci/js/data.js";
import { cargarDato } from "@clubfci/js/fuente.js";
import { CFG } from "@clubfci/js/config.js";
import { cashflowApp } from "@clubfci/js/flujo.js";
import { presentValue, portfolioMetrics, cleanPrice, holdingFlows, simulatePrice, priceOf, accruedInterest, valorTecnico, vtSeries, yieldFromPrice, netCashflows, yieldAtDate, priceFromYield, modifiedDuration, positionPnL, positionTotals } from "@clubfci/js/finance.js";
import { getQuote, getHistory, recordSnapshot, storedSeries, loadQuotes, getBymaDetail, getA3500, getMep, mepDelDia, getRiesgoPais, getMaeInfo, getNews } from "@clubfci/js/market.js";
import { renderEmisores, loadEmisores, emisorDeInstrumento, linkEmisor, loadMarcas, marcaDeInstrumento, marcaHero, loadGobierno, gobiernoHTML } from "@clubfci/js/emisores.js";
import { renderSectores } from "@clubfci/js/sectores.js";
import { renderLiquidez } from "@clubfci/js/liquidez.js";
import { renderRiesgoPais } from "@clubfci/js/riesgopais.js";
import { renderCalendario } from "@clubfci/js/calendario.js";
import { renderFci, loadTenencias, tenenciasFciHTML } from "@clubfci/js/fci.js";
import { renderCalificaciones, ESCALA, notaON } from "@clubfci/js/calificaciones.js";
import { curvaSoberanosHTML } from "@clubfci/js/soberanos.js";
import { renderPortafolioON, celdaTir, celdasResultado, nuevoTotal, sumarTotal, celdasTotal, TH_RESULTADO_HIST, TIR_MIN_DIAS } from "@clubfci/js/portatotal.js";
import { renderEscenarios } from "@clubfci/js/escenarios.js";
import { renderMetodologia, pieMetodo, F } from "@clubfci/js/metodologia.js";
import { cargarSesion, sesion, renderIngreso } from "@clubfci/js/sesion.js";
import { renderFinalizadas, tabsInstrumentos } from "@clubfci/js/finalizadas.js";
import { separar, juntar, aplicarVentas, ventaSinTenencia, tenenciaAl, resultadoVenta, sumarRealizado, historial, cajaEspecie, gastosUSD, nuevoId, METODOS, METODO_DEF } from "@clubfci/js/operaciones.js";
// Lo premium (Ratio, Rotación, Baratas, Seguimiento, análisis de cada bono, cuenta) vive en premium/ y
// el servidor lo entrega solo con sesión: se importa recién cuando hace falta (cuentas_srv.mjs).
const premium = (m) => import(`@clubfci/premium/${m}.js`);

/* ------------------------------- formato ---------------------------------- */
const nf = (d = 2) => new Intl.NumberFormat("es-AR", { minimumFractionDigits: d, maximumFractionDigits: d });
const fmt = (v, d = 2) => (v == null || Number.isNaN(v) ? "—" : nf(d).format(v));
const fmtPct = (v, d = 2) => (v == null ? "—" : nf(d).format(v) + "%");
const fmtInt = (v) => (v == null ? "—" : new Intl.NumberFormat("es-AR").format(Math.round(v)));
const fmtDate = (dt) => (dt ? dt.toLocaleDateString("es-AR", { day: "2-digit", month: "short", year: "numeric" }) : "—");
const fmtDateNum = (dt) => (dt ? dt.toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit", year: "numeric" }) : "—");
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/* ------------------------------- estado ----------------------------------- */
const app = document.getElementById("app");
const PORT_KEY = "port-on-v2"; // { ticker: [ {fecha, precio, nominales} ] }  (lots/compras)

// Lo premium es para usuarios con sesión (js/sesion.js + cuentas_srv.mjs). Desde el 13/11/2026 no hay
// más contraseña fija en el código.
let DB = null; // { meta, items }
let listState = { q: "", cat: "all", grupo: "on", sortKey: "tir", sortDir: -1, filtros: {} };

// Pestañas del listado. `grupo` viene marcado en cada instrumento desde data.js.
const GRUPOS = [
  { k: "on", t: "ON Hard Dollar" },
  { k: "sob", t: "Soberanos y Subsoberanos" },
  { k: "dl", t: "ON Dólar Linked" },
  { k: "all", t: "Todos" },
];
let LIVE = null; // Map<symbol, quote> de data912
let paymentsForChart = []; // pagos del bono abierto: [{date, interes, amort, total}]
let vtForChart = null;     // Valor Técnico actual (hoy) del bono abierto
let flowsForChart = null;  // cf.flows del bono abierto, para recalcular el VT de cada rueda del gráfico
let freqForChart = null;   // pagos/año del bono abierto, para estimar el VT antes del primer flow
let repaintChart = null;   // función para re-pintar el gráfico cuando llegan los pagos

// Portafolio: con sesión vive en el servidor (/api/datos?que=portafolio, uno por usuario) y acá se
// tiene una copia en memoria; sin sesión, en localStorage como siempre. Los guardados al servidor van
// en cola (uno a la vez, con la `rev` vigente); si otra PC guardó en el medio (409) se toma lo del
// servidor y se avisa.
let _portServ = null;            // { rev, data } con sesión
let _colaPort = Promise.resolve();
async function cargarPortafolioServidor() {
  if (!sesion()) return;
  try {
    const r = await fetch("/api/datos?que=portafolio", { cache: "no-store" });
    if (!r.ok) return;
    const j = await r.json();
    _portServ = { rev: j.rev || 0, data: j.data && typeof j.data === "object" ? j.data : {} };
  } catch {}
}
function savePortfolio(p) { guardarTodo(p); }   // compras (las ventas quedan como estaban)
function guardarServidor(data) {
  _portServ.data = data;
  _colaPort = _colaPort.then(async () => {
    try {
      const r = await fetch("/api/datos?que=portafolio", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rev: _portServ.rev, data: _portServ.data }) });
      const j = await r.json().catch(() => ({}));
      if (r.ok) { _portServ.rev = j.rev; return; }
      if (r.status === 409) {
        _portServ = { rev: j.rev || 0, data: j.data || {} };
        toast("Había cambios desde otra PC: se recargó el portafolio. Repetí el último cambio.");
        if (location.hash.startsWith("#/portafolio")) renderPortfolio();
        return;
      }
      toast("No se pudo guardar el portafolio: " + (j.error || "HTTP " + r.status));
    } catch { toast("Sin conexión: el último cambio del portafolio no se guardó"); }
  });
}
// El que ya tenía en este navegador antes de tener usuario (para ofrecer subirlo).
function portafolioLocal() { try { const v = JSON.parse(localStorage.getItem(PORT_KEY)); return v && typeof v === "object" && Object.keys(separar(v).compras).length ? v : null; } catch { return null; } }

// Las COMPRAS: { ticker: [lots] } (lo que usan el Armador, los sub-portafolios y la ficha). Las ventas viven en
// el mismo documento bajo "_ventas" (js/operaciones.js): loadPortfolio no las devuelve y savePortfolio las
// conserva, así quien solo maneja compras no las pisa. Ventas: loadVentas / guardarVentas.
function loadPortfolio() { return separar(portafolioCrudo()).compras; }
function loadVentas() { return separar(portafolioCrudo()).ventas; }
// Guarda compras y ventas juntas (ventas omitido = las que ya había).
function guardarTodo(compras, ventas) {
  const data = juntar(separar(compras).compras, ventas === undefined ? loadVentas() : ventas);
  if (!_portServ) { localStorage.setItem(PORT_KEY, JSON.stringify(data)); return; }
  guardarServidor(data);
}
function guardarVentas(ventas) { guardarTodo(loadPortfolio(), ventas); }
// Costo de lo vendido: PPC (promedio) o PEPS, a elección (se recuerda en el navegador).
const METODO_KEY = "clubfci.metodoCosto";
function metodoCosto() { try { const m = localStorage.getItem(METODO_KEY); return METODOS[m] ? m : METODO_DEF; } catch { return METODO_DEF; } }

// Documento tal cual. Migra el formato viejo { ticker: nominales } a un lot sin precio.
function portafolioCrudo() {
  if (_portServ) return JSON.parse(JSON.stringify(_portServ.data));
  try {
    const v2 = JSON.parse(localStorage.getItem(PORT_KEY));
    if (v2 && typeof v2 === "object") return v2;
    const v1 = JSON.parse(localStorage.getItem("port-on-v1"));
    if (v1 && typeof v1 === "object") {
      const mig = {};
      for (const [t, n] of Object.entries(v1)) {
        const nom = typeof n === "number" ? n : (n && n.nominales) || 0;
        if (nom) mig[t] = [{ fecha: null, precio: null, nominales: nom }];
      }
      return mig;
    }
  } catch {}
  return {};
}

// Nominales de una compra nueva: la lámina mínima, pero nunca menos de 1.000. Los soberanos
// tienen lámina mínima 1 y la posición quedaba valuada en "USD 1", como si no se hubiera agregado.
function nominalesPorDefecto(inst) {
  const m = inst.multiplo > 1 ? inst.multiplo : 1;   // algunas se negocian de a N VN (DNC7: de a 100)
  return Math.ceil(Math.max(inst.minimo || 0, 1000) / m) * m;
}
// Lámina para mostrar: "100 (de a 100)" si además se negocia en múltiplos.
function laminaTxt(inst) { return fmtInt(inst.minimo) + (inst.multiplo > 1 ? ` (de a ${fmtInt(inst.multiplo)})` : ""); }
// Fecha LOCAL (toISOString es UTC: de 21 a 24 h en Argentina ya daba "mañana").
const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

function toast(msg) {
  let t = document.querySelector(".toast");
  if (!t) { t = document.createElement("div"); t.className = "toast"; document.body.appendChild(t); }
  t.textContent = msg; t.classList.add("show");
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("show"), 1800);
}

/* ------------------------------- topbar ----------------------------------- */
function renderTopbar(active) {
  const m = DB?.meta || {};
  const nav = document.getElementById("nav");
  nav.innerHTML = `
    <a href="#/" class="${active === "list" ? "active" : ""}">Instrumentos</a>
    <a href="#/sectores" class="${active === "sect" ? "active" : ""}">Sectores</a>
    <a href="#/calificaciones" class="${active === "calif" ? "active" : ""}">Calificaciones</a>
    <a href="#/liquidez" class="${active === "liq" ? "active" : ""}">Liquidez</a>
    <a href="#/calendario" class="${active === "cal" ? "active" : ""}">Calendario</a>
    <a href="#/emisores" class="${active === "emis" ? "active" : ""}">Emisores</a>
    <a href="#/portafolio" class="${active === "port" ? "active" : ""}">Mi Portafolio</a>
    <a href="#/fci" class="${active === "fci" ? "active" : ""}">FCI</a>
    ${sesion()
      ? `<a href="#/cuenta" class="nav-cuenta ${active === "cuenta" ? "active" : ""}" title="Tu cuenta">👤 ${esc(sesion().usuario)}</a>`
      : `<a href="#/ingresar" class="nav-cuenta ${active === "ingresar" ? "active" : ""}">Ingresar</a>`}`;
  const chips = document.getElementById("meta-chips");
  chips.innerHTML = `
    <span class="chip" id="chip-mep" title="Dólar MEP en vivo (dolarapi.com)">MEP <b id="mep-val">$${fmt(m.mep)}</b></span>
    <span class="chip" id="chip-a3500" title="Tipo de cambio mayorista, BCRA">A3500 <b id="a3500-val">…</b></span>
    <a class="chip" id="chip-riesgo" href="#/riesgo-pais" title="Riesgo país en vivo (ambito.com) · tocá para ver la réplica bono por bono">Riesgo País <b id="riesgo-val">${fmtInt(m.riesgoPais)}</b></a>
    <span class="chip">Act. <b>${esc(m.actualizado || "")}</b></span>`;
  loadA3500Chip();
  loadMepChip();
  loadRiesgoPaisChip();
}

// A3500 del BCRA para el chip superior. getA3500() cachea el fetch en memoria,
// así que en las siguientes navegaciones esto resuelve al instante.
async function loadA3500Chip() {
  let fx = null;
  try { fx = await getA3500(); } catch {}
  const chip = document.getElementById("chip-a3500");
  const val = document.getElementById("a3500-val");
  if (!val) return; // el usuario ya navegó a otra vista
  val.textContent = fx ? `$${fmt(fx.valor)}` : "—";
  if (fx?.fecha && chip) chip.title = `Tipo de cambio mayorista, BCRA · ${fx.fecha}`;
}

// MEP en vivo: el chip ya pinta el valor de la planilla al toque (sin esperar
// el fetch), y si dolarapi.com responde lo reemplaza por el dato fresco. Si
// falla, se queda con el de la planilla en vez de mostrar "—" -- siempre hay
// algo mejor que nada.
async function loadMepChip() {
  let fx = null;
  try { fx = await getMep(); } catch {}
  if (!fx) return; // se queda con el valor de la planilla ya pintado
  const chip = document.getElementById("chip-mep");
  const val = document.getElementById("mep-val");
  if (!val) return; // el usuario ya navegó a otra vista
  val.textContent = `$${fmt(fx.valor)}`;
  if (DB && DB.meta) DB.meta.mep = fx.valor;   // lo usa el dólar implícito del detalle
  if (chip) chip.title = `Dólar MEP en vivo (dolarapi.com) · compra ${fmt(fx.compra)} / venta ${fmt(fx.venta)}`;
}

// Riesgo país en vivo, mismo criterio que loadMepChip: si la API falla, se
// queda con el valor de la planilla en vez de romper el chip.
async function loadRiesgoPaisChip() {
  let rp = null;
  try { rp = await getRiesgoPais(); } catch {}
  if (!rp) return;
  const chip = document.getElementById("chip-riesgo");
  const val = document.getElementById("riesgo-val");
  if (!val) return;
  val.textContent = fmtInt(rp.valor);
  if (chip) chip.title = `Riesgo país en vivo (${rp.fuente})${rp.fecha ? ` · ${rp.fecha}` : ""}${rp.variacion ? ` · ${rp.variacion} en el día` : ""} · tocá para ver la réplica bono por bono`;
}

/* =============================== LISTADO ================================== */
// Posición de la nota en la escala de FIX (0 = AAA); null si no es una nota de LP.
// Ordena y filtra la columna Calif. por calidad crediticia, no alfabéticamente
// (por texto "A+" quedaba antes que "AA").
function rankCalif(c) {
  const i = ESCALA.indexOf(String(c || "").replace(/\(.*?\)/g, "").replace(/\.ar$/, "").replace(/^ML\s+/, "").trim());
  return i < 0 ? null : i;
}

// `fil` = tipo de filtro de la columna (ver filtroPasa / abrirFiltro): "num" (mayor a /
// menor a), "fecha" (después de / antes de), "nota" (igual o superior / inferior a) y
// "cat" (valores tildados). `u` = unidad que se muestra junto al número.
const COLS = [
  { k: "nombre", t: "Instrumento", l: true },
  { k: "renta", t: "Cupón", fil: "num", u: "%", f: (x) => fmtPct(x.renta, 2) },
  { k: "livePx", t: "Precio", fil: "num", f: (x) => (x.livePx == null ? '<span class="muted">—</span>'
      : x.liveTipo && x.liveTipo !== "operado"
        ? `<span title="Sin operaciones hoy: ${esc(x.liveTipo)}">${fmt(x.livePx)}<span class="muted">*</span></span>`
        : fmt(x.livePx)) },
  { k: "livePct", t: "Día %", fil: "num", u: "%", f: (x) => (x.livePct == null ? "—" : `<span class="${x.livePct >= 0 ? "pos" : "neg"}">${x.livePct >= 0 ? "+" : ""}${fmt(x.livePct)}%</span>`) },
  { k: "vto", t: "Vto.", fil: "fecha", f: (x) => fmtDateNum(x.vto), v: (x) => x.vto?.getTime() },
  { k: "tir", t: "TIR", fil: "num", u: "%", f: (x) => `<span class="${x.tir >= 0 ? "pos" : "neg"}"${x.tirNota ? ` title="${esc(x.tirNota)}"` : ""}>${fmtPct(x.tir)}</span>` },
  { k: "paridad", t: "Paridad", fil: "num", f: (x) => fmt(x.paridad) },
  { k: "valorResidual", t: "V. Res.", fil: "num", u: "%", f: (x) => fmtPct(x.valorResidual, 0) },
  { k: "modDuration", t: "M. Dur.", fil: "num", u: " años", f: (x) => fmt(x.modDuration, 2) },
  { k: "amortTipo", t: "Estructura", th: "Estruct.", fil: "cat", f: (x) => structTag(x.amortTipo) },
  { k: "ley", t: "Ley", fil: "cat", f: (x) => leyTag(x.ley) },
  { k: "calif", t: "Calif.", fil: "nota", f: (x) => `<span class="rating ${nvNota(x.calif)}">${esc(x.calif || "—")}</span>`, v: (x) => rankCalif(x.calif) },
];

function structTag(t) {
  if (!t) return "—";
  const c = /amort/i.test(t) ? "amort" : "bullet";
  return `<span class="tag ${c}">${esc(t)}</span>`;
}
function leyTag(l) {
  if (!l) return "—";
  const c = /ny/i.test(l) ? "ny" : "arg";
  return `<span class="tag ${c}">${esc(l)}</span>`;
}

// Link a la ficha técnica oficial del instrumento en BYMA (fuente primaria de mercado).
// Formato verificado en open.bymadata.com.ar: funciona igual para ONs y soberanos/provinciales.
function bymaLink(inst) {
  const sym = inst.tickerD || inst.ticker;
  if (!sym) return "";
  const url = `https://open.bymadata.com.ar/#/technical-detail-bond?symbol=${encodeURIComponent(sym)}&settlementType=2&market=BYMA`;
  return `<a class="byma-link" href="${url}" target="_blank" rel="noopener">Ver en BYMA ↗</a>`;
}

// Link al panel del emisor (#/emisor/<id>) cuando FIX lo califica. Asíncrono y
// opcional: si data/emisores.json no carga, la ficha queda igual que antes.
async function addEmisorLink(inst) {
  let doc;
  try { doc = await loadEmisores(); } catch { return; }
  const e = emisorDeInstrumento(doc, inst);
  const sub = document.querySelector(".detail-title .subtitle");
  // el usuario pudo haber abierto otro bono mientras cargaba el JSON
  if (!e || !sub || sub.querySelector(".em-link")) return;
  if (sub.closest(".detail-head")?.querySelector("h1")?.textContent !== inst.nombre) return;
  sub.insertAdjacentHTML("beforeend", linkEmisor(e));
}

// Encabezado con logo + foto institucional del emisor (data/marcas.json). Asíncrono
// y opcional, como addEmisorLink: si no hay emisor o marca, la ficha no cambia.
async function addMarcaHero(inst) {
  const [doc, marcas] = await Promise.all([loadEmisores().catch(() => null), loadMarcas()]);
  const em = marcas && marcaDeInstrumento(doc, marcas, inst);
  const head = document.querySelector(".detail-head");
  if (!em || !head || document.querySelector(".marca-hero")) return;
  if (head.querySelector("h1")?.textContent !== inst.nombre) return; // ya se abrió otro bono
  head.insertAdjacentHTML("beforebegin", marcaHero(em.id, em.nombre, marcas, em.calificado ? "#/emisor/" + encodeURIComponent(em.id) : null));
}

// Grupo económico, accionistas y directorio del emisor (data/gobierno.json), antes
// de la documentación de MAE. Asíncrono y opcional, como addMarcaHero.
async function addGobierno(inst) {
  const [doc, marcas, gob] = await Promise.all([loadEmisores().catch(() => null), loadMarcas(), loadGobierno()]);
  const em = marcaDeInstrumento(doc, marcas || {}, inst);
  const mae = document.getElementById("mae-wrap");
  if (!em || !gob?.emisores?.[em.id] || !mae || document.querySelector(".gob-ficha")) return;
  if (document.querySelector(".detail-head h1")?.textContent !== inst.nombre) return;
  mae.insertAdjacentHTML("beforebegin", `<div class="gob-ficha">${gobiernoHTML(em.id, gob, doc, { titulo: "section-title" })}</div>`);
}

// Tarjeta "FCI con más tenencia" (data de fabriciojoel/fci-tenencias): top de fondos que tienen la ON,
// con VN estimado = valuación del fondo / precio vivo y % de la emisión sobre el monto residual de BYMA.
// Asíncrona y opcional: sin tenedores o sin datos, no se dibuja nada.
// Ratio de paridades (js/ratio.js): el precio vivo sale de la misma pizarra que la ficha
// (data912/BYMA, sin la punta suelta), por símbolo porque el ratio puede ir en pesos o en D;
// el emisor de cada ON, del prefijo de emisores.json. Sin operaciones ni puntas en el día
// (tipo "cierre anterior", ej. feriado o antes de la apertura) no hay punto de hoy: el último
// punto queda en el cierre del histórico, con su fecha real (09/11/2026 repetía el del viernes).
const livePxSimbolo = async (sym) => {
  try {
    const q = (await loadQuotes()).get(sym);
    return q && q.last > 0 && !q.soloPunta && q.tipo !== "cierre anterior" ? q.last : null;
  } catch { return null; }
};
async function addRatio(inst, params) {
  const el = document.getElementById("ratio");
  if (!el || !DB) return;
  let doc = null;
  // Precio vivo de todo el universo (el mismo que usa el listado, se pide una vez por sesión):
  // las sugerencias prefieren las ON que operaron hoy y miden la duration de los soberanos al vivo.
  [doc] = await Promise.all([loadEmisores().catch(() => null), ensureLivePrices().catch(() => null)]);
  if (document.getElementById("ratio") !== el) return; // el usuario ya cambió de bono
  const emisorDe = doc ? (x) => emisorDeInstrumento(doc, x)?.id || null : null;
  const notaDe = doc ? (x) => notaON(doc, x)?.nota || null : null;   // la de #/calificaciones
  const { renderRatio } = await premium("ratio");
  if (document.getElementById("ratio") !== el) return;
  renderRatio(el, inst, DB.items, { emisorDe, notaDe, livePx: livePxSimbolo, params });
}

async function addFciTenencias(inst) {
  const sym = inst.tickerD || inst.ticker;
  const doc = await loadTenencias();
  if (!doc?.por_ticker?.[sym]) return;
  // Se pinta YA con lo que hay (precio de planilla y monto de data/montos_on.json) y se refina cuando
  // llegan la cotización viva y la ficha de BYMA: esos pedidos pueden tardar 5 s c/u o fallar, y antes
  // la tarjeta esperaba a todos en serie (hasta ~20 s, o sin monto residual si BYMA daba 502).
  // va arriba de "Sensibilidad de precio" (y por lo tanto de grupo económico y MAE)
  const mae = document.getElementById("sens")?.previousElementSibling;
  const vigente = () => document.querySelector(".detail-head h1")?.textContent === inst.nombre;
  if (!mae || !vigente()) return;
  let px = inst.dirtyActual ?? inst.precioPlanilla ?? null, residual = null, todos = false;
  const pintar = () => {
    if (!vigente()) return;
    let el = document.getElementById("fci-ten-wrap");
    if (!el) { el = document.createElement("div"); el.id = "fci-ten-wrap"; mae.insertAdjacentElement("beforebegin", el); }
    el.innerHTML = tenenciasFciHTML(doc, sym, px, residual, todos);
    document.getElementById("fci-ten-mas")?.addEventListener("click", () => { todos = !todos; pintar(); });
  };
  try {
    const montos = await loadMontosOn();
    const m = montos[sym] || montos[inst.ticker];
    if (m?.residual > 0) residual = m.residual;
  } catch {}
  pintar();
  // refinamientos en paralelo; cada uno repinta apenas llega
  (async () => {
    try {
      const q = liveQuoteFor(inst, await loadQuotes());
      let p = q ? q.last : null;
      if (p != null && inst.dolarLinked) { try { const fx = await getA3500(); p = fx?.valor > 0 ? p / fx.valor : null; } catch { p = null; } }
      if (p != null) { px = p; pintar(); }
    } catch {}
  })();
  (async () => {
    try {
      const detail = await bymaDetailDe(inst);
      const r = detail?.montoResidual ?? (detail?.montoNominal != null && inst.valorResidual != null ? detail.montoNominal * inst.valorResidual / 100 : null);
      if (r != null) { residual = r; pintar(); }
    } catch {}
  })();
}

// Spread bid-ask = costo real de entrar y salir. Umbrales calibrados con la
// distribución medida de los instrumentos con ambas puntas (mediana ≈ 0,6%).
// El color nunca va solo: siempre acompañado de etiqueta y del número.
function spreadInfo(quote) {
  if (!quote || !(quote.bid > 0) || !(quote.ask > 0) || quote.ask < quote.bid) return null;
  const mid = (quote.bid + quote.ask) / 2;
  const pct = ((quote.ask - quote.bid) / mid) * 100;
  const nivel = pct <= 1 ? "ok" : pct <= 3 ? "medio" : "mal";
  const etiqueta = nivel === "ok" ? "líquido" : nivel === "medio" ? "liquidez media" : "poco líquido";
  return { abs: quote.ask - quote.bid, pct, nivel, etiqueta };
}

// Dólar implícito del bono: cociente entre su precio en pesos (ticker `O`) y en
// dólares (ticker `D`). Cada bono arroja uno distinto; el MEP de la planilla es
// sólo una referencia. Usa cotizaciones ya descargadas: no agrega pedidos.
function implicitFx(inst, quotes) {
  if (!quotes || !inst.tickerD || !inst.tickerO) return null;
  const d = quotes.get(inst.tickerD), o = quotes.get(inst.tickerO);
  if (!d || !o || !(d.last > 0) || !(o.last > 0)) return null;
  return o.last / d.last;
}

// Ficha técnica de BYMA del instrumento: prueba el ticker D y, si BYMA no lo conoce (DHSMD,
// GN48D, IRCPD, AFCOD…: la ficha existe solo con el O), el O. getBymaDetail cachea por símbolo.
async function bymaDetailDe(inst) {
  for (const s of new Set([inst.tickerD, inst.tickerO, inst.ticker].filter(Boolean))) {
    let d = null;
    try { d = await getBymaDetail(s); } catch {}
    if (d) return d;
  }
  return null;
}

// Respaldo cuando BYMA no tiene ficha para ningún ticker: data/montos_on.json (tools/montos_on.py)
// guarda el monto de la última ficha, del tablero de BYMA Educa o de la carga manual con su aviso.
let _montosOn = null;
function loadMontosOn() {
  if (!_montosOn) {
    _montosOn = cargarDato("montos_on.json").then((j) => j?.items || {}).catch(() => ({}));
  }
  return _montosOn;
}

// Trae monto de emisión, monto residual e ISIN desde la ficha técnica de BYMA (bajo demanda,
// sólo para el instrumento abierto) y completa los campos de "Términos y condiciones".
// Si BYMA no tiene ficha: monto de data/montos_on.json (con su origen entre paréntesis) e ISIN del CSV.
// Además calcula "Vol. Prom 30d × residual": volumen diario promedio de los últimos 30 días
// (histórico ya cacheado, compartido con el gráfico) × % residual, y su % del Monto Residual.
async function loadBymaTerms(inst) {
  const elEmision = document.getElementById("t-monto-emision");
  const elResidual = document.getElementById("t-monto-residual");
  const elIsin = document.getElementById("t-isin");
  const elVol30 = document.getElementById("t-vol30");
  const elFechaEmision = document.getElementById("t-fecha-emision"); // sólo existe si inst.emision no vino ya (bonos de la planilla)
  const sym = inst.tickerD || inst.ticker;
  // La moneda sale del ticker (los `D` son USD), no del campo `moneda` de BYMA:
  // así el formato es correcto aunque BYMA no responda.
  const unit = /D$/.test(sym || "") ? "USD" : "$";

  // El volumen sólo necesita el histórico (Rava), que es independiente de BYMA:
  // se resuelve y pinta apenas está listo, sin esperar a la ficha técnica.
  const volPromise = (async () => {
    let hist = null;
    try { hist = sym ? await getHistory(sym) : null; } catch {}
    if (!hist || !hist.length) return null;
    const last = new Date(hist[hist.length - 1].date + "T00:00:00");
    const cut = new Date(last); cut.setDate(cut.getDate() - 30);
    const cutISO = cut.toISOString().slice(0, 10);
    const win = hist.filter((d) => d.date > cutISO && d.v != null);
    if (!win.length) return null;
    const avg = win.reduce((s, d) => s + d.v, 0) / win.length;
    const vr = inst.valorResidual != null ? inst.valorResidual : 100;
    return avg * (vr / 100); // flotante diario promedio, ajustado por residual
  })();

  // Ambos pedidos arrancan en paralelo; cada uno pinta lo suyo apenas resuelve.
  const bymaPromise = bymaDetailDe(inst);

  // Dólar implícito: sale de cotizaciones ya cacheadas, se resuelve enseguida.
  const elFx = document.getElementById("t-implicito");
  if (elFx) {
    let fx = null;
    try { fx = implicitFx(inst, await loadQuotes()); } catch {}
    const mep = DB?.meta?.mep;
    const dif = (fx && mep) ? ((fx - mep) / mep) * 100 : null;
    elFx.innerHTML = fx == null ? "—"
      : `$ ${fmt(fx)}${dif != null ? ` <span class="muted" style="font-weight:500">(${dif >= 0 ? "+" : ""}${fmt(dif, 1)}% vs MEP)</span>` : ""}`;
  }

  const abs = await volPromise;
  if (elVol30) elVol30.textContent = abs != null ? `${unit} ${fmtInt(abs)}` : "—";

  // Ficha técnica de BYMA (puede fallar/demorar sin afectar lo de arriba).
  const detail = await bymaPromise;
  let monto = detail?.montoNominal ?? null, residual = detail?.montoResidual ?? null;
  let isin = detail?.codigoIsin || null, origen = "";
  if (monto == null) {
    const m = (await loadMontosOn())[inst.ticker];
    if (m?.vn != null) {
      monto = m.vn;
      residual = m.residual ?? null;
      origen = m.fuente === "manual" ? (m.url || "aviso de resultados")
        : m.fuente === "tablero" ? "BYMA Educa, emisión original"
        : `ficha BYMA al ${fmtDate(new Date(m.fecha + "T00:00:00"))}`;
    }
    isin = isin || m?.isin || null;
  }
  isin = isin || inst.isin || null;
  const nota = origen ? ` <span class="muted" style="font-weight:500">(${esc(origen)})</span>` : "";
  if (elEmision) elEmision.innerHTML = monto != null ? `${unit} ${fmtInt(monto)}${nota}` : "—";
  if (elResidual) elResidual.innerHTML = residual != null ? `${unit} ${fmtInt(residual)}${nota}` : "—";
  if (elIsin) elIsin.textContent = isin || "—";
  if (elFechaEmision) elFechaEmision.textContent = detail?.fechaEmision ? fmtDate(new Date(detail.fechaEmision + "T00:00:00")) : "—";
  // el % relativo al Monto Residual sólo se puede agregar si hay residual
  if (elVol30 && abs != null && residual) {
    elVol30.textContent = `${unit} ${fmtInt(abs)} (${fmt((abs / residual) * 100, 3)}%)`;
  }
}

// Documentación oficial de MAE (marketdata.mae.com.ar): resuelve el ticker contra su API,
// arma los dos links (cotización y ficha de emisión) y, si la ficha responde, pinta avisos
// de pago, resoluciones y documentos sin que el usuario tenga que salir de la app.
// Si MAE no tiene el ticker (o falla), la sección entera se oculta: no hay nada "roto" que mostrar.
async function loadMaeInfo(inst) {
  const wrap = document.getElementById("mae-wrap");
  const card = document.getElementById("mae-card");
  if (!card) return;
  const sym = inst.tickerD || inst.ticker;
  let info = null;
  try { info = sym ? await getMaeInfo(sym) : null; } catch {}
  // Un puñado de subsoberanos (ej. BA37D) tienen en la planilla un tickerD
  // "interno" que Club-FCI usa para sus propios cálculos pero que MAE no
  // reconoce -- el código real ahí es el tickerO (el nombre de la pestaña).
  // Si la primera búsqueda no encuentra nada, se reintenta con tickerO antes
  // de dar la sección por perdida.
  if (!info && inst.tickerO && inst.tickerO !== sym) {
    try { info = await getMaeInfo(inst.tickerO); } catch {}
  }
  if (!info) { if (wrap) wrap.style.display = "none"; return; }

  const avisos = (info.avisos || [])
    .slice().sort((a, b) => (b.fecha || "").localeCompare(a.fecha || ""))
    .slice(0, 6);
  const otros = [...(info.resoluciones || []), ...(info.documentos || [])].slice(0, 8);

  card.innerHTML = `
    ${info.emisor ? `<div class="muted" style="padding:11px 15px;border-bottom:1px solid var(--border)">${esc(info.emisor)}${info.estado ? ` · ${esc(info.estado)}` : ""}</div>` : ""}
    <div class="mae-links">
      <a class="byma-link" href="${esc(info.mercadoUrl)}" target="_blank" rel="noopener">Ver cotización en MAE ↗</a>
      <a class="byma-link" href="${esc(info.emisionUrl)}" target="_blank" rel="noopener">Ver ficha de emisión completa ↗</a>
    </div>
    ${avisos.length ? `
      <div class="mae-avisos">
        ${avisos.map((a) => `
          <div class="row">
            <a href="${esc(a.url)}" target="_blank" rel="noopener" title="${esc(a.titulo)}">${esc(a.titulo)}</a>
            <span class="fecha">${a.fecha ? fmtDate(new Date(a.fecha)) : ""}</span>
          </div>`).join("")}
      </div>` : `<div class="muted" style="padding:12px 15px">Sin avisos de pago publicados en MAE.</div>`}
    ${otros.length ? `
      <div class="mae-docs">
        ${otros.map((d) => `<a class="byma-link" href="${esc(d.url)}" target="_blank" rel="noopener" title="${esc(d.titulo)}">${esc(d.resolucion ? `Res. ${d.resolucion}` : d.titulo)}</a>`).join("")}
      </div>` : ""}`;
}

// El nombre del instrumento en la planilla trae pegado el sufijo de clase/
// serie (ej. "CRESUD C47", "RIZOBACTER ARG. S.10 CL.A") -- sirve para
// identificar la especie, pero como término de búsqueda de noticias ensucia
// bastante: se probó buscar con el nombre completo y "RIZOBACTER ARG. S.10
// CL.A" dio 0 resultados (nadie escribe esa frase en una nota), contra 100
// resultados usando sólo "RIZOBACTER ARG.". Se pela sacando tokens finales
// que tengan un dígito (C47, S.10) o sean abreviaturas cortas de clase/razón
// social (S.A., CL.A, C.B) -- no es perfecto para todos los +200 nombres,
// pero mejora la enorme mayoría sin arriesgar sacar de más (si no matchea
// nada raro, no toca ese token y para ahí).
function nombreEmpresa(nombre) {
  const words = String(nombre || "").trim().split(/\s+/);
  while (words.length > 1) {
    const last = words[words.length - 1];
    if (/\d/.test(last) || /^(S\.?A?\.?|CL\.?\w*\.?|C\.?\w?\.?)$/i.test(last)) words.pop();
    else break;
  }
  return words.join(" ").trim() || nombre;
}

// Últimas noticias del emisor en medios especializados (ver getNews en
// market.js): se busca por `emisor` si el instrumento lo trae (generado desde
// términos, ver terminos.js) o si no por `nombre`, limpiado con
// `nombreEmpresa()` -- la planilla no tiene un campo de emisor separado del
// nombre del instrumento. Sin resultados (o sin conexión) la sección se
// oculta, mismo criterio que la de MAE.
async function loadNewsInfo(inst) {
  const wrap = document.getElementById("news-wrap");
  const card = document.getElementById("news-card");
  if (!card) return;
  const query = inst.emisor || (inst.nombre ? nombreEmpresa(inst.nombre) : "");
  let items = [];
  try { items = query ? await getNews(query) : []; } catch {}
  if (!items.length) { if (wrap) wrap.style.display = "none"; return; }

  card.innerHTML = `
    <div class="mae-avisos">
      ${items.map((n) => `
        <div class="row">
          <a href="${esc(n.url)}" target="_blank" rel="noopener" title="${esc(n.titulo)}">${esc(n.titulo)}</a>
          <span class="fecha">${n.fuente ? esc(n.fuente) + " · " : ""}${n.fecha ? fmtDate(new Date(n.fecha)) : ""}</span>
        </div>`).join("")}
    </div>`;
}

function sortItems(items) {
  const { sortKey, sortDir } = listState;
  const col = COLS.find((c) => c.k === sortKey);
  const val = (x) => (col?.v ? col.v(x) : x[sortKey]);
  return [...items].sort((a, b) => {
    const va = val(a), vb = val(b);
    if (va == null) return 1; if (vb == null) return -1;
    if (typeof va === "string") return va.localeCompare(vb) * sortDir;
    return (va - vb) * sortDir;
  });
}

/* ---------------------- filtros por columna del listado ---------------------
   Cada columna con `fil` (ver COLS) suma un botón de embudo en el encabezado: el
   click en el título sigue ordenando, el embudo abre un panelito con las
   condiciones. Los filtros viven en listState.filtros (se conservan al cambiar de
   pestaña o volver de una ficha) y se muestran como chips en la barra, con "×".
   Un instrumento sin el dato (precio "—", sin calificación) queda afuera mientras
   haya un filtro sobre esa columna. Número y fecha son estrictos ("mayor a 8" no
   incluye 8); la nota es inclusiva y lo dice ("igual o superior a BBB-"), porque
   ahí el borde importa y "superior a BBB-" a secas se lee de las dos formas. */
const colVal = (c, x) => (c.v ? c.v(x) : x[c.k]);
const parseNum = (s) => {
  const t = String(s ?? "").trim().replace(/\s|%/g, "");
  if (!t) return null;
  // "1.234,5" (es-AR) o "1234.5": si hay coma, la coma es el decimal
  const n = Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t);
  return Number.isFinite(n) ? n : null;
};
const fechaISO = (iso) => { const [y, m, d] = iso.split("-").map(Number); return new Date(y, m - 1, d).getTime(); };
const fmtISO = (iso) => iso.split("-").reverse().join("/");
const catVal = (x, k) => x[k] || "—";

function filtroActivo(f) {
  return !!f && (f.min != null || f.max != null || (f.vals && f.vals.length));
}

function filtroPasa(c, f, x) {
  if (c.fil === "cat") return f.vals.includes(catVal(x, c.k));
  const v = colVal(c, x);
  if (v == null || Number.isNaN(v)) return false;
  if (c.fil === "num") return (f.min == null || v > f.min) && (f.max == null || v < f.max);
  if (c.fil === "fecha") return (f.min == null || v > fechaISO(f.min)) && (f.max == null || v < fechaISO(f.max));
  // nota: rango 0 = AAA. min = "igual o superior a" (rango <=), max = "igual o inferior a" (rango >=)
  return (f.min == null || v <= rankCalif(f.min)) && (f.max == null || v >= rankCalif(f.max));
}

function filtroTexto(c, f) {
  const n = (v) => `${fmt(v, Number.isInteger(v) ? 0 : 2)}${c.u || ""}`;
  if (c.fil === "cat") return `${c.t}: ${f.vals.join(", ")}`;
  if (c.fil === "num") {
    if (f.min != null && f.max != null) return `${c.t} entre ${n(f.min)} y ${n(f.max)}`;
    return f.min != null ? `${c.t} > ${n(f.min)}` : `${c.t} < ${n(f.max)}`;
  }
  if (c.fil === "fecha") {
    if (f.min && f.max) return `${c.t} entre ${fmtISO(f.min)} y ${fmtISO(f.max)}`;
    return f.min ? `${c.t} después del ${fmtISO(f.min)}` : `${c.t} antes del ${fmtISO(f.max)}`;
  }
  if (f.min && f.max) return `${c.t} de ${f.max} a ${f.min}`;
  return f.min ? `${c.t} ${f.min} o mejor` : `${c.t} ${f.max} o peor`;
}

function renderFiltroChips() {
  const el = document.getElementById("filt-chips");
  if (!el) return;
  const act = COLS.filter((c) => filtroActivo(listState.filtros[c.k]));
  el.innerHTML = act.map((c) => `
    <span class="chip filt-chip"><button class="fc-edit" data-k="${c.k}" title="Editar filtro">${esc(filtroTexto(c, listState.filtros[c.k]))}</button><button class="fc-x" data-k="${c.k}" aria-label="Quitar filtro">×</button></span>`).join("")
    + (act.length > 1 ? `<button class="fc-clear" id="fc-clear">Limpiar filtros</button>` : "");
  el.querySelectorAll(".fc-x").forEach((b) => b.addEventListener("click", () => {
    delete listState.filtros[b.dataset.k]; renderTable();
  }));
  el.querySelectorAll(".fc-edit").forEach((b) => b.addEventListener("click", (e) => {
    e.stopPropagation(); abrirFiltro(b.dataset.k, b);
  }));
  document.getElementById("fc-clear")?.addEventListener("click", () => { listState.filtros = {}; renderTable(); });
}

function cerrarFiltro() {
  document.getElementById("th-pop")?.remove();
  document.removeEventListener("mousedown", cerrarFueraFiltro, true);
  document.removeEventListener("keydown", escFiltro, true);
}
function cerrarFueraFiltro(e) {
  if (!e.target.closest("#th-pop, .th-filt, .fc-edit")) cerrarFiltro();
}
function escFiltro(e) { if (e.key === "Escape") cerrarFiltro(); }

function abrirFiltro(k, anchor) {
  const yaAbierto = document.getElementById("th-pop")?.dataset.k === k;
  cerrarFiltro();
  if (yaAbierto) return;   // segundo click en el mismo embudo: cierra
  const c = COLS.find((x) => x.k === k);
  const f = listState.filtros[k] || {};
  const u = c.u ? `<span class="u">${esc(c.u.trim())}</span>` : "";
  const numVal = (v) => (v == null ? "" : String(v).replace(".", ","));
  const opcNota = (sel) => `<option value="">—</option>` +
    ESCALA.map((n) => `<option ${n === sel ? "selected" : ""}>${n}</option>`).join("");
  let cuerpo;
  if (c.fil === "num") cuerpo = `
    <label>Mayor a <span class="in"><input data-f="min" inputmode="decimal" value="${numVal(f.min)}" placeholder="—">${u}</span></label>
    <label>Menor a <span class="in"><input data-f="max" inputmode="decimal" value="${numVal(f.max)}" placeholder="—">${u}</span></label>`;
  else if (c.fil === "fecha") cuerpo = `
    <label>Después del <input type="date" data-f="min" value="${f.min || ""}"></label>
    <label>Antes del <input type="date" data-f="max" value="${f.max || ""}"></label>`;
  else if (c.fil === "nota") cuerpo = `
    <label>Igual o superior a <select data-f="min">${opcNota(f.min)}</select></label>
    <label>Igual o inferior a <select data-f="max">${opcNota(f.max)}</select></label>
    <p class="muted">Escala de mejor a peor: AAA, AA+, AA, AA−, A+ … B−, CCC, D.</p>`;
  else {
    // cat: los valores que existen en la pestaña activa
    const enGrupo = DB.items.filter((i) => listState.grupo === "all" || i.grupo === listState.grupo);
    const vals = [...new Set(enGrupo.map((i) => catVal(i, k)))].sort((a, b) => (a === "—") - (b === "—") || a.localeCompare(b));
    cuerpo = vals.map((v) => `<label class="chk"><input type="checkbox" value="${esc(v)}" ${f.vals?.includes(v) ? "checked" : ""}> ${esc(v)}</label>`).join("");
  }

  const pop = document.createElement("div");
  pop.id = "th-pop";
  pop.className = "th-pop";
  pop.dataset.k = k;
  pop.innerHTML = `<div class="th-pop-t">Filtrar ${esc(c.t)}</div>
    <div class="th-pop-c">${cuerpo}</div>
    <p class="th-pop-err" hidden></p>
    <div class="th-pop-b"><button class="quitar">Quitar</button><button class="aplicar">Aplicar</button></div>`;
  document.body.appendChild(pop);

  const r = anchor.getBoundingClientRect();
  const w = pop.offsetWidth;
  pop.style.left = `${Math.max(8, Math.min(r.right - w, document.documentElement.clientWidth - w - 8)) + scrollX}px`;
  pop.style.top = `${r.bottom + 6 + scrollY}px`;

  const aplicar = () => {
    const get = (n) => pop.querySelector(`[data-f="${n}"]`)?.value || "";
    let nf;
    if (c.fil === "num") {
      const [mi, ma] = [get("min"), get("max")];
      nf = { min: parseNum(mi), max: parseNum(ma) };
      const err = (mi && nf.min == null) || (ma && nf.max == null) ? "Ingresá un número (ej. 8,5)."
        : nf.min != null && nf.max != null && nf.min >= nf.max ? "“Mayor a” tiene que ser menor que “Menor a”." : "";
      if (err) { const p = pop.querySelector(".th-pop-err"); p.textContent = err; p.hidden = false; return; }
    } else if (c.fil === "fecha" || c.fil === "nota") {
      nf = { min: get("min") || null, max: get("max") || null };
      // nota: "superior a" es el piso y "inferior a" el techo -> el piso no puede ser mejor que el techo
      const malo = nf.min && nf.max && (c.fil === "fecha" ? nf.min >= nf.max : rankCalif(nf.min) < rankCalif(nf.max));
      if (malo) {
        const p = pop.querySelector(".th-pop-err");
        p.textContent = c.fil === "fecha" ? "“Después del” tiene que ser anterior a “Antes del”." : "No queda ninguna nota: “superior a” es el piso (ej. BBB−) y “inferior a” el techo (ej. A+).";
        p.hidden = false; return;
      }
    } else {
      nf = { vals: [...pop.querySelectorAll("input[type=checkbox]:checked")].map((i) => i.value) };
    }
    if (filtroActivo(nf)) listState.filtros[k] = nf; else delete listState.filtros[k];
    cerrarFiltro();
    renderTable();
  };
  pop.querySelector(".aplicar").addEventListener("click", aplicar);
  pop.querySelector(".quitar").addEventListener("click", () => { delete listState.filtros[k]; cerrarFiltro(); renderTable(); });
  pop.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); aplicar(); } });
  pop.querySelector("input, select")?.focus();
  document.addEventListener("mousedown", cerrarFueraFiltro, true);
  document.addEventListener("keydown", escFiltro, true);
}

const ICONO_FILTRO = `<svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true"><path d="M1.5 2.5h13l-5 6v5l-3-1.5v-3.5z" fill="currentColor"/></svg>`;

function renderList() {
  renderTopbar("list");
  // Shell estático: el toolbar (con el input) se construye UNA sola vez.
  // Al filtrar/ordenar sólo repintamos #tbl, así el <input> nunca se recrea
  // y el cursor mantiene su posición (corrige el texto que se escribía al revés).
  app.innerHTML = `
    ${tabsInstrumentos("vigentes")}
    <div class="grupo-tabs" id="grupo-tabs">
      ${GRUPOS.map((g) => {
        const n = DB.items.filter((i) => g.k === "all" || i.grupo === g.k).length;
        return `<button data-grupo="${g.k}" class="${g.k === listState.grupo ? "active" : ""}">
          ${esc(g.t)}<span class="n">${n}</span></button>`;
      }).join("")}
    </div>
    <div id="sob-curva"></div>
    <div class="toolbar">
      <div class="search">🔎<input id="q" placeholder="Buscar por ticker o emisor…" value="${esc(listState.q)}"></div>
      <select class="sel" id="cat"></select>
      <span class="chip" id="count"></span>
    </div>
    <div class="filt-chips" id="filt-chips"></div>
    <div class="card table-wrap" id="tbl"></div>
    ${PIE.instrumentos()}`;

  cargarLogos();
  document.getElementById("q").addEventListener("input", (e) => { listState.q = e.target.value; renderTable(); });
  document.getElementById("cat").addEventListener("change", (e) => { listState.cat = e.target.value; renderTable(); });
  document.querySelectorAll("#grupo-tabs button").forEach((b) => b.addEventListener("click", () => {
    listState.grupo = b.dataset.grupo;
    listState.cat = "all";   // el filtro de categoría depende de la pestaña
    document.querySelectorAll("#grupo-tabs button").forEach((x) => x.classList.toggle("active", x === b));
    renderCatSelect();
    renderTable();
    renderSobCurva();
  }));
  renderCatSelect();
  renderTable();
  renderSobCurva();
  // cotización en vivo (async): el listado se pinta ya con la planilla y se repinta al llegar
  ensureLivePrices().then(() => { if (document.getElementById("tbl") && DB) { renderTable(); renderSobCurva(); } });
}

// Curva soberana: Bonares y Globales (Tesoro), BOPREAL (BCRA) y Subsoberanos (provincias y CABA), cada uno con su
// curva (js/soberanos.js), sólo en la pestaña de soberanos. No tienen TIR hasta
// que llega el precio vivo: mientras tanto queda vacía y se pinta en el
// repintado de ensureLivePrices().
function renderSobCurva() {
  const el = document.getElementById("sob-curva");
  if (el) el.innerHTML = listState.grupo === "sob" ? curvaSoberanosHTML(DB.items) : "";
}

// El desplegable de categorías muestra sólo las que existen en la pestaña activa.
function renderCatSelect() {
  const sel = document.getElementById("cat");
  if (!sel) return;
  const enGrupo = DB.items.filter((i) => listState.grupo === "all" || i.grupo === listState.grupo);
  const cats = ["all", ...new Set(enGrupo.map((i) => i.categoria).filter(Boolean))];
  sel.innerHTML = cats.map((c) =>
    `<option value="${esc(c)}" ${c === listState.cat ? "selected" : ""}>${c === "all" ? "Todas las categorías" : esc(c)}</option>`).join("");
}

// Trae precios en vivo de data912 y los adjunta a cada instrumento (por su ticker USD).
// OJO: nunca hay que caer al ticker `O` (pesos) cuando el instrumento SÍ tiene un
// ticker `D` propio -- si data912 no tiene cotización del `D` en ese momento, el
// precio queda sin dato ("—"), no se sustituye por el precio en pesos sin convertir
// (eso mostraba, por ej., $137.000 para YMCRO como si fuera un precio en dólares).
// El fallback a `ticker`/`tickerO` sólo aplica cuando el instrumento NO tiene un
// ticker D separado (bonos recién emitidos que todavía cotizan bajo un único
// ticker, o dólar-linked generados -- ver instrumentosGenerados en data.js, cuyo
// propio `tickerD` YA es el ticker que cotiza, en pesos por diseño).
function liveQuoteFor(inst, quotes) {
  if (!quotes) return null;
  const q = quotes.get(inst.tickerD) || (!inst.tickerD ? (quotes.get(inst.ticker) || quotes.get(inst.tickerO)) : null);
  return q && q.last > 0 ? q : null;
}

// Las métricas usan SIEMPRE el precio vivo (pedido de Fabricio, 2026-09-25); el precio de
// referencia del CSV (precio_ref) queda sólo de respaldo si no hay cotización.
async function enrichLivePrices() {
  try { LIVE = await loadQuotes(); } catch { return; }
  for (const it of DB.items) {
    const q = liveQuoteFor(it, LIVE);
    it.livePx = q ? q.last : null;
    it.livePct = q ? q.pct : null;
    it.liveTipo = q ? q.tipo : null;           // operado | punta media | cierre anterior | solo punta …
    // sin cotización quedan las métricas al precio de referencia del CSV (data.js): avisarlo
    it.tirNota = q ? "" : (it.tir != null ? "Sin cotización en vivo: calculada con el precio de referencia del CSV" : "");

    // Con una sola punta y sin operaciones no hay precio de mercado: se muestra la punta en la
    // columna Precio (marcada) pero no se calcula nada con ella (CO26D daba TIR −98%).
    if (q && q.soloPunta) {
      it.tir = it.paridad = it.modDuration = null;
      it.tirNota = `Sin operaciones hoy (${q.tipo}): no hay precio para calcular la TIR`;
      continue;
    }

    // TIR, paridad y Mod. Duration EXACTAS al precio vivo, con el flujo propio de cada
    // instrumento (mismo cálculo que el detalle, `pintarDetalle`). Dólar-linked: cotiza en
    // pesos con nominal en USD, se divide por el A3500.
    if (it.generado && it.livePx != null) {
      try {
        const cf = cashflowApp(it.generado);
        const accrued = accruedInterest(cf);
        const vt = valorTecnico(it, accrued);
        let dirty = it.livePx;
        if (it.dolarLinked) {
          const fx = await getA3500().catch(() => null);
          dirty = (fx && fx.valor > 0) ? dirty / fx.valor : null;
        }
        if (dirty != null) {
          it.tir = yieldFromPrice(cf.flows, dirty);
          it.paridad = vt ? (dirty / vt) * 100 : null;
          it.modDuration = it.tir != null ? modifiedDuration(cf.flows, it.tir) : null;
        }
      } catch { /* si el flujo no se puede construir, se queda en "—" como antes */ }
    }
    if (it.tir != null && Math.abs(it.tir) > 1000) { it.tir = null; it.tirNota = "TIR anualizada sin sentido (más de 1000%)"; }
    tirCercaDelVto(it);
  }
}

// A pocos días del vencimiento la TIR anualizada no significa nada: unos centavos de diferencia
// en el precio la llevan a +60% o −40% (OTS5D, HJCFD, BGC4D…). En el listado, sectores y
// calificaciones va "—" con la explicación en el tooltip; la ficha del bono la sigue mostrando.
// Días al vencimiento por debajo de los cuales no se muestra TIR: CFG.mercado.diasTirMin (js/config.js)
function tirCercaDelVto(it) {
  if (it.tir != null && it.diasVto != null && it.diasVto <= CFG.mercado.diasTirMin) {
    it.tir = null;
    it.modDuration = null;
    it.tirNota = `Vence en ${it.diasVto} días: la TIR anualizada no es significativa (ver la ficha)`;
  }
}

// Una sola pasada por sesión (loadQuotes ya cachea las cotizaciones). La esperan las
// vistas que muestran TIR/paridad/duration de muchos bonos: portafolio, sectores, emisores.
let _liveReady = null;
function ensureLivePrices() { return (_liveReady ||= enrichLivePrices()); }

// Logo en miniatura de la empresa en el listado. data/marcas.json y emisores.json cargan
// en paralelo la primera vez; cuando llegan se repinta la tabla (mientras tanto, hueco).
let LOGOS = null;
function cargarLogos() {
  if (LOGOS) return;
  LOGOS = { listo: false, doc: null, marcas: null, cache: new Map() };
  Promise.all([loadEmisores().catch(() => null), loadMarcas()]).then(([doc, marcas]) => {
    LOGOS.doc = doc; LOGOS.marcas = marcas; LOGOS.listo = true;
    if (document.getElementById("tbl")) renderTable();
  });
}
function logoMini(x) {
  if (!LOGOS || !LOGOS.listo || !LOGOS.marcas) return '<span class="lg-mini vacio"></span>';
  let h = LOGOS.cache.get(x.ticker);
  if (h === undefined) {
    const em = marcaDeInstrumento(LOGOS.doc, LOGOS.marcas, x);
    const m = em && LOGOS.marcas.emisores?.[em.id];
    h = m && m.logo
      ? `<span class="lg-mini${m.fondo === "oscuro" ? " oscuro" : ""}" title="${esc(em.nombre)}"><img src="${esc(m.logo)}" alt="" loading="lazy"></span>`
      : '<span class="lg-mini vacio"></span>';
    LOGOS.cache.set(x.ticker, h);
  }
  return h;
}

// Repinta sólo la tabla y el contador (no toca el toolbar/input).
function renderTable() {
  const filtered = DB.items.filter((i) => {
    if (listState.grupo !== "all" && i.grupo !== listState.grupo) return false;
    if (listState.cat !== "all" && i.categoria !== listState.cat) return false;
    if (listState.q) {
      const q = listState.q.toLowerCase();
      if (!(i.nombre.toLowerCase().includes(q) || i.ticker.toLowerCase().includes(q) ||
            i.tickerD.toLowerCase().includes(q) || i.tickerO.toLowerCase().includes(q))) return false;
    }
    return COLS.every((c) => !filtroActivo(listState.filtros[c.k]) || filtroPasa(c, listState.filtros[c.k], i));
  });
  const sorted = sortItems(filtered);

  const head = COLS.map((c) => {
    const arrow = listState.sortKey === c.k ? `<span class="arrow">${listState.sortDir < 0 ? "▼" : "▲"}</span>` : "";
    const filt = c.fil ? `<button class="th-filt ${filtroActivo(listState.filtros[c.k]) ? "on" : ""}" data-filt="${c.k}" title="Filtrar ${esc(c.t)}" aria-label="Filtrar ${esc(c.t)}">${ICONO_FILTRO}</button>` : "";
    return `<th class="${c.l ? "l" : ""}" data-sort="${c.k}">${c.th || c.t} ${arrow}${filt}</th>`;
  }).join("");

  const rows = sorted.map((x) => `
    <tr data-ticker="${esc(x.ticker)}">
      <td class="l"><div class="fila-inst">${logoMini(x)}<div class="fi-txt">
        <div class="tk">${esc(x.tickerD || x.ticker)} <span class="muted" style="font-weight:500">/ ${esc(x.tickerO)}</span></div>
        <div class="nm">${esc(x.nombre)}</div>
      </div></div></td>
      ${COLS.slice(1).map((c) => `<td>${c.f(x)}</td>`).join("")}
    </tr>`).join("");

  const countEl = document.getElementById("count");
  if (countEl) countEl.textContent = `${filtered.length} instrumentos`;
  renderFiltroChips();

  const tbl = document.getElementById("tbl");
  if (!tbl) return;
  tbl.innerHTML = `<table class="lista">
      <thead><tr>${head}</tr></thead>
      <tbody>${rows || `<tr><td colspan="${COLS.length}" class="empty">Sin resultados</td></tr>`}</tbody>
    </table>`;

  tbl.querySelectorAll(".th-filt").forEach((b) => b.addEventListener("click", (e) => {
    e.stopPropagation();   // el click en el embudo no ordena
    abrirFiltro(b.dataset.filt, b);
  }));
  tbl.querySelectorAll("thead th").forEach((th) => th.addEventListener("click", () => {
    const k = th.dataset.sort;
    if (listState.sortKey === k) listState.sortDir *= -1;
    else { listState.sortKey = k; listState.sortDir = typeof DB.items[0][k] === "string" ? 1 : -1; }
    renderTable();
  }));
  tbl.querySelectorAll("tbody tr[data-ticker]").forEach((tr) =>
    tr.addEventListener("click", () => { location.hash = `#/bond/${tr.dataset.ticker}`; }));
}


// Pie "Cómo se calcula" de cada pantalla (ver js/metodologia.js).
const PIE = {
  instrumentos: () => pieMetodo("instrumentos", [
    "<b>Precio:</b> el último operado del día en data912 (BYMA si data912 no lo trae); si no operó, el punto medio entre compra y venta, marcado con *. Sin cotización, el de referencia de las planillas. Dólar-linked: precio en pesos ÷ A3500.",
    "<b>TIR:</b> la tasa anual que iguala el valor presente de los flujos futuros (cronograma por cada 100 de VN) con el precio dirty, contando días desde la liquidación T+1 (act/365). A 15 días o menos del vencimiento va “—”: la TIR anualizada ya no significa nada.",
    "<b>Paridad</b> = precio dirty ÷ (valor residual + interés corrido) × 100. <b>M. Dur.</b> = duration de Macaulay ÷ (1 + TIR): cuánto cae el precio, en %, por cada punto que sube la TIR.",
    "<b>Calif.:</b> nota de la clase en FIX; si FIX no la califica por separado, la del emisor en FIX, o en Moody's Local si FIX no lo califica.",
  ], `${F.data912}, ${F.bymaPizarra}, ${F.bcra}, ${F.fix}, ${F.moodys}; cronogramas de los prospectos y avisos de pago (${F.mae})`),
  ficha: () => pieMetodo("ficha", [
    "<b>Métricas:</b> al precio vivo (data912), con el flujo de este bono: TIR (act/365, desde la liquidación T+1), paridad = dirty ÷ valor técnico, valor técnico = residual + interés corrido, current yield = cupón × residual ÷ precio limpio, Mod. Duration = Macaulay ÷ (1 + TIR).",
    "<b>Flujo de fondos:</b> pagos por cada 100 de VN original según el cronograma; el valor actual de cada uno se descuenta a la TIR del precio vivo y su suma da el precio dirty.",
    "<b>Escenarios de salida:</b> comprás hoy, cobrás cupones y capital hasta una fecha (elección, ballotage u otra) y vendés a la TIR que elijas; el equilibrio es la TIR de salida a la que no ganás ni perdés. <a href=\"#/metodologia?escenarios\">Paso a paso →</a>",
    "<b>Simulador y sensibilidad:</b> recalculan con el precio o la TIR que elijas (precio = valor presente de los flujos a esa TIR). Las comisiones achican los cobros y encarecen la compra.",
    "<b>Monto de emisión, residual e ISIN:</b> ficha técnica de BYMA (con el ticker en dólares o, si BYMA no lo tiene, el de pesos); si BYMA no tiene ficha, el monto del tablero de BYMA Educa o del aviso de resultados (indicado entre paréntesis) y el ISIN del cronograma. <b>Aforo (caución):</b> % del valor del bono que BYMA acepta como garantía, de su lista de especies aceptadas en garantía; si no figura, no está admitido. <b>FCI con más tenencia:</b> valuación de cada fondo (cartera CNV) ÷ precio actual: es una estimación.",
  ], `${F.data912}, ${F.iol} y ${F.rava} (histórico), ${F.bymaFicha}, ${F.bymaGarantias}, ${F.mae}, ${F.cnvFci}, ${F.gnews}, ${F.fix}, ${F.moodys}`),
  premium: () => pieMetodo("premium", [
    "<b>Valor técnico, paridad y TIR históricos:</b> reconstruidos para cada rueda del histórico con el cronograma del bono (días contados desde esa fecha).",
    "<b>Ratio de paridades:</b> la misma sección de la ficha: paridad de este bono ÷ paridad del otro (o diferencia de TIR) rueda por rueda, en la especie que más opera; media y desvío del período, vuelta a la media y qué pasó las otras veces que se fue a ±2 desvíos. <a href=\"#/metodologia?ratio\">Paso a paso →</a>",
  ], `${F.iol} y ${F.rava} (histórico), ${F.data912}`),
  portafolio: () => pieMetodo("portafolio", [
    "Sin sesión, tus tenencias se guardan solo en este navegador; si ingresaste, en tu cuenta.",
    "<b>Ventas</b> (totales o parciales, en el panel de cada especie): el costo de lo vendido sale por <b>PPC</b> (promedio) o <b>PEPS</b> (primero las compras más viejas), a elección con el botón de arriba. <b>Resultado realizado</b> = venta neta − costo + cupones y amortizaciones cobrados sobre lo vendido. Los gastos del bróker (opcionales, en %, USD o pesos al MEP del día) suman al costo de la compra y restan de la venta.",
    "<b>Registro de cada especie:</b> además de compras y ventas, una fila por cada <b>cupón o amortización</b> cobrado, sobre los nominales que tenías ese día (según el cronograma del bono; la compra de ese mismo día no lo cobra, la venta sí). Esos cobros ya están dentro del resultado de la venta o del no realizado. Al pie, toda la plata de la especie: pagado en compras, cobrado en ventas y en cupones, valor hoy de lo que queda y <b>resultado total</b> (= realizado + no realizado, % sobre lo pagado, con la TIR de toda la historia).",
    "<b>Valor de mercado</b> = precio dirty vivo × nominales ÷ 100. <b>PnL precio</b> = valor de mercado − costo de las compras con precio; <b>cobrado</b> = cupones y amortizaciones desde cada compra; <b>resultado total</b> = PnL precio + cobrado (entre paréntesis, % sobre el costo). <b>TIR (histórica)</b> = tasa anual de toda la historia de la especie: compras (con gastos), ventas netas, cupones y amortizaciones cobrados y lo que queda vendido hoy al precio actual (XIRR, días corridos / 365; con menos de 30 días desde la primera compra no se muestra). Incluye lo que ya vendiste, así que una especie que volviste a comprar no arranca de cero.",
    "<b>Portafolio como una sola ON:</b> se suman los flujos de todas las tenencias y se calculan TIR, duration, convexidad, DV01 (valor × MD ÷ 10.000) y paridad como si fueran un único bono cuyo precio es el valor de mercado.",
    "<b>TIR actual</b> y <b>paridad</b>: las de cada especie al precio de hoy, iguales al listado." + (sesion() ? ` Entre paréntesis, su posición contra el promedio de las últimas ${MEDIA_RUEDAS} ruedas con cierre (paridad cara = sobre su promedio, barata = bajo su promedio), con la misma serie de Baratas vs su media.` : ""),
    ...(sesion() ? ["<b>Oportunidades de rotación:</b> cada tenencia contra los bonos parecidos de Rotación y todas las ON de su emisor, por el ratio de paridades contra su último año; se listan los pares en que la tuya está cara por 1 desvío o más."] : []),
  ], `${F.data912} (precios), ${sesion() ? `${F.iol} y ${F.rava} (histórico), ` : ""}cronogramas de cada bono`),
};

/* =============================== DETALLE ================================== */
async function renderDetail(ticker, params = new URLSearchParams()) {
  renderTopbar(null);
  paymentsForChart = []; vtForChart = null; flowsForChart = null; freqForChart = null; repaintChart = null; // limpiar marcas del bono anterior
  const inst = findInstrument(ticker, DB.items);
  if (!inst) { app.innerHTML = `<div class="empty"><h3>No encontrado</h3><a class="back" href="#/">← Volver</a></div>`; return; }

  const clean = cleanPrice(inst);
  app.innerHTML = `
    <a class="back" href="#/">← Volver a instrumentos</a>
    <div class="detail-head">
      <div class="detail-title">
        <h1>${esc(inst.nombre)}</h1>
        <div class="subtitle">
          <span class="tk">${esc(inst.tickerD || "")}</span>${inst.tickerO ? `<span class="muted">·</span><span>${esc(inst.tickerO)} (pesos)</span>` : ""}
          ${leyTag(inst.ley)} ${structTag(inst.amortTipo)}
          ${inst.calif ? `<span class="tag rating ${nvNota(inst.calif)}">${esc(inst.calif)}</span>` : ""}
          ${bymaLink(inst)}
          ${sesion() ? `<a class="byma-link" href="#/bond/${esc(inst.ticker)}/premium">Análisis premium ↗</a>` : ""}
        </div>
      </div>
      <div class="spacer"></div>
      <div class="price-box">
        <div class="px" id="px-main">${fmt(clean)}</div>
        <div class="lbl" id="px-lbl">Precio (cargando…)</div>
      </div>
      <button class="btn" id="add-port">+ Agregar al portafolio</button>
    </div>

    <div class="metrics">
      <div class="metric"><div class="k" id="m-tir-k">TIR (USD)</div><div class="v ${inst.tir >= 0 ? "pos" : "neg"}" id="m-tir">${fmtPct(inst.tir)}</div></div>
      <div class="metric"><div class="k">Paridad</div><div class="v" id="m-paridad">${fmt(inst.paridad)}</div></div>
      ${metric("Cupón anual", fmtPct(inst.renta, 3))}
      <div class="metric"><div class="k">Mod. Duration</div><div class="v" id="m-mdur">${fmt(inst.modDuration, 2)}</div></div>
      ${metric("Valor Residual", fmtPct(inst.valorResidual, 2))}
      <div class="metric"><div class="k">Interés Corrido</div><div class="v" id="m-corrido">…</div></div>
      <div class="metric"><div class="k">Valor Técnico</div><div class="v" id="m-vt">…</div></div>
      <div class="metric"><div class="k">Current Yield</div><div class="v" id="m-cy">${fmtPct(inst.currentYield, 2)}</div></div>
      ${metric("Vencimiento", fmtDate(inst.vto), null, true)}
      ${metric("Próximo cupón", fmtDate(inst.proxCupon), null, true)}
      ${metric("Días al vto.", fmtInt(inst.diasVto), null, true)}
      ${metric("Días al próx. cupón", fmtInt(inst.diasCupon), null, true)}
      ${metric("Lámina Mínima", laminaTxt(inst), null, true)}
    </div>

    <div class="chart-head">
      <div class="section-title" style="margin:0">Mercado · cotización y gráfico</div>
      <div class="seg" id="chart-toggle">
        ${inst.tickerD ? `<button data-sym="${esc(inst.tickerD)}" class="active">USD (MEP)</button>` : ""}
        ${inst.tickerO ? `<button data-sym="${esc(inst.tickerO)}">Pesos</button>` : ""}
      </div>
    </div>
    <div class="card chart-card"><div id="tv-chart"></div></div>
    <div class="muted" style="font-size:11.5px;margin:8px 2px 0">
      Cotización en vivo: data912. Histórico de precios: IOL, con Rava de respaldo (vía función serverless). Si una fuente no tiene el ticker, la serie se construye con el cierre de cada día.
    </div>

    <div class="grid-2">
      <div>
        <div class="section-title">Flujo de fondos · próximos pagos</div>
        <div class="card table-wrap" id="cf-card">
          <div class="loader"><div class="spin"></div> Cargando flujo de fondos…</div>
        </div>
      </div>
      <div>
        <div class="section-title">Términos y condiciones</div>
        <div class="terms">
          ${term("Ticker USD (MEP/Cable)", inst.tickerD || "—")}
          ${term("Ticker pesos", inst.tickerO || "—")}
          ${inst.emision ? term("Fecha de Emisión", fmtDate(new Date(inst.emision + "T00:00:00"))) : termId("Fecha de Emisión", "t-fecha-emision", "cargando…")}
          ${term("Tasa de cupón", fmtPct(inst.renta, 3))}
          ${term("Pagos por año", inst.freq ?? "—")}
          ${term("Estructura", inst.amortTipo || "—")}
          ${term("Valor residual", fmtPct(inst.valorResidual, 2))}
          ${term("Ley", inst.ley || "—")}
          ${term("Liquidación", inst.dolar || "—")}
          ${term("Lámina mínima", laminaTxt(inst))}
          ${termHtml("Aforo (caución)", aforoHTML(inst))}
          ${term("Calificación", inst.calif || "—")}
          ${term("Precio en pesos", inst.precioPesos != null ? "$" + fmt(inst.precioPesos) : "—")}
          ${termId("Monto de Emisión", "t-monto-emision", "cargando…")}
          ${termId("Monto Residual", "t-monto-residual", "cargando…")}
          ${termId("Código ISIN", "t-isin", "cargando…")}
          ${termId("Vol. Prom 30d × residual", "t-vol30", "cargando…")}
          ${termId("Dólar implícito", "t-implicito", "cargando…")}
        </div>
      </div>
    </div>

    <div class="section-title">Simulador de precio y compra</div>
    <div class="card sim sim-wide" id="sim">
      <div class="loader"><div class="spin"></div> Cargando flujos…</div>
    </div>

    <div class="section-title">Escenarios de salida · ¿cuánto puede subir la TIR antes de perder plata?</div>
    <div class="card esc" id="esc"></div>

    <div class="section-title">Sensibilidad de precio</div>
    <div class="card" id="sens"></div>

    <div id="mae-wrap">
      <div class="section-title">Documentación oficial · MAE</div>
      <div class="card" id="mae-card">
        <div class="loader"><div class="spin"></div> Buscando en MAE…</div>
      </div>
    </div>

    <div id="news-wrap">
      <div class="section-title">Noticias del emisor</div>
      <div class="card" id="news-card">
        <div class="loader"><div class="spin"></div> Buscando noticias…</div>
      </div>
    </div>
    ${PIE.ficha()}`;

  document.getElementById("add-port").addEventListener("click", async () => {
    // Precio dirty que calculó pintarDetalle. NO se lee #px-main: mientras carga muestra el
    // precio limpio estimado (o "—" en los generados), y la compra quedaba con ese valor o sin
    // precio. La compra se guarda en el acto (así ya figura si se va enseguida al portafolio) y,
    // si el detalle todavía no terminó, el precio se completa con la cotización en vivo.
    const lot = { fecha: todayISO(), precio: inst.dirtyActual ?? null, nominales: nominalesPorDefecto(inst) };
    const p = loadPortfolio();
    (p[inst.ticker] = p[inst.ticker] || []).push(lot);
    savePortfolio(p);
    toast(`Compra agregada · editá fecha/precio/cantidad en Mi Portafolio`);
    if (lot.precio == null && !inst.dolarLinked) {
      let px = null;
      try { px = liveQuoteFor(inst, await loadQuotes())?.last ?? null; } catch {}
      if (px == null) return;
      const pp = loadPortfolio();
      const l = (pp[inst.ticker] || []).find((x) => x.fecha === lot.fecha && x.precio == null && x.nominales === lot.nominales);
      if (l) {
        l.precio = px; savePortfolio(pp);
        if (location.hash.startsWith("#/portafolio")) renderPortfolio(); // ya se fue al portafolio
      }
    }
  });

  renderChart(inst);
  loadBymaTerms(inst); // independiente del flujo de fondos: no bloquea el resto de la página
  loadMaeInfo(inst);   // ídem: avisos de pago y documentos de MAE, bajo demanda
  loadNewsInfo(inst);  // ídem: noticias del emisor, bajo demanda
  addEmisorLink(inst); // ídem: link al panel del emisor si FIX lo califica
  addMarcaHero(inst); // ídem: logo + foto del emisor arriba del título
  addGobierno(inst); // ídem: grupo, accionistas y directorio del emisor
  addFciTenencias(inst); // ídem: FCI que tienen la ON y % de la emisión

  // flujo de fondos + simulador (async)
  const cfCard = document.getElementById("cf-card");
  const simCard = document.getElementById("sim");
  const pxMain = document.getElementById("px-main");
  const pxLbl = document.getElementById("px-lbl");
  // El flujo sale de los términos del instrumento (datos/flujos.csv -> universo.json).
  try {
    const cf = cashflowApp(inst.generado);
    await pintarDetalle(inst, cf, cfCard, simCard, pxMain, pxLbl);
  } catch (e) {
    cfCard.innerHTML = `<div class="empty">No se pudo construir el flujo.<br><span class="muted">${esc(e.message)}</span></div>`;
    simCard.innerHTML = `<div class="empty muted" style="padding:24px">Simulador no disponible</div>`;
    if (pxLbl) pxLbl.textContent = "Precio limpio estimado (USD c/100 VN)";
  }
}

// Pinta todo lo que depende del flujo de fondos: métricas, gráfico, simulador y
// sensibilidad. Sirve igual para un bono de la planilla o uno calculado por nosotros.
async function pintarDetalle(inst, cf, cfCard, simCard, pxMain, pxLbl) {
  {
    // interés corrido devengado dentro del período de cupón vigente
    const accrued = accruedInterest(cf);
    const vt = valorTecnico(inst, accrued); // residual + corrido
    // pagos (cupón y/o amortización) con monto, y el Valor Técnico, para marcarlos en el gráfico
    paymentsForChart = cf.flows
      .filter((f) => f.fecha && ((f.interes || 0) > 0 || (f.amort || 0) > 0))
      .map((f) => ({
        date: isoLocal(f.fecha),
        interes: f.interes || 0,
        amort: f.amort || 0,
        // monto pagado ese día = interés + amortización (el "flujo" del sheet es 0 en cupones pasados)
        total: (f.interes || 0) + (f.amort || 0),
      }));
    vtForChart = vt;
    flowsForChart = cf.flows;
    freqForChart = inst.freq;
    if (repaintChart) repaintChart();
    // Valores de planilla intactos (inst.tir/paridad ya pueden venir ajustados al precio
    // vivo por enrichLivePrices): son el ancla de la calibración, no el precio a mostrar.
    const tirPlan = inst.generado ? null : inst.tirPlanilla;
    const parPlan = inst.generado ? null : inst.paridadPlanilla;
    const sheetDirty = cf.dirtyPrice != null ? cf.dirtyPrice
      : (parPlan != null ? (parPlan * vt) / 100 : null);

    // Calibración: anclamos a la TIR de la planilla evaluada al precio de la planilla.
    // Así la TIR mostrada = TIR planilla + (cambio de TIR por el precio vivo), evitando
    // los valores absurdos de la TIR anualizada cruda en bonos a pocos días del vencimiento.
    const baseTir = sheetDirty != null ? yieldFromPrice(cf.flows, sheetDirty) : null;
    const offset = (tirPlan != null && baseTir != null) ? tirPlan - baseTir : 0;
    const tirAt = (px) => { const y = yieldFromPrice(cf.flows, px); return y != null ? y + offset : tirPlan; };

    // Precio vivo (data912, BYMA de respaldo) para TODAS las métricas; la planilla
    // sólo si no hay cotización (ver claude.md, 2026-09-25).
    let live = null;
    try { live = liveQuoteFor(inst, await loadQuotes()); } catch {}
    // Una sola punta sin operaciones no es un precio de mercado: se usa el de referencia.
    const liveUtil = live && !live.soloPunta ? live : null;
    let dirtyActual = liveUtil ? liveUtil.last : sheetDirty, fx = null;
    // Los dólar-linked cotizan en PESOS pero su nominal es en dólares: hay que
    // pasarlos a dólares con el A3500 antes de calcular paridad, TIR y duration.
    if (inst.dolarLinked && dirtyActual != null) {
      try { fx = await getA3500(); } catch {}
      if (fx && fx.valor > 0) dirtyActual = dirtyActual / fx.valor;
      else dirtyActual = null;   // sin TC no se puede comparar contra un nominal en USD
    }

    // métricas recalculadas con el precio elegido
    const tirShown = dirtyActual != null ? tirAt(dirtyActual) : inst.tir;
    const tirEl = document.getElementById("m-tir");
    const parEl = document.getElementById("m-paridad");
    if (tirEl) { tirEl.textContent = fmtPct(tirShown); tirEl.className = `v ${tirShown >= 0 ? "pos" : "neg"}`; }
    if (parEl) parEl.textContent = (vt && dirtyActual != null) ? fmt((dirtyActual / vt) * 100) : fmt(inst.paridad);

    inst.dirtyActual = dirtyActual; // lo usa "+ Agregar al portafolio"
    if (pxMain && dirtyActual != null) pxMain.textContent = fmt(dirtyActual);
    if (pxLbl) {
      pxLbl.textContent = inst.dolarLinked && fx
        ? `USD c/100 VN · convertido al A3500 ($${fmtInt(fx.valor)} del ${fx.fecha})`
        : liveUtil ? (liveUtil.tipo && liveUtil.tipo !== "operado" ? `Precio dirty · ${liveUtil.tipo} (sin operaciones hoy)` : `Precio dirty · en vivo`)
        : live ? `Precio dirty · referencia (en pantalla hay ${live.tipo}: ${fmt(live.last)})` : `Precio dirty · referencia (sin cotización en vivo)`;
    }
    const cyEl = document.getElementById("m-cy");
    if (cyEl && dirtyActual != null) {
      const cy = simulatePrice(inst, cf.flows, dirtyActual, accrued).currentYield;
      if (cy != null) cyEl.textContent = fmtPct(cy, 2);
    }
    const vtEl = document.getElementById("m-vt");
    if (vtEl) vtEl.textContent = fmt(vt);
    const corridoEl = document.getElementById("m-corrido");
    if (corridoEl) corridoEl.textContent = fmt(accrued); // mismo valor ya usado para el Valor Técnico
    // Mod. Duration recalculada con el flujo real a la TIR mostrada (más precisa
    // que derivarla de la Macaulay de la planilla).
    const mdurEl = document.getElementById("m-mdur");
    const mdurCalc = tirShown != null ? modifiedDuration(cf.flows, tirShown - offset) : null;
    if (mdurEl && mdurCalc != null) mdurEl.textContent = fmt(mdurCalc, 2);
    renderCashflow(cfCard, inst, cf, tirShown);   // valor actual de cada flujo a la TIR del precio vivo
    renderSimulator(simCard, inst, cf, dirtyActual, accrued, vt, offset);
    renderSensitivity(inst, cf, dirtyActual, offset, tirShown);
    renderEscenarios(document.getElementById("esc"), inst, cf, dirtyActual, tirShown, offset);
  }
}

// Simulador: el usuario ingresa un precio DIRTY y recalcula TIR/paridad/CY sobre él.
// Con "Cantidad" + "Calcular" genera el detalle completo de la compra (resumen,
// indicadores y flujo de fondos escalado a los nominales ingresados).
// Comisiones de la ALYC (todas opcionales; en blanco = 0): compra, cobro de cupones y de
// capital (TIR incluyendo comisiones, manteniendo al vencimiento) y venta (sólo cuenta si se
// carga un escenario de venta: fecha + precio dirty, y entonces la TIR es la de esa venta).
// offset = calibración de TIR ya calculada en el detalle (TIR planilla − TIR cruda a precio planilla).
function renderSimulator(el, inst, cf, dirtyActual, accrued, vt, offset) {
  const start = dirtyActual != null ? dirtyActual : 100;
  const g = comisionesGuardadas();
  const comField = (id, label) => `<div>
        <label>${label}</label>
        <input id="sim-com-${id}" class="qty-input" inputmode="decimal" placeholder="0" value="${esc(g[id] || "")}">
      </div>`;
  const HINT = "Con fecha y precio de venta, la TIR se calcula comprando hoy y vendiendo ese día (y se descuenta la comisión de venta). Sin ellos, se asume mantener hasta el vencimiento.";
  el.innerHTML = `
    <div class="sim-input">
      <div>
        <label>Precio dirty hipotético (USD c/100 VN)</label>
        <input id="sim-px" class="qty-input" value="${fmt(start)}">
      </div>
      <div>
        <label>Cantidad (nominales)</label>
        <input id="sim-qty" class="qty-input" inputmode="numeric" placeholder="ej. ${Math.max(inst.minimo || 100, inst.multiplo || 1)}">
      </div>
      <button class="btn sm" id="sim-calc">Calcular</button>
      <button class="btn ghost sm" id="sim-reset">Precio actual</button>
    </div>
    <details class="sim-extra"${Object.values(g).some(Boolean) ? " open" : ""}>
      <summary>Comisiones de la ALYC y escenario de venta <span class="muted">(opcionales)</span></summary>
      <div class="sim-extra-grid">
        ${comField("compra", "Comisión de compra (%)")}
        ${comField("cupon", "Comisión de cobro de cupones (%)")}
        ${comField("capital", "Comisión de cobro de capital (%)")}
        ${comField("venta", "Comisión de venta (%)")}
        <div>
          <label>Fecha de venta</label>
          <input id="sim-vta-fecha" class="qty-input" type="date">
        </div>
        <div>
          <label>Precio de venta (dirty)</label>
          <input id="sim-vta-px" class="qty-input" inputmode="decimal" placeholder="c/100 VN originales">
        </div>
      </div>
      <div class="sim-extra-hint muted" id="sim-hint">${HINT}</div>
    </details>
    <div class="sim-out" id="sim-out"></div>
    <div id="sim-buy"></div>`;

  const input = el.querySelector("#sim-px");
  const qtyInput = el.querySelector("#sim-qty");
  const extra = ["compra", "cupon", "capital", "venta"].reduce((o, k) => (o[k] = el.querySelector(`#sim-com-${k}`), o), {});
  const vtaFecha = el.querySelector("#sim-vta-fecha");
  const vtaPx = el.querySelector("#sim-vta-px");
  const hint = el.querySelector("#sim-hint");
  const out = el.querySelector("#sim-out");
  const buyOut = el.querySelector("#sim-buy");
  offset = offset || 0;
  // TIR mostrada al precio actual (para la columna "vs actual")
  const tirActual = (() => { const y = yieldFromPrice(cf.flows, start); return y != null ? y + offset : inst.tir; })();
  const parseNum = (v) => parseFloat(String(v).replace(/\./g, "").replace(",", ".")) || 0;
  const pct = (inp) => Math.max(0, parseNum(inp.value));
  const fut = cf.flows.filter((f) => f.dias != null && f.dias > 0);

  // Comisiones cargadas (en %) y escenario de venta válido (o null + motivo).
  const comisiones = () => ({ compra: pct(extra.compra), cupon: pct(extra.cupon), capital: pct(extra.capital), venta: pct(extra.venta) });
  const escenarioVenta = () => {
    const fechaTxt = vtaFecha.value, px = parseNum(vtaPx.value);
    if (!fechaTxt && !px) return { venta: null, aviso: "" };
    if (!fechaTxt || !px) return { venta: null, aviso: "Para el escenario de venta completá fecha y precio." };
    if (!fut.length) return { venta: null, aviso: "" };
    const fecha = new Date(fechaTxt + "T00:00:00");
    const liquidacion = fut[0].fecha.getTime() - fut[0].dias * 86400000;
    const dias = Math.round((fecha.getTime() - liquidacion) / 86400000);
    if (dias <= 0) return { venta: null, aviso: "La fecha de venta tiene que ser posterior a hoy." };
    if (dias >= fut[fut.length - 1].dias) return { venta: null, aviso: "La fecha de venta tiene que ser anterior al último pago: después de eso no hay nada que vender." };
    return { venta: { dias, px, fecha }, aviso: "" };
  };
  // TIR (calibrada) de pagar px·(1+compra) por 100 VN y recibir los flujos netos.
  const tirNeta = (px, com, venta) => {
    const y = yieldFromPrice(netCashflows(cf.flows, com, venta), px * (1 + com.compra / 100));
    return y != null ? y + offset : null;
  };
  const SIN = { compra: 0, cupon: 0, capital: 0, venta: 0 };

  const calc = () => {
    const px = parseNum(input.value);
    const com = comisiones();
    const { venta, aviso } = escenarioVenta();
    hint.classList.toggle("warn", !!aviso);
    hint.textContent = aviso || HINT;
    const r = simulatePrice(inst, cf.flows, px, accrued);
    if (r.tir != null) r.tir += offset;
    const hayComHold = com.compra > 0 || com.cupon > 0 || com.capital > 0;
    r.tirCom = hayComHold ? tirNeta(px, com, null) : null;
    r.tirVta = venta ? tirNeta(px, com, venta) : null;
    r.tirVtaBruta = venta ? tirNeta(px, SIN, venta) : null;
    const dTir = r.tir != null && tirActual != null ? r.tir - tirActual : null;
    const varPx = dirtyActual ? ((px - dirtyActual) / dirtyActual) * 100 : null;
    const signo = (v) => (v != null ? (v >= 0 ? "pos" : "neg") : "");
    out.innerHTML = `
      ${simCell("TIR", fmtPct(r.tir), signo(r.tir),
                dTir != null ? `${dTir >= 0 ? "+" : ""}${fmt(dTir)} pp vs actual` : "")}
      ${hayComHold ? simCell("TIR (incluyendo comisiones)", fmtPct(r.tirCom), signo(r.tirCom),
                r.tirCom != null && r.tir != null ? `${fmt(r.tirCom - r.tir)} pp por comisiones${venta ? " · al vencimiento" : ""}` : "") : ""}
      ${venta ? simCell(`TIR vendiendo el ${fmtDate(venta.fecha)}`, fmtPct(r.tirVta), signo(r.tirVta),
                `sin comisiones: ${fmtPct(r.tirVtaBruta)}`) : ""}
      ${simCell("Paridad", fmt(r.paridad), "", "")}
      ${simCell("Current Yield", fmtPct(r.currentYield), "", "")}
      ${simCell("Precio limpio", fmt(r.clean), "", `corrido ${fmt(accrued)}`)}
      ${simCell("Valor Técnico", fmt(vt), "", "residual + corrido")}
      ${simCell("Var. vs actual", varPx != null ? `${varPx >= 0 ? "+" : ""}${fmt(varPx)}%` : "—",
                varPx != null ? (varPx >= 0 ? "pos" : "neg") : "", `dirty actual ${fmt(dirtyActual)}`)}`;
    return { px, r, com, venta };
  };

  // Detalle de la compra: qty nominales al precio px (flujos por 100 VN → factor qty/100).
  const calcBuy = () => {
    const { px, r, com, venta } = calc();
    const qty = parseNum(qtyInput.value);
    if (!qty || !px) { toast("Ingresá precio y cantidad para calcular la compra"); return; }
    const k = qty / 100;
    const totInt = fut.reduce((s, f) => s + (f.interes || 0), 0) * k;
    const totCap = fut.reduce((s, f) => s + (f.amort || 0), 0) * k;
    const invertirBruto = (px / 100) * qty;
    const comCompra = invertirBruto * (com.compra / 100);
    const invertir = invertirBruto + comCompra;
    const comCup = totInt * (com.cupon / 100), comCap = totCap * (com.capital / 100);
    const hayCobro = com.cupon > 0 || com.capital > 0;
    const netoPago = (f) => ((f.interes || 0) * (1 - com.cupon / 100) + (f.amort || 0) * (1 - com.capital / 100)) * k;
    const rows = fut.map((f) => `<tr>
        <td class="l">${fmtDate(f.fecha)}</td>
        <td>US$ ${fmt(((f.interes || 0) + (f.amort || 0)) * k)}</td>
        <td>${f.amort ? `<span class="pos">US$ ${fmt(f.amort * k)}</span>` : "US$ 0,00"}</td>
        <td>US$ ${fmt((f.interes || 0) * k)}</td>
        ${hayCobro ? `<td>US$ ${fmt(netoPago(f))}</td>` : ""}
        <td class="muted">${f.residual != null ? fmtPct(f.residual, 2) : "—"}</td>
      </tr>`).join("");
    const netoVenc = totInt - comCup + totCap - comCap;

    // Escenario de venta: cobros netos hasta la fecha + venta menos comisión de venta.
    let ventaHTML = "";
    if (venta) {
      const hasta = fut.filter((f) => f.dias <= venta.dias);
      const intV = hasta.reduce((s, f) => s + (f.interes || 0), 0) * k;
      const capV = hasta.reduce((s, f) => s + (f.amort || 0), 0) * k;
      const cobrosNetos = intV * (1 - com.cupon / 100) + capV * (1 - com.capital / 100);
      const ventaBruta = (venta.px / 100) * qty;
      const comVenta = ventaBruta * (com.venta / 100);
      const recibido = cobrosNetos + ventaBruta - comVenta;
      const res = recibido - invertir;
      ventaHTML = `
        <div class="buy-panel" style="margin-top:14px">
          <div class="buy-h">Si vendés el ${fmtDate(venta.fecha)} a ${fmt(venta.px)} (dirty)</div>
          ${buyRow("Cupones y capital cobrados hasta esa fecha (netos)", "US$ " + fmt(cobrosNetos))}
          ${buyRow("Venta", "US$ " + fmt(ventaBruta))}
          ${com.venta > 0 ? buyRow(`Comisión de venta (${fmt(com.venta)}%)`, "US$ " + fmt(comVenta)) : ""}
          ${buyRow("Total recibido (neto)", "US$ " + fmt(recibido))}
          ${buyRow("Resultado neto sobre lo invertido", `<span class="${res >= 0 ? "pos" : "neg"}">US$ ${fmt(res)}</span>`)}
          ${buyRow("TIR sin comisiones", fmtPct(r.tirVtaBruta))}
          ${buyRow("TIR (incluyendo comisiones)", fmtPct(r.tirVta))}
        </div>`;
    }

    buyOut.innerHTML = `
      <div class="buy-grid">
        <div class="buy-panel">
          <div class="buy-h">Resumen de la inversión</div>
          ${buyRow("Cantidad de títulos", fmtInt(qty))}
          ${com.compra > 0 ? buyRow("Monto de la compra", "US$ " + fmt(invertirBruto)) : ""}
          ${com.compra > 0 ? buyRow(`Comisión de compra (${fmt(com.compra)}%)`, "US$ " + fmt(comCompra)) : ""}
          ${buyRow(com.compra > 0 ? "Monto total a invertir (con comisión)" : "Monto total a invertir", "US$ " + fmt(invertir))}
          ${buyRow("Interés total a cobrar", "US$ " + fmt(totInt))}
          ${com.cupon > 0 ? buyRow(`Comisión de cobro de cupones (${fmt(com.cupon)}%)`, "US$ " + fmt(comCup)) : ""}
          ${buyRow("Capital total a cobrar", "US$ " + fmt(totCap))}
          ${com.capital > 0 ? buyRow(`Comisión de cobro de capital (${fmt(com.capital)}%)`, "US$ " + fmt(comCap)) : ""}
          ${buyRow("Monto total al vencimiento", "US$ " + fmt(totInt + totCap))}
          ${hayCobro ? buyRow("Monto neto al vencimiento (sin comisiones de cobro)", "US$ " + fmt(netoVenc)) : ""}
          ${buyRow("Tasa interna de retorno (TIR)", fmtPct(r.tir))}
          ${r.tirCom != null ? buyRow("TIR (incluyendo comisiones)", fmtPct(r.tirCom)) : ""}
        </div>
        <div class="buy-panel">
          <div class="buy-h">Indicadores técnicos</div>
          ${buyRow("Mod. Duration", fmt(inst.modDuration, 2))}
          ${buyRow("Valor residual", fmtPct(inst.valorResidual, 2))}
          ${buyRow("Intereses corridos", fmt(accrued))}
          ${buyRow("Valor técnico", fmt(vt))}
          ${buyRow("Paridad", fmt(r.paridad) + " %")}
          ${buyRow("Current Yield", fmtPct(r.currentYield))}
        </div>
      </div>
      ${ventaHTML}
      <div class="buy-h" style="margin-top:16px">Flujo de fondos de la compra</div>
      <div class="table-wrap"><table class="cf-table">
        <thead><tr><th class="l">Fecha de pago</th><th>Total</th><th>Amortización</th><th>Renta</th>${hayCobro ? "<th>Neto de comisiones</th>" : ""}<th>Valor residual</th></tr></thead>
        <tbody>${rows}</tbody>
        <tfoot><tr style="font-weight:700;border-top:2px solid var(--border)">
          <td class="l">Total (${fut.length} pagos)</td>
          <td>US$ ${fmt(totInt + totCap)}</td><td class="pos">US$ ${fmt(totCap)}</td>
          <td>US$ ${fmt(totInt)}</td>${hayCobro ? `<td>US$ ${fmt(netoVenc)}</td>` : ""}<td></td>
        </tr></tfoot>
      </table></div>`;
  };

  input.addEventListener("input", calc);
  // Cualquier cambio en comisiones/venta se guarda y, si ya hay una compra calculada, la actualiza.
  const alCambiarExtra = () => {
    guardarComisiones({ compra: extra.compra.value, cupon: extra.cupon.value, capital: extra.capital.value, venta: extra.venta.value });
    if (buyOut.innerHTML && parseNum(qtyInput.value)) calcBuy(); else calc();
  };
  [...Object.values(extra), vtaFecha, vtaPx].forEach((i) => i.addEventListener("input", alCambiarExtra));
  qtyInput.addEventListener("keydown", (e) => { if (e.key === "Enter") calcBuy(); });
  el.querySelector("#sim-calc").addEventListener("click", calcBuy);
  el.querySelector("#sim-reset").addEventListener("click", () => { input.value = fmt(start); calc(); });
  calc();
}

// Las comisiones de la ALYC son las mismas para todos los bonos: se recuerdan entre sesiones
// (la fecha y el precio de venta son de un bono puntual: no se guardan).
const COMISION_KEY = "clubfci.sim.comisiones";
function comisionesGuardadas() {
  const vacio = { compra: "", cupon: "", capital: "", venta: "" };
  try { return { ...vacio, ...JSON.parse(localStorage.getItem(COMISION_KEY) || "{}") }; } catch { return vacio; }
}
function guardarComisiones(o) {
  try { localStorage.setItem(COMISION_KEY, JSON.stringify(o)); } catch { /* sin storage: no se recuerda */ }
}

function buyRow(k, v) {
  return `<div class="buy-row"><span class="k">${k}</span><span class="v">${v}</span></div>`;
}

// Datos de mercado (data912): cotización en vivo + gráfico SVG nativo.
function renderChart(inst) {
  const toggle = document.getElementById("chart-toggle");
  const first = inst.tickerD || inst.tickerO;
  if (!first) return;
  drawMarket(first);
  if (!toggle) return;
  toggle.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => {
    toggle.querySelectorAll("button").forEach((x) => x.classList.remove("active"));
    b.classList.add("active");
    drawMarket(b.dataset.sym);
  }));
}

const RANGES = [["1M", 31], ["3M", 92], ["6M", 183], ["1A", 366], ["Máx", null]];

async function drawMarket(symbol) {
  const host = document.getElementById("tv-chart");
  if (!host) return;
  host.innerHTML = `<div class="loader"><div class="spin"></div> Cargando datos de mercado…</div>`;
  let quote = null, hist = null;
  try { [quote, hist] = await Promise.all([getQuote(symbol), getHistory(symbol)]); } catch {}

  // construir la serie a graficar
  let series, isHistorical = false;
  if (hist && hist.length > 1) { series = hist; isHistorical = true; }
  else {
    if (quote && quote.last != null) recordSnapshot(symbol, quote.last, todayISO());
    series = storedSeries(symbol);
  }
  const hasOHLC = series.some((d) => d.o != null && d.h != null && d.l != null);
  const hasVolume = series.some((d) => d.v != null && d.v > 0);

  const isPeso = /[OP]$/.test(symbol) && !/D$/.test(symbol);
  const unit = isPeso ? "$" : "USD";
  const sp = spreadInfo(quote);
  const q = quote
    ? `<div class="quote">
         <div class="q-main"><span class="q-px">${unit} ${fmt(quote.last)}</span>
           <span class="q-chg ${quote.pct >= 0 ? "pos" : "neg"}">${quote.pct >= 0 ? "▲" : "▼"} ${fmt(Math.abs(quote.pct || 0))}%</span>
           ${sp ? `<span class="liq-tag liq-${sp.nivel}">${sp.etiqueta}</span>` : ""}</div>
         <div class="q-sub">
           <span>Bid <b>${fmt(quote.bid)}</b></span><span>Ask <b>${fmt(quote.ask)}</b></span>
           ${sp ? `<span>Spread <b>${fmt(sp.abs)}</b> <b class="${sp.nivel === "ok" ? "pos" : sp.nivel === "mal" ? "neg" : ""}">(${fmt(sp.pct)}%)</b></span>` : ""}
           <span>Vol <b>${fmtInt(quote.vol)}</b></span><span class="muted">${esc(symbol)} · data912</span>
         </div>
       </div>`
    : `<div class="quote"><div class="muted">Sin cotización en vivo para ${esc(symbol)}.</div></div>`;

  // rango por defecto: 1A (o Máx si hay menos de un año de datos)
  const state = { range: "1A", mode: "line" };
  if (sliceByRange(series, "1A").length >= series.length) state.range = "Máx";

  host.innerHTML = `
    ${q}
    <div class="chart-controls">
      <div class="seg" id="range-seg">
        ${RANGES.map(([r]) => `<button data-range="${r}" class="${r === state.range ? "active" : ""}">${r}</button>`).join("")}
      </div>
      ${hasOHLC ? `<div class="seg" id="mode-seg">
        <button data-mode="line" class="active">Línea</button><button data-mode="candle">Velas</button>
      </div>` : ""}
      <span class="ud-legend" id="ud-legend" hidden>
        <span class="ud-up">sube</span><span class="ud-down">baja</span>
      </span>
      <span class="pay-legend">días de pago</span>
      <span class="vt-legend" id="vt-legend" hidden>valor técnico</span>
      <span class="chart-tag">${isHistorical ? `histórico · ${series.length} ruedas` : `serie local (${series.length})`}</span>
    </div>
    <div id="px-chart-area"></div>`;

  const area = host.querySelector("#px-chart-area");
  const paint = () => {
    const data = sliceByRange(series, state.range);
    if (!data || data.length < 2) {
      area.innerHTML = `<div class="empty muted" style="padding:40px 20px">${quote ? "Aún no hay suficiente histórico en este rango. La serie se construye con el cierre de cada día." : "Sin datos de mercado."}</div>`;
      return;
    }
    const marks = mapPaymentsToChart(data, paymentsForChart);
    const payXs = marks.map((m) => m.x);
    const payByIdx = new Map(marks.map((m) => [m.idx, m.pay]));
    // VT de cada rueda visible: no es constante, sube por devengo diario y cae en cada pago
    // (serrucho). Se recalcula con el mismo flujo de fondos ya cargado, sin llamadas extra.
    const vtLine = flowsForChart
      ? vtSeries(flowsForChart, data.map((d) => new Date(d.date + "T00:00:00")), freqForChart || 2)
      : null;
    const vtLegend = host.querySelector("#vt-legend");
    if (vtLegend) vtLegend.hidden = vtLine == null;
    const udLegend = host.querySelector("#ud-legend");
    if (udLegend) udLegend.hidden = !(state.mode === "candle" && hasOHLC);
    const priceSVG = (state.mode === "candle" && hasOHLC) ? candleChartSVG(data, payXs, vtLine) : lineChartSVG(data, payXs, vtLine);
    area.innerHTML = `
      <div class="chart-rel">
        ${priceSVG}
        ${hasVolume ? volumeSVG(data) : ""}
        <div class="crosshair" hidden></div>
        <div class="chart-tip" hidden></div>
      </div>
      ${xAxis(data)}`;
    wireTooltip(area.querySelector(".chart-rel"), data, hasVolume, unit, payByIdx, vtLine);
  };
  repaintChart = paint;
  paint();

  host.querySelectorAll("#range-seg button").forEach((b) => b.addEventListener("click", () => {
    state.range = b.dataset.range;
    host.querySelectorAll("#range-seg button").forEach((x) => x.classList.toggle("active", x === b));
    paint();
  }));
  host.querySelectorAll("#mode-seg button").forEach((b) => b.addEventListener("click", () => {
    state.mode = b.dataset.mode;
    host.querySelectorAll("#mode-seg button").forEach((x) => x.classList.toggle("active", x === b));
    paint();
  }));
}

// Recorta la serie a los últimos N días según el rango elegido.
function sliceByRange(series, range) {
  const days = (RANGES.find((r) => r[0] === range) || [])[1];
  if (!days || !series.length) return series;
  const last = new Date(series[series.length - 1].date);
  const cut = new Date(last); cut.setDate(cut.getDate() - days);
  const cutISO = cut.toISOString().slice(0, 10);
  const out = series.filter((d) => d.date >= cutISO);
  return out.length >= 2 ? out : series;
}

// Igual que sliceByRange, pero devuelve el ÍNDICE de arranque en vez de un
// array filtrado -- para poder recortar VARIOS arrays paralelos (precio, VT,
// paridad, TIR, sus medias móviles) por el mismo rango sin perder la
// alineación entre ellos. Se usa en la sección premium, donde la SMA se
// calcula sobre el histórico COMPLETO (para no arrancar en blanco al acortar
// el rango) y sólo se recorta la porción a mostrar.
function rangeStartIndex(series, range) {
  const days = (RANGES.find((r) => r[0] === range) || [])[1];
  if (!days || !series.length) return 0;
  const last = new Date(series[series.length - 1].date);
  const cut = new Date(last); cut.setDate(cut.getDate() - days);
  const cutISO = cut.toISOString().slice(0, 10);
  let idx = series.findIndex((d) => d.date >= cutISO);
  if (idx < 0 || series.length - idx < 2) return 0;
  return idx;
}

// Escala común de un gráfico (viewBox 1200×360).
function chartScale(min, max, n) {
  const W = 1200, H = 360, pad = { l: 8, r: 8, t: 14, b: 22 };
  const span = (max - min) || 1;
  return {
    W, H, pad, min, max,
    X: (i) => pad.l + (n <= 1 ? (W - pad.l - pad.r) / 2 : (i / (n - 1)) * (W - pad.l - pad.r)),
    Y: (v) => pad.t + (1 - (v - min) / span) * (H - pad.t - pad.b),
    grid() {
      return [max, (max + min) / 2, min].map((v) =>
        `<line x1="${pad.l}" y1="${this.Y(v).toFixed(1)}" x2="${W - pad.r}" y2="${this.Y(v).toFixed(1)}" stroke="var(--border)" stroke-width="1"/>
         <text x="${pad.l + 4}" y="${(this.Y(v) - 4).toFixed(1)}" fill="var(--muted)" font-size="13">${fmt(v)}</text>`).join("");
    },
  };
}

function xAxis(series) {
  return `<div class="x-axis"><span>${esc(series[0].date)}</span><span>${esc(series[series.length - 1].date)}</span></div>`;
}

// Media móvil simple de `n` sesiones. Exige `n` valores no-nulos consecutivos
// en la ventana -- si hay un hueco, ese punto queda sin dato (más simple y
// más honesto que promediar salteando huecos, que corre la ventana temporal).
function sma(values, n) {
  const out = new Array(values.length).fill(null);
  if (!(n > 0)) return out;
  for (let i = n - 1; i < values.length; i++) {
    let sum = 0, ok = true;
    for (let j = i - n + 1; j <= i; j++) {
      if (values[j] == null) { ok = false; break; }
      sum += values[j];
    }
    out[i] = ok ? sum / n : null;
  }
  return out;
}

// Gráfico de líneas genérico para la sección premium: cada `lines[i]` es
// {values, color, dash?, width?}, todas comparten un único eje (mismo rango
// min/max entre todas). A diferencia de lineChartSVG (que es específico del
// gráfico principal: precio + VT + velas + volumen), este es liviano a
// propósito -- sólo líneas, sin tooltip ni velas.
function multiLineChartSVG(series, lines) {
  const n = series.length;
  const allVals = lines.flatMap((l) => l.values).filter((v) => v != null);
  if (!allVals.length) return `<div class="empty muted" style="padding:40px 20px">Sin datos suficientes.</div>`;
  const min = Math.min(...allVals), max = Math.max(...allVals);
  const s = chartScale(min, max, n);
  const polylines = lines.map((l) => {
    const pts = [];
    l.values.forEach((v, i) => { if (v != null) pts.push(`${s.X(i).toFixed(1)},${s.Y(v).toFixed(1)}`); });
    if (pts.length < 2) return "";
    const dashAttr = l.dash ? ` stroke-dasharray="${l.dash}"` : "";
    return `<polyline points="${pts.join(" ")}" fill="none" stroke="${l.color}" stroke-width="${l.width || 2}"${dashAttr} vector-effect="non-scaling-stroke"/>`;
  }).join("");
  return `
    <svg class="px-chart" viewBox="0 0 ${s.W} ${s.H}" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">
      ${s.grid()}
      ${polylines}
    </svg>`;
}

// Fecha (Date local) -> "YYYY-MM-DD" (sin corrimiento por zona horaria).
function isoLocal(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// Pagos que caen dentro del rango visible -> [{idx, x, pay}] (índice de rueda, X en viewBox, datos).
function mapPaymentsToChart(series, payments) {
  if (!payments || !payments.length || series.length < 2) return [];
  const n = series.length, W = 1200, padL = 8, innerW = W - 16;
  const X = (i) => padL + (i / (n - 1)) * innerW;
  const first = series[0].date, last = series[n - 1].date;
  const out = [];
  for (const p of payments) {
    if (p.date < first || p.date > last) continue;
    let idx = series.findIndex((s) => s.date >= p.date); // rueda más cercana >= fecha de pago
    if (idx < 0) idx = n - 1;
    // Liquidación T+1: la caída ex-cupón se observa 1 rueda antes → marcamos ahí.
    const j = Math.max(0, idx - 1);
    const close = series[j].c;
    const prevClose = j > 0 ? series[j - 1].c : null;
    const drop = (close != null && prevClose != null) ? close - prevClose : null; // <0 = cayó
    out.push({ idx: j, x: +X(j).toFixed(1), pay: { ...p, close, prevClose, drop } });
  }
  return out;
}

// Líneas verticales a rayas en las fechas de pago.
function payMarksSVG(s, payXs) {
  return (payXs || []).map((x) =>
    `<line x1="${x}" y1="${s.pad.t}" x2="${x}" y2="${(s.H - s.pad.b).toFixed(1)}" stroke="var(--celeste)" stroke-width="1" stroke-dasharray="5 4" opacity="0.5" vector-effect="non-scaling-stroke"/>`).join("");
}

// Curva del Valor Técnico ("serrucho": sube a diario por devengo, cae en cada pago).
// vtLine: array con el VT de cada rueda de `series` (mismo largo, ya alineado).
function vtCurveSVG(s, series, vtLine) {
  if (!vtLine || !vtLine.length) return "";
  const n = series.length;
  const pts = vtLine.map((v, i) => `${s.X(i).toFixed(1)},${s.Y(v).toFixed(1)}`).join(" ");
  const lastY = s.Y(vtLine[n - 1]).toFixed(1);
  return `<polyline points="${pts}" fill="none" stroke="var(--accent)" stroke-width="1.5" stroke-dasharray="6 4" opacity="0.6" vector-effect="non-scaling-stroke"/>
    <text x="${s.W - s.pad.r - 6}" y="${(parseFloat(lastY) - 6).toFixed(1)}" fill="var(--accent)" font-size="12" text-anchor="end" opacity="0.9">VT ${fmt(vtLine[n - 1])}</text>`;
}

// Línea extra genérica superpuesta al gráfico de precio/velas (ej. media móvil
// de Paridad en la sección premium). No se usa en el gráfico principal --
// parámetro opcional, si no se pasa nada no cambia nada de lo que ya había.
// extraLine: {values, color, label, dash?} -- `values` ya alineado con la
// serie (mismo largo, con `null` donde no hay dato, ej. arranque de una SMA).
function extraLineSVG(s, extraLine) {
  if (!extraLine || !extraLine.values || !extraLine.values.length) return "";
  const pts = [];
  extraLine.values.forEach((v, i) => { if (v != null) pts.push(`${s.X(i).toFixed(1)},${s.Y(v).toFixed(1)}`); });
  if (pts.length < 2) return "";
  let lastVal = null;
  for (let i = extraLine.values.length - 1; i >= 0; i--) { if (extraLine.values[i] != null) { lastVal = extraLine.values[i]; break; } }
  const label = (extraLine.label && lastVal != null)
    ? `<text x="${s.W - s.pad.r - 6}" y="${(s.Y(lastVal) - 6).toFixed(1)}" fill="${extraLine.color}" font-size="12" text-anchor="end" opacity="0.9">${esc(extraLine.label)} ${fmt(lastVal)}</text>`
    : "";
  return `<polyline points="${pts.join(" ")}" fill="none" stroke="${extraLine.color}" stroke-width="1.5" stroke-dasharray="${extraLine.dash || "3 3"}" opacity="0.85" vector-effect="non-scaling-stroke"/>${label}`;
}

// Gráfico de línea/área en SVG puro.
function lineChartSVG(series, payXs, vtLine, extraLine) {
  const cs = series.map((d) => d.c), n = series.length;
  let min = Math.min(...cs), max = Math.max(...cs);
  if (vtLine && vtLine.length) { min = Math.min(min, ...vtLine); max = Math.max(max, ...vtLine); }
  if (extraLine && extraLine.values) {
    const vals = extraLine.values.filter((v) => v != null);
    if (vals.length) { min = Math.min(min, ...vals); max = Math.max(max, ...vals); }
  }
  const s = chartScale(min, max, n);
  const pts = series.map((d, i) => `${s.X(i).toFixed(1)},${s.Y(d.c).toFixed(1)}`);
  const col = cs[n - 1] >= cs[0] ? "var(--green)" : "var(--red)";
  const areaPts = `${s.pad.l},${(s.H - s.pad.b).toFixed(1)} ${pts.join(" ")} ${(s.W - s.pad.r).toFixed(1)},${(s.H - s.pad.b).toFixed(1)}`;
  return `
    <svg class="px-chart" viewBox="0 0 ${s.W} ${s.H}" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">
      <defs><linearGradient id="cg" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="${col}" stop-opacity="0.28"/><stop offset="1" stop-color="${col}" stop-opacity="0"/>
      </linearGradient></defs>
      ${s.grid()}
      ${payMarksSVG(s, payXs)}
      <polygon points="${areaPts}" fill="url(#cg)"/>
      <polyline points="${pts.join(" ")}" fill="none" stroke="${col}" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
      <circle cx="${s.X(n - 1).toFixed(1)}" cy="${s.Y(cs[n - 1]).toFixed(1)}" r="3.5" fill="${col}"/>
      ${vtCurveSVG(s, series, vtLine)}
      ${extraLineSVG(s, extraLine)}
    </svg>`;
}

// Gráfico de velas (OHLC) en SVG puro.
function candleChartSVG(series, payXs, vtLine, extraLine) {
  const n = series.length;
  const his = series.map((d) => (d.h != null ? d.h : d.c));
  const los = series.map((d) => (d.l != null ? d.l : d.c));
  let min = Math.min(...los), max = Math.max(...his);
  if (vtLine && vtLine.length) { min = Math.min(min, ...vtLine); max = Math.max(max, ...vtLine); }
  if (extraLine && extraLine.values) {
    const vals = extraLine.values.filter((v) => v != null);
    if (vals.length) { min = Math.min(min, ...vals); max = Math.max(max, ...vals); }
  }
  const s = chartScale(min, max, n);
  const step = (s.W - s.pad.l - s.pad.r) / n;
  const bw = Math.max(1, Math.min(16, step * 0.68));
  const candles = series.map((d, i) => {
    const o = d.o != null ? d.o : d.c, c = d.c;
    const h = d.h != null ? d.h : Math.max(o, c), l = d.l != null ? d.l : Math.min(o, c);
    const up = c >= o;
    const col = up ? "var(--green)" : "var(--red)";
    // Codificación secundaria (convención japonesa): cuerpo HUECO si sube, LLENO si baja.
    // La dirección se lee sin depender del color — clave para daltonismo rojo/verde.
    const body = up ? `fill="var(--panel)" stroke="${col}" stroke-width="1.2"` : `fill="${col}"`;
    const x = s.X(i), yH = s.Y(h), yL = s.Y(l);
    const top = Math.min(s.Y(o), s.Y(c)), bh = Math.max(1, Math.abs(s.Y(c) - s.Y(o)));
    return `<line x1="${x.toFixed(1)}" y1="${yH.toFixed(1)}" x2="${x.toFixed(1)}" y2="${yL.toFixed(1)}" stroke="${col}" stroke-width="1" vector-effect="non-scaling-stroke"/>
      <rect x="${(x - bw / 2).toFixed(1)}" y="${top.toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" ${body}/>`;
  }).join("");
  return `<svg class="px-chart" viewBox="0 0 ${s.W} ${s.H}" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">${s.grid()}${payMarksSVG(s, payXs)}${candles}${vtCurveSVG(s, series, vtLine)}${extraLineSVG(s, extraLine)}</svg>`;
}

// Panel de volumen (barras), alineado en X con el gráfico de precios.
function volumeSVG(series) {
  const n = series.length, W = 1200, H = 96, pad = { l: 8, r: 8, t: 10, b: 4 };
  const innerW = W - pad.l - pad.r, base = H - pad.b;
  const maxV = Math.max(...series.map((d) => d.v || 0), 1);
  const X = (i) => pad.l + (n <= 1 ? innerW / 2 : (i / (n - 1)) * innerW);
  const bw = Math.max(1, Math.min(16, (innerW / n) * 0.68));
  const bars = series.map((d, i) => {
    const o = d.o != null ? d.o : d.c;
    const col = d.c >= o ? "var(--green)" : "var(--red)";
    const h = Math.max(1, ((d.v || 0) / maxV) * (H - pad.t - pad.b));
    return `<rect x="${(X(i) - bw / 2).toFixed(1)}" y="${(base - h).toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" fill="${col}" opacity="0.5"/>`;
  }).join("");
  return `<svg class="px-vol" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">
      <text x="${pad.l + 4}" y="14" fill="var(--muted)" font-size="12">Vol · máx ${fmtInt(maxV)}</text>${bars}</svg>`;
}

// Crosshair + tooltip al pasar el mouse sobre el gráfico.
function wireTooltip(rel, data, hasVolume, unit, payByIdx, vtLine, extraLine) {
  if (!rel) return;
  const cross = rel.querySelector(".crosshair");
  const tip = rel.querySelector(".chart-tip");
  const n = data.length, W = 1200, padL = 8, innerW = W - 16;
  const move = (e) => {
    const r = rel.getBoundingClientRect();
    if (!r.width) return; // viewport colapsado: evita división por cero
    const x = e.clientX - r.left;
    const vbX = (x / r.width) * W;
    let i = Math.round(((vbX - padL) / innerW) * (n - 1));
    i = Math.max(0, Math.min(n - 1, i));
    const d = data[i];
    const px = ((padL + (n <= 1 ? innerW / 2 : (i / (n - 1)) * innerW)) / W) * r.width;
    const pay = payByIdx && payByIdx.get(i);
    cross.hidden = false;
    cross.style.left = px.toFixed(1) + "px";
    cross.classList.toggle("on-pay", !!pay);
    const ohlc = d.o != null
      ? `<div class="tt-row"><span>Ap</span><b>${fmt(d.o)}</b><span>Máx</span><b>${fmt(d.h)}</b></div>
         <div class="tt-row"><span>Mín</span><b>${fmt(d.l)}</b><span>Cie</span><b>${fmt(d.c)}</b></div>`
      : `<div class="tt-row"><span>Cierre</span><b>${unit} ${fmt(d.c)}</b></div>`;
    let reactRows = "";
    if (pay && pay.drop != null) {
      const caida = -pay.drop;                 // magnitud de la caída de cierre (>0 = cayó)
      const excess = caida - pay.total;        // cuánto cayó por encima del pago
      const reactPct = pay.total ? (excess / pay.total) * 100 : null; // % relativo al monto pagado
      const over = excess >= 0;                // cayó más que el pago = sobrerreacción
      reactRows = `
        <div class="tt-row"><span>Δ cierre vs prev.</span><b class="${pay.drop < 0 ? "neg" : "pos"}">${fmt(pay.drop)}</b></div>
        <div class="tt-row"><span>${over ? "Sobrerreacción" : "Subrreacción"}</span><b class="${over ? "neg" : "pos"}">${fmt(Math.abs(excess))}${reactPct != null ? ` (${fmt(Math.abs(reactPct))}%)` : ""}</b></div>`;
    }
    const payBlock = pay ? `
      <div class="tt-pay">
        <div class="tt-pay-h">💵 Pago${pay.date !== d.date ? ` · ${esc(pay.date)}` : ""} <span class="muted">(c/100 VN)</span></div>
        ${pay.interes ? `<div class="tt-row"><span>Interés</span><b>${fmt(pay.interes)}</b></div>` : ""}
        ${pay.amort ? `<div class="tt-row"><span>Amortización</span><b class="pos">${fmt(pay.amort)}</b></div>` : ""}
        <div class="tt-row"><span>Total pago</span><b>${fmt(pay.total)}</b></div>
        ${reactRows}
      </div>` : "";
    const vt = vtLine ? vtLine[i] : null;
    const paridad = (vt && d.c != null) ? (d.c / vt) * 100 : null;
    const vtBlock = vt != null
      ? `<div class="tt-row"><span>Valor Técnico</span><b>${fmt(vt)}</b></div>
         <div class="tt-row"><span>Paridad</span><b>${fmt(paridad)}%</b></div>`
      : "";
    const extraVal = extraLine && extraLine.values ? extraLine.values[i] : null;
    const extraBlock = (extraLine && extraVal != null)
      ? `<div class="tt-row"><span style="color:${extraLine.color}">${esc(extraLine.label || "")}</span><b>${fmt(extraVal)}${extraLine.pct ? "%" : ""}</b></div>`
      : "";
    tip.innerHTML = `<div class="tt-date">${esc(d.date)}</div>${ohlc}${vtBlock}${extraBlock}${hasVolume && d.v != null ? `<div class="tt-vol">Vol ${fmtInt(d.v)}</div>` : ""}${payBlock}`;
    tip.hidden = false;
    const tw = tip.offsetWidth;
    tip.style.left = Math.min(Math.max(px + 14, 4), r.width - tw - 4).toFixed(1) + "px";
  };
  rel.addEventListener("mousemove", move);
  rel.addEventListener("mouseleave", () => { cross.hidden = true; tip.hidden = true; });
}

function simCell(k, v, cls = "", sub = "") {
  return `<div class="sim-cell"><div class="k">${k}</div><div class="v ${cls}">${v}</div>${sub ? `<div class="sub">${esc(sub)}</div>` : ""}</div>`;
}

function metric(k, v, cls = "", sm = false) {
  return `<div class="metric"><div class="k">${k}</div><div class="v ${cls} ${sm ? "sm" : ""}">${v}</div></div>`;
}
function term(k, v) { return `<div class="t"><span class="k">${k}</span><span class="v">${esc(v)}</span></div>`; }
function termId(k, id, v) { return `<div class="t"><span class="k">${k}</span><span class="v" id="${id}">${esc(v)}</span></div>`; }
function termHtml(k, html) { return `<div class="t"><span class="k">${k}</span><span class="v">${html}</span></div>`; }

// Aforo de caución según la lista de garantías de BYMA (tools/aforos_byma.py): % del valor que cuenta
// como garantía. Si la lista está cargada y el bono no figura, no está admitido en garantía.
function aforoHTML(inst) {
  const f = inst.meta?.aforosFecha;
  const cuando = f ? `BYMA ${f.split("-").reverse().join("/")}` : "";
  const sub = (s) => `<br><span class="muted" style="font-weight:500;font-size:11px">${esc(s)}</span>`;
  if (inst.aforo != null) {
    const nota = [inst.aforoLista ? `lista ${inst.aforoLista}` : "", cuando].filter(Boolean).join(" · ");
    return `${esc(fmtPct(inst.aforo * 100, 0))}${nota ? sub(nota) : ""}`;
  }
  return f ? `No admitido${sub(`en garantía · ${cuando}`)}` : "—";
}

function renderCashflow(el, inst, cf, tir = inst.tir) {
  const future = cf.flows.filter((f) => f.dias != null && f.dias >= 0);
  const past = cf.flows.filter((f) => f.dias != null && f.dias < 0);
  const maxFlow = Math.max(...future.map((f) => f.flujo), 1);
  let sumInt = 0, sumAmort = 0, sumVA = 0;
  let firstFuture = true;
  // ON con opción de pago en especie (PIK): el flujo y la TIR suponen todo en efectivo, se aclara con "*"
  const pikMark = inst.pik ? `<span class="pik-mark" title="Esta ON tiene PIK Option: ver la aclaración al pie de la tabla">*</span>` : "";

  // cupones ya pagados: ocultos por default, se muestran con el botón de abajo
  const pastHtml = past.map((f) => `<tr class="cf-paid cf-past" hidden>
      <td class="l">${fmtDate(f.fecha)}</td>
      <td class="muted">${fmtInt(f.dias)}</td>
      <td>${fmtPct(f.tasa, 2)}</td>
      <td>${f.interes ? fmt(f.interes) + pikMark : "—"}</td>
      <td>${f.amort ? `<span class="pos">${fmt(f.amort)}</span>` : "—"}</td>
      <td><b>${fmt((f.interes || 0) + (f.amort || 0))}</b> <span class="muted">pagado</span></td>
      <td class="muted">—</td>
    </tr>`).join("");

  const rowsHtml = future.map((f) => {
    const va = presentValue(f.flujo, f.dias, tir);
    sumInt += f.interes; sumAmort += f.amort; if (va != null) sumVA += va;
    const isNext = firstFuture; firstFuture = false;
    const w = Math.max(2, (f.flujo / maxFlow) * 60);
    return `<tr class="${isNext ? "cf-next" : ""}">
      <td class="l">${fmtDate(f.fecha)}</td>
      <td class="muted">${fmtInt(f.dias)}</td>
      <td>${fmtPct(f.tasa, 2)}</td>
      <td>${f.interes ? fmt(f.interes) + pikMark : "—"}</td>
      <td>${f.amort ? `<span class="pos">${fmt(f.amort)}</span>` : "—"}</td>
      <td class="bar-cell"><b>${fmt(f.flujo)}</b> <span class="mini-bar" style="width:${w}px"></span></td>
      <td class="muted">${va != null ? fmt(va) : "—"}</td>
    </tr>`;
  }).join("");

  el.innerHTML = `
    <table class="cf-table">
      <thead><tr>
        <th class="l">Fecha</th><th>Días</th><th>Tasa</th>
        <th>Interés</th><th>Amort.</th><th>Flujo c/100</th><th>Valor Pres.</th>
      </tr></thead>
      <tbody>${pastHtml}${rowsHtml || `<tr><td colspan="7" class="empty">Sin flujos futuros</td></tr>`}</tbody>
      <tfoot><tr style="font-weight:700;border-top:2px solid var(--border)">
        <td class="l">Total (${future.length})</td><td></td><td></td>
        <td>${fmt(sumInt)}</td><td class="pos">${fmt(sumAmort)}</td>
        <td>${fmt(sumInt + sumAmort)}</td><td>${fmt(sumVA)}</td>
      </tr></tfoot>
    </table>
    ${inst.pik ? `<div class="pik-nota"><b>*</b> Esta ON tiene <b>PIK Option</b>: el cupón se puede pagar en especie (más nominales de la misma ON) en lugar de efectivo. ${esc(inst.pik)} La TIR supone que todos los cupones se cobran en efectivo, así que puede no reflejar la realidad si se paga en especie.</div>` : ""}
    ${past.length ? `<button class="btn ghost sm cf-toggle" id="cf-toggle-past">▸ Mostrar ${past.length} cupones ya pagados</button>` : ""}`;

  const toggleBtn = el.querySelector("#cf-toggle-past");
  if (toggleBtn) toggleBtn.addEventListener("click", () => {
    const rows = el.querySelectorAll("tr.cf-past");
    const show = rows[0] && rows[0].hidden;
    rows.forEach((r) => (r.hidden = !show));
    toggleBtn.textContent = show ? `▾ Ocultar ${past.length} cupones ya pagados` : `▸ Mostrar ${past.length} cupones ya pagados`;
  });
}

// Configuración de la sensibilidad (persiste en la sesión).
let sensState = { n: 3, step: 0.5 };

// baseDirty = precio dirty actual; baseTir = TIR mostrada; offset = calibración.
// Si hay flujos, reprecia descontando el flujo a (TIR ± Δ); si no, aproxima por duración.
function renderSensitivity(inst, cf, baseDirty, offset, baseTir) {
  const el = document.getElementById("sens");
  if (!el) return;
  const hasFlows = cf && cf.flows && cf.flows.some((f) => f.dias != null && f.dias > 0);
  const canDur = cleanPrice(inst) != null && inst.modDuration != null;
  if (baseTir == null || (!hasFlows && !canDur) || baseDirty == null) {
    el.innerHTML = `<div class="empty muted" style="padding:24px">Sin datos suficientes</div>`;
    return;
  }

  const build = () => {
    const n = Math.max(1, Math.min(5, sensState.n | 0));
    const step = sensState.step > 0 ? sensState.step : 0.5;
    const scen = [];
    for (let i = -n; i <= n; i++) {
      const d = +(i * step).toFixed(4);
      const td = baseTir + d;
      const price = hasFlows ? priceFromYield(cf.flows, td - offset)
                             // aproximación por duración: exige Modified, no Macaulay
                             : cleanPrice(inst) * (1 - inst.modDuration * (d / 100));
      const varp = baseDirty ? ((price - baseDirty) / baseDirty) * 100 : null;
      // La Modified Duration no es constante: se acorta a medida que sube la TIR.
      const mdur = hasFlows ? modifiedDuration(cf.flows, td - offset) : inst.modDuration;
      scen.push({ d, td, price, varp, mdur });
    }
    const rows = scen.map((s) => `<tr class="${s.d === 0 ? "sens-cur" : ""}">
        <td class="l">${s.d > 0 ? "+" : ""}${fmt(s.d, 2)}%</td>
        <td>${fmtPct(s.td, 2)}</td>
        <td><b>${fmt(s.mdur, 2)}</b></td>
        <td>${fmt(s.price)}</td>
        <td class="${s.varp >= 0 ? "pos" : "neg"}">${s.varp >= 0 ? "+" : ""}${fmt(s.varp)}%</td>
      </tr>`).join("");
    const out = el.querySelector("#sens-out");
    const chart = sensChartSVG(scen);
    out.classList.toggle("sens-split", !!chart);   // a lo ancho: gráfico y tabla lado a lado
    out.innerHTML = `
      ${chart}
      <table class="sens-table"><thead><tr>
        <th class="l">Δ TIR</th><th>TIR</th><th>M. Dur.</th><th>Precio</th><th>Var.</th></tr></thead>
        <tbody>${rows}</tbody></table>`;
  };

  el.innerHTML = `
    <div class="sens-controls">
      <div><label>Escenarios (±)</label><input id="sens-n" type="number" min="1" max="5" step="1" value="${sensState.n}"></div>
      <div><label>Salto TIR (pp)</label><input id="sens-step" inputmode="decimal" value="${fmt(sensState.step, 2)}"></div>
      ${hasFlows ? '<span class="sens-tag">repricing del flujo</span>' : '<span class="sens-tag">aprox. por duración</span>'}
    </div>
    <div id="sens-out"></div>`;

  const nInp = el.querySelector("#sens-n"), sInp = el.querySelector("#sens-step");
  nInp.addEventListener("input", () => { const v = parseInt(nInp.value, 10); if (v >= 1 && v <= 5) { sensState.n = v; build(); } });
  sInp.addEventListener("input", () => { const v = parseFloat(String(sInp.value).replace(",", ".")); if (v > 0 && v <= 50) { sensState.step = v; build(); } });
  build();
}

// Gráfico de doble entrada con la convención estándar del análisis de bonos:
// Modified Duration en el eje horizontal, TIR en el vertical.
// Muestra cómo se acorta la duration —y con ella el riesgo de tasa— al subir la TIR.
function sensChartSVG(scen) {
  const W = 480, H = 240, pad = { l: 50, r: 14, t: 14, b: 30 };
  const pts0 = scen.filter((s) => s.mdur != null);
  if (pts0.length < 2) return "";
  scen = pts0;
  const xs = scen.map((s) => s.mdur), ys = scen.map((s) => s.td);   // X = M.Duration, Y = TIR
  const xmin = Math.min(...xs), xmax = Math.max(...xs), xspan = (xmax - xmin) || 1;
  const ymin = Math.min(...ys), ymax = Math.max(...ys), yspan = (ymax - ymin) || 1;
  const X = (v) => pad.l + ((v - xmin) / xspan) * (W - pad.l - pad.r);
  const Y = (v) => pad.t + (1 - (v - ymin) / yspan) * (H - pad.t - pad.b);
  const pts = scen.map((s) => `${X(s.mdur).toFixed(1)},${Y(s.td).toFixed(1)}`).join(" ");
  const yl = [ymax, (ymax + ymin) / 2, ymin].map((v) =>       // eje Y: TIR en %
    `<line x1="${pad.l}" y1="${Y(v).toFixed(1)}" x2="${W - pad.r}" y2="${Y(v).toFixed(1)}" stroke="var(--border)"/>
     <text x="${pad.l - 5}" y="${(Y(v) + 3.5).toFixed(1)}" fill="var(--muted)" font-size="11" text-anchor="end">${fmt(v)}%</text>`).join("");
  const xl = [xmin, (xmin + xmax) / 2, xmax].map((v) =>       // eje X: duration en años
    `<text x="${X(v).toFixed(1)}" y="${H - 12}" fill="var(--muted)" font-size="11" text-anchor="middle">${fmt(v, 2)}</text>`).join("");
  const dots = scen.map((s) =>
    `<circle cx="${X(s.mdur).toFixed(1)}" cy="${Y(s.td).toFixed(1)}" r="${s.d === 0 ? 4.5 : 2.8}" fill="${s.d === 0 ? "var(--accent)" : "var(--celeste)"}"/>`).join("");
  // punto actual rotulado: es el ancla de lectura del gráfico
  const cur = scen.find((s) => s.d === 0);
  const curX = cur ? X(cur.mdur) : 0;
  const curLbl = cur
    ? `<text x="${(curX + (curX > W / 2 ? -9 : 9)).toFixed(1)}" y="${(Y(cur.td) - 8).toFixed(1)}" fill="var(--accent)" font-size="11" font-weight="700" text-anchor="${curX > W / 2 ? "end" : "start"}">hoy ${fmt(cur.mdur, 2)} · ${fmt(cur.td)}%</text>`
    : "";
  return `<svg viewBox="0 0 ${W} ${H}" class="sens-chart" xmlns="http://www.w3.org/2000/svg">
    ${yl}${xl}
    <polyline points="${pts}" fill="none" stroke="var(--celeste)" stroke-width="2" stroke-linejoin="round"/>
    ${dots}${curLbl}
    <text x="${pad.l}" y="10" fill="var(--muted-2)" font-size="10">TIR</text>
    <text x="${W - pad.r}" y="${H - 12}" fill="var(--muted-2)" font-size="10" text-anchor="end">M. Duration →</text>
  </svg>`;
}

/* ============================== PORTAFOLIO =============================== */
// Pestañas de Mi Portafolio: tenencias (todo), sub-portafolios (premium/subportafolios.js, #/portafolio/sub),
// operaciones intradiarias (premium/intradiarias.js, #/portafolio/intradiarias) y Armador de cartera
// (premium/armador.js, #/portafolio/armador). Las tres últimas son PREMIUM: sin sesión no hay pestañas (como el
// resto de lo premium, no se muestra el link) y las rutas piden ingresar.
const tabsPortafolio = (act) => !sesion() ? "" : `<div class="grupo-tabs sec-tabs port-tabs">
  <a href="#/portafolio" class="${act === "tenencias" ? "active" : ""}">Mis tenencias</a>
  <a href="#/portafolio/sub" class="${act === "sub" ? "active" : ""}">Sub-portafolios</a>
  <a href="#/portafolio/intradiarias" class="${act === "intra" ? "active" : ""}">Intradiarias</a>
  <a href="#/portafolio/armador" class="${act === "armador" ? "active" : ""}">Armador de cartera</a></div>`;

// Posiciones de un portafolio {ticker: [lotes]} con precio vivo y flujo, igual que renderPortfolio (lo usan los
// sub-portafolios). `key` = clave del portafolio (para volver a encontrar cada lote).
async function armarPosiciones(p) {
  await ensureLivePrices();
  // con ventas: lo que queda de cada compra (mismo largo y orden que p[t], para encontrar cada lote)
  const ventas = loadVentas(), metodo = metodoCosto();
  const positions = Object.keys(p).map((t) => ({ key: t, inst: findInstrument(t, DB.items), lots: Array.isArray(p[t]) ? aplicarVentas(p[t], ventas[t], metodo).abiertos : [] }))
    .filter((x) => x.inst && positionTotals(x.lots) > 0);
  let fx = null;
  if (positions.some((pos) => pos.inst.dolarLinked)) { try { fx = await getA3500(); } catch {} }
  for (const pos of positions) {
    const px = pos.inst.livePx;
    if (px != null) pos.livePrice = pos.inst.dolarLinked ? (fx && fx.valor > 0 ? px / fx.valor : null) : px;
    if (pos.inst.generado) { try { pos.cashflow = cashflowApp(pos.inst.generado); } catch {} }
  }
  return positions;
}

async function renderPortfolio() {
  renderTopbar("port");
  const p = loadPortfolio(), ventas = loadVentas(), metodo = metodoCosto();
  // Especies con compras o ventas (js/operaciones.js): las abiertas van a Posiciones con lo que queda de
  // cada compra; las que tienen ventas, además, a Resultados realizados (con el método de costo elegido).
  const tickers = [...new Set([...Object.keys(p), ...Object.keys(ventas)])];
  // Seguimiento de operaciones (premium/seguimiento.js): solo con sesión; la lista vive en el servidor.
  const seg = () => {
    const el = document.getElementById("seg");
    if (el && DB) premium("seguimiento").then(({ renderSeguimiento }) => renderSeguimiento(el, DB.items, { livePx: livePxSimbolo, toast }));
    const sub = document.getElementById("port-subir");
    if (sub) sub.addEventListener("click", () => {
      const loc = portafolioLocal(), L = loc ? separar(loc) : null;
      if (!L || !confirm(`¿Subir a tu cuenta el portafolio de este navegador (${Object.keys(L.compras).length} especies)? Se suma a lo que ya tengas.`)) return;
      const p2 = loadPortfolio(), v2 = loadVentas();
      for (const [t, lots] of Object.entries(L.compras)) p2[t] = (p2[t] || []).concat(lots);
      for (const [t, vs] of Object.entries(L.ventas)) v2[t] = (v2[t] || []).concat(vs);
      guardarTodo(p2, v2);
      try { localStorage.removeItem(PORT_KEY); } catch {}
      toast("Portafolio subido a tu cuenta"); renderPortfolio();
    });
  };
  const segDiv = sesion() ? '<div id="seg"></div>' : "";
  // Aviso de cuenta: con sesión, ofrecer subir el portafolio que quedó en este navegador; sin sesión, invitar a ingresar.
  const aviso = sesion()
    ? (portafolioLocal() ? `<div class="card port-aviso">En este navegador hay un portafolio guardado de antes (${Object.keys(separar(portafolioLocal()).compras).length} especies). <button class="btn sm" id="port-subir">Subirlo a mi cuenta</button></div>` : "")
    : `<div class="card port-aviso muted">Tu portafolio se guarda solo en este navegador. <a href="#/ingresar">Ingresá</a> para tenerlo en tu cuenta, verlo desde cualquier PC y usar el seguimiento de operaciones.</div>`;
  if (!tickers.length) {
    app.innerHTML = `${tabsPortafolio("tenencias")}${aviso}<div class="empty"><h3>Tu portafolio está vacío</h3>
      <p>Agregá instrumentos desde la vista de detalle, o desde el listado${sesion() ? `, o armá una cartera con el <a href="#/portafolio/armador">Armador de cartera</a>` : ""}.</p>
      <a class="btn" href="#/">Ver instrumentos</a></div>${segDiv}${PIE.portafolio()}`;
    seg();
    return;
  }

  const especies = tickers.map((t) => {
    const compras = p[t] || [], vs = ventas[t] || [];
    return { key: t, inst: findInstrument(t, DB.items), compras, ventas: vs, lots: aplicarVentas(compras, vs, metodo).abiertos };
  });
  const positions = especies.filter((x) => x.inst && positionTotals(x.lots) > 0);
  const conVentas = especies.filter((x) => x.ventas.length);
  for (const x of conVentas) if (x.inst && x.inst.generado) { try { x.cashflow = cashflowApp(x.inst.generado); } catch {} }
  const metSw = conVentas.length ? `<span class="met-sw" role="group" aria-label="Costo de lo vendido" title="Cómo se calcula el costo de lo vendido en las ventas parciales: PPC = al precio promedio de compra (lo que queda conserva su PPC); PEPS = primero las compras más viejas.">Costo de lo vendido ${Object.entries(METODOS).map(([k, t]) => `<button type="button" data-met="${k}" class="${k === metodo ? "on" : ""}" aria-pressed="${k === metodo}">${t}</button>`).join("")}</span>` : "";

  app.innerHTML = `${tabsPortafolio("tenencias")}${aviso}
    <div class="section-title port-tit">Posiciones <span class="muted" style="font-weight:500;text-transform:none;letter-spacing:0">· abrí cada una para cargar compras y ventas (fecha, precio y gastos)</span>${metSw}</div>
    <div class="card table-wrap" id="pos-card"></div>
    <div id="port-real"></div>
    ${sesion() ? '<div id="port-oport"></div>' : ""}
    ${segDiv}
    <div id="port-on"></div>
    ${PIE.portafolio()}`;

  renderPositionsTable(positions, p);
  renderRealizado(conVentas, positions);
  app.querySelectorAll("[data-met]").forEach((b) => b.addEventListener("click", () => {
    try { localStorage.setItem(METODO_KEY, b.dataset.met); } catch {}
    renderPortfolio();
  }));
  seg();

  // Precio vivo para valuar (la planilla sólo si no hay cotización) y TIR/duration
  // de cada posición ya llevadas a ese precio (ver enrichLivePrices).
  await ensureLivePrices();
  let fx = null;
  if (positions.some((pos) => pos.inst.dolarLinked)) { try { fx = await getA3500(); } catch {} }
  for (const pos of positions) {
    const px = pos.inst.livePx;
    if (px == null) continue;
    // dólar-linked: cotiza en pesos, nominal en USD
    pos.livePrice = pos.inst.dolarLinked ? (fx && fx.valor > 0 ? px / fx.valor : null) : px;
  }
  // flujos de cada posición para las métricas y el calendario de cobros
  const withCf = await Promise.all(positions.map(async (pos) => {
    // el flujo sale de los términos, igual que en el detalle y el calendario
    if (pos.inst.generado) {
      try { pos.cashflow = cashflowApp(pos.inst.generado); } catch {}
    }
    return pos;
  }));
  renderPositionsTable(withCf, p); // re-render con precio dirty ya disponible
  renderRealizado(conVentas, withCf);  // con el total de las tenencias ya valuado
  if (sesion()) {   // premium: TIR/paridad contra su media y oportunidades de rotación (sin esperar: bajan históricos)
    compararConMedia(withCf).catch(() => {});
    addOportunidades(withCf).catch(() => {});
  }
  const m = portfolioMetrics(withCf);
  renderPortafolioON(document.getElementById("port-on"), withCf, m);
}

// TIR actual y paridad de cada tenencia (las del listado, al precio vivo) y, con sesión, entre paréntesis si
// están por arriba o por debajo de su media de las últimas MEDIA_RUEDAS ruedas (pedido de Fabricio, 15/12/2026).
// La media sale de premium/ratio.js (versusMedia: la misma serie de paridad de Baratas y del seguimiento);
// sin sesión va solo el valor. VS_MEDIA guarda el último resultado por ticker para que el re-render de la
// tabla no vuelva a "(…)"; compararConMedia lo recalcula en cada render de Mi Portafolio y parcha las celdas.
const MEDIA_RUEDAS = 20;
const VS_MEDIA = new Map();
const fmtDM = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}` : "");
function celdaVsMedia(tipo, inst) {
  const hoy = tipo === "tir" ? inst.tir : inst.paridad;
  if (hoy == null) return `<span class="muted" title="${esc(inst.tirNota || "Sin precio para calcularla")}">—</span>`;
  const v = `<b>${fmt(hoy)}${tipo === "tir" ? "%" : ""}</b>`;
  if (!sesion()) return v;
  const r = VS_MEDIA.get(inst.ticker);
  if (r === undefined) return `${v}<small class="vs-med muted" title="Calculando la media de ${MEDIA_RUEDAS} ruedas">(…)</small>`;
  const m = r && !r.falta ? (tipo === "tir" ? r.tir : r.par) : null;
  if (!m) return `${v}<small class="vs-med muted" title="${esc(r && r.falta ? r.falta : "Sin TIR en alguna de las ruedas")}">(sin media)</small>`;
  const dif = hoy - m.media;
  const enMedia = Math.abs(dif) < 0.005;   // se vería 0,00
  const txt = enMedia ? "en la media"
    : tipo === "tir" ? (dif > 0 ? "por arriba" : "por debajo")
    : (dif > 0 ? "cara" : "barata");
  const per = `${fmtDM(r.desde)} al ${fmtDM(r.hasta)}${r.vivo ? " (hoy en vivo)" : ""}`;
  const title = tipo === "tir"
    ? `Media de las últimas ${r.n} ruedas (${per}): ${fmt(m.media)}%. Hoy ${dif >= 0 ? "+" : "−"}${fmt(Math.abs(dif) * 100, 0)} pb.`
    : `Media de las últimas ${r.n} ruedas (${per}): ${fmt(m.media)}. Hoy ${dif >= 0 ? "+" : "−"}${fmt(Math.abs(dif))} puntos: ${enMedia ? "en la media" : dif > 0 ? "cara (paridad sobre su media)" : "barata (paridad bajo su media)"}.`;
  return `${v}<small class="vs-med" title="${esc(title)}">(${txt})</small>`;
}
async function compararConMedia(positions) {
  let versusMedia;
  try { ({ versusMedia } = await premium("ratio")); } catch { return; }
  const card = document.getElementById("pos-card");
  await Promise.all(positions.map(async (pos) => {
    const inst = pos.inst;
    let r;
    try { r = await versusMedia(inst, livePxSimbolo, MEDIA_RUEDAS); } catch { r = { falta: "no se pudo bajar el histórico" }; }
    VS_MEDIA.set(inst.ticker, r);
    if (!card || !document.body.contains(card)) return;
    const tr = card.querySelector(`tr.pos-row[data-ticker="${cssEsc(inst.ticker)}"]`);
    if (!tr) return;
    const tdT = tr.querySelector("[data-vs-tir]"), tdP = tr.querySelector("[data-vs-par]");
    if (tdT) tdT.innerHTML = celdaVsMedia("tir", inst);
    if (tdP) tdP.innerHTML = celdaVsMedia("par", inst);
  }));
}

// Lo que necesitan Rotación y las Oportunidades de Mi Portafolio (premium/rotacion.js): emisor y nota de cada ON.
async function optsRotacion() {
  let doc = null;
  try { doc = await loadEmisores(); } catch {}
  const em = (x) => (doc ? emisorDeInstrumento(doc, x) : null);
  const notaDe = (x) => (doc ? notaON(doc, x)?.nota || null : null);   // la misma nota de #/calificaciones
  return { emisorDe: (x) => em(x)?.id || null, emisorNombre: (x) => em(x)?.nombre || "", notaDe, livePx: livePxSimbolo };
}
// Oportunidades de rotación de las tenencias (premium/rotacion.js, solo con sesión).
async function addOportunidades(positions) {
  const el = document.getElementById("port-oport");
  if (!el || !DB) return;
  const tenidas = positions.filter((pos) => positionTotals(pos.lots) > 0).map((pos) => pos.inst);
  const [opts, mod] = await Promise.all([optsRotacion(), premium("rotacion").catch(() => null)]);
  if (!mod || document.getElementById("port-oport") !== el) return;
  mod.renderOportunidades(el, DB.items, tenidas, opts);
}

function renderPositionsTable(positions, p) {
  // Columnas de resultado y fila Total: helpers de portatotal.js (los comparte Sub-portafolios).
  const tot = nuevoTotal();
  const rows = positions.map((pos) => {
    const { inst, lots } = pos;
    const px = priceOf(pos); // precio dirty: vivo, o de planilla si no hay cotización
    // TIR (histórica): la de toda la especie, con lo ya vendido y los cupones cobrados (cajaEspecie, pedido de
    // Fabricio 21/12/2026). El resto de las columnas sigue siendo de lo que queda. El Total junta esos flujos.
    const caja = pos.compras ? cajaEspecie(pos.compras, pos.ventas, metodoCosto(), pos.cashflow, px) : null;
    const pnl0 = positionPnL(inst, lots, px, pos.cashflow);
    const pnl = caja && caja.flujos ? { ...pnl0, tir: caja.tir, diasTenencia: caja.dias, flujosTir: caja.flujos } : pnl0;
    const conFlujo = !!pos.cashflow;
    sumarTotal(tot, pnl, conFlujo);
    return `<tr class="pos-row" data-ticker="${esc(inst.ticker)}">
      <td class="l"><button class="exp-btn" data-exp aria-label="ver compras">▸</button></td>
      <td class="l" data-go><div class="tk">${esc(inst.tickerD || inst.ticker)}</div><div class="nm">${esc(inst.nombre)}</div></td>
      <td>${fmtInt(pnl.totalNom)}</td>
      <td>${pnl.avgPrice != null ? fmt(pnl.avgPrice) : "—"}</td>
      <td>${fmt(px)}</td>
      <td data-vs-tir>${celdaVsMedia("tir", inst)}</td>
      <td data-vs-par>${celdaVsMedia("par", inst)}</td>
      <td><b>${pnl.marketValue != null ? "USD " + fmtInt(pnl.marketValue) : "—"}</b></td>
      ${celdasResultado(pnl, conFlujo)}
      <td><button class="btn ghost sm" data-del="${esc(pos.key || inst.ticker)}" title="Eliminar la posición con sus compras y ventas">✕</button></td>
    </tr>
    <tr class="lot-row" data-lots="${esc(inst.ticker)}" hidden><td colspan="13">${opsPanel(pos, px, pos.cashflow)}</td></tr>`;
  }).join("");

  const pie = positions.length > 1 && tot.conPnl ? `<tfoot><tr class="pos-total">
      <td></td><td class="l"><b>Total</b></td><td></td><td></td><td></td><td></td><td></td>
      <td><b>USD ${fmtInt(tot.mv)}</b></td>
      ${celdasTotal(tot)}
      <td></td></tr></tfoot>` : "";

  const vsTit = sesion() ? ` Entre paréntesis, si está por arriba o por debajo de su media de las últimas ${MEDIA_RUEDAS} ruedas (pasá el mouse para ver la media).` : "";
  if (!positions.length) {
    document.getElementById("pos-card").innerHTML = `<div class="empty" style="padding:18px">Sin tenencias abiertas: todo lo que compraste ya está vendido (ver Resultados realizados).</div>`;
    return;
  }
  document.getElementById("pos-card").innerHTML = `<table class="pos-table">
    <thead><tr><th></th><th class="l">Instrumento</th><th>Nominales</th><th>PPC</th><th>P. actual</th>
      <th title="TIR al precio de hoy (la misma del listado).${vsTit}">TIR actual</th>
      <th title="Paridad = precio dirty ÷ valor técnico × 100, al precio de hoy.${sesion() ? ` Entre paréntesis, cara si está por arriba de su media de las últimas ${MEDIA_RUEDAS} ruedas y barata si está por debajo.` : ""}">Paridad</th>
      <th>Valor Mdo.</th>
      ${TH_RESULTADO_HIST}
      <th></th></tr></thead>
    <tbody>${rows}</tbody>${pie}</table>`;

  const card = document.getElementById("pos-card");
  card.querySelectorAll("[data-go]").forEach((td) => td.addEventListener("click", () =>
    location.hash = `#/bond/${td.closest("tr").dataset.ticker}`));
  card.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", (e) => {
    e.stopPropagation();
    borrarEspecie(b.dataset.del);
  }));
  card.querySelectorAll("[data-exp]").forEach((b) => b.addEventListener("click", () => {
    const tk = b.closest("tr").dataset.ticker;
    const panel = card.querySelector(`tr[data-lots="${cssEsc(tk)}"]`);
    panel.hidden = !panel.hidden;
    b.textContent = panel.hidden ? "▸" : "▾";
    if (panel.hidden) _panelAbierto = null;
  }));
  wireOps(card);
}

// Panel de cada especie (se abre con ▸): el registro de operaciones (compras y ventas por fecha, con la tenencia
// después de cada una y el resultado de cada venta), el formulario para cargar una compra o una venta con sus
// gastos, y el resumen. esp = { key, inst, compras, ventas, lots (lo que queda, aplicarVentas), cashflow? }.
// Cálculos en js/operaciones.js (pedido de Fabricio 15/12/2026).
let _panelAbierto = null;   // especie cuyo panel queda abierto después de guardar (renderPortfolio redibuja todo)
const numAR = (s) => {      // "1.234,56" | "1234.56" | "1.000" (miles) → número; vacío o inválido → null
  let t = String(s ?? "").trim().replace(/\s|US\$|USD|\$|%/gi, "");
  if (!t) return null;
  if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, "");
  const v = parseFloat(t);
  return isFinite(v) ? v : null;
};
const fechaCorta = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "sin fecha");
const usdSgn = (v) => (v == null ? "—" : `<span class="${v >= 0 ? "pos" : "neg"}">${v >= 0 ? "+" : "−"}USD ${fmt(Math.abs(v))}</span>`);
function gastosTxt(f) {
  if (!f.gastos) return '<span class="muted">—</span>';
  const g = f.gastosIn;
  const det = !g ? "" : g.modo === "pct" ? `${fmt(g.valor)}%` : g.modo === "ars" ? `$ ${fmt(g.valor)} a MEP ${fmt(g.tc)}` : "";
  return `USD ${fmt(f.gastos)}${det ? ` <small class="muted">(${esc(det)})</small>` : ""}`;
}
function tituloVenta(r) {
  if (!r || r.resultado == null) return "Falta el precio de alguna compra: sin costo no hay resultado";
  return `Venta neta USD ${fmt(r.neto)} − costo USD ${fmt(r.costo)} (${METODOS[metodoCosto()]}, con gastos de compra) + cupones y amortizaciones cobrados sobre lo vendido USD ${fmt(r.cobrado)} (filas Cupón) = ${r.resultado >= 0 ? "+" : "−"}USD ${fmt(Math.abs(r.resultado))}${r.tir != null ? ` · TIR ${fmt(r.tir)}% anual` : ""}`;
}

// Fila de un cobro de cupón y/o amortización (calculada desde el cronograma: no se borra). El monto ya está
// dentro del resultado de la venta (lo vendido) o del no realizado (lo que queda): no va en Resultado.
function filaCobro(f) {
  const tipo = f.amort && f.interes ? "Cupón + amort." : f.amort ? "Amortización" : "Cupón";
  const det = `USD ${fmt(f.porCien, 4)} cada 100 VN${f.interes ? ` · interés ${fmt(f.interes, 4)}${f.tasa != null ? ` (tasa ${fmt(f.tasa)}% anual)` : ""}` : ""}${f.amort ? ` · amortización ${fmt(f.amort, 4)}` : ""}`;
  const cuenta = `${fmtInt(f.vn)} VN × ${fmt(f.porCien, 4)} ÷ 100 = USD ${fmt(f.monto)}${f.cupon && f.capital ? ` (interés USD ${fmt(f.cupon)} + capital USD ${fmt(f.capital)})` : ""}`;
  return `<tr class="op-cobro">
      <td class="l">${fechaCorta(f.fecha)}</td>
      <td class="l"><span class="op-tag cob" title="Pago del cronograma del bono sobre los nominales que tenías ese día (las compras de ese mismo día no lo cobran; las ventas de ese día sí)">${tipo}</span></td>
      <td title="Nominales que cobraron este pago">${fmtInt(f.vn)}</td>
      <td title="${esc(det)}">${fmt(f.porCien, 4)} <small class="muted">c/100</small></td>
      <td title="${esc(cuenta)}"><span class="pos">+USD ${fmt(f.monto)}</span></td>
      <td><span class="muted">—</span></td>
      <td title="Ya está sumado en el resultado de la venta (si esos nominales se vendieron) o en el no realizado (si siguen)."><span class="muted">incluido</span></td>
      <td>${fmtInt(f.tenencia)}</td>
      <td></td>
    </tr>`;
}
// Pie del registro: toda la plata de la especie (cajaEspecie en operaciones.js). Cierra con realizado + no realizado.
function pieCaja(c, px, cashflow) {
  if (!c.nCompras) return "";
  const usd = (v, s) => (v == null ? '<span class="muted">—</span>' : `${s}USD ${fmt(Math.abs(v))}`);
  const fila = (k, v, nota = "", cls = "") => `<tr class="${cls}"><td class="l" colspan="4">${k}</td><td>${v}</td><td class="l" colspan="4">${nota ? `<small class="muted">${nota}</small>` : ""}</td></tr>`;
  const n = (x, uno, varios) => `${x} ${x === 1 ? uno : varios}`;
  const filas = [
    fila(`Pagado en compras <small class="muted">(${n(c.nCompras, "compra", "compras")}${c.gCompra ? `, con USD ${fmt(c.gCompra)} de gastos` : ""})</small>`, usd(c.pagado, "−")),
    c.nVentas ? fila(`Cobrado en ventas <small class="muted">(${n(c.nVentas, "venta", "ventas")}, neto${c.gVenta ? ` de USD ${fmt(c.gVenta)}` : ""} de gastos)</small>`, usd(c.ventasNetas, "+")) : "",
    fila(`Cobrado en cupones y amortizaciones <small class="muted">(${cashflow ? n(c.nCobros, "pago", "pagos") : "cargando el cronograma"})</small>`, cashflow ? usd(c.cobrado, "+") : usd(null)),
    c.vnHoy > 0 ? fila(`Valor hoy de lo que queda <small class="muted">(${fmtInt(c.vnHoy)} VN a ${px != null ? fmt(px) : "—"})</small>`, usd(c.valorHoy, "+")) : "",
  ];
  const res = c.resultado == null ? '<span class="muted">—</span>' : `<b>${usdSgn(c.resultado)}</b>`;
  const pct = c.pct != null ? `${c.pct >= 0 ? "+" : ""}${fmt(c.pct)}% sobre lo pagado` : "";
  const tir = c.tir != null && c.dias >= TIR_MIN_DIAS ? `TIR (histórica) ${fmt(c.tir)}% anual` : c.resultado != null && c.dias != null && c.dias < TIR_MIN_DIAS ? `TIR: menos de ${TIR_MIN_DIAS} días` : "";
  const motivo = c.resultado != null ? "" : !cashflow ? "falta el cronograma" : c.vnHoy > 0 && px == null ? "falta el precio de hoy" : "falta el precio de alguna operación";
  filas.push(fila(`<b>Resultado total</b> <small class="muted">= realizado + no realizado</small>`, res, [pct, tir, motivo].filter(Boolean).join(" · "), "caja-res"));
  return `<tfoot class="caja-pie">${filas.join("")}</tfoot>`;
}

function opsPanel(esp, px, cashflow) {
  const inst = esp.inst || { ticker: esp.key, nombre: "" };
  const key = esp.key || inst.ticker;
  const filas = historial(esp.compras, esp.ventas, metodoCosto(), cashflow);
  const queda = positionTotals(esp.lots);
  const caja = cajaEspecie(esp.compras, esp.ventas, metodoCosto(), cashflow, px);
  const rows = filas.map((f) => {
    if (f.tipo === "cobro") return filaCobro(f);
    const vta = f.tipo === "venta", r = f.r;
    return `<tr class="${vta ? "op-venta" : ""}">
      <td class="l">${f.fecha ? fechaCorta(f.fecha) : '<span class="muted">sin fecha</span>'}</td>
      <td class="l"><span class="op-tag ${vta ? "vta" : "cpa"}">${vta ? "Venta" : "Compra"}</span></td>
      <td>${fmtInt(f.vn)}</td>
      <td>${f.precio != null ? fmt(f.precio) : '<span class="muted">—</span>'}</td>
      <td>${f.monto != null ? "USD " + fmt(f.monto) : "—"}</td>
      <td>${gastosTxt(f)}</td>
      <td title="${esc(vta ? tituloVenta(r) : "")}">${vta ? (r && r.resultado != null ? `${usdSgn(r.resultado)} <small class="muted">(${r.pct >= 0 ? "+" : ""}${fmt(r.pct)}%)</small>` : '<span class="muted">—</span>') : ""}</td>
      <td>${fmtInt(f.tenencia)}</td>
      <td><button class="btn ghost sm" ${vta ? `data-delvta="${esc(key)}|${f.j}"` : `data-dellot="${esc(key)}|${f.idx}"`} title="Borrar esta ${vta ? "venta" : "compra"}">✕</button></td>
    </tr>`;
  }).join("");
  const real = esp.ventas.length ? sumarRealizado(aplicarVentas(esp.compras, esp.ventas, metodoCosto()).asign.map((a) => resultadoVenta(a, cashflow))) : null;
  const sign = (v) => (v >= 0 ? "+" : "");
  const pnl = queda > 0 ? positionPnL(inst, esp.lots, px, cashflow) : null;
  const stats = [
    ...(pnl ? [
      lotStat("Costo de lo que queda", pnl.cost ? "USD " + fmtInt(pnl.cost) : "—"),
      lotStat("PPC (dirty)", pnl.avgPrice != null ? fmt(pnl.avgPrice) : "—"),
      lotStat("PnL precio", pnl.pnlPrice == null ? "—" : `<span class="${pnl.pnlPrice >= 0 ? "pos" : "neg"}">${sign(pnl.pnlPrice)}${fmtInt(pnl.pnlPrice)} (${sign(pnl.pnlPricePct)}${fmt(pnl.pnlPricePct)}%)</span>`),
      lotStat("Cobrado (cupón+amort)", pnl.income ? "USD " + fmtInt(pnl.income) : "USD 0"),
      lotStat("Resultado no realizado", pnl.total == null ? "—" : `<span class="${pnl.total >= 0 ? "pos" : "neg"}">${sign(pnl.total)}${fmtInt(pnl.total)} (${sign(pnl.totalPct)}${fmt(pnl.totalPct)}%)</span>`),
      lotStat("TIR (histórica)", cashflow && caja.flujos ? celdaTir(caja.tir, caja.dias) : "—"),
    ] : []),
    ...(real ? [lotStat(`Realizado (${real.n} venta${real.n === 1 ? "" : "s"})`, real.completo || real.costo ? `${usdSgn(real.resultado)}${real.pct != null ? ` <small>(${sign(real.pct)}${fmt(real.pct)}%)</small>` : ""}` : "—")] : []),
  ].join("");
  const gUlt = (() => { try { return JSON.parse(localStorage.getItem("clubfci.gastosUlt")) || {}; } catch { return {}; } })();
  const modo = ["pct", "usd", "ars"].includes(gUlt.modo) ? gUlt.modo : "pct";
  return `
    <div class="lots">
      <div class="lots-grid">
        <table class="lots-table ops-table">
          <thead><tr><th class="l">Fecha</th><th class="l">Operación</th><th>Nominales</th><th>Precio (dirty)</th><th>Monto</th><th>Gastos</th><th title="Solo en las ventas: venta neta − costo de lo vendido + cobrado sobre eso. Pasá el mouse por cada una para ver la cuenta.">Resultado</th><th title="Nominales que quedan después de la operación">Tenencia</th><th></th></tr></thead>
          <tbody>${rows || `<tr><td class="l muted" colspan="9">Sin operaciones</td></tr>`}</tbody>
          ${pieCaja(caja, px, cashflow)}
        </table>
        <form class="lot-form op-form" data-op="${esc(key)}" novalidate>
          <div class="op-sw" role="group" aria-label="Tipo de operación"><button type="button" data-tipo="compra" class="on" aria-pressed="true">Compra</button><button type="button" data-tipo="venta" aria-pressed="false"${queda > 0 ? "" : " disabled title=\"No hay nominales para vender\""}>Venta</button></div>
          <div><label>Fecha</label><input type="date" name="fecha" value="${todayISO()}" max="${todayISO()}"></div>
          <div><label>Precio dirty</label><input name="precio" inputmode="decimal" placeholder="${px != null ? fmt(px) : "ej. 100,50"}"></div>
          <div><label>Nominales <button type="button" class="op-todo" hidden title="Vender todo lo que tenés a esa fecha">todo</button></label><input name="nominales" inputmode="numeric" placeholder="ej. ${nominalesPorDefecto(inst)}"></div>
          <div><label title="Comisión y derechos del bróker. En %, sobre el monto; en pesos, se pasan a dólares al MEP del día de la operación">Gastos (opc.)</label><span class="gst-in"><input name="gval" inputmode="decimal" placeholder="0" value="${modo === "pct" && gUlt.valor > 0 ? fmt(gUlt.valor) : ""}"><select name="gmodo" class="sel" aria-label="Unidad de los gastos">
            <option value="pct"${modo === "pct" ? " selected" : ""}>%</option><option value="usd"${modo === "usd" ? " selected" : ""}>USD</option><option value="ars"${modo === "ars" ? " selected" : ""}>$ pesos</option></select></span></div>
          <div class="gst-tc" hidden><label>MEP del día</label><input name="gtc" inputmode="decimal"></div>
          <button class="btn sm" type="submit">+ Agregar compra</button>
          <div class="op-msg muted" aria-live="polite"></div>
        </form>
      </div>
      <div class="lots-summary">${stats}</div>
    </div>`;
}
function lotStat(k, v) { return `<div class="lot-stat"><span class="k">${k}</span><span class="v">${v}</span></div>`; }

// Formularios, borrados y paneles de una tabla (Posiciones o Resultados realizados).
function wireOps(root) {
  root.querySelectorAll("form[data-op]").forEach((form) => {
    const key = form.dataset.op;
    let tipo = "compra";
    const msg = form.querySelector(".op-msg"), enviar = form.querySelector('button[type="submit"]');
    const todo = form.querySelector(".op-todo"), tcBox = form.querySelector(".gst-tc");
    const nomCompra = form.nominales.placeholder;
    const tenencia = () => tenenciaAl(loadPortfolio()[key] || [], loadVentas()[key] || [], form.fecha.value || todayISO());
    const refrescar = () => {
      if (tipo === "venta") {
        const t = tenencia();
        form.nominales.placeholder = String(t);
        msg.textContent = `Tenías ${fmtInt(t)} VN al ${fechaCorta(form.fecha.value || todayISO())}.`;
      } else { form.nominales.placeholder = nomCompra; msg.textContent = ""; }
    };
    form.querySelectorAll("[data-tipo]").forEach((b) => b.addEventListener("click", () => {
      tipo = b.dataset.tipo;
      form.querySelectorAll("[data-tipo]").forEach((x) => { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", String(x === b)); });
      enviar.textContent = tipo === "venta" ? "Registrar venta" : "+ Agregar compra";
      todo.hidden = tipo !== "venta";
      form.classList.toggle("es-venta", tipo === "venta");
      refrescar();
    }));
    todo.addEventListener("click", () => { form.nominales.value = String(tenencia()); });
    // gastos en pesos: MEP del día de la operación (editable)
    const mep = async () => {
      tcBox.hidden = form.gmodo.value !== "ars";
      if (tcBox.hidden || form.gtc.dataset.manual) return;
      const f = form.fecha.value || todayISO();
      form.gtc.value = ""; form.gtc.placeholder = "buscando…";
      const m = await mepDelDia(f).catch(() => null);
      if ((form.fecha.value || todayISO()) !== f) return;   // cambió la fecha mientras buscaba
      if (m) { form.gtc.value = fmt(m.valor); form.gtc.title = `MEP del ${fechaCorta(m.fecha)} (${m.fuente}); podés cambiarlo`; }
      else { form.gtc.placeholder = "cargalo"; form.gtc.title = "No se pudo bajar el MEP: cargalo a mano"; }
    };
    form.gtc.addEventListener("input", () => { form.gtc.dataset.manual = "1"; });
    form.gmodo.addEventListener("change", mep);
    form.fecha.addEventListener("change", () => { delete form.gtc.dataset.manual; mep(); refrescar(); });
    mep();

    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const error = (t) => { msg.innerHTML = `<span class="neg">${esc(t)}</span>`; };
      const fecha = form.fecha.value || null;
      const precio = numAR(form.precio.value);
      const nominales = numAR(form.nominales.value);
      if (!(nominales > 0)) return error(`Ingresá los nominales de la ${tipo}.`);
      if (fecha && fecha > todayISO()) return error("La fecha no puede ser posterior a hoy.");
      let gIn = null;
      if (form.gval.value.trim()) {
        gIn = { modo: form.gmodo.value, valor: numAR(form.gval.value) };
        if (gIn.modo === "ars") gIn.tc = numAR(form.gtc.value);
        if (!(gIn.valor > 0)) return error("Revisá los gastos.");
        if (gIn.modo === "ars" && !(gIn.tc > 0)) return error("Falta el MEP para pasar los pesos a dólares.");
        if (gIn.modo === "pct" && precio == null) return error("Para cargar los gastos en % hace falta el precio.");
      }
      const op = { fecha, precio, nominales };
      if (gIn) { op.gastos = +gastosUSD(gIn, precio != null ? (precio * nominales) / 100 : null).toFixed(4); op.gastosIn = gIn; }
      const pp = loadPortfolio(), vv = loadVentas();
      if (tipo === "compra") {
        (pp[key] = pp[key] || []).push(op);
        toast("Compra agregada");
      } else {
        if (!fecha) return error("La venta necesita la fecha.");
        if (precio == null) return error("La venta necesita el precio.");
        const nueva = { id: nuevoId(), ...op };
        const vs = (vv[key] || []).concat([nueva]);
        const mal = ventaSinTenencia(pp[key] || [], vs);
        if (mal) return error(mal.venta === nueva
          ? `Vendés más de lo que tenías al ${fechaCorta(fecha)} (${fmtInt(tenenciaAl(pp[key] || [], vv[key] || [], fecha))} VN).`
          : `Con esta venta no alcanzan los nominales para la venta del ${fechaCorta(mal.venta.fecha)}.`);
        vv[key] = vs;
        toast(nominales >= tenenciaAl(pp[key] || [], vv[key].filter((v) => v !== nueva), fecha) ? "Venta registrada: posición cerrada" : "Venta registrada");
      }
      try { if (gIn) localStorage.setItem("clubfci.gastosUlt", JSON.stringify({ modo: gIn.modo, valor: gIn.modo === "pct" ? gIn.valor : null })); } catch {}
      guardarTodo(pp, vv);
      _panelAbierto = key;
      renderPortfolio();
    });
  });
  root.querySelectorAll("[data-dellot]").forEach((b) => b.addEventListener("click", () => {
    const [key, idx] = b.dataset.dellot.split("|");
    const pp = loadPortfolio(), vv = loadVentas();
    const lots = (pp[key] || []).slice();
    const l = lots.splice(+idx, 1)[0];
    if (!l) return;
    if (ventaSinTenencia(lots, vv[key] || [])) { toast("Esa compra ya está vendida: borrá antes la venta"); return; }
    if (!confirm(`¿Borrar la compra del ${fechaCorta(l.fecha)} (${fmtInt(l.nominales)} VN)?`)) return;
    if (lots.length) pp[key] = lots; else delete pp[key];
    guardarTodo(pp, vv); _panelAbierto = key; renderPortfolio();
  }));
  root.querySelectorAll("[data-delvta]").forEach((b) => b.addEventListener("click", () => {
    const [key, j] = b.dataset.delvta.split("|");
    const pp = loadPortfolio(), vv = loadVentas();
    const vs = (vv[key] || []).slice();
    const v = vs.splice(+j, 1)[0];
    if (!v || !confirm(`¿Borrar la venta del ${fechaCorta(v.fecha)} (${fmtInt(v.nominales)} VN)? Los nominales vuelven a la tenencia.`)) return;
    if (vs.length) vv[key] = vs; else delete vv[key];
    guardarTodo(pp, vv); _panelAbierto = key; renderPortfolio();
  }));
  // el panel que se estaba usando queda abierto después de guardar (si la especie sigue en Posiciones, solo ahí)
  if (_panelAbierto) {
    const sel = `form[data-op="${cssEsc(_panelAbierto)}"]`;
    const enPos = document.querySelector(`#pos-card ${sel}`);
    const f = root.querySelector(sel);
    const tr = f && (!enPos || root.contains(enPos)) ? f.closest("tr.lot-row") : null;
    if (tr) {
      tr.hidden = false;
      const b = tr.previousElementSibling && tr.previousElementSibling.querySelector("[data-exp]");
      if (b) b.textContent = "▾";
    }
  }
}

// Posición entera (botón ✕ de la fila): sus compras y sus ventas.
function borrarEspecie(key) {
  const pp = loadPortfolio(), vv = loadVentas();
  const nc = (pp[key] || []).length, nv = (vv[key] || []).length;
  if (!confirm(`¿Eliminar ${key} con ${nc} compra${nc === 1 ? "" : "s"}${nv ? ` y ${nv} venta${nv === 1 ? "" : "s"}` : ""}? No se puede deshacer.`)) return;
  delete pp[key]; delete vv[key];
  guardarTodo(pp, vv); renderPortfolio();
}

// Resultados realizados: una fila por especie con ventas (cerradas o parciales), con su registro al abrirla,
// y el total realizado + el no realizado de las tenencias.
function renderRealizado(conVentas, positions) {
  const el = document.getElementById("port-real");
  if (!el) return;
  if (!conVentas.length) { el.innerHTML = ""; return; }
  const metodo = metodoCosto();
  const todas = [];
  const filas = conVentas.map((x) => {
    const ap = aplicarVentas(x.compras, x.ventas, metodo);
    const rs = ap.asign.map((a) => resultadoVenta(a, x.cashflow));
    todas.push(...rs);
    return { x, t: sumarRealizado(rs), queda: positionTotals(ap.abiertos) };
  });
  const T = sumarRealizado(todas);
  const sign = (v) => (v >= 0 ? "+" : "");
  const pctTxt = (v) => (v == null ? "" : ` <small>(${sign(v)}${fmt(v)}%)</small>`);
  const res = (t) => (t.costo || t.completo ? `${usdSgn(t.resultado)}${pctTxt(t.pct)}` : '<span class="muted">falta precio</span>');
  const tir = (t) => (t.tir != null ? celdaTir(t.tir, t.dias) : '<span class="muted">—</span>');
  const rows = filas.map(({ x, t, queda }) => {
    const inst = x.inst || { ticker: x.key, nombre: "" };
    const px = x.inst ? priceOf({ inst: x.inst, livePrice: x.inst.livePx ?? null, cashflow: x.cashflow }) : null;
    return `<tr class="pos-row" data-ticker="${esc(inst.ticker)}">
      <td class="l"><button class="exp-btn" data-exp aria-label="ver operaciones">▸</button></td>
      <td class="l"><div class="tk">${esc(inst.tickerD || inst.ticker)}</div><div class="nm">${esc(inst.nombre || "")}</div></td>
      <td>${fmtInt(t.vn)}</td>
      <td>${t.costo ? "USD " + fmtInt(t.costo) : "—"}</td>
      <td>USD ${fmtInt(t.neto)}${t.gastos ? `<div class="nm">gastos ${fmt(t.gastos)}</div>` : ""}</td>
      <td>${x.cashflow ? "USD " + fmtInt(t.cobrado) : "—"}</td>
      <td><b>${res(t)}</b></td>
      <td>${tir(t)}</td>
      <td class="l">${queda > 0 ? `<span class="muted">parcial · quedan ${fmtInt(queda)} VN</span>` : "cerrada"}</td>
      <td><button class="btn ghost sm" data-del="${esc(x.key)}" title="Eliminar la especie con sus compras y ventas">✕</button></td>
    </tr>
    <tr class="lot-row" data-lots="${esc(inst.ticker)}" hidden><td colspan="10">${opsPanel(x, px, x.cashflow)}</td></tr>`;
  }).join("");
  // no realizado: el de las tenencias (igual que la fila Total de Posiciones)
  const nr = nuevoTotal();
  for (const pos of positions) sumarTotal(nr, positionPnL(pos.inst, pos.lots, priceOf(pos), pos.cashflow), !!pos.cashflow);
  const noReal = nr.conPnl && nr.completo ? nr.pnl + nr.inc : null;
  const pie = `<tfoot><tr class="pos-total"><td></td><td class="l"><b>Total realizado</b></td><td>${fmtInt(T.vn)}</td><td>USD ${fmtInt(T.costo)}</td><td>USD ${fmtInt(T.neto)}</td><td>USD ${fmtInt(T.cobrado)}</td><td><b>${res(T)}</b></td><td>${tir(T)}</td><td colspan="2"></td></tr></tfoot>`;
  el.innerHTML = `
    <div class="section-title">Resultados realizados <span class="muted" style="font-weight:500;text-transform:none;letter-spacing:0">· ventas, con el costo por ${METODOS[metodo]}</span></div>
    <div class="card table-wrap" id="real-card"><table class="pos-table">
      <thead><tr><th></th><th class="l">Instrumento</th><th>VN vendidos</th>
        <th title="Lo que costó lo vendido: precio de compra × nominales ÷ 100 más los gastos de esas compras (${METODOS[metodo]}).">Costo</th>
        <th title="Precio de venta × nominales ÷ 100 menos los gastos de la venta.">Venta neta</th>
        <th title="Cupones y amortizaciones cobrados sobre lo vendido, entre cada compra y la venta.">Cobrado</th>
        <th title="Venta neta − costo + cobrado. Entre paréntesis, % sobre el costo.">Resultado</th>
        <th title="TIR anual (XIRR): compras, cobros y ventas en sus fechas. Con menos de 30 días no se muestra.">TIR</th>
        <th class="l">Estado</th><th></th></tr></thead>
      <tbody>${rows}</tbody>${pie}</table>
      <div class="real-tot">Resultado total del portafolio: realizado <b>${T.costo || T.completo ? usdSgn(T.resultado) : "—"}</b> + no realizado de las tenencias <b>${noReal != null ? usdSgn(noReal) : "—"}</b> = <b>${noReal != null && (T.costo || T.completo) ? usdSgn(T.resultado + noReal) : "—"}</b></div>
    </div>`;
  const card = document.getElementById("real-card");
  card.querySelectorAll("[data-exp]").forEach((b) => b.addEventListener("click", () => {
    const panel = card.querySelector(`tr[data-lots="${cssEsc(b.closest("tr").dataset.ticker)}"]`);
    panel.hidden = !panel.hidden;
    b.textContent = panel.hidden ? "▸" : "▾";
    if (panel.hidden) _panelAbierto = null;
  }));
  card.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", () => borrarEspecie(b.dataset.del)));
  wireOps(card);
}

// Escapa un ticker para usarlo en un selector CSS de atributo.
function cssEsc(s) { return String(s).replace(/["\\]/g, "\\$&"); }

/* ============================= PREMIUM =================================== */
// Análisis premium de cada bono: el código está en premium/premium.js, que el servidor entrega solo
// con sesión. Sin sesión, la pantalla de ingreso.
const ctxPremium = () => ({ app, DB, findInstrument, esc, fmt, fmtInt, renderTopbar, PIE, addRatio, cashflowApp, getQuote, getHistory, vtSeries, yieldAtDate, spreadInfo, isoLocal, sliceByRange, RANGES, rangeStartIndex, sma, mapPaymentsToChart, candleChartSVG, lineChartSVG, volumeSVG, xAxis, wireTooltip, multiLineChartSVG });
async function renderPremium(ticker, params = new URLSearchParams()) {
  if (!sesion()) { renderTopbar(null); return renderIngreso(app, location.hash, "El análisis premium es para usuarios registrados."); }
  const { renderPremiumPage } = await import("@clubfci/premium/premium.js");
  return renderPremiumPage(ctxPremium(), ticker, params);
}

/* ================================ ROUTER ================================= */
// Sesión y portafolio del usuario antes del primer render (sin pista de sesión no consulta nada).
const INICIO = cargarSesion().then(() => cargarPortafolioServidor()).catch(() => {});
const pedirIngreso = (motivo) => { renderTopbar("ingresar"); return renderIngreso(app, location.hash, motivo); };

async function router() {
  const hash = location.hash || "#/";
  cerrarFiltro();
  await INICIO;
  if (hash.startsWith("#/ingresar")) {
    if (sesion()) { location.hash = "#/portafolio"; return; }
    return pedirIngreso();
  }
  if (hash.startsWith("#/cuenta")) {
    if (!sesion()) return pedirIngreso("Iniciá sesión para ver tu cuenta.");
    renderTopbar("cuenta");
    const { renderCuenta } = await premium("cuenta");
    return renderCuenta(app, sesion(), { toast });
  }
  const mf = hash.match(/^#\/fci(?:\/([^/?]+))?/);
  if (mf) {   // no depende del Sheet: no esperar a DB
    renderTopbar("fci");
    return renderFci(app, mf[1] ? decodeURIComponent(mf[1]) : null);
  }
  if (hash.startsWith("#/metodologia")) {   // página estática: no espera a DB
    renderTopbar(null);
    return renderMetodologia(app);
  }
  if (hash.startsWith("#/liquidez")) {   // tampoco depende del universo
    renderTopbar("liq");
    return renderLiquidez(app, (hash.split("/")[2] || "").split("?")[0]);
  }
  if (hash.startsWith("#/riesgo-pais")) {   // carga el universo por su cuenta (solo usa los 6 Globales)
    // Sin pestaña propia en la nav (sumarla desbordaba la barra a 1300px): se entra por el chip
    // "Riesgo País" de la barra y por la curva soberana.
    renderTopbar("rp");
    return renderRiesgoPais(app);
  }
  const mfin = hash.match(/^#\/finalizadas(?:\/([^/?]+))?/);
  if (mfin) {   // archivo de ON terminadas: no depende del universo vigente
    renderTopbar("list");
    return renderFinalizadas(app, mfin[1] ? decodeURIComponent(mfin[1]) : null, { getHistory });
  }
  if (!DB) {
    app.innerHTML = `<div class="loader"><div class="spin"></div> Cargando datos…</div>`;
    try { DB = await loadInstruments(); }
    catch (e) { app.innerHTML = `<div class="empty"><h3>Error al cargar datos</h3><p class="muted">${esc(e.message)}</p><p class="muted">Verificá tu conexión o que el Sheet siga siendo público.</p></div>`; return; }
  }
  const ms = hash.match(/^#\/sectores(?:\/([^/?]+))?/);
  if (ms) {
    renderTopbar("sect");
    await ensureLivePrices();   // TIR y duration al precio vivo
    return renderSectores(app, DB.items, ms[1] ? decodeURIComponent(ms[1]) : null);
  }
  const mc = hash.match(/^#\/calificaciones(?:\/([^/?]+))?/);
  if (mc) {
    renderTopbar("calif");
    await ensureLivePrices();   // TIR y duration al precio vivo
    return renderCalificaciones(app, DB.items, mc[1] ? decodeURIComponent(mc[1]) : null);
  }
  const mk = hash.match(/^#\/calendario(?:\/([^/?]+))?/);
  if (mk) {
    renderTopbar("cal");
    return renderCalendario(app, DB.items, mk[1] ? decodeURIComponent(mk[1]) : null);
  }
  const me = hash.match(/^#\/emisor\/([^/?]+)/);
  if (me || hash.startsWith("#/emisores")) {
    renderTopbar("emis");
    await ensureLivePrices();
    return renderEmisores(app, me ? decodeURIComponent(me[1]) : null, DB.items);
  }
  const mp = hash.match(/^#\/bond\/([^/?]+)\/premium(?:\?(.*))?$/);
  if (mp) { await ensureLivePrices(); return renderPremium(decodeURIComponent(mp[1]), new URLSearchParams(mp[2] || "")); }
  const m = hash.match(/^#\/bond\/([^/?]+)(?:\?(.*))?$/);
  if (m) return renderDetail(decodeURIComponent(m[1]), new URLSearchParams(m[2] || ""));
  if (hash.startsWith("#/baratas")) {
    if (!sesion()) return pedirIngreso("Baratas vs su media es para usuarios registrados.");
    renderTopbar("bar");
    await ensureLivePrices();
    const { renderBaratas } = await premium("baratas");
    return renderBaratas(app, DB.items, { livePx: livePxSimbolo });
  }
  if (hash.startsWith("#/rotacion")) {
    if (!sesion()) return pedirIngreso("Rotación es para usuarios registrados.");
    renderTopbar("rot");
    const { renderRotacion } = await premium("rotacion");
    return renderRotacion(app, DB.items, await optsRotacion());
  }
  if (hash.startsWith("#/portafolio/armador")) {   // premium
    if (!sesion()) return pedirIngreso("El Armador de cartera es para usuarios registrados.");
    renderTopbar("port");
    const { renderArmador } = await premium("armador");
    return renderArmador(app, DB.items, { tabs: tabsPortafolio("armador"), loadPortfolio, savePortfolio, toast, sesion: true });
  }
  if (hash.startsWith("#/portafolio/intradiarias")) {   // premium
    if (!sesion()) return pedirIngreso("Las operaciones intradiarias son para usuarios registrados.");
    renderTopbar("port");
    const { renderIntradiarias } = await premium("intradiarias");
    return renderIntradiarias(app, DB.items, { tabs: tabsPortafolio("intra"), toast, sesion: true });
  }
  const msub = hash.match(/^#\/portafolio\/sub(?:\/([^/?]+))?/);
  if (msub) {   // premium
    if (!sesion()) return pedirIngreso("Los sub-portafolios son para usuarios registrados.");
    renderTopbar("port");
    const { renderSubportafolios } = await premium("subportafolios");
    return renderSubportafolios(app, DB.items, { tabs: tabsPortafolio("sub"), loadPortfolio, savePortfolio, toast, sesion: true, posiciones: armarPosiciones }, msub[1] ? decodeURIComponent(msub[1]) : null);
  }
  if (hash.startsWith("#/portafolio")) return renderPortfolio();
  return renderList();
}

window.addEventListener("hashchange", router);
// El script es `type="module"` (difiere hasta que el DOM está listo), así que
// alcanza con arrancar una sola vez: sumar DOMContentLoaded disparaba un segundo
// render en paralelo y duplicaba todos los fetches iniciales.
router();

/* ============================== DISCLAIMER ================================ */
(() => {
  const KEY = "disclaimer-dismissed-v1";
  const bar = document.getElementById("disclaimer-bar");
  if (!bar) return;
  if (localStorage.getItem(KEY)) bar.classList.add("hidden");
  document.getElementById("disclaimer-close")?.addEventListener("click", () => {
    bar.classList.add("hidden");
    localStorage.setItem(KEY, "1");
  });
})();
