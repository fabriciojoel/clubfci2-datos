// Sección FCI (#/fci y #/fci/<id>): listado de los fondos comunes de inversión de Renta Fija y
// Renta Mixta con la cartera semanal que publica la CNV, y ficha de cada fondo con la tenencia
// completa. Los datos los genera el repo fabriciojoel/fci-tenencias (GitHub Actions, quincenal)
// y se leen por raw.githubusercontent.com (tiene CORS): data/fondos.json (índice) y
// data/fondo/<id>.json (detalle). Si no hay datos, la sección lo avisa y el resto del sitio sigue.
import { pieMetodo, F } from "@clubfci/js/metodologia.js";
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const nf = (d) => new Intl.NumberFormat("es-AR", { minimumFractionDigits: d, maximumFractionDigits: d });
const fmt = (v, d = 2) => (v == null || Number.isNaN(v) ? "—" : nf(d).format(v));
const fmtInt = (v) => (v == null ? "—" : new Intl.NumberFormat("es-AR").format(Math.round(v)));
const fmtFecha = (iso) => (iso ? iso.split("-").reverse().join("/") : "—");

const BASE = (() => {   // para probar con datos locales: localStorage["fci-base"] = "/maquetas/fci-data"
  try { const o = localStorage.getItem("fci-base"); if (o) return o; } catch (e) { /* sin storage */ }
  return "https://raw.githubusercontent.com/fabriciojoel/fci-tenencias/main/data";
})();

let _idx = null;
const _det = {};
async function getJson(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error("HTTP " + r.status);
  return r.json();
}
function loadIndice() {
  if (!_idx) _idx = getJson(`${BASE}/fondos.json`).catch((e) => { _idx = null; throw e; });
  return _idx;
}
function loadFondo(id) {
  if (!_det[id]) _det[id] = getJson(`${BASE}/fondo/${id}.json`).catch((e) => { delete _det[id]; throw e; });
  return _det[id];
}

const monedaCorta = (m) => {
  const s = (m || "").toLowerCase();
  if (s.includes("billete")) return "USD billete";
  if (s.includes("dolar")) return "USD";
  if (s.includes("peso")) return "ARS";
  return m || "—";
};

// valor de cada columna para ordenar / filtrar
const COLS = [
  { k: "n", t: "Fondo", l: true, v: (f) => f.n.toLowerCase() },
  { k: "g", t: "Administradora", l: true, v: (f) => f.g.toLowerCase() },
  { k: "c", t: "Tipo", l: true, v: (f) => f.c },
  { k: "m", t: "Moneda", l: true, v: (f) => monedaCorta(f.m) },
  { k: "r", t: "Región", l: true, v: (f) => f.r },
  { k: "h", t: "Horizonte", l: true, v: (f) => f.h },
  { k: "pu", t: "Patrimonio (USD)", v: (f) => f.pu ?? -1 },
  { k: "on", t: "% en ON", v: (f) => f.on },
  { k: "np", t: "Posiciones", v: (f) => f.np },
  { k: "f", t: "Cartera al", v: (f) => f.f || "" },
];

const st = { q: "", c: "", m: "", r: "", g: "", sort: "pu", dir: -1 };

function selectHTML(id, label, valores, actual) {
  return `<select class="sel" id="${id}"><option value="">${esc(label)}</option>${valores
    .map((v) => `<option value="${esc(v)}"${v === actual ? " selected" : ""}>${esc(v)}</option>`).join("")}</select>`;
}

function filtrar(fondos) {
  const q = st.q.trim().toLowerCase();
  let xs = fondos.filter((f) =>
    (!q || f.n.toLowerCase().includes(q) || f.g.toLowerCase().includes(q)) &&
    (!st.c || f.c === st.c) && (!st.m || monedaCorta(f.m) === st.m) &&
    (!st.r || f.r === st.r) && (!st.g || f.g === st.g));
  const col = COLS.find((c) => c.k === st.sort) || COLS[6];
  xs = xs.slice().sort((a, b) => {
    const x = col.v(a), y = col.v(b);
    return (x < y ? -1 : x > y ? 1 : 0) * st.dir;
  });
  return xs;
}

