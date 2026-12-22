/**
 * La tabla `ventas` de la base de la app: las filas ya armadas de cada llegada a la pantalla de
 * pago, pagara o no (ver ventas.js). La columna `estado` dice cómo terminó cada una.
 *
 * Recibe la base como parámetro y no importa $env, para poder probarlo con `node --test`.
 */
import { desc, eq, ne } from 'drizzle-orm'
import { ventas } from './db/schema.js'

/** @param {import('drizzle-orm/better-sqlite3').BetterSQLite3Database<any>} db */
export function crearAlmacenDeVentas(db) {
  /** Lo que la sincronización necesita saber de cada llegada guardada (sin la fila). */
  function resumen() {
    return db
      .select({
        sesion: ventas.sesion,
        creada: ventas.creada,
        estado: ventas.estado,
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

  /** Guarda la fila de una llegada, o la reemplaza si ya estaba (la fecha en que se anotó se conserva). */
  function guardar({ sesion, creada, estado = 'pagada', importe, moneda, pais, persona, fila, completa, version }) {
    const datos = { creada, estado, importe, moneda, pais, persona, fila: JSON.stringify(fila), completa, version }

    db.insert(ventas)
      .values({ sesion, ...datos })
      .onConflictDoUpdate({ target: ventas.sesion, set: datos })
      .run()
  }

  /** La fila guardada de una sesión, ya leída; null si no está o no se puede leer. */
  function fila(sesion) {
    const guardada = db.select({ fila: ventas.fila }).from(ventas).where(eq(ventas.sesion, sesion)).get()
    if (!guardada) return null

    try {
      return JSON.parse(guardada.fila)
    } catch {
      return null
    }
  }

  const COLUMNAS = {
    sesion: ventas.sesion,
    creada: ventas.creada,
    estado: ventas.estado,
    persona: ventas.persona,
    importe: ventas.importe,
    moneda: ventas.moneda,
    fila: ventas.fila,
    completa: ventas.completa,
  }

  const leidas = (guardadas) =>
    guardadas.flatMap((guardada) => {
      try {
        return [{ ...guardada, fila: JSON.parse(guardada.fila) }]
      } catch {
        console.error(`[ventas] fila ilegible en la sesión ${guardada.sesion.slice(-12)}`)
        return []
      }
    })

  /**
   * Las llegadas guardadas, de la más nueva a la más vieja, con su fila ya leída. `persona` y
   * `sesion` son para uso del servidor: no van a la página ni a las descargas.
   *
   * @param {{ pagadas?: boolean, limite?: number }} [opciones]
   *   `pagadas`: true = solo las ventas; false = solo las que no pagaron (vencidas y abiertas);
   *   sin decirlo, todas. `limite`: cuántas como máximo (las más nuevas).
   */
  function todas({ pagadas, limite } = {}) {
    let consulta = db.select(COLUMNAS).from(ventas).$dynamic()

    if (pagadas === true) consulta = consulta.where(eq(ventas.estado, 'pagada'))
    if (pagadas === false) consulta = consulta.where(ne(ventas.estado, 'pagada'))
    consulta = consulta.orderBy(desc(ventas.creada), desc(ventas.sesion))
    if (Number.isInteger(limite)) consulta = consulta.limit(limite)

    return leidas(consulta.all())
  }

  return { resumen, guardar, fila, todas }
}
