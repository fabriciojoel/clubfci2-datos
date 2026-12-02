// Telegram del bot PROPIO de clubfci2 (no el de Adelanto). Lo usan:
//   seguimiento_srv.mjs                 avisos del seguimiento de operaciones + "Probar Telegram"
//   visitas_srv.mjs                     respuesta a los comandos (/visitas, /ayuda)
//
// Variables de entorno (en Netlify, no en el código): TG_TOKEN (bot de @BotFather) y TG_CHATID (chat de
// Fabricio). El webhook (Telegram → /api/telegram) se registra una vez con activarWebhook(), desde el
// botón "Activar comandos" del seguimiento. Su secreto (encabezado X-Telegram-Bot-Api-Secret-Token) se
// deriva de SEGUIMIENTO_CLAVE: no hace falta otra variable de entorno.

import crypto from "node:crypto";

export function telegramConfigurado() { return !!(process.env.TG_TOKEN && process.env.TG_CHATID); }

async function llamarTelegram(metodo, cuerpo) {
  if (!process.env.TG_TOKEN) throw new Error("Falta TG_TOKEN en las variables de entorno");
  const r = await fetch(`https://api.telegram.org/bot${process.env.TG_TOKEN}/${metodo}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(cuerpo),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.ok) throw new Error(`Telegram: ${j.description || "HTTP " + r.status}`);
  return j.result;
}

export async function enviarTelegram(html) {
  if (!telegramConfigurado()) throw new Error("Faltan TG_TOKEN / TG_CHATID en las variables de entorno");
  await llamarTelegram("sendMessage", { chat_id: process.env.TG_CHATID, text: html, parse_mode: "HTML", disable_web_page_preview: true });
}

// Respuesta a un chat cualquiera (el grupo donde preguntaron). replyTo = id del mensaje a citar.
export async function responder(chatId, html, replyTo) {
  await llamarTelegram("sendMessage", {
    chat_id: chatId, text: html, parse_mode: "HTML", disable_web_page_preview: true,
    ...(replyTo ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {}),
  });
}

// ¿El usuario es administrador (o creador) del grupo? Se usa la LISTA de administradores
// (getChatAdministrators): getChatMember da "CHAT_ADMIN_REQUIRED" en el grupo del club (miembros
// ocultos), así que el 23/11 no le respondía a MMG. La lista se guarda en memoria y en el store
// (clave `a/<grupo>` = {ids, t}) para no consultar en cada pedido (pedido de Fabricio: son 2 admins
// que casi nunca cambian): un admin de la lista vale 7 días; si quien escribe NO está y la lista tiene
// más de 1 día, se vuelve a pedir (un admin nuevo responde a más tardar al día siguiente). Si
// Telegram falla, se usa la lista vieja si hay; si no, false (el bot no responde).
const DURA_LISTA = 7 * 86400000, REFRESCO_NO_ADMIN = 86400000;
const _listas = new Map();
async function listaAdmins(chatId, store, forzar) {
  const k = `a/${chatId}`;
  let c = _listas.get(k);
  if (!c && store) { try { c = JSON.parse((await store.get(k)) || "null"); } catch { c = null; } }
  if (c && !forzar && Date.now() - c.t < DURA_LISTA) { _listas.set(k, c); return c; }
  try {
    const r = await llamarTelegram("getChatAdministrators", { chat_id: chatId });
    c = { ids: r.filter((m) => m.status === "creator" || m.status === "administrator").map((m) => String(m.user.id)), t: Date.now() };
    _listas.set(k, c);
    if (store) { try { await store.set(k, JSON.stringify(c)); } catch { /* queda en memoria */ } }
  } catch (e) { console.log("getChatAdministrators:", e.message); }
  return c || { ids: [], t: 0 };
}
export async function esAdminDelGrupo(chatId, userId, store) {
  let c = await listaAdmins(chatId, store, false);
  if (c.ids.includes(String(userId))) return true;
  if (Date.now() - c.t > REFRESCO_NO_ADMIN) c = await listaAdmins(chatId, store, true);
  return c.ids.includes(String(userId));
}

// @usuario del bot (para ignorar en un grupo los comandos dirigidos a OTRO bot: /ayuda@otrobot)
let _usuario = null;
export async function usuarioBot() {
  if (_usuario == null) { try { _usuario = String((await llamarTelegram("getMe", {})).username || ""); } catch { return ""; } }
  return _usuario;
}

// Telegram acepta como secreto solo A-Z a-z 0-9 _ - (hasta 256): hex de un hash de la clave.
export function secretoWebhook() {
  const c = process.env.SEGUIMIENTO_CLAVE || "";
  return c ? crypto.createHash("sha256").update("tg-webhook:" + c).digest("hex").slice(0, 48) : "";
}

export function webhookOk(req) {
  const real = secretoWebhook(), dado = req.headers.get("x-telegram-bot-api-secret-token") || "";
  if (!real || dado.length !== real.length) return false;
  return crypto.timingSafeEqual(Buffer.from(dado), Buffer.from(real));
}

// Registra el webhook y el menú de comandos del bot. `origen` = https://clubfci2.netlify.app
export async function activarWebhook(origen) {
  if (!telegramConfigurado()) throw new Error("Faltan TG_TOKEN / TG_CHATID en las variables de entorno");
  if (!/^https:\/\//.test(origen)) throw new Error("Telegram exige https: el webhook se activa desde el sitio publicado, no en local");
  const url = origen.replace(/\/$/, "") + "/api/telegram";
  await llamarTelegram("setWebhook", { url, secret_token: secretoWebhook(), allowed_updates: ["message"], drop_pending_updates: true });
  // menú de comandos: en los grupos solo /ayuda (los bonos se piden escribiendo /TICKER, ej. /DNCAO);
  // en el chat privado de Fabricio además /visitas
  const grupo = [
    { command: "pagos", description: "Pagos de cupones y amortizaciones (7 días)" },
    { command: "comparar", description: "Comparar bonos: /comparar DNCAD YMCXD" },
    { command: "emisor", description: "ON y liquidez de un emisor: /emisor Edenor" },
    { command: "mercado", description: "MEP, CCL, riesgo país y ON que más se movieron" },
    { command: "ayuda", description: "Cómo pedir una ON (ej. /DNCAO)" },
  ];
  await llamarTelegram("setMyCommands", { commands: grupo, scope: { type: "all_group_chats" } });
  await llamarTelegram("setMyCommands", { commands: [
    { command: "ops", description: "Operaciones del seguimiento" },
    { command: "alertas", description: "Alertas activas (/alerta DNCAD tir 18 para crear)" },
    { command: "visitas", description: "Visitantes y consultas al bot (/visitas 30)" },
    ...grupo,
  ], scope: { type: "chat", chat_id: process.env.TG_CHATID } });
  return url;
}
