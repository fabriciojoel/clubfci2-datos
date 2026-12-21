// Tres sub-pestañas de Liquidez que miran el balance y el flujo de cada emisor (no solo sus ON):
//   #/liquidez/estres      ¿cuánto aguanta si se cierra el mercado? meses de servicio que cubre la caja
//                          y cobertura del servicio con el flujo del año recortando CAPEX
//   #/liquidez/caja-libre  ¿se autofinancia? flujo de caja operativo vs. CAPEX, sobre EBITDA
//   #/liquidez/solidez     ¿cuánta deuda carga? deuda neta/EBITDA vs. deuda/patrimonio
// Ideas de los gráficos: Ricardo Contreras Páez (@desvioestandar), con las adaptaciones explicadas en
// cada nota. Datos: data/liquidez.json (tools/liquidez_emisores.py) y, para los intereses de quien no
// tiene informe, los cupones de sus ON del universo (liquidez_datos.js).

import { CFG } from "@clubfci/js/config.js";
import { loadEmisores } from "@clubfci/js/emisores.js";
import { COLORES_SECTOR } from "@clubfci/js/sectores.js";
import { subNav, linkMetodo } from "@clubfci/js/liquidez.js";
import { cargarBase, pagosPorEmisor, hoyISO, masMeses, fmt, esc, mm, fecha, link, conversionTxt, FUENTES } from "@clubfci/js/liquidez_datos.js";

// CAPEX de mantenimiento = CFG.liquidez.capexMant del CAPEX del año móvil (js/config.js; supuesto del gráfico original)   // CAPEX de mantenimiento = 40% del CAPEX del año móvil (supuesto del gráfico original)
const pct = (v, d = 0) => (v == null || !isFinite(v) ? "—" : fmt(v * 100, d) + "%");
const veces = (v, d = 1) => (v == null || !isFinite(v) ? "—" : fmt(v, d) + "x");

async function base(app, txt) {
  app.innerHTML = `<div class="loader"><div class="spin"></div> ${esc(txt)}…</div>`;
  try {
    const [b, emi] = await Promise.all([cargarBase(), loadEmisores()]);
    const sectores = emi.sectores || [];
    return { ...b, emi, color: (s) => COLORES_SECTOR[sectores.indexOf(s)] || "var(--muted)", conFicha: new Set((emi.emisores || []).map((e) => e.id)) };
  } catch (e) {
    app.innerHTML = `<div class="empty"><h3>No se pudo cargar</h3><p class="muted">${esc(e.message)}</p></div>`;
    return null;
  }
}

const nombreEm = (e, conFicha) => (conFicha.has(e.id) ? `<a href="#/emisor/${encodeURIComponent(e.id)}">${esc(e.nombre)}</a>` : esc(e.nombre)) +
  (e.nota ? ` <span class="muted" title="${esc(e.nota)}">ⓘ</span>` : "");
const informe = (e) => (e.calificadora ? link(e.calificadora.url, `${esc(e.calificadora.fuente)} al ${fecha(e.calificadora.fin)}`) : "—");
const saldosTxt = (e) => (e.saldos.fuente === "balance" ? link(e.balance.ficha, `CNV al ${fecha(e.saldos.fecha)}`) : link(e.calificadora?.url, `informe al ${fecha(e.saldos.fecha)}`));
const leyendaSect = (pts, color) => [...new Set(pts.map((e) => e.sector))].map((s) => `<span><i class="lv-dot" style="background:${color(s)}"></i>${esc(s)}</span>`).join("");
const flujoEj = (e, k) => {
  const x = e.calificadora?.flujos_ejercicio?.[k];
  return x ? ` <span class="muted" title="${esc((x.motivo ? x.motivo + ". " : "") + "Se usa el ejercicio " + (x.periodo || ""))}">(ej. ${esc((x.periodo || "").match(/\d{4}/)?.[0] || "")})</span>` : "";
};

