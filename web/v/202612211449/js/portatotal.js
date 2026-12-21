// "Mi Portafolio como una sola ON": suma los flujos de fondos de todas las tenencias (en USD, a los
// nominales que tenés) y los trata como el flujo de un único bono cuyo precio es el valor de mercado
// de la cartera. De ahí salen TIR, Mod. Duration, convexidad, DV01, paridad, vida promedio y la tabla
// de sensibilidad, todos EXACTOS desde el flujo (no promedios ponderados de las TIR de cada ON).
// Además, el gráfico TIR vs Mod. Duration de las tenencias con su curva de rendimientos y el
// portafolio como punto destacado.
//
// Se excluyen de la ON sintética las posiciones sin cotización o sin flujo (se avisa cuáles).

import { priceOf, positionTotals, yieldFromPrice, modifiedDuration, priceFromYield, accruedInterest, xirr } from "@clubfci/js/finance.js";
import { curva, scatterRegresionSVG, statsHTML, esValido, FILTRO } from "@clubfci/js/sectores.js";
import { CFG } from "@clubfci/js/config.js";

const nf = (d) => new Intl.NumberFormat("es-AR", { minimumFractionDigits: d, maximumFractionDigits: d });
const fmt = (v, d = 2) => (v == null || !isFinite(v) ? "—" : nf(d).format(v));
const fmtInt = (v) => (v == null || !isFinite(v) ? "—" : new Intl.NumberFormat("es-AR").format(Math.round(v)));
const fmtDate = (dt) => (dt ? dt.toLocaleDateString("es-AR", { day: "2-digit", month: "short", year: "numeric" }) : "—");
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/* ------- columnas de resultado de las tablas de posiciones (Mis tenencias y Sub-portafolios) ------- */
// PnL precio | Cobrado | Resultado total | TIR, y la fila Total. Montos en USD con el % sobre el costo de
// las compras con precio entre paréntesis. La TIR sale de `positionPnL` (XIRR con venta hoy al precio actual).

// Con menos días que esto desde la primera compra la TIR anualizada no dice nada (un −1% en una
// semana da −40% anual): se muestra "—" con la aclaración en el title.
export const TIR_MIN_DIAS = 30;
const signo = (v) => (v >= 0 ? "+" : "");
// "+1.234 (+5,60%)"; sin signo ni color para lo cobrado.
export function celdaMontoPct(v, pct, conSigno = true) {
  if (v == null) return "—";
  const s = conSigno ? signo : () => "";
  const p = pct != null ? `${s(pct)}${fmt(pct)}%` : "—";
  return `<span class="${conSigno ? (v >= 0 ? "pos" : "neg") : ""}"><b>${s(v)}${fmtInt(v)}</b> <small>(${p})</small></span>`;
}
export function celdaTir(tir, dias) {
  if (tir == null) return "—";
  if (dias != null && dias < TIR_MIN_DIAS) return `<span class="muted" title="Menos de ${TIR_MIN_DIAS} días desde la primera compra: la TIR anualizada no es representativa">—</span>`;
  return `<span class="${tir >= 0 ? "pos" : "neg"}"><b>${fmt(tir)}%</b></span>`;
}
const TH_RES3 = `<th title="Valor de mercado − costo de las compras con precio. Entre paréntesis, % sobre ese costo.">PnL precio</th>
  <th title="Cupones y amortizaciones pagados desde la fecha de cada compra. Entre paréntesis, % sobre el costo.">Cobrado</th>
  <th title="PnL precio + cobrado. Entre paréntesis, % sobre el costo.">Resultado total</th>`;
// Sub-portafolios: TIR de lo que se tiene.
export const TH_RESULTADO = TH_RES3 + `
  <th title="TIR anual de la tenencia (XIRR, días corridos / 365): compras en su fecha, cobros en su fecha de pago y venta hoy al precio actual.">TIR</th>`;
