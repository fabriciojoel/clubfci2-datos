// Análisis de escenarios de salida: comprar hoy al precio dirty vigente, mantener hasta una
// fecha (el horizonte) y venderla a una TIR hipotética. Muestra cuánto se cobra en el camino
// (cupones + amortizaciones), a qué precio se vendería, la ganancia, la TIR anual (XIRR) y la
// TIR de salida de equilibrio: hasta dónde puede subir la tasa antes de perder plata.
// Módulo de presentación: el cálculo usa los mismos flujos (cf.flows, por 100 VN original) y
// el mismo repricing que la sensibilidad (priceFromYield).

import { CFG, fechaCfg } from "@clubfci/js/config.js";

const nf = (d = 2) => new Intl.NumberFormat("es-AR", { minimumFractionDigits: d, maximumFractionDigits: d });
const fmt = (v, d = 2) => (v == null || Number.isNaN(v) ? "—" : nf(d).format(Math.abs(v) < 0.5 * Math.pow(10, -d) ? 0 : v));
const fmtPct = (v, d = 2) => (v == null || Number.isNaN(v) ? "—" : fmt(v, d) + "%");
const fmtDate = (dt) => dt.toLocaleDateString("es-AR", { day: "2-digit", month: "short", year: "numeric" });
const isoLocal = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const sgn = (v, d = 2) => (v == null ? "—" : (v > 0 ? "+" : "") + fmt(v, d));
const DAY = 86400000;

// Estado que sobrevive al cambio de bono dentro de la sesión (horizonte en días y retorno objetivo).
const state = { preset: "elec", extra: null, target: 0, modo: "tir" };   // modo: el supuesto de salida es una TIR o una paridad

// Elección general: 24-oct-2027 (fecha de referencia del análisis; se puede cambiar con el selector).
// Fechas de referencia: CFG.escenarios (js/config.js; las pisa data/calculo.json)
// Eventual ballotage: 21-nov-2027.


function pvAt(flows, h, y) {            // precio dirty en el día h (desde hoy) a TIR y (decimal, act/365)
  let s = 0;
  for (const f of flows) if (f.dias > h) s += f.flujo / Math.pow(1 + y, (f.dias - h) / 365);
  return s;
}

function xirr(items) {                  // items: [{t (días), v}] -> TIR anual decimal
  const npv = (r) => items.reduce((s, i) => s + i.v / Math.pow(1 + r, i.t / 365), 0);
  let lo = -0.99, hi = 1, flo = npv(lo), fhi = npv(hi), g = 0;
  while (flo * fhi > 0 && g++ < 40) { hi *= 1.7; fhi = npv(hi); if (hi > 1e5) return null; }
  if (flo * fhi > 0) return null;
  for (let i = 0; i < 200; i++) {
    const m = (lo + hi) / 2, fm = npv(m);
    if (Math.abs(fm) < 1e-9) return m;
    if (flo * fm < 0) { hi = m; fhi = fm; } else { lo = m; flo = fm; }
  }
  return (lo + hi) / 2;
}

// Resultado de comprar a `paid` y vender en el día h a la TIR y (decimal). Para h >= último pago no hay venta.
function escenario(flows, paid, h, y, ventaFija) {
  const cobros = flows.filter((f) => f.dias > 0 && f.dias <= h);
  const cupones = cobros.reduce((s, f) => s + (f.interes || 0), 0);
  const capital = cobros.reduce((s, f) => s + (f.amort || 0), 0);
  const venta = ventaFija != null ? ventaFija : pvAt(flows, h, y);
  const total = cupones + capital + venta;
  const items = [{ t: 0, v: -paid }, ...cobros.map((f) => ({ t: f.dias, v: f.flujo }))];
  if (venta > 1e-9) items.push({ t: h, v: venta });
  return { cupones, capital, venta, total, ganancia: total - paid, tir: h > 0 ? xirr(items) : null, cobros };
}