export async function renderFci(app, id) {
  if (id === "ranking") return renderRanking(app);
  if (id) return renderFicha(app, id);
  app.innerHTML = `<div class="loader"><div class="spin"></div> Cargando fondos…</div>`;
  let doc;
  try { doc = await loadIndice(); }
  catch (e) {
    app.innerHTML = `<div class="empty"><h3>No pude cargar los fondos</h3><p class="muted">${esc(e.message)} · fuente: github.com/fabriciojoel/fci-tenencias</p></div>`;
    return;
  }
  const F = doc.fondos;
  const uniq = (k, fn = (x) => x) => [...new Set(F.map((f) => fn(f[k])).filter(Boolean))].sort((a, b) => a.localeCompare(b, "es"));
  const fechaMax = F.reduce((m, f) => (f.f && f.f > m ? f.f : m), "");

  app.innerHTML = `
    <div class="em-head">
      <div>
        <p class="fci-nav"><b>Fondos</b> · <a href="#/fci/ranking">Ranking de rendimientos</a></p>
        <h1>Fondos comunes de inversión</h1>
        <p class="muted">${fmtInt(F.length)} fondos (renta fija, renta mixta y los de otros tipos que tienen ON; sin money market) con la última cartera semanal presentada ante la CNV (la más reciente es del ${fmtFecha(fechaMax)}). Tocá un fondo para ver su composición y la tenencia completa, activo por activo.</p>
      </div>
    </div>
    <div class="toolbar">
      <div class="search">🔎<input id="fci-q" placeholder="Buscar fondo o administradora…" value="${esc(st.q)}"></div>
      ${selectHTML("fci-c", "Todos los tipos", uniq("c"), st.c)}
      ${selectHTML("fci-m", "Todas las monedas", uniq("m", monedaCorta), st.m)}
      ${selectHTML("fci-r", "Todas las regiones", uniq("r"), st.r)}
      ${selectHTML("fci-g", "Todas las administradoras", uniq("g"), st.g)}
    </div>
    <div class="muted fci-cnt" id="fci-cnt"></div>
    <div class="card table-wrap" id="fci-tbl"></div>
    <p class="em-foot muted">Fuente: CNV, composición semanal de cartera de cada fondo (cnv.gov.ar), actualizada cada 15 días. El patrimonio en pesos se convierte a dólares con el MEP de la fecha de la cartera. La CNV no publica un benchmark por fondo: el "horizonte" y la región son los que declara cada fondo. Información con fines educativos, no es una recomendación.</p>
    ${pieFci()}`;

  const pintar = () => {
    const xs = filtrar(F);
    document.getElementById("fci-cnt").textContent = `${fmtInt(xs.length)} de ${fmtInt(F.length)} fondos`;
    const th = (c) => `<th class="${c.l ? "l" : ""}" data-k="${c.k}">${esc(c.t)}${st.sort === c.k ? ` <span class="arrow">${st.dir > 0 ? "▲" : "▼"}</span>` : ""}</th>`;
    document.getElementById("fci-tbl").innerHTML = `<table class="fci-t">
      <thead><tr>${COLS.map(th).join("")}</tr></thead>
      <tbody>${xs.slice(0, 600).map((f) => `<tr class="fci-row" data-id="${f.i}">
        <td class="l"><a href="#/fci/${f.i}"><b>${esc(f.n)}</b></a>${f.ok ? "" : ` <span class="fci-warn" title="La cartera publicada no suma 100%">⚠</span>`}</td>
        <td class="l">${esc(f.g)}</td><td class="l">${esc(f.c)}</td><td class="l">${esc(monedaCorta(f.m))}</td>
        <td class="l">${esc(f.r || "—")}</td><td class="l">${esc(f.h || "—")}</td>
        <td>${f.pu == null ? "—" : fmtInt(f.pu)}</td><td>${f.on ? fmt(f.on, 1) + "%" : "—"}</td>
        <td>${f.np}</td><td>${fmtFecha(f.f)}</td></tr>`).join("")}</tbody></table>
      ${xs.length > 600 ? `<p class="muted" style="padding:10px 14px">Mostrando los primeros 600: afiná la búsqueda o los filtros.</p>` : ""}`;
    document.querySelectorAll("#fci-tbl th").forEach((h) => h.addEventListener("click", () => {
      const k = h.dataset.k;
      if (st.sort === k) st.dir = -st.dir; else { st.sort = k; st.dir = COLS.find((c) => c.k === k).l ? 1 : -1; }
      pintar();
    }));
    document.querySelectorAll("#fci-tbl tr.fci-row").forEach((r) => r.addEventListener("click", (ev) => {
      if (!ev.target.closest("a")) location.hash = `#/fci/${r.dataset.id}`;
    }));
  };
  document.getElementById("fci-q").addEventListener("input", (e) => { st.q = e.target.value; pintar(); });
  for (const [id2, k] of [["fci-c", "c"], ["fci-m", "m"], ["fci-r", "r"], ["fci-g", "g"]]) {
    document.getElementById(id2).addEventListener("change", (e) => { st[k] = e.target.value; pintar(); });
  }
  pintar();
}

