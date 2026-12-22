import { formatearImporte } from '$lib/currency.js'
import { historialDeFlags, obtenerFilasDeFlags } from '$lib/server/flags.js'
import { sincronizarVentas, ventasAnotadas } from '$lib/server/registroDeVentas.js'
import { ZONA, relojDe } from '$lib/server/sesionesDePago.js'
import { armarVistaDeVentas, fechaParaLeer } from '$lib/server/ventas.js'

/**
 * Ventas: una fila por cada venta lograda, con los flags que había cuando la persona pulsó
 * «Comprar» y lo que hizo antes en el sitio. Todo el porqué está en $lib/server/ventas.js.
 *
 * Abrir la página sincroniza: lee de Stripe (solo lectura) las ventas que todavía no están
 * anotadas, arma su fila y la guarda. La lectura se guarda un minuto.
 *
 * Al navegador va la fila de cada venta tal como se descarga: sin el identificador de la persona
 * y sin el número completo de la sesión de Stripe.
 */
export async function load() {
  const resultado = await sincronizarVentas()

  let ventas = []
  let cambios = []
  let flags = []
  let ilegible = false

  try {
    ventas = armarVistaDeVentas(ventasAnotadas(), formatearImporte)
    cambios = historialDeFlags.cambios().map((cambio) => ({ ...cambio, cuando: fechaParaLeer(cambio.desde) }))
    flags = obtenerFilasDeFlags().map(({ clave, etiqueta, descripcion, grupo, tipo }) => ({ clave, etiqueta, descripcion, grupo, tipo }))
  } catch (e) {
    console.error(`[ventas] No se pudieron leer las ventas anotadas: ${e?.message ?? e}`)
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
    ventas,
    cambios,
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
