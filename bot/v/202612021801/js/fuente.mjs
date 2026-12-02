// Origen de los JSON de data/ (universo, emisores, marcas, gobierno, ricos, liquidez, montos_on).
// En producción salen del repo público clubfci2-datos (GitHub Pages): se actualizan con
// "Publicar datos.bat" sin deploy en Netlify. Si el repo no responde en 4 s, devuelve algo que no es
// JSON válido o falla la validación, se usa la copia empaquetada en el propio sitio (data/).
//
// Modos (se elige con ?datos=... en la URL y queda guardado en localStorage; ?datos=auto lo borra):
//   auto (por defecto)  localhost -> copia local; cualquier otro host -> repo externo con respaldo local
//   local               siempre la copia del sitio
//   externo             repo externo con respaldo local (sirve para probarlo desde localhost)
//   roto / corrupto     prueba del respaldo: el externo devuelve 404 / un texto que no es JSON
// En Node (bot y seguimiento) no hay página: el modo sale de CLUBFCI_BASE (localhost -> local).

export const EXTERNO = "https://fabriciojoel.github.io/clubfci2-datos";
const TIMEOUT_MS = 4000;
const LS = "clubfci.datos";
const ES_NODE = typeof window === "undefined";

export function modoDatos() {
  if (ES_NODE) return /localhost|127\.0\.0\.1/.test(globalThis.CLUBFCI_BASE || "") ? "local" : "externo";
  try {
    const q = new URLSearchParams(location.search).get("datos");
    if (q === "auto") localStorage.removeItem(LS);
    else if (q) localStorage.setItem(LS, q);
    const m = localStorage.getItem(LS);
    if (["local", "externo", "roto", "corrupto"].includes(m)) return m;
  } catch {}
  return /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? "local" : "externo";
}

function urlLocal(nombre) {
  return (ES_NODE ? (globalThis.CLUBFCI_BASE || "") + "/" : "") + "data/" + nombre;
}

async function traer(url, validar) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(url, { signal: ac.signal });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const j = await r.json();
    if (validar && !validar(j)) throw new Error("no pasó la validación");
    return j;
  } finally {
    clearTimeout(t);
  }
}

// nombre: "universo.json", "emisores.json"... Devuelve el JSON; tira Error si ni el externo ni la copia local sirven.
export async function cargarDato(nombre, validar) {
  const modo = modoDatos();
  if (modo !== "local") {
    const url = modo === "roto" ? `${EXTERNO}/no-existe/${nombre}`
      : modo === "corrupto" ? `${EXTERNO}/README.md`
      : `${EXTERNO}/data/${nombre}`;
    try { return await traer(url, validar); }
    catch (e) { console.warn(`[fuente] ${nombre}: el repo externo falló (${e.message}); uso la copia del sitio`); }
  }
  const ul = urlLocal(nombre);
  try { return await traer(ul, validar); }
  catch (e) { throw new Error(`data/${nombre}: ${e.message}`); }
}
