// ON por sector económico (#/sectores/<sector>): scatter TIR (Y) vs Mod.
// Duration (X) de las ON hard-dollar de cada sector, con su CURVA de
// rendimientos ajustada y una tabla del desvío de cada ON contra esa curva.
// También exporta el gráfico para el panel de un emisor (sus ON entre sí, con
// la curva de su sector de referencia).
//
// Curva de rendimientos (ver claude.md, "Sectores"): la TIR no crece lineal con
// la duration, así que no se ajusta una recta. Modelos:
//   - logarítmico  TIR = a + b·ln(MD)      el más usado en el mercado local para
//                                           curvas de bonos/ON: sube rápido en el
//                                           tramo corto y se aplana (cóncava si b>0)
//   - polinómico   TIR = a + b·MD + c·MD²  cóncava o convexa según el signo de c
//   - Nelson-Siegel TIR = β0 + β1·L1(MD/τ) + β2·L2(MD/τ)
//                                           estándar de bancos centrales: admite
//                                           curva normal, invertida o con joroba.
//                                           τ por grilla, β por mínimos cuadrados.
// "Automático" elige el de menor AICc (ajuste penalizado por cantidad de
// parámetros) entre los habilitados para esa cantidad de ON: Nelson-Siegel pide
// 10+, el polinómico 6+; con menos queda el logarítmico.
//
// El sector sale de data/emisores.json: `sector_on` de cada emisor (lo define
// SECTOR_ON en tools/emisores_config.py) y `sectores_extra` para las ON cuyo
// emisor no tiene panel (prefijo de ticker -> emisor, sector).
//
// Colores: puntos en --celeste y curva en --accent (dorado = capa de
// anotación, como la curva VT del detalle). Validado con dataviz: ΔE 24,9 bajo
// protanopía y 28,7 en visión normal sobre --panel; los dos quedan fuera de la
// banda de luminosidad a propósito (tokens de marca, ver claude.md). Además la
// identidad nunca depende del color: punto vs línea, y leyenda con texto.

import { loadEmisores, emisorDeInstrumento } from "./emisores.mjs";
import { pieMetodo, F } from "./metodologia.mjs";

const nf = (d) => new Intl.NumberFormat("es-AR", { minimumFractionDigits: d, maximumFractionDigits: d });
const fmt = (v, d = 2) => (v == null || !isFinite(v) ? "—" : nf(d).format(v));
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const slug = (s) => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const pb = (v) => `${v >= 0 ? "+" : "−"}${fmt(Math.abs(v), 0)} pb`;

// Puntos que no entran al gráfico ni a la curva: a días de un pago o del
// vencimiento la TIR anualizada no significa nada (la planilla da cosas como
// 600% o -60%), y fuera de -5%..50% es casi siempre un precio viejo o un bono
// en problemas cuyo precio ya no depende de la duration.
import { CFG } from "./config.mjs";
export const FILTRO = CFG.sectores.filtro;   // valores en js/config.js; los pisa data/calculo.json

export function esValido(x) {
  return x.tir != null && x.modDuration != null && isFinite(x.tir) && isFinite(x.modDuration) &&
    x.modDuration >= FILTRO.mdMin && x.tir >= FILTRO.tirMin && x.tir <= FILTRO.tirMax;
}

// Sector de un instrumento (o null si no es ON de un emisor clasificado).
export function sectorDe(doc, inst) {
  const e = emisorDeInstrumento(doc, inst);
  if (e) return e.sector_on ? { sector: e.sector_on, emisor: e.nombre, emisorId: e.id } : null;
  const t = String(inst.tickerO || inst.ticker || "").toUpperCase();
  let best = null, len = 0;
  for (const [p, v] of Object.entries(doc?.sectores_extra || {})) {
    if (t.startsWith(p) && p.length > len) { best = v; len = p.length; }
  }
  return best ? { sector: best.sector, emisor: best.emisor, emisorId: null } : null;
}

/* ------------------------------ ajuste de curvas ---------------------------- */

// Mínimos cuadrados genéricos: y ≈ Σ coef_j · base_j(x). Ecuaciones normales
// resueltas por eliminación gaussiana con pivoteo (a lo sumo 3 incógnitas).
function mco(xs, ys, base) {
  const k = base(xs[0]).length;
  const A = Array.from({ length: k }, () => new Array(k + 1).fill(0));
  xs.forEach((x, i) => {
    const b = base(x);
    for (let r = 0; r < k; r++) {
      for (let c = 0; c < k; c++) A[r][c] += b[r] * b[c];
      A[r][k] += b[r] * ys[i];
    }
  });
  for (let c = 0; c < k; c++) {
    let p = c;
    for (let r = c + 1; r < k; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (Math.abs(A[p][c]) < 1e-12) return null;              // sistema singular
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < k; r++) {
      if (r === c) continue;
      const m = A[r][c] / A[c][c];
      for (let j = c; j <= k; j++) A[r][j] -= m * A[c][j];
    }
  }
  return A.map((row, i) => row[k] / A[i][i]);
}

// Cargas de Nelson-Siegel para t = MD/τ
const nsL1 = (t) => (1 - Math.exp(-t)) / t;
const nsL2 = (t) => nsL1(t) - Math.exp(-t);

export const MODELOS = {
  log: { nombre: "logarítmica", get minN() { return CFG.sectores.modelos.log; }, k: 2 },
  poli: { nombre: "polinómica de 2° grado", get minN() { return CFG.sectores.modelos.poli; }, k: 3 },
  ns: { nombre: "Nelson-Siegel", get minN() { return CFG.sectores.modelos.ns; }, k: 4 },       // 3 β + τ
};