// Valor técnico en el día h (desde hoy): capital residual tras el último pago <= h + interés corrido del período
// en curso (devengo lineal, igual que accruedInterest de finance.js).
function vtAt(flows, h) {
  const prev = [...flows].filter((f) => f.dias <= h).pop();
  const next = flows.find((f) => f.dias > h && f.fecha);
  const residual = prev ? prev.residual : 100;
  let corrido = 0;
  if (prev && prev.fecha && next) {
    const per = (next.fecha - prev.fecha) / DAY;
    if (per > 0) corrido = (next.interes || 0) * Math.max(0, Math.min(1, (h - prev.dias) / per));
  }
  return { vt: residual + corrido, residual, corrido };
}

// TIR (decimal) a la que el bono vale `px` (dirty c/100 VN original) en el día h; null si ese precio es inalcanzable.
function tirImplicita(flows, h, px) {
  if (!(px > 0) || px >= pvAt(flows, h, -0.5)) return null;
  let lo = -0.5, hi = 1, g = 0;
  while (pvAt(flows, h, hi) > px && g++ < 40) hi *= 1.7;
  for (let i = 0; i < 200; i++) {
    const m = (lo + hi) / 2;
    if (pvAt(flows, h, m) > px) lo = m; else hi = m;
  }
  return (lo + hi) / 2;
}

// TIR de salida (decimal) a la que el retorno anual es exactamente `objetivo` (decimal).
function tirEquilibrio(flows, paid, h, objetivo) {
  const cobros = flows.filter((f) => f.dias > 0 && f.dias <= h);
  const k = Math.pow(1 + objetivo, h / 365);
  // precio de venta necesario: lo que falta para que el VP de todo (a la tasa objetivo) iguale lo pagado
  const need = k * (paid - cobros.reduce((s, f) => s + f.flujo / Math.pow(1 + objetivo, f.dias / 365), 0));
  if (!(need > 1e-9)) return { y: null, need, estado: "libre" };     // ya recuperado con lo cobrado
  const pmax = pvAt(flows, h, -0.5);
  if (need >= pmax) return { y: null, need, estado: "imposible" };  // ni a TIR negativa llega
  let lo = -0.5, hi = 1, g = 0;
  while (pvAt(flows, h, hi) > need && g++ < 40) hi *= 1.7;
  for (let i = 0; i < 200; i++) {
    const m = (lo + hi) / 2;
    if (pvAt(flows, h, m) > need) lo = m; else hi = m;
  }
  return { y: (lo + hi) / 2, need, estado: "ok" };
}

function chartSVG(flows, paid, h, y, hmax, base) {
  const W = 560, H = 250, p = { l: 46, r: 14, t: 16, b: 28 };
  const N = 90, pts = [];
  for (let i = 0; i <= N; i++) {
    const d = Math.round((hmax * i) / N);
    const cash = flows.filter((f) => f.dias > 0 && f.dias <= d).reduce((s, f) => s + f.flujo, 0);
    const bond = pvAt(flows, d, y);
    pts.push({ d, cash, bond, tot: cash + bond });
  }
  const vmax = Math.max(paid, ...pts.map((q) => q.tot)) * 1.05;
  const X = (d) => p.l + (d / hmax) * (W - p.l - p.r);
  const Y = (v) => p.t + (1 - v / vmax) * (H - p.t - p.b);
  const line = (k) => pts.map((q) => `${X(q.d).toFixed(1)},${Y(q[k]).toFixed(1)}`).join(" ");
  const grid = [0, 0.25, 0.5, 0.75, 1].map((f) => {
    const v = vmax * f;
    return `<line x1="${p.l}" y1="${Y(v).toFixed(1)}" x2="${W - p.r}" y2="${Y(v).toFixed(1)}" stroke="var(--border)"/>
      <text x="${p.l - 5}" y="${(Y(v) + 3.5).toFixed(1)}" fill="var(--muted)" font-size="10.5" text-anchor="end">${fmt(v, 0)}</text>`;
  }).join("");
  const xl = [0, 0.25, 0.5, 0.75, 1].map((f) => {
    const d = new Date(base.getTime() + hmax * f * DAY);
    return `<text x="${X(hmax * f).toFixed(1)}" y="${H - 9}" fill="var(--muted)" font-size="10.5" text-anchor="${f === 0 ? "start" : f === 1 ? "end" : "middle"}">${d.toLocaleDateString("es-AR", { month: "short", year: "2-digit" })}</text>`;
  }).join("");
  const hx = X(Math.min(h, hmax));
  return `<svg viewBox="0 0 ${W} ${H}" class="esc-chart" xmlns="http://www.w3.org/2000/svg">
    ${grid}${xl}
    <line x1="${p.l}" y1="${Y(paid).toFixed(1)}" x2="${W - p.r}" y2="${Y(paid).toFixed(1)}" stroke="var(--red)" stroke-width="1" stroke-dasharray="3 3"/>
    <text x="${W - p.r}" y="${(Y(paid) - 4).toFixed(1)}" fill="var(--red)" font-size="10" text-anchor="end">lo pagado ${fmt(paid)}</text>
    <polyline points="${line("bond")}" fill="none" stroke="var(--celeste)" stroke-width="2"/>
    <polyline points="${line("cash")}" fill="none" stroke="var(--muted)" stroke-width="1.8" stroke-dasharray="5 3"/>
    <polyline points="${line("tot")}" fill="none" stroke="var(--green)" stroke-width="2.4"/>
    <line x1="${hx.toFixed(1)}" y1="${p.t}" x2="${hx.toFixed(1)}" y2="${H - p.b}" stroke="var(--accent)" stroke-dasharray="4 3"/>
    <text x="${(hx + (hx > W - 90 ? -5 : 5)).toFixed(1)}" y="${p.t + 10}" fill="var(--accent)" font-size="10.5" font-weight="700" text-anchor="${hx > W - 90 ? "end" : "start"}">salida</text>
  </svg>`;
}