// Mis tenencias (pedido de Fabricio 21/12/2026): TIR de toda la historia de la especie (cajaEspecie de operaciones.js).
export const TH_RESULTADO_HIST = TH_RES3 + `
  <th title="TIR anual de toda la historia de la especie (XIRR, días corridos / 365): cada compra en su fecha (con gastos), cada venta neta en su fecha, cada cupón y amortización cobrado en su fecha de pago, y lo que queda como si lo vendieras hoy al precio actual. Incluye lo que ya vendiste. Con menos de 30 días desde la primera compra no se muestra.">TIR (histórica)</th>`;
// Las 4 celdas de una posición. `conFlujo` = tiene el cronograma cargado (sin él no hay cobrado, resultado ni TIR).
export function celdasResultado(pnl, conFlujo, sinPrecio = "cargá precio") {
  const pnlCell = pnl.pnlPrice == null ? `<span class="muted">${sinPrecio}</span>` : celdaMontoPct(pnl.pnlPrice, pnl.pnlPricePct);
  return `<td>${pnlCell}</td>
    <td>${conFlujo && pnl.cost ? celdaMontoPct(pnl.income, pnl.incomePct, false) : "—"}</td>
    <td>${conFlujo ? celdaMontoPct(pnl.total, pnl.totalPct) : "—"}</td>
    <td>${conFlujo ? celdaTir(pnl.tir, pnl.diasTenencia) : "—"}</td>`;
}
// Fila Total: sumas en USD y TIR de todos los flujos juntos. Si a alguna tenencia le falta el flujo
// (todavía cargando, o sin cronograma) cobrado, resultado y TIR del total quedan "—".
export function nuevoTotal() { return { mv: 0, cost: 0, pnl: 0, inc: 0, flujos: [], dias: 0, conPnl: false, completo: true }; }
export function sumarTotal(tot, pnl, conFlujo) {
  if (pnl.marketValue != null) tot.mv += pnl.marketValue;
  if (pnl.pnlPrice != null) { tot.pnl += pnl.pnlPrice; tot.cost += pnl.cost; tot.conPnl = true; }
  if (conFlujo && pnl.pnlPrice != null) {
    tot.inc += pnl.income; tot.flujos.push(...pnl.flujosTir);
    tot.dias = Math.max(tot.dias, pnl.diasTenencia || 0);
  } else tot.completo = false;
}
export function celdasTotal(tot) {
  const pct = (v) => (tot.cost ? (v / tot.cost) * 100 : null);
  return `<td>${celdaMontoPct(tot.pnl, pct(tot.pnl))}</td>
    <td>${tot.completo ? celdaMontoPct(tot.inc, pct(tot.inc), false) : "—"}</td>
    <td>${tot.completo ? celdaMontoPct(tot.pnl + tot.inc, pct(tot.pnl + tot.inc)) : "—"}</td>
    <td>${tot.completo ? celdaTir(xirr(tot.flujos), tot.dias) : "—"}</td>`;
}
const DV01_INFO = "Cuántos dólares pierde (o gana) la cartera si la TIR sube (o baja) 1 punto básico (0,01%). Es la sensibilidad a las tasas expresada en plata, no en porcentaje. Se calcula como valor de mercado × Mod. Duration ÷ 10.000.";
const INFO = {
  mv: "Lo que valen hoy todas tus tenencias a precio de mercado dirty (precio limpio + interés corrido), por los nominales que tenés. Es lo que cobrarías si vendieras todo hoy, sin contar comisiones.",
  tir: "La tasa anual que iguala el valor presente de todos los flujos que va a pagar el portafolio con lo que valen hoy. Es como si la cartera entera fuera un solo bono: lo que rendiría por año si cobrás todo y mantenés hasta el final.",
  md: "Cuánto cae (o sube) el valor de la cartera, en %, por cada punto de suba (o baja) de la TIR. Con 2,3 de Mod. Duration, si la TIR sube 1 punto el valor baja alrededor de 2,3%. Macaulay es el plazo medio ponderado en que cobrás los flujos, en años. Convexidad mide cuánto se curva esa relación: a mayor convexidad, menos perdés cuando las tasas suben y más ganás cuando bajan, respecto de lo que dice la duration sola.",
  par: "Valor de mercado dividido valor técnico (capital residual + intereses corridos). Menos de 100% = la cartera cotiza con descuento respecto de su valor contable; más de 100%, con premio.",
  cc: "Intereses que vas a cobrar en los próximos 12 meses dividido el valor de mercado. Mide cuánto rinde en cupones, sin contar la ganancia o pérdida por precio ni las amortizaciones.",
  vida: "Plazo promedio, en años, en que te devuelven el capital (cada amortización pesa por su monto). Mientras la duration mide sensibilidad a tasas, la vida promedio mide cuánto tardás en recuperar el capital.",
  pnl: "Ganancia o pérdida por precio: valor de mercado actual menos lo que pagaste (precio de cada compra × nominales), solo sobre las compras que tienen precio cargado. No incluye lo que ya cobraste en cupones y amortizaciones.",
  cobrado: "Cupones y amortizaciones que ya te pagaron desde la fecha de cada compra, por los nominales de esa compra. Solo cuenta compras con fecha cargada.",
  res: "PnL por precio más lo cobrado: el resultado total de la inversión hasta hoy, en USD y como % del costo.",
  tirp: "Promedio de las TIR de cada tenencia ponderado por su valor de mercado. Es un atajo: puede diferir de la TIR del flujo, que se calcula sobre el flujo de fondos sumado de toda la cartera y es la medida correcta.",
  aporte: "Cuánto de la Mod. Duration de la cartera aporta cada tenencia: su peso en el portafolio × su propia Mod. Duration. La suma de la columna da la Mod. Duration total.",
};
const info = (txt) => `<span class="info" tabindex="0" role="note" aria-label="${esc(txt)}" data-tip="${esc(txt)}">i</span>`;
const kpi = (k, v, sub) => `<div class="kpi"><div class="k">${k}</div><div class="v">${v}</div>${sub ? `<div class="k" style="margin-top:4px">${sub}</div>` : ""}</div>`;

