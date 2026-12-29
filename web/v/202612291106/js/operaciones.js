// Operaciones de Mi Portafolio: compras, ventas (totales o parciales), gastos y resultado realizado.
// Lo usan la página (app.js, premium/subportafolios.js vía armarPosiciones) y el bot (bot_srv.mjs,
// tenencia del cierre), así todos ven los mismos nominales. Sin DOM: corre en el navegador y en Node.
//
// Pedido de Fabricio 15/12/2026: cargar ventas totales o parciales, registro histórico por instrumento,
// ganancias y pérdidas, costo por PPC o PEPS a elección (botón), y gastos del bróker opcionales en %,
// en USD o en pesos (pasados a dólares al MEP del día).
//
// Formato del portafolio ({ ticker: [compras] } de siempre, en el servidor o en localStorage):
//   compra (lote): { fecha, precio, nominales, sub?, gastos?, gastosIn? }   — NO cambia al vender
//   "_ventas": { ticker: [venta] }, venta = { id, fecha, precio, nominales, gastos?, gastosIn? }
//   gastos   = USD ya calculados (vacío = 0); gastosIn = cómo se cargaron: { modo: "pct"|"usd"|"ars", valor, tc? }
// Las compras quedan como se cargaron y las ventas aparte: la tenencia de hoy (lotes abiertos) y el
// resultado de cada venta se calculan al mostrar, con el método elegido. Así se puede pasar de PPC a
// PEPS sin rehacer nada, y lo que solo lee compras (Armador, bond page) sigue igual. Todo lo que no es
// una lista (como "_ventas") no es una posición: el bot y el código anterior ya lo salteaban.
import { xirr } from "@clubfci/js/finance.js";

export const VENTAS = "_ventas";
export const METODOS = { ppc: "PPC", peps: "PEPS" };
export const METODO_DEF = "ppc";
const EPS = 1e-6;
const red = (x) => (Math.abs(x) < EPS ? 0 : Math.round(x * 1e6) / 1e6);
const num = (x) => Number(x) || 0;
const tISO = (f) => (f ? Date.parse(f + "T00:00:00") : -Infinity);   // compra sin fecha = la más vieja

// Portafolio guardado → { compras: {ticker: [lotes]}, ventas: {ticker: [ventas]} }.
export function separar(raw) {
  const compras = {}, ventas = {};
  for (const [k, v] of Object.entries(raw || {})) {
    if (k === VENTAS) {
      if (v && typeof v === "object") for (const [t, l] of Object.entries(v)) if (Array.isArray(l) && l.length) ventas[t] = l;
    } else if (Array.isArray(v)) compras[k] = v;
  }
  return { compras, ventas };
}
// Inversa de separar: lo que se guarda.
export function juntar(compras, ventas) {
  const o = {};
  for (const [k, v] of Object.entries(compras || {})) if (Array.isArray(v) && v.length) o[k] = v;
  const vs = {};
  for (const [k, v] of Object.entries(ventas || {})) if (Array.isArray(v) && v.length) vs[k] = v;
  if (Object.keys(vs).length) o[VENTAS] = vs;
  return o;
}

export const nuevoId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

// Gastos de una operación en USD a partir de cómo se cargaron. monto = precio × VN ÷ 100 (USD).
//   pct: % del monto · usd: tal cual · ars: pesos ÷ tc (MEP del día). null si falta el dato.
export function gastosUSD(gIn, monto) {
  if (!gIn || !(num(gIn.valor) > 0)) return 0;
  if (gIn.modo === "pct") return monto > 0 ? (monto * num(gIn.valor)) / 100 : null;
  if (gIn.modo === "ars") return num(gIn.tc) > 0 ? num(gIn.valor) / num(gIn.tc) : null;
  return num(gIn.valor);
}

// Gastos de la parte `vn` de una compra (se reparten en proporción a los nominales).
const prorrata = (l, vn) => { const g = num(l.gastos), n = num(l.nominales); return g && n ? (g * vn) / n : 0; };

