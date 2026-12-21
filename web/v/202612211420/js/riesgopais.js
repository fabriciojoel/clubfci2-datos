// Pantalla "Riesgo País" (#/riesgo-pais): réplica propia y en vivo del riesgo país de J.P. Morgan
// (spread del subíndice Argentina del EMBI Global Diversified) con datos públicos. El cálculo está en
// riesgopais_calc.js (validado contra la serie oficial); acá se juntan los datos y se pinta.
//   - En vivo (cada 60 s mientras hay rueda): data912 /live/arg_bonds (precio en pesos de los Globales y
//     líneas C de AL30/GD30 para el CCL implícito) + curva del Tesoro de CNBC vía /api/ust (ust.js).
//   - Histórico (una vez por sesión): cierres diarios de data912 /historical/bonds, curva par diaria de
//     treasury.gov (/api/ust?tipo=hist) y la serie oficial de ArgentinaDatos. Da el gráfico oficial vs.
//     réplica y la calibración: sesgo de las últimas 20 ruedas y banda de ±2 desvíos (60 ruedas).
//   - Referencias: último cierre oficial (ArgentinaDatos) y el valor "en rueda" de Ámbito (no documentado).
// Colores: oficial en --celeste y réplica en --accent (dorado), el par ya validado de la curva soberana;
// los Globales con el rombo dorado de esa misma curva.

import { GLOBALES, EVENTOS, curvaCero, calcularReplica, cclImplicito, preciosGlobales, calibracion } from "@clubfci/js/riesgopais_calc.js";
import { precioData912 } from "@clubfci/js/market.js";
import { liquidacion } from "@clubfci/js/flujo.js";
import { loadInstruments } from "@clubfci/js/data.js";
import { nice } from "@clubfci/js/sectores.js";
import { pieMetodo, F } from "@clubfci/js/metodologia.js";

const D912 = "https://data912.com";
const AD = "https://api.argentinadatos.com/v1/finanzas/indices/riesgo-pais";
const AMBITO = "https://mercados.ambito.com//riesgopais/variacion";
// Fuente principal (desde el 20/11/2026): el JSON que calcula cada 15 min el repo público riesgo-pais
// (GitHub Actions, mismo motor) y publica en GitHub Pages. Si no responde o está viejo, la pantalla
// calcula todo en el navegador como antes.
// Réplica precalculada cada 15 min, en orden: la función propia de Netlify (riesgopais-cron → Blobs) y, de
// respaldo, el repo riesgo-pais de GitHub (Actions no corre a horario). Si las dos están viejas, se calcula acá.
const FUENTES_REMOTAS = [
  { nombre: "propia", vivo: "/api/riesgo-pais", intradia: "/api/riesgo-pais?intradia=1" },
  { nombre: "github", vivo: "https://fabriciojoel.github.io/riesgo-pais/data/riesgo_pais.json",
    intradia: "https://fabriciojoel.github.io/riesgo-pais/data/intradia.json" },
];
const REMOTO_VIEJO_MIN = 40;   // en rueda, más viejo que esto se descarta
const RUEDAS = 120;            // ruedas del gráfico histórico
const REFRESCO_MS = 60000;     // actualización en vivo
const HIST_TICKERS = [...GLOBALES, "AL30", "AL30C", "GD30C"];

