// Parámetros de cálculo y de pantalla que se pueden cambiar SIN deploy: data/calculo.json.
// El archivo se publica con "Publicar datos.bat" (igual que el resto de data/) y la página lo lee al
// arrancar (data.js -> cargarConfig). Acá viven los valores por defecto: si el archivo falta, no carga o
// trae un valor inválido, rige el default (el valor malo se ignora y queda un aviso en consola).
// build.mjs valida el archivo con validarConfig() y frena la publicación si hay errores.
//
// Los módulos importan CFG y leen los valores AL USAR (no al cargar el módulo), porque la config llega
// después de que los módulos se evalúan. Los objetos (CFG.sectores.filtro...) se mutan en el lugar.
import { cargarDato } from "@clubfci/js/fuente.js";

export const CFG = {
  sectores: {
    // Puntos que no entran al gráfico ni a la curva (TIR anualizada sin sentido a días del vencimiento).
    filtro: { mdMin: 0.25, tirMin: -5, tirMax: 50 },
    // Detección de ON atípicas: minN = mínimo de ON del grupo; k = dispersiones (MAD×1,4826); pisoPp = piso
    // en puntos porcentuales de TIR; maxFrac = tope de puntos marcados (0,10 = 10%).
    atipicos: { minN: 8, k: 3.5, pisoPp: 3, maxFrac: 0.1 },
    // Mínimo de ON para ajustar cada tipo de curva.
    modelos: { log: 2, poli: 6, ns: 10 },
    // Mínimo de ON de un sector para dibujarle curva propia.
    minCurvaSector: 3,
  },
  soberanos: {
    // Años de duration entre el bono más corto y el más largo para ajustar una curva.
    mdRangoMin: 0.5,
  },
  liquidez: {
    // Zonas del gráfico: fuerte = liquidez >= x y pagos/EBITDA <= y; débil = liquidez <= x y pagos/EBITDA >= y.
    fuerte: { x: 2, y: 0.25 },
    debil: { x: 1, y: 0.5 },
    // Límites del gráfico (eje x logarítmico de xmin a xmax; eje y de 0 a ymax).
    escala: { xmin: 0.1, xmax: 40, ymax: 1.1 },
    // CAPEX de mantenimiento = esta fracción del CAPEX del año móvil.
    capexMant: 0.4,
    // Horizontes (meses) del calendario de pagos.
    horizontes: [12, 24, 36, 60],
  },
  escenarios: {
    // Fechas de referencia del análisis (AAAA-MM-DD).
    eleccion: "2027-10-24",
    ballotage: "2027-11-21",
  },
  puntaje: {
    // Cortes de 0 a 100 para los 7 colores (nv1 desde el primer corte, nv2 desde el segundo...; debajo del último, nv7).
    cortes: [80, 67, 55, 45, 33, 20],
  },
  mercado: {
    // ON con vencimiento a esta cantidad de días o menos: la TIR no se muestra.
    diasTirMin: 15,
    // Si (venta − compra) / último supera esto, las puntas se consideran muy separadas.
    spreadMax: 0.05,
  },
  portafolio: {
    // Con menos tenencias graficables la curva del portafolio es solo ilustrativa.
    pocasTenencias: 6,
  },
};

// Reglas de validación por ruta: [min, max] para números; "fecha" para AAAA-MM-DD; "lista:min:max:n1:n2" para arrays.
const REGLAS = {
  "sectores.filtro.mdMin": [0, 5], "sectores.filtro.tirMin": [-100, 20], "sectores.filtro.tirMax": [5, 500],
  "sectores.atipicos.minN": [3, 100], "sectores.atipicos.k": [1, 20], "sectores.atipicos.pisoPp": [0, 50], "sectores.atipicos.maxFrac": [0, 0.5],
  "sectores.modelos.log": [2, 100], "sectores.modelos.poli": [3, 100], "sectores.modelos.ns": [5, 100],
  "sectores.minCurvaSector": [2, 50],
  "soberanos.mdRangoMin": [0, 10],
  "liquidez.fuerte.x": [0.1, 100], "liquidez.fuerte.y": [0, 5], "liquidez.debil.x": [0.1, 100], "liquidez.debil.y": [0, 5],
  "liquidez.escala.xmin": [0.001, 10], "liquidez.escala.xmax": [1, 1000], "liquidez.escala.ymax": [0.5, 10],
  "liquidez.capexMant": [0, 1],
  "liquidez.horizontes": "lista:1:240:2:8",   // lista:minimo:maximo:cantidad mínima:cantidad máxima
  "escenarios.eleccion": "fecha", "escenarios.ballotage": "fecha",
  "puntaje.cortes": "cortes",
  "mercado.diasTirMin": [0, 365], "mercado.spreadMax": [0, 1],
  "portafolio.pocasTenencias": [2, 50],
};

