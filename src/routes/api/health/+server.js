import { json } from '@sveltejs/kit'
import { historialDeFlags, obtenerFlags, versionDeFlags } from '$lib/server/flags.js'
import { saludGeoip } from '$lib/server/pais.js'
import { saludDeActividad } from '$lib/server/registroDeVentas.js'

/**
 * Salud del proceso.
 *
 * Antes esto exponia la antiguedad del cache de Firestore, porque un cache
 * congelado NO se nota mirando la pagina: todo carga bien, solo que con
 * valores viejos. Con los flags en la base local ya no hay cache ni sondeo que
 * se pueda quedar viejo, asi que lo que se verifica ahora es lo unico que
 * puede fallar: que la base responda y tenga los flags.
 *
 * Además informa de la base de países por IP (la del aviso de cookies). NO degrada el
 * estado: sin ella el sitio funciona (el aviso se decide con la zona horaria del navegador),
 * pero una base que se venció en silencio se nota recién cuando alguien mira, y nadie lee
 * los registros de pm2. "vieja" es true pasados 45 días de la edición; el cron la renueva
 * cada mes (scripts/actualizar-geoip.sh).
 *
 * Y de lo que necesita el registro de ventas (/admin/ventas), que tampoco degrada el estado:
 * cuántas filas tiene el historial de flags (0 querría decir que no se está anotando), si la
 * base de actividad se puede leer desde este proceso (sin ella las llegadas a la pantalla de
 * pago se anotan igual, pero sin lo que la persona hizo antes de pulsar «Comprar») y si esa base
 * ya tiene las columnas de la clase de dispositivo (`actividad.dispositivo`; mientras sea false,
 * el servicio de tracking todavía no las guarda y ese dato sale vacío). Son un número y dos
 * sí/no: no exponen datos.
 */
export function GET() {
  try {
    const flags = obtenerFlags()
    const geo = saludGeoip()

    return json({
      status: 'healthy',
      flags: { total: Object.keys(flags).length, version: versionDeFlags(), historial: filasDelHistorial() },
      geoip: { cargada: geo.cargada, edicion: geo.build, edadDias: geo.edadDias, vieja: geo.vieja },
      actividad: actividadLegible(),
    })
  } catch (err) {
    return json(
      { status: 'degraded', error: String(err?.message || err) },
      { status: 503 }
    )
  }
}

/** null si el historial no se pudo leer (la tabla no existe todavía, por ejemplo). */
function filasDelHistorial() {
  try {
    return historialDeFlags.total()
  } catch {
    return null
  }
}

function actividadLegible() {
  try {
    return saludDeActividad()
  } catch {
    return { legible: false, dispositivo: false }
  }
}