const nf = (d) => new Intl.NumberFormat("es-AR", { minimumFractionDigits: d, maximumFractionDigits: d });
const fmt = (v, d = 0) => (v == null || !Number.isFinite(v) ? "—" : nf(d).format(v));
const signo = (v, d = 0) => (v == null || !Number.isFinite(v) ? "—" : (v > 0 ? "+" : v < 0 ? "−" : "±") + nf(d).format(Math.abs(v)));
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const ddmm = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : "");
const ddmmaa = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(2, 4)}` : "");
const isoLocal = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

async function json(url, opts) {
  const r = await fetch(url, opts);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

// Rueda de BYMA: lunes a viernes de 11 a 17 h, hora argentina (sin feriados).
function enRueda(ahora = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/Argentina/Buenos_Aires", weekday: "short", hour: "numeric", minute: "numeric", hour12: false })
    .formatToParts(ahora).map((x) => [x.type, x.value]));
  const min = (Number(p.hour) % 24) * 60 + Number(p.minute);
  return !["Sat", "Sun"].includes(p.weekday) && min >= 11 * 60 && min <= 17 * 60 + 5;
}

async function terminosGlobales() {
  const { items } = await loadInstruments();
  const out = {};
  for (const t of GLOBALES) {
    const it = items.find((x) => x.ticker === t);
    if (it) out[t] = it.generado;
  }
  return out;
}

async function cotizaciones() {
  const arr = await json(D912 + "/live/arg_bonds", { cache: "no-store" });
  const m = new Map();
  for (const x of Array.isArray(arr) ? arr : []) { const q = precioData912(x); if (q) m.set(x.symbol, q); }
  return m;
}

async function curvaVivo() {
  try {
    const v = await json("/api/ust?tipo=vivo", { cache: "no-store" });
    return { pts: v.pts, hora: v.hora, fuente: "CNBC, en vivo" };
  } catch {
    const h = await json(`/api/ust?tipo=hist&anio=${new Date().getFullYear()}`);
    const u = h[h.length - 1];
    return { pts: u.pts, hora: u.fecha, fuente: "Tesoro de EE.UU., cierre" };
  }
}

async function ambito() {
  try {
    const j = await json(AMBITO, { cache: "no-store" });
    const valor = Number(String(j.ultimo || "").replace(/\./g, "").replace(",", "."));
    const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(j.fecha || "");
    return valor > 0 ? { valor, fecha: m ? `${m[3]}-${m[2]}-${m[1]}` : null, variacion: j.variacion || null } : null;
  } catch { return null; }
}

async function oficialUltimo() {
  try { const j = await json(AD + "/ultimo", { cache: "no-store" }); return j.valor > 0 ? { valor: Number(j.valor), fecha: j.fecha } : null; }
  catch { return null; }
}

// JSON precalculado (o null si las dos fuentes fallan o están viejas). Gana el más nuevo de los que sirven.
async function leerRemoto() {
  const una = async (f) => {
    try {
      const sep = f.vivo.includes("?") ? "&" : "?";
      const d = await json(`${f.vivo}${sep}t=${Date.now()}`, { cache: "no-store", signal: AbortSignal.timeout(6000) });
      const edadMin = (Date.now() - Date.parse(d.generado)) / 60000;
      if (!d.vivo || !Array.isArray(d.historia) || (enRueda() && edadMin > REMOTO_VIEJO_MIN)) return null;
      return { ...d, fuente: f };
    } catch { return null; }
  };
  const ds = (await Promise.all(FUENTES_REMOTAS.map(una))).filter(Boolean);
  return ds.sort((a, b) => Date.parse(b.generado) - Date.parse(a.generado))[0] || null;
}

// Pasa el JSON remoto al mismo formato que calcularAhora() (pb y % → decimales donde corresponde).
function vDesdeRemoto(d) {
  const v = d.vivo;
  return {
    r: {
      rp: v.rp, rpVM: v.rpVM, durMedia: v.durMedia,
      bonos: v.bonos.map((b) => ({ tick: b.tick, sucio: b.sucio, residual: b.residual, tir: b.tir / 100, zspread: b.zspread / 1e4,
        dur: b.dur, peso: b.peso / 100, pesoEfectivo: b.pesoEfectivo / 100, aporte: b.aporte })),
    },
    ccl: v.ccl,
    curvaInfo: { fuente: v.ust.fuente },
    curva: { parEn: () => v.ust.ust10 / 100 },   // las tarjetas solo muestran el plazo de 10 años
    q: new Map(v.bonos.map((b) => [b.tick, { last: b.pesos, operado: b.tipo === "operado", tipo: b.tipo }])),
    cuando: new Date(v.hora),
    remoto: d.fuente ? d.fuente.nombre : "github",
  };
}

// Réplica del momento con los precios en vivo.
async function calcularAhora(terminos) {
  const [q, cu] = await Promise.all([cotizaciones(), curvaVivo()]);
  // Una sola punta (o puntas muy separadas) no es un precio: no se usa (mismo criterio que el listado).
  const px = (s) => { const x = q.get(s); return x && !x.soloPunta ? x.last : null; };
  const ccl = cclImplicito(px);
  if (!ccl) throw new Error("no hay CCL implícito (faltan AL30/AL30C y GD30/GD30C)");
  // Pesos en vivo → línea C (operado o punta compradora) × CCL → cierre anterior (preciosGlobales en riesgopais_calc.js).
  const { pesos, origen } = preciosGlobales(q, ccl.valor);
  for (const t of GLOBALES) if (pesos[t] > 0) q.set(t, { ...(q.get(t) || {}), last: pesos[t], tipo: origen[t], operado: origen[t] === "operado" });
  const faltan = GLOBALES.filter((t) => !(pesos[t] > 0));
  if (faltan.length) throw new Error(`sin ningún precio (ni en vivo, ni línea C, ni cierre anterior) de ${faltan.join(", ")}`);
  const curva = curvaCero(cu.pts.map(([t, y]) => [t, y / 100]));
  const liq = liquidacion(new Date());
  const r = calcularReplica({ terminos, pesos, ccl: ccl.valor, curva, liq });
  if (!r) throw new Error("no se pudo calcular algún Z-spread");
  return { r, ccl, curvaInfo: cu, curva, q, cuando: new Date() };
}

// Histórico: réplica de cada cierre de las últimas RUEDAS ruedas con dato oficial (una vez por sesión).
let _historia = null;
function historia(terminos) {
  if (_historia) return _historia;
  const anio = new Date().getFullYear();
  _historia = (async () => {
    const [oficial, ustAnt, ustAct, ...series] = await Promise.all([
      json(AD),
      json(`/api/ust?tipo=hist&anio=${anio - 1}`).catch(() => []),
      json(`/api/ust?tipo=hist&anio=${anio}`),
      ...HIST_TICKERS.map((t) => json(`${D912}/historical/bonds/${t}`).catch(() => [])),
    ]);
    const cierre = {};
    HIST_TICKERS.forEach((t, i) => { cierre[t] = new Map((series[i] || []).filter((x) => x.c > 0).map((x) => [x.date, x.c])); });
    const ust = [...ustAnt, ...ustAct];
    const curvaDel = (fecha) => {          // última curva publicada en o antes de esa fecha (feriados de EE.UU.)
      let lo = 0, hi = ust.length - 1, k = -1;
      while (lo <= hi) { const m = (lo + hi) >> 1; if (ust[m].fecha <= fecha) { k = m; lo = m + 1; } else hi = m - 1; }
      return k >= 0 ? ust[k] : null;
    };
    const fechas = oficial.filter((x) => x.valor > 0).slice(-(RUEDAS + 70));
    const serie = [];
    const cache = new Map();
    for (const { fecha, valor } of fechas) {
      const px = (s) => cierre[s].get(fecha) ?? null;
      const ccl = cclImplicito(px);
      const u = curvaDel(fecha);
      let replica = null;
      if (ccl && u) {
        try {
          if (!cache.has(u.fecha)) cache.set(u.fecha, curvaCero(u.pts.map(([t, y]) => [t, y / 100])));
          const [y, m, d] = fecha.split("-").map(Number);
          const r = calcularReplica({ terminos, pesos: Object.fromEntries(GLOBALES.map((t) => [t, px(t)])), ccl: ccl.valor, curva: cache.get(u.fecha), liq: liquidacion(new Date(y, m - 1, d)) });
          if (r) replica = r.rp;
        } catch { /* día sin datos completos: queda sin réplica */ }
      }
      serie.push({ fecha, oficial: Number(valor), replica });
    }
    const conReplica = serie.filter((x) => x.replica != null);
    return { serie: conReplica.slice(-RUEDAS), calib: calibracion(conReplica) };
  })();
  _historia.catch(() => { _historia = null; });   // si falló, se reintenta en la próxima visita
  return _historia;
}

/* ------------------------------- pintado ------------------------------- */

function kpisHTML(v, ofi, amb, cal) {
  const rp = v.r.rp, corr = cal ? rp - cal.sesgo : null;
  const dif = ofi ? rp - ofi.valor : null;
  const difTxt = dif == null ? "" : ` · la réplica está <b>${fmt(Math.abs(dif))} pb ${dif >= 0 ? "arriba" : "abajo"}</b>`;
  const ust10 = v.curva.parEn(10) * 100;
  return `
    <div class="kpi">
      <div class="k">Réplica en vivo</div>
      <div class="v">${fmt(rp)} <small>pb</small></div>
      <div class="rp-sub">${cal ? `Corregida por sesgo: <b>${fmt(corr)}</b> · banda ±${fmt(cal.banda)} pb` : "Calibrando con el histórico…"}</div>
    </div>
    <div class="kpi">
      <div class="k">Último cierre oficial</div>
      <div class="v">${ofi ? fmt(ofi.valor) : "—"} <small>pb</small></div>
      <div class="rp-sub">${ofi ? `J.P. Morgan, ${ddmmaa(ofi.fecha)}${difTxt}` : "Sin dato de ArgentinaDatos"}</div>
    </div>
    <div class="kpi">
      <div class="k">Ámbito, en rueda</div>
      <div class="v">${amb ? fmt(amb.valor) : "—"} <small>pb</small></div>
      <div class="rp-sub">${amb ? `${amb.fecha ? ddmmaa(amb.fecha) : ""}${amb.variacion ? ` · ${esc(amb.variacion)} en el día` : ""} · fuente no documentada` : "Sin dato de Ámbito"}</div>
    </div>
    <div class="kpi">
      <div class="k">Insumos</div>
      <div class="v sm-v">CCL ${fmt(v.ccl.valor, 1)}</div>
      <div class="rp-sub">Tesoro a 10 años <b>${fmt(ust10, 3)}%</b> (${esc(v.curvaInfo.fuente)})<br>1% de baja pareja en los Globales ≈ <b>+${fmt(100 / v.r.durMedia)} pb</b></div>
    </div>`;
}

function tablaHTML(v) {
  const fila = (b) => {
    const q = v.q.get(b.tick);
    const ast = q && !q.operado ? `<span class="muted" title="${esc(q.tipo)}">*</span>` : "";
    return `<tr data-ticker="${b.tick}">
      <td class="l"><b>${b.tick}</b></td>
      <td>${fmt(q?.last, 0)}${ast}</td>
      <td>${fmt(b.sucio, 2)}</td>
      <td>${fmt(b.sucio / b.residual * 100, 2)}</td>
      <td>${fmt(b.tir * 100, 2)}%</td>
      <td><b>${fmt(b.zspread * 1e4)}</b></td>
      <td>${fmt(b.dur, 2)}</td>
      <td>${fmt(b.peso * 100, 1)}%</td>
      <td>${fmt(b.pesoEfectivo * 100, 1)}%</td>
      <td>${fmt(b.aporte)}</td>
    </tr>`;
  };
  return `<div class="table-wrap"><table class="rp-tabla">
    <thead><tr>
      <th class="l">Bono</th><th title="Precio en pesos por 100 de VN original (BYMA vía data912)">Pesos</th>
      <th title="Precio en pesos ÷ CCL implícito, por 100 de VN original">Dólar cable</th>
      <th title="Precio en dólar cable por cada 100 de capital que queda (descontadas las amortizaciones)">Por 100 de residual</th>
      <th>TIR</th><th title="Spread sobre la curva cero del Tesoro de EE.UU., en pb">Z-spread</th>
      <th title="Duration de spread: cuánto cae el precio (%) si el spread sube 1 punto">Duration</th>
      <th title="Valor de mercado sobre el total de los 6 Globales">Peso VM</th>
      <th title="Valor de mercado × duration sobre el total: el peso con que entra en la réplica">Peso efectivo</th>
      <th title="Peso efectivo × Z-spread: la suma es la réplica">Aporte (pb)</th>
    </tr></thead>
    <tbody>${v.r.bonos.map(fila).join("")}</tbody>
    <tfoot><tr><td class="l">Réplica</td><td></td><td></td><td></td><td></td><td></td><td></td><td>100%</td><td>100%</td><td>${fmt(v.r.rp)}</td></tr></tfoot>
  </table></div>
  <p class="sec-nota muted">* Sin operaciones hoy: precio de punta media o cierre anterior (pasá el mouse). Tocá un bono para ver su ficha. Solo con valor de mercado como peso daría ${fmt(v.r.rpVM)} pb.</p>`;
}

const rombo = (cx, cy, r = 6) => { const d = r * 1.3; return `<path d="M${cx},${cy - d}L${cx + d},${cy}L${cx},${cy + d}L${cx - d},${cy}Z" fill="var(--accent)" stroke="var(--panel)" stroke-width="2"/>`; };

// Z-spread (Y) contra duration (X) de cada Global, con la réplica como referencia.
function curvaSVG(v) {
  const W = 1200, H = 380, pad = { l: 64, r: 24, t: 18, b: 46 };
  const bs = v.r.bonos;
  const zs = bs.map((b) => b.zspread * 1e4);
  const sx = nice(0, Math.max(...bs.map((b) => b.dur)) + 0.5, 6);
  const sy = nice(Math.min(...zs, v.r.rp) - 60, Math.max(...zs, v.r.rp) + 60, 5);
  const X = (x) => pad.l + (x - sx.lo) / (sx.hi - sx.lo) * (W - pad.l - pad.r);
  const Y = (y) => pad.t + (1 - (y - sy.lo) / (sy.hi - sy.lo)) * (H - pad.t - pad.b);
  const grid = sy.ticks.map((t) => `<line x1="${pad.l}" y1="${Y(t).toFixed(1)}" x2="${W - pad.r}" y2="${Y(t).toFixed(1)}" stroke="var(--border)" stroke-width="1"/>
    <text x="${pad.l - 8}" y="${(Y(t) + 4).toFixed(1)}" fill="var(--muted)" font-size="12" text-anchor="end">${fmt(t)}</text>`).join("");
  const xt = sx.ticks.map((t) => `<text x="${X(t).toFixed(1)}" y="${H - 24}" fill="var(--muted)" font-size="12" text-anchor="middle">${fmt(t, sx.ticks.some((k) => k % 1) ? 1 : 0)}</text>`).join("");
  const yRef = Y(v.r.rp);
  const ref = `<line x1="${pad.l}" y1="${yRef.toFixed(1)}" x2="${W - pad.r}" y2="${yRef.toFixed(1)}" stroke="var(--text)" stroke-width="1" stroke-dasharray="5 5" opacity=".55"/>
    <text x="${W - pad.r}" y="${(yRef - 7).toFixed(1)}" fill="var(--text)" font-size="12" text-anchor="end">Réplica ${fmt(v.r.rp)} pb</text>`;
  // rótulos sin pisarse (mismo criterio que la curva soberana): derecha/izquierda, arriba/abajo
  const ocupado = bs.map((b, i) => ({ x: X(b.dur) - 9, y: Y(zs[i]) - 9, w: 18, h: 18 }));
  ocupado.push({ x: W - pad.r - 150, y: yRef - 22, w: 150, h: 18 });
  const pisa = (r) => ocupado.some((o) => r.x < o.x + o.w && o.x < r.x + r.w && r.y < o.y + o.h && o.y < r.y + r.h);
  const rotulo = (b, i) => {
    const cx = X(b.dur), cy = Y(zs[i]), w = 40, h = 16;
    for (const [dx, dy, anchor] of [[12, -8, "start"], [-12, -8, "end"], [12, 18, "start"], [-12, 18, "end"]]) {
      const r = { x: anchor === "start" ? cx + dx : cx + dx - w, y: cy + dy - 12, w, h };
      if (r.x < pad.l || r.x + r.w > W - pad.r || r.y < pad.t || r.y + r.h > H - pad.b || pisa(r)) continue;
      ocupado.push(r);
      return `<text x="${(cx + dx).toFixed(1)}" y="${(cy + dy).toFixed(1)}" fill="var(--text)" font-size="12" text-anchor="${anchor}">${b.tick}</text>`;
    }
    return "";
  };
  const puntos = bs.map((b, i) => {
    const cx = +X(b.dur).toFixed(1), cy = +Y(zs[i]).toFixed(1);
    const tip = `${b.tick}: Z-spread ${fmt(zs[i])} pb · duration ${fmt(b.dur, 2)} · peso efectivo ${fmt(b.pesoEfectivo * 100, 1)}% · aporta ${fmt(b.aporte)} pb`;
    return `<a href="#/bond/${b.tick}" class="sec-dot"><title>${esc(tip)}</title><circle cx="${cx}" cy="${cy}" r="14" fill="transparent"/>${rombo(cx, cy)}</a>`;
  }).join("");
  return `<svg viewBox="0 0 ${W} ${H}" class="sec-chart" role="img" aria-label="Z-spread de cada bono Global según su duration, con la réplica del riesgo país como referencia">
    ${grid}${xt}${ref}${puntos}${bs.map(rotulo).join("")}
    <text x="${pad.l}" y="12" fill="var(--muted-2)" font-size="11">Z-spread (pb)</text>
    <text x="${W - pad.r}" y="${H - 6}" fill="var(--muted-2)" font-size="11" text-anchor="end">Duration de spread (años) →</text>
  </svg>`;
}

// Gráfico del día: fotos cada 15 min que guarda el repo riesgo-pais (data/intradia.json), de 11 a 17 h ART,
// con el último cierre oficial de referencia. Solo existe con la fuente remota (en local no hay fotos).
async function leerIntradia(f) {
  try { return await json(`${f.intradia}${f.intradia.includes("?") ? "&" : "?"}t=${Date.now()}`, { cache: "no-store", signal: AbortSignal.timeout(6000) }); }
  catch { return null; }
}
const minutoAR = (iso) => {
  const g = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/Argentina/Buenos_Aires", hour: "numeric", minute: "numeric", hour12: false })
    .formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return (Number(g.hour) % 24) * 60 + Number(g.minute);
};
const hhmm = (m) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
function intradiaHTML(it) {
  const pts = (it?.puntos || []).map((p) => ({ min: minutoAR(p.hora), rp: p.rp })).filter((p) => p.min >= 650 && p.min <= 1050 && Number.isFinite(p.rp));
  if (pts.length < 2) return `<p class="sec-nota muted">Todavía no hay fotos de la rueda: se guarda una cada 15 minutos entre las 11 y las 17 h.</p>`;
  const W = 1200, H = 300, pad = { l: 58, r: 70, t: 18, b: 34 }, ref = it.cierreAnterior?.valor;
  const ys = pts.map((p) => p.rp).concat(ref ? [ref] : []);
  const sy = nice(Math.min(...ys) - 10, Math.max(...ys) + 10, 5);
  const X = (m) => pad.l + (m - 660) / 360 * (W - pad.l - pad.r), Y = (y) => pad.t + (1 - (y - sy.lo) / (sy.hi - sy.lo)) * (H - pad.t - pad.b);
  const ult = pts[pts.length - 1];
  return `<svg viewBox="0 0 ${W} ${H}" class="sec-chart" role="img" aria-label="Réplica del riesgo país durante la rueda">
    ${sy.ticks.map((t) => `<line x1="${pad.l}" y1="${Y(t).toFixed(1)}" x2="${W - pad.r}" y2="${Y(t).toFixed(1)}" stroke="var(--border)" stroke-width="1"/><text x="${pad.l - 8}" y="${(Y(t) + 4).toFixed(1)}" fill="var(--muted)" font-size="12" text-anchor="end">${fmt(t)}</text>`).join("")}
    ${[11, 12, 13, 14, 15, 16, 17].map((h) => `<text x="${X(h * 60).toFixed(1)}" y="${H - 12}" fill="var(--muted)" font-size="12" text-anchor="middle">${h} h</text>`).join("")}
    ${ref ? `<line x1="${pad.l}" y1="${Y(ref).toFixed(1)}" x2="${W - pad.r}" y2="${Y(ref).toFixed(1)}" stroke="var(--celeste)" stroke-width="1.5" stroke-dasharray="5 5"/><text x="${W - pad.r}" y="${(Y(ref) + 16).toFixed(1)}" fill="var(--celeste)" font-size="12" text-anchor="end">Cierre oficial ${ddmmaa(it.cierreAnterior.fecha)}: ${fmt(ref)}</text>` : ""}
    <path d="${pts.map((p, i) => `${i ? "L" : "M"}${X(p.min).toFixed(1)},${Y(p.rp).toFixed(1)}`).join("")}" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linejoin="round"/>
    ${pts.map((p) => `<circle cx="${X(p.min).toFixed(1)}" cy="${Y(p.rp).toFixed(1)}" r="4" fill="var(--accent)" stroke="var(--panel)" stroke-width="2"><title>${hhmm(p.min)} h: ${fmt(p.rp)} pb</title></circle>`).join("")}
    <text x="${(X(ult.min) + 10).toFixed(1)}" y="${(Y(ult.rp) + 4).toFixed(1)}" fill="var(--text)" font-size="12">${fmt(ult.rp)}</text>
  </svg>
  <p class="sec-nota muted">Réplica sin corregir${it.fecha ? ` del ${ddmmaa(it.fecha)}` : ""}, una foto cada 15 minutos (GitHub puede demorar algunos minutos). La línea punteada es el último cierre oficial.</p>`;
}

// Oficial vs. réplica, una rueda por punto (eje X por rueda, como el resto de los gráficos del sitio).
function historiaSVG(serie) {
  const W = 1200, H = 340, pad = { l: 58, r: 16, t: 26, b: 34 };
  const n = serie.length;
  const vals = serie.flatMap((x) => [x.oficial, x.replica]);
  const sy = nice(Math.min(...vals) - 20, Math.max(...vals) + 20, 5);
  const X = (i) => pad.l + (n <= 1 ? 0 : i / (n - 1)) * (W - pad.l - pad.r);
  const Y = (y) => pad.t + (1 - (y - sy.lo) / (sy.hi - sy.lo)) * (H - pad.t - pad.b);
  const grid = sy.ticks.map((t) => `<line x1="${pad.l}" y1="${Y(t).toFixed(1)}" x2="${W - pad.r}" y2="${Y(t).toFixed(1)}" stroke="var(--border)" stroke-width="1"/>
    <text x="${pad.l - 8}" y="${(Y(t) + 4).toFixed(1)}" fill="var(--muted)" font-size="12" text-anchor="end">${fmt(t)}</text>`).join("");
  // eje X: primer día de cada mes
  const xt = serie.map((x, i) => (i === 0 || x.fecha.slice(5, 7) !== serie[i - 1].fecha.slice(5, 7)) && i < n - 8
    ? `<text x="${X(i).toFixed(1)}" y="${H - 12}" fill="var(--muted)" font-size="12" text-anchor="${i === 0 ? "start" : "middle"}">${["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"][Number(x.fecha.slice(5, 7)) - 1]}</text>` : "").join("");
  const eventos = EVENTOS.map((e) => {
    const i = serie.findIndex((x) => x.fecha >= e.fecha);
    if (i <= 0) return "";
    return `<line x1="${X(i).toFixed(1)}" y1="${pad.t - 8}" x2="${X(i).toFixed(1)}" y2="${H - pad.b}" stroke="var(--muted-2)" stroke-width="1"/>
      <text x="${(X(i) - 6).toFixed(1)}" y="${pad.t - 12}" fill="var(--muted)" font-size="11" text-anchor="end">${esc(e.texto)}</text>`;
  }).join("");
  const linea = (k, color) => `<path d="${serie.map((x, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(x[k]).toFixed(1)}`).join("")}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
  return `<svg viewBox="0 0 ${W} ${H}" class="sec-chart" role="img" aria-label="Riesgo país oficial y réplica, últimas ${n} ruedas">
    ${grid}${xt}${eventos}${linea("oficial", "var(--celeste)")}${linea("replica", "var(--accent)")}
  </svg>`;
}

