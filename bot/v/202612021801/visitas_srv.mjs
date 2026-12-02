// Contador de visitantes diarios (los comandos del bot están en bot_webhook.mjs). Lo usan:
//   netlify/functions/visita.mjs     POST /api/visita  (lo llama index.html una vez por día y navegador)
//   bot_webhook.mjs                  /visitas y el cierre de las 17:30 (contarPorDia, textoVisitas)
//   server.js                        las dos rutas en desarrollo, con un archivo local
//
// Cada visitante del día es UNA clave del store "visitas": `d/AAAA-MM-DD/<hash>`, con hash = sha256 de
// (sal + día + IP + navegador), recortado. No se guarda la IP ni nada que identifique a la persona, y el
// mismo visitante el mismo día pisa su propia clave (no suma dos veces). Una clave por visitante en
// vez de un contador evita perder visitas cuando llegan dos a la vez (Blobs no tiene incrementos).
// Contar = listar las claves del día. "Únicos por día": el que vuelve otro día cuenta en cada uno.
//
// store = { set(clave, valor), list(prefijo) → [claves] }

import crypto from "node:crypto";

const TZ = "America/Argentina/Buenos_Aires";
const BOTS = /bot|crawl|spider|slurp|headless|lighthouse|preview|facebookexternalhit|whatsapp|telegram/i;

export const diaAR = (d = new Date()) => d.toLocaleDateString("sv-SE", { timeZone: TZ });   // AAAA-MM-DD

export async function registrarVisita(req, store, ip) {
  if (req.method !== "POST") return new Response(null, { status: 405 });
  const ua = req.headers.get("user-agent") || "";
  if (!ua || BOTS.test(ua)) return new Response(null, { status: 204 });
  const dia = diaAR();
  const sal = process.env.SEGUIMIENTO_CLAVE || "clubfci2";
  const hash = crypto.createHash("sha256").update(`${sal}|${dia}|${ip || "?"}|${ua}`).digest("hex").slice(0, 20);
  await store.set(`d/${dia}/${hash}`, "1");
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}

// { "AAAA-MM-DD": cantidad } de todos los días con visitas
export async function contarPorDia(store) {
  const porDia = {};
  for (const k of await store.list("d/")) {
    const dia = k.split("/")[1];
    if (dia) porDia[dia] = (porDia[dia] || 0) + 1;
  }
  return porDia;
}

const DIAS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
function etiqueta(iso, i) {
  const [a, m, d] = iso.split("-").map(Number);
  const nom = DIAS[new Date(Date.UTC(a, m - 1, d)).getUTCDay()];
  const base = `${nom} ${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}`;
  return i === 0 ? `Hoy (${base})` : i === 1 ? `Ayer (${base})` : base;
}

export async function textoVisitas(store, n = 7) {
  const porDia = await contarPorDia(store);
  const hoy = new Date(diaAR() + "T12:00:00Z");
  const filas = [];
  let total = 0, max = 0;
  for (let i = 0; i < n; i++) {
    const iso = new Date(hoy.getTime() - i * 86400000).toISOString().slice(0, 10);
    const c = porDia[iso] || 0;
    total += c; max = Math.max(max, c);
    filas.push([etiqueta(iso, i), c]);
  }
  const ancho = Math.max(...filas.map((f) => f[0].length));
  const lineas = filas.map(([e, c]) => `${e.padEnd(ancho)} ${String(c).padStart(4)}`);
  const desde = Object.keys(porDia).sort()[0];
  return [
    `📊 <b>Visitantes únicos por día</b> — clubfci2`,
    `<pre>${lineas.join("\n")}</pre>`,
    `Últimos ${n} días: <b>${total}</b> · promedio ${(total / n).toFixed(1).replace(".", ",")}/día · máximo ${max}`,
    desde ? `<i>Se cuenta desde el ${desde.split("-").reverse().join("/")}. Mismo navegador el mismo día = 1.</i>` : `<i>Todavía no hay visitas registradas.</i>`,
  ].join("\n");
}
