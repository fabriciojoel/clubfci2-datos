// Sesión de usuario en la página (pública). El servidor (cuentas_srv.mjs) maneja la cookie HttpOnly;
// acá solo se pregunta quién es, se entra y se sale. Los módulos premium (/premium/*.js) recién se
// pueden importar con sesión: sin ella el servidor responde 401 y no manda el código.
//
// localStorage "clubfci.sesion" ("1" o "admin") es solo una pista para no consultar /api/auth en cada
// visita anónima (la mayoría): sin la pista se asume visitante sin sesión. La usan también
// metodologia.js (mostrar las secciones premium) y el contador de visitas de index.html (no contar al
// administrador). No da acceso a nada: el que decide es siempre el servidor.

const PISTA = "clubfci.sesion";
let _ses = null, _prom = null;

const leerPista = () => { try { return localStorage.getItem(PISTA); } catch { return null; } };
function marcar(s) { try { s ? localStorage.setItem(PISTA, s.admin ? "admin" : "1") : localStorage.removeItem(PISTA); } catch {} }

// { usuario, admin } o null. Una sola consulta por carga de página.
export function cargarSesion() {
  if (_prom) return _prom;
  _prom = !leerPista() ? Promise.resolve(null) : fetch("/api/auth", { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : { usuario: null }))
    .catch(() => ({ usuario: null }))
    .then((j) => { _ses = j && j.usuario ? { usuario: j.usuario, admin: !!j.admin } : null; marcar(_ses); return _ses; });
  return _prom;
}
export const sesion = () => _ses;

export async function salir() {
  try { await fetch("/api/auth?accion=logout", { method: "POST" }); } catch {}
  marcar(null);
  location.hash = "#/";
  location.reload();
}

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// Pantalla de ingreso. `volver` = hash al que ir después de entrar.
export function renderIngreso(app, volver = "#/portafolio", motivo = "") {
  app.innerHTML = `
    <div class="ingreso card">
      <h2>Ingresar</h2>
      <p class="muted">${esc(motivo || "Con tu usuario ves tu portafolio desde cualquier PC, el seguimiento de operaciones y los análisis premium.")}</p>
      <form id="ing-form" autocomplete="on">
        <label>Usuario<input name="usuario" autocomplete="username" autocapitalize="none" spellcheck="false" required></label>
        <label>Contraseña<input name="clave" type="password" autocomplete="current-password" required></label>
        <button class="btn" type="submit">Entrar</button>
        <div class="neg" id="ing-err" hidden></div>
      </form>
      <p class="muted ing-nota">El acceso es por invitación: si no tenés usuario, pedíselo al administrador.</p>
    </div>`;
  const f = app.querySelector("#ing-form"), err = app.querySelector("#ing-err");
  f.usuario.focus();
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = f.querySelector("button"); btn.disabled = true; err.hidden = true;
    let r = null, j = {};
    try { r = await fetch("/api/auth?accion=login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ usuario: f.usuario.value, clave: f.clave.value }) }); j = await r.json().catch(() => ({})); } catch {}
    if (r && r.ok) {
      marcar({ admin: j.admin });
      if (j.primerUso) { try { sessionStorage.setItem("clubfci.primerUso", "1"); } catch {} }
      location.hash = j.primerUso ? "#/cuenta" : volver;
      location.reload();   // arranca de cero con la sesión (portafolio del servidor, módulos premium)
      return;
    }
    err.textContent = (j && j.error) || (r ? `Error ${r.status}` : "Sin conexión");
    err.hidden = false; btn.disabled = false;
    f.clave.select();
  });
}
