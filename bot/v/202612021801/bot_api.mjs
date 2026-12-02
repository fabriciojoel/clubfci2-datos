// Punto de entrada ÚNICO del bot para las funciones de Netlify (telegram, bot-cierre, bot-lunes,
// bot-mercado, seguimiento-cron), que lo piden SIEMPRE por bot_carga.mjs: este archivo y todo lo que
// importa se publica también en el repo clubfci2-datos (tools/publicar_bot.mjs) y Netlify carga esa
// copia sin deploy. Lo que se exporta acá es el contrato con las funciones: si cambia la forma de
// llamar algo (argumentos, nombres), subir API — una copia publicada con otra API no se usa hasta
// que haya un deploy con el mismo número.
export const API = 1;
export { VERSION } from "./bot_version.mjs";
export { webhookTelegram, leerGrupos } from "./bot_webhook.mjs";
export { textoPagos, textoMercado, huboMercadoHoy, horaCierreMercado } from "./bot_srv.mjs";
export { textoCierre, revisarAlertas } from "./bot_admin_srv.mjs";
