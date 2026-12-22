import { eq, sql } from 'drizzle-orm'
import { OPCIONES_DE_FLAG, opcionPermitida, siguienteOpcion } from '$lib/opcionesDeFlag.js'
import { db } from './db/index.js'
import { flags } from './db/schema.js'
import { crearHistorialDeFlags } from './historialDeFlags.js'

/**
 * Los flags, ahora en la base local de la app.
 *
 * ---
 *
 * POR QUÉ YA NO ES UN CACHE
 *
 * La versión anterior sondeaba Firestore cada 60s y guardaba el resultado en
 * RAM, porque cada lectura era un viaje a otro proveedor. Ahora la fuente es un
 * archivo en el mismo disco: leer es cuestión de microsegundos, así que no hay
 * nada que cachear — y desaparecen de un saque el sondeo, la antigüedad del
 * cache, el riesgo de servir valores viejos y todo el modo de falla que eso
 * traía.
 *
 * El efecto secundario más grande es que el SDK de Firebase deja de hacer falta
 * en el cliente: eran ~400 KB de JavaScript que cada visitante se bajaba.
 */

/**
 * Valores con los que se renderiza si la base todavía no tiene un flag.
 * Son los que estaban vivos en Firestore al migrar, no los del código viejo
 * (que en varios casos decían otra cosa).
 */
export const FLAGS_POR_DEFECTO = {
  safeMode: false,
  sellEnabled: true,
  isProductionMode: false,
  priceLevel: 200,
  priceTesting: false,
  priceTest: null,
  pmc: null,
  pmcTest: null,
  waitSafe: 30,
  waitProd: 30,
  mapWaitTime: 30,
  // Sin la fila en la base, Tag Manager se carga como siempre (de inmediato). El seed la crea en 4.
  gtmDelay: 0,
  mapInteractionEnabled: false,
  mapWaitEnabled: false,
  sellPopEnabled: false,
  phoneSearchEnabled: false,
  verbose: true,
}

/**
 * De clave en la base al nombre que usa la app.
 * Tenerlo en UN lugar evita que el panel y la app llamen distinto a lo mismo.
 */
const NOMBRES = {
  'safe-mode': 'safeMode',
  sell: 'sellEnabled',
  'stripe-prod': 'isProductionMode',
  'price-level': 'priceLevel',
  'price-testing': 'priceTesting',
  'price-test': 'priceTest',
  pmc: 'pmc',
  'pmc-test': 'pmcTest',
  'wait-safe': 'waitSafe',
  'wait-prod': 'waitProd',
  'map-wait-time': 'mapWaitTime',
  'gtm-delay': 'gtmDelay',
  'map-interaction': 'mapInteractionEnabled',
  'map-wait': 'mapWaitEnabled',
  'sell-pop': 'sellPopEnabled',
  'phone-search': 'phoneSearchEnabled',
  verbose: 'verbose',
}

/**
 * El historial de cambios: qué valor tenía cada flag en cada momento (ver historialDeFlags.js).
 * Lo usan las filas de ventas de /admin/ventas para saber con qué configuración ocurrió cada una.
 */
export const historialDeFlags = crearHistorialDeFlags(db)

/**
 * Anota en el historial un cambio que YA se guardó.
 *
 * Va después de guardar y nunca lanza, a propósito: los flags son interruptores de producción
 * («Vender», «Stripe en producción») y un fallo al anotar no puede impedir cambiarlos. Si la
 * anotación falla, la siguiente puesta al día del historial detecta la diferencia y la anota.
 */
function anotarEnHistorial(antes, valor) {
  try {
    historialDeFlags.anotarCambio(antes, JSON.stringify(valor))
  } catch (e) {
    console.error(`[flags] no se pudo anotar en el historial el cambio de "${antes.clave}": ${e?.message ?? e}`)
  }
}

/**
 * Pone el historial al día con los flags de ahora (los que todavía no tienen historial, y los
 * que cambiaron sin pasar por el panel). Se corre al arrancar el servidor. Nunca lanza.
 */
export function ponerAlDiaElHistorialDeFlags() {
  try {
    const agregadas = historialDeFlags.ponerAlDia()
    if (agregadas > 0) console.log(`[flags] historial: ${agregadas} valor(es) anotado(s)`)
    return agregadas
  } catch (e) {
    console.error(`[flags] no se pudo poner al día el historial: ${e?.message ?? e}`)
    return 0
  }
}

/** Una fila cruda de la tabla -> su valor ya tipado. */
function parsear(fila) {
  try {
    return JSON.parse(fila.valor)
  } catch {
    console.error(`[flags] valor no parseable en "${fila.clave}": ${fila.valor}`)
    return null
  }
}

