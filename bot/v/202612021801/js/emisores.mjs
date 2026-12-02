// Emisores calificados por FIX SCR: tabla (#/emisores) y panel de un emisor
// (#/emisor/<id>). Los datos salen de data/emisores.json, que arma
// tools/fix_emisores.py leyendo fixscr.com (nota, emisiones y el último
// informe de calificación). El "Rating total" y los textos son propios.
//
// Estados (bueno / atención / débil) usan los tokens --green / --amber / --red
// de la página, ya validados para daltonismo (verde-rojo ΔE 8,4 deutan sobre
// --panel). Nunca van solos: cada marca de estado tiene además FORMA distinta
// (círculo / rombo / triángulo) y un texto, y los números van en tinta de
// texto, no del color del estado.

import { cargarDato } from "./fuente.mjs";
import { nvNota, nvPuntaje } from "./niveles.mjs";
import { pieMetodo, F } from "./metodologia.mjs";
import { bloqueEmisorHTML } from "./sectores.mjs";
import { getNews } from "./market.mjs";

const nf = (d) => new Intl.NumberFormat("es-AR", { minimumFractionDigits: d, maximumFractionDigits: d });
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const fmtFecha = (iso) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
  return m ? `${m[3]}/${m[2]}/${m[1]}` : (iso || "—");
};
const sinArg = (r) => String(r || "").replace(/\(arg\)/i, "").replace(/\.ar$/, "").replace(/^ML /, "").trim();

let DOC = null;
let DOC_P = null;

export function loadEmisores() {
  if (DOC) return Promise.resolve(DOC);
  if (!DOC_P) {
    DOC_P = cargarDato("emisores.json", (j) => Array.isArray(j?.emisores) && j.emisores.length > 0)
      .then((d) => (DOC = d))
      .catch((e) => { DOC_P = null; throw e; });
  }
  return DOC_P;
}

// Emisor de un ticker: el de prefijo MÁS LARGO que calce (YFC = YPF Luz le
// gana a YM = YPF; CO2/CO3 = Córdoba no agarra otros "CO...").
export function emisorDeTicker(doc, ticker) {
  const t = String(ticker || "").toUpperCase();
  let best = null, len = 0;
  for (const e of doc?.emisores || []) {
    for (const p of e.prefijos) if (t.startsWith(p) && p.length > len) { best = e; len = p.length; }
  }
  return best;
}

export function emisorDeInstrumento(doc, inst) {
  // Soberanos nacionales y BOPREAL no tienen emisor corporativo (el D de BPC7D calzaba con el prefijo BPC = Supervielle).
  if (inst.categoria === "Soberano") return null;
  return emisorDeTicker(doc, inst.tickerO) || emisorDeTicker(doc, inst.ticker) || emisorDeTicker(doc, inst.tickerD);
}