// Mínimo de tenencias para una curva no ilustrativa: CFG.portafolio.pocasTenencias (js/config.js).       // con menos puntos graficables la curva es ilustrativa (el polinómico recién entra con 6)
let sens = { n: 3, step: 0.5 };   // escenarios de sensibilidad (se recuerdan mientras dure la sesión)

/**
 * Arma la ON sintética. positions: [{ inst, lots, cashflow, livePrice }] (ver renderPortfolio).
 * Devuelve null si no hay ninguna posición valuable.
 */
export function portafolioComoON(positions) {
  const incluidas = [], excluidas = [];
  const porDia = new Map();            // fecha -> flujo agregado en USD
  let mv = 0, residual = 0, corrido = 0;

  for (const pos of positions) {
    const nom = positionTotals(pos.lots);
    const px = priceOf(pos);
    const cf = pos.cashflow;
    if (!nom) continue;
    const futuros = cf ? cf.flows.filter((f) => f.dias != null && f.dias > 0 && f.flujo != null) : [];
    if (px == null || !futuros.length) { excluidas.push(pos.inst); continue; }
    const k = nom / 100;
    const valor = (px / 100) * nom;
    mv += valor;
    residual += futuros[0].residualPrevio * k;
    corrido += accruedInterest(cf) * k;
    for (const f of futuros) {
      const key = f.fecha.getTime();
      const a = porDia.get(key) || { fecha: f.fecha, dias: f.dias, interes: 0, amort: 0, flujo: 0, tickers: [] };
      if (f.flujo > 0) a.tickers.push(pos.inst.tickerD || pos.inst.ticker);
      a.interes += (f.interes || 0) * k; a.amort += (f.amort || 0) * k; a.flujo += (f.flujo || 0) * k;
      porDia.set(key, a);
    }
    const tir = yieldFromPrice(cf.flows, px);
    incluidas.push({
      inst: pos.inst, nom, px, valor, tir,
      md: tir != null ? modifiedDuration(cf.flows, tir) : null,
    });
  }
  if (!incluidas.length || !(mv > 0)) return null;

  const flows = [...porDia.values()].sort((a, b) => a.dias - b.dias);
  const tir = yieldFromPrice(flows, mv);
  const md = tir != null ? modifiedDuration(flows, tir) : null;
  const vt = residual + corrido;
  // convexidad: Σ t(t+1)·VP / (P·(1+y)²)
  let conv = null, vida = null, venc12 = 0;
  if (tir != null) {
    const y = tir / 100;
    conv = flows.reduce((s, f) => { const t = f.dias / 365; return s + t * (t + 1) * f.flujo / Math.pow(1 + y, t); }, 0) / (mv * Math.pow(1 + y, 2));
  }
  const amortTot = flows.reduce((s, f) => s + f.amort, 0);
  if (amortTot > 0) vida = flows.reduce((s, f) => s + (f.dias / 365) * f.amort, 0) / amortTot;
  for (const f of flows) if (f.dias <= 365) venc12 += f.interes;
  for (const i of incluidas) i.peso = i.valor / mv;

  return {
    incluidas, excluidas, flows, mv, residual, corrido, vt,
    paridad: vt > 0 ? (mv / vt) * 100 : null,
    tir, md, mac: md != null && tir != null ? md * (1 + tir / 100) : null, conv, vida,
    dv01: md != null ? mv * md / 10000 : null,
    cuponCorriente: venc12 / mv * 100,
    ultimoPago: flows[flows.length - 1].fecha,
    totalCobrar: flows.reduce((s, f) => s + f.flujo, 0),
  };
}