// Cruz y globo del gráfico histórico (mismo estilo que los gráficos de la ficha: .crosshair/.chart-tip).
function conectarTooltip(rel, serie) {
  const cross = rel.querySelector(".crosshair"), tip = rel.querySelector(".chart-tip");
  const n = serie.length, W = 1200, padL = 58, padR = 16;
  const mover = (e) => {
    const r = rel.getBoundingClientRect();
    if (!r.width || n < 2) return;
    const vbX = ((e.clientX - r.left) / r.width) * W;
    const i = Math.max(0, Math.min(n - 1, Math.round(((vbX - padL) / (W - padL - padR)) * (n - 1))));
    const x = serie[i], px = ((padL + (i / (n - 1)) * (W - padL - padR)) / W) * r.width;
    cross.hidden = false;
    cross.style.left = px.toFixed(1) + "px";
    tip.innerHTML = `<div class="tt-date">${ddmmaa(x.fecha)}</div>
      <div class="tt-row"><span>Oficial</span><b>${fmt(x.oficial)}</b><span>Réplica</span><b>${fmt(x.replica)}</b></div>
      <div class="tt-row"><span>Diferencia</span><b>${signo(x.replica - x.oficial)} pb</b><span></span><b></b></div>`;
    tip.hidden = false;
    const tw = tip.offsetWidth;
    tip.style.left = (px + 14 + tw > r.width ? px - tw - 14 : px + 14) + "px";
  };
  const salir = () => { cross.hidden = true; tip.hidden = true; };
  rel.addEventListener("mousemove", mover);
  rel.addEventListener("mouseleave", salir);
}

