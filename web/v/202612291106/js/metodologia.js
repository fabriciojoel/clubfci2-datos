// Metodología y fuentes de toda la app (#/metodologia?seccion).
// Proyecto educativo: cada número que muestra el sitio tiene que poder reconstruirse. Esta página
// explica de dónde sale cada dato y cómo se calcula cada métrica, pantalla por pantalla; cada
// pantalla lleva al pie un resumen (pieMetodo) con el link a su sección de acá.
// La sección Liquidez tiene su propia página, más detallada (#/liquidez/metodo).
//
// Mantener sincronizado con el código: las fórmulas son las de js/finance.js, js/flujo.js,
// js/market.js, js/sectores.js y tools/fix_emisores.py (umbrales del puntaje de emisores).

import { ATIPICOS, FILTRO } from "@clubfci/js/sectores.js";
import { CFG } from "@clubfci/js/config.js";

// El Ratio de paridades y Rotación son solo del acceso premium: sin la clave no se nombran acá.
const PREM = (() => { try { return !!localStorage.getItem("clubfci.sesion"); } catch { return false; } })();

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const a = (url, txt) => `<a href="${esc(url)}" target="_blank" rel="noopener">${txt}</a>`;
const nf = (v) => String(v).replace(".", ",");

export const F = {
  data912: a("https://data912.com", "data912"),
  bymaPizarra: a("https://open.bymadata.com.ar/", "BYMA (pizarra en vivo)"),
  bymaFicha: a("https://open.bymadata.com.ar/", "BYMA (ficha técnica)"),
  bymaGarantias: a("https://byma.com.ar/mercado/regulacion/garantias", "BYMA (especies aceptadas en garantía)"),
  iol: a("https://www.invertironline.com/", "IOL"),
  rava: a("https://www.rava.com/", "Rava Bursátil"),
  mae: a("https://marketdata.mae.com.ar/", "MAE"),
  bcra: a("https://www.bcra.gob.ar/PublicacionesEstadisticas/Tipo_de_cambio_mayorista.asp", "BCRA (A3500)"),
  dolarapi: a("https://dolarapi.com/", "dolarapi.com"),
  argdatos: a("https://argentinadatos.com/", "ArgentinaDatos"),
  ambito: a("https://www.ambito.com/contenidos/riesgo-pais.html", "Ámbito"),
  tesoro: a("https://home.treasury.gov/resource-center/data-chart-center/interest-rates/TextView?type=daily_treasury_yield_curve", "Tesoro de EE.UU. (curva par diaria)"),
  cnbc: a("https://www.cnbc.com/quotes/US10Y", "CNBC (rendimientos en vivo)"),
  jpmEmbi: a("https://www.jpmorgan.com/content/dam/jpm/cib/complex/content/markets/index-research/Global-Index-Research-Product-Guide-2022.pdf", "J.P. Morgan (reglas del EMBI)"),
  cafci: a("https://www.cafci.org.ar/", "CAFCI"),
  cnvFci: a("https://www.cnv.gov.ar/SitioWeb/FondosComunesInversion", "CNV (carteras de FCI)"),
  cnvEmp: a("https://www.cnv.gov.ar/SitioWeb/Empresas", "CNV (emisoras)"),
  fix: a("https://www.fixscr.com/calificaciones", "FIX SCR"),
  moodys: a("https://www.moodyslocal.com.ar/", "Moody's Local Argentina"),
  commons: a("https://commons.wikimedia.org/", "Wikimedia Commons"),
  gnews: a("https://news.google.com/", "Google Noticias"),
};

// Bloque "Cómo se calcula" al pie de cada pantalla (antes del banner de Malvinas).
//   sec     ancla de esta página (#/metodologia?sec)
//   items   bullets en HTML (cortos: lo esencial de la pantalla)
//   fuentes HTML con los links de las fuentes de la pantalla
export function pieMetodo(sec, items, fuentes) {
  return `<div class="card sec-card lv-notas mt-pie">
    <h3>Cómo se calcula lo que ves acá</h3>
    <ul>${items.map((x) => `<li>${x}</li>`).join("")}</ul>
    ${fuentes ? `<p class="sec-nota muted">Fuentes: ${fuentes}.</p>` : ""}
    <p class="sec-nota"><a href="#/metodologia?${esc(sec)}">Metodología completa y glosario →</a></p>
  </div>`;
}

