// Sección Liquidez (#/liquidez/...). Sub-pestañas:
//   ""              Vencimientos de ON vs. liquidez (este archivo)
//   "calendario"    Calendario de pagos de ON hard-dollar (liquidez_cal.js)
//   "apalancamiento" Deuda neta/EBITDA vs. EBITDA/intereses (liquidez_apal.js)
//   "metodo"        Metodología y fuentes de toda la sección (liquidez_metodo.js)
//
// Vencimientos: cuántas veces la caja de hoy cubre los pagos de ON en dólares de los próximos 12 meses
// (X, escala log) y cuánto pesan esos pagos sobre el EBITDA del año móvil (Y). Lo bueno está abajo a la
// derecha. Tamaño = EBITDA, color = sector. Los pagos salen del universo (liquidez_datos.js); caja y
// EBITDA, de data/liquidez.json (tools/liquidez_emisores.py).

import { CFG } from "@clubfci/js/config.js";
import { loadEmisores } from "@clubfci/js/emisores.js";
import { COLORES_SECTOR } from "@clubfci/js/sectores.js";
import { renderApal } from "@clubfci/js/liquidez_apal.js";
import { renderCalendario } from "@clubfci/js/liquidez_cal.js";
import { renderMetodo } from "@clubfci/js/liquidez_metodo.js";
import { renderEstres, renderCajaLibre, renderSolidez } from "@clubfci/js/liquidez_balance.js";
import { cargarBase, pagosEnVentana, emisorLiq, hoyISO, masMeses, fmt, esc, mm, fecha, link, origenMonto, conversionTxt } from "@clubfci/js/liquidez_datos.js";

// Zonas del gráfico (las de la imagen original): fuerte = liquidez >= 2x y pagos/EBITDA <= 25%;
// débil = liquidez <= 1x y pagos/EBITDA >= 50%.
// Zonas del gráfico: CFG.liquidez (js/config.js; las pisa data/calculo.json). Mismos objetos, mutados en el lugar.
const FUERTE = CFG.liquidez.fuerte, DEBIL = CFG.liquidez.debil;
const ESC = CFG.liquidez.escala;   // objeto mutado en el lugar: leer ESC.xmin / ESC.xmax / ESC.ymax al dibujar

const SUBS = [["", "Vencimientos de ON"], ["calendario", "Calendario de pagos"], ["estres", "Estrés"], ["caja-libre", "Caja libre"], ["apalancamiento", "Apalancamiento e intereses"], ["solidez", "Solidez de balance"], ["metodo", "Metodología y fuentes"]];
export const subNav = (sub) => `<p class="fci-nav">${SUBS.map(([k, t]) => (k === sub ? `<b>${t}</b>` : `<a href="#/liquidez${k ? "/" + k : ""}">${t}</a>`)).join(" · ")}</p>`;
export const linkMetodo = (ancla) => `<p class="sec-nota"><a href="#/liquidez/metodo${ancla ? "?" + ancla : ""}">Metodología completa, controles de calidad y fuentes →</a></p>`;