// Ajusta un modelo; devuelve { tipo, f, coef, tau, r2, sse, n, aicc } o null.
function ajustar(pts, tipo) {
  const n = pts.length, M = MODELOS[tipo];
  if (n < M.minN) return null;
  const xs = pts.map((p) => p.modDuration), ys = pts.map((p) => p.tir);
  if (Math.max(...xs) - Math.min(...xs) < 1e-6) return null;  // todas con la misma duration
  let mejor = null;
  const probar = (base, extra) => {
    const coef = mco(xs, ys, base);
    if (!coef || coef.some((c) => !isFinite(c))) return;
    const f = (x) => base(x).reduce((s, b, i) => s + b * coef[i], 0);
    const sse = xs.reduce((s, x, i) => s + (ys[i] - f(x)) ** 2, 0);
    if (!mejor || sse < mejor.sse) mejor = { tipo, f, coef, sse, ...extra };
  };
  if (tipo === "log") probar((x) => [1, Math.log(x)]);
  else if (tipo === "poli") probar((x) => [1, x, x * x]);
  else {
    // τ en una grilla logarítmica de 0,2 a 15 años; para cada τ el modelo es
    // lineal en los β, así que se resuelve por mínimos cuadrados.
    for (let i = 0; i <= 60; i++) {
      const tau = 0.2 * Math.pow(75, i / 60);
      probar((x) => [1, nsL1(x / tau), nsL2(x / tau)], { tau });
    }
  }
  if (!mejor) return null;
  const my = ys.reduce((s, y) => s + y, 0) / n;
  const sst = ys.reduce((s, y) => s + (y - my) ** 2, 0);
  const K = M.k + 1;                                          // + varianza del error
  const aicc = n - K - 1 > 0 && mejor.sse > 0
    ? n * Math.log(mejor.sse / n) + 2 * K + (2 * K * (K + 1)) / (n - K - 1) : null;
  return { ...mejor, n, r2: sst > 0 ? 1 - mejor.sse / sst : 1, aicc, xmin: Math.min(...xs), xmax: Math.max(...xs) };
}

// Valores atípicos: ON que se apartan tanto de la curva que casi seguro son un precio viejo, mal
// tomado o un caso especial (VSCKD 13% en AAA, YFCID/PN38D negativas, CWC6D 28% en A). Con mínimos
// cuadrados un solo punto así tuerce la curva y estira la escala del gráfico.
//   1. curva logarítmica (la más estable) sobre los puntos que quedan;
//   2. desvío de TIR de cada ON contra esa curva; dispersión = MAD (desvío absoluto mediano
//      ×1,4826 ≈ desvío estándar si fueran normales), que no se deja arrastrar por los extremos;
//   3. atípica si se aparta más de k = 3,5 dispersiones Y más de 3 pp de TIR (el piso evita marcar
//      diferencias reales de riesgo en grupos muy parejos: con 1,5 pp en AAA salían 14 ON);
//   4. se repite sin las atípicas hasta que no cambie (máx. 5 vueltas).
// Nunca más del 10% de los puntos (quedan afuera los más alejados) y nada con menos de 8 ON.
// Se probó medir el desvío en puntos de precio (ΔTIR × MD) y no sirve: marca como atípicas a las ON
// largas con algo más de riesgo (OZC8D, DNCAD, CGC), que son información, no errores.
export const ATIPICOS = CFG.sectores.atipicos;
const mediana = (a) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const desvioTir = (fit, p) => p.tir - fit.f(p.modDuration);
export function separarAtipicos(pts) {
  if (pts.length < ATIPICOS.minN) return { normales: pts, atipicos: [] };
  let fuera = new Set();
  for (let vuelta = 0; vuelta < 5; vuelta++) {
    const base = pts.filter((p) => !fuera.has(p));
    const fit = ajustar(base, "log");
    if (!fit) break;
    const eBase = base.map((p) => desvioTir(fit, p));
    const med = mediana(eBase);
    const disp = 1.4826 * mediana(eBase.map((e) => Math.abs(e - med)));
    const umbral = Math.max(ATIPICOS.k * disp, ATIPICOS.pisoPp);
    const lejos = pts.map((p) => ({ p, d: Math.abs(desvioTir(fit, p) - med) }))
      .filter((x) => x.d > umbral).sort((a, b) => b.d - a.d)
      .slice(0, Math.floor(pts.length * ATIPICOS.maxFrac));
    const nuevo = new Set(lejos.map((x) => x.p));
    if (nuevo.size === fuera.size && [...nuevo].every((p) => fuera.has(p))) break;
    fuera = nuevo;
  }
  return { normales: pts.filter((p) => !fuera.has(p)), atipicos: pts.filter((p) => fuera.has(p)) };
}

// pref: "auto" | "log" | "poli" | "ns". Si el preferido no aplica (pocas ON),
// cae al automático. Automático = menor AICc; sin AICc calculable, logarítmico.
export function curva(pts, pref = "auto") {
  if (pts.length < 2) return null;
  if (pref !== "auto") {
    const f = ajustar(pts, pref);
    if (f) return { ...f, auto: false };
  }
  const cands = ["log", "poli", "ns"].map((t) => ajustar(pts, t)).filter(Boolean);
  const conAic = cands.filter((c) => c.aicc != null);
  const elegido = conAic.length ? conAic.reduce((a, b) => (b.aicc < a.aicc ? b : a)) : cands.find((c) => c.tipo === "log");
  return elegido ? { ...elegido, auto: true } : null;
}

// Pendiente (pb por año de duration) y curvatura, calculadas numéricamente.
const deriv = (f, x, h = 0.01) => (f(x + h) - f(x - h)) / (2 * h);
const deriv2 = (f, x, h = 0.05) => (f(x + h) - 2 * f(x) + f(x - h)) / (h * h);

// Forma de la curva dentro del rango de duration de los puntos.
function forma(fit) {
  const xs = Array.from({ length: 21 }, (_, i) => fit.xmin + (fit.xmax - fit.xmin) * i / 20);
  const d1 = xs.map((x) => deriv(fit.f, x)), d2 = xs.slice(1, -1).map((x) => deriv2(fit.f, x));
  // cambio de signo de la pendiente dentro del rango: joroba (sube y baja) o
  // valle (baja y sube), según con qué signo arranca
  const cambios = d1.slice(1).filter((d, i) => Math.sign(d) !== Math.sign(d1[i]) && Math.abs(d) > 1e-4).length;
  if (cambios >= 1) return d1[0] > 0 ? "con joroba (la TIR sube y después baja)" : "con valle (la TIR baja y después sube)";
  const neg = d2.filter((v) => v < -1e-4).length, pos = d2.filter((v) => v > 1e-4).length;
  const sube = d1[0] + d1[d1.length - 1] >= 0;
  if (neg >= d2.length * 0.8) return sube ? "cóncava (la TIR sube cada vez menos con la duration)" : "cóncava (decreciente y cada vez más empinada)";
  if (pos >= d2.length * 0.8) return sube ? "convexa (la TIR sube cada vez más con la duration)" : "convexa (la TIR baja cada vez menos con la duration)";
  return "con cambio de curvatura";
}

