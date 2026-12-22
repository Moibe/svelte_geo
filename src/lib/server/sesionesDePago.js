/**
 * Las sesiones de pago de Stripe de este sitio: cada vez que alguien pulsó «Comprar» y llegó a
 * la pantalla de pago, y cómo terminó (pagó, sigue abierta o venció sin pagar).
 *
 * Es lo que muestra /admin/pagos. Se lee de Stripe con la llave de SOLO LECTURA de la cuenta
 * Geospace (STRIPE_API_KEY_GEOSPACE), únicamente con GET, y de cada sesión se conserva lo
 * mínimo: fecha, estado, importe, moneda, país y el identificador de Analytics del navegador
 * (solo para no contar dos veces a quien lo intentó dos veces; nunca sale del servidor).
 * Nada de correos, nombres ni direcciones.
 *
 * Stripe lista de la más nueva a la más vieja, de a 100: se pagina hasta pasar la fecha de
 * corte (90 días) y ahí se deja de pedir. La última lectura se guarda un minuto en memoria,
 * así recargar la página no le pregunta a Stripe cada vez; si Stripe falla y había una lectura
 * anterior, se devuelve esa marcada como vieja en vez de dejar la página vacía.
 *
 * Este módulo no importa $env ni la base, para poder probarlo con `node --test`: la página
 * (src/routes/admin/(panel)/pagos) le pasa la llave y el fetch.
 */
import { formatearImporte } from '../currency.js'

/** El valor de `metadata.sitio` con el que el servicio de pagos marca las sesiones de este sitio. */
export const SITIO = 'svelte-geo'

/** Los días y las horas se cuentan en esta zona, la misma del `timestamp_cdmx` del registro propio. */
export const ZONA = 'America/Mexico_City'

/** Hasta dónde se lee hacia atrás. */
export const DIAS = 90

const URL_SESIONES = 'https://api.stripe.com/v1/checkout/sessions'
const POR_PAGINA = 100
const UN_MINUTO = 60 * 1000
const UNA_HORA = 60 * UN_MINUTO
const UN_DIA = 24 * UNA_HORA

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
const DIAS_DE_LA_SEMANA = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb']

/**
 * Cómo terminó una sesión.
 *  - pagada:    se completó y se cobró.
 *  - pendiente: se completó con un medio de pago que confirma después (hoy no hay ninguno activo).
 *  - abierta:   la pantalla de pago sigue vigente (Stripe la vence a las 24 horas).
 *  - vencida:   venció sin pago.
 */
function estadoDe(sesion) {
  if (sesion.status === 'complete') return sesion.payment_status === 'unpaid' ? 'pendiente' : 'pagada'
  if (sesion.status === 'open') return 'abierta'
  return 'vencida'
}

export function resumida(sesion) {
  return {
    id: sesion.id,
    creada: sesion.created * 1000,
    estado: estadoDe(sesion),
    importe: Number.isInteger(sesion.amount_total) ? sesion.amount_total : null,
    moneda: typeof sesion.currency === 'string' ? sesion.currency : null,
    pais: sesion.customer_details?.address?.country ?? null,
    persona: sesion.metadata?.gaCliente || null,
  }
}

/**
 * @param {{ clave?: string, fetchFn?: typeof fetch, timeoutMs?: number, ahora?: () => number, vigenciaMs?: number, dias?: number, maxPaginas?: number }} opciones
 * @returns {(opciones?: { forzar?: boolean }) => Promise<{ estado: 'sin-llave' | 'error' } | { estado: 'ok', sesiones: ReturnType<typeof resumida>[], leidoEn: number, incompleto: boolean, viejo: boolean }>}
 */