// Explicación paso a paso con los números del escenario que se está viendo (didáctica).
function didactica(c) {
  const { paid, r, h, fechaH, flows, residual, vtoH, eq, eqPct, baseTir, yPct, offset, ventaManual, hoy, V } = c;
  const cobros = r.cobros;
  const filasCobros = cobros.length
    ? cobros.map((f) => `<tr><td class="l">${fmtDate(f.fecha)}</td><td>${fmt(f.interes || 0, 3)}</td><td>${fmt(f.amort || 0)}</td><td><b>${fmt(f.flujo)}</b></td></tr>`).join("")
    : `<tr><td class="l" colspan="4">No hay pagos entre hoy y esa fecha.</td></tr>`;
  const quedan = flows.filter((f) => f.dias > h && f.flujo > 0);
  const saHoy = (e) => ((Math.pow(1 + e / 100, 0.5) - 1) * 2) * 100;   // efectiva anual -> nominal semestral
  const paso4 = vtoH
    ? `<p>Como la fecha elegida es el vencimiento, <b>no hay venta</b>: cobrás todo lo que paga el bono y la TIR es la de comprar y mantener.</p>`
    : `<p>Lo que el bono todavía debe pagar después de esa fecha (<b>${quedan.length} pagos</b>, con <b>${fmt(residual, 0)}</b> de capital residual) se descuenta a la TIR de salida. Cada pago futuro vale <code>pago ÷ (1 + TIR)^(días que faltan ÷ 365)</code> y la suma de esos valores es el precio dirty de venta: <b>${fmt(r.venta)}</b>${ventaManual != null ? " (lo fijaste a mano; la TIR de salida de " + fmtPct(yPct) + " es la que le corresponde)" : ` (con TIR de salida de ${fmtPct(yPct)})`}. Medido sobre el capital residual, eso es <b>${fmt(residual > 0 ? (r.venta / residual) * 100 : null)}</b> por cada 100 de capital vigente: es el número que muestran otros sitios, que cotizan "por 100 de lo que queda".</p>`;
  const parrafoPar = vtoH ? "" : `<p><b>Paridad de salida:</b> en vez de una TIR podés fijar el supuesto como <b>paridad</b> = precio dirty ÷ valor técnico × 100. El valor técnico de ese día es <b>${fmt(V.vt)}</b> (capital residual ${fmt(V.residual)} + interés corrido ${fmt(V.corrido)}), así que un precio de venta de ${fmt(r.venta)} es una paridad de <b>${fmt(V.vt > 0 ? (r.venta / V.vt) * 100 : null, 1)}%</b>. Elegir TIR, paridad o precio de venta es equivalente: son tres formas de decir lo mismo y el sitio convierte entre ellas (paridad → precio = paridad × valor técnico; precio → TIR por bisección). Una paridad de 100% es vender "a la par"; por debajo, con descuento.</p>`;
  const paso6 = vtoH ? "" : `
    <h4>5 · ¿Hasta dónde puede subir la TIR? (el equilibrio)</h4>
    ${eq && eq.estado === "ok"
      ? `<p>Para no perder, el total que juntás tiene que igualar lo que pagaste. Como ya cobrás <b>${fmt(r.cupones + r.capital)}</b> en el camino, la venta tiene que dar al menos <code>${fmt(paid)} − ${fmt(r.cupones + r.capital)} = ${fmt(eq.need)}</code>. Se busca (por bisección) a qué TIR de salida el bono vale exactamente ${fmt(eq.need)} ese día: <b>${fmtPct(eqPct)}</b>. Como hoy rinde ${fmtPct(baseTir)}, el colchón es <b>${fmt(eqPct - baseTir)} puntos</b>: la tasa tendría que subir eso para que pierdas. Es la misma cuenta si querés ganar algo: en vez de 0% se usa la TIR anual que pidas (campo "Para ganar").</p>`
      : eq && eq.estado === "libre"
        ? `<p>Lo que cobrás hasta esa fecha ya supera lo pagado: aunque el bono no valiera nada ese día, no perderías plata.</p>`
        : `<p>Ni con TIR negativa el bono llega a valer lo necesario para recuperar lo pagado: la fecha es muy cercana para ese precio.</p>`}
    ${eqPct != null ? `<p class="esc-nota"><b>Ojo con la convención de TIR:</b> acá la TIR es <b>efectiva anual</b> (act/365), la misma de todo el sitio. Algunas plataformas (que lo rotulan "S.A.") usan TIR <b>nominal semestral</b>. La conversión es <code>((1 + TIR efectiva)^½ − 1) × 2</code>: ${fmtPct(eqPct)} efectiva equivale a <b>${fmtPct(saHoy(eqPct))}</b> semestral. El precio de venta y el resultado no cambian, solo cómo se expresa la tasa.</p>` : ""}`;
  return `
    <p>La idea es simular una operación completa, de punta a punta, con <b>un solo supuesto</b>: a qué TIR cotiza el bono el día que vendés. Todo lo demás sale del cronograma del bono. Todos los importes son <b>por cada 100 de valor nominal original</b>.</p>
    <h4>1 · Lo que pagás</h4>
    <p>El precio <b>dirty</b> de hoy (incluye el interés corrido): <b>${fmt(paid)}</b>. Es el precio vivo del mercado salvo que lo hayas editado.</p>
    <h4>2 · Lo que cobrás hasta el ${fmtDate(fechaH)}</h4>
    <p>Todo cupón y amortización cuya fecha cae entre hoy (${fmtDate(hoy)}) y la salida, según el cronograma:</p>
    <div class="table-wrap"><table class="sens-table esc-mini"><thead><tr><th class="l">Fecha</th><th>Cupón</th><th>Capital</th><th>Total</th></tr></thead><tbody>${filasCobros}
      <tr class="sens-cur"><td class="l">Suma</td><td>${fmt(r.cupones, 3)}</td><td>${fmt(r.capital)}</td><td><b>${fmt(r.cupones + r.capital)}</b></td></tr></tbody></table></div>
    <h4>3 · A cuánto vendés</h4>
    ${paso4}
    ${parrafoPar}
    <h4>4 · El resultado</h4>
    <p><b>Total</b> = cobros + venta = ${fmt(r.cupones + r.capital)} + ${fmt(r.venta)} = <b>${fmt(r.total)}</b>. <b>Resultado</b> = total − lo pagado = ${fmt(r.total)} − ${fmt(paid)} = <b>${sgn(r.ganancia)}</b> (${fmtPct((r.ganancia / paid) * 100)} sobre lo invertido). La <b>TIR anual</b> (${r.tir == null ? "—" : fmtPct(r.tir * 100)}) es la que se llama XIRR: la tasa que descuenta todos esos movimientos (−${fmt(paid)} hoy, cada cobro en su fecha y la venta en la fecha de salida) a un valor presente de cero. Sirve para comparar contra otras inversiones aunque duren distinto.</p>
    ${paso6}
    <h4>Qué mirar (y qué no dice este análisis)</h4>
    <ul>
      <li><b>Escenario, no pronóstico:</b> la TIR (o la paridad) de salida es un supuesto que ponés vos. El análisis no dice qué tasa va a haber, solo cuánto resultado corresponde a cada una.</li>
      <li><b>Se supone que el bono sigue pagando.</b> En un default o reestructuración el precio ya no sale de descontar flujos a una TIR: depende de la recuperación esperada.</li>
      <li><b>Cuanto más corto el bono y más capital devuelve antes de la fecha, mayor el colchón:</b> parte de lo invertido vuelve a tu bolsillo antes del evento y solo el resto queda expuesto a la tasa.</li>
      <li>Mismo motor que el resto de la ficha: flujos del cronograma, TIR act/365 desde la liquidación T+1 y el mismo repricing que la tabla de sensibilidad. No incluye comisiones, impuestos ni el costo de salir (spread). El tramo entre hoy y la salida se supone sin volatilidad: solo importa la TIR de ese día.</li>
      <li>Fechas de referencia: elección 24-oct-2027 y eventual ballotage 21-nov-2027 (fijas en el código; el selector "O elegí fecha" permite cualquier otra).</li>
    </ul>`;
}