/* ------------------------------ métricas ---------------------------------- */
// estado: "ok" | "warn" | "bad". Umbrales = los del tooltip de cada una.
const est = (ok, warn) => (v) => (v == null ? null : ok(v) ? "ok" : warn(v) ? "warn" : "bad");
const M = {
  deuda_ebitda: { t: "Deuda/EBITDA", u: "x", tip: "Deuda total (con la asimilable a patrimonio) sobre EBITDA de los últimos 12 meses. Menos es mejor: hasta 3x sano, 3x–5x atención, más de 5x (o EBITDA negativo) débil.",
    s: (v) => (v == null ? null : v < 0 ? "bad" : v < 3 ? "ok" : v <= 5 ? "warn" : "bad") },
  ebitda_int: { t: "EBITDA/Int.", u: "x", tip: "Veces que el EBITDA cubre los intereses financieros brutos. 5x o más sano, 2x–5x atención, menos de 2x débil.", s: est((v) => v >= 5, (v) => v >= 2) },
  margen_ebitda: { t: "Margen EBITDA", u: "%", tip: "EBITDA sobre ventas. 20% o más sano, 10%–20% atención, menos de 10% débil.", s: est((v) => v >= 20, (v) => v >= 10) },
  roe: { t: "ROE", u: "%", tip: "Resultado neto sobre patrimonio promedio. 10% o más sano, 0%–10% atención, negativo débil.", s: est((v) => v >= 10, (v) => v >= 0) },
  margen_ffl: { t: "FFL/Ingresos", u: "%", tip: "Flujo de fondos libre (después de inversiones y dividendos) sobre ventas. Negativo = consume caja, típico de una empresa en plena expansión. 5% o más sano, 0%–5% atención, negativo débil.", s: est((v) => v >= 5, (v) => v >= 0) },
  roa: { t: "ROA", u: "%", tip: "Resultado neto sobre activos promedio. 2% o más sano, 0%–2% atención, negativo débil.", s: est((v) => v >= 2, (v) => v >= 0) },
  capital: { t: "Capital/APR", u: "%", tip: "Capital ajustado sobre activos ponderados por riesgo. 15% o más sano, 10%–15% atención, menos de 10% débil.", s: est((v) => v >= 15, (v) => v >= 10) },
  pn_activos: { t: "Patrimonio/Activos", u: "%", tip: "Patrimonio neto sobre activos totales (se muestra cuando FIX no informa capital regulatorio, típico de las compañías financieras). 15% o más sano, 10%–15% atención, menos de 10% débil.", s: est((v) => v >= 15, (v) => v >= 10) },
  mora: { t: "Mora", u: "%", tip: "Préstamos irregulares sobre total de financiaciones. Menos es mejor: hasta 3% sano, 3%–6% atención, más de 6% débil.", s: (v) => (v == null ? null : v <= 3 ? "ok" : v <= 6 ? "warn" : "bad") },
  cobertura: { t: "Cobertura mora", u: "%", tip: "Previsiones sobre préstamos irregulares. 100% o más sano, 70%–100% atención, menos de 70% débil.", s: est((v) => v >= 100, (v) => v >= 70) },
  bal_oper: { t: "Bal. operativo/Ingr.", u: "%", tip: "Balance operativo sobre ingresos operativos (último ejercicio completo). 10% o más sano, 0%–10% atención, negativo débil.", s: est((v) => v >= 10, (v) => v >= 0) },
  deuda_ing: { t: "Deuda/Ingresos", u: "%", tip: "Deuda directa sobre ingresos operativos. Menos es mejor: hasta 40% sano, 40%–80% atención, más de 80% débil.", s: (v) => (v == null ? null : v <= 40 ? "ok" : v <= 80 ? "warn" : "bad") },
  serv_deuda: { t: "Serv. deuda/Ingr.", u: "%", tip: "Servicios de la deuda directa sobre ingresos corrientes. Menos es mejor: hasta 8% sano, 8%–15% atención, más de 15% débil.", s: (v) => (v == null ? null : v <= 8 ? "ok" : v <= 15 ? "warn" : "bad") },
  bal_int: { t: "Bal. oper./Intereses", u: "x", tip: "Veces que el balance operativo cubre los intereses pagados. 5x o más sano, 2x–5x atención, menos de 2x débil.", s: est((v) => v >= 5, (v) => v >= 2) },
  int_ing: { t: "Intereses/Ingr.", u: "%", tip: "Intereses sobre ingresos operativos (dato de Moody's Local, que no publica servicio de deuda). Menos es mejor: hasta 5% sano, 5%–10% atención, más de 10% débil.", s: (v) => (v == null ? null : v <= 5 ? "ok" : v <= 10 ? "warn" : "bad") },
  deuda_me: { t: "Deuda en m. extranjera", u: "%", tip: "Proporción de la deuda en moneda extranjera (dato de Moody's Local). Informativo: no entra al puntaje.", s: () => null },
};
const PANEL = {
  corp: ["deuda_ebitda", "ebitda_int", "margen_ebitda", "roe", "margen_ffl"],
  fin: ["roe", "roa", "capital", "mora", "cobertura"],
  pub: ["bal_oper", "deuda_ing", "serv_deuda", "bal_int"],
};
// Columnas de la tabla según la pestaña. "Todos" = las de empresas (como la
// referencia); bancos y provincias muestran "N/D" donde el ratio no aplica.
const COLS = {
  all: ["deuda_ebitda", "ebitda_int", "margen_ebitda", "roe"],
  corp: ["deuda_ebitda", "ebitda_int", "margen_ebitda", "roe", "margen_ffl"],
  fin: ["roe", "roa", "capital", "mora", "cobertura"],
  pub: ["bal_oper", "deuda_ing", "serv_deuda", "int_ing", "bal_int"],
};
const TIPOS = [
  { k: "all", t: "Todos" },
  { k: "corp", t: "Empresas" },
  { k: "fin", t: "Bancos y financieras" },
  { k: "pub", t: "Provincias y CABA" },
];
const ESTADO_TXT = { ok: "sano", warn: "atención", bad: "débil" };
const RIESGO = {
  bajo: { t: "Bajo riesgo", s: "ok" },
  moderado: { t: "Riesgo moderado", s: "warn" },
  alto: { t: "Riesgo alto", s: "bad" },
};
const TIP_TOTAL = "Puntaje propio de 0 a 100 (no es una calificación de ninguna calificadora): 60% la nota de FIX (o la de Moody's Local si FIX no califica al emisor) " +
  "(AAA=100, AA+=95, AA=90, AA-=85, A+=78, A=72, A-=66, BBB+=58, BBB=50, BBB-=42, BB-=22, B=12, D=0) " +
  "y 40% los ratios del último informe (de FIX; si no alcanzan, de Moody's), cada uno llevado a 0-100 con umbrales fijos. " +
  "Si hay menos de dos ratios utilizables, esa parte vale 60 (neutro). Bajo riesgo desde 80, moderado de 60 a 79, alto debajo de 60.";

function fmtMet(k, v) {
  if (v == null) return null;
  const m = M[k];
  const d = m.u === "x" ? (Math.abs(v) >= 100 ? 0 : 1) : 1;
  const s = nf(d).format(Math.abs(v)) + (m.u === "x" ? "x" : "%");
  return v < 0 ? "−" + s : s;
}

// Marca de estado: forma + color (nunca sólo color).
const marca = (s, title) => (s ? `<i class="em-st ${s}"${title ? ` title="${esc(title)}"` : ""} aria-hidden="true"></i>` : "");

function celdaMet(e, k) {
  const v = e.metricas?.[k];
  if (v == null) return `<span class="em-nd" title="No informado en el último informe, o no aplica a este tipo de emisor">N/D</span>`;
  if (e.nota_ratios) return `<span class="em-nd" title="${esc(e.nota_ratios)}">N/S</span>`;
  const s = M[k].s(v);
  return `${marca(s, M[k].t + ": " + ESTADO_TXT[s])}${fmtMet(k, v)}`;
}

/* ------------------------ logo + foto institucional ------------------------ */
// data/marcas.json lo arma tools/marcas_emisores.py: logo de cada emisor y una foto
// de Wikimedia Commons con su crédito (autor + licencia + fuente), que se muestra
// siempre al pie. Opcional: si no carga, los encabezados quedan como antes.
let MARCAS_P = null;
export function loadMarcas() {
  if (!MARCAS_P) MARCAS_P = cargarDato("marcas.json").catch(() => null);
  return MARCAS_P;
}

