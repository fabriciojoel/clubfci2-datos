// Curva de soberanos en dólares (pestaña "Soberanos y Subsoberanos" del listado):
// TIR (Y) contra Mod. Duration (X) en cuatro grupos, cada uno con su propia curva
// de rendimientos:
//   - Bonares: Tesoro, ley argentina (AL29, AL30, AL35, AE38, AL41, AO27, AO28).
//   - Globales: Tesoro, ley Nueva York (GD29 … GD46).
//   - BOPREAL: BCRA, ley argentina (Series 1 y 4). Son deuda del Banco Central, no
//     del Tesoro: van aparte aunque compartan la ley con los Bonares (pedido de
//     Fabricio, 20/11/2026; hasta entonces estaban mezclados en la curva de ley ARG).
//   - Subsoberanos: provincias y CABA en dólares (BA37D, CO35, SFD34, BDC33…;
//     pedido de Fabricio, 09/12/2026). En especies.csv están en `grupo sob` con
//     `categoria` "Obligaciones Negociables" y sin emisor, así que el grupo se
//     reconoce por descarte: todo lo de la pestaña que no es categoría Soberano y
//     es hard-dollar (quedan afuera PBA27 y PMD26, que son en pesos).
// La distancia entre Bonares y Globales es lo que el mercado cobra por la
// legislación local; entre BOPREAL y Bonares, la diferencia de emisor; entre
// Subsoberanos y Globales (casi todos ley NY), el riesgo provincial.
//
// Curva: logarítmica (TIR = a + b·ln(MD), la habitual en el mercado local para
// curvas soberanas; ver sectores.js). Con 5-7 bonos por grupo no alcanza para
// Nelson-Siegel y el polinómico se tuerce con tan pocos puntos. Sin un rango de
// duration de al menos MD_RANGO_MIN años no se ajusta curva: los cuatro strips de
// la Serie 1 de BOPREAL vencen el mismo día y, solos, darían una curva vertical.
//
// Colores: Bonares en --celeste (bandera), Globales en --accent (dorado), BOPREAL
// en magenta #d55181 (slot 5 de la paleta de referencia de dataviz, el mismo de
// COLORES_SECTOR; vale igual en los dos temas). validate_palette.js --pairs all
// contra celeste y dorado: oscuro sobre #0f1d30, peor par CVD ΔE 14,3 y visión
// normal 26,0; claro sobre #fff, 9,2 y 19,6. Celeste y dorado quedan fuera de la
// banda de luminosidad a propósito (tokens de marca).
// Subsoberanos en violeta --subsob, con un escalón por tema porque ningún tono
// único pasaba en los dos (los verdes chocan con el magenta en deuteranopía y con
// el dorado oscuro del tema claro en protanopía): oscuro #6a4ce2 (peor par CVD
// ΔE 14,3 —el de antes, magenta/celeste—, visión normal 20,3 contra celeste),
// claro #9085e9 (CVD 9,2 y normal 16,3). --pairs all contra los otros tres.
// El grupo nunca depende sólo del color: círculo / rombo / triángulo / cuadrado,
// ticker rotulado en cada punto y leyenda con texto.

import { curva, nice, muestras, FILTRO } from "@clubfci/js/sectores.js";
import { CFG } from "@clubfci/js/config.js";

const nf = (d) => new Intl.NumberFormat("es-AR", { minimumFractionDigits: d, maximumFractionDigits: d });
const fmt = (v, d = 2) => (v == null || !isFinite(v) ? "—" : nf(d).format(v));
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// Años de duration entre el bono más corto y el más largo del grupo: CFG.soberanos.mdRangoMin (js/config.js).

const ley = (x) => (x.ley || "").toUpperCase();
const esBCRA = (x) => /banco central/i.test(x.emisor || "") || /^BOPREAL/i.test(x.nombre || "");
const esNacion = (x) => x.categoria === "Soberano";     // Tesoro o BCRA; el resto de la pestaña son provincias y CABA

