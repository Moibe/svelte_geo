import { error } from '@sveltejs/kit'
import { historialDeFlags, obtenerFilasDeFlags } from '$lib/server/flags.js'
import { filasParaDescargar } from '$lib/server/registroDeVentas.js'
import { csvDeCambios, csvDeVentas, jsonDeVentas, nombreDeArchivo } from '$lib/ventasFormato.js'

/**
 * Las descargas de /admin/ventas: GET /admin/ventas/descargar?archivo=csv | json | cambios
 *
 * Se arman aquí, en el servidor, con TODAS las llegadas anotadas (la página solo pinta las más
 * recientes de cada lista). Llevan lo mismo que se ve en la página: ni el identificador de la
 * persona ni el número completo de la sesión de Stripe salen de registroDeVentas.js.
 *
 * Como todo lo que cuelga de /admin, pide sesión: la revisa hooks.server.js antes de llegar
 * aquí (ver guardDelPanel.js). No sincroniza con Stripe: baja lo que ya está anotado, que la
 * página acaba de poner al día al abrirse.
 */
const ARCHIVOS = {
  /** Una línea por llegada a la pantalla de pago, pagara o no. Se abre con Excel. */
  csv: () => ({
    nombre: nombreDeArchivo('ventas', 'csv'),
    tipo: 'text/csv; charset=utf-8',
    contenido: csvDeVentas(filasParaDescargar(), obtenerFilasDeFlags()),
  }),
  /** Lo mismo más la explicación de cada dato y el historial de banderas: el mejor para una IA. */
  json: () => ({
    nombre: nombreDeArchivo('ventas', 'json'),
    tipo: 'application/json; charset=utf-8',
    contenido: jsonDeVentas({ filas: filasParaDescargar(), flags: obtenerFilasDeFlags(), cambios: historialDeFlags.cambios() }),
  }),
  /** El historial de banderas: una línea por cambio. */
  cambios: () => ({
    nombre: nombreDeArchivo('cambios-de-banderas', 'csv'),
    tipo: 'text/csv; charset=utf-8',
    contenido: csvDeCambios(historialDeFlags.cambios(), obtenerFilasDeFlags()),
  }),
}

export function GET({ url }) {
  const archivo = url.searchParams.get('archivo') ?? ''
  if (!Object.hasOwn(ARCHIVOS, archivo)) error(404, 'No existe esa descarga')

  let descarga = null

  try {
    descarga = ARCHIVOS[archivo]()
  } catch (e) {
    console.error(`[ventas] No se pudo armar la descarga «${archivo}»: ${e?.message ?? e}`)
    error(500, 'No se pudo armar la descarga')
  }

  return new Response(descarga.contenido, {
    headers: {
      'content-type': descarga.tipo,
      'content-disposition': `attachment; filename="${descarga.nombre}"`,
      // Datos del panel: que ni el navegador ni nadie en medio guarde una copia.
      'cache-control': 'no-store',
    },
  })
}
