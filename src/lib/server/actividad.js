/**
 * Lector de la base de actividad: la del registro propio del sitio (geospace-track), donde el
 * navegador anota cada evento (visitas, búsquedas, permanencias en el mapa, clics en «Comprar»…)
 * y el servicio de avisos de Stripe anota cada compra cobrada.
 *
 * Sirve para una sola cosa: reconstruir qué hizo en el sitio quien llegó a la pantalla de pago,
 * pagara o no, para su fila de /admin/ventas.
 *
 * CÓMO SE LEE
 *
 * Esa base es un archivo SQLite que vive en este mismo servidor y que escribe otro proceso (la
 * API de Python). Aquí se abre directo, en SOLO LECTURA, se consulta y se cierra: no se deja
 * ninguna conexión abierta. Está en modo WAL, así que leerla no frena a quien escribe. Su API no
 * tiene forma de pedir los eventos de una sola persona (solo sabe listar todo de a mil), y por
 * eso no se le pregunta a ella.
 *
 * La ruta es la del servidor (/root/data/geospace/geospace.db); TRACKING_DB_PATH la cambia sin
 * tocar código (en desarrollo local, apuntando a una copia). Sin el archivo nada se rompe: la
 * lectura responde «sin acceso» y la fila queda marcada para completarse después.
 *
 * QUÉ SE LEE Y QUÉ NO
 *
 * De cada evento solo sale lo que la fila necesita. NO se leen el número de teléfono escrito en
 * el simulador ni las coordenadas (ni las del mapa, ni las de la IP, ni las del GPS), y de los
 * identificadores de clic de anuncios (gclid, fbclid) solo se lee SI los había, nunca su valor.
 *
 * Este módulo no importa $env, para poder probarlo con `node --test` sobre un archivo temporal.
 */
import Database from 'better-sqlite3'

/** Donde vive la base en el servidor (ver connection.py de la API de tracking). */
export const RUTA_POR_DEFECTO = '/root/data/geospace/geospace.db'

const COLUMNAS_FIJAS = `
  id, type, timestamp_utc, created_at, timestamp_user, ga_client_id, stripe_id,
  language, country_iso, country_code, search_method, ip_detection_iso_code,
  (gps_detection_lat IS NOT NULL OR gps_detection_iso_code IS NOT NULL) AS con_gps,
  utm_source, utm_medium, utm_campaign, utm_term, utm_content,
  (gclid IS NOT NULL AND gclid <> '') AS con_gclid,
  (fbclid IS NOT NULL AND fbclid <> '') AS con_fbclid
`

/**
 * La clase de dispositivo (ver $lib/dispositivo.js). Son columnas que se agregaron después a esa
 * base: mientras no las tenga, todo se lee igual y ese dato va vacío.
 */
const COLUMNAS_DE_DISPOSITIVO = ['device_type', 'device_os', 'device_browser']

/** Los nombres de las columnas que la tabla tiene hoy (vacío si la tabla no existe). */
function columnasQueHay(base) {
  return new Set(
    base
      .prepare('PRAGMA table_info(map_interactions)')
      .all()
      .map((columna) => columna.name)
  )
}

function columnasPorLeer(base) {
  const hay = columnasQueHay(base)
  const deDispositivo = COLUMNAS_DE_DISPOSITIVO.map((nombre) => (hay.has(nombre) ? nombre : `NULL AS ${nombre}`))

  return `${COLUMNAS_FIJAS}, ${deDispositivo.join(', ')}`
}

/** 'AAAA-MM-DDTHH:MM:SS' (UTC, sin zona: así guarda las fechas esa base) -> milisegundos, o null. */
function instante(texto) {
  if (!texto) return null
  const ms = Date.parse(`${String(texto).trim().replace(' ', 'T')}Z`)
  return Number.isFinite(ms) ? ms : null
}

/**
 * Hasta cuánto puede llegar un evento DESPUÉS de la hora que dice el navegador y seguir
 * contando como recién ocurrido (ver `momentoDe`).
 */
export const TOLERANCIA_DEL_RELOJ = 15 * 60 * 1000

/**
 * Cuándo ocurrió un evento, a partir de sus dos horas: la que dijo el navegador (`dicho`, el
 * reloj del dispositivo) y la de llegada al servidor (`recibido`).
 *
 * Manda la de llegada, que es la del servidor: el reloj de un dispositivo puede ir adelantado o
 * atrasado (se han visto de dos minutos, y de un día entero), y la hora del servidor es además
 * la misma que usa Stripe para la sesión de pago, que es contra la que se compara todo. La
 * excepción es un evento que «llegó» mucho después de cuando dice que ocurrió: eso no es un
 * reloj atrasado, es una fila anotada después (las importadas de la base anterior llevan como
 * llegada el día en que se importaron). Para esas vale la hora del navegador.
 *
 * @param {number | null} dicho
 * @param {number | null} recibido
 */
export function momentoDe(dicho, recibido) {
  if (recibido === null) return dicho
  if (dicho === null) return recibido

  return recibido - dicho > TOLERANCIA_DEL_RELOJ ? dicho : recibido
}

const HORA_DEL_USUARIO = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T([0-9]{2}:[0-9]{2})/
const ZONA_DEL_USUARIO = /[(]([^)]+)[)]/

