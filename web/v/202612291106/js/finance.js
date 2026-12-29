// Cálculos financieros: valor presente, métricas de cartera.

// Valor presente de un flujo descontado a la TIR (anual, base 365).
export function presentValue(flujo, dias, tirPct) {
  if (tirPct == null || dias == null) return null;
  return flujo / Math.pow(1 + tirPct / 100, dias / 365);
}

// Próximos flujos de una tenencia (nominales) ordenados por fecha.
export function holdingFlows(inst, cashflow, nominales) {
  if (!cashflow) return [];
  const factor = nominales / 100; // flujos están por cada 100 de VN
  return cashflow.flows
    .filter((f) => f.dias != null && f.dias > 0)
    .map((f) => ({
      ticker: inst.ticker,
      nombre: inst.nombre,
      fecha: f.fecha,
      interes: f.interes * factor,
      amort: f.amort * factor,
      total: f.flujo * factor,
    }));
}

// Nominales totales de una posición (suma de todas las compras/lots).
export function positionTotals(lots) {
  return (lots || []).reduce((s, l) => s + (Number(l.nominales) || 0), 0);
}

// PnL de una posición a partir de sus compras (lots) y el precio dirty actual.
// lot: { fecha:"YYYY-MM-DD"|null, precio:dirty|null, nominales, gastos? }. `gastos` (USD, comisiones del
// bróker de esa compra, js/operaciones.js) suma al costo y a la TIR, no al PPC (que es solo precio).
// Con ventas, los lots que llegan son los ABIERTOS (aplicarVentas): nominales y gastos de lo que queda.
export function positionPnL(inst, lots, currentDirty, cashflow) {
  let totalNom = 0, cost = 0, costNom = 0, costPrecio = 0;
  for (const l of lots || []) {
    const nom = Number(l.nominales) || 0;
    totalNom += nom;
    if (l.precio != null && nom) { costPrecio += (l.precio / 100) * nom; cost += (l.precio / 100) * nom + (Number(l.gastos) || 0); costNom += nom; }
  }
  const avgPrice = costNom ? (costPrecio / costNom) * 100 : null;
  const marketValue = currentDirty != null ? (currentDirty / 100) * totalNom : null;
  const mvCosted = currentDirty != null ? (currentDirty / 100) * costNom : null;
  const pnlPrice = (mvCosted != null && costNom) ? mvCosted - cost : null;
  const pnlPricePct = (pnlPrice != null && cost) ? (pnlPrice / cost) * 100 : null;

  // cobros (cupón + amort) recibidos desde cada compra hasta hoy
  let income = 0;
  if (cashflow && cashflow.flows) {
    for (const l of lots || []) {
      if (l.fecha == null || !l.nominales) continue;
      const lotT = new Date(l.fecha + "T00:00:00").getTime();
      for (const f of cashflow.flows) {
        if (f.fecha && f.dias != null && f.dias <= 0 && f.fecha.getTime() > lotT) {
          income += ((f.interes || 0) + (f.amort || 0)) * (Number(l.nominales) || 0) / 100;
        }
      }
    }
  }
  const total = pnlPrice != null ? pnlPrice + income : null;
  const totalPct = (total != null && cost) ? (total / cost) * 100 : null;
  const incomePct = (cashflow && cost) ? (income / cost) * 100 : null;

  // TIR de la tenencia (XIRR act/365) saliendo HOY al precio actual: cada compra con fecha y precio
  // es un flujo negativo en su fecha; cada cupón/amortización cobrado después de esa compra, positivo
  // en su fecha de pago; y el valor de mercado de esos nominales, positivo hoy. `flujosTir` se
  // devuelve para la TIR del total de la cartera (se juntan los de todas las tenencias).
  let tir = null, diasTenencia = null;
  const flujosTir = [];
  if (currentDirty != null) {
    const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
    let tMin = null, nomTir = 0;
    for (const l of lots || []) {
      const nom = Number(l.nominales) || 0;
      if (l.fecha == null || l.precio == null || !nom) continue;
      const lotT = new Date(l.fecha + "T00:00:00").getTime();
      if (!isFinite(lotT)) continue;
      flujosTir.push({ t: lotT, v: -((l.precio / 100) * nom + (Number(l.gastos) || 0)) });
      tMin = tMin == null ? lotT : Math.min(tMin, lotT);
      nomTir += nom;
      for (const f of (cashflow && cashflow.flows) || []) {
        if (f.fecha && f.dias != null && f.dias <= 0 && f.fecha.getTime() > lotT) {
          const v = ((f.interes || 0) + (f.amort || 0)) * nom / 100;
          if (v) flujosTir.push({ t: f.fecha.getTime(), v });
        }
      }
    }
    if (nomTir) {
      flujosTir.push({ t: hoy.getTime(), v: (currentDirty / 100) * nomTir });
      diasTenencia = Math.round((hoy.getTime() - tMin) / 86400000);
      tir = xirr(flujosTir);
    }
  }
  return { totalNom, cost, costNom, avgPrice, marketValue, pnlPrice, pnlPricePct, income, incomePct, total, totalPct, tir, diasTenencia, flujosTir };
}