// Escenarios de sensibilidad: se desplaza la TIR de la cartera y se revalúa todo el flujo.
function filasSens(on) {
  const n = Math.max(1, Math.min(5, sens.n | 0)), step = sens.step > 0 ? sens.step : 0.5;
  const filas = [];
  for (let i = -n; i <= n; i++) {
    const d = +(i * step).toFixed(4), td = on.tir + d;
    const precio = priceFromYield(on.flows, td);
    const dif = d === 0 ? 0 : precio - on.mv;   // en el escenario base evita el "-0" por redondeo de la bisección
    filas.push({ d, td, precio, dif, var: dif / on.mv * 100, md: modifiedDuration(on.flows, td) });
  }
  return filas;
}

function sensHTML(on) {
  const filas = filasSens(on);
  return `<table class="sens-table"><thead><tr>
      <th class="l">Δ TIR</th><th>TIR</th><th>M. Dur.</th><th>Valor cartera</th><th>Δ USD</th><th>Var.</th></tr></thead>
    <tbody>${filas.map((s) => `<tr class="${s.d === 0 ? "sens-cur" : ""}">
      <td class="l">${s.d > 0 ? "+" : ""}${fmt(s.d, 2)}%</td><td>${fmt(s.td)}%</td><td><b>${fmt(s.md)}</b></td>
      <td>USD ${fmtInt(s.precio)}</td>
      <td class="${s.dif >= 0 ? "pos" : "neg"}">${s.dif > 0 ? "+" : ""}${fmtInt(s.dif)}</td>
      <td class="${s.var >= 0 ? "pos" : "neg"}">${s.var > 0 ? "+" : ""}${fmt(s.var)}%</td></tr>`).join("")}</tbody></table>`;
}