/* ------------------------------- gráfico ---------------------------------- */
// cfg: pts [{id,nombre,sector,x,y,r}], x/y {min,max,log,ticks,fmt,label}, zonas [{x0,x1,y0,y1,c}],
// lineas [{x0,y0,x1,y1,c,dash}], color, conFicha, tip(e)
function scatter(cfg) {
  const W = 900, H = 520, p = { l: 64, r: 20, t: 14, b: 52 };
  const ax = (a, len, o) => {
    const t = (v) => (a.log ? Math.log(v) : v), lo = t(a.min), hi = t(a.max);
    return (v) => o(((t(Math.min(Math.max(v, a.min), a.max)) - lo) / (hi - lo)) * len);
  };
  const lx = ax(cfg.x, W - p.l - p.r, (d) => p.l + d);
  const ly = ax(cfg.y, H - p.t - p.b, (d) => H - p.b - d);
  const grid = cfg.x.ticks.map((v) => `<line x1="${lx(v)}" x2="${lx(v)}" y1="${p.t}" y2="${H - p.b}" stroke="var(--border)"/><text x="${lx(v)}" y="${H - p.b + 18}" text-anchor="middle" fill="var(--muted)" font-size="12">${cfg.x.fmt(v)}</text>`).join("") +
    cfg.y.ticks.map((v) => `<line x1="${p.l}" x2="${W - p.r}" y1="${ly(v)}" y2="${ly(v)}" stroke="var(--border)"/><text x="${p.l - 8}" y="${ly(v) + 4}" text-anchor="end" fill="var(--muted)" font-size="12">${cfg.y.fmt(v)}</text>`).join("");
  const col = (c) => (c === "ok" ? "var(--green)" : "var(--red)");
  const zonas = (cfg.zonas || []).map((z) => `<rect x="${Math.min(lx(z.x0), lx(z.x1))}" y="${Math.min(ly(z.y0), ly(z.y1))}" width="${Math.abs(lx(z.x1) - lx(z.x0))}" height="${Math.abs(ly(z.y1) - ly(z.y0))}" fill="var(--${z.c === "ok" ? "green" : "red"}-soft)"/>`).join("") +
    (cfg.poligonos || []).map((g) => `<polygon points="${g.pts.map(([x, y]) => `${lx(x)},${ly(y)}`).join(" ")}" fill="var(--${g.c === "ok" ? "green" : "red"}-soft)"/>`).join("") +
    (cfg.lineas || []).map((l) => `<line x1="${lx(l.x0)}" y1="${ly(l.y0)}" x2="${lx(l.x1)}" y2="${ly(l.y1)}" stroke="${col(l.c)}" stroke-dasharray="5 4" opacity=".75"/>`).join("");
  const maxR = Math.max(1, ...cfg.pts.map((e) => e.r || 0));
  const rad = (e) => (e.r > 0 ? 5 + 11 * Math.sqrt(e.r / maxR) : 4);
  const puestos = [];
  const choca = (b) => puestos.some((q) => b.x < q.x + q.w && b.x + b.w > q.x && b.y < q.y + q.h && b.y + b.h > q.y);
  const puntos = [...cfg.pts].sort((a, b) => (b.r || 0) - (a.r || 0)).map((e) => {
    const cx = lx(e.x), cy = ly(e.y), r = rad(e), w = e.nombre.length * 6.6 + 4, h = 14;
    const cand = [[cx + r + 4, cy - 7], [cx - r - 4 - w, cy - 7], [cx - w / 2, cy - r - 17], [cx - w / 2, cy + r + 3]];
    const c = cand.find(([x, y]) => x > 0 && x + w < W && y > 0 && y + h < H && !choca({ x, y, w, h }));
    if (c) puestos.push({ x: c[0], y: c[1], w, h });
    const dot = `<title>${esc(cfg.tip(e))}</title><circle cx="${cx}" cy="${cy}" r="${r}" fill="${cfg.color(e.sector)}" fill-opacity=".85" stroke="var(--panel)" stroke-width="1.5"/>
      ${c ? `<text x="${c[0]}" y="${c[1] + 11}" fill="var(--text)" font-size="12.5" font-weight="600" paint-order="stroke" stroke="var(--panel)" stroke-width="3">${esc(e.nombre)}</text>` : ""}`;
    return cfg.conFicha.has(e.id) ? `<a href="#/emisor/${encodeURIComponent(e.id)}" class="sec-dot">${dot}</a>` : `<g class="sec-dot">${dot}</g>`;
  }).join("");
  return `<svg class="sec-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(cfg.aria)}">
    ${zonas}${grid}${puntos}
    <text x="${(p.l + W - p.r) / 2}" y="${H - 8}" text-anchor="middle" fill="var(--text)" font-size="13" font-weight="600">${esc(cfg.x.label)}</text>
    <text transform="translate(14 ${(p.t + H - p.b) / 2}) rotate(-90)" text-anchor="middle" fill="var(--text)" font-size="13" font-weight="600">${esc(cfg.y.label)}</text>
  </svg>`;
}

