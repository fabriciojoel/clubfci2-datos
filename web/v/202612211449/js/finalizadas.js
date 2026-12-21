// ONs finalizadas (#/finalizadas y #/finalizadas/<id>): archivo de las ON y la deuda provincial en dólares que ya no están vigentes
// (vencidas, rescatadas o canceladas), con sus fechas, pagos, documentos y avisos. Los datos los arma
// tools/finalizadas.mjs desde MAE; se cargan recién al entrar a la sección.
import { cargarDato } from "@clubfci/js/fuente.js";
import { construirFlujo, parseISO } from "@clubfci/js/flujo.js";
import { pieMetodo, F } from "@clubfci/js/metodologia.js";

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const nf = (v, d = 0) => new Intl.NumberFormat("es-AR", { minimumFractionDigits: d, maximumFractionDigits: d }).format(v);
const fecha = (iso) => (iso ? iso.split("-").reverse().join("/") : "—");
const hrefOk = (u) => (/^https:\/\//i.test(u || "") ? u : "#");

const FIN = { vencida: "Venció", rescate: "Rescate total", anticipada: "Cancelada antes del vto." };

let LISTA = null, DOCS = null;
const cargarLista = () => (LISTA ||= cargarDato("finalizadas.json", (j) => Array.isArray(j?.items) && j.items.length > 0)
  .catch((e) => { LISTA = null; throw e; }));
const cargarDocs = () => (DOCS ||= cargarDato("finalizadas_docs.json", (j) => !!j?.items)
  .catch((e) => { DOCS = null; throw e; }));

const estado = { tipo: "all", q: "", anio: "all", fin: "all", orden: "f", dir: -1 };

export const tabsInstrumentos = (act, nFin) => `<div class="grupo-tabs sec-tabs inst-tabs">
  <a href="#/" class="${act === "vigentes" ? "active" : ""}">Vigentes</a>
  <a href="#/finalizadas" class="${act === "finalizadas" ? "active" : ""}">ONs finalizadas${nFin ? `<span class="n">${nFin}</span>` : ""}</a></div>`;

export async function renderFinalizadas(app, id, { getHistory }) {
  app.innerHTML = `${tabsInstrumentos("finalizadas")}<div class="loader"><div class="spin"></div> Cargando archivo de ON…</div>`;
  let doc;
  try { doc = await cargarLista(); }
  catch (e) { app.innerHTML = `${tabsInstrumentos("finalizadas")}<div class="empty"><h3>No se pudo cargar el archivo</h3><p class="muted">${esc(e.message)}</p></div>`; return; }
  if (!location.hash.startsWith("#/finalizadas")) return;   // ya se fue a otra pantalla
  if (id) return renderFicha(app, doc.items.find((x) => x.id === id || x.t.includes(id.toUpperCase())), getHistory);
  renderListado(app, doc);
}

/* --------------------------------- listado --------------------------------- */
const COLS = [
  { k: "n", t: "Título", l: true },
  { k: "e", t: "Emisión", f: (x) => fecha(x.e) },
  { k: "v", t: "Vencimiento", f: (x) => fecha(x.v) },
  { k: "f", t: "Finalizó", f: (x) => fecha(x.f) },
  { k: "fin", t: "Cómo", f: (x) => FIN[x.fin] },
  { k: "monto", t: "Monto emitido", f: (x) => (x.monto ? nf(x.monto) : "—") },
  { k: "np", t: "Avisos de pago", f: (x) => x.np || "—" },
  { k: "nd", t: "Documentos", f: (x) => x.nd || "—" },
];

function renderListado(app, doc) {
  const anios = [...new Set(doc.items.map((x) => x.v.slice(0, 4)))].sort().reverse();
  const opt = (v, t, sel) => `<option value="${esc(v)}" ${v === sel ? "selected" : ""}>${esc(t)}</option>`;
  const TIPOS = [["all", "Todas", () => true], ["on", "Obligaciones negociables", (x) => !x.pub], ["pub", "Provincias y municipios", (x) => !!x.pub]];
  app.innerHTML = `${tabsInstrumentos("finalizadas", doc.items.length)}
    <div class="grupo-tabs" id="ftipo">${TIPOS.map(([k, t, f]) => `<button data-t="${k}" class="${k === estado.tipo ? "active" : ""}">${t}<span class="n">${doc.items.filter(f).length}</span></button>`).join("")}</div>
    <div class="toolbar">
      <div class="search">🔎<input id="fq" placeholder="Buscar por ticker, emisor, clase o ISIN…" value="${esc(estado.q)}"></div>
      <select class="sel" id="fanio">${opt("all", "Todos los años de vencimiento", estado.anio)}${anios.map((a) => opt(a, "Vencimiento " + a, estado.anio)).join("")}</select>
      <select class="sel" id="ffin">${opt("all", "Cualquier final", estado.fin)}${Object.entries(FIN).map(([k, t]) => opt(k, t, estado.fin)).join("")}</select>
      <span class="chip" id="fcount"></span>
    </div>
    <div class="card table-wrap" id="ftbl"></div>
    ${pie(doc.generado)}`;

  const pintar = () => {
    const q = estado.q.trim().toLowerCase();
    const delTipo = TIPOS.find(([k]) => k === estado.tipo)[2];
    const filas = doc.items.filter((x) => delTipo(x) &&
      (estado.anio === "all" || x.v.startsWith(estado.anio)) && (estado.fin === "all" || x.fin === estado.fin) &&
      (!q || `${x.n} ${x.em} ${x.t.join(" ")} ${x.isin}`.toLowerCase().includes(q)));
    const k = estado.orden;
    filas.sort((a, b) => {
      const va = a[k] ?? -1, vb = b[k] ?? -1;
      return (typeof va === "number" ? va - vb : String(va).localeCompare(String(vb))) * estado.dir;
    });
    document.getElementById("fcount").textContent = `${filas.length} títulos`;
    const tbl = document.getElementById("ftbl");
    tbl.innerHTML = `<table class="lista">
      <thead><tr>${COLS.map((c) => `<th class="${c.l ? "l" : ""}" data-k="${c.k}">${c.t} ${k === c.k ? `<span class="arrow">${estado.dir < 0 ? "▼" : "▲"}</span>` : ""}</th>`).join("")}</tr></thead>
      <tbody>${filas.map((x) => `<tr data-id="${esc(x.id)}">
        <td class="l"><a class="tk" href="#/finalizadas/${esc(x.id)}">${esc(x.t.join(" · ") || "s/ticker")}</a>${x.dl ? ' <span class="tag">Dólar-linked</span>' : ""}<div class="nm fin-nm">${esc(x.n)}${x.pub ? " · " + esc(x.em) : ""}</div></td>
        ${COLS.slice(1).map((c) => `<td>${c.f(x)}</td>`).join("")}</tr>`).join("") || `<tr><td colspan="${COLS.length}" class="empty">Sin resultados</td></tr>`}</tbody></table>`;
    tbl.querySelectorAll("th").forEach((th) => th.addEventListener("click", () => {
      if (estado.orden === th.dataset.k) estado.dir *= -1;
      else { estado.orden = th.dataset.k; estado.dir = th.dataset.k === "n" ? 1 : -1; }
      pintar();
    }));
    tbl.querySelectorAll("tr[data-id]").forEach((tr) => tr.addEventListener("click", () => { location.hash = `#/finalizadas/${tr.dataset.id}`; }));
  };
  document.querySelectorAll("#ftipo button").forEach((b) => b.addEventListener("click", () => {
    estado.tipo = b.dataset.t;
    document.querySelectorAll("#ftipo button").forEach((y) => y.classList.toggle("active", y === b));
    pintar();
  }));
  document.getElementById("fq").addEventListener("input", (e) => { estado.q = e.target.value; pintar(); });
  document.getElementById("fanio").addEventListener("change", (e) => { estado.anio = e.target.value; pintar(); });
  document.getElementById("ffin").addEventListener("change", (e) => { estado.fin = e.target.value; pintar(); });
  pintar();
}

const pie = (generado) => pieMetodo("finalizadas", [
  "<b>Qué entra:</b> obligaciones negociables y deuda de provincias, CABA, municipios y empresas provinciales en dólares que vencieron o figuran como canceladas en MAE (sin deuda nacional ni del BCRA). Hay hard dollar y dólar-linked: MAE no siempre lo dice, así que la etiqueta “Dólar-linked” puede faltar. Las emisiones que solo listaron en BYMA pueden faltar.",
  "<b>Fechas y monto:</b> emisión y vencimiento según MAE (emisión propia de las planillas cuando la ON estuvo en el sitio); monto emitido por especie, en dólares. “Rescate total” = hay un aviso de rescate o cancelación total; el vencimiento que se muestra es el original y “Finalizó” es el último pago avisado.",
  "<b>Pagos:</b> avisos de pago publicados, con la fecha de pago que dice el título (si no la dice, la de publicación). Los montos pagados están en cada aviso; el cuadro por cada 100 de VN solo aparece en las ON que tenían cronograma cargado en el sitio, y es el previsto según sus términos.",
  `Archivo armado el ${fecha(String(generado).slice(0, 10))}.`,
], `${F.mae} (emisiones, avisos, prospectos y resoluciones), ${F.iol} y ${F.rava} (precios)`);

/* ---------------------------------- ficha ---------------------------------- */
const GRUPOS_DOC = [
  ["Prospectos", /prospecto|programa/i, /suplemento/i],
  ["Suplementos y adendas", /suplemento|adenda|addenda/i],
  ["Avisos de suscripción, resultados y canje", /aviso|resultado|suscripci|canje|colocaci/i],
  ["Otros documentos", /./],
];

function listaDocs(filas) {
  return `<ul class="fin-docs">${filas.map((f) => `<li>${f.length === 3 ? `<span class="muted">${fecha(f[0])}</span>` : ""}
    <a href="${esc(hrefOk(f[f.length - 1]))}" target="_blank" rel="noopener">${esc(f[f.length - 2])} ↗</a></li>`).join("")}</ul>`;
}
const bloque = (titulo, filas, vacio) => (filas.length || vacio)
  ? `<div class="section-title">${titulo}${filas.length ? ` <span class="muted">(${filas.length})</span>` : ""}</div>
     <div class="card fin-card">${filas.length ? listaDocs(filas) : `<p class="muted">${vacio}</p>`}</div>` : "";

function plazo(e, v) {
  if (!e || !v) return "—";
  const meses = Math.round((parseISO(v) - parseISO(e)) / 86400000 / 30.4375);
  return meses >= 24 ? `${nf(meses / 12, meses % 12 ? 1 : 0)} años` : `${meses} meses`;
}

function cronogramaHTML(t) {
  const filas = construirFlujo(t);
  const tot = filas.reduce((s, f) => ({ i: s.i + f.interes, a: s.a + f.amort }), { i: 0, a: 0 });
  return `<div class="section-title">Cronograma de pagos · por cada 100 de VN original</div>
    <div class="card table-wrap"><table class="lista fin-cron"><thead><tr><th class="l">Fecha</th><th>Tasa anual</th><th>Interés</th><th>Amortización</th><th>Total</th><th>Capital restante</th></tr></thead>
    <tbody>${filas.map((f) => `<tr><td class="l">${fecha(f.dt.toISOString().slice(0, 10))}</td><td>${nf(f.tasa, 2)}%</td><td>${nf(f.interes, 3)}</td><td>${nf(f.amort, 2)}</td><td>${nf(f.flujo, 3)}</td><td>${nf(f.residual, 2)}</td></tr>`).join("")}
    <tr><td class="l"><b>Total</b></td><td></td><td><b>${nf(tot.i, 3)}</b></td><td><b>${nf(tot.a, 2)}</b></td><td><b>${nf(tot.i + tot.a, 3)}</b></td><td></td></tr></tbody></table></div>`;
}

async function renderFicha(app, x, getHistory) {
  if (!x) { app.innerHTML = `${tabsInstrumentos("finalizadas")}<div class="empty"><h3>No encontrada</h3><a class="back" href="#/finalizadas">← Volver</a></div>`; return; }
  const dato = (k, v) => `<div class="metric"><div class="k">${k}</div><div class="v fin-v">${v}</div></div>`;
  app.innerHTML = `${tabsInstrumentos("finalizadas")}
    <a class="back" href="#/finalizadas">← Volver a ONs finalizadas</a>
    <div class="detail-head"><div class="detail-title">
      <h1>${esc(x.n)}</h1>
      <div class="subtitle"><span class="tk">${esc(x.t.join(" · "))}</span><span class="muted">·</span><span>${esc(x.em)}</span> <span class="tag">${FIN[x.fin]}</span>${x.dl ? ' <span class="tag">Dólar-linked</span>' : ""}</div>
    </div></div>
    <div class="metrics">
      ${dato("Emisión", fecha(x.e))}${dato("Vencimiento", fecha(x.v))}${dato("Finalizó", fecha(x.f))}${dato("Plazo", plazo(x.e, x.v))}
      ${dato("Monto emitido", x.monto ? "USD " + nf(x.monto) : "—")}${dato("Ley", esc(x.ley || "—"))}${dato("ISIN", esc(x.isin || "—"))}
      ${dato("Calificación", esc(x.cal || "—"))}
    </div>
    <div class="section-title">Historia del precio</div>
    <div class="card fin-card" id="fin-chart"><div class="loader"><div class="spin"></div> Buscando cotizaciones…</div></div>
    <div id="fin-docs"><div class="loader"><div class="spin"></div> Cargando documentos…</div></div>
    ${pie((await cargarLista()).generado)}`;

  pintarPrecio(x, getHistory);
  const cont = () => document.getElementById("fin-docs");
  let d;
  try { d = (await cargarDocs()).items[x.id]; }
  catch (e) { if (cont()) cont().innerHTML = `<div class="card fin-card"><p class="muted">No se pudieron cargar los documentos: ${esc(e.message)}</p></div>`; return; }
  if (!cont() || !location.hash.endsWith(x.id) && !x.t.some((t) => location.hash.toUpperCase().endsWith(t))) return;
  if (!d) { cont().innerHTML = ""; return; }
  const resto = d.doc.slice();
  const grupos = GRUPOS_DOC.map(([titulo, si, no]) => {
    const g = resto.filter((f) => si.test(f[0]) && !(no && no.test(f[0])));
    g.forEach((f) => resto.splice(resto.indexOf(f), 1));
    return bloque(titulo, g);
  }).join("");
  const condiciones = d.interes || d.amortiza ? `<div class="section-title">Condiciones</div><div class="card fin-card">
    ${d.interes ? `<p><b>Interés:</b> ${esc(d.interes)}</p>` : ""}${d.amortiza ? `<p><b>Amortización:</b> ${esc(d.amortiza)}</p>` : ""}</div>` : "";
  cont().innerHTML = condiciones + (d.cron ? cronogramaHTML(d.cron) : "")
    + bloque("Pagos · avisos publicados", d.pagos, "MAE no tiene avisos de pago de este título.")
    + (grupos || bloque("Prospectos y suplementos", [], "MAE no tiene documentos de emisión de este título."))
    + bloque("Resoluciones de listado", d.res)
    + bloque("Hechos relevantes y otros avisos", d.avisos);
}

/* --------------------------------- precio ---------------------------------- */
// El histórico se pide por el ticker en dólares (terminado en D) y, si no hay, por el de pesos. Se recorta a la
// vida de la ON: un ticker reutilizado no debe traer cotizaciones de otra.
async function pintarPrecio(x, getHistory) {
  const hasta = x.v ? new Date(parseISO(x.v).getTime() + 10 * 86400000).toISOString().slice(0, 10) : "9999";
  const intentos = x.t.flatMap((t) => (/O$/.test(t) ? [[t.slice(0, -1) + "D", "USD"], [t, "pesos"]] : [[t, /D$/.test(t) ? "USD" : ""]]));
  let serie = [], usado = null;
  for (const [sym, mon] of intentos) {
    const h = ((await getHistory(sym)) || []).filter((r) => r.date >= x.e && r.date <= hasta && r.c > 0);
    if (h.length > 1) { serie = h; usado = [sym, mon]; break; }
  }
  const el = document.getElementById("fin-chart");
  if (!el || !location.hash.startsWith("#/finalizadas/")) return;
  if (!usado) { el.innerHTML = `<p class="muted">No hay historia de precios disponible para este título.</p>`; return; }

  const W = 900, H = 260, L = 64, R = 12, T = 12, B = 26;
  const cs = serie.map((r) => r.c), min = Math.min(...cs), max = Math.max(...cs), m = (max - min) * 0.08 || max * 0.02;
  const lo = min - m, hi = max + m, t0 = +parseISO(serie[0].date), t1 = +parseISO(serie[serie.length - 1].date);
  const px = (d) => L + ((+parseISO(d) - t0) / (t1 - t0 || 1)) * (W - L - R);
  const py = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const dec = max < 1000 ? 2 : 0;
  const grid = [0, 1, 2, 3].map((i) => lo + ((hi - lo) * i) / 3).map((v) =>
    `<line x1="${L}" x2="${W - R}" y1="${py(v)}" y2="${py(v)}" stroke="var(--border)"/><text x="${L - 6}" y="${py(v) + 4}" text-anchor="end" class="fin-eje">${nf(v, dec)}</text>`).join("");
  el.innerHTML = `<div class="muted fin-sub">Cierre diario de ${esc(usado[0])}${usado[1] ? ` (${usado[1]})` : ""} · ${fecha(serie[0].date)} a ${fecha(serie[serie.length - 1].date)} · ${serie.length} ruedas</div>
    <div class="fin-svg"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Precio histórico de ${esc(usado[0])}">${grid}
      <text x="${L}" y="${H - 6}" class="fin-eje">${fecha(serie[0].date)}</text><text x="${W - R}" y="${H - 6}" text-anchor="end" class="fin-eje">${fecha(serie[serie.length - 1].date)}</text>
      <path d="${serie.map((r, i) => `${i ? "L" : "M"}${px(r.date).toFixed(1)} ${py(r.c).toFixed(1)}`).join("")}" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linejoin="round"/>
      <g class="fin-cursor" visibility="hidden"><line y1="${T}" y2="${H - B}" stroke="var(--muted)" stroke-dasharray="3 3"/><circle r="4" fill="var(--accent)" stroke="var(--panel)" stroke-width="2"/></g>
    </svg><div class="fin-tip" hidden></div></div>`;
  const svg = el.querySelector("svg"), cur = el.querySelector(".fin-cursor"), tip = el.querySelector(".fin-tip");
  const xs = serie.map((r) => px(r.date));
  svg.addEventListener("pointermove", (ev) => {
    const caja = svg.getBoundingClientRect(), vx = ((ev.clientX - caja.left) / caja.width) * W;
    let i = 0;
    for (let k = 1; k < xs.length; k++) if (Math.abs(xs[k] - vx) < Math.abs(xs[i] - vx)) i = k;
    const r = serie[i];
    cur.setAttribute("visibility", "visible");
    cur.querySelector("line").setAttribute("x1", xs[i]); cur.querySelector("line").setAttribute("x2", xs[i]);
    cur.querySelector("circle").setAttribute("cx", xs[i]); cur.querySelector("circle").setAttribute("cy", py(r.c));
    tip.hidden = false;
    tip.textContent = `${fecha(r.date)} · ${nf(r.c, dec)}`;
    tip.style.left = Math.min(Math.max((xs[i] / W) * caja.width, 60), caja.width - 60) + "px";
  });
  svg.addEventListener("pointerleave", () => { cur.setAttribute("visibility", "hidden"); tip.hidden = true; });
}