const SOLO_PREM = ["ratio", "rotacion", "baratas", "armador", "subportafolios", "intradiarias"];   // secciones de pantallas premium: solo con sesión
const sec = (id, titulo, cuerpo) => (!PREM && SOLO_PREM.includes(id)) ? "" : `<div class="card sec-card lv-notas" id="mt-${id}"><h3>${titulo}</h3>${cuerpo}</div>`;
const ul = (xs) => `<ul>${xs.map((x) => `<li>${x}</li>`).join("")}</ul>`;
const tabla = (cab, filas) => `<div class="table-wrap"><table class="sec-table"><thead><tr>${cab.map((c, i) => `<th class="${i === 0 || i === cab.length - 1 ? "l" : "l"}">${c}</th>`).join("")}</tr></thead><tbody>${filas.map((f) => `<tr>${f.map((c) => `<td class="l">${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;

export function renderMetodologia(app) {
  const indice = [
    ["fuentes", "Fuentes de datos"], ["precio", "Qué precio se usa"], ["glosario", "Glosario y fórmulas"],
    ["instrumentos", "Instrumentos"], ["finalizadas", "ONs finalizadas"], ["ficha", "Ficha del bono"], ["escenarios", "Escenarios de salida"], ...(PREM ? [["ratio", "Ratio de paridades"], ["rotacion", "Oportunidades de rotación"], ["baratas", "Baratas vs su media"]] : []), ["premium", "Análisis premium"],
    ["sectores", "Sectores y Calificaciones"], ["soberanos", "Curva soberana"], ["riesgopais", "Riesgo país"], ["calendario", "Calendario"],
    ["emisores", "Emisores"], ["portafolio", "Mi Portafolio"], ...(PREM ? [["armador", "Armador de cartera"], ["subportafolios", "Sub-portafolios"], ["intradiarias", "Operaciones intradiarias"]] : []), ["fci", "FCI"], ["liquidez", "Liquidez"],
  ];
  app.innerHTML = `
    <div class="em-head"><div>
      <h1>Metodología y fuentes</h1>
      <p class="muted">De dónde sale cada dato del sitio y cómo se calcula cada número, pantalla por pantalla. El proyecto es educativo: la idea es que cualquiera pueda reconstruir y verificar cada cifra. No es asesoramiento ni recomendación de inversión.</p>
      <p class="fci-nav">${indice.map(([k, t]) => `<a href="#/metodologia?${k}">${t}</a>`).join(" · ")}</p>
    </div></div>

    ${sec("fuentes", "Fuentes de datos", tabla(["Dato", "Fuente", "Cómo se usa", "Frecuencia"], [
      ["Cronograma de cada bono (fechas, tasa por período, amortizaciones, ley, lámina)", `Prospectos, suplementos y avisos de pago (${F.mae}, BYMA), cargados en las planillas del Club de Bonos-FCI`, "Con eso se arma el flujo de fondos de cada instrumento, por cada 100 de valor nominal (VN) original", "Al emitirse o cambiar una ON"],
      ["Precio en vivo", `${F.data912} (paneles de ON, bonos y letras); ${F.bymaPizarra} solo para los tickers que data912 no trae`, "Precio de todas las métricas (TIR, paridad, duration…). Ver “Qué precio se usa”", "Al abrir la página (sin caché)"],
      ["Precio de referencia", "Último precio cargado en las planillas", "Solo si no hay cotización en vivo; se avisa en la pantalla", "Con cada actualización de las planillas"],
      ["Histórico de precios", `${F.iol} (desde la emisión); ${F.rava} y data912 de respaldo`, "Gráficos de precio, TIR histórica y volumen promedio", "Al abrir la ficha"],
      ["Monto de emisión, monto residual, ISIN", F.bymaFicha, "Términos del bono, % de la emisión en FCI, calendario de pagos de Liquidez", "Al abrir la ficha / semanal"],
      ["Aforo de caución", `${F.bymaGarantias} (lista en .xlsx con aforo y margen por especie)`, "Términos del bono: % del valor que cuenta como garantía; si no figura, no está admitido", "Cuando BYMA publica una lista nueva"],
      ["Avisos de pago, resoluciones, prospectos", F.mae, "Documentación oficial en la ficha del bono", "Al abrir la ficha"],
      ["Tipo de cambio mayorista (Com. A 3500)", F.bcra, "Bonos dólar-linked (cotizan en pesos con nominal en dólares) y conversión de balances a dólares", "Diario"],
      ["Dólar MEP", `${F.dolarapi} (dólar bolsa); histórico de ${F.argdatos}`, "Chip de la barra superior, dólar implícito, patrimonio de los FCI en dólares", "Al abrir la página"],
      ["Riesgo país", `${F.ambito} (valor del día, en rueda); ${F.argdatos} de respaldo (cierre del día anterior)`, "Chip de la barra superior", "Al abrir la página"],
      ["Riesgo país oficial (serie diaria) y curva del Tesoro de EE.UU.", `${F.argdatos} (cierres de J.P. Morgan); ${F.cnbc} y ${F.tesoro}`, "Réplica del riesgo país: Z-spread de cada Global, calibración y gráfico oficial vs. réplica", "Cada 60 s en rueda / diario"],
      ["Calificaciones e informes", `${F.fix} y ${F.moodys}`, "Nota de cada ON y emisor, ratios del último informe, puntaje de emisores, EBITDA", "Con cada informe nuevo"],
      ["Balances, nómina de autoridades", F.cnvEmp, "Directorio de cada emisor; caja y deuda en Liquidez", "Con cada presentación"],
      ["Accionistas y grupo económico", "Informes de las calificadoras, memorias, 20-F, hechos relevantes y prensa (cargado a mano, con la fuente citada en cada emisor)", "Panel del emisor", "Al cambiar la composición"],
      ["Carteras de FCI", F.cnvFci, "Sección FCI y “FCI con más tenencia” en cada ON", "Quincenal (la CNV publica la semanal con ~2 semanas de atraso)"],
      ["Cuotapartes de FCI", `${F.cafci} vía ${F.argdatos}`, "Ranking de rendimientos", "Al abrir el ranking"],
      ["Noticias", F.gnews, "Noticias del emisor en la ficha", "Al abrir la ficha"],
      ["Logos y fotos", `${F.commons} (fotos, con autor y licencia al pie) y sitio de cada empresa (logos)`, "Encabezado del emisor y de la ficha", "Fijo"],
    ]))}

    ${sec("precio", "Qué precio se usa", `${ul([
      "Los bonos argentinos cotizan <b>dirty</b> (con el interés corrido incluido) y <b>por cada 100 de valor nominal</b>. Las métricas en dólares usan el ticker que termina en D (MEP); el que termina en O es en pesos.",
      `De data912, por instrumento: si <b>operó hoy</b>, el último operado; si no operó y hay <b>dos puntas</b> (compra y venta), el punto medio, salvo que estén separadas más de 5% (“puntas muy separadas”); con <b>una sola punta</b>, se muestra pero no se calcula nada con ella (no es un precio de mercado); sin nada, el <b>cierre anterior</b>. Cuando el precio no es un operado, la pantalla lo marca con * y dice de qué tipo es.`,
      "Sin cotización en vivo se usa el precio de referencia de las planillas y se avisa (“referencia”).",
      "<b>Dólar-linked:</b> cotizan en pesos pero el nominal es en dólares: el precio se divide por el A3500 del día antes de calcular paridad, TIR y duration.",
      "A <b>15 días o menos del vencimiento</b> la TIR anualizada deja de significar algo (unos centavos de precio la llevan a ±50%): en el listado, sectores y calificaciones va “—” con la explicación al pasar el mouse; la ficha la sigue mostrando. Una TIR de más de 1000% también se descarta.",
      "<b>Liquidación:</b> los días se cuentan desde la liquidación de hoy, T+1 hábil (un viernes liquida el lunes). No hay calendario de feriados.",
    ])}`)}

    ${sec("glosario", "Glosario y fórmulas", tabla(["Métrica", "Qué es", "Cómo se calcula"], [
      ["Valor nominal (VN) y valor residual", "El capital de la ON. Residual = el % del VN original que todavía no se amortizó", "100 − suma de las amortizaciones ya pagadas"],
      ["Cupón / tasa", "Tasa nominal anual que paga sobre el capital vigente", "Interés del período = capital vigente antes del pago × tasa × días del período ÷ base (30/360 o act/365, según el bono)"],
      ["Interés corrido", "Interés devengado desde el último cupón hasta la liquidación", "Interés del próximo cupón × días transcurridos ÷ días del período"],
      ["Valor técnico (VT)", "Lo que “vale” el bono según sus condiciones: capital vigente más lo devengado", "Valor residual + interés corrido"],
      ["Precio dirty / limpio", "Dirty = lo que se paga. Limpio = sin el corrido", "Limpio = dirty − interés corrido"],
      ["Paridad", "Precio en relación al valor técnico: debajo de 100 cotiza con descuento", "Precio dirty ÷ valor técnico × 100"],
      ["TIR", "Rendimiento anual efectivo si se compra al precio de hoy y se cobra todo hasta el vencimiento", "La tasa r que hace Σ flujo ÷ (1 + r)^(días/365) = precio dirty (act/365, capitalización anual). Se resuelve por bisección"],
      ["Current yield", "Lo que rinde solo por cupón", "Cupón anual × valor residual ÷ precio limpio"],
      ["Duration de Macaulay", "Plazo promedio, en años, en que se cobran los flujos (ponderado por su valor presente)", "Σ t × VP(t) ÷ Σ VP(t), con t = días ÷ 365"],
      ["Duration modificada (Mod. Dur., MD)", "Sensibilidad del precio a la tasa: el precio cae ~MD% por cada punto que sube la TIR", "Macaulay ÷ (1 + TIR)"],
      ["Convexidad", "Cuánto se curva la relación precio-tasa", "Σ t(t+1) VP(t) ÷ [Σ VP(t) × (1 + TIR)²]"],
      ["DV01", "Dólares que se pierden si la TIR sube 1 punto básico (0,01%)", "Valor de mercado × MD ÷ 10.000"],
      ["Spread bid-ask", "Costo de entrar y salir", "(venta − compra) ÷ punto medio. Hasta 1% líquido; 1–3% liquidez media; más de 3% poco líquido"],
      ["Dólar implícito", "Tipo de cambio que surge del bono", "Precio en pesos (ticker O) ÷ precio en dólares (ticker D); se compara contra el MEP"],
      ["TIR de salida", "La TIR a la que cotiza el bono el día que se vende. Es el supuesto de un escenario, no un pronóstico", "Se elige a mano; el precio de venta es el valor presente de los flujos que faltan a esa TIR"],
      ["Paridad de salida", "El precio de venta medido contra el valor técnico de ese día: debajo de 100% se vende con descuento", "Precio dirty de venta ÷ (capital residual + interés corrido a la fecha de salida) × 100"],
      ["TIR de equilibrio (breakeven)", "La TIR de salida más alta que se puede soportar sin perder plata en esa operación", "La TIR a la que el precio de venta = lo pagado − lo cobrado en el camino. Se resuelve por bisección"],
      ["XIRR (TIR de la operación)", "Rendimiento anual de comprar hoy, cobrar y vender en una fecha dada", "La tasa que lleva a cero el valor presente de: −precio hoy, cada cobro en su fecha, +venta en la fecha de salida"],
      ["TIR efectiva vs. nominal semestral", "Dos formas de expresar la misma tasa: capitalizando una vez por año o dos", "Nominal semestral = ((1 + efectiva)^½ − 1) × 2. Este sitio usa la efectiva anual (act/365)"],
      ["Puntos básicos (pb)", "Centésima de punto porcentual", "1 pb = 0,01%"],
    ]))}

    ${sec("instrumentos", "Instrumentos (listado)", ul([
      "Pestañas: ON hard-dollar (pagan en dólares), soberanos y subsoberanos, ON dólar-linked (pagan en pesos al A3500) y todos. Solo instrumentos vigentes: los vencidos salen solos.",
      "<b>Cupón:</b> tasa vigente. <b>Precio:</b> el de la regla de arriba (* = no operado hoy). <b>Día %:</b> variación del día, solo si operó. <b>TIR, Paridad, M. Dur.:</b> calculadas al precio vivo con el flujo de cada bono (ver glosario). <b>V. Res.:</b> valor residual. <b>Estructura:</b> bullet (paga todo el capital al final) o amortizable. <b>Ley:</b> argentina o Nueva York. <b>Calif.:</b> la nota de la clase si la califica FIX; si no, la del emisor (FIX o Moody's Local).",
      "En la pestaña de soberanos, la curva de Bonares, Globales, BOPREAL y Subsoberanos (ver “Curva soberana”).",
    ]))}

    ${sec("finalizadas", "ONs finalizadas", ul([
      "Archivo de las ON y la deuda de provincias y municipios en dólares (hard dollar y dólar-linked, sin distinguirlas siempre) que vencieron o que MAE marca como canceladas; sin deuda nacional ni del BCRA. BYMA deja de mostrarlas; la fuente es " + F.mae + ", así que puede faltar alguna que solo haya listado en BYMA.",
      "<b>Final:</b> “Venció” = llegó a su fecha; “Rescate total” = hay un aviso de rescate o cancelación total; “Cancelada antes del vto.” = MAE la da por finalizada con vencimiento futuro (por ejemplo, un canje).",
      "<b>Pagos:</b> los avisos publicados, con la fecha de pago del título. El cuadro de montos por cada 100 de VN aparece solo en las ON que tenían cronograma cargado en el sitio y es el previsto según sus términos.",
      "<b>Precio:</b> cierre diario de " + F.iol + " o " + F.rava + " entre la emisión y el vencimiento. Muchas ON viejas no tienen historia disponible.",
    ]))}
    ${sec("ficha", "Ficha del bono", ul([
      "<b>Métricas de arriba:</b> TIR, paridad, cupón, Mod. Duration, valor residual, interés corrido, valor técnico y current yield, al precio vivo (fórmulas en el glosario). Días al vencimiento y al próximo cupón, desde la liquidación.",
      "<b>Gráfico:</b> precio diario (IOL; Rava de respaldo) con el valor técnico superpuesto: el VT sube a diario con el devengamiento y baja en cada pago (“serrucho”), y se marcan los pagos.",
      "<b>Flujo de fondos:</b> cada pago futuro (interés + amortización por cada 100 de VN original) y su valor actual descontado a la TIR del precio vivo. La suma de los valores actuales es el precio dirty.",
      "<b>Términos:</b> los del cronograma; monto de emisión, monto residual e ISIN de la ficha técnica de BYMA (ticker en dólares o, si BYMA no lo tiene, el de pesos; sin ficha: monto del tablero de BYMA Educa o del aviso de resultados, con el origen entre paréntesis); aforo de caución de la lista de especies aceptadas en garantía de BYMA (si no figura, no está admitido); “Vol. prom. 30d × residual” = volumen nominal diario promedio de los últimos 30 días del histórico × valor residual; dólar implícito (glosario).",
      "<b>Simulador:</b> con un precio dirty hipotético recalcula TIR, paridad y current yield. Las comisiones son opcionales: la de compra encarece el precio pagado, las de cupón y capital achican cada cobro; con fecha y precio de venta, la TIR es la de comprar hoy y vender ese día (descontando la comisión de venta) en vez de mantener al vencimiento.",
      "<b>Sensibilidad:</b> para cada escenario de TIR (la actual ± pasos), el precio es el valor presente de los flujos a esa TIR, y la variación es contra el precio actual. La duration se recalcula en cada escenario porque cambia con la tasa.",
      "<b>Escenarios de salida:</b> comprar hoy, cobrar hasta una fecha y vender a una TIR hipotética; ver la sección “Escenarios de salida”, con el paso a paso.",
      "<b>FCI con más tenencia:</b> de la cartera de cada fondo (CNV), valuación en dólares ÷ precio actual = VN estimado; ÷ monto residual de BYMA = % de la emisión. Es un orden de magnitud: la cartera tiene ~2 semanas de atraso y cada fondo valúa a su manera.",
      "<b>Documentación MAE, noticias, grupo y directorio:</b> se muestran tal cual las fuentes (MAE, Google Noticias, nómina de autoridades de la CNV; accionistas cargados a mano con su fuente).",
    ]))}

    ${sec("escenarios", "Escenarios de salida", `
      <p>Responde a una pregunta concreta: <b>si compro este bono hoy y lo vendo en tal fecha, ¿cuánto puede subir la TIR antes de que pierda plata?</b> Sirve para evaluar un evento con fecha (por ejemplo, las elecciones del 24-oct-2027 y el eventual ballotage del 21-nov-2027) sin adivinar el resultado: solo se calcula qué pasa con cada nivel de tasa.</p>
      <h4>Los cinco pasos</h4>
      ${ul([
        "<b>1. Lo que pagás:</b> el precio dirty vivo de hoy (el de “Qué precio se usa”), por cada 100 de VN original. Se puede editar a mano para probar otro precio de entrada.",
        "<b>2. Lo que cobrás en el camino:</b> la suma de los cupones y amortizaciones del cronograma cuya fecha cae entre hoy (liquidación T+1) y la fecha de salida. Los bonos amortizables (como los Bonares AL) devuelven capital antes, y eso reduce el capital expuesto.",
        "<b>3. A cuánto vendés:</b> el precio de venta es el valor presente de los pagos que faltan después de la fecha de salida, descontados a la <i>TIR de salida</i>: Σ pago ÷ (1 + TIR)^((días hasta ese pago − días hasta la salida) ÷ 365). Mismo repricing que la tabla de sensibilidad. El supuesto de salida se puede expresar como <b>TIR</b> o como <b>paridad</b> (precio ÷ valor técnico × 100, con el valor técnico de la fecha de salida: capital residual + interés corrido a ese día). También se puede escribir el precio de venta a mano. Las tres formas son equivalentes y el sitio convierte entre ellas (paridad → precio = paridad × VT; precio → TIR por bisección).",
        "<b>4. El resultado:</b> total = cobros + venta; resultado = total − lo pagado; TIR anual de la operación = XIRR (la tasa que lleva a cero el valor presente de −precio hoy, los cobros en sus fechas y la venta).",
        "<b>5. El equilibrio:</b> la venta necesaria para no perder es <code>pagado − cobros</code>; la TIR que da ese precio ese día es la TIR de equilibrio, y la diferencia con la TIR de hoy es el colchón en puntos. Con “Para ganar X%” se pide un retorno objetivo en vez de cero.",
      ])}
      <h4>Convenciones</h4>
      ${ul([
        "TIR <b>efectiva anual, act/365</b>, igual que el resto del sitio. Otras plataformas (que la rotulan “S.A.”) usan <b>nominal semestral</b>: <code>((1 + efectiva)^½ − 1) × 2</code>. Una TIR de 40,2% efectiva es 36,7% semestral; el precio de venta y el resultado son idénticos, solo cambia cómo se expresa la tasa.",
        "Los precios son <b>por 100 de VN original</b>. Algunos sitios muestran el precio de venta “por 100 de capital residual” (precio ÷ residual × 100); la sección muestra ambos.",
        "Si el precio de entrada o la venta se editan a mano, el equilibrio y la tabla se recalculan con esos valores; la fila “hoy” de la tabla sigue marcando la TIR de mercado actual.",
      ])}
      <h4>Qué no hace</h4>
      ${ul([
        "No pronostica la tasa ni el resultado electoral: es un análisis de escenarios, no una recomendación.",
        "Supone que el bono sigue pagando todo lo que le queda. Ante un default o una reestructuración el precio depende de la recuperación esperada, no de una TIR.",
        "No incluye comisiones, impuestos ni spread, y no mira lo que pase entre hoy y la fecha de salida (solo la TIR de ese día). Un bono muy cercano al vencimiento tiene una TIR poco significativa (ver “Qué precio se usa”).",
      ])}
    `)}

    ${sec("ratio", "Ratio de paridades", `
      <p>Está en la ficha de cada bono y en su Análisis premium. Compara el bono de la ficha (A) contra otro que elegís (B) para ver si, <b>en relación al otro</b>, hoy está más caro o más barato que de costumbre. Es la herramienta clásica para decidir un canje entre dos bonos parecidos (AL30 contra GD30, dos ON del mismo emisor, una ON contra un soberano o contra la ON de otra empresa que vence en la misma época).</p>
      <p><b>Sugeridos:</b> en un soberano, su gemelo de la otra ley (AL30 y GD30, AE38 y GD38; si no tiene, los soberanos nacionales de duration más parecida). En una ON: hasta 4 ON del mismo emisor (por duration más parecida, al precio vivo), el soberano nacional de duration más parecida de cada ley (un Global de ley Nueva York y un Bonar de ley local, primero el de la ley de la ON; los provinciales no cuentan) y 2 ON de otras empresas que vencen con 3 meses o menos de diferencia y tienen calificación a un escalón o menos (AA− con AA y AA+; la nota de <a href="#/calificaciones">Calificaciones</a>), una por empresa: primero las de la misma ley, después las de la misma nota, después las que operaron hoy, después la de vencimiento más cercano. Es el mismo criterio de la pantalla Rotación. Una ON sin calificación, o sin otra de nota parecida que venza en esa ventana, no tiene sugeridos de otra empresa. Cualquier otro bono se puede escribir en el campo.</p>
      <p><b>Con qué par arranca:</b> el que elegiste la última vez para ese bono (queda guardado en este navegador) o el del link. Si no hay ninguno, el primer sugerido que tenga al menos 60 ruedas en común en el último año; si ninguno llega (ON que casi no operan), el que más ruedas comparte. Así no arranca contra una emisión adicional recién salida o una ON sin operaciones.</p>
      <h4>Cómo se arma</h4>
      ${ul([
        "<b>1. Paridad de cada rueda:</b> para cada día con cierre en el histórico (IOL, Rava de respaldo) se calcula el valor técnico de cada bono (capital residual + interés corrido) a la <b>fecha de liquidación</b> de esa rueda (T+1 hábil, sin feriados) y la paridad = cierre dirty ÷ valor técnico × 100.",
        "<b>2. Ratio:</b> paridad A ÷ paridad B, solo en las ruedas en las que operaron los dos. Si hoy es día hábil se suma un último punto con el precio vivo (data912, BYMA de respaldo).",
        "<b>Especie (pesos o dólares D):</b> el ratio da lo mismo en cualquier moneda porque el tipo de cambio se cancela en el cociente, así que se usa la especie que opera más y deja una serie más limpia. Medido el 06/11/2026 sobre el último año: entre soberanos opera mucho más la de pesos (AL30/GD30: 2 saltos diarios de más de 1% en pesos contra 13 en D); si en el par hay una ON, la D (VSCV/VSCR: 38 contra 96 en pesos; MGCO/MGCM: 38 contra 61). Esa es la que viene elegida; la otra se puede elegir a mano. En pesos, paridad y TIR se pasan a dólares con el MEP de cada día (cierre AL30 ÷ cierre AL30D).",
        "<b>Cierres aislados:</b> en las especies con poco volumen, a veces el último operado del día es una orden suelta y el ratio salta un día y vuelve. Se deja fuera la rueda cuyo ratio se aparta de la mediana de las 3 ruedas de cada lado más de 6 veces la variación diaria típica del par en ese tramo (mediana de |Δ ratio| de las 60 ruedas de cada lado × 1,4826, con un piso de 0,004; para la diferencia de TIR, piso de 8 pb). La última rueda nunca se descarta. Las ruedas excluidas se listan al pie de la sección con su valor.",
        "<b>3. Media y desvío:</b> del ratio en el período elegido (3 meses a todo el histórico). La banda celeste es la media ± 1 desvío; las líneas grises, ± 2 desvíos.",
        "<b>4. Desvíos vs. media (z):</b> (ratio de hoy − media) ÷ desvío. Un z de +2 dice que A nunca o casi nunca estuvo tan caro contra B en ese período. El percentil es la proporción de ruedas con un ratio igual o menor al de hoy.",
        "<b>5. Si vuelve a la media:</b> si el ratio está arriba de la media, vender A y comprar B, y deshacer cuando el ratio vuelva a la media, deja ratio ÷ media − 1 más de nominales de A; si está abajo, al revés (media ÷ ratio − 1). Es una aproximación: supone que los valores técnicos no cambian en el camino y no cuenta cupones, comisiones ni spread.",
      ])}
      <h4>Diferencia de TIR</h4>
      ${ul([
        "Segunda medida: TIR de A − TIR de B en puntos básicos, rueda por rueda (cada TIR con los días contados desde la liquidación de esa rueda, act/365, como la de la ficha). Entre bonos de plazos distintos se compara mejor que la paridad: un bono corto y uno largo pueden tener paridades muy distintas con el mismo rendimiento.",
        "Acá el signo se invierte: una diferencia <b>alta</b> dice que A rinde más que de costumbre, o sea que está <b>barato</b>. Si vuelve a la media, la ganancia aproximada es la distancia a la media (en pb) × la duration modificada promedio de los dos.",
        "Sin TIR a menos de 30 días del último pago de cualquiera de los dos: anualizar un plazo tan corto no significa nada.",
      ])}
      <h4>¿Vuelve a la media?</h4>
      ${ul([
        "Que el ratio esté lejos de su media sirve solo si el par suele volver. Se mide con una regresión de la variación semanal contra el nivel de la semana anterior (Δx = a + b·x₋₁, el test de Dickey-Fuller): si b es negativo y su estadístico t queda por debajo de −2,9, hay evidencia de vuelta a la media; entre −2,9 y −2,6, dudosa; arriba, no se ve.",
        "Se usan datos <b>semanales</b> (una observación cada 5 ruedas) y al menos el último año (o el período elegido, si es de 2 años o más): con datos diarios, el ruido de los cierres (un día en la punta compradora, al otro en la vendedora) hace parecer que todo vuelve a la media en 2 o 3 ruedas.",
        "<b>Vida media</b> = ln ½ ÷ ln(1 + b), pasada a ruedas: lo que tarda en corregirse la mitad de un desvío. Si sale más larga que medio tramo, la vuelta se marca como dudosa. Una vida media de 1 o 2 ruedas indica un ratio que rebota alrededor de un nivel estable: parte del desvío de un día puede ser una orden suelta y no algo que se pueda capturar con el spread de compra-venta.",
        "Si no se ve vuelta a la media, la sección lo avisa y muestra cuánto subió o bajó la recta de tendencia en el tramo: un desvío grande en un par con tendencia, solo, no alcanza como señal de rotación. Con un año de datos semanales el test tiene poca potencia, así que \"no se ve\" tampoco prueba que no vuelva: conviene mirarlo junto con las otras veces.",
      ])}
      <h4>Las otras veces</h4>
      ${ul([
        "Para no mirar el futuro, acá el desvío de cada día se mide contra la media y el desvío de las <b>ruedas anteriores</b> (media móvil de 63, 126, 250 o 500 ruedas según el período; 250 para todo el histórico). Por eso puede no coincidir con el z de las tarjetas, que usa todo el período.",
        "Cada vez que el desvío pasa de ±2 empieza un episodio (y no se cuenta otro hasta que vuelve a menos de 0,5). Para cada uno: rotar del caro al barato ese día y deshacer 21 y 63 ruedas después (1 y 3 meses), medido con el ratio de paridades (r₀ ÷ r₁ − 1 o r₁ ÷ r₀ − 1), sin cupones ni comisiones. Se marcan con ▼ en el gráfico.",
        "Pocos casos no prueban nada: 2 de 2 puede ser suerte. Sirve para ver si el par alguna vez se comportó como se supone.",
      ])}
      <h4>Link compartible</h4>
      ${ul([
        "<b>Copiar link</b> arma <code>#/bond/AL30?vs=GD30D</code>: abre la ficha con ese par ya elegido y baja a la sección. Opcionales: <code>m=tir</code> (diferencia de TIR), <code>e=pesos</code> o <code>e=d</code> (especie, si no es la recomendada) y <code>p=3M</code>, <code>6M</code>, <code>2A</code> o <code>max</code> (período).",
      ])}
      <h4>Por qué paridad y no precio</h4>
      ${ul([
        "El precio cae cada vez que el bono paga cupón o amortiza; el valor técnico cae lo mismo, así que la paridad no salta. Un ratio de precios entre dos bonos con cronogramas distintos (por ejemplo, uno que amortiza y otro bullet) se movería solo por los pagos; el de paridades no.",
        "El valor técnico se toma a la fecha de liquidación porque el bono cotiza ex-cupón una rueda antes del pago: así precio y valor técnico caen el mismo día y el ratio no muestra un salto falso.",
      ])}
      <h4>Qué no dice</h4>
      ${ul([
        "Que el ratio vuelva a la media es una hipótesis, no una ley: si cambió algo de fondo (la calificación de uno, una oferta de canje, un riesgo legal distinto entre leyes) el ratio puede quedarse en otro nivel o seguir alejándose.",
        "Paridades parecidas no son rendimientos parecidos: un bono más corto o con más cupón puede tener otra paridad con la misma TIR. Por eso al pie se muestra también la diferencia de TIR de la última rueda.",
        "El histórico de algunas ON es corto o tiene pocas operaciones: con menos de 10 ruedas en común no se calcula. Los dólar-linked quedan fuera porque cotizan en pesos y no hay serie histórica del A3500 en el sitio.",
      ])}
    `)}

    ${sec("rotacion", "Oportunidades de rotación", `
      <p>La pantalla <a href="#/rotacion">Rotación</a> hace el cálculo de la sección anterior para muchos pares a la vez y los ordena por cuánto se alejó hoy el ratio de su media del último año.</p>
      ${ul([
        "<b>Pares:</b> cada Bonar con su Global del mismo año (AL29/GD29, AL30/GD30, AL35/GD35, AE38/GD38, AL41/GD41); en cada emisor, sus ON ordenadas por vencimiento de a dos vecinas (la 1ª con la 2ª, la 2ª con la 3ª…); y los pares de ON de <b>distinto emisor</b> que vencen con 3 meses (91 días) o menos de diferencia <b>y tienen calificación parecida</b>: a un escalón o menos en la escala de largo plazo (AAA, AA+, AA, AA−, A+…), así que una AA− se compara con AA y AA+ pero no con A+. La nota es la misma de <a href=\"#/calificaciones\">Calificaciones</a> (FIX de la clase, si no la del emisor, si no Moody's Local); las ON sin nota no entran. Sin el filtro de nota eran unos 4.000 pares (muchas ON vencen entre 2026 y 2028) y muchos no tenían sentido, como una AAA contra una B; con él quedan unos 1.700, casi todos AAA contra AAA o AA+, porque más de la mitad de las ON son AAA(arg). Por familia (A, AA, AAA) el filtro casi no recortaba. El emisor sale del panel de emisores (o del prefijo del ticker si no figura).",
        "<b>Velocidad:</b> los históricos son los mismos para todos los pares (uno por bono); lo que suma es el cálculo. Un par cuya ON menos operada tiene menos de 120 ruedas en el último año se descarta sin armar el ratio, porque no puede llegar al mínimo.",
        "<b>Ratio:</b> igual que en la ficha (paridades, especie que más opera, cierres aislados fuera, precio vivo de hoy).",
        "<b>Desvíos:</b> contra la media y el desvío del último año; hacen falta 120 ruedas en común en ese año. Los pares con menos, sin histórico o sin operaciones en común en los últimos 10 días van a una lista al pie.",
        "<b>Si vuelve:</b> lo que dejaría rotar del caro al barato y deshacer en la media (ratio ÷ media − 1 o media ÷ ratio − 1), antes de comisiones y del spread de compra-venta.",
        "<b>Vuelta a la media</b> y <b>otras veces a ±2σ</b>: los mismos cálculos de la ficha, con el último año y una media móvil de 250 ruedas. Se muestran todos los pares; una tilde deja solo los que vuelven a la media. Con un año de datos semanales el test tiene poca potencia: que no se vea vuelta a la media no prueba que no vuelva (por eso conviene mirar también las otras veces).",
        "<b>Orden:</b> tocando el encabezado de Ratio hoy, Desvíos, Si vuelve o Vuelta a la media (de nuevo, al revés). Desvíos ordena por el tamaño del desvío sin importar el signo; Vuelta a la media pone primero los pares que vuelven, de vida media más corta a más larga, después los dudosos y los que no muestran vuelta.",
        "Los resultados se recalculan al entrar a la pantalla y se reusan 15 minutos dentro de la misma visita.",
      ])}
    `)}

    ${sec("baratas", "Baratas vs su media", `
      <p>La pantalla <a href="#/baratas">Baratas vs media</a> (en el análisis premium) ordena los bonos cuya paridad de hoy está por debajo de su media móvil de N ruedas y cuenta qué pasó las otras veces.</p>
      ${ul([
        "<b>Paridad:</b> cierre ÷ valor técnico de cada rueda (VT a la fecha de liquidación T+1), en la especie D, con el precio vivo de hoy y sin cierres aislados. Es la misma serie del análisis premium de cada bono.",
        "<b>Media y desvío:</b> de las N ruedas que terminan cada día (20 o 50 con los botones, o cualquier número de 5 a 250), sin mirar el futuro. Desvíos = (paridad − media) ÷ desvío de la ventana. \"Barata\" = a 1, 1,5 o 2 desvíos o más por debajo (a elección).",
        "<b>Hasta la media:</b> media ÷ paridad − 1: lo que sube el precio si la paridad vuelve a la media (sin cupones ni spread).",
        "<b>Veces antes y volvió a la media:</b> un episodio empieza el primer día que el desvío llega al umbral y termina el primer día que la paridad vuelve a la media de ese día; mientras dura no se cuenta otro. \"Volvió\" = terminó dentro de 60 ruedas. El episodio de hoy no cuenta: se informa aparte en \"Hoy lleva\".",
        "<b>Tardó:</b> mediana de ruedas (con cierre, no días corridos) de los episodios que volvieron; entre paréntesis, el cuartil más rápido y el más lento.",
        "<b>Cuidado:</b> la media se mueve; volver a la media puede ser que el precio suba o que la media baje hasta alcanzarlo. Y un bono que baja por una razón de fondo (calificación, rescate, default) también aparece como barato. Entran los bonos con al menos 100 ruedas con cierre en el último año y un cierre de los últimos 10 días.",
      ])}
    `)}

    ${sec("premium", "Análisis premium", ul([
      "<b>Precio, valor técnico y paridad diarios:</b> para cada rueda del histórico se reconstruye el VT de ese día y la paridad = cierre ÷ VT.",
      "<b>TIR histórica:</b> la TIR de cada rueda, recalculando los días de cada flujo desde esa fecha.",
      ...(PREM ? ["<b>Ratio de paridades:</b> la misma sección de la ficha (ver <a href=\"#/metodologia?ratio\">Ratio de paridades</a>). Reemplaza al spread contra un soberano de referencia fijo y a la curva de comparables, que se sacaron el 09/11/2026: el ratio compara contra el bono que elijas, con media, desvío, vuelta a la media e historial de señales."] : []),
    ]))}

    ${sec("sectores", "Sectores y Calificaciones (curvas de rendimiento)", ul([
      "Cada punto es una ON hard-dollar: TIR (eje vertical) contra Mod. Duration (horizontal), al precio vivo. El sector sale del emisor; la calificación, de la nota de la clase en FIX o, si no, la del emisor en FIX o Moody's Local (misma escala nacional: AAA.ar = AAA(arg)). Las calificaciones se agrupan por familia (AA = AA+, AA y AA−).",
      `<b>Quedan afuera</b> del gráfico y la curva las ON sin TIR o duration, con Mod. Duration menor a ${nf(FILTRO.mdMin)} (a días de un pago la TIR anualizada no es significativa) o con TIR fuera de ${FILTRO.tirMin}% a ${FILTRO.tirMax}%.`,
      "<b>Curvas:</b> logarítmica TIR = a + b·ln(MD) (mínimos cuadrados); polinómica TIR = a + b·MD + c·MD² (pide 6 ON o más); Nelson-Siegel TIR = β0 + β1·L1(MD/τ) + β2·L2(MD/τ) (pide 10 o más; τ por grilla de 0,2 a 15 años). “Automático” elige la de menor AICc (ajuste penalizado por cantidad de parámetros).",
      `<b>Atípicas:</b> se ajusta la logarítmica, se mide el desvío de cada ON y su dispersión robusta (MAD × 1,4826); es atípica si se aparta más de ${nf(ATIPICOS.k)} dispersiones Y más de ${ATIPICOS.pisoPp} puntos de TIR. Se repite sin ellas hasta que no cambie; nunca más del ${ATIPICOS.maxFrac * 100}% de las ON ni con menos de ${ATIPICOS.minN}. Las atípicas no entran en la curva (casi siempre es un precio viejo o un caso especial).`,
      "<b>Desvío:</b> TIR de la ON − TIR que da la curva para su duration, en puntos básicos. Positivo = rinde más de lo que su plazo sugiere para el grupo (puede estar barata o tener más riesgo). En “Todos”, el desvío promedio de cada grupo contra la curva de todas las ON es la prima del grupo neta del efecto plazo.",
    ]))}

    ${sec("soberanos", "Curva soberana (Bonares, Globales, BOPREAL y Subsoberanos)", ul([
      "TIR contra Mod. Duration al precio vivo en cuatro grupos, cada uno con su curva logarítmica dibujada solo en su rango de duration: <b>Bonares</b> (Tesoro, ley argentina), <b>Globales</b> (Tesoro, ley Nueva York), <b>BOPREAL</b> (Banco Central, ley argentina) y <b>Subsoberanos</b> (bonos en dólares de las provincias y de la Ciudad de Buenos Aires, en una sola curva). Los BOPREAL van aparte porque los emite el BCRA y no el Tesoro: son otro deudor, aunque tengan la misma ley que los Bonares. Los subsoberanos en pesos no entran.",
      `Un grupo se grafica sin curva si no tiene al menos dos bonos con ${nf(CFG.soberanos.mdRangoMin)} años o más de diferencia de duration (los cuatro strips de la Serie 1 de BOPREAL vencen el mismo día).`,
      "<b>Brecha:</b> TIR del Bonar − TIR de su Global espejo, en puntos básicos: lo que el mercado cobra de más por la ley argentina. Solo los pares espejo del canje 2020, con el mismo flujo (AL29/GD29, AL30/GD30, AL35/GD35, AE38/GD38, AL41/GD41); los Bonares licitados después (AO27, AO28, AN29, AO29) no tienen espejo en ley Nueva York aunque compartan el año de vencimiento. Debajo del gráfico, la diferencia promedio entre curvas en el tramo de duration en que se superponen: Bonares contra Globales (diferencia de ley), BOPREAL contra Bonares (diferencia de emisor) y Subsoberanos contra Globales (riesgo provincial: casi todos los provinciales son de ley Nueva York).",
    ]))}

    ${sec("riesgopais", "Riesgo país en vivo (réplica)", ul([
      `<b>Qué es.</b> El riesgo país que se publica es el spread, en puntos básicos, del subíndice Argentina del EMBI Global Diversified de J.P. Morgan: cuánto rinde la deuda soberana en dólares de ley extranjera por encima del Tesoro de EE.UU. Desde el 30/9/2025 sale de ese índice (antes era el EMBI+, que solo admite bonos con menos de cinco años desde la emisión) y J.P. Morgan publica un valor por día, al cierre. La pantalla lo <b>replica en vivo con datos públicos</b>: es una estimación propia, no el dato oficial.`,
      `<b>Bonos.</b> Solo los seis Globales ley Nueva York: GD29, GD30, GD35, GD38, GD41 y GD46. Las reglas del EMBI piden dólares, emisor soberano, ley extranjera ("Local law instruments are not eligible"), USD 500 millones o más en circulación, 2,5 años o más para entrar (el bono sale a 6 meses del vencimiento) y rebalanceo el último día hábil de cada mes. Por eso no cuentan los Bonares, el AE38, los AN29/AO27/AO28/AO29, los BOPREAL ni los provinciales.`,
      `<b>Precio.</b> J.P. Morgan usa el precio del mercado internacional (bid de PricingDirect). Acá: precio en pesos de BYMA (${F.data912}) ÷ <b>CCL implícito</b>, el promedio de AL30 ÷ AL30C y GD30 ÷ GD30C. Es precio sucio y por 100 de VN original. Con el precio MEP (línea D) la réplica quedaba hasta 140 pb abajo cuando el CCL se separó del MEP.`,
      "<b>Z-spread de cada bono</b>: el spread s que cumple precio sucio = Σ flujo<sub>k</sub> ÷ (1 + (z(t<sub>k</sub>) + s)/2)<sup>2·t<sub>k</sub></sup>. Flujos del cronograma de cada bono (los mismos de su ficha), liquidación T+1, t en años (días ÷ 365,25) y z = curva cero del Tesoro de EE.UU., armada por bootstrap semestral de la curva par (hasta 1 año, par = cero). Es la definición de J.P. Morgan del spread sobre la curva cero; como los Globales cotizan bajo la par, el peor caso es el vencimiento.",
      "<b>Réplica</b> = Σ VM<sub>i</sub>·D<sub>i</sub>·s<sub>i</sub> ÷ Σ VM<sub>i</sub>·D<sub>i</sub>: promedio de los Z-spreads ponderado por valor de mercado (VN en circulación × precio) por duration de spread (cuánto cae el precio, en %, si el spread sube un punto). Es la forma de agregar que J.P. Morgan usa desde principios de septiembre de 2026. Ponderando solo por valor de mercado se sobrepondera a los bonos cortos.",
      "<b>VN en circulación:</b> lo emitido en el canje de 2020 menos las recompras (GD29: 14,5 M en 2023; GD30: 1.516,9 M en 2023 y 986,3 M en 2025). Las amortizaciones las descuenta el cronograma.",
      "<b>Corregida por sesgo</b> = réplica − promedio de (réplica − oficial) de las últimas 20 ruedas. <b>Banda</b> = ±2 desvíos de ese error en las últimas 60 ruedas. El gráfico recalcula cada cierre con los cierres diarios de data912 y la curva diaria del Tesoro.",
      "<b>Validación</b> (2/1/2025 a 19/11/2026, 453 ruedas): error típico de 7 a 8 pb, RMSE de 17 pb entre octubre de 2025 y agosto de 2026 y de 11 pb desde el 4/9/2026, sesgo de +5 a +7 pb. En días muy movidos el error crece: BYMA cierra una hora antes que Nueva York y el CCL implícito se mueve.",
      "<b>Regla práctica:</b> una baja pareja de 1% en los Globales sube el riesgo país unos 100 ÷ (duration promedio) pb; la pantalla muestra la cuenta del momento.",
      `<b>Referencias:</b> el último cierre oficial sale de ${F.argdatos}; el valor “en rueda” de ${F.ambito} no documenta de dónde sale.`,
    ]))}

    ${sec("calendario", "Calendario de pagos", ul([
      "Para cada instrumento, las fechas y montos de su cronograma, en <b>base 100</b>: lo que paga cada 100 de valor nominal original (Capital = amortización, Interés = cupón). <b>I</b> = solo interés, <b>C+I</b> = capital e interés.",
      "Los pagos que caen en sábado o domingo se muestran el lunes siguiente (se cobran el día hábil posterior). No se contemplan feriados.",
      "Los dólar-linked pagan en pesos al A3500: los montos son sobre el nominal en dólares.",
      "Para el calendario en dólares de todas las ON (monto en circulación × cronograma), ver Liquidez → Calendario de pagos.",
    ]))}

    ${sec("emisores", "Emisores", `${ul([
      "<b>Notas:</b> las vigentes de FIX SCR y de Moody's Local, escala nacional. <b>Ratios:</b> los de la tabla del último informe de calificación (FIX; si no alcanzan, Moody's), tal cual; el período figura en cada panel. Semáforo de cada ratio con umbrales fijos (al pasar el mouse por cada columna).",
      "<b>Rating total (puntaje propio, 0 a 100; no es una calificación):</b> 60% la nota + 40% los ratios. Si hay menos de dos ratios utilizables, la parte de ratios vale 60 (neutro). Bajo riesgo desde 80, moderado de 60 a 79, alto debajo de 60.",
      "<b>Puntos de la nota de largo plazo:</b> AAA 100 · AA+ 95 · AA 90 · AA− 85 · A+ 78 · A 72 · A− 66 · BBB+ 58 · BBB 50 · BBB− 42 · BB+ 34 · BB 28 · BB− 22 · B+ 16 · B 12 · B− 8 · CCC 4 · CC 2 · C 1 · RD/D 0. Solo nota de corto plazo: A1+ 88 · A1 80 · A2 65 · A3 50 · B 25 · C 10 · D 0.",
      "<b>Ratios a 0-100:</b> cada uno por interpolación lineal entre estos puntos (fuera de rango, el extremo); la parte de ratios es el promedio simple.",
    ])}
    ${tabla(["Tipo", "Ratio", "Valor → puntos"], [
      ["Empresas", "Deuda / EBITDA", "≤1x 100 · 2x 85 · 3x 70 · 4x 55 · 5x 40 · 6x 28 · 8x 10 · ≥10x 0 (EBITDA negativo: 0)"],
      ["Empresas", "EBITDA / intereses", "≤0,5x 0 · 1x 10 · 1,5x 25 · 2x 38 · 3x 52 · 4x 65 · 6x 82 · 8x 92 · ≥10x 100"],
      ["Empresas", "Margen EBITDA", "0% 0 · 5% 25 · 10% 42 · 15% 56 · 20% 68 · 25% 76 · 35% 88 · ≥50% 100"],
      ["Empresas y bancos", "ROE", "≤−25% 0 · −10% 20 · 0% 45 · 5% 60 · 10% 74 · 15% 85 · ≥25% 100"],
      ["Empresas", "Flujo libre / ingresos", "≤−25% 0 · −10% 35 · 0% 60 · 5% 78 · ≥15% 100"],
      ["Bancos", "ROA", "≤−2% 0 · 0% 40 · 1% 62 · 2% 80 · ≥4% 100"],
      ["Bancos", "Capital / activos ponderados por riesgo", "≤4% 0 · 8% 40 · 12% 65 · 18% 85 · ≥25% 100 (sin capital regulatorio: patrimonio/activos, ≤5% 0 · 10% 50 · 15% 75 · ≥25% 100)"],
      ["Bancos", "Mora", "≤1% 100 · 2,5% 85 · 5% 60 · 8% 35 · ≥12% 0"],
      ["Bancos", "Cobertura de mora", "≤30% 0 · 70% 55 · 100% 80 · ≥150% 100"],
      ["Provincias", "Balance operativo / ingresos", "≤−10% 0 · 0% 40 · 5% 62 · 10% 82 · ≥15% 100"],
      ["Provincias", "Deuda / ingresos", "≤20% 100 · 40% 80 · 60% 60 · 100% 30 · ≥150% 0"],
      ["Provincias", "Servicio de deuda / ingresos", "≤3% 100 · 6% 82 · 10% 60 · 15% 35 · ≥25% 0"],
      ["Provincias", "Balance operativo / intereses", "0x 0 · 1x 25 · 2x 50 · 5x 78 · ≥10x 100 (Moody's: intereses/ingresos, ≤3% 100 · 6% 70 · 10% 40 · ≥15% 0)"],
    ])}
    ${ul([
      "<b>Panel de cada emisor:</b> resumen y análisis escritos en palabras propias a partir del informe (no se reproduce el texto de la calificadora); curva de sus ON contra la del sector (desvío promedio en pb); directorio de la última nómina de autoridades presentada en la CNV (sin DNI ni CUIT de las personas); accionistas y grupo con su fuente.",
      "Los ratios de cada calificadora pueden definir deuda, EBITDA e intereses a su manera: comparar entre emisores de la misma calificadora es más preciso.",
    ])}`)}

    ${sec("portafolio", "Mi Portafolio", ul([
      "Sin sesión, las tenencias se guardan <b>solo en tu navegador</b>: si borrás los datos del sitio o cambiás de dispositivo, no están. Si ingresaste, se guardan en tu cuenta y las ves desde cualquier PC.",
      "<b>Valor de mercado:</b> precio dirty vivo × nominales ÷ 100. <b>PnL precio:</b> valor de mercado − costo (precio de cada compra × nominales), solo compras con precio. <b>Cobrado:</b> cupones y amortizaciones pagados desde la fecha de cada compra (según el cronograma del bono: si el emisor no pagó, igual figura). <b>Resultado total:</b> PnL precio + cobrado. Los tres se muestran en USD y, entre paréntesis, en % sobre el costo.",
      "<b>TIR (histórica) de cada especie:</b> la tasa anual (XIRR, días corridos / 365) que iguala todo lo que pusiste con todo lo que sacaste y sacarías vendiendo hoy, desde la primera compra: cada compra (con sus gastos) es un flujo negativo en su fecha, cada venta (neta de gastos) es positiva en su fecha, cada cupón o amortización cobrado es positivo en su fecha de pago (sobre los nominales que tenías ese día) y el valor de mercado de lo que queda (precio actual) es positivo hoy. Incluye lo que ya vendiste: si vendiste y volviste a comprar la misma especie, la TIR sigue contando desde la primera compra. Es la misma del pie del panel de cada especie. Las compras y ventas tienen que tener fecha y precio. Con menos de 30 días desde la primera compra no se muestra: anualizar un movimiento de pocos días da números sin sentido. La fila <b>Total</b> suma los montos y calcula la TIR con los flujos de todas las especies juntos (también su historia). En los sub-portafolios la TIR es la de lo que tenés (compras de ese sub-portafolio, cobros y venta hoy).",
      "<b>Portafolio como una sola ON:</b> se suman los flujos futuros de todas las tenencias (a tus nominales) y se tratan como el flujo de un único bono cuyo precio es el valor de mercado. De ahí salen TIR, Mod. Duration, Macaulay, convexidad, DV01, paridad (valor ÷ valor técnico), cupón corriente (intereses de los próximos 12 meses ÷ valor) y vida promedio (plazo medio de las amortizaciones), exactos desde el flujo. La TIR promedio ponderada por valor es solo un atajo.",
      "<b>Aporte a la MD:</b> peso de la tenencia × su Mod. Duration (la suma da la de la cartera). Las tenencias sin cotización o sin flujo se excluyen y se avisa.",
      "<b>TIR actual y paridad:</b> las de cada especie al precio de hoy, las mismas del listado (paridad = precio dirty ÷ valor técnico × 100).",
      "<b>Compras y ventas:</b> en el panel de cada especie (▸) se cargan compras y ventas, totales o parciales, con fecha, precio dirty y nominales; el registro las muestra por fecha con la tenencia que queda después de cada una. Una venta no puede superar lo que tenías a su fecha. El registro suma una fila por cada <b>cupón o amortización cobrado</b>: nominales que tenías ese día (comprados antes de ese día y no vendidos antes de ese día) × pago cada 100 VN del cronograma ÷ 100; no se pueden borrar porque salen del cronograma y ya están dentro del resultado de la venta o del no realizado. Al pie, <b>toda la plata de la especie</b>: pagado en compras (con gastos), cobrado en ventas (netas de gastos) y en cupones y amortizaciones, valor hoy de lo que queda al precio dirty, y <b>resultado total</b> = ventas netas + cobros + valor hoy − pagado, que es igual al realizado + el no realizado (% sobre lo pagado; TIR = XIRR de todos esos movimientos, vendiendo hoy, con 30 días o más). Las compras quedan como se cargaron y las ventas aparte: lo que queda y el resultado se recalculan al mostrar.",
      "<b>Costo de lo vendido, PPC o PEPS</b> (botón arriba de Posiciones, aparece cuando hay ventas): con <b>PPC</b> cada venta sale de todas las compras anteriores en proporción, al precio promedio (lo que queda conserva su PPC); con <b>PEPS</b> salen primero las compras más viejas. En una venta total dan lo mismo; en una parcial cambian el resultado de esa venta y el costo de lo que queda. Como no se carga la hora, una venta sale primero de lo que tenías antes de ese día; las compras del mismo día solo cubren lo que falte (si vendés y recomprás con lo que sobró, la recompra queda con su precio).",
      "<b>Gastos del bróker</b> (opcionales, en cada compra y venta): en % del monto (precio × nominales ÷ 100), en USD, o en pesos pasados a dólares al MEP del día de la operación (punto medio de compra y venta de " + F.argdatos + "; el de hoy, " + F.dolarapi + " en vivo; se puede corregir). Los de la compra suman al costo y a la TIR, no al PPC; los de la venta restan de lo cobrado.",
      "<b>Resultados realizados:</b> por cada especie con ventas: <b>costo</b> de lo vendido (con sus gastos de compra), <b>venta neta</b> (precio × nominales ÷ 100 − gastos), <b>cobrado</b> (cupones y amortizaciones sobre lo vendido entre cada compra y la venta: los del día de la compra no, los del día de la venta sí), <b>resultado</b> = venta neta − costo + cobrado (% sobre el costo) y <b>TIR</b> (XIRR de compras, cobros y venta; con menos de 30 días no se muestra). Abajo, el resultado total del portafolio = realizado + no realizado de las tenencias (PnL precio + cobrado).",
      ...(PREM ? [
        "<b>Contra su media de 20 ruedas</b> (con sesión): entre paréntesis, si la TIR de hoy está por arriba o por debajo del promedio de las últimas 20 ruedas con cierre, y si la paridad está cara (por arriba de su promedio) o barata (por debajo). La serie es la de <a href=\"#/metodologia?baratas\">Baratas vs su media</a>: especie D, cierres aislados descartados y la rueda de hoy con el precio vivo incluida en el promedio; la TIR de cada rueda sale de su cierre con los flujos contados desde su liquidación. Sin la serie en dólares (dólar-linked), con menos de 20 ruedas o sin operaciones en los últimos 10 días dice \"sin media\". TIR por arriba y paridad barata suelen ir juntas: las dos dicen que el precio está bajo su promedio reciente.",
        "<b>Oportunidades de rotación</b> (con sesión): cada especie de la cartera contra los bonos parecidos de <a href=\"#/metodologia?rotacion\">Rotación</a> y, además, contra todas las ON de su mismo emisor, con el mismo ratio de paridades, desvío contra el último año, vuelta a la media y otras veces. Se listan los pares en que la tuya está cara por 1 desvío o más (venderla y comprar la otra); los pares en rango y los que no tienen datos suficientes quedan al pie.",
      ] : []),
    ]))}

    ${sec("armador", "Armador de cartera (Mi Portafolio)", ul([
      "<b>Para qué sirve:</b> elegís monto, objetivo (current yield o TIR), cada cuánto querés cobrar, duration máxima, calificación mínima, sectores y si sumás soberanos, provinciales o BOPREAL; el algoritmo devuelve las 3 carteras de mayor objetivo que cumplen todo. Los parámetros quedan guardados en tu navegador.",
      "<b>Precio y métricas de cada especie:</b> precio de compra = punta vendedora en vivo (data912; BYMA de respaldo), o el último precio si no hay punta. Con el cronograma del bono: TIR act/365 desde la liquidación T+1, Mod. Duration = Macaulay ÷ (1 + TIR) y current yield = cupón vigente × valor residual ÷ precio limpio (precio − interés corrido).",
      "<b>Filtros:</b> ON hard-dollar (las dólar-linked no entran). Calificación: la de la clase en FIX, si no la del emisor en FIX o en Moody's Local (la misma de Calificaciones; con &quot;Solo ON con nota propia de la clase&quot; quedan afuera las que toman la del emisor, marcadas &quot;emisor&quot; en la tabla); provinciales con la nota que tengan cargada. Soberanos del Tesoro y BOPREAL no tienen nota en escala nacional y entran sin ese filtro. Liquidez: operó hoy al menos 1.000 VN o tiene compra y venta a menos de 2%. Se descartan especies a días de un pago (Mod. Duration menor a 0,25), con TIR mayor a 50%, con TIR menor a la mínima pedida o que vencen antes del vencimiento mínimo.",
      "<b>Pesos:</b> cada especie entre el peso mínimo y el máximo. Como el objetivo de la cartera es el promedio ponderado del de cada especie (lineal), el reparto óptimo da el mínimo a todas y el resto, hasta el máximo, a las de mayor objetivo. Nominales = peso × monto ÷ precio, redondeados para abajo (al múltiplo de negociación en las que van de a N nominales, como DNC7 de a 100); cada especie tiene que llegar a su lámina mínima.",
      "<b>Frecuencia de cobro y \"Exigir esa frecuencia durante\":</b> se juntan las fechas de pago (cupón o amortización) de todas las especies; desde la liquidación y durante el plazo elegido (12, 18, 24 o 36 meses) nunca pueden pasar más meses que los de la frecuencia entre un cobro y el siguiente, incluido el tramo final (si todas vencen antes de que termine el plazo, no cumple). El plazo importa porque las ON van venciendo y el calendario se ralea. Se toma la fecha del cronograma, sin correr fines de semana ni feriados.",
      "<b>Nota propia de la clase:</b> las ON emitidas en el exterior bajo ley de Nueva York (por ejemplo CGC Clase 38, Edenor Clases 7 y 10) no tienen calificación propia en escala nacional: las califican agencias internacionales en escala global. Por defecto toman la nota del emisor (en la tabla dice \"emisor\"); el tilde las deja afuera. Revisado el 26/11/2026: las notas A/A+ que traía la planilla original para algunas de esas clases eran notas viejas de sus emisores, no de las clases.",
      "<b>Curva y aporte al riesgo de cada opción:</b> el mismo análisis de Mi Portafolio (curva TIR / Mod. Duration con el portafolio como rombo, y composición con el aporte de cada especie a la Mod. Duration y al DV01), con las especies a su precio de compra.",
      "<b>Agregar a Mi Portafolio:</b> suma una compra por especie (fecha de hoy, precio de compra, nominales). Si marcás \"como sub-portafolio\", quedan agrupadas con el nombre que elijas y los parámetros de la búsqueda como criterios.",
      "<b>Búsqueda:</b> exhaustiva entre todas las combinaciones de la cantidad de especies pedida (opcionalmente una por emisor), con poda: los candidatos se recorren de mayor a menor objetivo y una rama se abandona cuando ni completándola con el mejor que queda puede superar a la tercera mejor cartera encontrada. Con el universo y los filtros de un caso típico tarda menos de un segundo; si pasa de 8 segundos se corta y se avisa que puede haber carteras mejores.",
      "<b>Resultado:</b> current yield, TIR y Mod. Duration ponderados por monto; TIR del flujo consolidado (todos los cobros a tus nominales contra lo invertido); renta de los próximos 12 meses; cobro más espaciado dentro del plazo exigido; calendario completo. No incluye comisiones ni impuestos y no es una recomendación de inversión.",
    ]))}

    ${sec("subportafolios", "Sub-portafolios (Mi Portafolio)", ul([
      "<b>Qué son:</b> grupos de tus compras con un nombre y criterios que elegís vos. Mis tenencias muestra siempre todo junto; en Sub-portafolios cada grupo se ve y se analiza por separado.",
      "<b>Reglas:</b> cada compra puede estar en un solo sub-portafolio (una misma ON comprada en distintas fechas puede repartirse entre varios). Borrar un sub-portafolio no borra compras. Se guardan donde se guarda tu portafolio: en este navegador o, si ingresaste, en tu cuenta.",
      "<b>Análisis:</b> el de Mi Portafolio, solo con las compras del grupo: flujos sumados como una sola ON (TIR, Mod. Duration, convexidad, DV01, paridad, cupón corriente, vida promedio), curva TIR / Mod. Duration, composición y aporte al riesgo, flujo consolidado y sensibilidad.",
      "<b>Tenencias del grupo:</b> la misma tabla que Mis tenencias, con el peso de cada especie: PnL precio, Cobrado, Resultado total (en USD y, entre paréntesis, % sobre el costo) y TIR vendiendo hoy al precio actual, más la fila Total del grupo. Se calculan como en Mi Portafolio (ver arriba).",
      "<b>Desde el Armador:</b> la cartera elegida se guarda como sub-portafolio con los parámetros de la búsqueda como criterios, y se puede volver a buscar con los mismos parámetros.",
    ]))}

    ${sec("intradiarias", "Operaciones intradiarias (Mi Portafolio)", ul([
      "<b>Qué son:</b> comprar y vender la misma especie, por los mismos nominales, el mismo día (vender y recomprar, o comprar y vender). La tenencia no cambia, por eso se registran aparte y no en Mis tenencias: si también se cargaran ahí como venta y compra, el resultado se contaría dos veces. Se guardan donde se guarda tu portafolio: en tu cuenta si ingresaste.",
      "<b>Resultado bruto</b> = (precio de venta − precio de compra) × nominales ÷ 100, en dólares, con los precios por cada 100 de VN. Como las dos puntas liquidan el mismo día, el interés corrido es igual en las dos y se cancela: da lo mismo cargar precio limpio o sucio si se usa el mismo en las dos.",
      "<b>Gastos:</b> los de cada boleto (arancel del bróker y derechos de mercado), cargados en % del monto de esa punta, en USD, o en pesos divididos por el tipo de cambio (el que figura en el boleto; si no, el MEP del día: punto medio de compra y venta del dólar bolsa de ArgentinaDatos, o el de dolarapi.com en vivo para hoy). Los aranceles de tu bróker solo sirven para completarlos solos: la primera punta del día paga arancel + derechos y la segunda lo mismo, salvo que el bróker bonifique la intradiaria (por ejemplo, Veta Capital cobra el arancel entero en la primera operación del día de una especie y nada en la segunda), en cuyo caso la segunda paga solo los derechos. Si tu bróker cobra IVA sobre el arancel, va sumado al %.",
      "<b>Resultado neto</b> = bruto − gastos de las dos puntas; el % es sobre el monto comprado. <b>Equilibrio</b> = gastos ÷ nominales × 100: los puntos de precio que tenía que moverse la especie para cubrir los gastos. Ejemplo: 700 VN, venta a 96,00 y recompra a 94,35 = bruto USD 11,55; con arancel 0,15% y derechos 0,01% y bonificación intradiaria, gastos USD 1,08 (venta) + USD 0,07 (compra) = USD 1,14, neto USD 10,41 (+1,58%) y equilibrio 0,16 puntos.",
      "<b>Resumen:</b> totales del período y la especie elegidos (operaciones, ganadoras y perdedoras por resultado neto, bruto, gastos y su peso sobre el bruto, neto y neto promedio por operación), y los mismos totales por mes y por especie. El % del total es neto ÷ suma de lo comprado. Se puede bajar en CSV para Excel. No incluye impuestos.",
    ]))}

    ${sec("fci", "Fondos comunes de inversión", ul([
      "<b>Listado y ficha:</b> fondos de Renta Fija y Renta Mixta con la composición semanal de cartera que publica la CNV (cada activo con su % del patrimonio). Valor estimado de cada activo = % × patrimonio neto, en la moneda del fondo. Patrimonio en dólares = patrimonio ÷ dólar MEP de la fecha de la cartera (fondos en pesos). % en ON = suma de los activos que son obligaciones negociables.",
      "<b>Ranking de rendimientos:</b> variación de la cuotaparte (CAFCI) entre la última fecha y la fecha base de cada columna (día, mes, año, en lo que va del año); si ese día no hay dato, se toma la fecha más cercana con datos. Es rendimiento pasado, sin impuestos ni distribuciones. Los fondos chicos se ocultan por defecto (sus cuotapartes suelen tener errores de carga).",
      "<b>FCI con más tenencia de una ON:</b> ver Ficha del bono.",
    ]))}

    ${sec("liquidez", "Liquidez", `<p>La sección Liquidez (vencimientos de ON contra caja, calendario de pagos en dólares, estrés si se cierra el mercado, caja libre, apalancamiento y solidez de balance) tiene su propia página de metodología, con fórmulas, fuentes de cada número y controles de calidad en vivo: <a href="#/liquidez/metodo">Liquidez → Metodología y fuentes</a>.</p>`)}

    <p class="sec-nota muted">Los cálculos se hacen en tu navegador con los datos de las fuentes citadas; pueden tener errores o demoras. Contenido educativo e informativo, no es asesoramiento ni recomendación de inversión.</p>`;
  const ancla = (location.hash.split("?")[1] || "").trim();
  if (ancla) document.getElementById("mt-" + ancla)?.scrollIntoView({ block: "start" });
}