/* ------------------------- ranking de rendimientos -------------------------- */
// Cuotapartes diarias de api.argentinadatos.com (CAFCI; tiene CORS). Se bajan solo al abrir la
// pestaña: el último cierre y 4 fechas de referencia (rueda anterior, 1 mes, 1 año y 31/12 del año
// anterior), unos 350 KB cada una. Rendimiento = VCP final / VCP de la fecha base - 1.
const AD = "https://api.argentinadatos.com/v1/finanzas/fci";
const CATS = [["rentaFija", "Renta fija"], ["rentaMixta", "Renta mixta"], ["rentaVariable", "Renta variable"], ["mercadoDinero", "Money market"], ["otros", "Otros"]];
const _rank = {};

const isoUTC = (d) => d.toISOString().slice(0, 10);
const aUTC = (iso) => new Date(iso + "T00:00:00Z");
function restarMes(iso, meses, anios) {   // mismo día calendario; si no existe (31 -> 30/28) cae al último del mes
  const d = aUTC(iso), dia = d.getUTCDate();
  const r = new Date(Date.UTC(d.getUTCFullYear() - anios, d.getUTCMonth() - meses, 1));
  const ult = new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + 1, 0)).getUTCDate();
  r.setUTCDate(Math.min(dia, ult));
  return isoUTC(r);
}
// la API devuelve 404 los fines de semana y feriados, y en días sueltos trae solo unas decenas de
// fondos (el histórico reciente tiene huecos): se busca la fecha más cercana al objetivo (antes o
// después, sin llegar al cierre) que tenga al menos minN fondos
async function cierreCerca(cat, iso, minN, tope, maxDias = 15) {
  const base = aUTC(iso).getTime();
  for (let i = 0; i <= maxDias * 2; i++) {
        const f = isoUTC(new Date(base + (i % 2 ? -(i + 1) / 2 : i / 2) * 86400000));   // 0, -1, +1, -2, +2 ...
    if (f >= tope) continue;
    try {
      const r = await fetch(`${AD}/${cat}/${f.replace(/-/g, "/")}`);
      if (r.ok) { const arr = await r.json(); if (Array.isArray(arr) && arr.length >= minN) return { fecha: f, arr }; }
    } catch (e) { /* red: se prueba la fecha siguiente */ }
  }
  return null;
}
const mapaVcp = (arr, fecha) => {
  const m = new Map();
  for (const x of arr) if (x.fondo && x.vcp > 0 && (!fecha || x.fecha === fecha)) m.set(x.fondo, x);
  return m;
};
async function cargarRanking(cat) {
  if (_rank[cat]) return _rank[cat];
  _rank[cat] = (async () => {
    const r = await fetch(`${AD}/${cat}/ultimo`);
    if (!r.ok) throw new Error("HTTP " + r.status);
    const ult = await r.json();
    const D = ult.map((x) => x.fecha).filter(Boolean).reduce((m, f) => (f > m ? f : m), "");
    const fin = mapaVcp(ult, D);
    const minN = Math.max(1, Math.floor(fin.size * 0.5));
    // el día: "penultimo" es la cuotaparte anterior de cada fondo (el histórico por fecha casi no tiene la rueda previa)
    const penRes = await fetch(`${AD}/${cat}/penultimo`);
    const pen = penRes.ok ? await penRes.json() : [];
    const fPen = pen.map((x) => x.fecha).filter((f) => f && f < D).reduce((m, f) => (f > m ? f : m), "");
    const [bm, ba, by] = await Promise.all([
      cierreCerca(cat, restarMes(D, 1, 0), minN, D), cierreCerca(cat, restarMes(D, 0, 1), minN, D),
      cierreCerca(cat, (+D.slice(0, 4) - 1) + "-12-31", minN, D),
    ]);
    const base = { d: fPen ? { fecha: fPen, arr: pen } : null, m: bm, a: ba, y: by };
    const mapas = {};
    for (const k of Object.keys(base)) mapas[k] = base[k] ? mapaVcp(base[k].arr, base[k].fecha) : null;
    const filas = [];
    for (const [nombre, x] of fin) {
      const f = { n: nombre, h: x.horizonte || "", p: x.patrimonio || 0, usd: /d[oó]lar|usd|u\$s/i.test(nombre) };
      for (const k of Object.keys(base)) {
        const b = mapas[k]?.get(nombre);
        f[k] = b && b.fecha < D ? (x.vcp / b.vcp - 1) * 100 : null;
      }
      filas.push(f);
    }
    return { D, filas, sinDato: ult.length - fin.size, bases: Object.fromEntries(Object.entries(base).map(([k, v]) => [k, v ? v.fecha : null])) };
  })().catch((e) => { delete _rank[cat]; throw e; });
  return _rank[cat];
}