function ecuacion(fit) {
  const c = fit.coef, s = (v) => (v < 0 ? "−" : "+");
  if (fit.tipo === "log") return `TIR = ${fmt(c[0])}% ${s(c[1])} ${fmt(Math.abs(c[1]))} × ln(MD)`;
  if (fit.tipo === "poli") return `TIR = ${fmt(c[0])}% ${s(c[1])} ${fmt(Math.abs(c[1]))} × MD ${s(c[2])} ${fmt(Math.abs(c[2]), 3)} × MD²`;
  return `nivel ${fmt(c[0])}% · pendiente ${fmt(c[1])} · curvatura ${fmt(c[2])} · τ ${fmt(fit.tau, 1)} años`;
}

// Texto de la curva: modelo, ecuación, R², forma y pendiente corta/larga.
export function statsHTML(fit, ambito) {
  const M = MODELOS[fit.tipo];
  const xc = fit.xmin + (fit.xmax - fit.xmin) * 0.15, xl = fit.xmin + (fit.xmax - fit.xmin) * 0.85;
  const pc = deriv(fit.f, xc) * 100, pl = deriv(fit.f, xl) * 100;
  return `<p class="sec-stats">Curva ${esc(M.nombre)}${fit.auto ? ` <span class="muted">(elegida automáticamente: mejor ajuste penalizado por cantidad de parámetros, AICc)</span>` : ""}:
      <b>${esc(ecuacion(fit))}</b>${fit.n >= 3 ? ` · R² ${fmt(fit.r2)}` : ""} · ${fit.n} ON.</p>
    <p class="sec-stats muted">Forma ${esc(forma(fit))}. En el tramo corto (MD ≈ ${fmt(xc, 1)}) un año más de duration ${pc >= 0 ? "suma" : "resta"} ${fmt(Math.abs(pc), 0)} pb de TIR; en el largo (MD ≈ ${fmt(xl, 1)}), ${pl >= 0 ? "suma" : "resta"} ${fmt(Math.abs(pl), 0)} pb.${fit.n >= 3 && fit.r2 < 0.3 ? ` Con un R² tan bajo, la duration explica poco de las diferencias de TIR en ${ambito}.` : ""}</p>`;
}

// Escala "linda": límites y marcas cada 1, 2, 2,5 o 5 × 10^k.
export function nice(min, max, n = 5) {
  const span = (max - min) || Math.abs(max) || 1;
  const raw = span / n, mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
  const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(+v.toFixed(10));
  return { lo, hi, ticks };
}

// Muestras de la curva en el rango de duration de los puntos (no se extrapola).
export const muestras = (fit, n = 120) =>
  Array.from({ length: n + 1 }, (_, i) => { const x = fit.xmin + (fit.xmax - fit.xmin) * i / n; return [x, fit.f(x)]; });

/**
 * Scatter TIR vs Mod. Duration con curva de rendimientos.
 * pts: instrumentos (tir, modDuration, ticker, tickerD, nombre, calif)
 * opts.fit: curva principal (dorada, sólida) · opts.ref: curva de referencia
 *   (gris, punteada) · opts.rotular: "todos" | "extremos" (los 3 más arriba y
 *   los 3 más abajo de la curva)
 */