// el: contenedor; baseTir: TIR mostrada hoy (%); offset: calibración (TIR mostrada − TIR cruda)
export function renderEscenarios(el, inst, cf, dirtyActual, baseTir, offset) {
  const flows = (cf && cf.flows || []).filter((f) => f.dias != null);
  const fut = flows.filter((f) => f.dias > 0 && f.flujo > 0);
  if (!el) return;
  if (dirtyActual == null || baseTir == null || !fut.length) {
    el.innerHTML = `<div class="empty muted" style="padding:24px">Sin precio o flujo suficiente para armar escenarios</div>`;
    return;
  }
  const ref = flows.find((f) => f.fecha);
  const hoy = new Date(ref.fecha.getTime() - ref.dias * DAY);          // fecha de liquidación
  const hMax = fut[fut.length - 1].dias;
  const dEl = Math.round((fechaCfg(CFG.escenarios.eleccion) - hoy) / DAY);
  const dBal = Math.round((fechaCfg(CFG.escenarios.ballotage) - hoy) / DAY);
  const presets = [
    { k: "3m", t: "3 meses", d: 91 }, { k: "6m", t: "6 meses", d: 182 }, { k: "1a", t: "1 año", d: 365 },
    { k: "2a", t: "2 años", d: 730 },
    ...(dEl > 0 && dEl < hMax ? [{ k: "elec", t: "Elección 24-oct-27", d: dEl }] : []),
    ...(dBal > 0 && dBal < hMax ? [{ k: "ball", t: "Ballotage 21-nov-27", d: dBal }] : []),
    { k: "vto", t: "Vencimiento", d: hMax },
  ].filter((x) => x.d <= hMax);
  if (!presets.some((x) => x.k === state.preset) && state.preset !== "fecha") state.preset = presets[0].k;

  const horizonte = () => {
    if (state.preset === "fecha" && state.extra) {
      const d = Math.round((new Date(state.extra + "T00:00:00") - hoy) / DAY);
      return Math.max(1, Math.min(hMax, d));
    }
    return (presets.find((x) => x.k === state.preset) || presets[0]).d;
  };
  const yRaw = (tirPct) => (tirPct - offset) / 100;                    // TIR mostrada -> TIR cruda del flujo
  let yPct = baseTir;                                                  // TIR de salida elegida (%)
  let paid = dirtyActual;                                              // precio de compra (editable)
  let ventaManual = null;                                              // precio de venta fijado a mano (dirty c/100 VN original)
  let parPct = null;                                                   // paridad de salida (%): precio dirty ÷ valor técnico × 100

  const pintar = () => {
    const h = horizonte();
    const vtoH = h >= hMax;
    const V = vtAt(flows, h);                                          // valor técnico en la fecha de salida
    if (vtoH) ventaManual = null;
    if (parPct == null) parPct = V.vt > 0 ? (pvAt(flows, h, yRaw(yPct)) / V.vt) * 100 : 100;
    // Precio de venta que manda: el escrito a mano, o el de la paridad elegida; si no, el que sale de la TIR.
    let ventaEff = null;
    if (!vtoH) ventaEff = ventaManual != null ? ventaManual : state.modo === "par" ? (parPct / 100) * V.vt : null;
    if (ventaEff != null) {                                            // la TIR de salida es la implícita en ese precio
      const yi = tirImplicita(flows, h, ventaEff);
      if (yi != null) yPct = yi * 100 + offset; else if (ventaManual != null) { ventaManual = null; ventaEff = null; }
    }
    const r = escenario(flows, paid, h, yRaw(yPct), ventaEff);
    if ((ventaManual != null || state.modo === "tir") && V.vt > 0) parPct = (r.venta / V.vt) * 100;
    const residual = V.residual;
    const parAt = (yp) => (V.vt > 0 ? (pvAt(flows, h, yRaw(yp)) / V.vt) * 100 : null);
    const sucio100 = residual > 0 ? (r.venta / residual) * 100 : null;
    const eq = vtoH ? null : tirEquilibrio(flows, paid, h, 0);
    const eqT = vtoH ? null : tirEquilibrio(flows, paid, h, (state.target || 0) / 100);
    const eqPct = eq && eq.y != null ? eq.y * 100 + offset : null;
    const eqTPct = eqT && eqT.y != null ? eqT.y * 100 + offset : null;
    const fechaH = new Date(hoy.getTime() + h * DAY);
    const sMax = Math.max(baseTir + 30, (eqPct != null ? eqPct + 4 : 0), baseTir + 6, yPct + 1);
    const sMin = Math.min(Math.max(-20, baseTir - 6), yPct - 1);

    const filas = [-2, -1, 0, 1, 2, 5, 10, 20].map((d) => {
      const t = baseTir + d, e = escenario(flows, paid, h, yRaw(t));
      return `<tr class="${d === 0 ? "sens-cur" : ""}"><td class="l">${d === 0 ? "hoy" : (d > 0 ? "+" : "") + d + " pp"}</td><td>${fmtPct(t)}</td><td>${fmtPct(V.vt > 0 ? (e.venta / V.vt) * 100 : null, 1)}</td>
        <td>${fmt(e.venta)}</td><td>${fmt(e.total)}</td>
        <td class="${e.ganancia >= 0 ? "pos" : "neg"}">${sgn(e.ganancia)}</td>
        <td class="${(e.tir || 0) >= 0 ? "pos" : "neg"}">${e.tir == null ? "—" : fmtPct(e.tir * 100)}</td></tr>`;
    }).join("");

    const veredicto = vtoH
      ? `Al vencimiento no hay precio de venta: cobrás todos los flujos y la TIR es la de comprar y mantener (${fmtPct(r.tir != null ? r.tir * 100 : null)}).`
      : eq.estado === "libre"
        ? `Lo que cobrás hasta esa fecha (<b>${fmt(r.cupones + r.capital)}</b>) ya cubre lo pagado: no perdés plata en dólares nominales ni con el bono a cero.`
        : eq.estado === "imposible"
          ? `Aun con la TIR negativa no alcanzás a recuperar lo pagado: el horizonte es demasiado corto para ese precio.`
          : `Perdés plata recién si ese día el bono rinde más de <b>${fmtPct(eqPct)}</b> (hoy ${fmtPct(baseTir)}): colchón de <b>${fmt(eqPct - baseTir)} pp</b>.`;

    el.querySelector("#esc-out").innerHTML = `
      <div class="esc-cards">
        <div class="esc-card"><div class="k">Pagás hoy</div><div class="v"><input class="esc-in${paid !== dirtyActual ? " manual" : ""}" id="esc-paid" inputmode="decimal" value="${fmt(paid).replace(".", "")}" title="Editá el precio de compra"></div><div class="s">dirty c/100 VN original${paid !== dirtyActual ? ` · <a href="#" id="esc-paid-reset">↺ precio de mercado (${fmt(dirtyActual)})</a>` : " · editable"}</div></div>
        <div class="esc-card"><div class="k">Cobrás hasta ${fmtDate(fechaH)}</div><div class="v">${fmt(r.cupones + r.capital)}</div><div class="s">${fmt(r.cupones)} cupones + ${fmt(r.capital)} capital</div></div>
        <div class="esc-card"><div class="k">${vtoH ? "Venta" : "Vendés a"}</div><div class="v">${vtoH ? "—" : `<input class="esc-in${ventaManual != null ? " manual" : ""}" id="esc-venta" inputmode="decimal" value="${fmt(r.venta).replace(".", "")}" title="Editá el precio de venta">`}</div><div class="s">${vtoH ? "sin venta: hasta el vencimiento" : `paridad ${fmt(V.vt > 0 ? (r.venta / V.vt) * 100 : null, 1)}% · dirty ${fmt(sucio100)} c/100 residual · quedan ${fmt(residual, 0)} de capital${ventaManual != null ? ` · <a href="#" id="esc-venta-reset">↺ volver ${state.modo === "par" ? "a la paridad" : "a la TIR"}</a>` : " · editable"}`}</div></div>
        <div class="esc-card ${r.ganancia >= 0 ? "ok" : "mal"}"><div class="k">Resultado</div><div class="v">${sgn(r.ganancia)}</div><div class="s">TIR anual ${r.tir == null ? "—" : fmtPct(r.tir * 100)} · ${fmtPct((r.ganancia / paid) * 100)} total</div></div>
      </div>
      <div class="esc-eq"><div>${veredicto}</div></div>
      <div class="esc-split">
        ${chartSVG(flows, paid, h, yRaw(yPct), Math.min(hMax, Math.max(h * 1.6, h + 120)), hoy)}
        <div>
          <div class="esc-leg"><span style="--c:var(--green)">Total (bono + cobros)</span><span style="--c:var(--celeste)">Valor del bono</span><span style="--c:var(--muted)">Cobros acumulados</span></div>
          <table class="sens-table"><thead><tr><th class="l" colspan="2">TIR de salida</th><th>Paridad</th><th>Venta</th><th>Total</th><th>Result.</th><th>TIR anual</th></tr></thead><tbody>${filas}</tbody></table>
        </div>
      </div>
      ${vtoH ? "" : `<div class="esc-target">
        <label>Para ganar</label><input id="esc-tgt" inputmode="decimal" value="${fmt(state.target, 1).replace(",", ".")}"><span>% anual, la TIR de salida tiene que quedar por debajo de</span>
        <b>${eqT && eqT.estado === "libre" ? "cualquiera" : eqT && eqT.estado === "imposible" ? "ninguna (inalcanzable)" : fmtPct(eqTPct)}</b>
        ${eqT && eqT.estado === "ok" ? `<span class="muted">· precio de venta mínimo ${fmt(eqT.need)}</span>` : ""}
      </div>`}`;
    el.querySelector("#esc-met-body").innerHTML = didactica({ paid, r, h, fechaH, flows, residual, vtoH, eq, eqPct, baseTir, yPct, offset, ventaManual, hoy, V });
    const num = (x) => { const t = String(x).trim(); return parseFloat(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t); };   // "1.234,56" (es-AR) o "53.08"
    const iPaid = el.querySelector("#esc-paid"), iVenta = el.querySelector("#esc-venta");
    iPaid.addEventListener("change", () => { const v = num(iPaid.value); if (v > 0) paid = v; pintar(); });
    iPaid.addEventListener("keydown", (e) => { if (e.key === "Enter") iPaid.blur(); });
    const rp = el.querySelector("#esc-paid-reset");
    if (rp) rp.addEventListener("click", (e) => { e.preventDefault(); paid = dirtyActual; pintar(); });
    if (iVenta) {
      iVenta.addEventListener("change", () => { const v = num(iVenta.value); if (v > 0) ventaManual = v; pintar(); });
      iVenta.addEventListener("keydown", (e) => { if (e.key === "Enter") iVenta.blur(); });
    }
    const rv = el.querySelector("#esc-venta-reset");
    if (rv) rv.addEventListener("click", (e) => { e.preventDefault(); ventaManual = null; pintar(); });
    const t = el.querySelector("#esc-tgt");
    if (t) t.addEventListener("change", () => { const v = parseFloat(String(t.value).replace(",", ".")); state.target = Number.isFinite(v) ? v : 0; pintar(); });
    const rng = el.querySelector("#esc-y");
    const modoPar = state.modo === "par";
    if (modoPar) {                                                     // el slider recorre la paridad (a más TIR, menos paridad)
      const a = parAt(sMax), b = parAt(sMin);
      rng.min = Math.min(a != null ? a : parPct, parPct - 1); rng.max = Math.max(b != null ? b : parPct, parPct + 1); rng.value = parPct;
    } else { rng.min = sMin; rng.max = sMax; rng.value = yPct; }
    el.querySelector("#esc-yn").value = fmt(modoPar ? parPct : yPct, 2).replace(",", ".");
    el.querySelector("#esc-equiv").textContent = vtoH ? "" : modoPar
      ? `equivale a una TIR de salida de ${fmtPct(yPct)} · precio ${fmt(r.venta)}`
      : `equivale a una paridad de salida de ${fmtPct(V.vt > 0 ? (r.venta / V.vt) * 100 : null, 1)} · precio ${fmt(r.venta)}`;
    el.querySelectorAll("#esc-modo button").forEach((b) => b.classList.toggle("active", b.dataset.m === state.modo));
    el.querySelector("#esc-eqbtn").dataset.p = eq && eq.estado === "ok" && V.vt > 0 ? (eq.need / V.vt) * 100 : "";
    el.querySelector("#esc-hz").querySelectorAll("button").forEach((b) => b.classList.toggle("active", b.dataset.k === state.preset));
    el.querySelector("#esc-eqbtn").disabled = vtoH || eqPct == null;
    el.querySelector("#esc-eqbtn").dataset.v = eqPct == null ? "" : eqPct;
  };

  el.innerHTML = `
    <div class="esc-controls">
      <div><label>Horizonte de salida</label>
        <div class="seg" id="esc-hz">${presets.map((x) => `<button data-k="${x.k}">${x.t}</button>`).join("")}</div></div>
      <div><label>O elegí fecha</label><input type="date" id="esc-fecha" min="${isoLocal(new Date(hoy.getTime() + DAY))}" max="${isoLocal(new Date(hoy.getTime() + hMax * DAY))}"></div>
      <div class="esc-yw"><div class="seg" id="esc-modo"><button data-m="tir">TIR de salida (%)</button><button data-m="par">Paridad de salida (%)</button></div>
        <div class="esc-yrow"><input type="range" id="esc-y" step="0.1" value="${yPct}"><input id="esc-yn" inputmode="decimal"><button class="btn" id="esc-eqbtn" type="button">Ir al equilibrio</button></div><span class="esc-equiv muted" id="esc-equiv"></span></div>
    </div>
    <div id="esc-out"></div>
    <details class="esc-metodo" id="esc-met"><summary>¿Cómo se calcula? Paso a paso con estos números <span class="muted">· metodología completa en <a href="#/metodologia?escenarios">Metodología</a></span></summary><div id="esc-met-body"></div></details>`;

  el.querySelector("#esc-hz").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    state.preset = b.dataset.k; ventaManual = null; el.querySelector("#esc-fecha").value = ""; pintar();
  });
  el.querySelector("#esc-fecha").addEventListener("change", (e) => {
    if (!e.target.value) return;
    state.preset = "fecha"; state.extra = e.target.value; ventaManual = null; pintar();
  });
  const fijar = (v) => { if (state.modo === "par") parPct = v; else yPct = v; ventaManual = null; pintar(); };   // el slider y el campo mueven la variable elegida
  el.querySelector("#esc-modo").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b || b.dataset.m === state.modo) return;
    state.modo = b.dataset.m; ventaManual = null; pintar();                  // la variable que no se eligió ya quedó calculada: nada se pierde
  });
  el.querySelector("#esc-y").addEventListener("input", (e) => fijar(parseFloat(e.target.value)));
  el.querySelector("#esc-yn").addEventListener("change", (e) => {
    const v = parseFloat(String(e.target.value).replace(",", ".")); if (Number.isFinite(v) && (state.modo !== "par" || v > 0)) fijar(v);
  });
  el.querySelector("#esc-eqbtn").addEventListener("click", (e) => {
    const v = parseFloat(state.modo === "par" ? e.currentTarget.dataset.p : e.currentTarget.dataset.v);
    if (Number.isFinite(v)) fijar(v);
  });
  pintar();
}