// TIR (XIRR) de flujos fechados [{t: ms, v}], en % efectivo anual con días corridos / 365.
// Bisección entre −99% y +10.000%: con compras (−) antes que cobros (+) el valor presente baja
// al subir la tasa y hay una sola raíz. null si no hay flujos de los dos signos o no cambia de signo.
export function xirr(flujos) {
  const fs = (flujos || []).filter((f) => f && isFinite(f.t) && isFinite(f.v) && f.v !== 0);
  if (fs.length < 2 || !fs.some((f) => f.v > 0) || !fs.some((f) => f.v < 0)) return null;
  const t0 = Math.min(...fs.map((f) => f.t));
  const ys = fs.map((f) => ({ y: (f.t - t0) / (365 * 86400000), v: f.v }));
  const vpn = (r) => ys.reduce((s, f) => s + f.v / Math.pow(1 + r, f.y), 0);
  let lo = -0.99, hi = 100, flo = vpn(lo);
  if (flo * vpn(hi) > 0) return null;
  for (let i = 0; i < 200 && hi - lo > 1e-10; i++) {
    const mid = (lo + hi) / 2, fm = vpn(mid);
    if (fm === 0) return mid * 100;
    if (flo * fm < 0) hi = mid; else { lo = mid; flo = fm; }
  }
  return ((lo + hi) / 2) * 100;
}

// Métricas agregadas de la cartera.
export function portfolioMetrics(positions) {
  // positions: [{ inst, lots, cashflow?, livePrice? }]
  let valorMercado = 0, costoTotal = 0, pnlTotal = 0, ingresoTotal = 0;
  let tirPond = 0, durPond = 0, pesoTotal = 0;
  let proxCobro = null;
  const flujosFuturos = [];

  for (const p of positions) {
    const { inst } = p;
    const nominales = positionTotals(p.lots);
    if (!nominales) continue;
    const pnl = positionPnL(inst, p.lots, priceOf(p), p.cashflow);
    costoTotal += pnl.cost;
    if (pnl.pnlPrice != null) pnlTotal += pnl.pnlPrice;
    ingresoTotal += pnl.income;
    // valor de mercado a precio dirty (lo que efectivamente se paga/cobra)
    const px = priceOf(p);
    const vm = px != null ? (px / 100) * nominales : 0;
    valorMercado += vm;
    if (inst.tir != null && vm > 0) { tirPond += inst.tir * vm; pesoTotal += vm; }
    if (inst.modDuration != null && vm > 0) durPond += inst.modDuration * vm;

    if (p.cashflow) {
      for (const f of holdingFlows(inst, p.cashflow, nominales)) {
        flujosFuturos.push(f);
        if (!proxCobro || f.fecha < proxCobro.fecha) proxCobro = f;
      }
    }
  }
  flujosFuturos.sort((a, b) => a.fecha - b.fecha);
  return {
    valorMercado, costoTotal, pnlTotal, ingresoTotal,
    pnlTotalPct: costoTotal ? (pnlTotal / costoTotal) * 100 : null,
    resultadoTotal: pnlTotal + ingresoTotal,
    resultadoTotalPct: costoTotal ? ((pnlTotal + ingresoTotal) / costoTotal) * 100 : null,
    tir: pesoTotal ? tirPond / pesoTotal : null,
    duration: pesoTotal ? durPond / pesoTotal : null,
    proxCobro,
    flujosFuturos,
    nPosiciones: positions.filter((p) => positionTotals(p.lots) > 0).length,
  };
}

// Precio limpio estimado = paridad * (valor residual / 100).
export function cleanPrice(inst) {
  if (inst.paridad == null) return null;
  const vr = inst.valorResidual != null ? inst.valorResidual : 100;
  return inst.paridad * (vr / 100);
}

