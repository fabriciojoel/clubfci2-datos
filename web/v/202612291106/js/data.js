// Capa de datos: el universo completo (ON hard-dollar, soberanos, subsoberanos y ON dólar-linked)
// sale de data/universo.json, que arma tools/build.mjs desde los CSV versionados en datos/
// (especies.csv + flujos.csv). No hay Google Sheet ni función serverless: cada instrumento trae
// sus términos (fechas, tasas por período y amortizaciones) y el flujo se construye acá con
// planilla/flujo.js. Las vencidas ya vienen filtradas por build.mjs (y se vuelven a filtrar
// acá por si el JSON quedó de otro día).
import { cargarDato } from "@clubfci/js/fuente.js";
import { CFG, cargarConfig } from "@clubfci/js/config.js";
import { cashflowApp } from "@clubfci/js/flujo.js";
import { yieldFromPrice, modifiedDuration, accruedInterest } from "@clubfci/js/finance.js";

let _cache = null;
let _loading = null;   // dedup: el router puede pedir los datos dos veces antes de resolver

export async function loadInstruments() {
  if (_cache) return _cache;
  if (_loading) return _loading;          // ya hay una carga en curso: reutilizarla
  _loading = _loadInstruments().finally(() => { _loading = null; });
  return _loading;
}

async function _loadInstruments() {
  // Sin opciones de caché: tiene que coincidir con el <link rel="preload"> de index.html para
  // reusar esa descarga (Netlify ya sirve con must-revalidate, nunca queda viejo).
  // En Node (tarea del seguimiento) no hay página: globalThis.CLUBFCI_BASE da el sitio.
  // Repo externo clubfci2-datos con respaldo en la copia del sitio (ver js/fuente.js).
  const [uni] = await Promise.all([cargarDato("universo.json", (j) => Array.isArray(j?.items) && j.items.length > 0), cargarConfig()]);   // parámetros de cálculo: data/calculo.json (js/config.js)

  // MEP y riesgo país salen de las APIs en vivo (market.js); acá sólo la fecha del armado.
  const g = new Date(uni.generado);
  const meta = {
    actualizado: Number.isNaN(+g) ? "" : g.toLocaleDateString("es-AR"),
    riesgoPais: null,
    mep: null,
    aforosFecha: uni.aforos?.fecha || null,   // lista de garantías de BYMA (tools/aforos_byma.py)
  };

  const hoy = new Date();
  const items = [];
  for (const e of uni.items) {
    const it = itemDeUniverso(e, meta, hoy);
    if (it) items.push(it);
  }
  _cache = { meta, items };
  return _cache;
}

// Instrumento del universo -> objeto de la app. Todos van por el camino `generado`: el flujo
// sale de sus términos (cashflowApp) y TIR/paridad/duration se recalculan EXACTAS al precio vivo
// en enrichLivePrices (app.js). Las métricas de acá son al precio de referencia del CSV
// (`precio_ref`): el respaldo hasta que llega la cotización, o si no hay.
function itemDeUniverso(e, meta, hoy) {
  const t = Object.assign({}, e.terminos, { precioRef: e.precioRef });
  let cf;
  try { cf = cashflowApp(t, hoy); } catch { return null; }
  const fut = cf.flows.filter((f) => f.dias > 0);
  if (!fut.length) return null;                        // vencida
  const prox = fut[0];
  const ult = cf.flows[cf.flows.length - 1];
  const valorResidual = prox.residualPrevio != null ? prox.residualPrevio : 100;
  const dl = e.grupo === "dl";

  let tir = null, paridad = null, modDuration = null, currentYield = null;
  if (e.precioRef > 0) {
    const corrido = accruedInterest(cf);
    tir = yieldFromPrice(cf.flows, e.precioRef);
    if (tir != null && Math.abs(tir) > 1000) tir = null;   // TIR anualizada sin sentido (default, días al vto)
    if (ult.dias <= CFG.mercado.diasTirMin) tir = null;                         // a días del vto no es significativa (DIAS_TIR_MIN en app.js)
    const vt = valorResidual + corrido;
    paridad = vt ? (e.precioRef / vt) * 100 : null;
    modDuration = tir != null ? modifiedDuration(cf.flows, tir) : null;
    currentYield = e.precioRef - corrido > 0 ? (prox.tasa * valorResidual) / (e.precioRef - corrido) : null;
  }
  return {
    categoria: e.categoria,
    grupo: e.grupo,                                    // on | sob | dl (columna de especies.csv)
    libro: e.libro,
    nombre: e.nombre,
    emisor: e.emisor || undefined,                     // noticias: si falta, se busca por el nombre
    isin: e.isin || null,
    tickerD: e.tickerD || "",
    tickerO: e.tickerO || "",
    ticker: e.tickerO || e.tickerD || e.ticker,
    generado: t,                                       // términos: el flujo se arma con cashflowApp
    dolarLinked: dl,                                   // cotiza en pesos: se divide por el A3500
    renta: prox.tasa,
    freq: e.terminos.freq,
    vto: ult.fecha,
    vtoRaw: e.terminos.vto,
    emision: e.terminos.emision,
    diasVto: ult.dias,
    proxCupon: prox.fecha,
    proxCuponRaw: "",
    diasCupon: prox.dias,
    precioPesos: null,
    paridad, tir, modDuration, currentYield,
    duration: modDuration != null ? modDuration * (1 + tir / 100) : null,
    valorResidual,
    amortTipo: e.amortTipo || "",
    // sin planilla no hay ancla de calibración (ver pintarDetalle): la TIR es la cruda del flujo
    tirPlanilla: null, paridadPlanilla: null, modDurationPlanilla: null,
    precioPlanilla: e.precioRef > 0 ? e.precioRef : null,
    minimo: e.minimo,
    multiplo: e.multiplo > 1 ? e.multiplo : 1,   // de a cuántos VN se negocia (DNC7: 100)
    pik: e.pik || "",   // detalle de la opción de pago en especie (PIK); vacío = no tiene
    ley: e.ley || "",
    dolar: e.dolar || "",
    calif: e.calif || "",
    aforo: e.aforo,
    aforoLista: e.aforoLista || "",
    meta,
  };
}

export function findInstrument(ticker, items) {
  const t = ticker.toUpperCase();
  return items.find(
    (x) => x.ticker.toUpperCase() === t ||
           x.tickerD.toUpperCase() === t ||
           x.tickerO.toUpperCase() === t
  );
}