export function scatterRegresionSVG(pts, opts = {}) {
  const { fit = null, ref = null, rotular = "extremos", grupos = null, destacado = null } = opts;
  // grupos: { color: Map<grupo, color>, curvas: [{ grupo, color, fit }] } (vista "Todos"):
  // un color y una curva por sector o por calificación; cada punto trae su p._grupo
  // destacado: { modDuration, tir, label } punto extra (el portafolio como una sola ON), en rombo dorado
  const W = 1200, H = 440, pad = { l: 58, r: 24, t: 18, b: 46 };
  const xs = pts.map((p) => p.modDuration), ys = pts.map((p) => p.tir);
  if (destacado) { xs.push(destacado.modDuration); ys.push(destacado.tir); }
  const curvas = [fit, ref].filter(Boolean);
  // la curva de referencia (del sector) se muestra sólo en el rango de estos puntos
  const recorte = (c) => ({ ...c, xmin: Math.max(c.xmin, Math.min(...xs)), xmax: Math.min(c.xmax, Math.max(...xs)) });
  const mRef = ref ? muestras(recorte(ref)) : [], mFit = fit ? muestras(fit) : [];
  const mSec = (grupos?.curvas || []).map((c) => ({ ...c, m: muestras(c.fit, 80) }));
  const yCurvas = [...mRef, ...mFit, ...mSec.flatMap((c) => c.m)].map((m) => m[1]);
  const sx = nice(Math.max(0, Math.min(...xs) - 0.3), Math.max(...xs) + 0.3, 6);
  const sy = nice(Math.min(...ys, ...yCurvas) - 0.5, Math.max(...ys, ...yCurvas) + 0.5, 7);
  const X = (v) => pad.l + ((v - sx.lo) / (sx.hi - sx.lo)) * (W - pad.l - pad.r);
  const Y = (v) => pad.t + (1 - (v - sy.lo) / (sy.hi - sy.lo)) * (H - pad.t - pad.b);

  const grid = sy.ticks.map((v) =>
    `<line x1="${pad.l}" y1="${Y(v).toFixed(1)}" x2="${W - pad.r}" y2="${Y(v).toFixed(1)}" stroke="var(--border)" stroke-width="1"/>
     <text x="${pad.l - 8}" y="${(Y(v) + 4).toFixed(1)}" fill="var(--muted)" font-size="12" text-anchor="end">${fmt(v, 1)}%</text>`).join("");
  const xt = sx.ticks.map((v) =>
    `<text x="${X(v).toFixed(1)}" y="${H - 24}" fill="var(--muted)" font-size="12" text-anchor="middle">${fmt(v, sx.ticks.some((t) => t % 1) ? 1 : 0)}</text>`).join("");

  const path = (m, estilo) => (m.length
    ? `<path d="${m.map(([x, y], i) => `${i ? "L" : "M"}${X(x).toFixed(1)},${Y(y).toFixed(1)}`).join("")}" fill="none" ${estilo}/>` : "");
  const refSVG = path(mRef, `stroke="var(--muted)" stroke-width="2" stroke-dasharray="6 5"`);
  const fitSVG = grupos
    ? path(mFit, `stroke="var(--text)" stroke-width="2.5" stroke-dasharray="8 6" stroke-linejoin="round" class="sec-curva-total"`)
    : path(mFit, `stroke="var(--accent)" stroke-width="2" stroke-linejoin="round"`);
  const secSVG = mSec.map((c) => path(c.m, `stroke="${c.color}" stroke-width="2" stroke-linejoin="round" class="sec-curva" data-sector="${esc(c.grupo)}"`)).join("");

  const desvio = (p) => (fit ? (p.tir - fit.f(p.modDuration)) * 100 : null);   // en pb
  let rot = new Set();
  if (rotular === "todos") rot = new Set(pts.map((p) => p.ticker));
  else if (fit && pts.length > 6) {
    const ord = [...pts].sort((a, b) => desvio(b) - desvio(a));
    rot = new Set([...ord.slice(0, 3), ...ord.slice(-3)].map((p) => p.ticker));
  }

  // Rótulos: se prueba arriba-derecha, arriba-izquierda, abajo-derecha y
  // abajo-izquierda del punto; el primero que no pise otro rótulo ni un punto
  // ni se salga del área. Si ninguno entra, no se rotula (el dato sigue en el
  // tooltip y en la tabla). Ancho estimado: 8,2 px por carácter a 12 px (tickers en mayúsculas).
  const ocupado = pts.map((p) => ({ x: X(p.modDuration) - 6, y: Y(p.tir) - 6, w: 12, h: 12 }));
  const pisa = (r) => ocupado.some((o) => r.x < o.x + o.w && o.x < r.x + r.w && r.y < o.y + o.h && o.y < r.y + r.h);
  const ubicar = (p) => {
    const cx = X(p.modDuration), cy = Y(p.tir), txt = p.tickerD || p.ticker, w = txt.length * 8.2, h = 16;
    for (const [dx, dy, anchor] of [[9, -8, "start"], [-9, -8, "end"], [9, 17, "start"], [-9, 17, "end"]]) {
      const x0 = anchor === "start" ? cx + dx : cx + dx - w;
      const r = { x: x0, y: cy + dy - 12, w, h };
      if (r.x < pad.l || r.x + r.w > W - pad.r || r.y < pad.t || r.y + r.h > H - pad.b) continue;
      if (pisa(r)) continue;
      ocupado.push(r);
      return `<text x="${(cx + dx).toFixed(1)}" y="${(cy + dy).toFixed(1)}" fill="var(--text)" font-size="12" text-anchor="${anchor}"${grupos ? ` data-sector="${esc(p._grupo || "")}"` : ""}>${esc(txt)}</text>`;
    }
    return "";
  };
  // los extremos se rotulan primero (los más alejados de la curva ganan lugar)
  const ordenRot = [...pts].filter((p) => rot.has(p.ticker))
    .sort((a, b) => Math.abs(desvio(b) ?? 0) - Math.abs(desvio(a) ?? 0));
  const rotulos = ordenRot.map(ubicar).join("");

  const dots = pts.map((p) => {
    const cx = X(p.modDuration), cy = Y(p.tir), d = desvio(p);
    const tip = `${p.tickerD || p.ticker} — ${p.nombre}` + (grupos && p._grupo ? ` (${p._grupo})` : "") +
      `\nTIR ${fmt(p.tir)}% · Mod. Dur. ${fmt(p.modDuration)}` +
      (p.calif ? ` · ${p.calif}` : "") + (p._atipico ? " · atípica (no entra en la curva)" : "") +
      (d != null ? `\n${pb(d)} ${d >= 0 ? "sobre" : "bajo"} la curva` : "");
    const color = grupos ? (grupos.color.get(p._grupo) || "var(--muted)") : "var(--celeste)";
    return `<a href="#/bond/${esc(p.ticker)}" class="sec-dot"${grupos ? ` data-sector="${esc(p._grupo || "")}"` : ""}><title>${esc(tip)}</title>
      <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="12" fill="transparent"/>
      ${p._atipico
        ? `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="4.5" fill="var(--panel)" stroke="${color}" stroke-width="2" stroke-dasharray="2 2"/>`
        : `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="5" fill="${color}" stroke="var(--panel)" stroke-width="2"/>`}
    </a>`;
  }).join("") + rotulos;

  let dest = "";
  if (destacado) {
    const cx = X(destacado.modDuration), cy = Y(destacado.tir), s = 9;
    const izq = cx > W - pad.r - 160;
    dest = `<g class="port-dest"><title>${esc(destacado.label)}\nTIR ${fmt(destacado.tir)}% · Mod. Dur. ${fmt(destacado.modDuration)}</title>
      <path d="M${cx.toFixed(1)},${(cy - s).toFixed(1)} L${(cx + s).toFixed(1)},${cy.toFixed(1)} L${cx.toFixed(1)},${(cy + s).toFixed(1)} L${(cx - s).toFixed(1)},${cy.toFixed(1)} Z" fill="var(--accent)" stroke="var(--panel)" stroke-width="2"/>
      <text x="${(cx + (izq ? -s - 6 : s + 6)).toFixed(1)}" y="${(cy - 12).toFixed(1)}" fill="var(--accent)" font-size="13" font-weight="700" text-anchor="${izq ? "end" : "start"}">${esc(destacado.label)}</text></g>`;
  }

  return `<svg viewBox="0 0 ${W} ${H}" class="px-chart sec-chart" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="TIR contra Mod. Duration${fit ? ", con curva de rendimientos ajustada" : ""}">
    ${grid}${xt}${refSVG}${secSVG}${fitSVG}${dots}${dest}
    <text x="${pad.l}" y="12" fill="var(--muted-2)" font-size="11">TIR</text>
    <text x="${W - pad.r}" y="${H - 6}" fill="var(--muted-2)" font-size="11" text-anchor="end">Mod. Duration (años) →</text>
  </svg>`;
}