// Precio dirty de una posición. Prioridad: precio en vivo (data912) > dirty de la
// planilla (fila de liquidación) > estimación clean.
export function priceOf(p) {
  if (p.livePrice != null) return p.livePrice;
  if (p.cashflow && p.cashflow.dirtyPrice != null) return p.cashflow.dirtyPrice;
  return cleanPrice(p.inst);
}

// TIR (%) que iguala el valor presente de los flujos futuros con el precio dirty.
// Bisección robusta sobre el rango -99%..+1000%.
export function yieldFromPrice(flows, dirtyPrice) {
  const fut = (flows || []).filter((f) => f.dias != null && f.dias > 0 && f.flujo != null);
  if (!fut.length || !(dirtyPrice > 0)) return null;
  const npv = (r) => fut.reduce((s, f) => s + f.flujo / Math.pow(1 + r, f.dias / 365), 0) - dirtyPrice;
  let lo = -0.9899, hi = 1.0;
  let flo = npv(lo);
  let fhi = npv(hi);
  // expandir el extremo superior hasta encontrar cambio de signo
  let guard = 0;
  while (flo * fhi > 0 && guard++ < 40) { hi *= 1.6; fhi = npv(hi); if (hi > 1e4) break; }
  if (flo * fhi > 0) return null;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2, fm = npv(mid);
    if (Math.abs(fm) < 1e-7) return mid * 100;
    if (flo * fm < 0) { hi = mid; fhi = fm; } else { lo = mid; flo = fm; }
  }
  return ((lo + hi) / 2) * 100;
}

// Flujos netos de comisiones (por 100 VN), listos para `yieldFromPrice`.
// com = { cupon, capital, venta } en % (opcionales, 0 si faltan): cada cobro de renta se
// reduce `cupon`% y cada cobro de capital `capital`%. Con `venta = {dias, px}` el
// escenario no llega al vencimiento: se cobran los pagos hasta `dias` y ese día se
// vende a `px` (dirty, c/100 VN), descontando la comisión de venta.
export function netCashflows(flows, com = {}, venta = null) {
  const kCup = 1 - (com.cupon || 0) / 100, kCap = 1 - (com.capital || 0) / 100;
  const fut = (flows || []).filter((f) => f.dias != null && f.dias > 0);
  const hasta = venta ? fut.filter((f) => f.dias <= venta.dias) : fut;
  const out = hasta.map((f) => ({ dias: f.dias, flujo: (f.interes || 0) * kCup + (f.amort || 0) * kCap }));
  if (venta) out.push({ dias: venta.dias, flujo: venta.px * (1 - (com.venta || 0) / 100) });
  return out;
}

// TIR a una fecha CUALQUIERA (no sólo "hoy"): recalcula los días de cada flujo
// desde `refDate` en vez de usar el `dias` ya calculado en `flows` (que viene
// fijo respecto a la liquidación de hoy). Sirve para reconstruir la TIR
// histórica día a día del gráfico premium -- reutiliza `yieldFromPrice` tal
// cual, sólo le arma un array de flujos "corridos" a la fecha pedida.
// El flujo de cada pago se rearma como interés + amortización: cashflowApp pone
// `flujo` = 0 en los pagos anteriores a HOY, y en una fecha pasada esos pagos
// todavía estaban por cobrarse (sin esto, la TIR de las ruedas anteriores al
// último cupón salía baja: OZC3 daba 3,7% en vez de ~8% antes del cupón del
// 29/11/2026; arreglado el 15/12/2026).
export function yieldAtDate(flows, price, refDate) {
  if (!refDate) return null;
  const ref = refDate.getTime();
  const shifted = (flows || [])
    .filter((f) => f.fecha)
    .map((f) => ({ ...f, flujo: (f.interes || 0) + (f.amort || 0), dias: Math.round((f.fecha.getTime() - ref) / 86400000) }));
  return yieldFromPrice(shifted, price);
}

// Modified Duration a una tasa dada (raw, act/365) — el estándar para medir
// sensibilidad: el precio cae ~MD% por cada punto porcentual que sube la TIR.
// Macaulay = Σ t·VP(t) / ΣVP(t)  ;  Modified = Macaulay / (1 + y)
export function modifiedDuration(flows, ratePct) {
  const fut = (flows || []).filter((f) => f.dias != null && f.dias > 0 && f.flujo != null);
  if (!fut.length || ratePct == null) return null;
  const y = ratePct / 100;
  let vp = 0, tvp = 0;
  for (const f of fut) {
    const t = f.dias / 365;
    const v = f.flujo / Math.pow(1 + y, t);
    vp += v; tvp += t * v;
  }
  if (!(vp > 0)) return null;
  return (tvp / vp) / (1 + y);
}