const rk = { cat: "rentaFija", sort: "m", dir: -1, f: {}, chicos: false };   // f: filtro por columna (texto, valor exacto o {min,max})
const fmtPct = (v) => (v == null ? "—" : `<span class="${v >= 0 ? "pos" : "neg"}">${v > 0 ? "+" : ""}${fmt(v, 2)}%</span>`);
const RCOLS = [
  { k: "n", t: "Fondo", l: true, tipo: "txt" },
  { k: "mon", t: "Moneda", l: true, tipo: "sel" },
  { k: "h", t: "Horizonte", l: true, tipo: "sel" },
  { k: "p", t: "Patrimonio (M)", tipo: "num", esc: 1e6 },
  { k: "d", t: "Diario", tipo: "num", pct: 1 }, { k: "m", t: "Mensual", tipo: "num", pct: 1 },
  { k: "a", t: "Anual", tipo: "num", pct: 1 }, { k: "y", t: "YTD", tipo: "num", pct: 1 },
];
// el ranking viene de CAFCI (una fila por clase) y el índice de la CNV es por fondo: se cruzan por
// nombre sin acentos ni la parte "- Clase X"
const normNombre = (x) => x.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const baseNombre = (x) => normNombre(x.split(/\s+-\s+clase|\s+clase\s/i)[0]);
const numIn = (s) => { const v = parseFloat(String(s).replace(",", ".")); return Number.isNaN(v) ? null : v; };