function composicionHTML(on) {
  const filas = [...on.incluidas].sort((a, b) => b.valor - a.valor).map((i) => `<tr>
      <td class="l"><a href="#/bond/${esc(i.inst.ticker)}"><b>${esc(i.inst.tickerD || i.inst.ticker)}</b></a> <span class="muted">${esc(i.inst.nombre)}</span></td>
      <td>USD ${fmtInt(i.valor)}</td><td>${fmt(i.peso * 100, 1)}%</td>
      <td>${fmt(i.tir)}%</td><td>${fmt(i.md)}</td>
      <td>${i.md != null ? fmt(i.peso * i.md) : "—"}</td>
      <td>${i.md != null ? "USD " + fmt(i.valor * i.md / 10000, 1) : "—"}</td></tr>`).join("");
  return `<div class="card table-wrap"><table class="pos-table">
    <thead><tr><th class="l">Tenencia</th><th>Valor Mdo.</th><th>Peso</th><th>TIR</th><th>M. Dur.</th><th>Aporte a la MD ${info(INFO.aporte)}</th><th>DV01 ${info(DV01_INFO)}</th></tr></thead>
    <tbody>${filas}</tbody>
    <tfoot><tr style="font-weight:700;border-top:2px solid var(--border);background:var(--panel-2);color:var(--text)"><td class="l" style="background:var(--panel-2)">Portafolio</td><td>USD ${fmtInt(on.mv)}</td><td>100%</td>
      <td>${fmt(on.tir)}%</td><td>${fmt(on.md)}</td><td>${fmt(on.md)}</td><td>USD ${fmt(on.dv01, 1)}</td></tr></tfoot></table></div>`;
}

function flujoHTML(on) {
  const y = on.tir != null ? on.tir / 100 : null;
  let acum = 0;
  const filas = on.flows.map((f) => {
    const vp = y != null ? f.flujo / Math.pow(1 + y, f.dias / 365) : null;
    acum += f.flujo;
    return `<tr><td class="l">${fmtDate(f.fecha)} <span class="muted">(${esc(f.tickers.join(", "))})</span></td><td>${fmtInt(f.dias)}</td><td>${fmtInt(f.interes)}</td>
      <td>${fmtInt(f.amort)}</td><td><b>${fmtInt(f.flujo)}</b></td><td class="muted">${vp != null ? fmtInt(vp) : "—"}</td>
      <td class="muted">${fmt(acum / on.mv * 100, 1)}%</td></tr>`;
  }).join("");
  return `<details class="card" style="padding:0" open><summary style="padding:14px 16px;cursor:pointer;font-weight:600">
      Flujo de fondos consolidado · ${on.flows.length} fechas · USD ${fmtInt(on.totalCobrar)} a cobrar</summary>
    <div class="table-wrap"><table class="cf-table">
      <thead><tr><th class="l">Fecha</th><th>Días</th><th>Interés</th><th>Amort.</th><th>Flujo USD</th><th>Valor Pres.</th><th>Acum. / valor cartera</th></tr></thead>
      <tbody>${filas}</tbody></table></div></details>`;
}