function pie() {
  return pieMetodo("riesgopais", [
    "Es una <b>réplica propia</b> del riesgo país de J.P. Morgan (spread del subíndice Argentina del EMBI Global Diversified), no el dato oficial. J.P. Morgan publica un valor por día, al cierre.",
    "Entran solo los <b>seis Globales ley Nueva York</b> (GD29 a GD46): la metodología del EMBI no admite bonos de ley local, así que los Bonares no cuentan.",
    "Precio de cada Global en <b>dólar cable</b>: precio en pesos ÷ CCL implícito (promedio de AL30/AL30C y GD30/GD30C). Con el MEP la réplica se desvía cuando el CCL se separa del MEP.",
    "Si un Global <b>no tiene precio en pesos en vivo</b> (no operó y tiene una sola punta o puntas separadas más de un 5%), se usa su precio en <b>línea C</b> (el operado hoy o, si no operó, la punta compradora, que es la que usa J.P. Morgan) × CCL implícito; si tampoco hay un dato firme, su <b>cierre anterior</b> en pesos. En la tabla queda marcado con * (pasá el mouse para ver cuál se usó).",
    "<b>Z-spread</b> de cada bono: el spread fijo sobre la curva cero del Tesoro de EE.UU. que iguala el valor presente de sus flujos con el precio. La curva cero sale de la curva par del Tesoro por bootstrap.",
    "<b>Réplica</b> = promedio de los Z-spreads ponderado por valor de mercado × duration. <b>Corregida por sesgo</b> = réplica menos el error promedio de las últimas 20 ruedas; la banda es ±2 desvíos del error de las últimas 60.",
  ], `${F.data912} (precios), ${F.cnbc} y ${F.tesoro}, ${F.argdatos} (serie oficial), ${F.ambito} (valor en rueda), ${F.jpmEmbi}`);
}