async function renderRanking(app) {
  app.innerHTML = `
    <div class="em-head"><div>
      <p class="fci-nav"><a href="#/fci">Fondos</a> · <b>Ranking de rendimientos</b></p>
      <h1>Ranking de rendimientos</h1>
      <p class="muted">Variación de la cuotaparte de cada fondo (clase) en el día, el último mes, el último año y lo que va del año. Tocá el título de una columna para ordenar (de nuevo para invertir) y usá los filtros de abajo del título. Conviene comparar dentro de la misma moneda.</p>
    </div></div>
    <div class="toolbar">
      <div class="seg" id="rk-cat">${CATS.map(([k, t]) => `<button data-k="${k}" class="${k === rk.cat ? "active" : ""}">${t}</button>`).join("")}</div>
      <label class="muted" style="font-size:12.5px"><input type="checkbox" id="rk-chicos"> incluir fondos chicos (patrimonio menor a 100 M en pesos o 0,1 M en dólares: suelen tener cuotapartes con datos erróneos)</label>
      <button class="btn" id="rk-limpiar">Limpiar filtros</button>
    </div>
    <div class="muted fci-cnt" id="rk-cnt"></div>
    <div class="card table-wrap" id="rk-tbl"><div class="loader"><div class="spin"></div> Bajando cuotapartes…</div></div>
    <p class="em-foot muted" id="rk-foot"></p>
    ${pieFci()}`;

  let doc = null;
  let idCnv = new Map();
  loadIndice().then((ix) => { idCnv = new Map(ix.fondos.map((f) => [normNombre(f.n), f.i])); if (doc) pintar(); }).catch(() => {});
  const valor = (f, k) => (k === "mon" ? (f.usd ? "USD" : "ARS") : f[k]);
  const filtradas = () => {
    const F = rk.f;
    return doc.filas.filter((f) => {
      if (!rk.chicos && f.p < (f.usd ? 1e5 : 1e8)) return false;
      for (const c of RCOLS) {
        const x = F[c.k];
        if (x == null || x === "" || (typeof x === "object" && x.min == null && x.max == null)) continue;
        const v = valor(f, c.k);
        if (c.tipo === "txt") { if (!String(v).toLowerCase().includes(String(x).trim().toLowerCase())) return false; }
        else if (c.tipo === "sel") { if (v !== x) return false; }
        else {
          if (v == null) return false;
          const w = c.esc ? v / c.esc : v;
          if ((x.min != null && w < x.min) || (x.max != null && w > x.max)) return false;
        }
      }
      return true;
    });
  };
  const ordenar = (xs) => {
    const c = RCOLS.find((q) => q.k === rk.sort);
    return xs.slice().sort((a, b) => {
      const x = valor(a, rk.sort), y = valor(b, rk.sort);
      if (x == null || y == null) return x == null && y == null ? 0 : x == null ? 1 : -1;   // sin dato siempre al final
      const r = c.tipo === "num" ? x - y : String(x).localeCompare(String(y), "es");
      return r * rk.dir;
    });
  };
  const celdaFiltro = (c) => {
    const x = rk.f[c.k];
    if (c.tipo === "txt") return `<input class="rk-f" data-k="${c.k}" placeholder="Buscar…" value="${esc(x || "")}">`;
    if (c.tipo === "sel") {
      const vals = [...new Set(doc.filas.map((f) => valor(f, c.k)).filter(Boolean))].sort((a, b) => a.localeCompare(b, "es"));
      return `<select class="rk-f" data-k="${c.k}"><option value="">Todos</option>${vals.map((v) => `<option${v === x ? " selected" : ""}>${esc(v)}</option>`).join("")}</select>`;
    }
    const u = c.pct ? "%" : "";
    return `<span class="rk-mm"><input class="rk-f" data-k="${c.k}" data-m="min" placeholder="mín ${u}" value="${x?.min ?? ""}"><input class="rk-f" data-k="${c.k}" data-m="max" placeholder="máx ${u}" value="${x?.max ?? ""}"></span>`;
  };
  const armarTabla = () => {
    const lbl = (c) => (c.pct && doc.bases[c.k] ? `${c.t}<br><small class="fci-base">vs ${fmtFecha(doc.bases[c.k])}</small>` : esc(c.t));
    document.getElementById("rk-tbl").innerHTML = `<table class="fci-t" id="rk-t">
      <thead><tr><th class="l">#</th>${RCOLS.map((c) => `<th class="${c.l ? "l" : ""}" data-k="${c.k}">${lbl(c)} <span class="arrow"></span></th>`).join("")}</tr>
      <tr class="rk-filtros"><th class="l"></th>${RCOLS.map((c) => `<th class="${c.l ? "l" : ""}">${celdaFiltro(c)}</th>`).join("")}</tr></thead>
      <tbody></tbody></table><p class="muted" id="rk-mas" style="padding:10px 14px;display:none">Mostrando los primeros 500: afiná los filtros.</p>`;
    document.querySelectorAll("#rk-t thead tr:first-child th[data-k]").forEach((h) => h.addEventListener("click", () => {
      const k = h.dataset.k;
      if (rk.sort === k) rk.dir = -rk.dir; else { rk.sort = k; rk.dir = RCOLS.find((c) => c.k === k).l ? 1 : -1; }
      pintar();
    }));
    document.querySelectorAll("#rk-t .rk-f").forEach((el) => el.addEventListener(el.tagName === "SELECT" ? "change" : "input", () => {
      const k = el.dataset.k;
      if (el.dataset.m) { const o = rk.f[k] && typeof rk.f[k] === "object" ? rk.f[k] : {}; o[el.dataset.m] = numIn(el.value); rk.f[k] = o; }
      else rk.f[k] = el.value;
      pintar();
    }));
  };
  const pintar = () => {
    const xs = ordenar(filtradas());
    document.getElementById("rk-cnt").textContent = `${fmtInt(xs.length)} fondos · cierre al ${fmtFecha(doc.D)}`;
    document.querySelectorAll("#rk-t thead tr:first-child th[data-k]").forEach((h) => {
      h.classList.toggle("fci-sort", h.dataset.k === rk.sort);
      h.querySelector(".arrow").textContent = h.dataset.k === rk.sort ? (rk.dir > 0 ? "▲" : "▼") : "";
    });
    document.querySelector("#rk-t tbody").innerHTML = xs.slice(0, 500).map((f, i) => `<tr>
      <td class="l muted">${i + 1}</td><td class="l">${(() => { const id = idCnv.get(baseNombre(f.n)); return id ? `<a href="#/fci/${id}"><b>${esc(f.n)}</b></a>` : `<b>${esc(f.n)}</b>`; })()}</td><td class="l">${f.usd ? "USD" : "ARS"}</td><td class="l">${esc(f.h || "—")}</td>
      <td>${fmtInt(f.p / 1e6)}</td>${["d", "m", "a", "y"].map((k) => `<td class="${k === rk.sort ? "fci-sort" : ""}">${fmtPct(f[k])}</td>`).join("")}</tr>`).join("");
    document.getElementById("rk-mas").style.display = xs.length > 500 ? "" : "none";
    document.getElementById("rk-foot").textContent = `Fuente: CAFCI vía api.argentinadatos.com (valor de la cuotaparte). Cada rendimiento compara el cierre del ${fmtFecha(doc.D)} con la fecha base indicada; si no hay cuotapartes publicadas ese día se toma la fecha más cercana con datos (la API tiene huecos). ${doc.sinDato ? `Quedan afuera ${fmtInt(doc.sinDato)} clases que no informaron cuotaparte a esa fecha. ` : ""}Los fondos con link abren su detalle y tenencias (cartera de la CNV; la cartera es del fondo, común a todas sus clases). Los filtros de rendimiento excluyen los fondos sin dato en esa columna. Es rendimiento pasado, sin descontar impuestos ni considerar distribuciones; un salto extraño puede ser un pago de dividendos o un error de carga. Información con fines educativos, no es una recomendación.`;
  };
  const cargar = async () => {
    document.getElementById("rk-tbl").innerHTML = `<div class="loader"><div class="spin"></div> Bajando cuotapartes…</div>`;
    try { doc = await cargarRanking(rk.cat); }
    catch (e) { document.getElementById("rk-tbl").innerHTML = `<div class="empty"><h3>No pude bajar las cuotapartes</h3><p class="muted">${esc(e.message)} · fuente: api.argentinadatos.com</p></div>`; return; }
    armarTabla(); pintar();
  };
  document.querySelectorAll("#rk-cat button").forEach((b) => b.addEventListener("click", () => {
    rk.cat = b.dataset.k;
    document.querySelectorAll("#rk-cat button").forEach((x) => x.classList.toggle("active", x === b));
    rk.f = {};
    cargar();
  }));
  document.getElementById("rk-chicos").checked = rk.chicos;
  document.getElementById("rk-chicos").addEventListener("change", (e) => { rk.chicos = e.target.checked; if (doc) pintar(); });
  document.getElementById("rk-limpiar").addEventListener("click", () => { rk.f = {}; if (doc) { armarTabla(); pintar(); } });
  cargar();
}