const GRUPOS = [
  { k: "ARG", corto: "Bonares", nombre: "Tesoro, ley argentina", color: "var(--celeste)", forma: "circulo",
    es: (x) => esNacion(x) && !esBCRA(x) && ley(x) === "ARG" },
  { k: "NY", corto: "Globales", nombre: "Tesoro, ley Nueva York", color: "var(--accent)", forma: "rombo",
    es: (x) => esNacion(x) && !esBCRA(x) && ley(x) === "NY" },
  { k: "BCRA", corto: "BOPREAL", nombre: "BCRA, ley argentina", color: "#d55181", forma: "triangulo",
    es: (x) => esNacion(x) && esBCRA(x) },
  { k: "SUB", corto: "Subsoberanos", nombre: "Provincias y CABA", color: "var(--subsob)", forma: "cuadrado",
    es: (x) => !esNacion(x) },
];

// Hard-dollar de la pestaña de soberanos: fuera los dólar-linked y los en pesos
// (PBA27, PMD26: moneda ARS en sus términos y sin ticker D aparte).
const esSoberanoUSD = (x) => x.grupo === "sob" && !x.dolarLinked && x.tickerD !== x.ticker &&
  (x.generado?.moneda || "USD") === "USD";
const esValido = (x) => x.tir != null && x.modDuration != null && isFinite(x.tir) && isFinite(x.modDuration) &&
  x.modDuration >= FILTRO.mdMin && x.tir >= FILTRO.tirMin && x.tir <= FILTRO.tirMax;

function ajuste(pts) {
  if (pts.length < 2) return null;
  const md = pts.map((p) => p.modDuration);
  return Math.max(...md) - Math.min(...md) >= CFG.soberanos.mdRangoMin ? curva(pts, "log") : null;
}

// Marca de un punto: círculo (Bonares), rombo (Globales), triángulo (BOPREAL) o
// cuadrado (Subsoberanos), con anillo del color del panel para separarlo de la
// curva que pasa por debajo.
function marca(forma, cx, cy, color, r = 5.5) {
  if (forma === "cuadrado") {              // misma superficie aproximada que el círculo
    const d = r * 0.9, k = (v) => +v.toFixed(2);
    return `<rect x="${k(cx - d)}" y="${k(cy - d)}" width="${k(2 * d)}" height="${k(2 * d)}" rx="1.5" fill="${color}" stroke="var(--panel)" stroke-width="2"/>`;
  }
  if (forma === "rombo") {
    const d = r * 1.3;
    return `<path d="M${cx},${cy - d}L${cx + d},${cy}L${cx},${cy + d}L${cx - d},${cy}Z" fill="${color}" stroke="var(--panel)" stroke-width="2"/>`;
  }
  if (forma === "triangulo") {             // equilátero con el centro en (cx, cy)
    const d = r * 1.5, k = (v) => +v.toFixed(2);
    return `<path d="M${k(cx)},${k(cy - d)}L${k(cx + d * 0.866)},${k(cy + d / 2)}L${k(cx - d * 0.866)},${k(cy + d / 2)}Z" fill="${color}" stroke="var(--panel)" stroke-width="2" stroke-linejoin="round"/>`;
  }
  return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${color}" stroke="var(--panel)" stroke-width="2"/>`;
}