// {id, nombre} del emisor de un instrumento: el calificado (por prefijo) o, para las
// ON de emisores sin calificar que sí tienen marca (Clisa, TGS), extra_prefijos.
export function marcaDeInstrumento(doc, marcas, inst) {
  const e = doc && emisorDeInstrumento(doc, inst);
  if (e) return { id: e.id, nombre: e.nombre, calificado: true };
  const tks = [inst.tickerO, inst.ticker, inst.tickerD].map((t) => String(t || "").toUpperCase());
  for (const [p, x] of Object.entries(marcas?.extra_prefijos || {})) {
    if (tks.some((t) => t.startsWith(p))) return { id: x.id, nombre: x.nombre, calificado: false };
  }
  return null;
}

// Franja de encabezado: foto (o trama lisa si no hay) + logo en su chapa (o monograma).
export function marcaHero(id, nombre, marcas, href) {
  if (!marcas) return "";
  const m = marcas.emisores?.[id] || {};
  const f = m.foto;
  const logo = m.logo
    ? `<img src="${esc(m.logo)}" alt="Logo de ${esc(nombre)}">`
    : `<span class="mh-mono">${esc(nombre)}</span>`;
  const chapa = `<span class="mh-logo${m.fondo === "oscuro" ? " oscuro" : ""}">${logo}</span>`;
  const cred = f ? `<figcaption class="mh-cred">Foto: <a href="${esc(f.fuente)}" target="_blank" rel="noopener">${esc(f.desc)}</a> · ${esc(f.autor)} · ${f.licencia_url ? `<a href="${esc(f.licencia_url)}" target="_blank" rel="noopener">${esc(f.licencia)}</a>` : esc(f.licencia)} · Wikimedia Commons</figcaption>` : "";
  return `<figure class="marca-hero${f ? "" : " sin-foto"}">
    ${f ? `<img class="mh-foto" src="${esc(f.src)}" alt="" loading="lazy" decoding="async"${f.pos ? ` style="object-position:${esc(f.pos)}"` : ""}>` : ""}
    ${href ? `<a href="${esc(href)}" title="Ver el emisor">${chapa}</a>` : chapa}
    ${cred}
  </figure>`;
}

/* ---------------- grupo económico, accionistas y directorio ---------------- */
// data/gobierno.json lo arma tools/gobierno_emisores.py: el directorio sale de la
// última "Nómina de Autoridades" presentada a la CNV (sólo nombre y cargo) y los
// accionistas / grupo de tools/gobierno_accionistas.py, cargados a mano con fuente.
let GOB_P = null;
export function loadGobierno() {
  if (!GOB_P) GOB_P = Promise.all([
    cargarDato("gobierno.json").catch(() => null),
    // data/ricos.json (a mano): familias de losricosdeargentina.com.ar dueñas del emisor.
    // Va aparte porque gobierno.json lo regenera tools/gobierno_emisores.py.
    cargarDato("ricos.json").catch(() => null),
  ]).then(([g, ricos]) => (g ? { ...g, ricos } : null));
  return GOB_P;
}

// Links a la ficha de la familia (perfil + entramado societario) en Los ricos de Argentina.
function ricosHTML(id, ricos) {
  const vs = ricos?.emisores?.[id];
  if (!vs?.length) return "";
  const url = (p) => esc(new URL(p, ricos.base).href);
  return `<div class="gob-ricos">${vs.map((v) => {
    const f = ricos.familias?.[v.familia];
    if (!f) return "";
    return `<p><span class="gob-badge">Los ricos de Argentina</span> <b>${esc(f.nombre)}</b>
      · <a href="${url(f.perfil)}" target="_blank" rel="noopener">Perfil de la familia ↗</a>
      · <a href="${url(f.entramado)}" target="_blank" rel="noopener">Entramado societario ↗</a></p>
      ${v.nota ? `<p class="muted gob-nota">${esc(v.nota)}</p>` : ""}`;
  }).join("")}</div>`;
}

// Nombre para mostrar de cualquier id (calificado o no, como Clisa / TGS).
const nombreDe = (doc, id) => doc?.emisores?.find((x) => x.id === id)?.nombre || { clisa: "Clisa", tgs: "TGS" }[id] || id;
const enDoc = (doc, id) => !!doc?.emisores?.some((x) => x.id === id);

function personasHTML(ps) {
  const esFisc = (p) => /s[ií]ndic|vigilancia|fiscaliz/i.test(p.cargo);
  const esOtro = (p) => /auditor|gerente|comit/i.test(p.cargo);
  const sup = (p) => /suplente/i.test(p.condicion + " " + p.cargo);
  const rango = (p) => (/^presidente|director y presidente|presidente y director/i.test(p.cargo) ? 0 : /vicepresidente/i.test(p.cargo) ? 1 : 2);
  const etiqueta = (p) => {
    const c = p.cargo.replace(/\s+(titular|suplente)$/i, "");
    return /^(director|directora|s[ií]ndic[oa]|sindico)$/i.test(c) ? "" : ` <span class="muted">· ${esc(c)}</span>`;
  };
  const lista = (xs) => `<ul>${[...xs].sort((a, b) => rango(a) - rango(b)).map((p) => `<li>${esc(p.nombre)}${etiqueta(p)}</li>`).join("")}</ul>`;
  const dir = ps.filter((p) => !esFisc(p) && !esOtro(p)), fis = ps.filter(esFisc), otr = ps.filter(esOtro);
  const bloques = [
    ["Directores titulares", dir.filter((p) => !sup(p))], ["Directores suplentes", dir.filter(sup)],
    ["Comisión fiscalizadora", fis.filter((p) => !sup(p))], ["Síndicos suplentes", fis.filter(sup)], ["Otros cargos informados", otr],
  ].filter(([, xs]) => xs.length);
  return `<div class="gob-dir">${bloques.map(([t, xs]) => `<div><h5>${t} <span class="muted">(${xs.length})</span></h5>${lista(xs)}</div>`).join("")}</div>`;
}

