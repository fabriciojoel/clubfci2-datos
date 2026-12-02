// PUENTE generado por tools/publicar_bot.mjs: el seguimiento (y sus cuentas y módulos premium) no se
// publica; acá se usa la versión que vino con el deploy, vía globalThis.__clubfciBot (bot_carga.mjs).
export function textoOps(...a) {
  const f = (globalThis.__clubfciBot || {}).textoOps;
  if (typeof f !== "function") throw new Error("seguimiento no disponible en esta copia del bot");
  return f(...a);
}