/* --------------------------------- ficha ----------------------------------- */
async function renderFicha(app, id) {
  app.innerHTML = `<div class="loader"><div class="spin"></div> Cargando fondo…</div>`;
  let f;
  try { f = await loadFondo(id); }
  catch (e) {
    app.innerHTML = `<div class="empty"><h3>No encontré el fondo ${esc(id)}</h3><p class="muted">${esc(e.message)}</p><p><a href="#/fci">← Volver a fondos</a></p></div>`;
    return;
  }
  // Cuotapartes de otros FCI en la cartera ("FCI Allaria … - Clase B"): se enlazan a su ficha si el fondo está en el índice
  // (el índice es por fondo, la cartera nombra la clase: se cruza por nombre sin "FCI" ni la parte de la clase).
  const idFci = new Map();
  try {
    const dup = new Set();
    for (const x of (await loadIndice()).fondos) {
      const k = baseNombre(x.n);
      if (idFci.has(k) && idFci.get(k) !== x.i) dup.add(k);
      idFci.set(k, x.i);
    }
    for (const k of dup) idFci.delete(k);   // nombre ambiguo: sin link antes que uno equivocado
  } catch (e) { /* sin índice: no hay links entre fondos */ }
  const fciDe = (nombre) => (nombre.startsWith("FCI ") ? idFci.get(baseNombre(nombre.slice(4).replace(/\s+cl\s+[a-z0-9]+\s*$/i, ""))) : null);
  const usd = (f.moneda || "").toLowerCase().includes("dolar");
  const sfx = usd ? "USD" : "ARS";
  const kpi = (k, v, sub = "") => `<div class="kpi"><div class="k">${esc(k)}</div><div class="v" style="font-size:${String(v).length > 14 ? 17 : 22}px">${v}${sub}</div></div>`;
  const rubros = Object.entries(f.rubros || {}).sort((a, b) => b[1] - a[1]);
  if (f.disponibilidades) rubros.unshift(["Disponibilidades", f.disponibilidades]);
  const maxR = Math.max(1, ...rubros.map((r) => r[1]));
  const barras = rubros.map(([n, p]) => `<div class="fci-bar"><span class="fci-bar-n">${esc(n)}</span>
      <span class="fci-bar-t"><i style="width:${Math.min(100, p / maxR * 100)}%"></i></span><b>${fmt(p, 2)}%</b></div>`).join("");

  const rubroDe = (r) => r || "Sin rubro";
  const grupos = new Map();
  for (const a of f.activos) {
    const r = rubroDe(a[1]);
    if (!grupos.has(r)) grupos.set(r, []);
    grupos.get(r).push(a);
  }
  const nOn = f.activos.filter((a) => a[0].startsWith("ON ")).length;
  const sumaMal = Math.abs((f.suma ?? 100) - 100) > 1.5;

  app.innerHTML = `
    <p><a href="#/fci">← Fondos</a></p>
    <div class="em-head"><div>
      <h1>${esc(f.nombre)}</h1>
      <p class="muted">${esc(f.gerente)} · cartera al ${fmtFecha(f.fecha_cartera)}</p>
    </div></div>
    ${sumaMal ? `<div class="empty" style="padding:10px 14px;margin-bottom:14px;text-align:left"><span class="fci-warn">⚠</span> La cartera que publicó este fondo en la CNV suma ${fmt(f.suma, 1)}% en lugar de 100%. Tomá las cifras con cuidado: puede haber pasivos sin informar o un error de carga.</div>` : ""}
    <div class="kpis">
      ${kpi("Patrimonio neto", fmtInt(f.pn), ` <small>${sfx}</small>`)}
      ${kpi("Patrimonio en USD", f.pn_usd == null ? "—" : fmtInt(f.pn_usd), f.tc ? ` <small>MEP ${fmt(f.tc, 0)}</small>` : "")}
      ${kpi("Tipo", esc(f.clasificacion || "—"))}
      ${kpi("Moneda", esc(monedaCorta(f.moneda)))}
      ${kpi("Región", esc(f.region || "—"))}
      ${kpi("Horizonte", esc(f.horizonte || "—"))}
      ${kpi("Posiciones", String(f.activos.length), ` <small>${nOn} ON</small>`)}
    </div>
    <div class="grid-2">
      <div class="card" style="padding:16px 18px">
        <h3 style="margin:0 0 12px">Composición por rubro <small class="muted">(% del patrimonio)</small></h3>
        ${barras || `<p class="muted">Sin datos.</p>`}
        ${f.otros_activos ? `<p class="muted">Otros activos: ${fmt(f.otros_activos, 2)}%</p>` : ""}
        ${f.pasivos ? `<p class="muted">Pasivos: ${fmt(f.pasivos, 2)}%</p>` : ""}
      </div>
      <div class="card" style="padding:16px 18px">
        <h3 style="margin:0 0 12px">Datos del fondo</h3>
        <table class="fci-info">
          <tr><td>Administradora (gerente)</td><td>${esc(f.gerente || "—")}</td></tr>
          <tr><td>Depositaria (custodia)</td><td>${esc(f.depositaria || "—")}</td></tr>
          <tr><td>Clasificación CNV</td><td>${esc(f.clasificacion || "—")}</td></tr>
          <tr><td>Moneda del fondo</td><td>${esc(f.moneda || "—")}</td></tr>
          <tr><td>Región</td><td>${esc(f.region || "—")}</td></tr>
          <tr><td>Horizonte</td><td>${esc(f.horizonte || "—")}</td></tr>
          <tr><td>Fecha de la cartera</td><td>${fmtFecha(f.fecha_cartera)}</td></tr>
          <tr><td>CNV (ficha)</td><td><a href="https://www.cnv.gov.ar/SitioWeb/FondosComunesInversion/DetallesFCI/${f.id}" target="_blank" rel="noopener">Ver en cnv.gov.ar ↗</a></td></tr>
        </table>
      </div>
    </div>
    <h2 style="margin:26px 0 10px">Tenencia completa <small class="muted">${f.activos.length} posiciones</small></h2>
    <div class="toolbar"><div class="search">🔎<input id="fci-aq" placeholder="Filtrar por activo…"></div></div>
    <div class="card table-wrap"><table class="fci-t" id="fci-act">
      <thead><tr><th class="l">Activo</th><th class="l">Rubro</th><th>% del patrimonio</th><th>Valor estimado (${sfx})</th></tr></thead>
      <tbody>${[...grupos.entries()].map(([r, as]) => as.slice().sort((a, b) => b[2] - a[2]).map((a) => {
        const val = f.pn ? a[2] / 100 * f.pn : null;
        const idF = a[3] ? null : fciDe(a[0]);
        const nombre = a[3] ? `<a href="#/bond/${esc(a[3])}">${esc(a[0])}</a> <span class="muted">${esc(a[3])}</span>`
          : idF ? `<a href="#/fci/${esc(idF)}">${esc(a[0])}</a>` : esc(a[0]);
        return `<tr data-t="${esc((a[0] + " " + a[3]).toLowerCase())}"><td class="l">${nombre}</td><td class="l muted">${esc(rubroDe(r))}</td><td>${fmt(a[2], 2)}%</td><td>${val == null ? "—" : fmtInt(val)}</td></tr>`;
      }).join("")).join("")}</tbody></table></div>
    <p class="em-foot muted">Fuente: CNV, composición semanal de cartera. El valor estimado es % del patrimonio × patrimonio neto, en la moneda del fondo. Los rubros son los de la CNV; el detalle de cada ON enlaza a su ficha, y el de cada cuotaparte de otro FCI a la de ese fondo, cuando están en el listado del sitio.</p>
    ${pieFci()}`;

  document.getElementById("fci-aq").addEventListener("input", (e) => {
    const q = e.target.value.trim().toLowerCase();
    document.querySelectorAll("#fci-act tbody tr").forEach((tr) => { tr.style.display = !q || tr.dataset.t.includes(q) ? "" : "none"; });
  });
}