// Leyenda (texto en tinta de texto; el color sólo en la marca de al lado).
function leyendaHTML(items) {
  return `<div class="sec-legend">${items.map(([marca, txt]) => `<span>${marca}${txt}</span>`).join("")}</div>`;
}
const MK = {
  punto: `<svg width="14" height="14"><circle cx="7" cy="7" r="5" fill="var(--celeste)"/></svg>`,
  curva: `<svg width="22" height="10"><path d="M1,8 Q9,1 21,2" fill="none" stroke="var(--accent)" stroke-width="2"/></svg>`,
  ref: `<svg width="22" height="10"><path d="M1,8 Q9,1 21,2" fill="none" stroke="var(--muted)" stroke-width="2" stroke-dasharray="5 4"/></svg>`,
};

// ON hard-dollar del listado agrupadas por sector: { sector: {validos, fuera} }
function porSector(doc, items) {
  const out = {};
  for (const x of items) {
    if (x.grupo !== "on" || x.dolarLinked) continue;
    const s = sectorDe(doc, x);
    if (!s) continue;
    const g = (out[s.sector] ||= { validos: [], fuera: [] });
    const p = { ...x, _emisor: s.emisor, _emisorId: s.emisorId, _grupo: s.sector };
    (esValido(x) ? g.validos : g.fuera).push(p);
  }
  return out;
}

// Curva del sector de un emisor (para el panel del emisor), o null. Si el
// sector no tiene ON de OTROS emisores (Telecom es el único de
// Telecomunicaciones) no hay contra qué comparar: sería su propia curva.
export function curvaSector(doc, items, sector, emisorId) {
  const g = porSector(doc, items)[sector];
  if (!g) return null;
  const pts = separarAtipicos(g.validos).normales;   // la referencia del sector, sin atípicas
  if (pts.length < 3) return null;
  if (emisorId && !pts.some((p) => p._emisorId !== emisorId)) return null;
  return curva(pts, prefAjuste());
}

// Modelo elegido por el usuario (preferencia de este navegador; si el
// almacenamiento no anda, "auto").
const PREF_KEY = "clubfci.sectores.ajuste";
function prefAjuste() {
  try { const v = localStorage.getItem(PREF_KEY); return v && (v === "auto" || MODELOS[v]) ? v : "auto"; }
  catch { return "auto"; }
}
function guardarPref(v) { try { localStorage.setItem(PREF_KEY, v); } catch { /* sin storage: queda en la sesión */ } }
// Mostrar u ocultar las ON atípicas en el gráfico (por defecto, ocultas). La curva nunca las usa.
const ATIP_KEY = "clubfci.sectores.atipicos";
function verAtipicosPref() { try { return localStorage.getItem(ATIP_KEY) === "mostrar"; } catch { return false; } }
function guardarVerAtipicos(v) { try { localStorage.setItem(ATIP_KEY, v ? "mostrar" : "ocultar"); } catch { /* sin storage */ } }

/* ---------------- vista de curvas por grupo (#/sectores, #/calificaciones) ---------------- */
// La misma vista sirve para agrupar las ON por sector o por calificación: una
// pestaña por grupo más una de "Todos", scatter con curva, selector de modelo y
// tabla de desvíos. Lo que cambia entre una y otra va en `cfg` (ver renderCurvas).

// Leyenda de la vista "Todos": la curva de todas las ON y un botón por grupo
// (marca de color + nombre + cantidad). Pasar el mouse resalta el grupo;
// tocarlo lo deja fijo (y muestra su curva debajo); otro toque lo suelta.
function leyendaGruposHTML(curvasG, fit, cfg) {
  const total = fit ? `<span><svg width="24" height="10" aria-hidden="true"><path d="M1,5 H23" stroke="var(--text)" stroke-width="2.5" stroke-dasharray="6 4"/></svg>Curva de todas las ON (${esc(MODELOS[fit.tipo].nombre)})</span>` : "";
  const items = curvasG.filter((c) => c.n > 0).map((c) => `<button type="button" data-sector="${esc(c.grupo)}" aria-pressed="false"
      title="${c.fit ? `Resaltar ${esc(c.grupo)}` : `Menos de ${CFG.sectores.minCurvaSector} ON: sin curva propia`}">
      <svg width="24" height="12" aria-hidden="true">${c.fit ? `<path d="M1,9 Q10,2 23,3" fill="none" stroke="${c.color}" stroke-width="2"/>` : ""}<circle cx="12" cy="6" r="4.5" fill="${c.color}" stroke="var(--panel)" stroke-width="1.5"/></svg>
      ${esc(c.grupo)} <span class="muted">(${c.n}${c.fit ? "" : ", sin curva"})</span></button>`).join("");
  return `<div class="sec-legend">${total}</div>
    <div class="sec-legend sec-legend-sect" role="group" aria-label="${esc(cfg.grupoPlural)}: pasá el mouse o tocá uno para resaltarlo">${items}</div>
    <p class="sec-stats" id="sec-foco" hidden></p>`;
}

function wireFocoGrupo(card, curvasG, cfg) {
  const svg = card.querySelector(".sec-chart");
  const info = card.querySelector("#sec-foco");
  if (!svg) return;
  let fijo = null;
  const aplicar = (s) => {
    svg.classList.toggle("foco", !!s);
    svg.querySelectorAll("[data-sector]").forEach((el) => el.classList.toggle("on", el.dataset.sector === s));
    // el elemento resaltado va al frente (en SVG manda el orden del documento)
    if (s) svg.querySelectorAll(`[data-sector]`).forEach((el) => { if (el.dataset.sector === s) el.parentNode.appendChild(el); });
  };
  const mostrarInfo = (s) => {
    const c = curvasG.find((x) => x.grupo === s);
    if (!info) return;
    if (!c) { info.hidden = true; return; }
    info.hidden = false;
    const ver = `<a href="${cfg.ruta}/${cfg.slug(s)}">${esc(cfg.verGrupo)}</a>`;
    info.innerHTML = c.fit
      ? `<b>${esc(s)}</b> · curva ${esc(MODELOS[c.fit.tipo].nombre)}: ${esc(ecuacion(c.fit))}${c.n >= 3 ? ` · R² ${fmt(c.fit.r2)}` : ""} · ${c.n} ON (${ver})`
      : `<b>${esc(s)}</b>: ${c.n} ON, no alcanza para una curva propia (${ver})`;
  };
  card.querySelectorAll(".sec-legend-sect button").forEach((b) => {
    const s = b.dataset.sector;
    b.addEventListener("mouseenter", () => aplicar(s));
    b.addEventListener("mouseleave", () => aplicar(fijo));
    b.addEventListener("focus", () => aplicar(s));
    b.addEventListener("blur", () => aplicar(fijo));
    b.addEventListener("click", () => {
      fijo = fijo === s ? null : s;
      card.querySelectorAll(".sec-legend-sect button").forEach((x) => x.setAttribute("aria-pressed", String(x.dataset.sector === fijo)));
      aplicar(fijo);
      mostrarInfo(fijo);
    });
  });
}