// Aplica las ventas a las compras con el método elegido.
//   ppc:  cada venta sale de todas las compras anteriores en proporción (costo = PPC × VN vendidos; lo que
//         queda conserva su PPC).
//   peps: cada venta sale de las compras más viejas primero.
// Una venta solo toma compras con fecha hasta la suya (las sin fecha cuentan como anteriores).
// Devuelve:
//   abiertos: mismo largo y orden que `lots` (el índice sirve para borrar o asignar la compra):
//             { ...lote, idx, vn0 (comprados), nominales (lo que queda), gastos (los de lo que queda) }
//   asign:    por venta, en orden de fecha: { venta, j (índice en `ventas`), consumos: [{ idx, fecha,
//             precio, vn, gastos }], falta (VN vendidos de más: > 0 = la venta supera la tenencia) }
export function aplicarVentas(lots, ventas, metodo = METODO_DEF) {
  lots = lots || [];
  const rem = lots.map((l) => num(l.nominales));
  const orden = lots.map((_, i) => i).sort((a, b) => tISO(lots[a].fecha) - tISO(lots[b].fecha) || a - b);
  const vs = (ventas || []).map((v, j) => ({ v, j })).sort((a, b) => tISO(a.v.fecha) - tISO(b.v.fecha) || a.j - b.j);
  const asign = [];
  for (const { v, j } of vs) {
    const tv = tISO(v.fecha);
    // Sin hora, el mismo día no se sabe qué fue primero: la venta sale de lo que había ANTES de ese día y
    // las compras del mismo día solo cubren lo que falte (vender y recomprar con el sobrante deja la
    // recompra intacta; comprar y vender en el día sigue andando).
    const disp = orden.filter((i) => rem[i] > EPS && tISO(lots[i].fecha) <= tv);
    const grupos = [disp.filter((i) => tISO(lots[i].fecha) < tv), disp.filter((i) => tISO(lots[i].fecha) === tv)];
    let q = num(v.nominales);
    const consumos = [];
    for (const g of grupos) {
      if (q <= EPS) break;
      if (metodo === "peps") {
        for (const i of g) {
          if (q <= EPS) break;
          const c = Math.min(rem[i], q);
          rem[i] = red(rem[i] - c); q = red(q - c);
          consumos.push({ idx: i, vn: c });
        }
      } else {
        const total = g.reduce((s, i) => s + rem[i], 0);
        const k = total > 0 ? Math.min(1, q / total) : 0;
        for (const i of g) { const c = rem[i] * k; rem[i] = red(rem[i] - c); consumos.push({ idx: i, vn: c }); }
        q = red(Math.max(0, q - total));
      }
    }
    asign.push({
      venta: v, j, falta: q,
      consumos: consumos.filter((c) => c.vn > EPS).map((c) => ({ ...c, fecha: lots[c.idx].fecha, precio: lots[c.idx].precio, gastos: prorrata(lots[c.idx], c.vn) })),
    });
  }
  const abiertos = lots.map((l, i) => ({ ...l, idx: i, vn0: num(l.nominales), nominales: rem[i], gastos: prorrata(l, rem[i]) }));
  return { abiertos, asign };
}

// Primera venta que vende más de lo que había a su fecha (null si todo cierra). Sirve para validar
// una venta nueva y para no dejar borrar una compra que ya se vendió. No depende del método.
export function ventaSinTenencia(lots, ventas) {
  return aplicarVentas(lots, ventas, "peps").asign.find((a) => a.falta > EPS) || null;
}
// Nominales que quedan a una fecha (con las ventas hasta esa fecha).
export function tenenciaAl(lots, ventas, fecha) {
  const t = tISO(fecha);
  const comp = (lots || []).filter((l) => tISO(l.fecha) <= t).reduce((s, l) => s + num(l.nominales), 0);
  const vend = (ventas || []).filter((v) => tISO(v.fecha) <= t).reduce((s, v) => s + num(v.nominales), 0);
  return red(comp - vend);
}