export async function renderLiquidez(app, sub = "") {
  if (sub === "apalancamiento") return renderApal(app);
  if (sub === "calendario") return renderCalendario(app);
  if (sub === "metodo") return renderMetodo(app);
  if (sub === "estres") return renderEstres(app);
  if (sub === "caja-libre") return renderCajaLibre(app);
  if (sub === "solidez") return renderSolidez(app);
  app.innerHTML = `<div class="loader"><div class="spin"></div> Cargando liquidez…</div>`;
  let base, emi;
  try {
    [base, emi] = await Promise.all([cargarBase(), loadEmisores()]);
  } catch (e) {
    app.innerHTML = `<div class="empty"><h3>No se pudo cargar la liquidez</h3><p class="muted">${esc(e.message)}</p></div>`;
    return;
  }
  const { uni, montos, liq } = base;
  const sectores = emi.sectores || [];
  const color = (s) => COLORES_SECTOR[sectores.indexOf(s)] || "var(--muted)";
  const conFicha = new Set((emi.emisores || []).map((e) => e.id));

  // pagos de los próximos 12 meses, por emisor
  const desde = hoyISO(), hasta = masMeses(desde, 12);
  const { pagos } = pagosEnVentana(uni, montos, desde, hasta);
  const porEm = new Map();
  for (const p of pagos) {
    const e = emisorLiq(liq.emisores, p.ticker);
    if (!e) continue;
    const o = porEm.get(e.id) || { total: 0, ons: new Map() };
    const on = o.ons.get(p.ticker) || { ticker: p.ticker, nombre: p.nombre, vn: p.vigente ?? p.vn, fuente: p.fuenteMonto, capital: 0, renta: 0 };
    on.capital += p.capital; on.renta += p.renta;
    o.ons.set(p.ticker, on); o.total += p.capital + p.renta;
    porEm.set(e.id, o);
  }
  const todos = liq.emisores.filter((e) => porEm.has(e.id)).map((e) => {
    const pg = porEm.get(e.id).total;
    return { ...e, pagos_usd: pg, ons: [...porEm.get(e.id).ons.values()].sort((a, b) => b.capital + b.renta - a.capital - a.renta),
             cobertura: pg ? e.liquidez_usd / pg : null,
             peso_ebitda: e.ebitda_usd > 0 && pg ? pg / e.ebitda_usd : null };
  });
  const pts = todos.filter((e) => e.cobertura != null && e.peso_ebitda != null);
  const sinY = todos.filter((e) => !pts.includes(e));
  const fuertes = pts.filter((e) => e.cobertura >= FUERTE.x && e.peso_ebitda <= FUERTE.y).map((e) => e.nombre);
  const debiles = pts.filter((e) => e.cobertura <= DEBIL.x && e.peso_ebitda >= DEBIL.y).map((e) => e.nombre);
  const usados = [...new Set(pts.map((e) => e.sector))];
  const nombreEm = (e) => (conFicha.has(e.id) ? `<a href="#/emisor/${encodeURIComponent(e.id)}">${esc(e.nombre)}</a>` : esc(e.nombre));
  const califTxt = (e) => (e.calificadora ? link(e.calificadora.url, `${esc(e.calificadora.fuente)} · ${fecha(e.calificadora.fin)}`) : "—");

  app.innerHTML = `
    <div class="em-head"><div>
      ${subNav("")}
      <h1>Vencimientos de ON y liquidez</h1>
      <p class="muted">Cuántas veces la liquidez de hoy cubre los pagos de ON de los próximos 12 meses, y cuánto pesan esos pagos sobre lo que el emisor genera. Lo bueno está abajo a la derecha.</p>
    </div></div>
    <div class="card sec-card">
      <div class="sec-legend">${usados.map((s) => `<span><i class="lv-dot" style="background:${color(s)}"></i>${esc(s)}</span>`).join("")}<span class="muted">tamaño = EBITDA del año móvil</span></div>
      ${graficoSVG(pts, color, conFicha)}
      <p class="sec-stats"><span class="muted">Zona fuerte (liquidez ≥ ${FUERTE.x}x y pagos/EBITDA ≤ ${FUERTE.y * 100}%):</span> <b class="lv-ok">${esc(fuertes.join(", ") || "ninguno")}</b></p>
      <p class="sec-stats"><span class="muted">Zona débil (liquidez ≤ ${DEBIL.x}x y pagos/EBITDA ≥ ${DEBIL.y * 100}%):</span> <b class="lv-mal">${esc(debiles.join(", ") || "ninguno")}</b></p>
    </div>
    <div class="card sec-card">
      <div class="table-wrap"><table class="sec-table">
        <thead><tr><th class="l">Emisor</th><th title="Caja + inversiones corrientes del último balance, en US$ millones">Liquidez</th><th title="Capital + interés de sus ON en dólares entre ${fecha(desde)} y ${fecha(hasta)}, en US$ millones">Pagos ON 12m</th><th title="Liquidez / pagos de ON">Cobertura</th><th title="EBITDA del año móvil (informe de la calificadora), en US$ millones">EBITDA</th><th title="Pagos de ON a 12 meses / EBITDA">Pagos/EBITDA</th><th class="l" title="Último balance presentado en la CNV (de ahí sale la liquidez)">Balance</th><th class="l" title="Informe de la calificadora del que sale el EBITDA, y cierre de su año móvil">EBITDA de</th></tr></thead>
        <tbody>${[...todos].sort((a, b) => (a.cobertura ?? 1e9) - (b.cobertura ?? 1e9)).map((e) => `<tr>
          <td class="l">${nombreEm(e)}${e.nota ? ` <span class="muted" title="${esc(e.nota)}">ⓘ</span>` : ""}</td>
          <td>${mm(e.liquidez_usd)}</td><td>${mm(e.pagos_usd)}</td>
          <td class="sec-dev">${e.cobertura != null ? fmt(e.cobertura, 2) + "x" : "—"}</td>
          <td>${mm(e.ebitda_usd)}</td><td>${e.peso_ebitda != null ? fmt(e.peso_ebitda * 100, 0) + "%" : "—"}</td>
          <td class="l muted">${e.saldos?.fuente === "calificadora" ? link(e.calificadora?.url, `informe al ${fecha(e.saldos.fecha)}`) : link(e.balance.ficha, `${fecha(e.balance.cierre)} · ${esc((e.balance.tipo || "").toLowerCase())}`)}</td>
          <td class="l muted">${califTxt(e)}</td></tr>`).join("")}</tbody>
      </table></div>
      ${sinY.length ? `<p class="sec-nota muted">Sin EBITDA positivo (no entran al gráfico): ${esc(sinY.map((e) => e.nombre).join(", "))}.</p>` : ""}
      <details class="lv-detalle"><summary>Detalle por emisor: cada ON, cada monto y de dónde sale</summary>
        ${[...todos].sort((a, b) => a.nombre.localeCompare(b.nombre)).map((e) => detalleEmisor(e, desde, hasta)).join("")}
      </details>
    </div>
    <div class="card sec-card lv-notas">
      <h3>Qué muestra</h3>
      <ul>
        <li><b>Liquidez / pagos de ON (cobertura, eje X):</b> cuántas veces la caja más las inversiones corrientes del último balance cubren lo que el emisor tiene que pagar por sus ON en dólares entre ${fecha(desde)} y ${fecha(hasta)}. Menos de 1x: la caja no alcanza y tiene que refinanciar o pagar con el flujo del año. Más es mejor.</li>
        <li><b>Pagos de ON / EBITDA (eje Y):</b> qué parte de lo que genera en un año (EBITDA del año móvil) se lleva el servicio de esas ON. Menos es mejor.</li>
      </ul>
      <h3>Cómo se llega a cada número</h3>
      <ul>
        <li><b>Pagos:</b> para cada ON, el cronograma de la app (cupones y amortizaciones por cada 100 de valor nominal original) aplicado al capital que sigue en circulación según la ficha técnica de BYMA (montoResidual), que ya descuenta recompras, rescates y amortizaciones pagadas y suma reaperturas. Se suman las ON del emisor; el detalle de arriba muestra cada una.</li>
        <li><b>Liquidez:</b> efectivo y equivalentes + activos financieros corrientes del último balance presentado en la CNV (rubros 1122500 y 1122300 del Excel de la CNV), en la unidad que declara la emisora, pasados a dólares al A3500 del día de cierre.</li>
        <li><b>EBITDA:</b> el del año móvil de la tabla "Resumen Financiero" del último informe de FIX SCR o Moody's Local, en la unidad que declara la tabla. Si está en pesos y la empresa tiene moneda funcional dólar, se divide por el A3500 promedio de esos 12 meses; si su moneda funcional es el peso (ajuste por inflación), por el A3500 de cierre.</li>
      </ul>
      <h3>Qué tener en cuenta</h3>
      <ul>
        <li>Solo ON en dólares listadas (MEP y cable): no incluye préstamos bancarios ni deuda sin cotización. Las ON sin monto en BYMA no suman (lista en la metodología).</li>
        <li>El balance (generalmente a junio de 2026) y el año móvil del EBITDA (a marzo o junio, según el informe) pueden ser de fechas distintas: figuran en las dos últimas columnas.</li>
        <li>Los puntos pegados al borde superior pagan más del 110% de su EBITDA; los del borde izquierdo o derecho están fuera de la escala (0,1x–40x).</li>
        <li>Las filas con ⓘ tienen una salvedad (balance individual, caja distinta de la del informe, cambio de moneda funcional). Es una estimación para comparar, no un dato auditado.</li>
      </ul>
      <p class="sec-nota muted">Fuentes: ${link("https://open.bymadata.com.ar/", "BYMA (ficha técnica)")}, ${link("https://www.cnv.gov.ar/SitioWeb/Empresas", "CNV (estados contables)")}, ${link("https://www.fixscr.com/calificaciones", "FIX SCR")}, ${link("https://www.moodyslocal.com.ar/", "Moody's Local")}, ${link("https://www.bcra.gob.ar/PublicacionesEstadisticas/Tipo_de_cambio_mayorista.asp", "BCRA (A3500)")}. Idea del gráfico: Ricardo Contreras Páez. Elaboración propia.</p>
      ${linkMetodo("vencimientos")}
    </div>`;
}