// Resumen de la vista "Todos": por grupo, cantidad, TIR y duration promedio y
// desvío promedio contra la curva de todas las ON (a igual duration), que es
// la prima (o el descuento) del grupo neta del efecto plazo.
function resumenGruposHTML(fit, grupos, lista, cfg) {
  const filas = lista.map((s) => {
    const v = grupos[s].validos;
    if (!v.length) return "";
    const prom = (f) => v.reduce((a, p) => a + f(p), 0) / v.length;
    const dev = fit ? prom((p) => p.tir - fit.f(p.modDuration)) * 100 : null;
    return `<tr><td class="l"><a href="${cfg.ruta}/${cfg.slug(s)}">${esc(s)}</a></td><td>${v.length}</td>
      <td>${fmt(prom((p) => p.tir))}%</td><td>${fmt(prom((p) => p.modDuration))}</td>
      ${fit ? `<td class="sec-dev">${pb(dev)}</td>` : ""}</tr>`;
  }).join("");
  return `<div class="em-sub">Resumen por ${esc(cfg.grupoSingular)}</div>
    <div class="table-wrap"><table class="sec-table sec-resumen">
      <thead><tr><th class="l">${esc(cfg.grupoTitulo)}</th><th>ON</th><th>TIR prom.</th><th>Mod. Dur. prom.</th>${fit ? `<th title="Promedio de (TIR de la ON − TIR de la curva de todas las ON a su misma duration), en puntos básicos">Desvío prom. vs. curva total</th>` : ""}</tr></thead>
      <tbody>${filas}</tbody>
    </table></div>`;
}

/**
 * Vista de curvas por grupo. cfg:
 *   key          slug pedido en la URL (o null)
 *   grupos       { grupo: { validos, fuera } } (cada punto con _grupo, _emisor, _emisorId)
 *   lista        grupos en el orden de las pestañas
 *   color        Map<grupo, color> para la vista "Todos" (sin color: gris)
 *   todos        rótulo de la pestaña "Todos"
 *   ruta, slug   "#/sectores" y cómo se arma el slug de cada grupo
 *   titulo, intro, grupoSingular ("sector"), grupoPlural ("Sectores"),
 *   grupoTitulo (encabezado de la columna del resumen), verGrupo ("ver sector"),
 *   esteGrupo ("este sector"), etiquetaPuntos ("ON del sector"), vacio
 *   cols         columnas extra al final de la tabla: [[th, (p) => html]]
 *   resumen      true: tabla de resumen por grupo en la vista "Todos"
 *   pieTodos     html extra debajo de la tarjeta en la vista "Todos"
 *   inicioTodos  true: sin grupo en la URL se abre "Todos" (si no, el primer grupo)
 *   pie          html al pie de la vista (bloque "Cómo se calcula", ver metodologia.js)
 */