// Resultado realizado de una venta (asign de aplicarVentas). cashflow = el de la especie (flujo.js), para
// los cupones y amortizaciones cobrados sobre lo vendido entre cada compra y la venta (los que caen el
// mismo día de la compra no, los del día de la venta sí: mismo criterio que positionPnL).
//   bruto = precio × VN ÷ 100 · neto = bruto − gastos de la venta · costo = precio de compra × VN ÷ 100 +
//   gastos de esas compras · resultado = neto − costo + cobrado · TIR = XIRR de compras, cobros y venta.
export function resultadoVenta(a, cashflow) {
  const v = a.venta, vn = num(v.nominales), tv = tISO(v.fecha);
  const bruto = (num(v.precio) * vn) / 100;
  const gastos = num(v.gastos);
  const neto = bruto - gastos;
  let costo = 0, completo = v.precio != null, cobrado = 0, tMin = null;
  const flujos = [];
  for (const c of a.consumos) {
    if (c.precio == null) completo = false;
    else {
      const cc = (c.precio * c.vn) / 100 + num(c.gastos);
      costo += cc;
      if (c.fecha) { const tl = tISO(c.fecha); flujos.push({ t: tl, v: -cc }); tMin = tMin == null ? tl : Math.min(tMin, tl); }
    }
    if (!c.fecha || !cashflow || !cashflow.flows) continue;
    const tl = tISO(c.fecha);
    for (const f of cashflow.flows) {
      const tf = f.fecha ? f.fecha.getTime() : NaN;
      if (!(tf > tl && tf <= tv)) continue;
      const x = (num(f.interes) + num(f.amort)) * c.vn / 100;
      if (x) { cobrado += x; flujos.push({ t: tf, v: x }); }
    }
  }
  if (a.falta > EPS) completo = false;
  const resPrecio = completo ? neto - costo : null;
  const resultado = resPrecio != null ? resPrecio + cobrado : null;
  const sinFecha = a.consumos.some((c) => !c.fecha);
  const dias = tMin != null ? Math.round((tv - tMin) / 86400000) : null;
  // TIR: con menos de 30 días entre la primera compra y la venta, anualizada no dice nada (igual que la
  // de Mis tenencias, TIR_MIN_DIAS de portatotal.js): se devuelve null pero los flujos quedan para el total.
  let tir = null, fl = null;
  if (completo && !sinFecha) { flujos.push({ t: tv, v: neto }); fl = flujos; if (dias >= 30) tir = xirr(flujos); }
  return {
    vn, bruto, gastos, neto, costo, cobrado, resPrecio, resultado, completo, dias, tir, flujos: fl,
    pct: resultado != null && costo ? (resultado / costo) * 100 : null,
    ppcVendido: completo && vn ? ((costo - a.consumos.reduce((s, c) => s + num(c.gastos), 0)) / vn) * 100 : null,
  };
}

// Suma de resultados de varias ventas (de una especie o de todo el portafolio).
// TIR del conjunto = XIRR de todos los flujos juntos (solo si todas las ventas tienen precio y fechas).
export function sumarRealizado(rs) {
  const t = { vn: 0, bruto: 0, gastos: 0, neto: 0, costo: 0, cobrado: 0, resultado: 0, completo: true, n: 0, dias: 0, tir: null };
  const fl = [];
  for (const r of rs) {
    t.n++; t.vn += r.vn; t.bruto += r.bruto; t.gastos += r.gastos; t.neto += r.neto; t.cobrado += r.cobrado;
    if (r.resultado == null) { t.completo = false; continue; }
    t.costo += r.costo; t.resultado += r.resultado;
    if (r.flujos) { fl.push(...r.flujos); t.dias = Math.max(t.dias, r.dias || 0); } else t.completo = false;
  }
  t.pct = t.costo ? (t.resultado / t.costo) * 100 : null;
  if (t.completo && t.dias >= 30) t.tir = xirr(fl);
  return t;
}

const isoLocal = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

