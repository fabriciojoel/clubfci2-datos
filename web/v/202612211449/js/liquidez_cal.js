// Calendario de pagos de ON hard-dollar (#/liquidez/calendario?m=36&mes=2027-07).
// Barras mensuales apiladas (capital al vencimiento, amortización parcial, renta) para los próximos
// m meses y, al elegir un mes, el detalle por emisor separando ley argentina y Nueva York.
// Todo se calcula en el navegador con el universo + el monto en circulación de BYMA
// (liquidez_datos.js): una ON nueva cargada con tools/on.mjs aparece sola.
// Idea: gráficos de Ricardo Contreras Páez (@desvioestandar) sobre BYMA, extendidos a 3 años o más.

import { CFG } from "@clubfci/js/config.js";
import { loadEmisores, emisorDeTicker } from "@clubfci/js/emisores.js";
import { subNav, linkMetodo } from "@clubfci/js/liquidez.js";
import { cargarBase, pagosEnVentana, esHD, esSobUSD, emisorLiq, hoyISO, masMeses, fmt, esc, mm, fecha, link, origenMonto, FUENTES } from "@clubfci/js/liquidez_datos.js";

// Horizontes: CFG.liquidez.horizontes (js/config.js)
const MES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const mesTxt = (ym) => `${MES[+ym.slice(5, 7) - 1]}-${ym.slice(2, 4)}`;
const COL = { final: "var(--celeste)", parcial: "var(--green)", renta: "var(--accent)", sob: "#b583f0", prov: "#ef7aa6" };
const SEGS = ["final", "parcial", "renta", "sob", "prov"];

function params() {
  const q = new URLSearchParams((location.hash.split("?")[1] || ""));
  const m = +q.get("m");
  return { meses: CFG.liquidez.horizontes.includes(m) ? m : 36, mes: /^\d{4}-\d{2}$/.test(q.get("mes") || "") ? q.get("mes") : null, sob: q.get("sob") === "1" };
}
// `sob` = el botón de soberanos y provinciales está activado; se conserva en todos los links del calendario
let SOB = false;
const url = (meses, mes, sob = SOB) => `#/liquidez/calendario?m=${meses}${mes ? "&mes=" + mes : ""}${sob ? "&sob=1" : ""}`;