/* --------------------------------- pantalla --------------------------------- */

let _timer = null;

export async function renderRiesgoPais(app) {
  clearInterval(_timer);
  app.innerHTML = `<div class="loader"><div class="spin"></div> Calculando el riesgo país…</div>`;
  // Los términos de los Globales solo hacen falta si hay que calcular en el navegador (sin JSON remoto).
  let _terminos = null;
  const terminos = async () => (_terminos ??= await terminosGlobales());

  app.innerHTML = `
    <div class="em-head"><div>
      <h1>Riesgo país en vivo</h1>
      <p class="muted">Réplica propia del riesgo país de J.P. Morgan (EMBI Global Diversified, Argentina) con precios públicos de los seis bonos Globales y la curva del Tesoro de EE.UU. Se actualiza sola durante la rueda. No es el dato oficial: J.P. Morgan publica uno por día, al cierre.</p>
    </div></div>
    <div class="kpis" id="rp-kpis"><div class="loader"><div class="spin"></div> Bajando precios…</div></div>
    <div class="rp-estado" id="rp-estado"></div>
    <div class="card sec-card" id="rp-dia-card">
      <div class="section-title" style="margin-top:0">Durante la rueda</div>
      <div id="rp-dia"><div class="loader"><div class="spin"></div> Bajando las fotos del día…</div></div>
    </div>
    <div class="section-title">Bono por bono</div>
    <div class="card sec-card" id="rp-tabla"></div>
    <div class="card sec-card">
      <div class="section-title" style="margin-top:0">Spread de cada Global</div>
      <div id="rp-curva"></div>
      <p class="sec-stats" id="rp-curva-nota"></p>
    </div>
    <div class="card sec-card">
      <div class="section-title" style="margin-top:0">Oficial vs. réplica, últimas ${RUEDAS} ruedas</div>
      <div id="rp-hist"><div class="loader"><div class="spin"></div> Recalculando cada cierre…</div></div>
    </div>
    ${pie()}`;

  const estado = { cal: null, ofi: null, amb: null, v: null, remoto: null };
  const pintarKpis = () => {
    const el = document.getElementById("rp-kpis");
    if (el && estado.v) el.innerHTML = kpisHTML(estado.v, estado.ofi, estado.amb, estado.cal);
  };

  const pintarVivo = async () => {
    const boton = document.getElementById("rp-actualizar");
    if (boton) boton.disabled = true;
    try {
      let v, ofi, amb;
      const d = await leerRemoto();
      if (d) {
        v = vDesdeRemoto(d); ofi = d.oficial; amb = d.ambito;
        estado.remoto = d;
        if (d.calibracion) estado.cal = d.calibracion;
      } else {
        [v, ofi, amb] = await Promise.all([calcularAhora(await terminos()), oficialUltimo(), ambito()]);
      }
      if (!document.getElementById("rp-kpis")) return;          // ya se fue de la pantalla
      Object.assign(estado, { v, ofi: ofi || estado.ofi, amb: amb || estado.amb });
      if (d) document.getElementById("rp-dia-card").hidden = false;   // pudo quedar oculta si la carga anterior fue local
      if (d) leerIntradia(d.fuente).then((it) => { const el = document.getElementById("rp-dia"); if (el) el.innerHTML = intradiaHTML(it); });
      else document.getElementById("rp-dia-card").hidden = true;   // sin la fuente remota no hay fotos del día
      pintarKpis();
      document.getElementById("rp-tabla").innerHTML = tablaHTML(v);
      document.querySelectorAll("#rp-tabla tbody tr").forEach((tr) => tr.addEventListener("click", () => { location.hash = `#/bond/${tr.dataset.ticker}`; }));
      document.getElementById("rp-curva").innerHTML = curvaSVG(v);
      const cortos = v.r.bonos.filter((b) => b.dur < 2), largos = v.r.bonos.filter((b) => b.dur >= 2);
      const prom = (xs) => xs.reduce((s, b) => s + b.zspread, 0) / xs.length * 1e4;
      const inv = cortos.length && largos.length ? prom(cortos) - prom(largos) : null;
      document.getElementById("rp-curva-nota").innerHTML = inv == null ? "" : inv > 0
        ? `Curva <b>invertida</b>: los cortos (${cortos.map((b) => b.tick).join(", ")}) pagan ${fmt(inv)} pb más que los largos. Es la forma típica de un mercado que duda de los pagos cercanos.`
        : `Curva con pendiente normal: los largos pagan ${fmt(-inv)} pb más que los cortos (${cortos.map((b) => b.tick).join(", ")}).`;
      const abierta = enRueda();
      document.getElementById("rp-estado").innerHTML = `
        <span><i class="rp-dot ${abierta ? "on" : ""}"></i>${abierta ? "Rueda abierta" : "Rueda cerrada: precios del último cierre"}</span>
        <span>Calculado a las ${v.cuando.toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", hour12: false })} ${v.remoto
          ? (v.remoto === "propia" ? "(servidor del sitio, cada 15 min)"
            : `(<a href="https://fabriciojoel.github.io/riesgo-pais/" target="_blank" rel="noopener">riesgo-pais en GitHub</a>, de respaldo)`)
          : "(en este navegador)"}</span>
        <span>CCL implícito: ${v.ccl.pares.map((p) => `${p.par} ${fmt(p.valor, 1)}`).join(" · ")}</span>
        <button class="btn ghost sm" id="rp-actualizar" type="button">Actualizar</button>`;
      document.getElementById("rp-actualizar").addEventListener("click", pintarVivo);
    } catch (e) {
      const el = document.getElementById("rp-kpis");
      if (el && !estado.v) el.innerHTML = `<div class="empty"><h3>No se pudo calcular la réplica</h3><p class="muted">${esc(e.message)}. Probá de nuevo en un rato.</p></div>`;
      const st = document.getElementById("rp-estado");
      if (st && estado.v) st.insertAdjacentHTML("beforeend", `<span class="muted">· la última actualización falló (${esc(e.message)})</span>`);
    } finally {
      const b = document.getElementById("rp-actualizar");
      if (b) b.disabled = false;
    }
  };

  await pintarVivo();

  const pedirHistoria = estado.remoto
    ? Promise.resolve({ serie: estado.remoto.historia.filter((x) => x.replica != null).slice(-RUEDAS), calib: estado.remoto.calibracion })
    : terminos().then(historia);
  pedirHistoria.then((h) => {
    const el = document.getElementById("rp-hist");
    if (!el) return;
    estado.cal = h.calib;
    pintarKpis();
    if (h.serie.length < 2) { el.innerHTML = `<p class="muted">Sin histórico suficiente.</p>`; return; }
    const c = h.calib;
    el.innerHTML = `
      <div class="chart-rel">${historiaSVG(h.serie)}<div class="crosshair" hidden></div><div class="chart-tip" hidden></div></div>
      <div class="sec-legend"><span><i class="rp-key" style="background:var(--celeste)"></i>Oficial (J.P. Morgan, vía ArgentinaDatos)</span><span><i class="rp-key" style="background:var(--accent)"></i>Réplica al cierre</span></div>
      ${c ? `<p class="sec-stats">Últimas ${c.n} ruedas: la réplica quedó en promedio <b>${signo(c.sesgo)} pb</b> del oficial (sesgo que se resta en vivo), con un error típico de ${fmt(c.tipico)} pb. Banda de ±${fmt(c.banda)} pb = 2 desvíos del error de las últimas 60.</p>` : ""}`;
    conectarTooltip(el.querySelector(".chart-rel"), h.serie);
  }).catch((e) => {
    const el = document.getElementById("rp-hist");
    if (el) el.innerHTML = `<p class="muted">No se pudo armar el histórico (${esc(e.message)}). La réplica en vivo sigue andando.</p>`;
  });

  _timer = setInterval(() => {
    if (!location.hash.startsWith("#/riesgo-pais")) { clearInterval(_timer); return; }
    if (document.visibilityState === "visible" && enRueda()) pintarVivo();
  }, REFRESCO_MS);
}
