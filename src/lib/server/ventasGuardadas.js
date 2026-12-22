/**
 * La tabla `ventas` de la base de la app: las filas de venta ya armadas (ver ventas.js).
 *
 * Recibe la base como parámetro y no importa $env, para poder probarlo con `node --test`.
 */
import { desc } from 'drizzle-orm'
import { ventas } from './db/schema.js'

/** @param {import('drizzle-orm/better-sqlite3').BetterSQLite3Database<any>} db */
export function crearAlmacenDeVentas(db) {
  /** Lo que la sincronización necesita saber de cada venta guardada (sin la fila). */
  function resumen() {
    return db
      .select({
        sesion: ventas.sesion,
        creada: ventas.creada,
        importe: ventas.importe,
        moneda: ventas.moneda,
        pais: ventas.pais,
        persona: ventas.persona,
        completa: ventas.completa,
        version: ventas.version,
      })
      .from(ventas)
      .all()
  }

  /** Guarda la fila de una venta, o la reemplaza si ya estaba (la fecha en que se anotó se conserva). */
  function guardar({ sesion, creada, importe, moneda, pais, persona, fila, completa, version }) {
    const datos = { creada, importe, moneda, pais, persona, fila: JSON.stringify(fila), completa, version }

    db.insert(ventas)
      .values({ sesion, ...datos })
      .onConflictDoUpdate({ target: ventas.sesion, set: datos })
      .run()
  }

  /** Las ventas guardadas, de la más nueva a la más vieja, con su fila ya leída. */
  function todas() {
    return db
      .select({ sesion: ventas.sesion, importe: ventas.importe, moneda: ventas.moneda, fila: ventas.fila, completa: ventas.completa })
      .from(ventas)
      .orderBy(desc(ventas.creada), desc(ventas.sesion))
      .all()
      .flatMap((guardada) => {
        try {
          return [{ ...guardada, fila: JSON.parse(guardada.fila) }]
        } catch {
          console.error(`[ventas] fila ilegible en la venta ${guardada.sesion.slice(-12)}`)
          return []
        }
      })
  }

  return { resumen, guardar, todas }
}
