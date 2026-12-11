// Funciones del bot que son SOLO de Fabricio (chat privado) y lo que corre programado:
//   /alerta TICKER tir|paridad|precio [>|<] VALOR   alta de una alerta (avisa una vez y se borra)
//   /alertas                                         lista; /alerta borrar N
//   revisarAlertas()   cada 30 min en rueda (netlify/functions/seguimiento-cron.mjs)
//   registrarUso / textoUso   consultas al bot por día (se ven en /visitas y en el cierre)
//   textoCierre        resumen de las 17:30 (netlify/functions/bot-cierre.mjs)
//
// Todo vive en el store "visitas" (valores string): `bot/alertas` = JSON [...], y una clave por consulta
// `q/AAAA-MM-DD/<donde>/<comando>/<arg>/<hora><azar>` (contar = listar, sin carreras al escribir).

import { valorDe, escH, num, textoTenencia } from "./bot_srv.mjs";
import { diaAR } from "./visitas_srv.mjs";
import { enviarTelegram } from "./telegram_srv.mjs";

const CAMPOS = { tir: "tir", paridad: "paridad", par: "paridad", precio: "precio", px: "precio" };
const fmtCampo = (c, v) => (c === "precio" ? num(v, 2) : `${num(v, 2)}%`);
const MAX_ALERTAS = 30;

async function leerAlertas(store) {
  try { const a = JSON.parse((await store.get("bot/alertas")) || "[]"); return Array.isArray(a) ? a : []; } catch { return []; }
}
const guardarAlertas = (store, a) => store.set("bot/alertas", JSON.stringify(a));
const descr = (a) => `${a.ticker} ${a.campo === "tir" ? "TIR" : a.campo} ${a.dir === ">" ? "≥" : "≤"} ${fmtCampo(a.campo, a.objetivo)}`;

const USO_ALERTA = "Uso: /alerta DNCAD tir 18 · /alerta DNCAO precio 120000 · /alerta YMCXD paridad &lt; 100\n/alertas para ver las activas, /alerta borrar 2 para sacar una.";

// /alerta … → texto de respuesta
export async function comandoAlerta(store, arg) {
  const p = String(arg || "").trim().split(/\s+/).filter(Boolean);
  if (!p.length) return USO_ALERTA;
  if (/^(borrar|sacar|quitar)$/i.test(p[0])) {
    const n = parseInt(p[1], 10), a = await leerAlertas(store);
    if (!(n >= 1 && n <= a.length)) return `No hay alerta número ${escH(p[1] || "")}. Mirá /alertas.`;
    const [x] = a.splice(n - 1, 1);
    await guardarAlertas(store, a);
    return `🗑 Borrada: ${escH(descr(x))}`;
  }
  const [ticker, campoTxt, ...resto] = p;
  const campo = CAMPOS[String(campoTxt || "").toLowerCase()];
  let dir = null, valTxt = resto.join("");
  const md = /^([<>])=?(.*)$/.exec(valTxt);
  if (md) { dir = md[1]; valTxt = md[2]; }
  const objetivo = parseFloat(valTxt.replace(/\./g, "").replace(",", ".").replace("%", ""));
  if (!campo || !isFinite(objetivo)) return USO_ALERTA;
  const r = await valorDe(ticker, campo);
  if (!r) return `No encontré ${escH(ticker.toUpperCase())} entre los bonos de clubfci2.`;
  if (r.v == null) return `Hoy no hay ${campo} para ${escH(ticker.toUpperCase())} (sin precio de mercado), así que no puedo saber hacia dónde va. Indicá la dirección: /alerta ${escH(ticker.toUpperCase())} ${campo} &gt; ${valTxt}`;
  dir = dir || (objetivo >= r.v ? ">" : "<");
  const a = await leerAlertas(store);
  if (a.length >= MAX_ALERTAS) return `Ya hay ${MAX_ALERTAS} alertas: borrá alguna con /alerta borrar N.`;
  const nueva = { ticker: ticker.toUpperCase(), campo, dir, objetivo, inicial: r.v, creada: new Date().toISOString() };
  a.push(nueva);
  await guardarAlertas(store, a);
  return `🔔 Alerta creada: <b>${escH(descr(nueva))}</b>\nHoy: ${fmtCampo(campo, r.v)}. Se revisa cada 30 min en horario de rueda y avisa una sola vez.`;
}