export function renderCurvas(app, cfg) {
  const { lista: gruposLista, todos: TODOS } = cfg;
  // Atípicas de cada grupo (separarAtipicos): quedan fuera de la curva y, salvo que se pida, del gráfico.
  // En "Todos" van las de cada grupo (no una detección aparte sobre el universo mezclado).
  const grupos = {};
  for (const s of gruposLista) {
    const sep = separarAtipicos(cfg.grupos[s].validos);
    grupos[s] = { validos: sep.normales, atipicos: sep.atipicos, fuera: cfg.grupos[s].fuera };
  }
  const todos = {
    validos: gruposLista.flatMap((s) => grupos[s].validos),
    atipicos: gruposLista.flatMap((s) => grupos[s].atipicos),
    fuera: gruposLista.flatMap((s) => grupos[s].fuera),
  };
  const lista = [TODOS, ...gruposLista];
  const sel = lista.find((s) => cfg.slug(s) === cfg.key) || (cfg.inicioTodos ? TODOS : gruposLista[0]) || TODOS;
  const g = sel === TODOS ? todos : grupos[sel];
  const pts = g.validos;
  const atip = g.atipicos.map((p) => ({ ...p, _atipico: true }));
  const enTodos = sel === TODOS;
  let verAt = verAtipicosPref();

  const pintar = (pref) => {
    const fit = pts.length >= 2 ? curva(pts, pref) : null;
    const enGrafico = verAt ? [...pts, ...atip] : pts;
    // "Todos": además de la curva de todas las ON, la de cada grupo (mismo
    // modelo elegido; si el grupo no alcanza, cae al automático).
    const curvasG = enTodos ? gruposLista.map((s) => {
      const v = grupos[s].validos;
      return { grupo: s, n: v.length, color: cfg.color.get(s) || "var(--muted)",
        fit: v.length >= CFG.sectores.minCurvaSector ? curva(v, pref) : null };
    }) : [];
    const optsG = enTodos ? { color: cfg.color, curvas: curvasG.filter((c) => c.fit) } : null;
    const conDesvio = [...pts, ...atip].map((p) => ({ ...p, _pred: fit ? fit.f(p.modDuration) : null }))
      .sort((a, b) => (fit ? (b.tir - b._pred) - (a.tir - a._pred) : b.tir - a.tir));
    const opciones = [["auto", "Automático"], ["log", "Logarítmica"], ["poli", "Polinómica"], ["ns", "Nelson-Siegel"]];
    const card = document.getElementById("sec-card");
    card.innerHTML = `
      <div class="sec-ajuste" role="group" aria-label="Modelo de la curva">
        <span class="muted">Curva:</span>
        ${opciones.map(([k, t]) => {
          const falta = k !== "auto" && pts.length < MODELOS[k].minN;
          return `<button data-aj="${k}" class="${k === pref ? "active" : ""}" ${falta ? `disabled title="Necesita al menos ${MODELOS[k].minN} ON"` : ""}>${t}</button>`;
        }).join("")}
        ${atip.length ? `<button data-atip class="sec-atip${verAt ? " active" : ""}" title="Las atípicas nunca entran en la curva; esto sólo las muestra en el gráfico (huecas)">${verAt ? "Ocultar" : "Mostrar"} atípicas (${atip.length})</button>` : ""}
      </div>
      ${pts.length >= 2 ? scatterRegresionSVG(enGrafico, { fit, rotular: enGrafico.length <= 8 ? "todos" : "extremos", grupos: optsG })
        : `<div class="empty muted" style="padding:40px 20px">${esc(cfg.vacio)}${pts.length === 1 ? ` Tiene una sola: <a href="#/bond/${esc(pts[0].ticker)}">${esc(pts[0].tickerD || pts[0].ticker)}</a> (TIR ${fmt(pts[0].tir)}%, Mod. Dur. ${fmt(pts[0].modDuration)}).` : ""}</div>`}
      ${enTodos ? leyendaGruposHTML(curvasG, fit, cfg)
        : leyendaHTML([[MK.punto, `${cfg.etiquetaPuntos} (${pts.length})`], ...(fit ? [[MK.curva, `Curva ${MODELOS[fit.tipo].nombre}`]] : [])])}
      ${fit ? statsHTML(fit, enTodos ? "todo el universo" : cfg.esteGrupo) : ""}
      ${fit && pref !== "auto" && fit.tipo !== pref ? `<p class="sec-nota muted">Con ${pts.length} ON no alcanza para la curva ${esc(MODELOS[pref].nombre)} (pide ${MODELOS[pref].minN}): se usa la automática.</p>` : ""}
      ${atip.length ? `<p class="sec-nota muted">Atípicas, fuera de la curva${verAt ? "" : " y del gráfico"} (${atip.length}): ${conDesvio.filter((p) => p._atipico).map((p) => `<a href="#/bond/${esc(p.ticker)}">${esc(p.tickerD || p.ticker)}</a> (TIR ${fmt(p.tir)}%${!enTodos && p._pred != null ? `, ${pb((p.tir - p._pred) * 100)} contra la curva` : enTodos && p._grupo ? `, ${esc(p._grupo)}` : ""})`).join(", ")} — se apartan de la curva${enTodos ? " de su grupo" : ""} más de ${fmt(ATIPICOS.pisoPp, 0)} puntos de TIR y más de ${fmt(ATIPICOS.k, 1)} veces la dispersión típica del grupo: casi siempre es un precio viejo o mal tomado, o un caso especial. Revisalas en la ficha.</p>` : ""}
      ${g.fuera.length ? `<p class="sec-nota muted">Fuera del gráfico y de la curva (${g.fuera.length}): ${g.fuera.map((p) => `<a href="#/bond/${esc(p.ticker)}">${esc(p.tickerD || p.ticker)}</a>`).join(", ")} — sin TIR o duration, con Mod. Duration menor a ${fmt(FILTRO.mdMin)} (a días de un pago o del vencimiento la TIR anualizada no es significativa) o con TIR fuera de ${FILTRO.tirMin}%…${FILTRO.tirMax}%.</p>` : ""}
      ${enTodos && cfg.pieTodos ? cfg.pieTodos : ""}`;
    card.querySelectorAll(".sec-ajuste button[data-aj]").forEach((b) => b.addEventListener("click", () => {
      guardarPref(b.dataset.aj);
      pintar(b.dataset.aj);
    }));
    card.querySelector(".sec-ajuste button[data-atip]")?.addEventListener("click", () => {
      verAt = !verAt;
      guardarVerAtipicos(verAt);
      pintar(pref);
    });
    if (enTodos) wireFocoGrupo(card, curvasG, cfg);
    const cols = cfg.cols || [];
    const conResumen = enTodos && cfg.resumen;
    document.getElementById("sec-tabla").innerHTML = (conResumen ? resumenGruposHTML(fit, grupos, gruposLista, cfg) : "") +
      (conDesvio.length ? `${conResumen ? `<div class="em-sub">Todas las ON</div>` : ""}<div class="table-wrap"><table class="sec-table">
      <thead><tr><th class="l">ON</th><th class="l">Emisor</th><th>TIR</th><th>Mod. Dur.</th>${fit ? `<th title="TIR que da la curva para esa duration">TIR curva</th><th title="TIR de la ON menos la TIR de la curva, en puntos básicos">Desvío</th>` : ""}${cols.map(([th]) => `<th class="l">${th}</th>`).join("")}</tr></thead>
      <tbody>${conDesvio.map((p) => `<tr>
          <td class="l"><a href="#/bond/${esc(p.ticker)}" title="${esc(p.nombre)}">${esc(p.tickerD || p.ticker)}</a></td>
          <td class="l">${p._emisorId ? `<a href="#/emisor/${encodeURIComponent(p._emisorId)}">${esc(p._emisor)}</a>` : esc(p._emisor)}</td>
          <td>${fmt(p.tir)}%</td><td>${fmt(p.modDuration)}</td>
          ${fit ? `<td>${fmt(p._pred)}%</td><td class="sec-dev">${pb((p.tir - p._pred) * 100)}${p._atipico ? ` <span class="muted" title="Atípica: no entra en la curva">· atípica</span>` : ""}</td>` : ""}
          ${cols.map(([, td]) => `<td class="l">${td(p)}</td>`).join("")}
        </tr>`).join("")}</tbody>
    </table></div>` : "");
  };

  app.innerHTML = `
    <div class="em-head"><div>
      <h1>${esc(cfg.titulo)}</h1>
      <p class="muted">${cfg.intro}</p>
    </div></div>
    <div class="grupo-tabs sec-tabs" id="sec-tabs">
      ${lista.map((s) => {
        const gg = s === TODOS ? todos : grupos[s], n = gg.validos.length + gg.atipicos.length;
        return `<a href="${cfg.ruta}/${cfg.slug(s)}" class="${s === sel ? "active" : ""}">${esc(s)}<span class="n">${n}</span></a>`;
      }).join("")}
    </div>
    <div class="card sec-card" id="sec-card"></div>
    <div id="sec-tabla"></div>
    ${cfg.pie || ""}`;
  pintar(prefAjuste());
}

/* ------------------------------ vista #/sectores --------------------------- */
const TODOS = "Todos los sectores";