function detalleEmisor(e, desde, hasta) {
  const b = e.balance, c = e.calificadora;
  return `<div class="lv-det-em"><h4>${esc(e.nombre)}</h4>
    <table class="sec-table lv-det-tabla"><thead><tr><th class="l">ON</th><th>Monto en circulación (US$ M)</th><th class="l">Origen del monto</th><th>Capital 12m</th><th>Renta 12m</th></tr></thead>
    <tbody>${e.ons.map((o) => `<tr><td class="l"><a href="#/bond/${encodeURIComponent(o.ticker)}">${esc(o.ticker)}</a> <span class="muted">${esc(o.nombre)}</span></td><td>${mm(o.vn, 1)}</td><td class="l muted">${esc(origenMonto(o.fuente))}</td><td>${mm(o.capital, 1)}</td><td>${mm(o.renta, 1)}</td></tr>`).join("")}
    <tr><td class="l"><b>Total ${fecha(desde)} → ${fecha(hasta)}</b></td><td></td><td></td><td colspan="2"><b>${mm(e.pagos_usd, 1)}</b></td></tr></tbody></table>
    <p class="sec-nota muted">Liquidez US$ ${mm(e.liquidez_usd, 1)} M: ${e.fuente_liquidez === "balance"
      ? `balance ${esc((b.tipo || "").toLowerCase())} al ${fecha(b.cierre)} (${link(b.xlsx, "Excel de la CNV")}${b.aif ? ", " + link(b.aif, "presentación") : ""}; unidad declarada "${esc(b.unidad || "—")}"), al A3500 ${fmt(b.a3500, 2)}.`
      : `caja e inversiones corrientes de la tabla del informe de la calificadora al ${fecha(e.saldos?.fecha)} (el balance de la CNV no se pudo usar; el motivo está en la nota de abajo).`}
    ${c ? ` EBITDA US$ ${mm(e.ebitda_usd, 1)} M: ${link(c.url, "informe " + esc(c.fuente) + " del " + fecha(c.fecha_informe))}${c.pagina ? ", pág. " + c.pagina : ""}, año móvil al ${fecha(c.fin)}, tabla en ${esc(c.unidad_txt)}; ${esc(conversionTxt(c))}.` : " Sin informe de calificadora con tabla legible."}
    ${e.nota ? `<br>ⓘ ${esc(e.nota)}.` : ""}</p></div>`;
}

