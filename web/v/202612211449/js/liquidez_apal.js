// Apalancamiento y cobertura de intereses (#/liquidez/apalancamiento).
// X = deuda neta / EBITDA, Y = EBITDA / intereses; ambos ratios salen de las calificadoras (data/emisores.json).
// Lo bueno está arriba a la izquierda. Tamaño = EBITDA en US$ (data/liquidez.json, si el emisor está ahí).

import { cargarDato } from "@clubfci/js/fuente.js";
import { loadEmisores } from "@clubfci/js/emisores.js";
import { COLORES_SECTOR } from "@clubfci/js/sectores.js";
import { subNav, linkMetodo } from "@clubfci/js/liquidez.js";
import { link } from "@clubfci/js/liquidez_datos.js";

const nf = (d) => new Intl.NumberFormat("es-AR", { minimumFractionDigits: d, maximumFractionDigits: d });
const fmt = (v, d = 1) => (v == null || !isFinite(v) ? "—" : nf(d).format(v));
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const mm = (usd) => (usd == null ? "—" : fmt(usd / 1e6, 0));

const AP = { fx: 2, fy: 6, dx: 4, dy: 3, x0: -1, x1: 5, y1: 18 };

export async function renderApal(app) {
  app.innerHTML = `<div class="loader"><div class="spin"></div> Cargando apalancamiento…</div>`;
  let emi, liq;
  try {
    const j = await cargarDato("liquidez.json").catch(() => ({ emisores: [] }));
    [emi, liq] = [await loadEmisores(), j];
  } catch (e) {
    app.innerHTML = `<div class="empty"><h3>No se pudo cargar</h3><p class="muted">${esc(e.message)}</p></div>`;
    return;
  }
  const sectores = emi.sectores || [];
  const color = (s) => COLORES_SECTOR[sectores.indexOf(s)] || "var(--muted)";
  const eb = Object.fromEntries((liq.emisores || []).map((e) => [e.id, e.ebitda_usd]));
  const todos = (emi.emisores || []).filter((e) => e.tipo === "corp" && e.id in eb && e.metricas && e.metricas.deuda_neta_ebitda != null && e.metricas.ebitda_int != null)
    .map((e) => ({ id: e.id, nombre: e.nombre, sector: e.sector, x: e.metricas.deuda_neta_ebitda, y: e.metricas.ebitda_int, ebitda: eb[e.id], periodo: (e.informe || {}).periodo, fuente: e.fuente_metricas, url: (e.informe || {}).url, fechaInf: (e.informe || {}).fecha }));
  const fuertes = todos.filter((e) => e.x <= AP.fx && e.y >= AP.fy).map((e) => e.nombre);
  const debiles = todos.filter((e) => e.x >= AP.dx && e.y <= AP.dy).map((e) => e.nombre);
  const usados = [...new Set(todos.map((e) => e.sector))];
  app.innerHTML = `
    <div class="em-head"><div>
      ${subNav("apalancamiento")}
      <h1>Apalancamiento y cobertura de intereses</h1>
      <p class="muted">Cuánta deuda neta carga cada emisor y cuántas veces cubre sus intereses con el EBITDA. Lo bueno está arriba a la izquierda.</p>
    </div></div>
    <div class="card sec-card">
      <div class="sec-legend">${usados.map((s) => `<span><i class="lv-dot" style="background:${color(s)}"></i>${esc(s)}</span>`).join("")}<span class="muted">tamaño = EBITDA de 12 meses (si se conoce)</span></div>
      ${apalSVG(todos, color)}
      <p class="sec-stats"><span class="muted">Zona fuerte (deuda neta/EBITDA ≤ ${AP.fx}x y EBITDA/intereses ≥ ${AP.fy}x):</span> <b class="lv-ok">${esc(fuertes.join(", ") || "ninguno")}</b></p>
      <p class="sec-stats"><span class="muted">Zona débil (deuda neta/EBITDA ≥ ${AP.dx}x y EBITDA/intereses ≤ ${AP.dy}x):</span> <b class="lv-mal">${esc(debiles.join(", ") || "ninguno")}</b></p>
    </div>
    <div class="card sec-card">
      <div class="table-wrap"><table class="sec-table">
        <thead><tr><th class="l">Emisor</th><th>Deuda neta / EBITDA</th><th>EBITDA / intereses</th><th>EBITDA (US$ M)</th><th class="l" title="Período de la columna de la tabla de la calificadora de la que salen los dos ratios">Período</th><th class="l" title="Informe de la calificadora (abre el PDF)">Informe</th></tr></thead>
        <tbody>${[...todos].sort((a, b) => b.x - a.x).map((e) => `<tr>
          <td class="l"><a href="#/emisor/${encodeURIComponent(e.id)}">${esc(e.nombre)}</a></td>
          <td>${fmt(e.x, 1)}x</td><td>${fmt(e.y, 1)}x</td><td>${mm(e.ebitda)}</td>
          <td class="l muted">${esc(e.periodo || "—")}</td><td class="l muted">${link(e.url, esc(e.fuente || "—") + (e.fechaInf ? " " + e.fechaInf.split("-").reverse().join("/") : ""))}</td></tr>`).join("")}</tbody>
      </table></div>
    </div>
    <div class="card sec-card lv-notas">
      <h3>Qué significa</h3>
      <ul>
        <li><b>Deuda neta / EBITDA:</b> años de EBITDA que haría falta para pagar la deuda neta (deuda total menos caja e inversiones corrientes). Negativo = caja neta. Menos es mejor.</li>
        <li><b>EBITDA / intereses:</b> veces que el EBITDA cubre los intereses. Más es mejor.</li>
      </ul>
      <h3>Cómo se llega a cada número</h3>
      <ul>
        <li>Los dos ratios se toman tal cual de la tabla "Resumen Financiero" del último informe de la calificadora (FIX SCR o Moody's Local), columna del año móvil: deuda total menos caja e inversiones corrientes, dividida por el EBITDA de 12 meses; y EBITDA dividido por los intereses financieros brutos (devengados).</li>
        <li>El tamaño del punto es el EBITDA en dólares de la pestaña Vencimientos (misma tabla, convertido según la moneda funcional de la empresa).</li>
        <li>Solo emisores corporativos con ON hard-dollar en el universo y ratios publicados.</li>
      </ul>
      <h3>Qué se toma en cuenta</h3>
      <ul>
        <li>Los ratios son los que publica la calificadora (FIX o Moody's Local) en su último informe; el período varía por emisor (columna Período) y cada una puede definir intereses y deuda a su manera.</li>
        <li>Los umbrales son los mismos para todos los sectores: una transportista o una distribuidora regulada tolera más deuda que una petrolera expuesta al precio.</li>
        <li>Los puntos fuera de escala (deuda neta/EBITDA fuera de ${AP.x0}x–${AP.x1}x o cobertura mayor a ${AP.y1}x) se dibujan pegados al borde; el valor real está en la tabla.</li>
        <li>Los intereses de FIX son devengados; otros análisis usan intereses pagados en caja, que suelen ser menores, y por eso muestran coberturas más altas (Telecom 4,6x acá contra 8,0x con intereses pagados).</li>
        <li>Es una estimación para comparar, no un dato auditado.</li>
      </ul>
      <p class="sec-nota muted">Fuentes: ${link("https://www.fixscr.com/calificaciones", "FIX SCR")} y ${link("https://www.moodyslocal.com.ar/", "Moody's Local")} (el informe de cada emisor está linkeado en la tabla). Idea del gráfico: Ricardo Contreras Páez. Elaboración propia.</p>
      ${linkMetodo("apalancamiento")}
    </div>`;
}