// Gráfico TIR vs Mod. Duration de las tenencias, curva ajustada y el portafolio como rombo.
function curvaHTML(on) {
  const todos = on.incluidas.filter((i) => i.tir != null && i.md != null).map((i) => ({
    ticker: i.inst.ticker, tickerD: i.inst.tickerD, calif: i.inst.calif,
    nombre: `${i.inst.nombre} · ${fmt(i.peso * 100, 1)}% de la cartera`, tir: i.tir, modDuration: i.md,
  }));
  const pts = todos.filter(esValido);
  const fuera = todos.filter((p) => !esValido(p));
  const dest = on.tir != null && on.md != null ? { modDuration: on.md, tir: on.tir, label: "Portafolio" } : null;
  if (!pts.length) {
    return `<div class="card chart-card"><div class="empty muted" style="padding:24px">Sin tenencias graficables (TIR y Mod. Duration).</div></div>`;
  }
  const fit = pts.length >= 2 ? curva(pts, "auto") : null;
  const nota = fuera.length
    ? `<p class="sec-stats muted">Fuera del gráfico: ${fuera.map((p) => esc(p.tickerD || p.ticker)).join(", ")} (Mod. Duration menor a ${FILTRO.mdMin} o TIR fuera de ${FILTRO.tirMin}%…${FILTRO.tirMax}%: a días de un pago o del vencimiento la TIR anualizada no significa nada).</p>` : "";
  const posPort = fit && dest ? dest.tir - fit.f(dest.modDuration) : null;
  const lectura = posPort != null
    ? `<p class="sec-stats">El portafolio rinde <b>${fmt(Math.abs(posPort) * 100, 0)} pb ${posPort >= 0 ? "por encima" : "por debajo"}</b> de la curva que forman tus tenencias a su misma duration.</p>` : "";
  const pocas = fit && pts.length < CFG.portafolio.pocasTenencias
    ? `<p class="sec-stats muted"><b>Pocas tenencias (${pts.length}): la curva es solo ilustrativa.</b> Con tan pocos puntos el ajuste pasa casi exacto por todos (R² cercano a 1 sin que signifique nada) y la distancia del portafolio a la curva no es una conclusión. Además, la TIR del portafolio pesa más a las ON largas que el promedio por valor, así que puede quedar por encima de la curva sin que sea una ventaja real.</p>` : "";
  return `<div class="card chart-card">
      ${scatterRegresionSVG(pts, { fit, rotular: "todos", destacado: dest })}
      <div class="sec-legend">
        <span><svg width="14" height="14"><circle cx="7" cy="7" r="5" fill="var(--celeste)"/></svg>Tenencia</span>
        <span><svg width="22" height="10"><path d="M1,8 Q9,1 21,2" fill="none" stroke="var(--accent)" stroke-width="2"/></svg>Curva de tus tenencias</span>
        <span><svg width="16" height="16"><path d="M8,1 L15,8 L8,15 L1,8 Z" fill="var(--accent)"/></svg>Portafolio (una sola ON)</span>
      </div>
      ${fit ? statsHTML(fit, "tu portafolio") : `<p class="sec-stats muted">Con una sola tenencia graficable no hay curva que ajustar.</p>`}
      ${pocas}${lectura}${nota}
    </div>`;
}