// Bloque completo. `titulo` = clase del encabezado (em-sub en el panel, section-title en la ficha).
export function gobiernoHTML(id, gob, doc, { titulo = "em-sub", tipo } = {}) {
  if (tipo === "pub") return `<div class="${titulo}">Accionistas y directorio</div>
    <p class="muted gob-nota">Emisor subsoberano: no tiene accionistas ni directorio; lo administra el gobierno de la jurisdicción.</p>`;
  const g = gob?.emisores?.[id];
  if (!g) return "";
  const G = gob.grupos || {};
  const peers = (gid) => Object.entries(gob.emisores)
    .filter(([k, x]) => k !== id && (x.grupo === gid || (x.vinculos || []).includes(gid)))
    .map(([k]) => enDoc(doc, k) ? `<a class="em-tk" href="#/emisor/${esc(k)}">${esc(nombreDe(doc, k))}</a>` : `<span class="em-tk">${esc(nombreDe(doc, k))}</span>`).join("");
  const grupo = g.grupo && G[g.grupo];
  const cab = grupo
    ? `<p><span class="gob-badge">Grupo económico</span> <b>${esc(grupo.nombre)}</b> · controlante: ${esc(grupo.controlante)}</p>
       ${peers(g.grupo) ? `<div class="em-chips gob-peers"><span class="muted">Otras empresas del grupo en el listado:</span>${peers(g.grupo)}</div>` : ""}`
    : `<p><span class="gob-badge gob-no">Sin grupo en el listado</span> <b>Controlante:</b> ${esc(g.controlante || "—")}</p>`;
  const vinc = (g.vinculos || []).filter((v) => G[v]).map((v) => `<p class="gob-vinc"><span class="muted">Vinculada a ${esc(G[v].nombre)}:</span> ${peers(v) || ""}</p>`).join("");
  const acc = (g.accionistas || []).length ? `<div class="table-wrap"><table class="em-emis gob-acc">
      <thead><tr><th class="l">Accionista</th><th>Participación</th><th class="l">Detalle</th></tr></thead>
      <tbody>${g.accionistas.map((a) => `<tr><td class="l"><b>${esc(a.nombre)}</b></td><td>${esc(a.pct || "—")}</td><td class="l muted">${esc(a.nota || "")}</td></tr>`).join("")}</tbody>
    </table></div>` : "";
  const n = g.nomina;
  const dir = n?.personas?.length
    ? `${personasHTML(n.personas)}<p class="muted gob-nota">Última nómina de autoridades presentada a la CNV: ${esc(fmtFecha(n.fecha))}. ${g.cnv ? `<a href="${esc(n.url || g.cnv)}" target="_blank" rel="noopener">Ver la presentación ↗</a>` : ""}</p>`
    : `<p class="muted gob-nota">La CNV no publica la nómina de esta emisora en formato de datos. ${g.cnv ? `<a href="${esc(g.cnv)}" target="_blank" rel="noopener">Ver sus presentaciones en la CNV ↗</a>` : ""}</p>`;
  const fuentes = (g.fuentes || []).map((f) => `<a href="${esc(f.url)}" target="_blank" rel="noopener">${esc(f.t)}</a>`).join(" · ");
  return `<section class="gob">
    <div class="${titulo}">Grupo económico y accionistas</div>
    <div class="gob-grupo">${cab}${vinc}</div>
    ${ricosHTML(id, gob.ricos)}
    ${acc}
    ${g.nota ? `<p class="gob-nota">${esc(g.nota)}</p>` : ""}
    <div class="${titulo}">Directorio y comisión fiscalizadora</div>
    ${dir}
    <p class="muted gob-fuentes">Accionistas: información a ${esc(g.fecha || "—")}; la composición cambia, verificar en la fuente. ${fuentes ? `Fuentes: ${fuentes}` : ""}</p>
  </section>`;
}

// Últimas noticias del emisor (mismo servicio que la ficha: getNews en market.js).
export async function noticiasEmisor(cont, nombre) {
  if (!cont) return;
  let items = [];
  // Nombre entre comillas (frase exacta): los nombres del panel son limpios, y sin
  // comillas "Pan American Energy" traía cualquier nota de Vaca Muerta. Si la frase
  // exacta no da nada, se reintenta sin comillas (el criterio de la ficha).
  try { items = await getNews(`"${nombre}"`); if (!items.length) items = await getNews(nombre); } catch {}
  items = items.filter((x) => !/[uú]ltimas noticias (de|sobre)/i.test(x.titulo)); // páginas índice de un tema, no notas
  if (!items.length) { cont.remove(); return; }
  // Google Noticias busca en el cuerpo de la nota: primero las que nombran a la
  // empresa en el título, después las que sólo la mencionan (orden estable).
  const norm = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const clave = norm(nombre).split(/\s+/).filter((w) => w.length > 2 && !/^(s\.?a\.?|banco|grupo|compania|provincia|energia|energy)$/.test(w));
  const enTitulo = (x) => clave.some((w) => norm(x.titulo).includes(w));
  items = [...items.filter(enTitulo), ...items.filter((x) => !enTitulo(x))];
  cont.innerHTML = `<div class="em-sub">Noticias <span class="muted gob-nota">· notas de medios especializados que la mencionan</span></div>
    <div class="mae-avisos em-noticias">${items.slice(0, 8).map((x) => `<div class="row">
      <a href="${esc(x.url)}" target="_blank" rel="noopener" title="${esc(x.titulo)}">${esc(x.titulo)}</a>
      <span class="fecha">${x.fuente ? esc(x.fuente) + " · " : ""}${x.fecha ? esc(new Date(x.fecha).toLocaleDateString("es-AR")) : ""}</span>
    </div>`).join("")}</div>`;
}

