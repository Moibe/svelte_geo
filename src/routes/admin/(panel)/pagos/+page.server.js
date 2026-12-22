import { env } from '$env/dynamic/private'
import { armarVista, crearLectorDeSesiones } from '$lib/server/sesionesDePago.js'

let leer = null

/**
 * Un solo lector por proceso: es el que guarda la última lectura un minuto, para que recargar
 * la página no le pregunte a Stripe cada vez.
 */
function lector() {
  leer ??= crearLectorDeSesiones({ clave: env.STRIPE_API_KEY_GEOSPACE ?? '' })
  return leer
}

/**
 * Las llegadas a la pantalla de pago: /admin/pagos
 *
 * Como toda página del grupo (panel), solo la ve quien inició sesión (el guard está en el
 * layout del grupo). Si el servidor no tiene la llave de Stripe, o Stripe no contesta, la
 * página lo dice en vez de tronar.
 */
export async function load() {
  const resultado = await lector()()
  if (resultado.estado !== 'ok') return { estado: resultado.estado }

  return {
    estado: 'ok',
    vista: armarVista(resultado.sesiones, { leidoEn: resultado.leidoEn }),
    leidoEn: resultado.leidoEn,
    viejo: resultado.viejo,
    incompleto: resultado.incompleto,
  }
}

export const actions = {
  /**
   * El botón «Actualizar»: lee de Stripe aunque la última lectura sea reciente. No devuelve
   * los datos: después de la acción SvelteKit vuelve a correr el load, que ya encuentra la
   * lectura nueva guardada.
   */
  actualizar: async () => {
    await lector()({ forzar: true })
    return { actualizado: true }
  },
}