/** Una fila de la base -> el evento como lo usa $lib/server/ventas.js. */
function evento(fila) {
  const dicho = instante(fila.timestamp_utc)
  const recibido = instante(fila.created_at)
  const local = String(fila.timestamp_user ?? '')

  return {
    id: fila.id,
    tipo: fila.type,
    momento: momentoDe(dicho, recibido),
    dicho,
    recibido,
    persona: fila.ga_client_id || null,
    sesion: fila.stripe_id || null,
    idioma: fila.language || null,
    pais: fila.country_iso || null,
    lada: fila.country_code || null,
    metodo: fila.search_method || null,
    paisPorIp: fila.ip_detection_iso_code || null,
    conGps: Boolean(fila.con_gps),
    utmSource: fila.utm_source || null,
    utmMedium: fila.utm_medium || null,
    utmCampaign: fila.utm_campaign || null,
    utmTerm: fila.utm_term || null,
    utmContent: fila.utm_content || null,
    conGclid: Boolean(fila.con_gclid),
    conFbclid: Boolean(fila.con_fbclid),
    zona: ZONA_DEL_USUARIO.exec(local)?.[1] ?? null,
    horaLocal: HORA_DEL_USUARIO.exec(local)?.[1] ?? null,
    dispositivo: fila.device_type || null,
    sistema: fila.device_os || null,
    navegador: fila.device_browser || null,
  }
}

function abrirSoloLectura(ruta) {
  // fileMustExist: sin el archivo debe fallar, no crear una base vacía en su lugar.
  return new Database(ruta, { readonly: true, fileMustExist: true, timeout: 2000 })
}

/**
 * @param {{ ruta?: string, abrir?: (ruta: string) => import('better-sqlite3').Database, ahora?: () => number }} [opciones]
 */
export function crearLectorDeActividad({ ruta = RUTA_POR_DEFECTO, abrir = abrirSoloLectura, ahora = () => Date.now() } = {}) {
  let ultimaSalud = null

  /**
   * La actividad de quien llegó a cada pantalla de pago.
   *
   * Para cada sesión de pago devuelve los eventos que llevan su número (la compra anotada por
   * el servicio de avisos y la anotada por el navegador al volver) y TODOS los eventos de esa
   * persona. Si la sesión no trae el identificador de la persona (Stripe no lo recibió), se
   * usa el de esos dos eventos, que a veces sí lo tienen.
   *
   * @param {{ id: string, persona?: string | null }[]} sesiones
   * @returns {{ estado: 'sin-acceso' } | { estado: 'ok', porSesion: Map<string, { persona: string | null, eventos: ReturnType<typeof evento>[], deLaSesion: ReturnType<typeof evento>[] }> }}
   */
  function leer(sesiones) {
    let base = null

    try {
      base = abrir(ruta)

      const columnas = columnasPorLeer(base)
      const porSesion = base.prepare(`SELECT ${columnas} FROM map_interactions WHERE stripe_id = ? ORDER BY id`)
      const porPersona = base.prepare(`SELECT ${columnas} FROM map_interactions WHERE ga_client_id = ? ORDER BY id`)
      const resultado = new Map()
      // Quien llegó varias veces a la pantalla de pago tiene varias sesiones: sus eventos se leen una vez.
      const yaLeidas = new Map()

      for (const sesion of sesiones) {
        const deLaSesion = porSesion.all(sesion.id).map(evento)
        const persona = sesion.persona || deLaSesion.find((e) => e.persona)?.persona || null

        if (persona && !yaLeidas.has(persona)) yaLeidas.set(persona, porPersona.all(persona).map(evento))

        resultado.set(sesion.id, { persona, eventos: persona ? yaLeidas.get(persona) : [], deLaSesion })
      }

      return { estado: 'ok', porSesion: resultado }
    } catch (e) {
      console.error(`[actividad] No se pudo leer la base de actividad (${ruta}): ${e?.message ?? e}`)
      return { estado: 'sin-acceso' }
    } finally {
      try {
        base?.close()
      } catch {
        // Ya estaba cerrada o nunca abrió: nada que hacer.
      }
    }
  }

  /**
   * ¿Se puede leer la base? ¿Ya guarda la clase de dispositivo? Para /api/health. La respuesta
   * se guarda un minuto: un monitoreo que pregunte seguido no abre el archivo cada vez.
   *
   * @returns {{ legible: boolean, dispositivo: boolean }}
   */
  function salud() {
    if (ultimaSalud && ahora() - ultimaSalud.en < 60_000) return { legible: ultimaSalud.legible, dispositivo: ultimaSalud.dispositivo }

    let base = null
    let legible = false
    let dispositivo = false

    try {
      base = abrir(ruta)
      base.prepare('SELECT 1 FROM map_interactions LIMIT 1').get()
      legible = true

      const hay = columnasQueHay(base)
      dispositivo = COLUMNAS_DE_DISPOSITIVO.every((nombre) => hay.has(nombre))
    } catch {
      legible = false
      dispositivo = false
    } finally {
      try {
        base?.close()
      } catch {
        // Nada que cerrar.
      }
    }

    ultimaSalud = { legible, dispositivo, en: ahora() }
    return { legible, dispositivo }
  }

  return { leer, salud }
}