// Cupones y amortizaciones cobrados en una especie, uno por pago del cronograma, con los nominales que
// había ese día (pedido de Fabricio 21/12/2026: verlos en el registro junto a compras y ventas).
// Mismo criterio que positionPnL (lo que queda) y resultadoVenta (lo vendido), así las filas suman lo
// mismo que el Cobrado de esas dos cuentas: cada parte de una compra cobra los pagos posteriores a la
// compra (el del mismo día no) y hasta su venta (el del día de la venta sí); lo que queda cobra hasta hoy
// (`dias <= 0`, contado desde la liquidación). Las compras sin fecha no cobran, igual que allá. El total
// de cada pago no depende de PPC o PEPS: es lo comprado antes de ese día menos lo vendido antes de ese día.
// Cada fila: { tipo: "cobro", fecha, vn, tasa, interes, amort, porCien (por 100 VN), cupon, capital, monto } (USD).
export function cobros(lots, ventas, metodo, cashflow) {
  if (!cashflow || !cashflow.flows) return [];
  const { abiertos, asign } = aplicarVentas(lots, ventas, metodo);
  const tramos = [];   // { t0: compra, t1: venta (null = sigue), vn }
  for (const a of asign) for (const c of a.consumos) if (c.fecha) tramos.push({ t0: tISO(c.fecha), t1: tISO(a.venta.fecha), vn: c.vn });
  for (const l of abiertos) if (l.fecha && l.nominales > EPS) tramos.push({ t0: tISO(l.fecha), t1: null, vn: l.nominales });
  const filas = [];
  for (const f of cashflow.flows) {
    const tf = f.fecha ? f.fecha.getTime() : NaN, porCien = num(f.interes) + num(f.amort);
    if (!isFinite(tf) || !porCien) continue;
    let vn = 0;
    for (const p of tramos) if (tf > p.t0 && (p.t1 == null ? f.dias != null && f.dias <= 0 : tf <= p.t1)) vn += p.vn;
    vn = red(vn);
    if (vn <= EPS) continue;
    filas.push({
      tipo: "cobro", fecha: isoLocal(f.fecha), vn, tasa: f.tasa, interes: num(f.interes), amort: num(f.amort), porCien,
      cupon: (num(f.interes) * vn) / 100, capital: (num(f.amort) * vn) / 100, monto: (porCien * vn) / 100,
    });
  }
  return filas;
}

// Toda la plata de una especie, de la primera compra a hoy: lo pagado en compras (con gastos), lo
// cobrado en ventas (netas de gastos) y en cupones y amortizaciones, y lo que vale hoy lo que queda.
// resultado = ventas netas + cobros + valor hoy − pagado = realizado + no realizado (las mismas cuentas
// del resumen del panel). TIR = XIRR de todo eso (vendiendo hoy al precio actual): es la "TIR (histórica)"
// de Mis tenencias (pedido de Fabricio 21/12/2026). Se calcula siempre que estén todos los datos; mostrarla
// o no con menos de 30 días (`dias`) lo decide la pantalla. `flujos` = esos movimientos, para el Total.
// px = precio dirty de hoy (sin él y con tenencia, no hay valor ni resultado). Sin cashflow (cronograma
// cargando) los cobros no se saben: resultado null.
export function cajaEspecie(lots, ventas, metodo, cashflow, px) {
  lots = lots || []; ventas = ventas || [];
  const cob = cobros(lots, ventas, metodo, cashflow);
  let pagado = 0, gCompra = 0, ventasNetas = 0, gVenta = 0, completo = !!(cashflow && cashflow.flows), sinFecha = false, tMin = null;
  const fl = [];
  for (const l of lots) {
    const vn = num(l.nominales);
    if (l.precio == null) { completo = false; continue; }
    const m = (l.precio * vn) / 100 + num(l.gastos);
    pagado += m; gCompra += num(l.gastos);
    if (l.fecha) { const t = tISO(l.fecha); fl.push({ t, v: -m }); tMin = tMin == null ? t : Math.min(tMin, t); } else sinFecha = true;
  }
  for (const v of ventas) {
    if (v.precio == null) { completo = false; continue; }
    const m = (v.precio * num(v.nominales)) / 100 - num(v.gastos);
    ventasNetas += m; gVenta += num(v.gastos);
    if (v.fecha) fl.push({ t: tISO(v.fecha), v: m }); else sinFecha = true;
  }
  const cobrado = cob.reduce((s, c) => s + c.monto, 0);
  for (const c of cob) fl.push({ t: tISO(c.fecha), v: c.monto });
  const vnHoy = red(lots.reduce((s, l) => s + num(l.nominales), 0) - ventas.reduce((s, v) => s + num(v.nominales), 0));
  const valorHoy = vnHoy > EPS ? (px != null ? (px * vnHoy) / 100 : null) : 0;
  if (valorHoy == null) completo = false;
  const resultado = completo ? ventasNetas + cobrado + valorHoy - pagado : null;
  const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
  const dias = tMin != null ? Math.round((hoy.getTime() - tMin) / 86400000) : null;
  let tir = null, flujos = null;
  if (resultado != null && !sinFecha && fl.length) {
    if (valorHoy > 0) fl.push({ t: hoy.getTime(), v: valorHoy });
    flujos = fl;
    tir = xirr(fl);
  }
  return {
    nCompras: lots.length, pagado, gCompra, nVentas: ventas.length, ventasNetas, gVenta,
    nCobros: cob.length, cobrado, vnHoy, valorHoy, resultado, completo, dias, tir, flujos,
    pct: resultado != null && pagado ? (resultado / pagado) * 100 : null,
  };
}