export async function renderCalendario(app) {
  app.innerHTML = `<div class="loader"><div class="spin"></div> Armando el calendario…</div>`;
  let base, emi;
  try {
    [base, emi] = await Promise.all([cargarBase(), loadEmisores()]);
  } catch (e) {
    app.innerHTML = `<div class="empty"><h3>No se pudo cargar el calendario</h3><p class="muted">${esc(e.message)}</p></div>`;
    return;
  }
  const { uni, montos, liq } = base;
  const { meses, mes: mesSel, sob } = params();
  SOB = sob;
  const desde = hoyISO(), hasta = masMeses(desde, meses);
  const { pagos, sinMonto, duplicadas, canceladas } = pagosEnVentana(uni, montos, desde, hasta, sob);

  // emisor de cada pago: el de la app (calificadoras) si lo hay; si no, el nombre que publica BYMA
  const emisorDe = (p) => {
    if (p.tipo === "sob") return { clave: "sob:" + (p.emisorU || "Gobierno Nacional"), nombre: p.emisorU.replace(/^Banco Central.*/, "BCRA (BOPREAL)") || "Gobierno Nacional", href: null };
    if (p.tipo === "prov") { const n = p.nombre.replace(/\s+(\d{2,4}.*|S\d+.*)$/i, "").toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase()); return { clave: "prov:" + n, nombre: "Prov./Ciudad: " + n, href: null }; }
    const e = emisorDeTicker(emi, p.ticker);
    if (e) return { clave: e.id, nombre: e.nombre, href: `#/emisor/${encodeURIComponent(e.id)}` };
    const l = emisorLiq(liq.emisores, p.ticker);  // emisores sin calificación local que igual están en Liquidez (TGS)
    if (l) return { clave: l.id, nombre: l.nombre, href: null };
    const n = p.emisorBYMA || p.nombre.replace(/\s+(C\.?\s?\w+|CL\.?\s?\w+|S\.?\s?\d+.*)$/i, "");
    return { clave: "byma:" + n, nombre: n, href: null };
  };

  // por mes
  const porMes = new Map();
  for (let i = 0; i <= meses; i++) {
    const ym = masMeses(desde, i).slice(0, 7);
    if (ym <= hasta.slice(0, 7)) porMes.set(ym, { final: 0, parcial: 0, renta: 0, sob: 0, prov: 0, n: 0 });
  }
  for (const p of pagos) {
    const o = porMes.get(p.fecha.slice(0, 7));
    if (!o) continue;
    if (p.tipo === "on") {
      o[p.final ? "final" : "parcial"] += p.capital;
      o.renta += p.renta;
    } else o[p.tipo] += p.capital + p.renta;  // soberanos y provinciales: un solo color, capital + renta
    o.n++;
  }
  const filas = [...porMes.entries()].map(([ym, o]) => ({ ym, ...o, total: o.final + o.parcial + o.renta + o.sob + o.prov }));
  const tot = filas.reduce((a, f) => ({ final: a.final + f.final, parcial: a.parcial + f.parcial, renta: a.renta + f.renta, sob: a.sob + f.sob, prov: a.prov + f.prov }), { final: 0, parcial: 0, renta: 0, sob: 0, prov: 0 });
  const totON = tot.final + tot.parcial + tot.renta;
  const total = totON + tot.sob + tot.prov;
  const nSob = uni.items.filter((x) => esSobUSD(x) && x.categoria === "Soberano").length, nProv = uni.items.filter((x) => esSobUSD(x) && x.categoria !== "Soberano").length;
  const top = [...filas].sort((a, b) => b.total - a.total);
  const enteros = filas.slice(1, -1);  // sin el mes en curso ni el último (quedan partidos)
  const prom = enteros.length ? enteros.reduce((a, f) => a + f.total, 0) / enteros.length : 0;
  const pico = top[0];
  const mesDet = mesSel && porMes.has(mesSel) ? mesSel : pico?.ym;

  // por año calendario
  const porAnio = new Map();
  for (const f of filas) {
    const y = f.ym.slice(0, 4), o = porAnio.get(y) || { final: 0, parcial: 0, renta: 0, sob: 0, prov: 0 };
    o.final += f.final; o.parcial += f.parcial; o.renta += f.renta; o.sob += f.sob; o.prov += f.prov;
    porAnio.set(y, o);
  }
  const nAnio = (y) => filas.filter((f) => f.ym.startsWith(y)).length;

  app.innerHTML = `
    <div class="em-head"><div>
      ${subNav("calendario")}
      <h1>Calendario de pagos de ON hard-dollar${sob ? " + soberanos y provinciales" : ""}</h1>
      <p class="muted">Cuánto pagan por mes las obligaciones negociables en dólares del universo de la app, separado en capital al vencimiento, amortizaciones parciales y renta. Con el botón podés sumar los vencimientos de bonos soberanos y provinciales. Elegí un mes para ver qué emisores lo explican.</p>
    </div></div>
    <div class="card sec-card">
      <p class="fci-nav">Horizonte: ${CFG.liquidez.horizontes.map((h) => (h === meses ? `<b>${h} meses</b>` : `<a href="${url(h, mesSel)}">${h} meses</a>`)).join(" · ")}</p>
      <p class="cal-opc"><a class="cal-toggle" role="switch" aria-checked="${sob}" href="${url(meses, mesSel, !sob)}"><i class="cal-sw"></i>Sumar soberanos y provinciales</a>${sob ? `<span class="muted">${nSob} soberanos (Bonares, Globales, BOPREAL) y ${nProv} provinciales en dólares</span>` : ""}</p>
      <div class="sec-legend"><span><i class="lv-dot" style="background:${COL.final}"></i>ON: capital al vencimiento</span><span><i class="lv-dot" style="background:${COL.parcial}"></i>ON: amortización parcial</span><span><i class="lv-dot" style="background:${COL.renta}"></i>ON: renta</span>${sob ? `<span><i class="lv-dot" style="background:${COL.sob}"></i>Soberanos (capital + renta)</span><span><i class="lv-dot" style="background:${COL.prov}"></i>Provinciales (capital + renta)</span>` : ""}<span class="muted">US$ millones · tocá una barra para ver el detalle del mes</span></div>
      ${barrasSVG(filas, mesDet, meses, desde)}
      <p class="sec-stats">Entre el ${fecha(desde)} y el ${fecha(hasta)} las ON hard-dollar pagan <b>US$ ${mm(totON)} M</b>: ${mm(tot.final)} M de capital al vencimiento, ${mm(tot.parcial)} M de amortizaciones parciales y ${mm(tot.renta)} M de renta.${sob ? ` Los soberanos suman <b>US$ ${mm(tot.sob)} M</b> y los provinciales <b>US$ ${mm(tot.prov)} M</b>, es decir <b>US$ ${mm(total)} M</b> en total.` : ""}
        El mes más cargado es <a href="${url(meses, pico.ym)}"><b>${mesTxt(pico.ym)}</b></a> con US$ ${mm(pico.total)} M (${fmt(pico.total / prom, 1)} veces el promedio de los meses completos, US$ ${mm(prom)} M).</p>
    </div>
    ${mesDet ? detalleMes(mesDet, pagos, emisorDe, meses) : ""}
    <div class="card sec-card">
      <div class="table-wrap"><table class="sec-table">
        <thead><tr><th class="l">Año</th><th>Capital al vencimiento</th><th>Amortización parcial</th><th>Renta</th>${sob ? "<th>Soberanos</th><th>Provinciales</th>" : ""}<th>Total</th><th class="l">Meses incluidos</th></tr></thead>
        <tbody>${[...porAnio.entries()].map(([y, o]) => `<tr><td class="l">${y}</td><td>${mm(o.final)}</td><td>${mm(o.parcial)}</td><td>${mm(o.renta)}</td>${sob ? `<td>${mm(o.sob)}</td><td>${mm(o.prov)}</td>` : ""}<td class="sec-dev">${mm(o.final + o.parcial + o.renta + o.sob + o.prov)}</td><td class="l muted">${nAnio(y)}${nAnio(y) < 12 ? " (parcial)" : ""}</td></tr>`).join("")}
        <tr><td class="l"><b>Total</b></td><td><b>${mm(tot.final)}</b></td><td><b>${mm(tot.parcial)}</b></td><td><b>${mm(tot.renta)}</b></td>${sob ? `<td><b>${mm(tot.sob)}</b></td><td><b>${mm(tot.prov)}</b></td>` : ""}<td class="sec-dev"><b>${mm(total)}</b></td><td></td></tr></tbody>
      </table></div>
      <p class="sec-nota muted">US$ millones. El primer y el último mes están partidos: van desde el ${fecha(desde)} y hasta el ${fecha(hasta)}.</p>
    </div>
    <div class="card sec-card lv-notas">
      <h3>Qué muestra</h3>
      <ul>
        <li><b>Capital al vencimiento:</b> el último pago de capital de cada ON (el que la cancela). <b>Amortización parcial:</b> cuotas de capital anteriores al vencimiento. <b>Renta:</b> intereses.</li>
        <li>Solo ON en dólares (MEP y cable) del universo de la app: ${uni.items.filter((x) => x.grupo === "on" && x.libro === "on" && x.moneda === "USD").length} vigentes hoy. ${sob ? `Con el botón activado se suman ${nSob} soberanos (Bonares, Globales y BOPREAL del BCRA) y ${nProv} bonos de provincias y de la Ciudad de Buenos Aires en dólares, cada uno en un solo color (capital + renta). Sin el botón no se cuentan.` : "Con el botón de arriba se suman soberanos y provinciales."} No incluye dólar-linked, bonos en pesos, préstamos bancarios ni deuda sin cotización.</li>
      </ul>
      <h3>Cómo se llega a cada número</h3>
      <ul>
        <li>Para cada ON, el cronograma de la app (el mismo con el que se calculan TIR y duration: cupones y amortizaciones por cada 100 de valor nominal original) × monto en circulación ÷ 100.</li>
        <li>Monto en circulación: el capital vigente que publica la ${link(FUENTES.ficha, "ficha técnica de BYMA")} (montoResidual), que ya descuenta recompras, rescates y amortizaciones pagadas y suma reaperturas (YPF Clase 53 – YCAMO figura con US$ 324,9 M después de la recompra de septiembre; el tablero de BYMA Educa todavía muestra 809 M). Los pagos futuros se reparten con nuestro cronograma: pago = flujo por cada 100 de VN × (capital vigente ÷ % vigente del cronograma) ÷ 100. El origen de cada monto figura en el detalle del mes.</li>
        <li>Emisor: el de la app cuando tiene calificación; si no, el nombre que publica BYMA en la ficha.</li>
        <li>Fecha: la del cronograma; si cae sábado o domingo, el lunes siguiente (como en el Calendario de la app). No se contemplan feriados.</li>
      </ul>
      <h3>Qué tener en cuenta</h3>
      <ul>
        <li>${canceladas.length ? `${canceladas.length === 1 ? "1 ON tiene" : canceladas.length + " ON tienen"} capital vigente cero en BYMA (rescatadas o canjeadas) y no suman aunque el cronograma original siga abierto: ${esc(canceladas.map((x) => x.ticker).join(", "))}. ` : ""}${sinMonto.length} ${sob ? "instrumentos" : "ON"} sin monto en BYMA no suman (${esc(sinMonto.map((x) => x.ticker).join(", ") || "ninguno")}); ${duplicadas.length} figuran dos veces en el universo y se cuentan una sola vez (${esc(duplicadas.map((x) => x.ticker + " = " + x.de).join(", ") || "ninguna")}).</li>
        <li>Si un emisor recompra o rescata antes del vencimiento, el calendario cambia cuando BYMA actualiza el monto (se consulta cada 7 días con <code>tools/montos_on.py</code>).</li>
        <li>Es lo que dicen los cronogramas de emisión: no anticipa canjes, refinanciaciones ni defaults.</li>
      </ul>
      <p class="sec-nota muted">Fuentes: cronogramas de pago de la app (prospectos y avisos de pago de ${link(FUENTES.mae, "MAE")} y BYMA, cargados en las planillas del Club de Bonos-FCI), ${link(FUENTES.ficha, "BYMA – ficha técnica")}. Idea: Ricardo Contreras Páez. Elaboración propia.</p>
      ${linkMetodo("calendario")}
    </div>`;
}