function graficoSVG(series) {
  const W = 1200, H = 420, pad = { l: 58, r: 24, t: 18, b: 46 };
  const todos = series.flatMap((s) => s.pts);
  const xs = todos.map((p) => p.modDuration);
  const ms = series.map((s) => (s.fit ? muestras(s.fit) : []));
  const ys = [...todos.map((p) => p.tir), ...ms.flat().map((m) => m[1])];
  const sx = nice(Math.max(0, Math.min(...xs) - 0.3), Math.max(...xs) + 0.3, 6);
  const sy = nice(Math.min(...ys) - 0.5, Math.max(...ys) + 0.5, 6);
  const X = (v) => pad.l + ((v - sx.lo) / (sx.hi - sx.lo)) * (W - pad.l - pad.r);
  const Y = (v) => pad.t + (1 - (v - sy.lo) / (sy.hi - sy.lo)) * (H - pad.t - pad.b);

  const grid = sy.ticks.map((v) =>
    `<line x1="${pad.l}" y1="${Y(v).toFixed(1)}" x2="${W - pad.r}" y2="${Y(v).toFixed(1)}" stroke="var(--border)" stroke-width="1"/>
     <text x="${pad.l - 8}" y="${(Y(v) + 4).toFixed(1)}" fill="var(--muted)" font-size="12" text-anchor="end">${fmt(v, 1)}%</text>`).join("");
  const xt = sx.ticks.map((v) =>
    `<text x="${X(v).toFixed(1)}" y="${H - 24}" fill="var(--muted)" font-size="12" text-anchor="middle">${fmt(v, sx.ticks.some((t) => t % 1) ? 1 : 0)}</text>`).join("");

  const curvas = series.map((s, i) => (ms[i].length
    ? `<path d="${ms[i].map(([x, y], j) => `${j ? "L" : "M"}${X(x).toFixed(1)},${Y(y).toFixed(1)}`).join("")}" fill="none" stroke="${s.g.color}" stroke-width="2" stroke-linejoin="round" opacity=".75"/>`
    : "")).join("");

  // Rótulos con el ticker en todos los puntos (son pocos): se prueba a la derecha
  // y a la izquierda, arriba y abajo, y se usa el primero que no pise otro rótulo,
  // un punto ni el borde. Si ninguno entra, queda el tooltip.
  const ocupado = todos.map((p) => ({ x: X(p.modDuration) - 7, y: Y(p.tir) - 7, w: 14, h: 14 }));
  const pisa = (r) => ocupado.some((o) => r.x < o.x + o.w && o.x < r.x + r.w && r.y < o.y + o.h && o.y < r.y + r.h);
  const rotulo = (p) => {
    const cx = X(p.modDuration), cy = Y(p.tir), txt = p.ticker, w = txt.length * 8.2, h = 16;
    for (const [dx, dy, anchor] of [[10, -8, "start"], [-10, -8, "end"], [10, 18, "start"], [-10, 18, "end"]]) {
      const r = { x: anchor === "start" ? cx + dx : cx + dx - w, y: cy + dy - 12, w, h };
      if (r.x < pad.l || r.x + r.w > W - pad.r || r.y < pad.t || r.y + r.h > H - pad.b || pisa(r)) continue;
      ocupado.push(r);
      return `<text x="${(cx + dx).toFixed(1)}" y="${(cy + dy).toFixed(1)}" fill="var(--text)" font-size="12" text-anchor="${anchor}">${esc(txt)}</text>`;
    }
    return "";
  };

  const puntos = series.map((s) => s.pts.map((p) => {
    const cx = +X(p.modDuration).toFixed(1), cy = +Y(p.tir).toFixed(1);
    const d = s.fit ? (p.tir - s.fit.f(p.modDuration)) * 100 : null;
    const tip = `${p.tickerD || p.ticker} — ${p.nombre} (${s.g.corto}: ${s.g.nombre})\nTIR ${fmt(p.tir)}% · Mod. Dur. ${fmt(p.modDuration)}` +
      (p.livePx != null ? ` · Precio ${fmt(p.livePx)}` : "") +
      (d != null ? `\n${d >= 0 ? "+" : "−"}${fmt(Math.abs(d), 0)} pb ${d >= 0 ? "sobre" : "bajo"} su curva` : "");
    return `<a href="#/bond/${esc(p.ticker)}" class="sec-dot sob-dot" data-sob="${s.g.k}"><title>${esc(tip)}</title>
      <circle cx="${cx}" cy="${cy}" r="13" fill="transparent"/>${marca(s.g.forma, cx, cy, s.g.color)}</a>`;
  }).join("")).join("");
  const rotulos = todos.map(rotulo).join("");

  return `<svg viewBox="0 0 ${W} ${H}" class="px-chart sec-chart" xmlns="http://www.w3.org/2000/svg" role="img"
      aria-label="TIR contra Mod. Duration de los bonos soberanos en dólares, con una curva para los Bonares (Tesoro, ley argentina), otra para los Globales (Tesoro, ley Nueva York), otra para los BOPREAL (BCRA) y otra para los subsoberanos (provincias y CABA)">
    ${grid}${xt}${curvas}${puntos}${rotulos}
    <text x="${pad.l}" y="12" fill="var(--muted-2)" font-size="11">TIR</text>
    <text x="${W - pad.r}" y="${H - 6}" fill="var(--muted-2)" font-size="11" text-anchor="end">Mod. Duration (años) →</text>
  </svg>`;
}

