// Calendario de pagos (#/calendario/<AAAA-MM>): cada mes en formato calendario, con los
// pagos de cada día (ON y bonos) y una I (interés) o C+I (capital e intereses) al lado.
// Al pasar el mouse por un pago, ventanita con los montos en base 100 (% del VN
// original: Capital = amortización, Interés = cupón). En celular no hay hover: se toca el día y
// el detalle sale debajo del calendario.
//
// Cada cronograma se calcula acá mismo con `cashflowApp` desde los términos del instrumento
// (datos/flujos.csv), igual que en el detalle del bono. Los montos vienen "por cada 100 de VN
// original" y se muestran tal cual (base 100).
//
// Pagos en fin de semana: los cronogramas traen la fecha NOMINAL del cupón (un tercio cae en
// sábado o domingo) pero se cobran el día hábil siguiente, así que se pasan al lunes y el
// popup avisa. No se contemplan feriados (no hay calendario de feriados en el proyecto).
import { cashflowApp } from "@clubfci/js/flujo.js";
import { pieMetodo, F } from "@clubfci/js/metodologia.js";

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

const MESES = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
const DIAS = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
const DIAS_LARGO = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const MAX_POR_DIA = 6;   // chips visibles por día; el resto se ve en el detalle del día

const GRUPOS = [
  { k: "all", t: "Todos" },
  { k: "on", t: "ON Hard Dollar" },
  { k: "sob", t: "Soberanos y Subsoberanos" },
  { k: "dl", t: "ON Dólar Linked" },
];

let grupoSel = "all";
let diaSel = null;           // ISO del día elegido (detalle debajo del calendario)