function barrasSVG(filas, mesDet, meses, desde) {
  const W = 900, H = 360, p = { l: 52, r: 10, t: 22, b: 40 };
  const max = Math.max(...filas.map((f) => f.total), 1);
  const paso = [100, 200, 250, 500, 1000].find((s) => max / s <= 6) || 1000;
  const ymax = Math.ceil(max / 1e6 / paso) * paso * 1e6;
  const n = filas.length, bw = (W - p.l - p.r) / n;
  const y = (v) => p.t + (1 - v / ymax) * (H - p.t - p.b);
  const grid = Array.from({ length: Math.round(ymax / 1e6 / paso) + 1 }, (_, i) => i * paso * 1e6)
    .map((v) => `<line x1="${p.l}" x2="${W - p.r}" y1="${y(v)}" y2="${y(v)}" stroke="var(--border)"/><text x="${p.l - 6}" y="${y(v) + 4}" text-anchor="end" fill="var(--muted)" font-size="11">${fmt(v / 1e6, 0)}</text>`).join("");
  const cada = n > 40 ? 6 : n > 24 ? 3 : n > 12 ? 2 : 1;
  const top5 = new Set([...filas].sort((a, b) => b.total - a.total).slice(0, Math.max(3, Math.round(n / 8))).map((f) => f.ym));
  const barras = filas.map((f, i) => {
    const x = p.l + i * bw + bw * 0.15, w = bw * 0.7;
    let acc = 0;
    const seg = SEGS.map((k) => {
      const h = (f[k] / ymax) * (H - p.t - p.b);
      const r = `<rect x="${x}" y="${y(acc + f[k])}" width="${w}" height="${Math.max(0, h)}" fill="${COL[k]}" opacity="${f.ym === mesDet ? 1 : 0.82}"/>`;
      acc += f[k];
      return r;
    }).join("");
    const sel = f.ym === mesDet ? `<rect x="${p.l + i * bw}" y="${p.t}" width="${bw}" height="${H - p.t - p.b}" fill="var(--accent-soft)"/>` : "";
    const lbl = top5.has(f.ym) || f.ym === mesDet ? `<text x="${x + w / 2}" y="${y(f.total) - 5}" text-anchor="middle" fill="var(--text)" font-size="${n > 24 ? 9.5 : 11}" font-weight="700">${fmt(f.total / 1e6, 0)}</text>` : "";
    const xl = i % cada === 0 ? `<text x="${x + w / 2}" y="${H - p.b + 16}" text-anchor="middle" fill="var(--muted)" font-size="10.5">${mesTxt(f.ym)}</text>` : "";
    const tip = `${mesTxt(f.ym)}${i === 0 ? " (desde el " + fecha(desde) + ")" : ""}: US$ ${mm(f.total, 1)} M\nON: capital al vencimiento ${mm(f.final, 1)} · amort. parcial ${mm(f.parcial, 1)} · renta ${mm(f.renta, 1)}${f.sob || f.prov ? `\nSoberanos ${mm(f.sob, 1)} · Provinciales ${mm(f.prov, 1)}` : ""}\n${f.n} pagos`;
    return `<a href="${url(meses, f.ym)}" class="sec-dot">${sel}<title>${esc(tip)}</title>${seg}<rect x="${p.l + i * bw}" y="${p.t}" width="${bw}" height="${H - p.t - p.b}" fill="transparent"/>${lbl}${xl}</a>`;
  }).join("");
  return `<svg class="sec-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Pagos mensuales de ON hard-dollar">${grid}${barras}</svg>`;
}