const pantalla = ({ sub, titulo, intro, color, pts, grafico, fuertes, debiles, txtF, txtD, tabla, sinDatos, notas, ancla }) => `
  <div class="em-head"><div>${subNav(sub)}<h1>${titulo}</h1><p class="muted">${intro}</p></div></div>
  <div class="card sec-card">
    <div class="sec-legend">${leyendaSect(pts, color)}<span class="muted">tamaño = EBITDA del año móvil</span></div>
    ${grafico}
    <p class="sec-stats"><span class="muted">Zona fuerte (${txtF}):</span> <b class="lv-ok">${esc(fuertes.join(", ") || "ninguno")}</b></p>
    <p class="sec-stats"><span class="muted">Zona débil (${txtD}):</span> <b class="lv-mal">${esc(debiles.join(", ") || "ninguno")}</b></p>
  </div>
  <div class="card sec-card"><div class="table-wrap">${tabla}</div>
    ${sinDatos.length ? `<p class="sec-nota muted">Sin datos suficientes (no entran): ${sinDatos.map((x) => `${esc(x.e.nombre)} <span class="muted">(${esc(x.falta)})</span>`).join(", ")}.</p>` : ""}
  </div>
  <div class="card sec-card lv-notas">${notas}
    <p class="sec-nota muted">Fuentes: ${link(FUENTES.fix, "FIX SCR")} y ${link(FUENTES.moodys, "Moody's Local")} (el informe de cada emisor está linkeado en la tabla), ${link(FUENTES.cnv, "CNV")} (balances), ${link(FUENTES.bcra, "BCRA")} (A3500). Idea del gráfico: Ricardo Contreras Páez. Elaboración propia.</p>
    ${linkMetodo(ancla)}
  </div>`;