function monograma(nombre) {
  const w = nombre.replace(/\(.*?\)/g, "").split(/\s+/).filter((x) => x && !/^(de|del|la|las|el|los|y)$/i.test(x));
  const ini = w.length >= 2 ? w[0][0] + w[1][0] : (w[0] || "?").slice(0, 2);
  return ini.toUpperCase();
}

// Nota corta de una calificadora ("FIX SCR" / "Moody's Local") o "—".
function notaAg(e, ag) {
  const c = (e.calificadoras || []).find((x) => x.agencia.startsWith(ag));
  if (!c) return "";
  if (c.lp) return sinArg(c.lp);
  if (c.cp) return sinArg(c.cp) + " CP";
  return "";
}

function notaCorta(e) {
  const r = e.rating || {};
  if (r.lp) return sinArg(r.lp);
  if (r.cp) return sinArg(r.cp) + " CP";
  return "—";
}

/* ------------------------------- estado ----------------------------------- */
const st = { tipo: "all", q: "", sortKey: "puntaje", sortDir: -1 };

function valorOrden(e, k) {
  if (k === "puntaje") return e.puntaje;
  if (k === "nombre") return e.nombre;
  if (k === "nota") return e.puntaje_rating;
  if (k === "fix") return e.pts_fix;
  if (k === "ml") return e.pts_ml;
  return e.metricas?.[k];
}

function filtrar(doc) {
  const q = st.q.trim().toUpperCase();
  let xs = doc.emisores.filter((e) => st.tipo === "all" || e.tipo === st.tipo);
  if (q) {
    xs = xs.filter((e) => e.nombre.toUpperCase().includes(q) || e.entidad.toUpperCase().includes(q) ||
      e.prefijos.some((p) => q.startsWith(p) || p.startsWith(q)) ||
      (e.tickers || []).some((t) => t.ticker.includes(q)));
  }
  const k = st.sortKey, dir = st.sortDir;
  return xs.slice().sort((a, b) => {
    const va = valorOrden(a, k), vb = valorOrden(b, k);
    if (va == null && vb == null) return a.nombre.localeCompare(b.nombre);
    if (va == null) return 1;
    if (vb == null) return -1;
    if (typeof va === "string") return dir * va.localeCompare(vb);
    return dir * (va - vb);
  });
}

