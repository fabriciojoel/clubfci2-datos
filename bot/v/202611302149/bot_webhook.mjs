// Webhook del bot de Telegram de clubfci2 (POST /api/telegram, netlify/functions/telegram.mjs).
// Qué puede hacer cada uno:
//   Grupo habilitado (Fabricio escribe /habilitar en el grupo): SOLO los administradores del grupo
//     (getChatMember, o un admin anónimo que escribe como el grupo) piden /TICKER, /pagos, /comparar,
//     /emisor, /mercado y /ayuda. El bot contesta citando el mensaje. Los demás miembros: silencio.
//     (Cambio del 23/11/2026; antes respondía a cualquiera.)
//   Privado de Fabricio (TG_CHATID): todo lo del grupo + /visitas, /ops, /alerta, /alertas.
//   Privado de otra persona: SOLO si está autorizada (lista `bot/autorizados`) o es admin de un grupo
//     habilitado (MMG): la misma información completa que el grupo, ticker con o sin "/", lo que no
//     entiende → la ayuda. Los no autorizados reciben UNA vez un aviso (clave `n/<id>`) y después
//     silencio. (23/11/2026: antes cualquiera.)
//   Autorizar: un admin del grupo (Fabricio o MMG) responde en el grupo a un mensaje de la persona con
//     /autorizar (o /desautorizar). En el privado de un admin: /autorizados (lista) y /desautorizar N.
//   Grupo sin habilitar: silencio.
// Anti-spam: fuera de Fabricio, cada persona puede hacer un pedido cada 30 s (clave `c/<id>` en el
// store "visitas"). Si insiste antes, se le avisa UNA vez cuánto le falta y después silencio.
// Siempre responde 200 a Telegram (si no, reintenta el mismo mensaje una y otra vez).
//
// stores: { store: { get, set, list } (Blobs "visitas", valores string), kv: kv de cuentas (para /ops) }

import { telegramConfigurado, webhookOk, responder, usuarioBot, esAdminDelGrupo } from "./telegram_srv.mjs";
import { textoVisitas } from "./visitas_srv.mjs";

const ESPERA_MS = 30000;
const DEL_GRUPO = new Set(["pagos", "comparar", "emisor", "mercado", "ayuda", "start", "help"]);
const GESTION = new Set(["autorizar", "desautorizar", "autorizados"]);
const PROPIOS = new Set([...DEL_GRUPO, ...GESTION, "visitas", "ops", "alerta", "alertas", "habilitar", "deshabilitar"]);
const pareceTicker = (t) => /^[A-Za-z0-9]{4,6}$/.test(t) && !PROPIOS.has(t.toLowerCase());
const escH = (s) => String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));

const AYUDA_GRUPO = [
  "🤖 <b>Bot de clubfci2</b> — mismo cálculo que clubfci2.netlify.app",
  "/DNCAO, /DNCAD, /AL30… — resumen de una ON o bono (pesos o dólares): TIR, paridad, VT, último precio, vencimiento y cupones",
  "/comparar DNCAD YMCXD — hasta 4 bonos lado a lado",
  "/emisor Edenor — todas sus ON, calificación y liquidez",
  "/pagos — cupones y amortizaciones de los próximos 7 días",
  "/mercado — MEP, CCL, riesgo país y las ON que más se movieron hoy",
  "<i>Un pedido cada 30 segundos por persona.</i>",
].join("\n");
const AYUDA_PRIVADO = AYUDA_GRUPO.replace("/DNCAO, /DNCAD, /AL30… —", "DNCAO, /DNCAD, /AL30… (con o sin /) —");
const AYUDA_ADMIN = [
  AYUDA_GRUPO.replace("\n<i>Un pedido cada 30 segundos por persona.</i>", ""),
  "",
  "<b>Solo vos</b> (sin límite de tiempo):",
  "/ops — operaciones del seguimiento y cuánto les falta",
  "/alerta DNCAD tir 18 — avisa cuando se cumple (tir, paridad o precio); /alertas las lista",
  "/visitas — visitantes y consultas al bot (/visitas 30)",
  "/habilitar · /deshabilitar — escrito en un grupo",
  "/autorizar · /desautorizar — en el grupo, respondiendo a un mensaje de la persona (MMG también puede)",
  "/autorizados — quiénes pueden usar el bot por privado; /desautorizar N para sacar a uno",
  "Automático: cierre del día a las 17:30 y pagos de la semana los lunes a las 10 (al grupo y a vos).",
].join("\n");