export async function textoAlertas(store) {
  const a = await leerAlertas(store);
  if (!a.length) return "No hay alertas activas.\n\n" + USO_ALERTA;
  const filas = await Promise.all(a.map(async (x, i) => {
    const r = await valorDe(x.ticker, x.campo).catch(() => null);
    return `${i + 1}. <b>${escH(descr(x))}</b> · hoy ${r && r.v != null ? fmtCampo(x.campo, r.v) : "—"}`;
  }));
  return `🔔 <b>Alertas activas</b>\n${filas.join("\n")}\n\n/alerta borrar N para sacar una.`;
}

// Revisión programada: avisa y borra las que se cumplieron. Devuelve cuántas avisó.
export async function revisarAlertas(store) {
  const a = await leerAlertas(store);
  if (!a.length) return 0;
  const cumplidas = [];
  for (const x of a) {
    const r = await valorDe(x.ticker, x.campo).catch(() => null);
    if (!r || r.v == null) continue;
    if (x.dir === ">" ? r.v >= x.objetivo : r.v <= x.objetivo) {
      try {
        await enviarTelegram(`🔔 <b>Alerta cumplida</b>: ${escH(descr(x))}\nHoy ${fmtCampo(x.campo, r.v)} (al crearla: ${fmtCampo(x.campo, x.inicial)}).\n${escH(r.it.nombre)} · /${escH(x.ticker)} para el resumen.`);
        cumplidas.push(x);
      } catch (e) { console.log("alerta:", String((e && e.message) || e)); }   // reintenta en la próxima pasada
    }
  }
  if (cumplidas.length) {
    const ahora = await leerAlertas(store);   // releer: pudo cambiar mientras se revisaba
    await guardarAlertas(store, ahora.filter((x) => !cumplidas.some((c) => c.creada === x.creada && c.ticker === x.ticker)));
  }
  return cumplidas.length;
}

/* ------------------------------ uso del bot ------------------------------- */
const limpio = (s) => String(s || "-").toUpperCase().normalize("NFD").replace(/[^A-Z0-9]/g, "").slice(0, 24) || "-";
export async function registrarUso(store, donde, comando, arg) {
  try {
    const k = `q/${diaAR()}/${donde}/${limpio(comando)}/${limpio(arg)}/${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
    await store.set(k, "1");
  } catch { /* no frena la respuesta */ }
}

export async function textoUso(store, n = 1) {
  const hoy = new Date(diaAR() + "T12:00:00Z");
  const dias = new Set(Array.from({ length: n }, (_, i) => new Date(hoy.getTime() - i * 86400000).toISOString().slice(0, 10)));
  const claves = (await store.list("q/")).map((k) => k.split("/")).filter((p) => dias.has(p[1]));
  if (!claves.length) return `🤖 Bot: sin consultas ${n === 1 ? "hoy" : `en ${n} días`}.`;
  const porDonde = {}, porArg = {}, porCmd = {};
  for (const [, , donde, cmd, arg] of claves) {
    porDonde[donde] = (porDonde[donde] || 0) + 1;
    porCmd[cmd] = (porCmd[cmd] || 0) + 1;
    if (arg !== "-") porArg[arg] = (porArg[arg] || 0) + 1;
  }
  const top = (o, k = 5) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, k).map(([x, c]) => `${escH(x)} ${c}`).join(", ");
  return [
    `🤖 <b>Bot</b>: ${claves.length} consultas ${n === 1 ? "hoy" : `en ${n} días`} (grupo ${porDonde.grupo || 0}, privados ${porDonde.privado || 0})`,
    `Comandos: ${top(porCmd)}`,
    Object.keys(porArg).length ? `Más pedidos: ${top(porArg)}` : "",
  ].filter(Boolean).join("\n");
}

/* --------------------------------- cierre --------------------------------- */
export async function textoCierre(store, kv) {
  const { textoOps } = await import("./seguimiento_srv.mjs");
  const { contarPorDia } = await import("./visitas_srv.mjs");
  const [ops, alertas, uso, visitas, tenencia] = await Promise.all([
    textoOps(kv).catch((e) => `📌 Operaciones: error (${escH(e.message)})`),
    leerAlertas(store),
    textoUso(store, 1),
    contarPorDia(store),
    textoTenencia(kv).catch((e) => `💼 Portafolio: error (${escH(e.message)})`),
  ]);
  const al = alertas.length ? `🔔 ${alertas.length} alerta${alertas.length > 1 ? "s" : ""} activa${alertas.length > 1 ? "s" : ""}: ${alertas.map((x) => escH(descr(x))).join(" · ")}` : "🔔 Sin alertas activas.";
  return [`🌇 <b>Cierre del día</b>`, "", ...(tenencia ? [tenencia, ""] : []), ops, "", al, "", `👥 Visitantes únicos hoy: <b>${visitas[diaAR()] || 0}</b>`, uso].join("\n");
}