/* ------------------------------- render ----------------------------------- */
export async function renderEmisores(app, id, items) {
  app.innerHTML = `<div class="loader"><div class="spin"></div> Cargando emisores…</div>`;
  const marcasP = loadMarcas(); // en paralelo; nunca falla (null si no carga)
  const gobP = loadGobierno();
  let doc;
  try { doc = await loadEmisores(); }
  catch (e) {
    app.innerHTML = `<div class="empty"><h3>No se pudieron cargar los emisores</h3><p class="muted">${esc(e.message)}</p></div>`;
    return;
  }
  const [marcas, gob] = await Promise.all([marcasP, gobP]);
  const sel = id ? doc.emisores.find((e) => e.id === id) : null;
  if (sel && st.tipo !== "all" && sel.tipo !== st.tipo) st.tipo = "all";

  app.innerHTML = `
    <div class="em-head">
      <div>
        <h1>Emisores calificados</h1>
        <p class="muted">Notas de FIX SCR (afiliada de Fitch) y de Moody's Local Argentina, un puntaje propio y los ratios del último informe de calificación de cada emisor. Tocá un emisor para ver su análisis y los links a los informes de cada calificadora.</p>
      </div>
    </div>
    <div class="grupo-tabs" id="em-tipos">
      ${TIPOS.map((t) => {
        const n = doc.emisores.filter((e) => t.k === "all" || e.tipo === t.k).length;
        return `<button data-tipo="${t.k}" class="${t.k === st.tipo ? "active" : ""}">${esc(t.t)}<span class="n">${n}</span></button>`;
      }).join("")}
    </div>
    <div class="toolbar">
      <div class="search">🔎<input id="em-q" placeholder="Buscar emisor o ticker…" value="${esc(st.q)}"></div>
      <span class="em-legend"><i class="em-st ok"></i>sano <i class="em-st warn"></i>atención <i class="em-st bad"></i>débil <span class="em-nd">N/D</span> no informado o no aplica <span class="em-nd">N/S</span> no significativo</span>
    </div>
    <div class="card table-wrap em-table" id="em-tbl"></div>
    <div id="em-panel"></div>
    <p class="em-foot muted">Fuentes: FIX SCR · fixscr.com y Moody's Local Argentina · moodyslocal.com.ar (calificaciones y últimos informes, actualizado ${esc(fmtFecha(doc.generado))}). El rating total y los textos son elaboración propia, no una calificación ni una recomendación.</p>
    ${pieMetodo("emisores", [
      "<b>Notas:</b> las vigentes de FIX SCR y Moody's Local (escala nacional). <b>Ratios:</b> los de la tabla del último informe de calificación, tal cual; el período figura en el panel de cada emisor. El color de cada ratio sigue umbrales fijos (al pasar el mouse por el encabezado).",
      "<b>Rating total</b> (puntaje propio de 0 a 100, no es una calificación) = 60% puntos de la nota (AAA = 100, AA = 90, A = 72, BBB = 50, BB = 28, B = 12…) + 40% promedio de los ratios llevados a 0-100 con umbrales fijos. Con menos de dos ratios, esa parte vale 60. Bajo riesgo desde 80; alto debajo de 60.",
      "<b>Panel:</b> resumen y análisis en palabras propias leyendo el informe; directorio de la nómina de autoridades presentada en la CNV; accionistas y grupo con su fuente; curva de sus ON contra la del sector.",
    ], `${F.fix}, ${F.moodys}, ${F.cnvEmp}, ${F.commons} (fotos)`)}`;

  const pintarTabla = () => {
    const cols = COLS[st.tipo];
    const xs = filtrar(doc);
    const th = (k, t, cls = "", tip = "") => {
      const arrow = st.sortKey === k ? `<span class="arrow">${st.sortDir < 0 ? "▼" : "▲"}</span>` : "";
      return `<th data-k="${k}" class="${cls}"${tip ? ` title="${esc(tip)}"` : ""}>${t} ${arrow}</th>`;
    };
    document.getElementById("em-tbl").innerHTML = `
      <table>
        <thead><tr>
          ${th("nombre", "Emisor", "l")}
          ${th("fix", "FIX", "l", "Nota de FIX SCR (escala nacional, sin el sufijo (arg))")}
          ${th("ml", "Moody's", "l", "Nota de Moody's Local Argentina (escala nacional, sin el sufijo .ar)")}
          ${th("puntaje", "Rating total", "l em-total-h", TIP_TOTAL)}
          ${cols.map((k) => th(k, M[k].t, "", M[k].tip)).join("")}
        </tr></thead>
        <tbody>
          ${xs.map((e) => {
            const rg = RIESGO[e.riesgo];
            return `<tr data-id="${esc(e.id)}" class="${sel && sel.id === e.id ? "em-sel" : ""}">
              <td class="l"><span class="em-emisor">${marca(rg?.s, rg?.t)}<span class="em-mono" aria-hidden="true">${esc(monograma(e.nombre))}</span><span class="em-nombre">${esc(e.nombre)}</span></span></td>
              <td class="l">${notaAg(e, "FIX") ? `<span class="rating ${nvNota(notaAg(e, "FIX"))}">${esc(notaAg(e, "FIX"))}</span>` : `<span class="em-nd">—</span>`}</td>
              <td class="l">${notaAg(e, "Moody") ? `<span class="rating ${nvNota(notaAg(e, "Moody"))}">${esc(notaAg(e, "Moody"))}</span>` : `<span class="em-nd">—</span>`}</td>
              <td class="l">${e.puntaje == null ? `<span class="em-nd">N/D</span>` : `<span class="em-score" title="${esc(`Rating total ${e.puntaje}: nota ${e.pts_fix != null ? "FIX" : "Moody's"} ${e.puntaje_rating ?? "—"} (60%)` + (e.puntaje_metricas != null ? ` + ratios ${e.puntaje_metricas} (40%)` : " + 60 neutro por falta de ratios utilizables (40%)"))}"><span class="em-bar"><i class="${nvPuntaje(e.puntaje)}" style="width:${Math.max(2, e.puntaje)}%"></i></span><b>${e.puntaje}</b></span>`}</td>
              ${cols.map((k) => `<td>${celdaMet(e, k)}</td>`).join("")}
            </tr>`;
          }).join("") || `<tr><td colspan="${4 + cols.length}" class="l muted">Sin resultados.</td></tr>`}
        </tbody>
      </table>`;
    document.querySelectorAll("#em-tbl thead th").forEach((h) => h.addEventListener("click", () => {
      const k = h.dataset.k;
      if (st.sortKey === k) st.sortDir *= -1;
      else { st.sortKey = k; st.sortDir = k === "nombre" || k === "deuda_ebitda" || k === "mora" || k === "deuda_ing" || k === "serv_deuda" || k === "int_ing" ? 1 : -1; }
      pintarTabla();
    }));
    document.querySelectorAll("#em-tbl tbody tr[data-id]").forEach((tr) => tr.addEventListener("click", () => {
      const e = doc.emisores.find((x) => x.id === tr.dataset.id);
      abrir(e, true);
    }));
  };

  const abrir = (e, desdeTabla) => {
    document.querySelectorAll("#em-tbl tr.em-sel").forEach((x) => x.classList.remove("em-sel"));
    const panel = document.getElementById("em-panel");
    if (!e) { panel.innerHTML = ""; history.replaceState(null, "", "#/emisores"); return; }
    document.querySelector(`#em-tbl tr[data-id="${CSS.escape(e.id)}"]`)?.classList.add("em-sel");
    history.replaceState(null, "", "#/emisor/" + encodeURIComponent(e.id));
    panel.innerHTML = panelHTML(e, items, doc, marcas, gob);
    panel.querySelector(".em-close")?.addEventListener("click", () => abrir(null));
    noticiasEmisor(panel.querySelector(".em-news"), e.nombre.replace(/\s*\(.*?\)/g, ""));
    // llegando desde un instrumento: salto directo al panel; desde la tabla, suave
    panel.scrollIntoView(desdeTabla ? { behavior: "smooth", block: "nearest" } : { block: "start" });
  };

  document.getElementById("em-q").addEventListener("input", (ev) => { st.q = ev.target.value; pintarTabla(); });
  document.querySelectorAll("#em-tipos button").forEach((b) => b.addEventListener("click", () => {
    st.tipo = b.dataset.tipo;
    if (!COLS[st.tipo].includes(st.sortKey) && !["puntaje", "nombre", "nota", "fix", "ml"].includes(st.sortKey)) { st.sortKey = "puntaje"; st.sortDir = -1; }
    document.querySelectorAll("#em-tipos button").forEach((x) => x.classList.toggle("active", x === b));
    pintarTabla();
  }));
  pintarTabla();
  if (sel) {
    // que la fila elegida quede a la vista dentro de la tabla (antes de mover la
    // ventana: un scroll programático posterior cancela el de la página)
    const tr = document.querySelector(`#em-tbl tr[data-id="${CSS.escape(sel.id)}"]`);
    const wrap = document.getElementById("em-tbl");
    if (tr && wrap) wrap.scrollTop = Math.max(0, tr.offsetTop - wrap.clientHeight / 3);
    abrir(sel, false);
  } else if (id) {
    document.getElementById("em-panel").innerHTML = `<div class="card em-panel"><p class="muted">No encontré el emisor "${esc(id)}".</p></div>`;
  }
}