// Pie "Cómo se calcula" de las tres vistas de FCI (ver metodologia.js).
function pieFci() {
  return pieMetodo("fci", [
    "<b>Fondos y cartera:</b> Renta Fija y Renta Mixta, con la composición semanal de cartera que publica la CNV (cada activo con su % del patrimonio; se baja cada 15 días y viene con ~2 semanas de atraso). Valor estimado de un activo = % × patrimonio neto. Patrimonio en dólares = patrimonio ÷ dólar MEP de la fecha de la cartera.",
    "<b>% en ON:</b> suma de los activos que son obligaciones negociables; cada una se reconoce por su nombre en la CNV y, si se puede, se vincula al ticker de la app.",
    "<b>Ranking:</b> variación de la cuotaparte de CAFCI entre la última fecha y la fecha base de cada columna (si ese día no hay dato, la más cercana). Rendimiento pasado, sin impuestos ni distribuciones.",
  ], `${F.cnvFci}, ${F.cafci} vía ${F.argdatos}, dólar MEP de ${F.argdatos}`);
}

/* ---------------- "FCI con más tenencia" en la ficha de cada ON ----------------- */
let _ten = null;
export function loadTenencias() {
  if (!_ten) _ten = getJson(`${BASE}/tenencias_on.json`).catch(() => null);
  return _ten;
}