/* --------------------------------- estrés --------------------------------- */
export async function renderEstres(app) {
  const b = await base(app, "Calculando el escenario de estrés");
  if (!b) return;
  const desde = hoyISO(), hasta = masMeses(desde, 12);
  const cupones = pagosPorEmisor(b.uni, b.montos, b.liq.emisores, desde, hasta);
  const filas = [], sinDatos = [];
  for (const e of b.liq.emisores) {
    const L = e.saldos.liquidez_usd;
    const dcp = e.deuda_cp_usd ?? e.saldos.deuda_cp_usd, dcpFte = e.deuda_cp_usd != null ? "informe" : "balance";
    let I = e.intereses_usd, iFte = "informe";
    if (I == null && cupones.get(e.id)) { I = cupones.get(e.id).renta; iFte = "cupones de sus ON"; }
    if (L == null || dcp == null || I == null) { sinDatos.push({ e, falta: L == null ? "liquidez" : dcp == null ? "deuda de corto plazo" : "intereses" }); continue; }
    const S = dcp + I;
    const meses = S > 0 ? (12 * L) / S : null;
    const capexM = e.capex_usd != null ? CFG.liquidez.capexMant * Math.abs(e.capex_usd) : null;
    const dscr = e.ebitda_usd != null && capexM != null && S > 0 ? (e.ebitda_usd - capexM) / S : null;
    filas.push({ ...e, L, dcp, dcpFte, I, iFte, S, meses, capexM, dscr, x: meses, y: dscr, r: e.ebitda_usd });
  }
  const pts = filas.filter((e) => e.meses != null && e.dscr != null && e.ebitda_usd > 0);
  for (const e of filas.filter((e) => !pts.includes(e))) sinDatos.push({ e, falta: e.ebitda_usd == null || e.ebitda_usd <= 0 ? "EBITDA" : "CAPEX" });
  const F = { x: 12, y: 1.5 }, D = { x: 3, y: 1 };
  const grafico = scatter({
    pts, color: b.color, conFicha: b.conFicha, aria: "Meses de servicio que cubre la caja contra cobertura del servicio con el flujo",
    x: { min: 0.5, max: 120, log: true, ticks: [0.5, 1, 2, 3, 6, 12, 24, 60, 120], fmt: (v) => fmt(v, v < 1 ? 1 : 0), label: "Meses de servicio que cubre la caja sin refinanciar nada (escala log) →" },
    y: { min: 0, max: 4, ticks: [0, 0.5, 1, 1.5, 2, 3, 4], fmt: (v) => fmt(v, 1) + "x", label: "(EBITDA − CAPEX de mantenimiento) / servicio → más es mejor" },
    zonas: [{ x0: F.x, x1: 120, y0: F.y, y1: 4, c: "ok" }, { x0: 0.5, x1: D.x, y0: 0, y1: D.y, c: "mal" }],
    lineas: [{ x0: F.x, y0: 0, x1: F.x, y1: 4, c: "ok" }, { x0: 0.5, y0: F.y, x1: 120, y1: F.y, c: "ok" }, { x0: D.x, y0: 0, x1: D.x, y1: 4, c: "mal" }, { x0: 0.5, y0: D.y, x1: 120, y1: D.y, c: "mal" }],
    tip: (e) => `${e.nombre}\nCaja US$ ${mm(e.L)} M · servicio 12m US$ ${mm(e.S)} M → ${fmt(e.meses, 1)} meses\n(EBITDA ${mm(e.ebitda_usd)} − CAPEX mant. ${mm(e.capexM)}) / servicio = ${fmt(e.dscr, 2)}x`,
  });
  const fuertes = pts.filter((e) => e.meses >= F.x && e.dscr >= F.y).map((e) => e.nombre);
  const debiles = pts.filter((e) => e.meses <= D.x && e.dscr < D.y).map((e) => e.nombre);
  const tabla = `<table class="sec-table"><thead><tr><th class="l">Emisor</th>
      <th title="Caja + inversiones corrientes (US$ M)">Liquidez</th><th title="Deuda financiera que vence en 12 meses (US$ M)">Deuda CP</th><th title="Intereses de 12 meses (US$ M)">Intereses</th><th title="Deuda CP + intereses">Servicio</th><th title="12 × liquidez ÷ servicio">Meses</th>
      <th title="EBITDA del año móvil (US$ M)">EBITDA</th><th title="${Math.round(CFG.liquidez.capexMant * 100)}% del CAPEX del año móvil (US$ M)">CAPEX mant.</th><th title="(EBITDA − CAPEX mant.) ÷ servicio">Cobertura</th>
      <th class="l">Liquidez de</th><th class="l">Flujos de</th></tr></thead>
    <tbody>${[...filas].sort((a, b) => (a.meses ?? 1e9) - (b.meses ?? 1e9)).map((e) => `<tr>
      <td class="l">${nombreEm(e, b.conFicha)}</td><td>${mm(e.L)}</td>
      <td>${mm(e.dcp)}${e.dcpFte === "balance" ? ` <span class="muted" title="Pasivos financieros corrientes del balance (el informe no trae deuda de corto plazo)">(bal.)</span>` : ""}</td>
      <td>${mm(e.I)}${e.iFte !== "informe" ? ` <span class="muted" title="Sin informe de calificadora: cupones de sus ON de los próximos 12 meses (no incluye intereses de préstamos)">(cup.)</span>` : ""}</td>
      <td>${mm(e.S)}</td><td class="sec-dev">${e.meses != null ? fmt(e.meses, 1) : "—"}</td>
      <td>${mm(e.ebitda_usd)}</td><td>${mm(e.capexM)}${flujoEj(e, "capex")}</td><td class="sec-dev">${veces(e.dscr, 2)}</td>
      <td class="l muted">${saldosTxt(e)}</td><td class="l muted">${informe(e)}</td></tr>`).join("")}</tbody></table>`;
  const notas = `
    <h3>Qué muestra</h3>
    <ul>
      <li>Un escenario extremo: <b>se cierra el mercado</b> y no se renueva nada de la deuda. En los próximos 12 meses el emisor tiene que pagar toda su deuda de corto plazo más los intereses (el <b>servicio</b>).</li>
      <li><b>Meses (eje X):</b> cuántos meses de ese servicio paga la caja que tiene hoy, sin usar el flujo del negocio. Más es mejor.</li>
      <li><b>Cobertura (eje Y):</b> cuántas veces el flujo del año, después de recortar las inversiones a puro mantenimiento, cubre ese servicio. Debajo de 1x, el flujo solo no alcanza. Más es mejor.</li>
    </ul>
    <h3>Cómo se llega a cada número</h3>
    <ul>
      <li><b>Liquidez:</b> efectivo + inversiones corrientes del último balance de la CNV (o del informe de la calificadora cuando el balance no sirve; la columna lo dice), en dólares al A3500 del cierre.</li>
      <li><b>Deuda CP:</b> deuda financiera de corto plazo de la tabla del informe de la calificadora (sin arrendamientos); si el informe no la trae, los pasivos financieros corrientes del balance. <b>Intereses:</b> los del año móvil del informe (EBITDA ÷ cobertura de intereses de la misma tabla si no hay renglón); sin informe, los cupones de sus ON de los próximos 12 meses.</li>
      <li><b>Meses</b> = 12 × liquidez ÷ (deuda CP + intereses).</li>
      <li><b>Cobertura</b> = (EBITDA − CAPEX de mantenimiento) ÷ (deuda CP + intereses). CAPEX de mantenimiento = ${Math.round(CFG.liquidez.capexMant * 100)}% del CAPEX del año móvil, igual para todos (el mismo supuesto del gráfico original). EBITDA y CAPEX en dólares según la moneda funcional de la empresa (ver metodología).</li>
      <li><b>Zonas:</b> fuerte = 12 meses o más y cobertura de 1,5x o más; débil = 3 meses o menos y cobertura menor a 1x.</li>
    </ul>
    <h3>Qué tener en cuenta</h3>
    <ul>
      <li>El gráfico original pone en el eje Y una <b>probabilidad</b> de no cubrir el servicio (P(DSCR&lt;1)), con una simulación de 20.000 escenarios del EBITDA. Acá se muestra la cobertura determinística: la simulación necesita varios años de EBITDA trimestral y supuestos de volatilidad que no se pueden verificar con datos públicos.</li>
      <li>El EBITDA es antes de impuestos y no descuenta capital de trabajo: la cobertura real es algo menor. El ${Math.round(CFG.liquidez.capexMant * 100)}% de mantenimiento es un supuesto, no un dato de cada empresa.</li>
      <li>La caja (balance más reciente) y el año móvil del informe pueden ser de fechas distintas: figuran en las dos últimas columnas.</li>
    </ul>`;
  app.innerHTML = pantalla({ sub: "estres", titulo: "Estrés: si se cierra el mercado", intro: "Cuántos meses de deuda de corto plazo e intereses paga la caja de hoy sin refinanciar nada, y si el flujo del año alcanza aun recortando la inversión a puro mantenimiento. Lo bueno está arriba a la derecha.",
    color: b.color, pts, grafico, fuertes, debiles, txtF: "12 meses o más y cobertura ≥ 1,5x", txtD: "3 meses o menos y cobertura < 1x", tabla, sinDatos, notas, ancla: "estres" });
}

