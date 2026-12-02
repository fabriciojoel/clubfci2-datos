// Datos compartidos por las sub-pestañas de Liquidez (#/liquidez/...).
//
// Los PAGOS de ON se calculan acá, en el navegador, con el mismo cronograma que usa toda la app
// (data/universo.json -> construirFlujo de js/flujo.js, por cada 100 de VN original) por el monto en
// circulación de cada ON (data/montos_on.json, que arma tools/montos_on.py desde la ficha técnica de
// BYMA). Así, una ON que se carga con tools/on.mjs entra sola en el calendario y en la cobertura.
// Lo que viene de balances y calificadoras está en data/liquidez.json (tools/liquidez_emisores.py).

import { cargarDato } from "./fuente.mjs";
import { cargarConfig } from "./config.mjs";
import { construirFlujo, isoDe } from "./flujo.mjs";

const nf = (d) => new Intl.NumberFormat("es-AR", { minimumFractionDigits: d, maximumFractionDigits: d });
export const fmt = (v, d = 1) => (v == null || !isFinite(v) ? "—" : nf(d).format(v));
export const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
export const mm = (usd, d = 0) => (usd == null ? "—" : fmt(usd / 1e6, d));
export const fecha = (iso) => (iso ? iso.split("-").reverse().join("/") : "—");
export const link = (url, txt) => (url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${txt}</a>` : txt);

export const FUENTES = {
  ficha: "https://open.bymadata.com.ar/",
  tablero: "https://tablero.bymaeduca.com.ar/",
  bcra: "https://www.bcra.gob.ar/PublicacionesEstadisticas/Tipo_de_cambio_mayorista.asp",
  cnv: "https://www.cnv.gov.ar/SitioWeb/Empresas",
  fix: "https://www.fixscr.com/calificaciones",
  moodys: "https://www.moodyslocal.com.ar/",
  mae: "https://marketdata.mae.com.ar/",
};

let _base = null;
export function cargarBase() {
  if (!_base) {
    _base = Promise.all([cargarConfig(), cargarDato("universo.json"), cargarDato("montos_on.json"), cargarDato("liquidez.json")])
      .then(([, uni, montos, liq]) => ({ uni, montos, liq }))
      .catch((e) => { _base = null; throw e; });
  }
  return _base;
}

// ON hard-dollar (las del libro "on", grupo "on", en dólares; sin soberanos ni dólar-linked).
export const esHD = (it) => it.grupo === "on" && it.libro === "on" && it.moneda === "USD";

// Soberanos (Nación, BOPREAL) y subsoberanos (provincias y CABA) en dólares: no entran en las vistas de
// ON; el calendario de pagos los suma si se activa el botón. En pesos (PBA27, PMD26) no.
export const esSobUSD = (it) => it.grupo === "sob" && it.moneda === "USD";
// "on" = ON hard-dollar; "sob" = soberano (Nación y BOPREAL); "prov" = provincia o ciudad.
export const tipoDe = (it) => (esHD(it) ? "on" : it.categoria === "Soberano" ? "sob" : "prov");

// Fecha de cobro: la nominal del cronograma, corrida al lunes si cae en fin de semana (sin feriados).
function diaHabil(dt) {
  const d = new Date(dt.getTime()), w = d.getUTCDay();
  if (w === 6) d.setUTCDate(d.getUTCDate() + 2);
  else if (w === 0) d.setUTCDate(d.getUTCDate() + 1);
  return isoDe(d);
}

// Capital vigente hoy según NUESTRO cronograma, en % del VN original.
function residualHoy(it, filas, hoyIso) {
  let res = it.terminos.residualInicial != null ? it.terminos.residualInicial : 100;
  for (const f of filas) if (isoDe(f.dt) <= hoyIso) res = f.residual;
  return res;
}

// VN "original equivalente" con el que se escalan los flujos (que están por cada 100 de VN original).
// Manda lo que queda EN CIRCULACIÓN según BYMA (montoResidual), repartido con nuestro cronograma:
// base = montoResidual ÷ capital vigente de nuestro cronograma. Si BYMA dice 0, la ON se rescató.
// Sin montoResidual (tablero, carga manual): el monto tal cual. Coincide con montoNominal salvo
// cuando BYMA trae los dos campos incoherentes (YMCIO: nominal 500 M, residual 641 M = 747,8 × 85,7%).
export function baseVN(it, m, filas, hoyIso) {
  if (m.residual == null) return { vn: m.vn, cancelada: false };
  if (m.residual === 0) return { vn: 0, cancelada: true };
  const res = residualHoy(it, filas, hoyIso);
  return res > 0 ? { vn: (m.residual * 100) / res, cancelada: false } : { vn: m.vn, cancelada: false };
}

// Todos los pagos de las ON con monto entre `desde` (excluido) y `hasta` (incluido), en USD.
// Cada pago: { ticker, nombre, ley, fecha, capital, renta, final, vn, fuenteMonto, emisorBYMA }.
// `final` = es el último pago de la ON (capital al vencimiento); si no, la amortización es parcial.
export function pagosEnVentana(uni, montos, desde, hasta, conSob = false) {
  const pagos = [], sinMonto = [], duplicadas = [], canceladas = [];
  for (const it of uni.items.filter(conSob ? (x) => esHD(x) || esSobUSD(x) : esHD)) {
    const tipo = tipoDe(it);
    const m = montos.items[it.ticker];
    if (m && m.fuente === "duplicado") { duplicadas.push({ ticker: it.ticker, nombre: it.nombre, de: m.de }); continue; }
    if (!m || !m.vn) { sinMonto.push({ ticker: it.ticker, nombre: it.nombre }); continue; }
    let filas;
    try { filas = construirFlujo(it.terminos); } catch { continue; }
    const b = baseVN(it, m, filas, desde);
    if (b.cancelada) { canceladas.push({ ticker: it.ticker, nombre: it.nombre, vn: m.vn }); continue; }
    const ult = filas.length ? isoDe(filas[filas.length - 1].dt) : null;
    const k = b.vn / 100;
    for (const f of filas) {
      const d = diaHabil(f.dt);  // como el Calendario de la app: sábado o domingo se cobra el lunes
      if (d <= desde || d > hasta) continue;
      pagos.push({ tipo, emisorU: it.emisor || "", ticker: it.ticker, nombre: it.nombre, ley: it.ley || "", fecha: d, capital: f.amort * k, renta: f.interes * k,
                   final: isoDe(f.dt) === ult && f.amort > 0, vn: b.vn, vigente: m.residual ?? null, fuenteMonto: m.fuente, emisorBYMA: m.emisor || "" });
    }
  }
  return { pagos, sinMonto, duplicadas, canceladas };
}

// Pagos de la ventana agrupados por emisor de liquidez.json: Map id -> { total, capital, renta, ons: Map }.
export function pagosPorEmisor(uni, montos, emisores, desde, hasta) {
  const { pagos } = pagosEnVentana(uni, montos, desde, hasta);
  const por = new Map();
  for (const p of pagos) {
    const e = emisorLiq(emisores, p.ticker);
    if (!e) continue;
    const o = por.get(e.id) || { total: 0, capital: 0, renta: 0, ons: new Map() };
    const on = o.ons.get(p.ticker) || { ticker: p.ticker, nombre: p.nombre, vn: p.vigente ?? p.vn, fuente: p.fuenteMonto, capital: 0, renta: 0 };
    on.capital += p.capital; on.renta += p.renta;
    o.ons.set(p.ticker, on);
    o.capital += p.capital; o.renta += p.renta; o.total += p.capital + p.renta;
    por.set(e.id, o);
  }
  return por;
}

// Capital vigente hoy según NUESTRO cronograma (% del VN original) vs. el que publica BYMA
// (montoResidual / montoNominal): si difieren, el cronograma cargado o la ficha tienen un error.
// No cambia el cálculo (manda el montoResidual de BYMA, ver baseVN), pero conviene revisarlas.
export function controlResidual(uni, montos, hoyIso) {
  const out = [];
  for (const it of uni.items.filter(esHD)) {
    const m = montos.items[it.ticker];
    if (!m || m.fuente !== "ficha" || !m.vn || m.residual == null) continue;
    let filas;
    try { filas = construirFlujo(it.terminos); } catch { continue; }
    const res = residualHoy(it, filas, hoyIso);
    const byma = (100 * m.residual) / m.vn;
    if (Math.abs(byma - res) > 1) out.push({ ticker: it.ticker, nombre: it.nombre, nuestro: res, byma, residual: m.residual, nominal: m.vn });
  }
  return out;
}

export const hoyISO = () => { const d = new Date(); return isoDe(new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))); };
export const masMeses = (iso, n) => {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + n, 1));
  const ult = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).getUTCDate();
  return isoDe(new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), Math.min(d, ult))));
};

// Emisor de liquidez.json al que pertenece un ticker: el prefijo más largo (mismo criterio que
// tools/liquidez_emisores.py y js/emisores.js).
export function emisorLiq(emisores, ticker) {
  let best = null, len = 0;
  for (const e of emisores) for (const p of e.prefijos || []) if (ticker.startsWith(p) && p.length > len) { best = e; len = p.length; }
  return best;
}

// Texto del origen del monto de una ON, para tooltips y tablas.
export const origenMonto = (f) => (f === "ficha" ? "ficha técnica de BYMA" : f === "manual" ? "carga manual (datos/montos_on.csv)"
  : f === "tablero" ? "tablero de BYMA Educa: monto de emisión, sin recompras ni reaperturas" : f);

// Cómo se pasó a dólares el EBITDA de un emisor (para la tabla y las notas).
export function conversionTxt(c) {
  if (!c) return "";
  if (c.conversion === "tabla en dólares") return "la tabla del informe ya está en dólares";
  if (c.a3500_promedio) return `pesos ÷ A3500 promedio de 12 meses (${fmt(c.a3500_promedio, 2)}): moneda funcional dólar`;
  return `pesos ÷ A3500 del ${fecha(c.fin)} (${fmt(c.a3500_cierre, 2)}): moneda funcional peso, año móvil en moneda de cierre`;
}