function apalSVG(pts, color) {
  const W = 900, H = 520, p = { l: 62, r: 20, t: 14, b: 52 };
  const cl = (v, a, b) => Math.min(Math.max(v, a), b);
  const lx = (v) => p.l + ((cl(v, AP.x0, AP.x1) - AP.x0) / (AP.x1 - AP.x0)) * (W - p.l - p.r);
  const ly = (v) => p.t + (1 - cl(v, 0, AP.y1) / AP.y1) * (H - p.t - p.b);
  const maxE = Math.max(1, ...pts.map((e) => e.ebitda || 0));
  const rad = (e) => (e.ebitda > 0 ? 5 + 11 * Math.sqrt(e.ebitda / maxE) : 4);
  const xt = [-1, 0, 1, 2, 3, 4, 5], yt = [0, 5, 10, 15];
  const grid = xt.map((v) => `<line x1="${lx(v)}" x2="${lx(v)}" y1="${p.t}" y2="${H - p.b}" stroke="var(--border)"/><text x="${lx(v)}" y="${H - p.b + 18}" text-anchor="middle" fill="var(--muted)" font-size="12">${v}x</text>`).join("") +
    yt.map((v) => `<line x1="${p.l}" x2="${W - p.r}" y1="${ly(v)}" y2="${ly(v)}" stroke="var(--border)"/><text x="${p.l - 8}" y="${ly(v) + 4}" text-anchor="end" fill="var(--muted)" font-size="12">${v}x</text>`).join("");
  const zonas = `
    <rect x="${lx(AP.x0)}" y="${ly(AP.y1)}" width="${lx(AP.fx) - lx(AP.x0)}" height="${ly(AP.fy) - ly(AP.y1)}" fill="var(--green-soft)"/>
    <rect x="${lx(AP.dx)}" y="${ly(AP.dy)}" width="${lx(AP.x1) - lx(AP.dx)}" height="${ly(0) - ly(AP.dy)}" fill="var(--red-soft)"/>
    <line x1="${lx(AP.fx)}" x2="${lx(AP.fx)}" y1="${p.t}" y2="${H - p.b}" stroke="var(--green)" stroke-dasharray="5 4" opacity=".7"/>
    <line x1="${p.l}" x2="${W - p.r}" y1="${ly(AP.fy)}" y2="${ly(AP.fy)}" stroke="var(--green)" stroke-dasharray="5 4" opacity=".7"/>
    <line x1="${lx(AP.dx)}" x2="${lx(AP.dx)}" y1="${p.t}" y2="${H - p.b}" stroke="var(--red)" stroke-dasharray="5 4" opacity=".7"/>
    <line x1="${p.l}" x2="${W - p.r}" y1="${ly(AP.dy)}" y2="${ly(AP.dy)}" stroke="var(--red)" stroke-dasharray="5 4" opacity=".7"/>`;
  const puestos = [];
  const choca = (b) => puestos.some((q) => b.x < q.x + q.w && b.x + b.w > q.x && b.y < q.y + q.h && b.y + b.h > q.y);
  const puntos = [...pts].sort((a, b) => (b.ebitda || 0) - (a.ebitda || 0)).map((e) => {
    const cx = lx(e.x), cy = ly(e.y), r = rad(e), w = e.nombre.length * 6.6 + 4, h = 14;
    const cand = [[cx + r + 4, cy - 7], [cx - r - 4 - w, cy - 7], [cx - w / 2, cy - r - 17], [cx - w / 2, cy + r + 3]];
    const c = cand.find(([x, y]) => x > 0 && x + w < W && !choca({ x, y, w, h }));
    if (c) puestos.push({ x: c[0], y: c[1], w, h });
    const tip = `${e.nombre}\nDeuda neta/EBITDA ${fmt(e.x, 1)}x · EBITDA/intereses ${fmt(e.y, 1)}x`;
    return `<a href="#/emisor/${encodeURIComponent(e.id)}" class="sec-dot"><title>${esc(tip)}</title>
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="${color(e.sector)}" fill-opacity=".85" stroke="var(--panel)" stroke-width="1.5"/>
      ${c ? `<text x="${c[0]}" y="${c[1] + 11}" fill="var(--text)" font-size="12.5" font-weight="600" paint-order="stroke" stroke="var(--panel)" stroke-width="3">${esc(e.nombre)}</text>` : ""}</a>`;
  }).join("");
  return `<svg class="sec-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Deuda neta sobre EBITDA contra cobertura de intereses">
    ${zonas}${grid}${puntos}
    <text x="${(p.l + W - p.r) / 2}" y="${H - 8}" text-anchor="middle" fill="var(--text)" font-size="13" font-weight="600">Deuda neta / EBITDA (negativo = caja neta) ← menos es mejor</text>
    <text transform="translate(14 ${(p.t + H - p.b) / 2}) rotate(-90)" text-anchor="middle" fill="var(--text)" font-size="13" font-weight="600">EBITDA / intereses → más es mejor</text>
  </svg>`;
}