// Registro histórico de una especie: compras, ventas y (con cashflow) los cobros de cupón y
// amortización, por fecha, con la tenencia después de cada una.
// Cada fila: { tipo: "compra"|"venta"|"cobro", fecha, precio, vn, monto, gastos, gastosIn, idx (compra) |
// j (venta), tenencia, r (resultado de la venta, si es venta) }; las de cobro, además, lo de `cobros`.
// Un cobro va primero en su día: lo cobra lo que había antes (la compra de ese día no, la venta sí).
export function historial(lots, ventas, metodo, cashflow) {
  const { asign } = aplicarVentas(lots, ventas, metodo);
  const rPorJ = new Map(asign.map((a) => [a.j, resultadoVenta(a, cashflow)]));
  const filas = [
    ...(lots || []).map((l, idx) => ({ tipo: "compra", fecha: l.fecha, precio: l.precio, vn: num(l.nominales), gastos: num(l.gastos), gastosIn: l.gastosIn || null, idx, sub: l.sub })),
    ...(ventas || []).map((v, j) => ({ tipo: "venta", fecha: v.fecha, precio: v.precio, vn: num(v.nominales), gastos: num(v.gastos), gastosIn: v.gastosIn || null, j, r: rPorJ.get(j) })),
    ...cobros(lots, ventas, metodo, cashflow).map((c) => ({ ...c, precio: null, gastos: 0, gastosIn: null })),
  ];
  // Por fecha. El mismo día, las ventas van primero si lo que había antes alcanza (como en aplicarVentas);
  // si no, primero las compras del día (compra y venta en el día).
  const ventasPrimero = new Set();
  for (const f of filas) {
    if (f.tipo !== "venta" || ventasPrimero.has(f.fecha)) continue;
    const t = tISO(f.fecha);
    const antes = (lots || []).filter((l) => tISO(l.fecha) < t).reduce((s, l) => s + num(l.nominales), 0)
      - (ventas || []).filter((v) => tISO(v.fecha) < t).reduce((s, v) => s + num(v.nominales), 0);
    const delDia = (ventas || []).filter((v) => tISO(v.fecha) === t).reduce((s, v) => s + num(v.nominales), 0);
    if (antes + EPS >= delDia) ventasPrimero.add(f.fecha);
  }
  const rango = (f) => f.tipo === "cobro" ? -1 : (f.tipo === "compra") === ventasPrimero.has(f.fecha) ? 1 : 0;
  filas.sort((a, b) => tISO(a.fecha) - tISO(b.fecha) || rango(a) - rango(b) || (a.idx ?? a.j ?? 0) - (b.idx ?? b.j ?? 0));
  let ten = 0;
  for (const f of filas) {
    if (f.tipo === "cobro") { f.tenencia = ten; continue; }   // no cambia los nominales; monto = lo cobrado
    f.monto = f.precio != null ? (f.precio * f.vn) / 100 : null;
    ten = red(ten + (f.tipo === "compra" ? f.vn : -f.vn));
    f.tenencia = ten;
  }
  return filas;
}
