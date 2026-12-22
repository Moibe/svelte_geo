/**
 * El registro de ventas, ya armado con las piezas de verdad: Stripe, la base de la app, el
 * historial de flags y la base de actividad. Es lo que usan /admin/ventas y /api/health.
 *
 * La lógica vive en ventas.js (que no importa $env ni la base, y por eso se puede probar);
 * aquí solo se le conectan las piezas. Se arman al primer uso y no al cargar el módulo, para no
 * leer variables de entorno mientras se compila.
 */
import { env } from '$env/dynamic/private'
import { RUTA_POR_DEFECTO, crearLectorDeActividad } from './actividad.js'
import { db } from './db/index.js'
import { historialDeFlags, obtenerFilasDeFlags } from './flags.js'
import { leerSesionesPagadas } from './sesionesDePago.js'
import { crearSincronizadorDeVentas } from './ventas.js'
import { crearAlmacenDeVentas } from './ventasGuardadas.js'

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
 * Trae de Stripe las ventas que falten y arma su fila (ver crearSincronizadorDeVentas).
 * @param {{ forzar?: boolean }} [opciones]
 */
export function sincronizarVentas(opciones) {
  sincronizar ??= crearSincronizadorDeVentas({
    // La misma llave de solo lectura de la cuenta Geospace que usa /admin/pagos.
    leerPagadas: ({ desde }) => leerSesionesPagadas({ clave: env.STRIPE_API_KEY_GEOSPACE ?? '', desde }),
    almacen: almacenDeVentas(),
    historial: historialDeFlags,
    leerActividad: (sesiones) => lectorDeActividad().leer(sesiones),
    clavesDeFlags: () => obtenerFilasDeFlags().map((fila) => fila.clave),
  })

  return sincronizar(opciones)
}

/** Las ventas anotadas, de la más nueva a la más vieja. */
export function ventasAnotadas() {
  return almacenDeVentas().todas()
}

/** ¿Se puede leer la base de actividad? Para /api/health. */
export function saludDeActividad() {
  return lectorDeActividad().salud()
}
