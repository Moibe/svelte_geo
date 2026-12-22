import { historialDeFlags, obtenerFilasDeFlags } from '$lib/server/flags.js'
import { llegadasParaLaPagina, sincronizarVentas } from '$lib/server/registroDeVentas.js'
import { ZONA, relojDe } from '$lib/server/sesionesDePago.js'
import { fechaParaLeer } from '$lib/server/ventas.js'

/** Cuántos cambios de banderas se pintan: los más recientes. La descarga los trae todos. */
const CAMBIOS_EN_LA_PAGINA = 100

/**
 * Ventas: una fila por cada llegada a la pantalla de pago —las que pagaron (las ventas) y las
 * que no—, con los flags que había cuando la persona pulsó «Comprar» y lo que hizo antes en el
 * sitio. Todo el porqué está en $lib/server/ventas.js.
 *
 * Abrir la página sincroniza: lee de Stripe (solo lectura) las llegadas que todavía no están
 * anotadas, arma su fila y la guarda, y vuelve a mirar las que seguían con la pantalla de pago
 * abierta. La lectura se guarda un minuto.
 *
 * Al navegador va la fila de cada llegada tal como se descarga: sin el identificador de la
 * persona y sin el número completo de la sesión de Stripe. De cada lista van las más recientes
 * (ver registroDeVentas.js); las cifras cuentan todas y las descargas (./descargar) las traen todas.
 */
export async function load() {
  const resultado = await sincronizarVentas()

  let llegadas = { totales: { llegadas: 0, pagadas: 0, sinPagar: 0, abiertas: 0 }, ventas: [], sinPagar: [] }
  let cambios = []
  let totalDeCambios = 0
  let flags = []
  let ilegible = false

  try {
    llegadas = llegadasParaLaPagina()

    const historial = historialDeFlags.cambios()
    totalDeCambios = historial.length
    // Del más nuevo al más viejo.
    cambios = historial
      .slice(-CAMBIOS_EN_LA_PAGINA)
      .reverse()
      .map((cambio) => ({ ...cambio, cuando: fechaParaLeer(cambio.desde) }))

    flags = obtenerFilasDeFlags().map(({ clave, etiqueta, grupo, tipo }) => ({ clave, etiqueta, grupo, tipo }))
  } catch (e) {
    console.error(`[ventas] No se pudo leer lo anotado: ${e?.message ?? e}`)
    ilegible = true
  }

  const leidoEn = resultado.estado === 'ok' ? resultado.leidoEn : null

  return {
    // 'ok' | 'error' (falló la sincronización o no se pudo leer lo anotado)
    estado: resultado.estado === 'ok' && !ilegible ? 'ok' : 'error',
    stripe: resultado.estado === 'ok' ? resultado.stripe : null,
    incompleto: resultado.estado === 'ok' ? resultado.incompleto : false,
    actividad: resultado.estado === 'ok' ? resultado.actividad : null,
    leidoEn,
    leido: leidoEn ? relojDe(ZONA)(leidoEn).hora : null,
    totales: llegadas.totales,
    ventas: llegadas.ventas,
    sinPagar: llegadas.sinPagar,
    cambios,
    totalDeCambios,
    flags,
  }
}

export const actions = {
  /** El botón «Actualizar»: vuelve a leer de Stripe sin esperar a que pase el minuto. */
  actualizar: async () => {
    await sincronizarVentas({ forzar: true })
    return { actualizado: true }
  },
}
