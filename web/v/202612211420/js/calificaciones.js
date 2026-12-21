// ON por calificación de FIX SCR (#/calificaciones/<familia>): la misma vista
// que "ON por sector" (renderCurvas en sectores.js), pero agrupando las ON
// hard-dollar por FAMILIA de su nota de largo plazo de FIX (AAA, AA, A, BBB,
// BB, B, CCC o menor): scatter TIR vs Mod. Duration, curva de rendimientos de
// cada familia y tabla de desvíos (con la nota exacta de cada ON).
// Por familia y no por nota exacta (2026-09-28, pedido de Fabricio): con notas
// sueltas quedaban grupos de 1-2 ON (AA+, A-, BBB, BB, BB-) sin curva o con una
// curva trazada por dos puntos; por familia todas pasan de 3 ON salvo CCC o menor.
//
// Nota de cada ON (de data/emisores.json, que arma tools/fix_emisores.py):
//   1. la de la CLASE, si FIX la califica (`tickers[].nivel === "emision"`);
//   2. si no, la de largo plazo del EMISOR en FIX;
//   3. si FIX no califica al emisor, la de largo plazo de Moody's Local
//      (pedido de Fabricio, 2026-09-28). Las dos usan la escala nacional con
//      las mismas letras (AAA.ar ~ AAA(arg)), así que la equivalencia es directa.
// Las ON sin ninguna de las dos (Clisa, TGS) no entran: se listan al pie de
// "Todas las calificaciones". No se usa la columna Calificación de la planilla
// (es la misma información, pero sin decir de qué agencia viene cada nota).
//
// Colores de "Todas": la misma paleta categórica validada de sectores, en su
// orden, asignada en orden de la escala a las familias con curva propia (3+ ON);
// el resto va en gris. Como en sectores, la identidad no depende sólo del
// color: leyenda con nombre, tooltip con la familia y resaltado por familia.

import { loadEmisores, emisorDeInstrumento } from "@clubfci/js/emisores.js";
import { renderCurvas, sectorDe, esValido, COLORES_SECTOR, pieCurvas } from "@clubfci/js/sectores.js";
import { CFG } from "@clubfci/js/config.js";

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const slugSector = (s) => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const base = (r) => String(r || "").replace(/\(.*?\)/g, "").replace(/\.ar$/, "").replace(/^ML\s+/, "").trim();

// Escala de largo plazo de FIX, de mejor a peor (lo que no esté acá no es una nota de LP).
export const ESCALA = ["AAA", "AA+", "AA", "AA-", "A+", "A", "A-", "BBB+", "BBB", "BBB-",
  "BB+", "BB", "BB-", "B+", "B", "B-", "CCC", "CC", "C", "RD", "D", "E"];

// Familias (orden de las pestañas): la nota sin el +/-; de CCC para abajo, una sola.
export const FAMILIAS = ["AAA", "AA", "A", "BBB", "BB", "B", "CCC o menor"];
export function familia(nota) {
  const n = String(nota || "").replace(/[+-]$/, "");
  if (FAMILIAS.includes(n)) return n;
  return ESCALA.includes(nota) ? "CCC o menor" : null;   // CCC, CC, C, RD, D, E
}

const TODAS = "Todas las calificaciones";
const slug = (s) => (s === TODAS ? "todas" : slugSector(s));

// { nota, nivel: "clase" | "emisor", agencia: "FIX" | "Moody's", emisor } o null
// si ni FIX ni Moody's Local califican la ON.
export function notaON(doc, inst) {
  const e = emisorDeInstrumento(doc, inst);
  if (!e) return null;
  const tks = [inst.tickerO, inst.ticker, inst.tickerD].filter(Boolean).map((t) => t.toUpperCase());
  const t = (e.tickers || []).find((x) => tks.includes(x.ticker));
  if (t && t.nivel === "emision" && t.calif) return { nota: base(t.calif), nivel: "clase", agencia: "FIX", emisor: e };
  const lpDe = (ag) => base((e.calificadoras || []).find((c) => c.agencia.startsWith(ag))?.lp);
  const fix = lpDe("FIX");
  if (fix) return { nota: fix, nivel: "emisor", agencia: "FIX", emisor: e };
  const ml = lpDe("Moody");
  return ml ? { nota: ml, nivel: "emisor", agencia: "Moody's", emisor: e } : null;
}