const AYUDA_GESTOR = [
  AYUDA_PRIVADO,
  "",
  "<b>Como administrador del grupo</b>:",
  "/autorizar — en el grupo, respondiendo a un mensaje de la persona: puede usar el bot por privado",
  "/desautorizar — igual, para sacarle el acceso",
  "/autorizados — la lista; /desautorizar N para sacar a uno desde acá",
].join("\n");
const AVISO_RESTRINGIDO = "🔒 Este bot es de uso restringido a miembros autorizados del grupo. Si querés acceso, pedíselo a un administrador del grupo.";
const nombreDe = (u) => (u ? [u.first_name, u.last_name].filter(Boolean).join(" ") + (u.username ? ` (@${u.username})` : "") : "?");
const fechaCorta = (iso) => { const d = new Date(iso); return isNaN(d) ? "" : d.toLocaleDateString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", day: "2-digit", month: "2-digit", year: "numeric" }); };

async function leerJSON(store, k, def) { try { const v = await store.get(k); return v ? JSON.parse(v) : def; } catch { return def; } }
export async function leerGrupos(store) { const a = await leerJSON(store, "bot/grupos", []); return Array.isArray(a) ? a.map(String) : []; }

// Autorizados para el privado: { "<id>": { nombre, por, fecha } }
async function leerAutorizados(store) { const o = await leerJSON(store, "bot/autorizados", {}); return o && typeof o === "object" && !Array.isArray(o) ? o : {}; }
// Fabricio o admin de alguno de los grupos habilitados (MMG): puede autorizar y usa el privado
async function esGestor(store, usuario, admin) {
  if (admin) return true;
  for (const g of await leerGrupos(store)) if (await esAdminDelGrupo(g, usuario, store)) return true;
  return false;
}
async function textoAutorizados(store) {
  const lista = Object.entries(await leerAutorizados(store)).sort((a, b) => String(a[1].fecha).localeCompare(String(b[1].fecha)));
  if (!lista.length) return "Todavía no hay autorizados. En el grupo, respondé a un mensaje de la persona con /autorizar.";
  return `🔑 <b>Autorizados para el privado</b> (${lista.length})\n` + lista.map(([, a], i) => `${i + 1}. ${escH(a.nombre)} — por ${escH(a.por)} el ${fechaCorta(a.fecha)}`).join("\n")
    + "\n\n/desautorizar N para sacar a uno. Los administradores del grupo no figuran: siempre tienen acceso.";
}

// true = puede pedir; si no, { espera, avisar }
async function turno(store, usuario) {
  const k = `c/${usuario}`, ahora = Date.now();
  const c = await leerJSON(store, k, null);
  if (c && ahora - c.t < ESPERA_MS) {
    if (c.avisado) return { espera: 0, avisar: false };
    await store.set(k, JSON.stringify({ ...c, avisado: true }));
    return { espera: Math.ceil((ESPERA_MS - (ahora - c.t)) / 1000), avisar: true };
  }
  await store.set(k, JSON.stringify({ t: ahora, avisado: false }));
  return true;
}

export async function webhookTelegram(req, { store, kv }) {
  const ok = new Response("ok", { status: 200 });
  if (req.method !== "POST") return new Response(null, { status: 405 });
  if (!webhookOk(req)) return new Response(null, { status: 401 });
  if (!telegramConfigurado()) return ok;
  const upd = await req.json().catch(() => null);
  const msg = upd && upd.message;
  if (!msg || !msg.chat || !msg.text) return ok;
  globalThis.CLUBFCI_BASE = globalThis.CLUBFCI_BASE || process.env.URL || new URL(req.url).origin;

  const chatId = String(msg.chat.id);
  const usuario = String((msg.from && msg.from.id) || "");
  const privado = msg.chat.type === "private";
  const admin = usuario === String(process.env.TG_CHATID);
  const m = /^(\/)?([A-Za-z0-9_]+)(?:@(\w+))?(?:\s+([\s\S]*))?$/.exec(String(msg.text).trim());
  const barra = !!(m && m[1]);
  const nombre = m ? m[2] : "";
  const comando = nombre.toLowerCase();
  const argTxt = (m && m[4]) || "";
  const args = argTxt.split(/\s+/).filter(Boolean);
  const contestar = (html) => responder(chatId, html, privado ? undefined : msg.message_id);

  try {
    // en un grupo con varios bots, /algo@otrobot no es para este
    if (m && m[3] && (await usuarioBot()) && m[3].toLowerCase() !== (await usuarioBot()).toLowerCase()) return ok;

    if (!privado && admin && barra && (comando === "habilitar" || comando === "deshabilitar")) {
      const grupos = await leerGrupos(store);
      const nuevos = comando === "habilitar" ? [...new Set([...grupos, chatId])] : grupos.filter((g) => g !== chatId);
      await store.set("bot/grupos", JSON.stringify(nuevos));
      await contestar(comando === "habilitar" ? `✅ Grupo habilitado.\n\n${AYUDA_GRUPO}` : "Listo, no respondo más en este grupo.");
      return ok;
    }

    // /autorizar y /desautorizar en el grupo, respondiendo a un mensaje de la persona (solo admins del grupo)
    if (!privado && barra && (comando === "autorizar" || comando === "desautorizar") && (await leerGrupos(store)).includes(chatId)) {
      if (!admin && !(await esAdminDelGrupo(chatId, usuario, store))) return ok;
      const quien = msg.reply_to_message && msg.reply_to_message.from;
      if (!quien || quien.is_bot) { await contestar(`Respondé a un mensaje de la persona con /${comando}.`); return ok; }
      const aut = await leerAutorizados(store), id = String(quien.id);
      if (comando === "autorizar") {
        aut[id] = { nombre: nombreDe(quien), por: nombreDe(msg.from), fecha: new Date().toISOString() };
        await store.set("bot/autorizados", JSON.stringify(aut));
        await contestar(`✅ ${escH(nombreDe(quien))} ya puede usar el bot por privado: @${escH(await usuarioBot())}`);
      } else {
        const estaba = !!aut[id];
        delete aut[id];
        await store.set("bot/autorizados", JSON.stringify(aut));
        await contestar(estaba ? `Listo, ${escH(nombreDe(quien))} ya no puede usar el bot por privado.` : `${escH(nombreDe(quien))} no estaba autorizado/a.`);
      }
      return ok;
    }

    const contexto = privado ? (admin ? "admin" : "otro")
      : (barra && (await leerGrupos(store)).includes(chatId) ? "grupo" : null);
    if (!contexto) return ok;
    // privado de otra persona: solo autorizados o admins de un grupo habilitado (MMG)
    const gestor = privado && (await esGestor(store, usuario, admin));
    if (contexto === "otro" && !gestor && !(await leerAutorizados(store))[usuario]) {
      if (!(await store.get(`n/${usuario}`))) {   // aviso una sola vez
        await store.set(`n/${usuario}`, new Date().toISOString());
        await contestar(AVISO_RESTRINGIDO);
      }
      return ok;
    }
    if (contexto === "grupo" && !DEL_GRUPO.has(comando) && !pareceTicker(nombre)) return ok;   // comandos de otros bots, etc.
    // en el grupo solo responde a sus administradores (Fabricio siempre; admin anónimo = escribe como el grupo)
    if (contexto === "grupo" && !admin && !(msg.sender_chat && String(msg.sender_chat.id) === chatId)
        && !(await esAdminDelGrupo(chatId, usuario, store))) return ok;

    // anti-spam (Fabricio no tiene límite)
    if (!admin) {
      const t = await turno(store, usuario);
      if (t !== true) {
        if (t.avisar) await contestar(`⏳ Esperá ${t.espera} s: un pedido cada 30 segundos por persona.`);
        return ok;
      }
    }

    const bot = await import("./bot_srv.mjs");   // dinámico: /api/visita no carga el universo
    const adm = await import("./bot_admin_srv.mjs");
    let r = null;

    if (comando === "ayuda" || comando === "start" || comando === "help") {
      r = contexto === "admin" ? AYUDA_ADMIN : contexto === "otro" ? (gestor ? AYUDA_GESTOR : AYUDA_PRIVADO) : AYUDA_GRUPO;
    } else if (gestor && comando === "autorizados") {
      r = await textoAutorizados(store);
    } else if (gestor && comando === "desautorizar") {
      const lista = Object.entries(await leerAutorizados(store)).sort((a, b) => String(a[1].fecha).localeCompare(String(b[1].fecha)));
      const n = parseInt(args[0], 10);
      if (!(n >= 1 && n <= lista.length)) r = `Decime el número: /desautorizar N (mirá /autorizados).`;
      else {
        const aut = Object.fromEntries(lista); const [id, a] = lista[n - 1]; delete aut[id];
        await store.set("bot/autorizados", JSON.stringify(aut));
        r = `Listo, ${escH(a.nombre)} ya no puede usar el bot por privado.`;
      }
    } else if (gestor && comando === "autorizar") {
      r = "Para autorizar a alguien, en el grupo respondé a un mensaje suyo con /autorizar.";
    } else if (comando === "pagos") {
      r = await bot.textoPagos(7);
    } else if (comando === "comparar") {
      r = await bot.textoComparar(args);
    } else if (comando === "emisor") {
      r = args.length ? (await bot.textoEmisor(argTxt)) || `No encontré el emisor “${escH(argTxt)}”. Probá con el nombre (/emisor YPF) o un ticker suyo (/emisor YMCXD).` : "Decime cuál: /emisor Edenor o /emisor DNCAD";
    } else if (comando === "mercado") {
      r = await bot.textoMercado(undefined, store);   // store: cierre de cauciones del día anterior
    } else if (contexto === "admin" && comando === "visitas") {
      const n = Math.min(90, Math.max(1, parseInt(args[0], 10) || 7));
      r = `${await textoVisitas(store, n)}\n\n${await adm.textoUso(store, n)}`;
    } else if (contexto === "admin" && comando === "ops") {
      const { textoOps } = await import("./seguimiento_srv.mjs");
      r = await textoOps(kv);
    } else if (contexto === "admin" && comando === "alerta") {
      r = await adm.comandoAlerta(store, argTxt);
    } else if (contexto === "admin" && comando === "alertas") {
      r = await adm.textoAlertas(store);
    } else if (pareceTicker(nombre)) {
      r = await bot.resumenBono(nombre);
      // en un privado ajeno, "hola" sin barra no es un ticker que no existe: va la ayuda
      if (!r) r = contexto === "otro" && !barra ? AYUDA_PRIVADO : `No encontré ${escH(nombre.toUpperCase())} entre los bonos de clubfci2. Probá con el ticker D u O (ej. /DNCAO o /DNCAD).`;
    } else if (contexto === "otro") {
      r = gestor ? AYUDA_GESTOR : AYUDA_PRIVADO;   // /visitas, /ops, texto libre… de alguien que no es Fabricio
    } else if (contexto === "admin") {
      r = `No conozco /${escH(nombre)}.\n\n${AYUDA_ADMIN}`;
    }
    if (r) {
      await contestar(r);
      if (contexto !== "admin") await adm.registrarUso(store, contexto === "grupo" ? "grupo" : "privado", comando === "start" || comando === "help" ? "ayuda" : pareceTicker(nombre) ? "bono" : comando, pareceTicker(nombre) ? nombre : comando === "emisor" ? argTxt : "");
    }
  } catch (e) {
    console.log("telegram webhook:", String((e && e.message) || e));
    // a Fabricio se le muestra el motivo (los logs de Netlify a veces no guardan el texto del error)
    const det = admin ? `
<code>${escH(String((e && e.message) || e).slice(0, 300))}</code>` : "";
    try { await contestar("No pude calcularlo ahora, probá de nuevo en un rato." + det); } catch { /* nada */ }
  }
  return ok;
}