/** Los flags tal como los consume la app. */
export function obtenerFlags() {
  const filas = db.select().from(flags).all()

  const resultado = { ...FLAGS_POR_DEFECTO }

  for (const fila of filas) {
    const nombre = NOMBRES[fila.clave]
    if (!nombre) continue // flag en la base que el código todavía no usa

    const valor = parsear(fila)
    if (valor !== null) resultado[nombre] = valor
  }

  return resultado
}

/**
 * Las filas completas, para armar el formulario del panel.
 *
 * `opciones` es null para casi todos los flags. Cuando no es null el flag es una elección
 * entre DOS valores (ver $lib/opcionesDeFlag.js) y el panel lo dibuja como un interruptor
 * con una etiqueta a cada lado, en vez de un campo numérico.
 */
export function obtenerFilasDeFlags() {
  return db
    .select()
    .from(flags)
    .orderBy(flags.orden)
    .all()
    .map((fila) => ({ ...fila, valor: parsear(fila), opciones: OPCIONES_DE_FLAG[fila.clave] ?? null }))
}

/**
 * Guarda un flag. Valida el tipo contra lo que declara la fila, así el panel
 * no puede meter un texto donde la app espera un número.
 *
 * @returns {string|null} mensaje de error, o null si salió bien
 */
export function guardarFlag(clave, valorCrudo) {
  const [fila] = db.select().from(flags).where(eq(flags.clave, clave)).all()

  if (!fila) return `No existe el flag "${clave}"`

  let valor

  if (fila.tipo === 'boolean') {
    valor = valorCrudo === true || valorCrudo === 'true' || valorCrudo === 'on'
  } else if (fila.tipo === 'number') {
    valor = Number(valorCrudo)
    if (!Number.isFinite(valor)) return `"${fila.etiqueta}" tiene que ser un número`
  } else {
    valor = valorCrudo === null || valorCrudo === undefined ? '' : String(valorCrudo)
  }

  // Un flag de dos opciones solo acepta una de las dos, aunque alguien mande el POST a mano.
  const opciones = OPCIONES_DE_FLAG[clave]

  if (opciones && !opcionPermitida(opciones, valor)) {
    return `"${fila.etiqueta}" solo puede ser ${opciones.map((o) => o.valor).join(' o ')}`
  }

  db.update(flags)
    .set({ valor: JSON.stringify(valor), actualizadoEn: sql`(datetime('now'))` })
    .where(eq(flags.clave, clave))
    .run()

  anotarEnHistorial(fila, valor)

  return null
}

/**
 * Invierte un flag booleano —o pasa un flag de dos opciones a la otra— leyendo su valor
 * ACTUAL de la base.
 *
 * Existe en vez de "mandá el valor invertido desde el formulario" porque ese
 * valor lo calcula el cliente al renderizar, y puede llegar viejo: si alguien
 * aprieta el interruptor mientras la pantalla todavía se está refrescando por
 * un guardado anterior, manda el valor de antes y el cambio no se aplica — el
 * interruptor se ve "pegado" sin ningún error. Decidiéndolo acá, el estado que
 * manda es el de la base y no hay nada que se pueda quedar viejo.
 *
 * @returns {{error: string}|{valor: boolean|number|string}}
 */
export function alternarFlag(clave) {
  const [fila] = db.select().from(flags).where(eq(flags.clave, clave)).all()

  if (!fila) return { error: `No existe el flag "${clave}"` }

  const opciones = OPCIONES_DE_FLAG[clave]

  if (fila.tipo !== 'boolean' && !opciones) return { error: `"${fila.etiqueta}" no es un interruptor` }

  const valor = opciones ? siguienteOpcion(opciones, parsear(fila)) : !parsear(fila)

  db.update(flags)
    .set({ valor: JSON.stringify(valor), actualizadoEn: sql`(datetime('now'))` })
    .where(eq(flags.clave, clave))
    .run()

  anotarEnHistorial(fila, valor)

  return { valor }
}

/**
 * Marca de versión de la configuración: el momento del cambio más reciente.
 *
 * La usa el endpoint que avisa a las pestañas abiertas. Antes eso lo hacía el
 * onSnapshot de Firestore; acá alcanza con comparar esta marca, sin mantener
 * ninguna conexión abierta contra la base.
 */
export function versionDeFlags() {
  const [fila] = db
    .select({ maximo: sql`MAX(actualizado_en)` })
    .from(flags)
    .all()

  return fila?.maximo ?? ''
}