const leyendaMarca = (g) =>
  `<svg width="16" height="16" aria-hidden="true">${marca(g.forma, 8, 8, g.color, 4.5)}</svg>`;
const leyendaCurva = (g) =>
  `<svg width="22" height="10" aria-hidden="true"><path d="M1,8 Q9,1 21,2" fill="none" stroke="${g.color}" stroke-width="2"/></svg>`;

// Diferencia promedio de TIR entre dos curvas (a − b, en pb) en el tramo de
// duration que comparten; null si no se superponen.
function brechaCurvas(a, b) {
  if (!a.fit || !b.fit) return null;
  const lo = Math.max(a.fit.xmin, b.fit.xmin), hi = Math.min(a.fit.xmax, b.fit.xmax);
  if (!(hi > lo)) return null;
  const xs = Array.from({ length: 21 }, (_, i) => lo + (hi - lo) * i / 20);
  return { lo, hi, pb: xs.reduce((s, x) => s + a.fit.f(x) - b.fit.f(x), 0) / xs.length * 100 };
}

// Brecha de legislación: sólo pares espejo, ley NY contra ley argentina
// (AL29/GD29, AL30/GD30, AL35/GD35, AE38/GD38, AL41/GD41). Son bonos del canje
// 2020 con igual flujo, así que la diferencia de TIR es casi pura prima por
// jurisdicción. Espejo = mismo año de vencimiento Y misma fecha de emisión: el año
// solo no alcanza, porque AN29 y AO29 (licitaciones de 2025/2026, otro cupón y
// otro cronograma) también terminan en 29 y no son espejo del GD29 (aclaración de
// Fabricio, 09/12/2026).
function brechasHTML(arg, ny) {
  const anio = (p) => (p.ticker.match(/(\d{2})$/) || [])[1];
  const espejo = (a, g) => anio(g) === anio(a) && !!a.emision && a.emision === g.emision;
  const pares = arg.map((a) => ({ a, g: ny.find((g) => espejo(a, g)) })).filter((x) => x.g)
    .sort((x, y) => x.a.modDuration - y.a.modDuration);
  if (!pares.length) return "";
  return `<div class="table-wrap"><table class="sec-table sob-brechas">
    <thead><tr><th class="l">Par</th><th>TIR ley ARG</th><th>TIR ley NY</th><th title="TIR del Bonar menos TIR del Global, en puntos básicos">Brecha</th><th>Mod. Dur. (ARG / NY)</th></tr></thead>
    <tbody>${pares.map(({ a, g }) => {
      const b = (a.tir - g.tir) * 100;
      return `<tr>
        <td class="l"><a href="#/bond/${esc(a.ticker)}">${esc(a.ticker)}</a> / <a href="#/bond/${esc(g.ticker)}">${esc(g.ticker)}</a></td>
        <td>${fmt(a.tir)}%</td><td>${fmt(g.tir)}%</td>
        <td class="sec-dev">${b >= 0 ? "+" : "−"}${fmt(Math.abs(b), 0)} pb</td>
        <td>${fmt(a.modDuration)} / ${fmt(g.modDuration)}</td>
      </tr>`;
    }).join("")}</tbody>
  </table></div>`;
}

/**
 * Tarjeta completa (gráfico + leyenda + brechas) o "" si no hay al menos dos
 * bonos con TIR y duration (antes de que llegue el precio vivo, los soberanos
 * todavía no tienen TIR: se calculan con el precio de mercado).
 */