export function crearLectorDeSesiones({
  clave = '',
  fetchFn = fetch,
  timeoutMs = 8000,
  ahora = () => Date.now(),
  vigenciaMs = UN_MINUTO,
  dias = DIAS,
  maxPaginas = 30,
} = {}) {
  let guardado = null
  let enCurso = null

  async function leerDeStripe() {
    const desde = ahora() - dias * UN_DIA
    const sesiones = []
    let despuesDe = null
    let incompleto = false

    for (let pagina = 1; ; pagina++) {
      const consulta = new URLSearchParams({ limit: String(POR_PAGINA) })
      if (despuesDe) consulta.set('starting_after', despuesDe)

      const respuesta = await fetchFn(`${URL_SESIONES}?${consulta}`, {
        headers: { Authorization: `Bearer ${clave.trim()}` },
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (!respuesta.ok) throw new Error(`Stripe respondió ${respuesta.status}`)

      const cuerpo = await respuesta.json()
      const lote = Array.isArray(cuerpo?.data) ? cuerpo.data : []

      for (const sesion of lote) {
        if (sesion.created * 1000 < desde) continue
        if (sesion.metadata?.sitio !== SITIO) continue
        sesiones.push(resumida(sesion))
      }

      // Vienen de la más nueva a la más vieja: en cuanto una página termina antes de la fecha
      // de corte, lo que sigue es más viejo todavía y no hace falta pedirlo.
      const ultima = lote[lote.length - 1]
      if (!cuerpo?.has_more || !ultima || ultima.created * 1000 < desde) break

      if (pagina >= maxPaginas) {
        incompleto = true
        break
      }
      despuesDe = ultima.id
    }

    return { sesiones, leidoEn: ahora(), incompleto }
  }

  return async function leer({ forzar = false } = {}) {
    if (!clave.trim()) return { estado: 'sin-llave' }

    if (!forzar && guardado && ahora() - guardado.leidoEn < vigenciaMs) {
      return { estado: 'ok', ...guardado, viejo: false }
    }

    // Dos cargas a la vez comparten una sola lectura.
    enCurso ??= leerDeStripe().finally(() => {
      enCurso = null
    })

    try {
      guardado = await enCurso
      return { estado: 'ok', ...guardado, viejo: false }
    } catch (e) {
      console.error(`[pagos] No se pudieron leer las sesiones de Stripe: ${e?.message ?? e}`)
      if (guardado) return { estado: 'ok', ...guardado, viejo: true }
      return { estado: 'error' }
    }
  }
}

/**
 * Todas las sesiones de pago de este sitio creadas en un periodo, terminaran como terminaran:
 * las pagadas (las ventas), las que vencieron sin pago y las que siguen abiertas. Es lo que
 * alimenta /admin/ventas.
 *
 * A diferencia del lector de arriba no tiene fecha de corte fija ni guarda nada en memoria.
 * `desde` y `hasta` (milisegundos) acotan por fecha de creación; sin ellos se lee todo el
 * historial. Stripe entrega de la más nueva a la más vieja, de a 100: si hay más de las que caben
 * en `maxPaginas`, la lectura se corta, lo avisa (`incompleto`) y dice hasta dónde llegó
 * (`faltaHasta`: de esa fecha hacia atrás queda sin leer), para poder seguir en otra pasada.
 *
 * Una sesión completada con un medio de pago que confirma después (payment_status 'unpaid',
 * estado 'pendiente') todavía no es ni una venta ni un abandono, y no se devuelve. Hoy no hay
 * ningún medio de pago así activo; si se activa uno (OXXO), revisar esto.
 *
 * @param {{ clave?: string, fetchFn?: typeof fetch, timeoutMs?: number, desde?: number | null, hasta?: number | null, maxPaginas?: number }} opciones
 * @returns {Promise<{ estado: 'sin-llave' | 'error' } | { estado: 'ok', sesiones: ReturnType<typeof resumida>[], incompleto: boolean, faltaHasta: number | null }>}
 */
export async function leerSesionesDelSitio({ clave = '', fetchFn = fetch, timeoutMs = 8000, desde = null, hasta = null, maxPaginas = 50 } = {}) {
  if (!clave.trim()) return { estado: 'sin-llave' }

  try {
    const sesiones = []
    let despuesDe = null
    let incompleto = false
    let faltaHasta = null

    for (let pagina = 1; ; pagina++) {
      const consulta = new URLSearchParams({ limit: String(POR_PAGINA) })
      if (Number.isFinite(desde)) consulta.set('created[gte]', String(Math.floor(desde / 1000)))
      if (Number.isFinite(hasta)) consulta.set('created[lte]', String(Math.floor(hasta / 1000)))
      if (despuesDe) consulta.set('starting_after', despuesDe)

      const respuesta = await fetchFn(`${URL_SESIONES}?${consulta}`, {
        headers: { Authorization: `Bearer ${clave.trim()}` },
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (!respuesta.ok) throw new Error(`Stripe respondió ${respuesta.status}`)

      const cuerpo = await respuesta.json()
      const lote = Array.isArray(cuerpo?.data) ? cuerpo.data : []

      for (const sesion of lote) {
        if (sesion.metadata?.sitio !== SITIO) continue

        const resumen = resumida(sesion)
        if (resumen.estado === 'pendiente') continue
        sesiones.push(resumen)
      }

      const ultima = lote[lote.length - 1]
      if (!cuerpo?.has_more || !ultima) break

      if (pagina >= maxPaginas) {
        incompleto = true
        faltaHasta = ultima.created * 1000
        break
      }
      despuesDe = ultima.id
    }

    return { estado: 'ok', sesiones, incompleto, faltaHasta }
  } catch (e) {
    console.error(`[ventas] No se pudieron leer las sesiones de pago de Stripe: ${e?.message ?? e}`)
    return { estado: 'error' }
  }
}

/** Devuelve una función que da el día ('AAAA-MM-DD') y la hora ('HH:MM') de un instante en la zona. */
export function relojDe(zona) {
  const formato = new Intl.DateTimeFormat('sv-SE', {
    timeZone: zona,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })

  return (ms) => {
    const p = Object.fromEntries(formato.formatToParts(new Date(ms)).map((parte) => [parte.type, parte.value]))
    const dos = (texto) => String(texto).padStart(2, '0')
    return { dia: `${p.year}-${dos(p.month)}-${dos(p.day)}`, hora: `${dos(p.hour)}:${dos(p.minute)}` }
  }
}

/** El día de calendario `n` días antes de `dia` ('AAAA-MM-DD'). Con fechas UTC: sin horarios de verano de por medio. */
function diasAntes(dia, n) {
  const [a, m, d] = dia.split('-').map(Number)
  return new Date(Date.UTC(a, m - 1, d - n)).toISOString().slice(0, 10)
}

function etiquetaDeDia(dia, hoy) {
  if (dia === hoy) return 'Hoy'
  if (dia === diasAntes(hoy, 1)) return 'Ayer'
  const [a, m, d] = dia.split('-').map(Number)
  const semana = DIAS_DE_LA_SEMANA[new Date(Date.UTC(a, m - 1, d)).getUTCDay()]
  return `${semana} ${d} ${MESES[m - 1]}`
}

function hace(ms) {
  if (ms < UN_MINUTO) return 'hace un momento'
  if (ms < UNA_HORA) return `hace ${Math.floor(ms / UN_MINUTO)} min`
  if (ms < UN_DIA) return `hace ${Math.floor(ms / UNA_HORA)} h`
  const dias = Math.floor(ms / UN_DIA)
  return dias === 1 ? 'hace 1 día' : `hace ${dias} días`
}

let nombresDePais = null

export function nombreDePais(codigo) {
  if (!codigo) return null
  try {
    nombresDePais ??= new Intl.DisplayNames(['es'], { type: 'region' })
    return nombresDePais.of(codigo) ?? codigo
  } catch {
    return codigo
  }
}

function resumen(sesiones) {
  // Quien lo intentó dos veces desde el mismo navegador cuenta como una persona. Sin
  // identificador de Analytics (no dio permiso, o lo bloquea) cada sesión cuenta por separado.
  const personas = new Set(sesiones.map((s) => s.persona ?? `sesion:${s.id}`))
  const pagadas = sesiones.filter((s) => s.estado === 'pagada')

  const porMoneda = new Map()
  for (const s of pagadas) {
    if (s.importe === null || !s.moneda) continue
    const acumulado = porMoneda.get(s.moneda) ?? { total: 0, pagos: 0 }
    acumulado.total += s.importe
    acumulado.pagos += 1
    porMoneda.set(s.moneda, acumulado)
  }

  return {
    veces: sesiones.length,
    personas: personas.size,
    pagaron: pagadas.length,
    // Primero la moneda con más pagos; a igual número, por orden alfabético del código.
    cobrado: [...porMoneda]
      .sort(([monedaA, a], [monedaB, b]) => b.pagos - a.pagos || monedaA.localeCompare(monedaB))
      .map(([moneda, { total }]) => formatearImporte(total, moneda))
      .filter(Boolean)
      .join(' + '),
  }
}

/**
 * Lo que pinta la página: el resumen por periodo y la lista de llegadas, ya con los textos
 * armados. Aquí se quedan el identificador de la persona y el número completo de la sesión:
 * al navegador solo va lo que se muestra.
 *
 * Los periodos son días de calendario en la zona: «Últimos 7 días» es hoy y los 6 anteriores.
 *
 * @param {ReturnType<typeof resumida>[]} sesiones
 * @param {{ ahora?: number, leidoEn?: number, zona?: string, dias?: number, filas?: number }} opciones
 */
export function armarVista(sesiones, { ahora = Date.now(), leidoEn = ahora, zona = ZONA, dias = DIAS, filas = 100 } = {}) {
  const reloj = relojDe(zona)
  const hoy = reloj(ahora).dia

  // De la más vieja a la más nueva, para numerar los intentos de una misma persona.
  const intentosPorPersona = new Map()
  const todas = [...sesiones]
    .sort((a, b) => a.creada - b.creada)
    .map((s) => {
      let intento = 1
      if (s.persona) {
        const previos = intentosPorPersona.get(s.persona) ?? []
        intento = previos.filter((momento) => s.creada - momento <= UN_DIA).length + 1
        previos.push(s.creada)
        intentosPorPersona.set(s.persona, previos)
      }
      return { ...s, ...reloj(s.creada), intento }
    })

  const entre = (desde, hasta) => {
    const primero = diasAntes(hoy, desde)
    const ultimo = diasAntes(hoy, hasta)
    return todas.filter((s) => s.dia >= primero && s.dia <= ultimo)
  }

  const periodos = [
    { clave: 'hoy', etiqueta: 'Hoy', ...resumen(entre(0, 0)) },
    { clave: 'ayer', etiqueta: 'Ayer', ...resumen(entre(1, 1)) },
    { clave: '7', etiqueta: 'Últimos 7 días', ...resumen(entre(6, 0)) },
    { clave: '30', etiqueta: 'Últimos 30 días', ...resumen(entre(29, 0)) },
  ]
  if (dias > 30) periodos.push({ clave: String(dias), etiqueta: `Últimos ${dias} días`, ...resumen(entre(dias - 1, 0)) })

  const recientes = entre(dias - 1, 0).reverse()
  const ultima = recientes[0] ?? null

  return {
    periodos,
    ultima: ultima && {
      fecha: etiquetaDeDia(ultima.dia, hoy),
      hora: ultima.hora,
      hace: hace(Math.max(0, ahora - ultima.creada)),
    },
    lista: recientes.slice(0, filas).map((s) => ({
      clave: s.id.slice(-12),
      fecha: etiquetaDeDia(s.dia, hoy),
      hora: s.hora,
      importe: formatearImporte(s.importe, s.moneda),
      pais: nombreDePais(s.pais),
      estado: s.estado,
      intento: s.intento,
    })),
    total: recientes.length,
    leido: reloj(leidoEn).hora,
    dias,
  }
}
