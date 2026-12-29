// Metodología y fuentes de la sección Liquidez (#/liquidez/metodo?ancla).
// Explica de dónde sale cada dato y cómo se calcula cada número de las sub-pestañas, y muestra en vivo
// los controles de calidad (ON sin monto, duplicadas, montos que difieren entre fuentes, cronogramas que
// no coinciden con BYMA, conversión del EBITDA de cada emisor).

import { subNav } from "@clubfci/js/liquidez.js";
import { cargarBase, controlResidual, pagosEnVentana, esHD, hoyISO, fmt, esc, mm, fecha, link, conversionTxt, FUENTES } from "@clubfci/js/liquidez_datos.js";

export async function renderMetodo(app) {
  app.innerHTML = `<div class="loader"><div class="spin"></div> Cargando metodología…</div>`;
  let base;
  try { base = await cargarBase(); } catch (e) {
    app.innerHTML = `<div class="empty"><h3>No se pudo cargar</h3><p class="muted">${esc(e.message)}</p></div>`;
    return;
  }
  const { uni, montos, liq } = base;
  const hd = uni.items.filter(esHD);
  const M = montos.items;
  const sinMonto = hd.filter((x) => !M[x.ticker]);
  const dups = hd.filter((x) => M[x.ticker]?.fuente === "duplicado");
  const deTablero = hd.filter((x) => M[x.ticker]?.fuente === "tablero");
  const manuales = hd.filter((x) => M[x.ticker]?.fuente === "manual");
  const difieren = hd.filter((x) => M[x.ticker]?.fuente === "ficha" && M[x.ticker].mto_tablero && Math.abs(M[x.ticker].vn / M[x.ticker].mto_tablero - 1) > 0.03)
    .sort((a, b) => Math.abs(M[b.ticker].vn - M[b.ticker].mto_tablero) - Math.abs(M[a.ticker].vn - M[a.ticker].mto_tablero));
  const residual = controlResidual(uni, montos, hoyISO());
  const { canceladas } = pagosEnVentana(uni, montos, hoyISO(), hoyISO());
  const ej = liq.emisores.find((e) => e.id === "genneia" && e.calificadora?.a3500_promedio) || liq.emisores.find((e) => e.calificadora?.a3500_promedio);
  const ejemplo = (ej ? `Ejemplo: ${esc(ej.nombre)} (${esc(ej.calificadora.fuente)}, tabla en pesos, moneda funcional dólar): EBITDA de ARS ${fmt((ej.ebitda_usd * ej.calificadora.a3500_promedio) / 1e6, 0)} millones ÷ A3500 promedio de los 12 meses (${fmt(ej.calificadora.a3500_promedio, 2)}) = US$ ${mm(ej.ebitda_usd)} M. ` : "") +
    "Control: el informe de FIX de YPF trae la tabla en pesos (EBITDA ARS 7.160.945 millones al 31/03/2026) y también en dólares (US$ 5.358 M); pesos ÷ A3500 promedio (1.336,88) da US$ 5.356 M, 0,04% de diferencia, así que la regla reproduce la conversión de la calificadora. Con el A3500 de cierre (1.382) habría dado 5.182 M.";
  const conSaldosInf = liq.emisores.filter((e) => e.saldos?.fuente === "calificadora");
  const conEjercicio = liq.emisores.filter((e) => e.calificadora?.flujos_ejercicio && Object.keys(e.calificadora.flujos_ejercicio).length);

  app.innerHTML = `
    <div class="em-head"><div>
      ${subNav("metodo")}
      <h1>Metodología y fuentes</h1>
      <p class="muted">Cómo se arma cada número de la sección Liquidez, de dónde sale cada dato y qué controles se hacen. Proyecto con fines educativos: la idea es que cualquiera pueda reconstruir y verificar cada cifra.</p>
    </div></div>

    <div class="card sec-card lv-notas">
      <h3>Fuentes</h3>
      <div class="table-wrap"><table class="sec-table">
        <thead><tr><th class="l">Dato</th><th class="l">Fuente</th><th class="l">Cómo se obtiene</th><th class="l">Actualización</th></tr></thead>
        <tbody>
          <tr><td class="l">Cronograma de pagos de cada ON (fechas, tasa, amortizaciones)</td><td class="l">Prospectos y avisos de pago (${link(FUENTES.mae, "MAE")}, BYMA), cargados en las planillas del Club de Bonos-FCI</td><td class="l">El mismo cronograma con el que la app calcula TIR y duration (js/flujo.js), por cada 100 de valor nominal original</td><td class="l">Al cargar o corregir una ON (tools/on.mjs)</td></tr>
          <tr><td class="l">Monto en circulación de cada ON</td><td class="l">${link(FUENTES.ficha, "BYMA – ficha técnica")} (campos montoNominal y montoResidual)</td><td class="l">Consulta por ticker. Descuenta recompras y suma reaperturas. Si BYMA no tiene el ticker: ${link(FUENTES.tablero, "tablero de BYMA Educa")} (monto de emisión original) o carga manual con el aviso que la respalda</td><td class="l">tools/montos_on.py; datos de ${fecha(montos.generado)}</td></tr>
          <tr><td class="l">Caja, inversiones corrientes, deuda financiera, patrimonio neto, intangibles</td><td class="l">${link(FUENTES.cnv, "CNV – estados contables")} (Excel de la presentación; unidad declarada en la presentación AIF)</td><td class="l">Último balance (consolidado si lo hay): rubros 1122500 + 1122300 (liquidez), 2322200 y 2312300 (deuda financiera corriente y no corriente), 2299999 (patrimonio neto total), 1110200 (activos intangibles). Si el Excel no trae los rubros, la unidad declarada no cierra o la liquidez es menos de la mitad de la del informe (le faltan inversiones o es el balance individual de un grupo), se usan caja, deuda y patrimonio de la tabla del informe de la calificadora (${conSaldosInf.length} emisores: ${esc(conSaldosInf.map((e) => e.nombre).join(", ") || "ninguno")})</td><td class="l">tools/liquidez_emisores.py; datos de ${fecha(liq.generado)}</td></tr>
          <tr><td class="l">EBITDA, flujo de caja operativo, CAPEX, intereses, deuda de corto plazo del año móvil</td><td class="l">Último informe de ${link(FUENTES.fix, "FIX SCR")} o ${link(FUENTES.moodys, "Moody's Local")} (tabla "Resumen Financiero")</td><td class="l">Primera columna de la tabla (año móvil), en la unidad que declara la tabla. Si el informe trae la tabla también en dólares, se usa esa (la calificadora la convierte trimestre a trimestre); lo que le falte, de la tabla en pesos. El bloque de flujo de caja se lee aunque siga en la página siguiente. Si un flujo del año móvil falta o es inconsistente (menor que el del trimestre que contiene), se usa el del último ejercicio completo y se marca (${conEjercicio.length} emisores: ${esc(conEjercicio.map((e) => e.nombre + " (" + Object.keys(e.calificadora.flujos_ejercicio).join(", ") + ")").join("; ") || "ninguno")})</td><td class="l">Con cada informe nuevo de la calificadora</td></tr>
          <tr><td class="l">Deuda neta/EBITDA y EBITDA/intereses (apalancamiento)</td><td class="l">Ratios publicados en la misma tabla de FIX o Moody's</td><td class="l">Tal cual los publica la calificadora</td><td class="l">tools/fix_emisores.py</td></tr>
          <tr><td class="l">Tipo de cambio</td><td class="l">${link(FUENTES.bcra, "BCRA – Comunicación A 3500")} (API de estadísticas cambiarias)</td><td class="l">Cierre: último día hábil ≤ fecha. Promedio: media simple de los días hábiles de los 12 meses</td><td class="l">Con cada corrida</td></tr>
        </tbody></table></div>
    </div>

    <div class="card sec-card lv-notas" id="m-vencimientos">
      <h3>Vencimientos de ON y liquidez</h3>
      <ul>
        <li><b>Pagos de ON 12m</b> = Σ (cupón + amortización por cada 100 de VN original) × VN base ÷ 100, para cada ON hard-dollar del emisor con fecha de pago entre hoy y dentro de 12 meses. <b>VN base</b> = capital vigente según BYMA (montoResidual) ÷ % de capital vigente según nuestro cronograma; para una ON sin amortizar es directamente el monto en circulación. Así manda lo que BYMA informa que sigue vivo (descuenta recompras, rescates y canjes) y el cronograma solo reparte cuándo se paga.</li>
        <li><b>Liquidez</b> = (efectivo y equivalentes + activos financieros corrientes) × unidad declarada ÷ A3500 del cierre del balance.</li>
        <li><b>Cobertura</b> = liquidez ÷ pagos de ON 12m. <b>Pagos/EBITDA</b> = pagos de ON 12m ÷ EBITDA del año móvil.</li>
        <li><b>EBITDA en dólares:</b> si la tabla de la calificadora está en dólares, directo. Si está en pesos: con moneda funcional dólar (la empresa lleva su contabilidad en dólares y la calificadora la pasó a pesos trimestre a trimestre), ÷ A3500 promedio de los 12 meses; con moneda funcional peso (estados ajustados por inflación, NIC 29: el año móvil ya está en pesos del cierre), ÷ A3500 de cierre. La moneda funcional se toma de lo que dice el propio informe. ${ejemplo}</li>
        <li><b>Zonas:</b> las del gráfico original de Ricardo Contreras Páez: fuerte = cobertura ≥ 2x y pagos/EBITDA ≤ 25%; débil = cobertura ≤ 1x y pagos/EBITDA ≥ 50%.</li>
        <li><b>Emisores incluidos:</b> los corporativos con al menos una ON hard-dollar en el universo y balance en la CNV (${liq.emisores.length}). Bancos, financieras y sector público quedan afuera: su EBITDA no es comparable.</li>
      </ul>
    </div>

    <div class="card sec-card lv-notas" id="m-calendario">
      <h3>Calendario de pagos</h3>
      <ul>
        <li>Mismos pagos que arriba, para todas las ON hard-dollar del universo (${hd.length} vigentes) y no solo las de emisores corporativos: incluye bancos y financieras.</li>
        <li><b>Capital al vencimiento</b> = la amortización de la última fecha de pago de cada ON; <b>amortización parcial</b> = las anteriores; <b>renta</b> = intereses (tasa del período × capital vigente antes del pago × días / base).</li>
        <li><b>Ley:</b> la del universo (ARG o NY); si no está cargada figura como "sin dato".</li>
        <li><b>Emisor:</b> el de la app si tiene calificación (por prefijo de ticker); si no, el nombre de la ficha de BYMA.</li>
      </ul>
    </div>

    <div class="card sec-card lv-notas" id="m-estres">
      <h3>Estrés: si se cierra el mercado</h3>
      <ul>
        <li><b>Servicio de 12 meses sin refinanciar</b> = deuda financiera de corto plazo (tabla del informe, sin arrendamientos; si falta, pasivos financieros corrientes del balance) + intereses del año móvil (tabla del informe, o EBITDA ÷ cobertura de intereses; sin informe, los cupones de sus ON de los próximos 12 meses).</li>
        <li><b>Meses</b> = 12 × liquidez ÷ servicio. <b>Cobertura</b> = (EBITDA − 40% del CAPEX del año móvil) ÷ servicio: el 40% como CAPEX de mantenimiento es el supuesto del gráfico original, igual para todos.</li>
        <li>El original muestra la probabilidad de que la cobertura sea menor a 1 con una simulación del EBITDA (volatilidad 2022-2025, ajuste bayesiano por grupo). No se replica: requiere series trimestrales de EBITDA en dólares que la CNV publica en pesos ajustados por inflación y supuestos que no se pueden verificar. La cobertura determinística dice lo mismo sin precisión falsa.</li>
        <li>Zonas propias: fuerte = 12 meses o más y cobertura ≥ 1,5x; débil = 3 meses o menos y cobertura &lt; 1x.</li>
      </ul>
    </div>

    <div class="card sec-card lv-notas" id="m-caja-libre">
      <h3>Caja libre</h3>
      <ul>
        <li><b>FCO / EBITDA</b> y <b>CAPEX / EBITDA</b>, los tres del año móvil del informe. <b>Caja libre</b> = FCO − CAPEX (antes de dividendos). El FCO de FIX es después de intereses e impuestos y de la variación del capital de trabajo.</li>
        <li>Zonas del original: fuerte = caja libre ≥ 15% del EBITDA; débil = caja libre ≤ 0. Escala fija 0–200% y −50–150%: los casos extremos van al borde y se listan.</li>
      </ul>
    </div>

    <div class="card sec-card lv-notas" id="m-solidez">
      <h3>Solidez de balance</h3>
      <ul>
        <li><b>Deuda neta / EBITDA</b> = (deuda total − caja e inversiones corrientes) ÷ EBITDA, los tres de la misma tabla del informe (mismo período y perímetro).</li>
        <li><b>Deuda / patrimonio</b> = deuda financiera ÷ patrimonio neto total, del mismo balance de la CNV (o del informe, según la regla de saldos).</li>
        <li>El original usa el patrimonio tangible (sin la llave de negocio, conservando licencias y concesiones). El balance resumido de la CNV no separa la llave de licencias y concesiones (rubro 1110200, activos intangibles), así que se usa el patrimonio total y se muestra el peso de los intangibles en una columna.</li>
        <li>Zonas del original: fuerte = ≤ 2x y ≤ 1x; débil = ≥ 4x y ≥ 3x.</li>
      </ul>
    </div>

    <div class="card sec-card lv-notas" id="m-apalancamiento">
      <h3>Apalancamiento e intereses</h3>
      <ul>
        <li><b>Deuda neta / EBITDA</b> y <b>EBITDA / intereses</b>: los ratios del año móvil que publica la calificadora en su último informe, tal cual. Período en la tabla de la pestaña.</li>
        <li>Los intereses de FIX son los <b>financieros brutos devengados</b>; otros análisis usan intereses <b>pagados</b> en caja, que suelen ser menores (por eso la cobertura de acá puede dar más baja).</li>
        <li>Zonas: fuerte = deuda neta/EBITDA ≤ 2x y EBITDA/intereses ≥ 6x; débil = ≥ 4x y ≤ 3x. Los umbrales son iguales para todos los sectores.</li>
      </ul>
    </div>

    <div class="card sec-card lv-notas" id="m-controles">
      <h3>Controles de calidad (en vivo)</h3>
      <ul>
        <li><b>ON sin monto en circulación</b> (no suman): ${sinMonto.length ? sinMonto.map((x) => `<a href="#/bond/${encodeURIComponent(x.ticker)}">${esc(x.ticker)}</a> <span class="muted">${esc(x.nombre)}</span>`).join(", ") : "ninguna"}. BYMA no tiene ficha para estos tickers; se pueden cargar a mano en datos/montos_on.csv con el aviso de resultados.</li>
        <li><b>ON cargadas dos veces en el universo</b> (se cuentan una vez): ${dups.length ? dups.map((x) => `${esc(x.ticker)} = ${esc(M[x.ticker].de)}`).join(", ") : "ninguna"}. Misma clase, mismas fechas y tasa: el ticker de la reapertura ya está sumado en el original.</li>
        <li><b>Montos del tablero de BYMA Educa</b> (sin ficha técnica; no descuentan recompras): ${deTablero.length ? deTablero.map((x) => `${esc(x.ticker)} (US$ ${mm(M[x.ticker].vn, 1)} M)`).join(", ") : "ninguno"}.${manuales.length ? ` <b>Cargados a mano:</b> ${manuales.map((x) => `${esc(x.ticker)} ${M[x.ticker].url ? link(M[x.ticker].url, "(aviso)") : ""}`).join(", ")}.` : ""}</li>
        <li><b>Rescatadas o canjeadas</b> (BYMA informa capital vigente cero; no se cuentan aunque el cronograma original siga abierto): ${canceladas.length ? canceladas.map((x) => `<a href="#/bond/${encodeURIComponent(x.ticker)}">${esc(x.ticker)}</a> <span class="muted">${esc(x.nombre)}</span>`).join(", ") + ". Conviene darlas de baja del universo." : "ninguna"}</li>
        <li><b>Cronograma vs. BYMA:</b> ${residual.length ? `en ${residual.length} ON el % de capital vigente según nuestro cronograma no coincide con montoResidual ÷ montoNominal de BYMA (más de 1 punto): ${residual.map((r) => `<a href="#/bond/${encodeURIComponent(r.ticker)}">${esc(r.ticker)}</a> (cronograma ${fmt(r.nuestro, 1)}%; BYMA ${mm(r.residual, 1)} ÷ ${mm(r.nominal, 1)} M = ${fmt(r.byma, 1)}%)`).join(", ")}. Los pagos se calculan igual con el capital vigente de BYMA; la diferencia indica una amortización mal cargada, un rescate o un campo de la ficha incoherente.` : "el capital vigente de todas las ON coincide con BYMA."}</li>
      </ul>
      ${difieren.length ? `<details class="lv-detalle"><summary>Montos que difieren más de 3% entre la ficha de BYMA y el tablero de BYMA Educa (${difieren.length}; se usa la ficha)</summary>
        <div class="table-wrap"><table class="sec-table"><thead><tr><th class="l">ON</th><th>Ficha técnica</th><th>Tablero Educa</th><th>Diferencia</th></tr></thead><tbody>
        ${difieren.map((x) => { const m = M[x.ticker]; return `<tr><td class="l"><a href="#/bond/${encodeURIComponent(x.ticker)}">${esc(x.ticker)}</a> <span class="muted">${esc(x.nombre)}</span></td><td>${mm(m.vn, 1)}</td><td>${mm(m.mto_tablero, 1)}</td><td>${fmt(100 * (m.vn / m.mto_tablero - 1), 0)}%</td></tr>`; }).join("")}
        </tbody></table></div>
        <p class="sec-nota muted">US$ millones. Las diferencias son reaperturas (la ficha suma la clase adicional), recompras o canjes (la ficha los descuenta) y cambios de condiciones de emisión.</p></details>` : ""}
    </div>

    <div class="card sec-card lv-notas" id="m-ebitda">
      <h3>EBITDA de cada emisor: de dónde sale y cómo se convierte</h3>
      <div class="table-wrap"><table class="sec-table">
        <thead><tr><th class="l">Emisor</th><th>EBITDA US$ M</th><th class="l">Informe</th><th class="l">Año móvil al</th><th class="l">Unidad de la tabla</th><th class="l">Moneda funcional (según el informe)</th><th class="l">Conversión</th></tr></thead>
        <tbody>${[...liq.emisores].sort((a, b) => a.nombre.localeCompare(b.nombre)).map((e) => { const c = e.calificadora; return `<tr>
          <td class="l">${esc(e.nombre)}${e.nota ? ` <span class="muted" title="${esc(e.nota)}">ⓘ</span>` : ""}</td><td>${mm(e.ebitda_usd)}</td>
          <td class="l">${c ? link(c.url, `${esc(c.fuente)} ${fecha(c.fecha_informe)}`) + (c.pagina ? `, pág. ${c.pagina}` : "") : "—"}</td>
          <td class="l">${c ? fecha(c.fin) : "—"}</td><td class="l">${c ? esc(c.unidad_txt) : "—"}</td>
          <td class="l muted">${c ? (c.moneda_funcional === "USD" ? `dólar: "${esc(c.frase_moneda)}"` : "peso (no menciona otra)") : "—"}</td>
          <td class="l muted">${c ? esc(conversionTxt(c)) : esc(e.nota || "")}</td></tr>`; }).join("")}</tbody>
      </table></div>
    </div>

    <div class="card sec-card lv-notas">
      <h3>Qué no se toma en cuenta, y por qué</h3>
      <ul>
        <li><b>El EBITDA del Excel de la CNV:</b> en 10 de 51 balances no vienen las amortizaciones (las empresas que clasifican gastos por función las tienen dentro del costo) y en otros hay signos cruzados. Por eso el EBITDA sale del informe de la calificadora.</li>
        <li><b>El monto del tablero de BYMA Educa como fuente principal:</b> es el de emisión original y no se actualiza con recompras ni reaperturas (YCAMO 809 M vs. 324,9 M reales; YPF Clase 34 1.100 M vs. 1.650 M).</li>
        <li><b>Deducir la unidad de una tabla comparando contra otro dato:</b> así se había leído mal el EBITDA de YPF (US$ 7.335 M en vez de 5.356 M). Ahora se usa siempre la unidad que declara cada fuente.</li>
        <li><b>Préstamos bancarios y deuda no listada:</b> no tienen cronograma público; los pagos son solo de ON.</li>
      </ul>
      <p class="sec-nota muted">Los gráficos replican y extienden los publicados por Ricardo Contreras Páez (@desvioestandar). Elaboración propia con fines educativos; no es recomendación de inversión.</p>
    </div>`;
  const ancla = (location.hash.split("?")[1] || "").trim();
  if (ancla) document.getElementById("m-" + ancla)?.scrollIntoView({ block: "start" });
}
