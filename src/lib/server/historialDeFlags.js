/**
 * El historial de cambios de los flags (tabla `flags_historial`): qué valor tenía cada flag
 * en cada momento.
 *
 * La tabla `flags` solo guarda el valor de ahora. Para estudiar las ventas hace falta saber
 * con qué configuración ocurrió cada una, y eso no se puede averiguar después: hay que irlo
 * anotando. Aquí se anota cada cambio y se responde «cómo estaban los flags tal día a tal hora».
 *
 * CÓMO SE MANTIENE AL DÍA SIN DEPENDER DE NADIE
 *
 * No hay que acordarse de sembrar nada. `ponerAlDia()` compara cada flag con lo último que
 * dice el historial y anota lo que falte:
 *   - un flag sin historial queda anotado con su valor actual y con su `actualizado_en` como
 *     fecha: se sabe que vale eso al menos desde ahí ('inicio');
 *   - un flag cuyo valor ya no coincide con lo último anotado (lo agregó el seed, alguien lo
 *     cambió a mano en la base, o falló la anotación de un cambio) queda anotado como 'detectado'.
 * Se corre al arrancar el servidor y antes de armar las filas de ventas. Y cada cambio hecho
 * desde el panel se anota en el momento (`anotarCambio`), asegurando antes el valor anterior.
 *
 * El historial solo crece: nunca se edita ni se borra una fila.
 *
 * Este módulo recibe la base como parámetro y no importa $env, para poder probarlo con
 * `node --test` sobre una base en memoria.
 */
import { asc, desc, eq, lte } from 'drizzle-orm'
import { flags, flagsHistorial } from './db/schema.js'

/** De milisegundos al texto UTC que usa la base ('AAAA-MM-DD HH:MM:SS', como datetime('now')). */
export function aTextoDeBase(ms) {
  return new Date(ms).toISOString().slice(0, 19).replace('T', ' ')
}

/** Del texto UTC de la base a una fecha ISO con su zona ('AAAA-MM-DDTHH:MM:SSZ'). */
export function aIso(texto) {
  return `${String(texto).replace(' ', 'T')}Z`
}

function parsear(texto) {
  try {
    return JSON.parse(texto)
  } catch {
    return null
  }
}

/**
 * @param {import('drizzle-orm/better-sqlite3').BetterSQLite3Database<any>} db
 * @param {{ ahora?: () => number }} [opciones]
 */
export function crearHistorialDeFlags(db, { ahora = () => Date.now() } = {}) {
  function ultima(tx, clave) {
    const [fila] = tx
      .select()
      .from(flagsHistorial)
      .where(eq(flagsHistorial.clave, clave))
      .orderBy(desc(flagsHistorial.desde), desc(flagsHistorial.id))
      .limit(1)
      .all()

    return fila ?? null
  }

  /**
   * Deja anotado que el flag vale `valor`, si lo último del historial no lo dice ya.
   * @returns {number} las filas que agregó (0 o 1)
   */
  function alcanzar(tx, { clave, valor, actualizadoEn }) {
    const previa = ultima(tx, clave)

    if (previa && previa.valor === valor) return 0

    let desde = actualizadoEn
    let origen = 'inicio'

    if (previa) {
      origen = 'detectado'
      // El valor cambió sin que se moviera su fecha (una edición a mano en la base): no se
      // sabe cuándo fue. Se anota desde ahora, que es cuando se supo.
      if (!(actualizadoEn > previa.desde)) desde = aTextoDeBase(ahora())
    }

    tx.insert(flagsHistorial).values({ clave, valor, desde, origen }).run()

    return 1
  }

  /**
   * Anota lo que le falte al historial para coincidir con los flags de ahora.
   * @returns {number} las filas que agregó
   */
  function ponerAlDia() {
    return db.transaction((tx) => {
      let agregadas = 0

      for (const fila of tx.select().from(flags).all()) agregadas += alcanzar(tx, fila)

      return agregadas
    })
  }

  /**
   * Anota un cambio hecho desde el panel.
   *
   * @param {{ clave: string, valor: string, actualizadoEn: string }} antes la fila del flag ANTES del cambio
   * @param {string} valorNuevo el valor nuevo, como se guarda en la base (JSON en texto)
   * @returns {number} las filas que agregó
   */
  function anotarCambio(antes, valorNuevo) {
    return db.transaction((tx) => {
      // Primero el valor anterior: sin él no se sabría qué había antes de este cambio.
      let agregadas = alcanzar(tx, antes)

      // Guardar el mismo valor que ya tenía no es un cambio.
      if (valorNuevo !== antes.valor) {
        tx.insert(flagsHistorial)
          .values({ clave: antes.clave, valor: valorNuevo, desde: aTextoDeBase(ahora()), origen: 'panel' })
          .run()
        agregadas += 1
      }

      return agregadas
    })
  }

  /**
   * El valor de cada flag en un instante. Un flag del que no hay historial para esa fecha
   * NO aparece en el resultado: no se sabe cuánto valía, y decir "apagado" sería inventarlo.
   *
   * @param {number} ms
   * @returns {Record<string, boolean | number | string | null>} clave del flag -> valor
   */
  function valoresEn(ms) {
    const filas = db
      .select()
      .from(flagsHistorial)
      .where(lte(flagsHistorial.desde, aTextoDeBase(ms)))
      .orderBy(asc(flagsHistorial.desde), asc(flagsHistorial.id))
      .all()

    const valores = {}
    // De la más vieja a la más nueva: la última que se escribe es la vigente en ese instante.
    for (const fila of filas) valores[fila.clave] = parsear(fila.valor)

    return valores
  }

  /** Todos los cambios anotados, del más viejo al más nuevo. */
  function cambios() {
    return db
      .select()
      .from(flagsHistorial)
      .orderBy(asc(flagsHistorial.desde), asc(flagsHistorial.id))
      .all()
      .map((fila) => ({ clave: fila.clave, valor: parsear(fila.valor), desde: aIso(fila.desde), origen: fila.origen }))
  }

  /** Cuántas filas tiene el historial (para /api/health). */
  function total() {
    return db.select({ id: flagsHistorial.id }).from(flagsHistorial).all().length
  }

  return { ponerAlDia, anotarCambio, valoresEn, cambios, total }
}