/** Pinta el módulo dentro de `el`. */
export function renderPortafolioON(el, positions, m) {
  const on = portafolioComoON(positions);
  if (!on || on.tir == null) {
    el.innerHTML = `<div class="empty muted">Todavía no hay datos para consolidar el portafolio (faltan cotización o flujo de fondos).</div>`;
    return;
  }
  const aviso = on.excluidas.length
    ? `<p class="sec-stats muted">No entran en el cuadro por falta de cotización o de flujo: ${on.excluidas.map((i) => esc(i.tickerD || i.ticker)).join(", ")}.</p>` : "";
  const sg = (v) => (v > 0 ? "+" : "");
  const tc = (v) => (v >= 0 ? "pos" : "neg");
  const conCosto = m && m.costoTotal > 0;
  el.innerHTML = `
    <div class="section-title" style="margin-top:22px">Portafolio como una sola ON <span class="muted" style="font-weight:500;text-transform:none;letter-spacing:0">· flujos de todas las tenencias sumados, precio = valor de mercado</span></div>
    <div class="kpis">
      ${kpi("Valor de mercado (dirty) " + info(INFO.mv), "USD " + fmtInt(on.mv), `${on.incluidas.length} tenencias`)}
      ${kpi("TIR del flujo " + info(INFO.tir), fmt(on.tir) + "%", "act/365, al precio vivo")}
      ${kpi("Mod. Duration " + info(INFO.md), fmt(on.md) + " años", `Macaulay ${fmt(on.mac)} · convexidad ${fmt(on.conv, 1)}`)}
      ${kpi("DV01 " + info(DV01_INFO), "USD " + fmt(on.dv01, 0), "valor que cae por +1 pb de TIR")}
      ${kpi("Paridad " + info(INFO.par), on.paridad != null ? fmt(on.paridad) + "%" : "—", `valor técnico USD ${fmtInt(on.vt)}`)}
      ${kpi("Cupón corriente " + info(INFO.cc), fmt(on.cuponCorriente) + "%", "intereses de los próx. 12 meses / valor")}
      ${kpi("Vida promedio " + info(INFO.vida), on.vida != null ? fmt(on.vida) + " años" : "—", "plazo medio de las amortizaciones")}
      ${kpi("PnL precio " + info(INFO.pnl), conCosto ? `<span class="${tc(m.pnlTotal)}">${sg(m.pnlTotal)}${fmtInt(m.pnlTotal)} <small>(${sg(m.pnlTotalPct)}${fmt(m.pnlTotalPct)}%)</small></span>` : "—", conCosto ? `costo USD ${fmtInt(m.costoTotal)}` : "cargá el precio de tus compras")}
      ${kpi("Cobrado " + info(INFO.cobrado), conCosto ? "USD " + fmtInt(m.ingresoTotal) : "—", "cupones + amortizaciones")}
      ${kpi("Resultado total " + info(INFO.res), conCosto ? `<span class="${tc(m.resultadoTotal)}">${sg(m.resultadoTotal)}${fmtInt(m.resultadoTotal)} <small>(${sg(m.resultadoTotalPct)}${fmt(m.resultadoTotalPct)}%)</small></span>` : "—", "PnL precio + cobrado")}
      ${kpi("TIR ponderada " + info(INFO.tirp), m && m.tir != null ? fmt(m.tir) + "%" : "—", "promedio de TIR por valor")}
      ${kpi("Último pago", fmtDate(on.ultimoPago), `USD ${fmtInt(on.totalCobrar)} a cobrar`)}
    </div>
    ${aviso}
    <div class="section-title">Curva TIR / Mod. Duration de tus tenencias</div>
    ${curvaHTML(on)}
    <div class="section-title">Composición y aporte al riesgo</div>
    ${composicionHTML(on)}
    <div class="section-title">Flujo de fondos consolidado</div>
    ${flujoHTML(on)}
    <div class="section-title">Sensibilidad de la cartera</div>
    <div class="card">
          <div class="sens-controls">
            <div><label>Escenarios (±)</label><input id="ptot-n" type="number" min="1" max="5" step="1" value="${sens.n}"></div>
            <div><label>Salto TIR (pp)</label><input id="ptot-step" inputmode="decimal" value="${fmt(sens.step, 2)}"></div>
            <span class="sens-tag">repricing del flujo consolidado</span>
          </div>
          <div id="ptot-sens">${sensHTML(on)}</div>
    </div>`;

  // el globo se abre hacia la izquierda si el (i) está en la mitad derecha de la pantalla
  el.querySelectorAll(".info").forEach((i) => {
    const ubicar = () => i.classList.toggle("izq", i.getBoundingClientRect().left > window.innerWidth / 2);
    i.addEventListener("mouseenter", ubicar); i.addEventListener("focus", ubicar);
  });

  const nInp = el.querySelector("#ptot-n"), sInp = el.querySelector("#ptot-step"), out = el.querySelector("#ptot-sens");
  nInp.addEventListener("input", () => { const v = parseInt(nInp.value, 10); if (v >= 1 && v <= 5) { sens.n = v; out.innerHTML = sensHTML(on); } });
  sInp.addEventListener("input", () => { const v = parseFloat(String(sInp.value).replace(",", ".")); if (v > 0 && v <= 50) { sens.step = v; out.innerHTML = sensHTML(on); } });
}

/**
 * Curva TIR / Mod. Duration y composición con aporte al riesgo de un conjunto de posiciones, sin el resto del
 * módulo (lo usa el Armador de cartera para cada opción propuesta). Mismas funciones que renderPortafolioON.
 */
export function analisisCarteraHTML(positions) {
  const on = portafolioComoON(positions);
  if (!on || on.tir == null) return `<div class="empty muted">No se pudo consolidar la cartera (faltan cotización o flujo de fondos).</div>`;
  return `<div class="section-title" style="margin-top:14px">Curva TIR / Mod. Duration</div>
    ${curvaHTML(on)}
    <div class="section-title">Composición y aporte al riesgo</div>
    ${composicionHTML(on)}`;
}