// Colores de cada grupo en la vista "Todos" (puntos + curva del grupo).
// Paleta categórica de referencia de la skill dataviz, pasos para fondo oscuro,
// en su orden fijo: validada sobre --panel (#0f1d30) con validate_palette.js ->
// pasan los 5 checks (peor par adyacente ΔE 8,4 protan, 19,3 visión normal).
// En sectores el color sigue al SECTOR (orden de doc.sectores), nunca a su
// posición en una lista filtrada; del 9° sector en adelante, gris (sin color propio).
// Como 8 tonos juntos en un scatter no se separan todos contra todos, la
// identidad no depende sólo del color: leyenda con nombre, tooltip con el
// grupo y resaltado al pasar/tocar cada grupo en la leyenda.
// La curva de TODAS las ON va en --text punteada (no dorada: el dorado da
// ΔE 14,1 contra el amarillo del 4° color, bajo el piso de 15).
export const COLORES_SECTOR = ["#3987e5", "#d95926", "#199e70", "#c98500", "#d55181", "#008300", "#9085e9", "#e66767"];
// (el mínimo de ON para curva propia es CFG.sectores.minCurvaSector)

// Pie "Cómo se calcula" de Sectores y Calificaciones (misma mecánica de curvas).
export function pieCurvas(sec, primero) {
  return pieMetodo(sec, [
    primero,
    `Cada punto es una ON hard-dollar: TIR contra Mod. Duration al precio vivo. Quedan afuera las que no tienen TIR o duration, las de Mod. Duration menor a ${fmt(FILTRO.mdMin)} (a días de un pago) y las de TIR fuera de ${FILTRO.tirMin}%…${FILTRO.tirMax}%.`,
    "<b>Curva:</b> logarítmica (TIR = a + b·ln MD), polinómica de grado 2 o Nelson-Siegel, por mínimos cuadrados; “Automático” elige la de menor AICc (ajuste penalizado por cantidad de parámetros).",
    `<b>Desvío</b> = TIR de la ON − TIR de la curva a su misma duration, en puntos básicos. <b>Atípicas</b> (fuera de la curva): las que se apartan más de ${fmt(ATIPICOS.pisoPp, 0)} puntos de TIR y más de ${fmt(ATIPICOS.k, 1)} veces la dispersión robusta del grupo.`,
  ], `${F.data912} (precios), ${F.fix} y ${F.moodys} (notas), cronogramas de cada ON`);
}

export async function renderSectores(app, items, key) {
  app.innerHTML = `<div class="loader"><div class="spin"></div> Cargando sectores…</div>`;
  let doc;
  try { doc = await loadEmisores(); }
  catch (e) {
    app.innerHTML = `<div class="empty"><h3>No se pudieron cargar los sectores</h3><p class="muted">${esc(e.message)}</p></div>`;
    return;
  }
  const grupos = porSector(doc, items);
  const sectores = [...(doc.sectores || []), ...Object.keys(grupos).filter((s) => !(doc.sectores || []).includes(s))]
    .filter((s) => grupos[s]);
  renderCurvas(app, {
    key, grupos, lista: sectores, todos: TODOS,
    // color fijo por sector (orden de doc.sectores; ver COLORES_SECTOR)
    color: new Map(sectores.map((s, i) => [s, COLORES_SECTOR[i] || null]).filter(([, c]) => c)),
    ruta: "#/sectores", slug,
    titulo: "ON por sector",
    intro: "TIR contra Mod. Duration de las ON hard-dollar de cada sector, con su curva de rendimientos ajustada. Una ON por encima de la curva rinde más de lo que su duration sugiere para el sector (puede estar barata o tener más riesgo); por debajo, rinde menos. Tocá un punto para ir al bono.",
    grupoSingular: "sector", grupoPlural: "Sectores", grupoTitulo: "Sector", verGrupo: "ver sector",
    esteGrupo: "este sector", etiquetaPuntos: "ON del sector",
    vacio: "Este sector no tiene ON suficientes con TIR y duration válidas para graficar.",
    cols: [["Calif.", (p) => esc(p.calif || "—")]],
    pie: pieCurvas("sectores", "<b>Sector:</b> el del emisor de cada ON (clasificación propia del sitio)."),
  });
}

/* ------------------------------ panel del emisor --------------------------- */
// Bloque para el panel de un emisor: sus ON en el gráfico, con su propia curva
// y (si hay) la del sector punteada de referencia. "" si tiene menos de 2 ON
// graficables.
export function bloqueEmisorHTML(doc, items, e) {
  const propias = items.filter((i) => i.grupo === "on" && !i.dolarLinked && emisorDeInstrumento(doc, i) === e);
  const pts = propias.filter(esValido);
  if (pts.length < 2) return "";
  const fit = curva(pts, prefAjuste());
  const ref = e.sector_on ? curvaSector(doc, items, e.sector_on, e.id) : null;
  const fuera = propias.filter((p) => !esValido(p));
  const dif = ref ? pts.reduce((s, p) => s + (p.tir - ref.f(p.modDuration)), 0) / pts.length * 100 : null;
  return `<div class="em-sub">Sus ON: curva de rendimientos (TIR contra Mod. Duration)</div>
    <div class="sec-emisor">
      ${scatterRegresionSVG(pts, { fit, ref, rotular: "todos" })}
      ${leyendaHTML([[MK.punto, `ON de ${esc(e.nombre)} (${pts.length})`],
        ...(fit ? [[MK.curva, `Curva de sus ON (${MODELOS[fit.tipo].nombre})`]] : []),
        ...(ref ? [[MK.ref, `Curva del sector ${esc(e.sector_on)}`]] : [])])}
      ${fit ? statsHTML(fit, "sus ON") : ""}
      ${ref ? `<p class="sec-stats muted">Sus ON rinden en promedio ${fmt(Math.abs(dif), 0)} pb ${dif >= 0 ? "más" : "menos"} que la curva del sector para la misma duration (<a href="#/sectores/${slug(e.sector_on)}">ver sector</a>).</p>` : ""}
      ${fuera.length ? `<p class="sec-nota muted">No graficadas: ${fuera.map((p) => esc(p.tickerD || p.ticker)).join(", ")} (sin TIR o duration válidas, o a días de un pago/vencimiento).</p>` : ""}
    </div>`;
}
