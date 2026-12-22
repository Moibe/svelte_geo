/**
 * El registro de llegadas a la pantalla de pago, ya armado con las piezas de verdad: Stripe, la
 * base de la app, el historial de flags y la base de actividad. Es lo que usan /admin/ventas, sus
 * descargas y /api/health.
 *
 * La lógica vive en ventas.js (que no importa $env ni la base, y por eso se puede probar);
 * aquí solo se le conectan las piezas. Se arman al primer uso y no al cargar el módulo, para no
 * leer variables de entorno mientras se compila.
 */
import { env } from '$env/dynamic/private'
import { formatearImporte } from '../currency.js'
import { RUTA_POR_DEFECTO, crearLectorDeActividad } from './actividad.js'
import { db } from './db/index.js'
import { historialDeFlags, obtenerFilasDeFlags } from './flags.js'
import { leerSesionesDelSitio } from './sesionesDePago.js'
import { armarVistaDeVentas, crearSincronizadorDeVentas, totalesDe } from './ventas.js'
import { crearAlmacenDeVentas } from './ventasGuardadas.js'

/**
 * Cuántas tarjetas van a la página como máximo, siempre las más nuevas. Las cifras de arriba
 * cuentan todas y las descargas las traen todas: esto solo acota lo que viaja al navegador.
 */
export const VENTAS_EN_LA_PAGINA = 500
export const SIN_PAGAR_EN_LA_PAGINA = 200

let actividad = null
let almacen = null
let sincronizar = null

/** La base de actividad está en el servidor; TRACKING_DB_PATH la cambia (desarrollo local). */
function lectorDeActividad() {
  actividad ??= crearLectorDeActividad({ ruta: env.TRACKING_DB_PATH || RUTA_POR_DEFECTO })
  return actividad
}

function almacenDeVentas() {
  almacen ??= crearAlmacenDeVentas(db)
  return almacen
}

/**
 * Trae de Stripe las llegadas a la pantalla de pago que falten y arma su fila (ver
 * crearSincronizadorDeVentas).
 * @param {{ forzar?: boolean }} [opciones]
 */
export function sincronizarVentas(opciones) {
  sincronizar ??= crearSincronizadorDeVentas({
    // La misma llave de solo lectura de la cuenta Geospace que usa /admin/pagos.
    leerSesiones: ({ desde, hasta }) => leerSesionesDelSitio({ clave: env.STRIPE_API_KEY_GEOSPACE ?? '', desde, hasta }),
    almacen: almacenDeVentas(),
    historial: historialDeFlags,
    leerActividad: (sesiones) => lectorDeActividad().leer(sesiones),
    clavesDeFlags: () => obtenerFilasDeFlags().map((fila) => fila.clave),
  })

  return sincronizar(opciones)
}

/**
 * Lo que pinta /admin/ventas: las cifras de todo lo anotado, las ventas y las llegadas que no
 * pagaron (de cada lista, las más nuevas), ya sin el identificador de la persona ni el número
 * completo de la sesión.
 */
export function llegadasParaLaPagina() {
  const guardadas = almacenDeVentas()
  // Sin las filas: lo justo para las cifras y para saber qué más hizo cada navegador.
  const todas = guardadas.resumen()

  return {
    totales: totalesDe(todas),
    ventas: armarVistaDeVentas(guardadas.todas({ pagadas: true, limite: VENTAS_EN_LA_PAGINA }), formatearImporte, todas),
    sinPagar: armarVistaDeVentas(guardadas.todas({ pagadas: false, limite: SIN_PAGAR_EN_LA_PAGINA }), formatearImporte, todas),
  }
}

/** Todas las filas, de la más nueva a la más vieja, como van en las descargas. */
export function filasParaDescargar() {
  const guardadas = almacenDeVentas()

  return armarVistaDeVentas(guardadas.todas(), formatearImporte, guardadas.resumen()).map((llegada) => llegada.fila)
}

/** ¿Se puede leer la base de actividad, y ya trae la clase de dispositivo? Para /api/health. */
export function saludDeActividad() {
  return lectorDeActividad().salud()
}