function graficoSVG(pts, color, conFicha) {
  const W = 900, H = 520, p = { l: 62, r: 20, t: 14, b: 52 };
  const lx = (v) => p.l + ((Math.log(Math.min(Math.max(v, ESC.xmin), ESC.xmax)) - Math.log(ESC.xmin)) / (Math.log(ESC.xmax) - Math.log(ESC.xmin))) * (W - p.l - p.r);
  const ly = (v) => p.t + (1 - Math.min(Math.max(v, 0), ESC.ymax) / ESC.ymax) * (H - p.t - p.b);
  // pagos/EBITDA: 0% abajo, así que "mejor" = abajo (eje Y NO invertido: 0% está abajo, como en la imagen)
  const maxE = Math.max(...pts.map((e) => e.ebitda_usd));
  const rad = (e) => 5 + 11 * Math.sqrt(e.ebitda_usd / maxE);
  const xt = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 40], yt = [0, 0.25, 0.5, 0.75, 1];
  const grid = xt.map((v) => `<line x1="${lx(v)}" x2="${lx(v)}" y1="${p.t}" y2="${H - p.b}" stroke="var(--border)" stroke-width="1"/><text x="${lx(v)}" y="${H - p.b + 18}" text-anchor="middle" fill="var(--muted)" font-size="12">${v}x</text>`).join("") +
    yt.map((v) => `<line x1="${p.l}" x2="${W - p.r}" y1="${ly(v)}" y2="${ly(v)}" stroke="var(--border)" stroke-width="1"/><text x="${p.l - 8}" y="${ly(v) + 4}" text-anchor="end" fill="var(--muted)" font-size="12">${v * 100}%</text>`).join("");
  const zonas = `
    <rect x="${lx(ESC.xmin)}" y="${ly(ESC.ymax)}" width="${lx(DEBIL.x) - lx(ESC.xmin)}" height="${ly(DEBIL.y) - ly(ESC.ymax)}" fill="var(--red-soft)"/>
    <rect x="${lx(FUERTE.x)}" y="${ly(FUERTE.y)}" width="${lx(ESC.xmax) - lx(FUERTE.x)}" height="${ly(0) - ly(FUERTE.y)}" fill="var(--green-soft)"/>
    <line x1="${lx(DEBIL.x)}" x2="${lx(DEBIL.x)}" y1="${p.t}" y2="${H - p.b}" stroke="var(--red)" stroke-dasharray="5 4" opacity=".7"/>
    <line x1="${p.l}" x2="${W - p.r}" y1="${ly(DEBIL.y)}" y2="${ly(DEBIL.y)}" stroke="var(--red)" stroke-dasharray="5 4" opacity=".7"/>
    <line x1="${lx(FUERTE.x)}" x2="${lx(FUERTE.x)}" y1="${p.t}" y2="${H - p.b}" stroke="var(--green)" stroke-dasharray="5 4" opacity=".7"/>
    <line x1="${p.l}" x2="${W - p.r}" y1="${ly(FUERTE.y)}" y2="${ly(FUERTE.y)}" stroke="var(--green)" stroke-dasharray="5 4" opacity=".7"/>`;
  // rótulos: a la derecha del punto; si pisa uno ya puesto, arriba/abajo/izquierda; si nada entra, sin rótulo (queda el tooltip)
  const puestos = [];
  const choca = (b) => puestos.some((q) => b.x < q.x + q.w && b.x + b.w > q.x && b.y < q.y + q.h && b.y + b.h > q.y);
  const puntos = [...pts].sort((a, b) => b.ebitda_usd - a.ebitda_usd).map((e) => {
    const cx = lx(e.cobertura), cy = ly(e.peso_ebitda), r = rad(e), w = e.nombre.length * 6.6 + 4, h = 14;
    const cand = [[cx + r + 4, cy - 7], [cx - r - 4 - w, cy - 7], [cx - w / 2, cy - r - 17], [cx - w / 2, cy + r + 3]];
    const c = cand.find(([x, y]) => x > 0 && x + w < W && !choca({ x, y, w, h }));
    if (c) puestos.push({ x: c[0], y: c[1], w, h });
    const tip = `${e.nombre}\nLiquidez ${mm(e.liquidez_usd)} M · Pagos 12m ${mm(e.pagos_usd)} M\nCobertura ${fmt(e.cobertura, 2)}x · Pagos/EBITDA ${fmt(e.peso_ebitda * 100, 0)}%`;
    const punto = `<title>${esc(tip)}</title>
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="${color(e.sector)}" fill-opacity=".85" stroke="var(--panel)" stroke-width="1.5"/>
      ${c ? `<text x="${c[0]}" y="${c[1] + 11}" fill="var(--text)" font-size="12.5" font-weight="600" paint-order="stroke" stroke="var(--panel)" stroke-width="3">${esc(e.nombre)}</text>` : ""}`;
    return conFicha.has(e.id) ? `<a href="#/emisor/${encodeURIComponent(e.id)}" class="sec-dot">${punto}</a>` : `<g class="sec-dot">${punto}</g>`;
  }).join("");
  return `<svg class="sec-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Cobertura de liquidez contra peso de los vencimientos sobre EBITDA">
    ${zonas}${grid}${puntos}
    <text x="${(p.l + W - p.r) / 2}" y="${H - 8}" text-anchor="middle" fill="var(--text)" font-size="13" font-weight="600">Liquidez / pagos de ON de los próximos 12 meses (escala log) →</text>
    <text transform="translate(14 ${(p.t + H - p.b) / 2}) rotate(-90)" text-anchor="middle" fill="var(--text)" font-size="13" font-weight="600">Pagos de ON a 12 meses / EBITDA ← menos es mejor</text>
  </svg>`;
}