function detalleMes(ym, pagos, emisorDe, meses) {
  const del = pagos.filter((p) => p.fecha.slice(0, 7) === ym);
  const porEm = new Map();
  for (const p of del) {
    const e = emisorDe(p);
    const o = porEm.get(e.clave) || { ...e, ARG: 0, NY: 0, SD: 0, total: 0 };
    const v = p.capital + p.renta, k = p.ley === "NY" ? "NY" : p.ley === "ARG" ? "ARG" : "SD";
    o[k] += v; o.total += v;
    porEm.set(e.clave, o);
  }
  const ems = [...porEm.values()].sort((a, b) => b.total - a.total);
  const totMes = ems.reduce((a, e) => a + e.total, 0);
  const N = 15, top = ems.slice(0, N), resto = ems.slice(N);
  if (resto.length) top.push({ nombre: `Resto (${resto.length} emisores)`, href: null, ARG: resto.reduce((a, e) => a + e.ARG, 0), NY: resto.reduce((a, e) => a + e.NY, 0), SD: resto.reduce((a, e) => a + e.SD, 0), total: resto.reduce((a, e) => a + e.total, 0) });
  const max = Math.max(...top.map((e) => e.total), 1);
  const cinco = ems.slice(0, 5).reduce((a, e) => a + e.total, 0);
  const barra = (e) => `<div class="lv-hbar"><span class="lv-hbar-n">${e.href ? `<a href="${e.href}">${esc(e.nombre)}</a>` : esc(e.nombre)}</span>
      <span class="lv-hbar-b"><i style="width:${(100 * e.ARG) / max}%;background:var(--celeste)" title="Ley argentina: US$ ${mm(e.ARG, 1)} M"></i><i style="width:${(100 * e.NY) / max}%;background:var(--accent)" title="Ley Nueva York: US$ ${mm(e.NY, 1)} M"></i><i style="width:${(100 * e.SD) / max}%;background:var(--muted-2)" title="Ley sin dato: US$ ${mm(e.SD, 1)} M"></i></span>
      <b class="lv-hbar-v">${mm(e.total, 0)}</b></div>`;
  return `<div class="card sec-card" id="lv-mes">
    <h3 class="lv-h3">Pagos de ${mesTxt(ym)} por emisor: US$ ${mm(totMes, 1)} M</h3>
    <div class="sec-legend"><span><i class="lv-dot" style="background:var(--celeste)"></i>Ley argentina</span><span><i class="lv-dot" style="background:var(--accent)"></i>Ley Nueva York</span><span><i class="lv-dot" style="background:var(--muted-2)"></i>Ley sin dato en el universo</span></div>
    <div class="lv-hbars">${top.map(barra).join("")}</div>
    <p class="sec-stats">Los 5 primeros explican el ${fmt((100 * cinco) / (totMes || 1), 0)}% del mes; ${ems.length} emisores pagan algo.</p>
    <details class="lv-detalle"><summary>Cada pago del mes (${del.length})</summary>
      <div class="table-wrap"><table class="sec-table">
        <thead><tr><th class="l">Fecha</th><th class="l">ON</th><th class="l">Emisor</th><th class="l">Ley</th><th>Capital</th><th class="l">Tipo</th><th>Renta</th><th>Monto en circulación</th><th class="l">Origen del monto</th></tr></thead>
        <tbody>${[...del].sort((a, b) => a.fecha.localeCompare(b.fecha) || b.capital + b.renta - a.capital - a.renta).map((p) => `<tr>
          <td class="l">${fecha(p.fecha)}</td><td class="l"><a href="#/bond/${encodeURIComponent(p.ticker)}">${esc(p.ticker)}</a> <span class="muted">${esc(p.nombre)}</span></td>
          <td class="l">${esc(emisorDe(p).nombre)}</td><td class="l">${esc(p.ley || "—")}</td><td>${p.capital ? mm(p.capital, 1) : "—"}</td>
          <td class="l muted">${p.capital ? (p.final ? "al vencimiento" : "parcial") : ""}</td><td>${mm(p.renta, 1)}</td><td>${mm(p.vigente ?? p.vn, 1)}</td><td class="l muted">${esc(origenMonto(p.fuenteMonto))}</td></tr>`).join("")}</tbody>
      </table></div>
      <p class="sec-nota muted">US$ millones. Capital y renta = cronograma por cada 100 de VN × monto en circulación ÷ 100.</p>
    </details>
  </div>`;
}