const esFecha = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + "T12:00:00"))
  && new Date(s + "T12:00:00").toISOString().slice(0, 10) === s;
const esObj = (v) => v && typeof v === "object" && !Array.isArray(v);

// Valida un objeto de configuración contra CFG. Devuelve { errores: [...], limpio: {...} } donde `limpio`
// tiene solo los valores correctos (misma forma que CFG). Claves que empiezan con "_" son comentarios.
export function validarConfig(obj) {
  const errores = [], limpio = {};
  if (!esObj(obj)) return { errores: ["la configuración no es un objeto JSON"], limpio };
  const poner = (ruta, v) => {
    const ps = ruta.split("."); let o = limpio;
    for (const p of ps.slice(0, -1)) o = o[p] || (o[p] = {});
    o[ps[ps.length - 1]] = v;
  };
  const recorrer = (dado, defecto, pre) => {
    for (const k of Object.keys(dado)) {
      if (k.startsWith("_")) continue;
      const ruta = pre ? pre + "." + k : k;
      if (!(k in defecto)) { errores.push(`${ruta}: parámetro desconocido`); continue; }
      const d = defecto[k], v = dado[k], regla = REGLAS[ruta];
      if (esObj(d)) {
        if (!esObj(v)) errores.push(`${ruta}: tiene que ser un grupo { ... }`);
        else recorrer(v, d, ruta);
      } else if (regla === "fecha") {
        if (esFecha(v)) poner(ruta, v); else errores.push(`${ruta}: fecha inválida (formato AAAA-MM-DD): ${JSON.stringify(v)}`);
      } else if (regla === "cortes") {
        const ok = Array.isArray(v) && v.length === d.length && v.every((x, i) => typeof x === "number" && x >= 0 && x <= 100 && (i === 0 || x < v[i - 1]));
        if (ok) poner(ruta, v.slice()); else errores.push(`${ruta}: tienen que ser ${d.length} números de 0 a 100, de mayor a menor`);
      } else if (typeof regla === "string" && regla.startsWith("lista:")) {
        const [lo, hi, nmin, nmax] = regla.split(":").slice(1).map(Number);
        const ok = Array.isArray(v) && v.length >= nmin && v.length <= nmax && v.every((x) => Number.isInteger(x) && x >= lo && x <= hi);
        if (ok) poner(ruta, v.slice()); else errores.push(`${ruta}: tiene que ser una lista de ${nmin} a ${nmax} enteros entre ${lo} y ${hi}`);
      } else if (typeof d === "number") {
        const [mn, mx] = regla || [-Infinity, Infinity];
        if (typeof v === "number" && Number.isFinite(v) && v >= mn && v <= mx) poner(ruta, v);
        else errores.push(`${ruta}: ${JSON.stringify(v)} no es un número entre ${mn} y ${mx}`);
      }
    }
  };
  recorrer(obj, CFG, "");
  // Relaciones entre parámetros (cada una por separado puede estar bien y juntas no).
  const f ={ ...CFG.sectores.filtro, ...(limpio.sectores?.filtro || {}) };
  if (f.tirMin >= f.tirMax) errores.push("sectores.filtro: tirMin tiene que ser menor que tirMax");
  const e = { ...CFG.liquidez.escala, ...(limpio.liquidez?.escala || {}) };
  if (e.xmin >= e.xmax) errores.push("liquidez.escala: xmin tiene que ser menor que xmax");
  return { errores, limpio };
}

const mezclar = (dest, src) => {
  for (const k of Object.keys(src)) {
    if (esObj(src[k]) && esObj(dest[k])) mezclar(dest[k], src[k]);
    else dest[k] = src[k];
  }
};

// Aplica la configuración válida sobre CFG (en el lugar). Devuelve la lista de errores.
export function aplicarConfig(obj) {
  const { errores, limpio } = validarConfig(obj);
  mezclar(CFG, limpio);
  return errores;
}

// Fecha local (a las 00:00) de un AAAA-MM-DD de la config.
export const fechaCfg = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };

// Carga data/calculo.json (repo externo con respaldo local, ver fuente.js). Nunca falla: sin archivo, rigen los defaults.
let _p = null;
export function cargarConfig() {
  if (!_p) {
    _p = cargarDato("calculo.json")
      .then((j) => { for (const e of aplicarConfig(j)) console.warn("[config] " + e + " (se usa el valor por defecto)"); })
      .catch((e) => console.warn("[config] sin calculo.json (" + e.message + "): valores por defecto"));
  }
  return _p;
}