/* ------------------------------- caja libre -------------------------------- */
// Parte de la caja [x0,x1]×[y0,y1] con y ≥ x + c (arriba) o y ≤ x + c (Sutherland-Hodgman, un semiplano).
function semiplano(x0, x1, y0, y1, c, arriba) {
  const caja = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const dentro = ([x, y]) => (arriba ? y >= x + c : y <= x + c);
  const corte = ([xa, ya], [xb, yb]) => { const fa = ya - xa - c, fb = yb - xb - c, t = fa / (fa - fb); return [xa + (xb - xa) * t, ya + (yb - ya) * t]; };
  const out = [];
  caja.forEach((a, i) => { const b = caja[(i + 1) % 4]; if (dentro(a)) out.push(a); if (dentro(a) !== dentro(b)) out.push(corte(a, b)); });
  return out;
}
// Tramo de la recta y = x + c que queda dentro de la caja.
function diagonal(x0, x1, y0, y1, c, col) {
  const a = Math.max(x0, y0 - c), b = Math.min(x1, y1 - c);
  return a < b ? { x0: a, y0: a + c, x1: b, y1: b + c, c: col } : null;
}
export async function renderCajaLibre(app) {
  const b = await base(app, "Calculando la caja libre");
  if (!b) return;
  const filas = [], sinDatos = [];
  for (const e of b.liq.emisores) {
    if (!(e.ebitda_usd > 0) || e.fco_usd == null || e.capex_usd == null) {
      sinDatos.push({ e, falta: !(e.ebitda_usd > 0) ? "EBITDA positivo" : e.fco_usd == null ? "flujo de caja operativo" : "CAPEX" });
      continue;
    }
    const capex = Math.abs(e.capex_usd), fcf = e.fco_usd - capex;
    filas.push({ ...e, capex, fcf, x: capex / e.ebitda_usd, y: e.fco_usd / e.ebitda_usd, fcfE: fcf / e.ebitda_usd, r: e.ebitda_usd });
  }
  // Escala fija en el rango útil (la del gráfico original es 0–180% y 0–100%); los casos extremos se
  // dibujan pegados al borde y se listan abajo (Raghsa invierte 7 veces su EBITDA).
  const XMAX = 2, YMIN = -0.5, YMAX = 1.5;
  const fueraEsc = filas.filter((e) => e.x > XMAX || e.y < YMIN || e.y > YMAX);
  const grafico = scatter({
    pts: filas, color: b.color, conFicha: b.conFicha, aria: "Flujo de caja operativo contra CAPEX, sobre EBITDA",
    x: { min: 0, max: XMAX, ticks: [0, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2], fmt: (v) => pct(v), label: "CAPEX / EBITDA ← menos inversión" },
    y: { min: YMIN, max: YMAX, ticks: [-0.5, -0.25, 0, 0.25, 0.5, 0.75, 1, 1.25, 1.5], fmt: (v) => pct(v), label: "Flujo de caja operativo / EBITDA → más conversión" },
    // caja libre = FCO − CAPEX: sobre EBITDA, y − x. Zonas: y ≥ x + 15% (fuerte) e y ≤ x (débil).
    poligonos: [{ c: "ok", pts: semiplano(0, XMAX, YMIN, YMAX, 0.15, true) }, { c: "mal", pts: semiplano(0, XMAX, YMIN, YMAX, 0, false) }],
    lineas: [diagonal(0, XMAX, YMIN, YMAX, 0, "mal"), diagonal(0, XMAX, YMIN, YMAX, 0.15, "ok")].filter(Boolean),
    tip: (e) => `${e.nombre}\nFCO ${mm(e.fco_usd)} M (${pct(e.y)} del EBITDA) · CAPEX ${mm(e.capex)} M (${pct(e.x)})\nCaja libre ${mm(e.fcf)} M = ${pct(e.fcfE)} del EBITDA`,
  });
  const fuertes = filas.filter((e) => e.fcfE >= 0.15).map((e) => e.nombre);
  const debiles = filas.filter((e) => e.fcfE <= 0).map((e) => e.nombre);
  const notaEsc = fueraEsc.length ? `<p class="sec-nota muted">Fuera de escala, pegados al borde: ${fueraEsc.map((e) => `${esc(e.nombre)} (FCO ${pct(e.y)}, CAPEX ${pct(e.x)} del EBITDA)`).join(", ")}.</p>` : "";
  const tabla = notaEsc + `<table class="sec-table"><thead><tr><th class="l">Emisor</th>
      <th title="EBITDA del año móvil (US$ M)">EBITDA</th><th title="Flujo de caja operativo, después de intereses, impuestos y capital de trabajo (US$ M)">FCO</th><th title="Inversiones de capital (US$ M)">CAPEX</th><th title="FCO − CAPEX (US$ M)">Caja libre</th>
      <th>FCO/EBITDA</th><th>CAPEX/EBITDA</th><th title="(FCO − CAPEX) ÷ EBITDA">Caja libre/EBITDA</th><th class="l">Informe</th></tr></thead>
    <tbody>${[...filas].sort((a, b) => b.fcfE - a.fcfE).map((e) => `<tr>
      <td class="l">${nombreEm(e, b.conFicha)}</td><td>${mm(e.ebitda_usd)}</td><td>${mm(e.fco_usd)}${flujoEj(e, "fco")}</td><td>${mm(e.capex)}${flujoEj(e, "capex")}</td><td>${mm(e.fcf)}</td>
      <td>${pct(e.y)}</td><td>${pct(e.x)}</td><td class="sec-dev ${e.fcfE >= 0.15 ? "lv-ok" : e.fcfE <= 0 ? "lv-mal" : ""}">${pct(e.fcfE)}</td><td class="l muted">${informe(e)}</td></tr>`).join("")}</tbody></table>`;
  const notas = `
    <h3>Qué muestra</h3>
    <ul>
      <li><b>FCO / EBITDA (eje Y):</b> qué parte del EBITDA llega a caja operativa, después de pagar intereses e impuestos y de financiar el capital de trabajo. Más es mejor.</li>
      <li><b>CAPEX / EBITDA (eje X):</b> qué parte del EBITDA se va en inversiones. Más de 100% = invierte más de lo que genera.</li>
      <li><b>Caja libre</b> = FCO − CAPEX. Sobre la diagonal roja es cero; arriba de ella el emisor se autofinancia, abajo depende de deuda o de su caja para sostener el plan. Estar abajo no es una falla en sí: puede ser una empresa en plena etapa de inversión.</li>
    </ul>
    <h3>Cómo se llega a cada número</h3>
    <ul>
      <li>EBITDA, flujo de caja operativo (FCO) e inversiones de capital (CAPEX) del año móvil de la tabla "Resumen Financiero" del último informe de FIX SCR (o CFO y CAPEX de Moody's Local), en la unidad que declara la tabla. Si el informe trae la tabla en dólares, se usa esa; si está en pesos, se pasa a dólares según la moneda funcional de la empresa (ver metodología).</li>
      <li>Cuando el informe no trae el año móvil de un flujo, o lo trae inconsistente (un año móvil menor que el trimestre que contiene, como el CAPEX de Telecom), se usa el último ejercicio completo y la tabla lo marca "(ej. AAAA)".</li>
      <li><b>Zonas:</b> fuerte = caja libre ≥ 15% del EBITDA (sobre la línea verde); débil = caja libre ≤ 0 (bajo la diagonal roja). Las del gráfico original.</li>
    </ul>
    <h3>Qué tener en cuenta</h3>
    <ul>
      <li>El FCO de FIX es después de intereses (el "FCO tras intereses" del gráfico original). Los dividendos no se restan: la caja libre de acá es antes de dividendos.</li>
      <li>Los períodos varían por emisor (marzo o junio de 2026): figuran en la última columna. Un trimestre de mucha inversión o de capital de trabajo mueve bastante el año móvil.</li>
    </ul>`;
  app.innerHTML = pantalla({ sub: "caja-libre", titulo: "Caja libre: ¿se autofinancia la inversión?", intro: "Cuánto del EBITDA llega a caja operativa contra cuánto se invierte. Sobre la diagonal el emisor genera caja libre; debajo, el CAPEX supera lo que deja el flujo operativo. Lo bueno está arriba a la izquierda.",
    color: b.color, pts: filas, grafico, fuertes, debiles, txtF: "caja libre ≥ 15% del EBITDA", txtD: "caja libre ≤ 0", tabla, sinDatos, notas, ancla: "caja-libre" });
}