// Financieras sin capital regulatorio: la tarjeta de capital pasa a patrimonio/activos.
// Provincias con datos de Moody's: intereses/ingresos y deuda en m. extranjera en lugar de
// servicio de deuda y cobertura, que Moody's no publica.
function panelKeys(e) {
  const m = e.metricas || {};
  const alt = { capital: "pn_activos", serv_deuda: "int_ing", bal_int: "deuda_me" };
  return PANEL[e.tipo].map((k) => (m[k] == null && alt[k] && m[alt[k]] != null ? alt[k] : k));
}

function tarjeta(e, k) {
  const v = e.metricas?.[k];
  const m = M[k];
  const s = m.s(v);
  const sub = e.sub?.[k];
  return `<div class="em-card">
    <div class="em-card-k">${esc(m.t)} <span class="em-q" title="${esc(m.tip)}">?</span></div>
    <div class="em-card-v">${v == null ? `<span class="em-nd">N/D</span>` : esc(fmtMet(k, v))}</div>
    <div class="em-card-bar"><i class="${nvPuntaje(sub)}" style="width:${sub == null ? 0 : Math.max(3, sub)}%"></i></div>
    <div class="em-card-s">${s ? `${marca(s)}${ESTADO_TXT[s]}` : "&nbsp;"}</div>
  </div>`;
}

const ACCION = { confirma: "confirmada", afirma: "afirmada", "en revisión": "en revisión", retira: "retirada", sube: "subida", baja: "bajada", asigna: "asignada", retirada: "retirada", preliminar: "preliminar", "confirma preliminar": "confirmada (preliminar)" };
function accionTxt(r) {
  const a = ACCION[String(r.accion || "").toLowerCase()] || String(r.accion || "").toLowerCase();
  return `nota ${a} el ${fmtFecha(r.fecha)}`;
}

const mayus = (t) => (t ? t[0].toUpperCase() + t.slice(1) : t);

function datosClave(e) {
  const m = e.metricas || {};
  const f = (k, v) => (v == null ? null : fmtMet(k, v));
  const out = [];
  if (e.tipo === "corp") {
    if (m.deuda_neta_ebitda != null) out.push(`Deuda neta/EBITDA ${f("deuda_ebitda", m.deuda_neta_ebitda)}`);
    const rc = m.caja != null && m.deuda_cp > 0 ? m.caja / m.deuda_cp : (m.caja_cp_pct != null ? m.caja_cp_pct / 100 : null);
    if (rc != null) {
      const r = rc;
      out.push(r >= 2 ? `caja e inversiones = ${nf(1).format(r)}x la deuda de corto plazo`
        : `caja e inversiones = ${nf(0).format(r * 100)}% de la deuda de corto plazo`);
    }
    if (m.deuda_cp_pct != null) out.push(`deuda de corto plazo ${nf(1).format(m.deuda_cp_pct)}% del total`);
    if (m.fgo_int != null) out.push(`FGO/intereses ${f("ebitda_int", m.fgo_int)}`);
  } else if (e.tipo === "fin") {
    if (m.pn_activos != null) out.push(`patrimonio/activos ${nf(1).format(m.pn_activos)}%`);
    if (m.prest_dep != null) out.push(`préstamos/depósitos ${nf(1).format(m.prest_dep)}%`);
  } else if (e.tipo === "pub") {
    if (m.res_final != null) out.push(`resultado final/ingresos ${nf(1).format(m.res_final)}%`);
  }
  return out;
}