export async function renderCalificaciones(app, items, key) {
  app.innerHTML = `<div class="loader"><div class="spin"></div> Cargando calificaciones…</div>`;
  let doc;
  try { doc = await loadEmisores(); }
  catch (e) {
    app.innerHTML = `<div class="empty"><h3>No se pudieron cargar las calificaciones</h3><p class="muted">${esc(e.message)}</p></div>`;
    return;
  }

  const grupos = {}, sinNota = [];
  for (const x of items) {
    if (x.grupo !== "on" || x.dolarLinked) continue;
    const n = notaON(doc, x);
    const s = sectorDe(doc, x);
    if (!n) { sinNota.push({ x, s }); continue; }
    const fam = familia(n.nota);
    if (!fam) { sinNota.push({ x, s }); continue; }                // nota que no es de la escala de LP
    const g = (grupos[fam] ||= { validos: [], fuera: [] });
    const p = { ...x, calif: n.nota, _nivel: n.nivel, _agencia: n.agencia, _emisor: n.emisor.nombre, _emisorId: n.emisor.id,
      _sectorOn: s?.sector || "", _grupo: fam };
    (esValido(x) ? g.validos : g.fuera).push(p);
  }
  const lista = FAMILIAS.filter((f) => grupos[f]);
  const conCurva = lista.filter((s) => grupos[s].validos.length >= CFG.sectores.minCurvaSector);
  const color = new Map(conCurva.map((s, i) => [s, COLORES_SECTOR[i] || null]).filter(([, c]) => c));

  // Pie de "Todas": ON que quedan afuera por no tener nota de FIX ni de Moody's, por emisor.
  const porEmisor = new Map();
  for (const { x, s } of sinNota) {
    const e = emisorDeInstrumento(doc, x);
    const k = e?.nombre || s?.emisor || "Sin emisor identificado";
    if (!porEmisor.has(k)) porEmisor.set(k, { id: e?.id, tks: [] });
    porEmisor.get(k).tks.push(x);
  }
  const nMl = lista.reduce((a, f) => a + [...grupos[f].validos, ...grupos[f].fuera].filter((p) => p._agencia === "Moody's").length, 0);
  const pieTodos = (nMl ? `<p class="sec-nota muted">${nMl} ON de emisores que FIX no califica van con la nota de Moody's Local (misma escala nacional: AAA.ar equivale a AAA(arg)); en la tabla figuran como "Moody's".</p>` : "") +
    (porEmisor.size ? `<p class="sec-nota muted">Sin calificación de FIX ni de Moody's Local, no entran (${sinNota.length}): ${[...porEmisor].map(([nom, v]) =>
    `${v.id ? `<a href="#/emisor/${encodeURIComponent(v.id)}">${esc(nom)}</a>` : esc(nom)} (${v.tks.map((x) => `<a href="#/bond/${esc(x.ticker)}">${esc(x.tickerD || x.ticker)}</a>`).join(", ")})`).join(" · ")}.</p>` : "");

  renderCurvas(app, {
    key, grupos, lista, todos: TODAS, color, ruta: "#/calificaciones", slug,
    titulo: "ON por calificación",
    intro: "TIR contra Mod. Duration de las ON hard-dollar agrupadas por familia de su nota de largo plazo de FIX SCR (escala nacional): la de la clase cuando FIX la califica y, si no, la del emisor; si FIX no califica al emisor, la equivalente de Moody's Local. Cada familia junta la nota con su + y su − (AA = AA+, AA y AA−). Cada familia tiene su curva de rendimientos: comparándolas se ve cuánto rinde de más cada escalón de riesgo a igual duration. Una ON por encima de la curva de su familia rinde más de lo que su duration sugiere para esa calificación; por debajo, rinde menos. Tocá un punto para ir al bono.",
    grupoSingular: "calificación", grupoPlural: "Calificaciones", grupoTitulo: "Familia", verGrupo: "ver calificación",
    esteGrupo: "esta calificación", etiquetaPuntos: "ON de esta familia",
    vacio: "Esta calificación no tiene ON suficientes con TIR y duration válidas para trazar una curva (hacen falta 2).",
    cols: [
      ["Sector", (p) => (p._sectorOn ? `<a href="#/sectores/${slugSector(p._sectorOn)}">${esc(p._sectorOn)}</a>` : "—")],
      [`<span title="Nota de largo plazo: la de la clase si FIX la califica; si no, la del emisor en FIX; si FIX no lo califica, la de Moody's Local">Nota</span>`,
        (p) => `${esc(p.calif)} <span class="muted" title="${p._agencia === "Moody's" ? "Nota del emisor en Moody's Local: FIX no lo califica" : p._nivel === "clase" ? "Nota de FIX de la clase (emisión)" : "Nota de FIX del emisor: no califica esta clase por separado"}">${p._agencia === "Moody's" ? "Moody's" : `FIX ${p._nivel}`}</span>`],
    ],
    resumen: true, inicioTodos: true,
    pieTodos,
    pie: pieCurvas("sectores", "<b>Nota:</b> la de largo plazo de la clase en FIX SCR; si FIX no la califica por separado, la del emisor en FIX; si FIX no califica al emisor, la de Moody's Local (misma escala nacional). Se agrupa por familia: AA = AA+, AA y AA−."),
  });
}