/* --------------------------------- solidez --------------------------------- */
export async function renderSolidez(app) {
  const b = await base(app, "Calculando la solidez de balance");
  if (!b) return;
  const filas = [], sinDatos = [];
  for (const e of b.liq.emisores) {
    const s = e.saldos;
    let nd = null, ndFte = "tabla";
    if (e.ebitda_usd > 0 && e.deuda_total_usd != null && e.caja_usd != null) nd = (e.deuda_total_usd - e.caja_usd) / e.ebitda_usd;
    else if (e.ratios?.deuda_neta_ebitda != null) { nd = e.ratios.deuda_neta_ebitda; ndFte = "ratio"; }
    const dpn = s.deuda_usd != null && s.patrimonio_usd > 0 ? s.deuda_usd / s.patrimonio_usd : null;
    if (nd == null || dpn == null) { sinDatos.push({ e, falta: nd == null ? "deuda neta / EBITDA" : s.patrimonio_usd <= 0 ? "patrimonio positivo" : "deuda o patrimonio" }); continue; }
    filas.push({ ...e, nd, ndFte, dpn, intPn: s.intangibles_usd != null && s.patrimonio_usd > 0 ? s.intangibles_usd / s.patrimonio_usd : null, x: nd, y: dpn, r: e.ebitda_usd });
  }
  const F = { x: 2, y: 1 }, D = { x: 4, y: 3 };
  const grafico = scatter({
    pts: filas, color: b.color, conFicha: b.conFicha, aria: "Deuda neta sobre EBITDA contra deuda sobre patrimonio",
    x: { min: -1, max: 5, ticks: [-1, 0, 1, 2, 3, 4, 5], fmt: (v) => fmt(v, 0) + "x", label: "Deuda neta / EBITDA (negativo = caja neta) ← menos es mejor" },
    y: { min: 0, max: 3.5, ticks: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5], fmt: (v) => fmt(v, 1) + "x", label: "Deuda / patrimonio neto ← menos es mejor" },
    zonas: [{ x0: -1, x1: F.x, y0: 0, y1: F.y, c: "ok" }, { x0: D.x, x1: 5, y0: D.y, y1: 3.5, c: "mal" }],
    lineas: [{ x0: F.x, y0: 0, x1: F.x, y1: 3.5, c: "ok" }, { x0: -1, y0: F.y, x1: 5, y1: F.y, c: "ok" }, { x0: D.x, y0: 0, x1: D.x, y1: 3.5, c: "mal" }, { x0: -1, y0: D.y, x1: 5, y1: D.y, c: "mal" }],
    tip: (e) => `${e.nombre}\nDeuda neta / EBITDA ${fmt(e.nd, 2)}x · Deuda / patrimonio ${fmt(e.dpn, 2)}x`,
  });
  const fuertes = filas.filter((e) => e.nd <= F.x && e.dpn <= F.y).map((e) => e.nombre);
  const debiles = filas.filter((e) => e.nd >= D.x && e.dpn >= D.y).map((e) => e.nombre);
  const tabla = `<table class="sec-table"><thead><tr><th class="l">Emisor</th>
      <th title="Deuda total del informe (US$ M)">Deuda</th><th title="Caja e inversiones corrientes del informe (US$ M)">Caja</th><th title="EBITDA del año móvil (US$ M)">EBITDA</th><th title="(Deuda − caja) ÷ EBITDA, misma tabla">Deuda neta/EBITDA</th>
      <th title="Deuda financiera del balance (US$ M)">Deuda (balance)</th><th title="Patrimonio neto total del balance (US$ M)">Patrimonio</th><th title="Deuda ÷ patrimonio neto">Deuda/PN</th><th title="Activos intangibles (llave de negocio, licencias, concesiones) sobre el patrimonio">Intangibles/PN</th>
      <th class="l">Balance</th><th class="l">Informe</th></tr></thead>
    <tbody>${[...filas].sort((a, b) => a.nd - b.nd).map((e) => `<tr>
      <td class="l">${nombreEm(e, b.conFicha)}</td><td>${mm(e.deuda_total_usd)}</td><td>${mm(e.caja_usd)}</td><td>${mm(e.ebitda_usd)}</td>
      <td class="sec-dev">${veces(e.nd, 2)}${e.ndFte === "ratio" ? ` <span class="muted" title="Ratio publicado por la calificadora (la tabla no trae los montos)">(ratio)</span>` : ""}</td>
      <td>${mm(e.saldos.deuda_usd)}</td><td>${mm(e.saldos.patrimonio_usd)}</td><td class="sec-dev">${veces(e.dpn, 2)}</td><td>${pct(e.intPn)}</td>
      <td class="l muted">${saldosTxt(e)}</td><td class="l muted">${informe(e)}</td></tr>`).join("")}</tbody></table>`;
  const notas = `
    <h3>Qué muestra</h3>
    <ul>
      <li><b>Deuda neta / EBITDA (eje X):</b> años de EBITDA que haría falta para pagar la deuda neta (deuda total menos caja e inversiones corrientes). Negativo = tiene más caja que deuda. Menos es mejor.</li>
      <li><b>Deuda / patrimonio (eje Y):</b> dólares de deuda financiera por cada dólar de patrimonio que respalda la operación. Menos es mejor.</li>
    </ul>
    <h3>Cómo se llega a cada número</h3>
    <ul>
      <li><b>Deuda neta / EBITDA</b> = (deuda total − caja e inversiones corrientes) ÷ EBITDA, los tres de la misma tabla del último informe de la calificadora (mismo período). Si la tabla no trae los montos, el ratio que publica la calificadora.</li>
      <li><b>Deuda / patrimonio</b> = pasivos financieros corrientes + no corrientes ÷ patrimonio neto total, del mismo balance de la CNV (o del informe cuando el balance no sirve; la columna lo dice).</li>
      <li><b>Zonas:</b> fuerte = deuda neta/EBITDA ≤ 2x y deuda/patrimonio ≤ 1x; débil = ≥ 4x y ≥ 3x. Las del gráfico original.</li>
    </ul>
    <h3>Qué tener en cuenta</h3>
    <ul>
      <li>El gráfico original usa el <b>patrimonio tangible</b> (patrimonio menos la llave de negocio, conservando licencias y concesiones). El balance resumido de la CNV junta llave, licencias y concesiones en un solo rubro de intangibles, así que acá se usa el patrimonio total; la columna Intangibles/PN muestra dónde eso puede pesar (telecomunicaciones, concesiones).</li>
      <li>Los umbrales son iguales para todos los sectores: una distribuidora o una transportista con ingresos regulados tolera más deuda que una petrolera expuesta al precio.</li>
    </ul>`;
  app.innerHTML = pantalla({ sub: "solidez", titulo: "Solidez de balance: deuda contra lo que genera y lo que tiene", intro: "Cuántos años de EBITDA hacen falta para pagar la deuda neta y cuánta deuda hay por cada dólar de patrimonio. Lo bueno está abajo a la izquierda.",
    color: b.color, pts: filas, grafico, fuertes, debiles, txtF: "deuda neta/EBITDA ≤ 2x y deuda/patrimonio ≤ 1x", txtD: "≥ 4x y ≥ 3x", tabla, sinDatos, notas, ancla: "solidez" });
}