function panelHTML(e, items, doc, marcas, gob) {
  const r = e.rating || {};
  const rg = RIESGO[e.riesgo];
  const nota = r.lp || r.cp || "—";
  const inf = e.informe;
  const claves = datosClave(e);
  const persp = r.perspectiva && r.perspectiva !== "N.C" ? r.perspectiva : null;
  const propios = (items || []).filter((i) => emisorDeInstrumento(doc, i) === e);
  const emis = (e.emisiones || []).filter((x) => x.rating && !/^\d$/.test(x.rating));
  return `<div class="card em-panel">
    ${marcaHero(e.id, e.nombre, marcas)}
    <div class="em-p-head">
      <div class="em-p-title">
        <h2>${esc(e.nombre)}</h2>
        ${(e.calificadoras || []).map((c) => `<span class="tag rating ${nvNota(c.lp || c.cp)}" title="${esc(c.agencia)}">${esc(c.agencia.split(" ")[0])} ${esc(c.lp || c.cp || "—")}</span>`).join(" ")}
        ${rg ? `<span class="em-riesgo ${rg.s}">${marca(rg.s)}${rg.t}</span>` : ""}
        ${inf ? `<span class="muted">Datos al ${esc(fmtFecha(inf.fecha))}</span>` : ""}
      </div>
      <div class="em-p-total">
        <span class="muted">Rating total <span class="em-q" title="${esc(TIP_TOTAL)}">?</span></span>
        <b>${e.puntaje ?? "—"}</b><span class="muted">/100</span>
        <button class="em-close" title="Cerrar" aria-label="Cerrar">✕</button>
      </div>
    </div>
    <div class="em-cards">${panelKeys(e).map((k) => tarjeta(e, k)).join("")}</div>
    ${e.nota_ratios ? `<p class="em-nota muted">${esc(e.nota_ratios)}</p>` : ""}
    <div class="em-resumen">
      ${marca(rg?.s)}
      <div>
        ${e.resumen ? `<p>${esc(e.resumen)}</p>` : ""}
        <p>${persp ? `<b>Perspectiva ${esc(agPrincipal(e))}: ${esc(persp)}</b> (${esc(accionTxt(r))}).` : `<b>Nota ${esc(agPrincipal(e))}:</b> ${esc(nota)} (${esc(accionTxt(r))}).`}
          ${claves.length ? ` ${esc(mayus(claves.join(" · ")))}.` : ""}
          ${inf?.periodo ? ` <span class="muted">Cifras: ${esc(inf.periodo)} (${esc(e.fuente_metricas || "FIX SCR")}).</span>` : ""}</p>
      </div>
    </div>
    ${e.analisis?.length ? `<details class="em-analisis" open>
      <summary>Análisis operativo</summary>
      <ul>${e.analisis.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
    </details>` : ""}
    ${gobiernoHTML(e.id, gob, doc, { tipo: e.tipo })}
    <div class="em-news"><div class="em-sub">Noticias</div><p class="muted">Buscando noticias…</p></div>
    ${calificadorasHTML(e)}
    ${emis.length ? `<div class="em-sub">Calificaciones FIX de sus emisiones</div>
    <div class="table-wrap"><table class="em-emis">
      <thead><tr><th class="l">Emisión</th><th class="l">Nota</th><th class="l">Perspectiva</th><th class="l">Acción</th><th>Fecha</th></tr></thead>
      <tbody>${emis.map((x) => `<tr>
        <td class="l"><span class="em-concepto" title="${esc(x.concepto)}">${esc(x.concepto)}</span>${(x.tickers || []).map((t) => ` <a class="em-tk" href="#/bond/${esc(t)}">${esc(t)}</a>`).join("")}</td>
        <td class="l"><span class="rating ${nvNota(x.rating)}">${esc(x.rating)}</span></td>
        <td class="l">${esc(x.perspectiva === "N.C" ? "—" : x.perspectiva)}</td>
        <td class="l">${esc(x.accion)}</td>
        <td>${esc(fmtFecha(x.fecha))}</td>
      </tr>`).join("")}</tbody>
    </table></div>` : ""}
    ${bloqueEmisorHTML(doc, items || [], e)}
    ${propios.length ? `<div class="em-sub">Sus instrumentos en el listado</div>
    <div class="em-chips">${propios.map((i) => `<a class="em-tk" href="#/bond/${esc(i.ticker)}" title="${esc(i.nombre)}">${esc(i.tickerD || i.ticker)}${i.calif ? ` <small>${esc(i.calif)}</small>` : ""}</a>`).join("")}</div>` : ""}
  </div>`;
}

const agPrincipal = (e) => (e.pts_fix != null ? "FIX" : "Moody's");

// Una fila por calificadora, con los links a sus informes del emisor.
function calificadorasHTML(e) {
  const cs = e.calificadoras || [];
  if (!cs.length) return "";
  const a = (href, txt, tip) => (href ? `<a class="byma-link" href="${esc(href)}" target="_blank" rel="noopener"${tip ? ` title="${esc(tip)}"` : ""}>${esc(txt)} ↗</a>` : "");
  const links = (c) => (c.agencia.startsWith("FIX")
    ? [a(c.url, "Ficha e informes", "Página del emisor en FIX, con todos sus informes y calificaciones"),
       a(c.informe?.url, "Último informe (PDF)")]
    : [a(c.url, "Último informe", "Página del informe en Moody's Local"),
       a(c.informe?.url, "PDF"),
       a(c.cnv, "Presentación en CNV", "Presentación del último informe en la Autopista de Información Financiera de la CNV (el PDF se descarga desde ahí)"),
       a(c.listado, "Todos los informes", "Listado de informes de emisores de Moody's Local (buscar por nombre)")]).filter(Boolean).join(" ");
  return `<div class="em-sub">Calificadoras e informes</div>
    <div class="table-wrap"><table class="em-emis em-calif">
      <thead><tr><th class="l">Calificadora</th><th class="l">Largo plazo</th><th class="l">Corto plazo</th><th class="l">Perspectiva</th><th class="l">Última acción</th><th class="l">Informes</th></tr></thead>
      <tbody>${cs.map((c) => `<tr>
        <td class="l"><b>${esc(c.agencia)}</b></td>
        <td class="l"><span class="rating ${nvNota(c.lp || "—")}">${esc(c.lp || "—")}</span></td>
        <td class="l">${esc(c.cp || "—")}</td>
        <td class="l">${esc(!c.perspectiva || c.perspectiva === "N.C" ? "—" : c.perspectiva)}</td>
        <td class="l">${esc(c.accion || "—")} · ${esc(fmtFecha(c.fecha))}</td>
        <td class="l em-calif-links">${links(c)}</td>
      </tr>`).join("")}</tbody>
    </table></div>`;
}

// Link al panel del emisor para la ficha de un instrumento (o "" si FIX no lo califica).
export function linkEmisor(e) {
  if (!e) return "";
  const notas = [["FIX", notaAg(e, "FIX")], ["Moody's", notaAg(e, "Moody")]].filter((x) => x[1]).map((x) => `${x[0]} ${x[1]}`).join(" · ");
  return `<a class="byma-link em-link" href="#/emisor/${encodeURIComponent(e.id)}" title="Notas, ratios, análisis y links a los informes de las calificadoras">Emisor: ${esc(e.nombre)} · ${esc(notas)} ↗</a>`;
}