// Precio dirty implícito para una tasa (raw, act/365): VP de los flujos futuros.
export function priceFromYield(flows, ratePct) {
  const fut = (flows || []).filter((f) => f.dias != null && f.dias > 0 && f.flujo != null);
  const r = ratePct / 100;
  return fut.reduce((s, f) => s + f.flujo / Math.pow(1 + r, f.dias / 365), 0);
}

// Interés corrido a la fecha de liquidación, devengado linealmente dentro del
// período de cupón vigente: interés_del_cupón × (días transcurridos / días del período).
export function accruedInterest(cf) {
  const flows = (cf && cf.flows ? cf.flows : []).filter((f) => f.dias != null && f.fecha);
  if (!flows.length) return 0;
  const i = flows.findIndex((f) => f.dias > 0); // primer cupón futuro
  if (i <= 0) return 0;                          // sin cupón previo conocido
  const next = flows[i], prev = flows[i - 1];
  const periodDays = Math.round((next.fecha - prev.fecha) / 86400000);
  if (!(periodDays > 0)) return 0;
  const elapsed = periodDays - next.dias;
  if (elapsed <= 0) return 0;
  return (next.interes || 0) * (elapsed / periodDays);
}

// Valor Técnico = capital residual + intereses corridos.
export function valorTecnico(inst, accrued) {
  const vr = inst.valorResidual != null ? inst.valorResidual : 100;
  return vr + (accrued || 0);
}

// Serie de Valor Técnico (residual + corrido) para una lista de fechas (Date).
// El VT NO es constante: sube a diario por devengamiento y cae en cada pago de
// cupón/amortización ("serrucho"). Generaliza accruedInterest para cualquier fecha,
// no sólo "hoy" — usa las MISMAS fechas/montos de cf.flows (sin llamadas extra).
// flows debe venir ordenado cronológicamente (como lo entrega loadCashflow).
//
// `freq` (pagos por año) es opcional pero importante: para fechas ANTERIORES al primer
// flow registrado (ej. cotización desde antes del primer cupón, algo que sólo se ve
// ahora que el histórico de precios va más atrás que 1 año) no hay un "prev" del cual
// devengar. Sin freq, esas ruedas quedaban en VT plano (100, sin devengo) porque no había
// forma de saber cuándo había empezado ese primer período. Con freq se estima el inicio
// del período como `primer flow − 365/freq días`, y el devengo crece normal desde ahí.
export function vtSeries(flows, dates, freq) {
  const fl = (flows || []).filter((f) => f.fecha);
  if (!fl.length || !dates || !dates.length) return [];
  const periodoEstimado = freq > 0 ? 365 / freq : null;
  let i = 0; // puntero al primer flow con fecha > d ("next")
  return dates.map((d) => {
    while (i < fl.length && fl[i].fecha <= d) i++;
    const next = fl[i] || null;
    const prev = fl[i - 1] || null;
    const residual = prev ? prev.residual : 100; // antes del primer registro: 100% residual
    if (!next) return residual; // posterior al último flow (vencido): sin más devengo
    const prevDate = prev ? prev.fecha
      : periodoEstimado ? new Date(next.fecha.getTime() - periodoEstimado * 86400000)
      : next.fecha;
    const periodDays = (next.fecha - prevDate) / 86400000;
    let accrued = 0;
    if (periodDays > 0) {
      const elapsed = Math.max(0, Math.min(periodDays, (d - prevDate) / 86400000));
      accrued = (next.interes || 0) * (elapsed / periodDays);
    }
    return residual + accrued;
  });
}

// Recalcula métricas del bono para un precio DIRTY hipotético (los bonos AR
// cotizan dirty). accrued = interés corrido. Definiciones de la planilla:
// Valor Técnico = residual + corrido ; Paridad = dirty / Valor Técnico × 100.
export function simulatePrice(inst, flows, dirtyInput, accrued) {
  const vr = inst.valorResidual != null ? inst.valorResidual : 100;
  const clean = dirtyInput - (accrued || 0);
  const vt = vr + (accrued || 0);
  const tir = yieldFromPrice(flows, dirtyInput);
  const paridad = vt ? (dirtyInput / vt) * 100 : null;
  // current yield = cupón anual sobre el residual / precio limpio
  const cuponAnual = inst.renta != null ? inst.renta * (vr / 100) : null;
  const currentYield = cuponAnual != null ? (cuponAnual / clean) * 100 : null;
  return { dirty: dirtyInput, clean, vt, tir, paridad, currentYield };
}
