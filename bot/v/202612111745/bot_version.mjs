// Versión del bot. La escribe "Deploy a Netlify.bat" con la fecha y hora del deploy (publicar_bot --sellar)
// y también tools/publicar_bot.mjs al publicar en clubfci2-datos. El cargador (bot_carga.mjs) usa la copia
// publicada en GitHub solo si su versión es igual o más nueva que esta: así un deploy con cambios del bot
// no queda tapado por una publicación anterior, y una publicación posterior al deploy sí se usa.
export const VERSION = "202612111745";