export function curvaSoberanosHTML(items) {
  const sob = items.filter(esSoberanoUSD);
  const series = GRUPOS.map((g) => {
    const delGrupo = sob.filter(g.es);
    const pts = delGrupo.filter(esValido);
    return { g, pts, fuera: delGrupo.filter((x) => !esValido(x)), fit: ajuste(pts) };
  });
  const [arg, ny, bcra, sub] = series;
  if (series.reduce((n, s) => n + s.pts.length, 0) < 2) return "";

  // Brechas promedio entre curvas en el tramo de duration que comparten
  const tramo = (b) => `Entre ${fmt(b.lo, 1)} y ${fmt(b.hi, 1)} años de duration`;
  const pb = (b) => `<b>${fmt(Math.abs(b.pb), 0)} pb ${b.pb >= 0 ? "más" : "menos"}</b>`;
  const bLey = brechaCurvas(arg, ny), bEmisor = brechaCurvas(bcra, arg), bProv = brechaCurvas(sub, ny);
  const subNY = sub.pts.filter((p) => ley(p) === "NY").length;
  const leySub = subNY === sub.pts.length ? "los dos son de ley Nueva York" : `${subNY} de los ${sub.pts.length} subsoberanos son de ley Nueva York, como los Globales`;
  const textoBrechas = [
    bLey && `<p class="sec-stats">${tramo(bLey)}, la curva de Bonares rinde en promedio ${pb(bLey)} que la de Globales: es la prima que pide el mercado por la legislación local (los dos son del Tesoro).</p>`,
    bEmisor && `<p class="sec-stats">${tramo(bEmisor)}, la curva de BOPREAL rinde en promedio ${pb(bEmisor)} que la de Bonares: los dos son de ley argentina, la diferencia es el emisor (BCRA vs. Tesoro).</p>`,
    bProv && `<p class="sec-stats">${tramo(bProv)}, la curva de Subsoberanos rinde en promedio ${pb(bProv)} que la de Globales: ${leySub}, la diferencia es el riesgo de las provincias y CABA frente al Tesoro.</p>`,
  ].filter(Boolean).join("");
  const fuera = series.flatMap((s) => s.fuera);
  const sinCurva = series.filter((s) => s.pts.length && !s.fit);
  const graficadas = series.filter((s) => s.pts.length);

  return `<div class="card sec-card sob-curva">
    <div class="sob-head">
      <div class="section-title" style="margin:0">Curva soberana en dólares · Bonares, Globales, BOPREAL y Subsoberanos</div>
      <span class="muted">Precio en vivo · tocá un punto para ir al bono · <a href="#/riesgo-pais" class="sob-rp">Riesgo país en vivo, bono por bono →</a></span>
    </div>
    ${graficoSVG(graficadas)}
    <div class="sec-legend">
      ${graficadas.map((s) => `
        <span>${leyendaMarca(s.g)}${esc(s.g.corto)} · ${esc(s.g.nombre)} (${s.pts.length})</span>
        ${s.fit ? `<span>${leyendaCurva(s.g)}Curva ${esc(s.g.corto)}</span>` : ""}`).join("")}
    </div>
    ${textoBrechas}
    ${brechasHTML(arg.pts, ny.pts)}
    <p class="sec-nota muted">Curvas logarítmicas (TIR = a + b·ln(MD)) ajustadas por mínimos cuadrados, una por grupo, dibujadas sólo en el rango de duration de cada uno. Los BOPREAL son deuda del BCRA y no del Tesoro: tienen su propia curva aunque sean de ley argentina como los Bonares. Subsoberanos: los bonos en dólares de provincias y de la Ciudad de Buenos Aires, todos en una sola curva (con uno o dos bonos por emisor no alcanza para una curva por provincia).${sinCurva.length ? ` Sin curva (hacen falta dos bonos con al menos ${fmt(CFG.soberanos.mdRangoMin, 1)} años de diferencia de duration): ${sinCurva.map((s) => esc(s.g.corto)).join(", ")}.` : ""}${fuera.length ? ` Sin graficar (sin precio o a días de un pago): ${fuera.map((p) => `<a href="#/bond/${esc(p.ticker)}">${esc(p.ticker)}</a>`).join(", ")}.` : ""}</p>
  </div>`;
}
