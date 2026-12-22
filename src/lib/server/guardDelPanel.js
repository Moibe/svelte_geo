/**
 * Qué peticiones piden sesión: TODO lo que cuelga de /admin, menos la página de login.
 *
 * POR QUÉ ESTO VIVE EN hooks.server.js Y NO SOLO EN EL LAYOUT DEL PANEL
 *
 * El layout de (panel) revisa la sesión en su `load`, y eso solo protege PINTAR la página.
 * SvelteKit tiene otras dos puertas a la misma ruta que no pasan por ese `load`:
 *
 *   1. Las acciones de formulario (`POST /admin?/alternar`): la acción corre ANTES que
 *      cualquier `load`, y cuando el panel la manda con use:enhance ni siquiera se corre
 *      un `load` después. Sin sesión, la acción se ejecutaba igual: cualquiera podía
 *      cambiar un flag.
 *   2. Los datos de la página (`GET /admin/pagos/__data.json?x-sveltekit-invalidated=001`):
 *      quien pide los datos elige qué `load` se corre, y puede pedir solo el de la página,
 *      saltándose el del layout. Sin sesión, devolvía los datos del panel.
 *
 * (Y un `+server.js` dentro del panel tampoco pasa por el layout.) Las dos se comprobaron
 * en local el 2026-12-22 y ese día se cerraron: `handle` corre antes que todo lo anterior, así
 * que revisar ahí la sesión protege la página, sus datos, sus acciones y cualquier endpoint.
 * El guard del layout se queda como segunda barrera.
 *
 * POR QUÉ SE DECIDE CON EL ID DE LA RUTA Y NO CON EL PATH
 *
 * SvelteKit decodifica el path para enrutar: `/%61dmin` llega a la página `/admin`, pero
 * `event.url.pathname` sigue diciendo `/%61dmin`. Una regla escrita sobre el path se salta
 * escribiendo una letra en %XX. `event.route.id` es la ruta que el enrutador YA resolvió
 * (`/admin/(panel)/pagos`), y no se puede disfrazar.
 *
 * Este módulo no importa nada, para poder probarlo con `node --test`.
 */

/** La única ruta del panel que se puede abrir sin sesión (su página, sus datos y su acción). */
export const RUTA_DE_LOGIN = '/admin/login'

/** Cerrar sesión: quien llega ahí sin sesión ya está fuera, y no tiene a dónde «volver». */
const RUTA_DE_LOGOUT = '/admin/logout'

/**
 * Rutas del panel que no pintan una página sino que bajan un archivo, y la página desde la que
 * se piden. Después de entrar no se «vuelve» a la descarga (el navegador bajaría el archivo y se
 * quedaría mostrando el login): se vuelve a su página.
 */
const DESCARGAS = { '/admin/(panel)/ventas/descargar': '/admin/ventas' }

/** @param {string | null | undefined} idDeRuta `event.route.id` */
export function esRutaDelPanel(idDeRuta) {
  return typeof idDeRuta === 'string' && (idDeRuta === '/admin' || idDeRuta.startsWith('/admin/'))
}

/** @param {string | null | undefined} idDeRuta `event.route.id` */
export function pideSesion(idDeRuta) {
  return esRutaDelPanel(idDeRuta) && idDeRuta !== RUTA_DE_LOGIN
}

/**
 * A dónde se manda a quien llega sin sesión: al login, que después lo regresa a donde iba.
 *
 * Solo una lectura se puede repetir después de entrar. Una acción (POST) no: se regresa a la
 * página, sin el `?/accion`. Quien quiso cerrar una sesión que ya no tenía va al login a
 * secas: «volver» a /admin/logout sería abrir con GET una ruta que solo acepta POST. Y quien
 * pidió una descarga vuelve a la página que la ofrece.
 *
 * @param {{ metodo: string, pathname: string, search: string, idDeRuta?: string | null }} peticion
 */
export function destinoSinSesion({ metodo, pathname, search, idDeRuta = null }) {
  if (idDeRuta === RUTA_DE_LOGOUT) return RUTA_DE_LOGIN

  const esLectura = metodo === 'GET' || metodo === 'HEAD'
  const esDescarga = typeof idDeRuta === 'string' && Object.hasOwn(DESCARGAS, idDeRuta)
  const volver = esDescarga ? DESCARGAS[idDeRuta] : esLectura ? pathname + search : pathname

  return `${RUTA_DE_LOGIN}?volver=${encodeURIComponent(volver)}`
}