// rows = tenencias del ticker (valor_usd por fondo); px = precio dirty por cada 100 de VN;
// residual = monto residual en VN (USD). Devuelve el HTML de la tarjeta, o null si no hay tenedores.
export function tenenciasFciHTML(doc, ticker, px, residual, todos = false) {
  const rows = doc?.por_ticker?.[ticker];
  if (!rows || !rows.length) return "";
  const vn = (r) => (px > 0 ? r.valor_usd / (px / 100) : null);
  const conVn = rows.map((r) => ({ ...r, vn: vn(r) }));
  const totVn = conVn.reduce((s, r) => s + (r.vn || 0), 0);
  const totVal = rows.reduce((s, r) => s + r.valor_usd, 0);
  const pctEm = (x) => (residual > 0 && x != null ? x / residual * 100 : null);
  const lista = todos ? conVn : conVn.slice(0, 10);
  const pe = pctEm(totVn);
  return `<div class="fci-ten">
    <h2 class="section-title">FCI con más tenencia</h2>
    <div class="kpis">
      <div class="kpi"><div class="k">% de la emisión en FCI</div><div class="v">${pe == null ? "—" : fmt(pe, 1) + "%"}</div></div>
      <div class="kpi"><div class="k">VN estimado en FCI</div><div class="v">${totVn ? "USD " + fmtInt(totVn) : "—"}</div></div>
      <div class="kpi"><div class="k">Monto residual</div><div class="v">${residual ? "USD " + fmtInt(residual) : "—"}</div></div>
      <div class="kpi"><div class="k">Fondos que la tienen</div><div class="v">${rows.length}</div></div>
    </div>
    <div class="card table-wrap"><table class="fci-t">
      <thead><tr><th class="l">#</th><th class="l">Fondo</th><th class="l">Administradora</th><th>% del PN del fondo</th><th>Valuación (USD)</th><th>VN estimado</th><th>% de la emisión</th><th>% del total en FCI</th></tr></thead>
      <tbody>${lista.map((r, i) => `<tr>
        <td class="l muted">${i + 1}</td>
        <td class="l"><a href="#/fci/${r.id}"><b>${esc(r.fondo)}</b></a></td>
        <td class="l">${esc(r.gerente)}</td>
        <td>${fmt(r.pct_pn, 2)}%</td><td>${fmtInt(r.valor_usd)}</td>
        <td>${r.vn == null ? "—" : fmtInt(r.vn)}</td>
        <td>${pctEm(r.vn) == null ? "—" : fmt(pctEm(r.vn), 2) + "%"}</td>
        <td>${totVn ? fmt(r.vn / totVn * 100, 1) + "%" : "—"}</td></tr>`).join("")}</tbody></table></div>
    ${rows.length > 10 ? `<p><button class="btn" id="fci-ten-mas">${todos ? "Ver solo los 10 principales" : `Ver los ${rows.length} fondos`}</button></p>` : ""}
    <p class="em-foot muted">Carteras CNV al ${fmtFecha(doc.fecha_cartera_max)}. Estimación: valuación del fondo ÷ precio de mercado actual; es un orden de magnitud, no la cantidad exacta. Suma de la valuación: USD ${fmtInt(totVal)}.</p>
  </div>`;
}