/* ------------------------------ fechas y montos ----------------------------- */
const pad = (n) => String(n).padStart(2, "0");
const isoDe = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`;
const isoLocal = (dt) => isoDe(dt.getFullYear(), dt.getMonth(), dt.getDate());
const dtDe = (iso) => { const [y, m, d] = iso.split("-").map(Number); return new Date(y, m - 1, d); };
const corta = (iso) => { const [, m, d] = iso.split("-"); return `${d}/${m}`; };
const larga = (iso) => `${DIAS_LARGO[dtDe(iso).getDay()]} ${corta(iso)}/${iso.slice(0, 4)}`;

// Sábado o domingo -> lunes siguiente (el pago se hace el día hábil posterior).
function aHabil(iso) {
  const dt = dtDe(iso), w = dt.getDay();
  if (w === 6) dt.setDate(dt.getDate() + 2);
  else if (w === 0) dt.setDate(dt.getDate() + 1);
  return isoLocal(dt);
}

// Base 100 (% del VN original): hasta 4 decimales y sin ceros de más (10, 2, 3.75, 0.24).
function base100(v) {
  return v.toFixed(4).replace(/\.?0+$/, "");
}

/* ------------------------------ cronogramas -------------------------------- */
// Eventos de pago de todos los instrumentos, indexados por día efectivo de cobro.
// -> Map<ISO, [{ item, nominal, capital, interes }]>  (capital/interés por cada 100 de VN)
function armarEventos(items) {
  const porDia = new Map();
  const hoy = new Date();
  const desde = isoDe(hoy.getFullYear(), hoy.getMonth() - 1, 1);   // desde el 1° del mes anterior
  const sumar = (item, nominal, amort, interes) => {
    if (nominal < desde || (!(amort > 0) && !(interes > 0))) return;
    const dia = aHabil(nominal);
    if (!porDia.has(dia)) porDia.set(dia, []);
    porDia.get(dia).push({ item, nominal, capital: amort > 0 ? amort : 0, interes: interes > 0 ? interes : 0 });
  };
  // cada instrumento arma su cronograma desde sus términos (los mismos del detalle)
  for (const it of items) {
    let fl;
    try { fl = cashflowApp(it.generado, hoy).flows; } catch { continue; }
    for (const f of fl) sumar(it, isoLocal(f.fecha), f.amort, f.interes);
  }
  for (const evs of porDia.values()) {
    evs.sort((a, b) => (a.item.tickerD || a.item.ticker).localeCompare(b.item.tickerD || b.item.ticker));
  }
  return porDia;
}

const tk = (it) => it.tickerD || it.ticker;
const tipo = (e) => (e.capital > 0 && e.interes > 0 ? "C+I" : e.capital > 0 ? "C" : "I");
const montos = (e) => [e.capital > 0 ? `Capital: ${base100(e.capital)}` : "", e.interes > 0 ? `Interés: ${base100(e.interes)}` : ""].filter(Boolean);

/* --------------------------------- vista ----------------------------------- */
let _pop = null;
function pop() {
  if (!_pop) {
    _pop = document.createElement("div");
    _pop.className = "cal-pop";
    _pop.setAttribute("role", "tooltip");
    document.body.appendChild(_pop);
  }
  return _pop;
}
const ocultarPop = () => { if (_pop) _pop.classList.remove("on"); };
window.addEventListener("hashchange", ocultarPop);

function popHTML(e, dia) {
  const movido = e.nominal !== dia;
  return `<div class="cal-pop-t"><b>${esc(tk(e.item))}</b> · ${esc(e.item.nombre)}</div>
    <div class="cal-pop-f">Pago: ${larga(dia)}${movido ? `<br><span class="muted">vence ${larga(e.nominal)}; cae en fin de semana, se paga el día hábil siguiente</span>` : ""}</div>
    <div class="cal-pop-m">${montos(e).map((m) => `<span>${m}</span>`).join("")}</div>`;
}

function posicionarPop(ev) {
  const p = pop();
  const w = p.offsetWidth, h = p.offsetHeight, M = 14;
  let x = ev.clientX + M, y = ev.clientY + M;
  if (x + w > innerWidth - 8) x = Math.max(8, ev.clientX - w - M);
  if (y + h > innerHeight - 8) y = Math.max(8, ev.clientY - h - M);
  p.style.left = x + "px";
  p.style.top = y + "px";
}

function parseMes(ym) {
  const hoy = new Date();
  const m = /^(\d{4})-(\d{2})$/.exec(ym || "");
  if (m && +m[2] >= 1 && +m[2] <= 12) return { y: +m[1], m: +m[2] - 1 };
  return { y: hoy.getFullYear(), m: hoy.getMonth() };
}
const ymDe = (y, m) => { const d = new Date(y, m, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };

export async function renderCalendario(app, items, ym) {
  ocultarPop();
  const { y, m } = parseMes(ym);
  const hoyISO = isoLocal(new Date());

  app.innerHTML = `<div class="loader"><div class="spin"></div> Armando el calendario de pagos…</div>`;
  const aviso = "";
  const eventos = armarEventos(items);

  const delGrupo = (e) => grupoSel === "all" || e.item.grupo === grupoSel;
  const pagosMes = (g) => {
    let n = 0;
    for (const [d, evs] of eventos) if (d.startsWith(ymDe(y, m))) n += evs.filter((e) => g === "all" || e.item.grupo === g).length;
    return n;
  };

  const pintar = () => {
    const prefijo = ymDe(y, m);
    const primero = new Date(y, m, 1);
    const offset = (primero.getDay() + 6) % 7;           // lunes = 0
    const ndias = new Date(y, m + 1, 0).getDate();
    const filas = Math.ceil((offset + ndias) / 7);
    let nPagos = 0, nDias = 0;

    let celdas = "";
    for (let c = 0; c < filas * 7; c++) {
      const dnum = c - offset + 1;
      const wd = c % 7;                                    // 5, 6 = sáb, dom
      if (dnum < 1 || dnum > ndias) { celdas += `<div class="cal-day otro"></div>`; continue; }
      const iso = isoDe(y, m, dnum);
      const evs = (eventos.get(iso) || []).filter(delGrupo);
      if (evs.length) { nPagos += evs.length; nDias++; }
      const vis = evs.slice(0, MAX_POR_DIA);
      celdas += `<div class="cal-day${wd > 4 ? " finde" : ""}${iso === hoyISO ? " hoy" : ""}${iso === diaSel ? " sel" : ""}${evs.length ? " con" : ""}" data-d="${iso}">
        <div class="cal-top"><span class="cal-n">${dnum}</span>${evs.length ? `<span class="cal-cnt" title="${evs.length} pago${evs.length > 1 ? "s" : ""}">${evs.length}</span>` : ""}</div>
        <div class="cal-evs">${vis.map((e) => `<a class="cal-ev" href="#/bond/${encodeURIComponent(e.item.ticker)}" data-d="${iso}" data-k="${eventos.get(iso).indexOf(e)}">
            <b>${esc(tk(e.item))}</b><i class="cal-t t-${tipo(e) === "I" ? "i" : "ci"}">${tipo(e)}</i></a>`).join("")}
          ${evs.length > vis.length ? `<button class="cal-mas" data-d="${iso}">+${evs.length - vis.length} más</button>` : ""}</div>
      </div>`;
    }

    document.getElementById("cal-body").innerHTML = `
      <div class="cal-bar">
        <div class="cal-nav">
          <a class="cal-btn" href="#/calendario/${ymDe(y, m - 1)}" aria-label="Mes anterior">‹</a>
          <h2 class="cal-mes">${MESES[m]} ${y}</h2>
          <a class="cal-btn" href="#/calendario/${ymDe(y, m + 1)}" aria-label="Mes siguiente">›</a>
          <a class="cal-hoy" href="#/calendario">Hoy</a>
        </div>
        <span class="chip">${nPagos} pago${nPagos === 1 ? "" : "s"} · ${nDias} día${nDias === 1 ? "" : "s"}</span>
      </div>
      <div class="card cal-card">
        <div class="cal-grid cal-head">${DIAS.map((d, i) => `<div class="${i > 4 ? "finde" : ""}">${d}</div>`).join("")}</div>
        <div class="cal-grid cal-cells" id="cal-cells">${celdas}</div>
      </div>
      <p class="cal-leyenda muted"><span class="cal-t t-i">I</span> sólo interés · <span class="cal-t t-ci">C+I</span> capital e intereses.
        Pasá el mouse por un pago para ver los montos (base 100: % del VN original); tocá un día para ver el detalle.</p>
      <div id="cal-det"></div>`;
    pintarDetalle();

    const cells = document.getElementById("cal-cells");
    const evDe = (a) => eventos.get(a.dataset.d)[+a.dataset.k];
    cells.addEventListener("mouseover", (ev) => {
      const a = ev.target.closest(".cal-ev");
      if (!a) return;
      const p = pop();
      p.innerHTML = popHTML(evDe(a), a.dataset.d);
      p.classList.add("on");
      posicionarPop(ev);
    });
    cells.addEventListener("mousemove", (ev) => { if (ev.target.closest(".cal-ev")) posicionarPop(ev); });
    cells.addEventListener("mouseout", (ev) => { if (ev.target.closest(".cal-ev") && !ev.relatedTarget?.closest?.(".cal-ev")) ocultarPop(); });
    cells.addEventListener("focusin", (ev) => {
      const a = ev.target.closest?.(".cal-ev");
      if (!a) return;
      const r = a.getBoundingClientRect();
      const p = pop();
      p.innerHTML = popHTML(evDe(a), a.dataset.d);
      p.classList.add("on");
      posicionarPop({ clientX: r.right, clientY: r.top });
    });
    cells.addEventListener("focusout", ocultarPop);
    // tocar/clickear un día (fuera de los links de cada bono) abre su detalle
    cells.addEventListener("click", (ev) => {
      if (ev.target.closest(".cal-ev")) return;
      const day = ev.target.closest(".cal-day[data-d]");
      if (!day || !day.classList.contains("con")) return;
      diaSel = diaSel === day.dataset.d ? null : day.dataset.d;
      cells.querySelectorAll(".cal-day.sel").forEach((x) => x.classList.remove("sel"));
      if (diaSel) day.classList.add("sel");
      pintarDetalle(true);
    });
  };

  const pintarDetalle = (scroll) => {
    const box = document.getElementById("cal-det");
    if (!box) return;
    const dia = diaSel && diaSel.startsWith(ymDe(y, m)) ? diaSel : null;
    const evs = dia ? (eventos.get(dia) || []).filter(delGrupo) : [];
    if (!evs.length) { box.innerHTML = ""; return; }
    box.innerHTML = `<div class="em-sub">Pagos del ${larga(dia)} (${evs.length})</div>
      <div class="card table-wrap"><table class="sec-table cal-det-t">
        <thead><tr><th class="l">Instrumento</th><th class="l">Pago</th><th>Capital</th><th>Interés</th><th>Total</th></tr></thead>
        <tbody>${evs.map((e) => `<tr>
          <td class="l"><a href="#/bond/${encodeURIComponent(e.item.ticker)}"><b>${esc(tk(e.item))}</b></a> <span class="muted">${esc(e.item.nombre)}</span></td>
          <td class="l"><span class="cal-t t-${tipo(e) === "I" ? "i" : "ci"}">${tipo(e)}</span>${e.nominal !== dia ? ` <span class="muted" title="Vence ${larga(e.nominal)}; cae en fin de semana, se paga el día hábil siguiente">(vence ${corta(e.nominal)})</span>` : ""}</td>
          <td>${e.capital > 0 ? base100(e.capital) : "—"}</td><td>${e.interes > 0 ? base100(e.interes) : "—"}</td><td>${base100(e.capital + e.interes)}</td>
        </tr>`).join("")}</tbody></table></div>`;
    if (scroll) box.scrollIntoView({ behavior: "smooth", block: "nearest" });
  };

  app.innerHTML = `
    <div class="em-head"><div>
      <h1>Calendario de pagos</h1>
      <p class="muted">Cuándo paga cada ON y bono: <b>I</b> = interés, <b>C+I</b> = capital e intereses. Fechas de cobro según el flujo de fondos de cada instrumento.</p>
    </div></div>
    <div class="grupo-tabs" id="cal-grupos">
      ${GRUPOS.map((g) => `<button data-g="${g.k}" class="${g.k === grupoSel ? "active" : ""}">${esc(g.t)}<span class="n">${pagosMes(g.k)}</span></button>`).join("")}
    </div>
    ${aviso ? `<p class="sec-nota muted">⚠️ ${esc(aviso)}</p>` : ""}
    <div id="cal-body"></div>
    <p class="sec-nota muted">Los pagos que caen en sábado o domingo se muestran el lunes siguiente (se cobran el día hábil posterior); no se contemplan feriados. Los instrumentos dólar-linked pagan en pesos al tipo de cambio A3500: los montos son sobre el VN en dólares.</p>
    ${pieMetodo("calendario", [
      "Fechas y montos del cronograma de cada instrumento (el mismo flujo de la ficha), en <b>base 100</b>: lo que paga cada 100 de valor nominal original. Capital = amortización; Interés = cupón (tasa × capital vigente × días ÷ base).",
      "Fines de semana: el pago se muestra el lunes siguiente. No se contemplan feriados.",
      "Para ver cuántos dólares pagan en total las ON por mes (monto en circulación × cronograma), ir a <a href=\"#/liquidez/calendario\">Liquidez → Calendario de pagos</a>.",
    ], `cronogramas de los prospectos y avisos de pago (${F.mae}, BYMA); ${F.bcra} para los dólar-linked`)}`;
  document.querySelectorAll("#cal-grupos button").forEach((b) => b.addEventListener("click", () => {
    grupoSel = b.dataset.g;
    document.querySelectorAll("#cal-grupos button").forEach((x) => x.classList.toggle("active", x === b));
    pintar();
  }));
  pintar();
}
