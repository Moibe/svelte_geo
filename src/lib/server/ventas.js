/**
 * El registro de cada venta, para estudiarlas después: con qué configuración del sitio ocurrió
 * y qué hizo antes la persona que compró.
 *
 * Cada venta es UNA fila que junta tres fuentes:
 *   1. la sesión de pago de Stripe: cuándo se abrió la pantalla de pago (el momento en que la
 *      persona pulsó «Comprar»), cuánto pagó, en qué moneda y desde qué país;
 *   2. el historial de flags (historialDeFlags.js): cómo estaba cada flag en ese momento;
 *   3. la base de actividad (actividad.js): todo lo que ese navegador hizo en el sitio ANTES
 *      de pulsar «Comprar» (visitas, búsquedas, permanencias en el mapa, veces que vio la
 *      ventana de compra…), de dónde llegó la primera vez y la última, y en qué idioma compró.
 *
 * La fila se guarda en la tabla `ventas` de la base de la app, ya armada. No se arma al momento
 * de la compra (no hace falta tocar el camino del pago): las tres fuentes conservan sus fechas,
 * así que se puede armar después y sale igual. La sincronización corre cuando alguien abre
 * /admin/ventas: lee de Stripe las ventas que todavía no están anotadas y arma su fila.
 *
 * QUÉ NO LLEVA LA FILA: el número de teléfono escrito en el simulador, coordenadas, la IP, el
 * correo de quien pagó, ni identificadores (el de Analytics del navegador se guarda en la tabla
 * para poder rearmar la fila, pero no va dentro de ella ni sale del servidor; del número de la
 * sesión de Stripe solo van los últimos 12 caracteres). La fila se puede entregar tal cual a una
 * herramienta de análisis.
 *
 * Este módulo no importa $env ni la base, para poder probarlo con `node --test`: la página
 * (src/routes/admin/(panel)/ventas) le pasa el lector de Stripe, el almacén y lo demás.
 */
import { toMajorUnits } from '../currency.js'
import { TIPOS_DE_EVENTO } from '../ventasFormato.js'
import { ZONA, nombreDePais, relojDe } from './sesionesDePago.js'

export { TIPOS_DE_EVENTO }

/**
 * Versión del formato de la fila. Al cambiar qué lleva la fila se sube este número, y en la
 * siguiente sincronización las filas guardadas con una versión anterior se vuelven a armar.
 */
export const VERSION = 1

// Los eventos que se cuentan (TIPOS_DE_EVENTO) viven en $lib/ventasFormato.js, que también usa la
// página. Si la base de actividad trae algún tipo que no está en esa lista, se agrega tal cual a
// la fila que lo tenga.

/** Las compras no son parte del recorrido: son su resultado. */
const COMPRAS = new Set(['purchase', 'stripe_purchase'])

const VISITAS = { ad_visit: 'anuncio', organic_visit: 'sin anuncio' }

const UN_MINUTO = 60 * 1000
const UNA_HORA = 60 * UN_MINUTO
const UN_DIA = 24 * UNA_HORA

/**
 * El clic en «Comprar» se anota en la base de actividad un instante ANTES de que Stripe cree la
 * sesión, pero son dos relojes distintos (y el servicio que crea la sesión puede tardar en
 * despertar): el recorrido incluye lo anotado hasta dos minutos después de la hora de la sesión.
 */
export const MARGEN_DEL_CLIC = 2 * UN_MINUTO

/**
 * Una pantalla de pago de Stripe vive 24 horas. Hasta una hora después de eso todavía puede
 * llegar algo de esa venta (el pago, el regreso de la persona al sitio): mientras tanto la fila
 * no se da por terminada y se vuelve a armar en cada sincronización.
 */
export const PLAZO_DE_LA_SESION = 25 * UNA_HORA

/** Cuánto hacia atrás de la venta más nueva ya anotada se vuelve a preguntar a Stripe. */
export const MARGEN_HACIA_ATRAS = 7 * UN_DIA

/**
 * Cuántos pasos del camino se guardan en la fila, contando hacia atrás desde el clic en
 * «Comprar». Los conteos (`veces`) sí cuentan todo; esto solo acota la lista paso por paso.
 */
export const PASOS_DEL_CAMINO = 200

const DIAS_DE_LA_SEMANA = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']

/** Un nombre de evento que se puede usar como nombre de columna. */
const NOMBRE_DE_TIPO = /^[a-z][a-z0-9_]{0,49}$/

const iso = (ms) => `${new Date(ms).toISOString().slice(0, 19)}Z`

/** Un texto de la base de actividad, recortado. Esa base acepta lo que le manden: nada de confiar en el largo. */
function texto(valor, largo = 120) {
  if (typeof valor !== 'string') return null
  const limpio = valor.trim()
  return limpio ? limpio.slice(0, largo) : null
}

/** '+52' -> 52. La lada va como número: un texto que empieza con «+» se lee como fórmula en una hoja de cálculo. */
function lada(valor) {
  const digitos = String(valor ?? '').replace(/[^0-9]/g, '')
  return digitos && digitos.length <= 4 ? Number(digitos) : null
}

function diaDeLaSemana(dia) {
  const [a, m, d] = dia.split('-').map(Number)
  return DIAS_DE_LA_SEMANA[new Date(Date.UTC(a, m - 1, d)).getUTCDay()]
}

function recorridoVacio(estado) {
  return {
    estado,
    eventos: null,
    veces: null,
    primera_actividad_utc: null,
    minutos_desde_la_primera_actividad: null,
    minutos_desde_la_ultima_llegada: null,
    segundos_de_la_ventana_al_clic: null,
    dias_con_actividad: null,
    compras_anteriores: null,
    camino: null,
  }
}

const ORIGEN_VACIO = {
  primera_visita: null,
  primera_utm_source: null,
  primera_utm_medium: null,
  primera_utm_campaign: null,
  primera_utm_term: null,
  primera_utm_content: null,
  ultima_visita: null,
  ultima_utm_source: null,
  ultima_utm_medium: null,
  ultima_utm_campaign: null,
  ultima_utm_term: null,
  ultima_utm_content: null,
  con_gclid: null,
  con_fbclid: null,
}

const CONTEXTO_VACIO = {
  idioma: null,
  pais: null,
  lada: null,
  metodo_de_busqueda: null,
  pais_por_ip: null,
  uso_gps: null,
  zona_horaria: null,
  hora_local: null,
}

function origenDe(visita, prefijo) {
  return {
    [`${prefijo}_visita`]: visita ? VISITAS[visita.tipo] : null,
    [`${prefijo}_utm_source`]: texto(visita?.utmSource),
    [`${prefijo}_utm_medium`]: texto(visita?.utmMedium),
    [`${prefijo}_utm_campaign`]: texto(visita?.utmCampaign),
    [`${prefijo}_utm_term`]: texto(visita?.utmTerm),
    [`${prefijo}_utm_content`]: texto(visita?.utmContent),
  }
}

/**
 * Arma la fila de una venta.
 *
 * @param {object} datos
 * @param {{ id: string, creada: number, importe: number | null, moneda: string | null, pais: string | null, persona?: string | null }} datos.sesion
 *   La sesión de pago (como la devuelve sesionesDePago.js, o como quedó guardada en la tabla).
 * @param {Record<string, unknown>} [datos.banderas] El valor de cada flag al abrirse la pantalla de pago (historial.valoresEn).
 * @param {string[]} [datos.clavesDeFlags] Los flags que existen hoy: los que no tengan historial para esa fecha van como null.
 * @param {{ estado: 'sin-acceso' } | { estado: 'ok', persona: string | null, eventos: any[], deLaSesion: any[] }} datos.actividad
 * @param {number} [datos.ahora]
 * @returns {{ fila: object, completa: boolean, persona: string | null }}
 */
export function armarFila({ sesion, banderas = {}, clavesDeFlags = [], actividad, ahora = Date.now() }) {
  const reloj = relojDe(ZONA)
  const { dia, hora } = reloj(sesion.creada)
  const hayActividad = actividad?.estado === 'ok'
  const persona = (hayActividad ? actividad.persona : null) ?? sesion.persona ?? null

  const venta = {
    clave: sesion.id.slice(-12),
    fecha_utc: iso(sesion.creada),
    dia,
    hora,
    dia_de_la_semana: diaDeLaSemana(dia),
    importe: toMajorUnits(sesion.importe, sesion.moneda),
    moneda: sesion.moneda ? String(sesion.moneda).toUpperCase() : null,
    pais_del_pago: sesion.pais ?? null,
    volvio_al_sitio: null,
    segundos_hasta_pagar: null,
    segundos_hasta_volver: null,
  }

  // Todos los flags que existen hoy (los que no tengan dato para esa fecha, null) más los que
  // el historial conozca de entonces aunque ya no existan.
  const filaDeBanderas = {}
  for (const clave of clavesDeFlags) filaDeBanderas[clave] = clave in banderas ? banderas[clave] : null
  for (const [clave, valor] of Object.entries(banderas)) if (!(clave in filaDeBanderas)) filaDeBanderas[clave] = valor

  const base = { version: VERSION, venta, banderas: filaDeBanderas }

  if (!hayActividad) {
    return {
      fila: { ...base, recorrido: recorridoVacio('sin-acceso'), origen: { ...ORIGEN_VACIO }, contexto: { ...CONTEXTO_VACIO } },
      completa: false,
      persona,
    }
  }

  // Lo que se anotó con el número de esta sesión: el pago (lo anota el servicio de avisos de
  // Stripe, con la hora del cobro) y el regreso de la persona al sitio (lo anota su navegador).
  const dentroDelPlazo = (ms) => {
    if (typeof ms !== 'number') return null
    const transcurrido = ms - sesion.creada
    return transcurrido > 0 && transcurrido <= PLAZO_DE_LA_SESION ? Math.round(transcurrido / 1000) : null
  }
  const aviso = actividad.deLaSesion.find((e) => e.tipo === 'stripe_purchase')
  const regreso = actividad.deLaSesion.find((e) => e.tipo === 'purchase')

  venta.volvio_al_sitio = Boolean(regreso)
  venta.segundos_hasta_pagar = dentroDelPlazo(aviso?.dicho)
  venta.segundos_hasta_volver = dentroDelPlazo(regreso?.recibido)

  // Una venta reciente todavía puede cambiar (falta el regreso al sitio, por ejemplo).
  const completa = ahora - sesion.creada > PLAZO_DE_LA_SESION

  if (!persona) {
    return {
      fila: { ...base, recorrido: recorridoVacio('sin-identificador'), origen: { ...ORIGEN_VACIO }, contexto: { ...CONTEXTO_VACIO } },
      completa,
      persona,
    }
  }

  // El recorrido: lo que hizo ANTES de pulsar «Comprar», en orden.
  const limite = sesion.creada + MARGEN_DEL_CLIC
  const antes = actividad.eventos
    .filter((e) => typeof e.momento === 'number' && e.momento <= limite && !COMPRAS.has(e.tipo))
    .sort((a, b) => a.momento - b.momento || a.id - b.id)

  // Con identificador pero sin un solo evento suyo anterior a la compra: eso no es «no hizo
  // nada» (para comprar hay que pulsar «Comprar», y ese clic se anota), es que no hay registros
  // —por ejemplo, porque se borraron a petición de la persona—. El recorrido queda sin dato, no
  // en ceros, para que al estudiar las ventas no cuente como alguien que compró sin hacer nada.
  if (antes.length === 0) {
    return {
      fila: { ...base, recorrido: recorridoVacio('sin-eventos'), origen: { ...ORIGEN_VACIO }, contexto: { ...CONTEXTO_VACIO } },
      completa,
      persona,
    }
  }

  const veces = Object.fromEntries(TIPOS_DE_EVENTO.map((tipo) => [tipo, 0]))
  let otros = 0
  for (const e of antes) {
    // Object.hasOwn y no «in»: el tipo lo escribe quien manda el evento, y con «in» un tipo
    // llamado «constructor» o «toString» pasaría por conocido.
    if (Object.hasOwn(veces, e.tipo)) veces[e.tipo] += 1
    else if (NOMBRE_DE_TIPO.test(e.tipo)) veces[e.tipo] = 1
    else otros += 1
  }
  if (otros > 0) veces.otros = otros

  const primera = antes[0] ?? null
  const visitas = antes.filter((e) => Object.hasOwn(VISITAS, e.tipo))
  const ultimaLlegada = visitas[visitas.length - 1] ?? null
  const clics = antes.filter((e) => e.tipo === 'buy_click')
  const clic = clics[clics.length - 1] ?? null
  // La ventana de compra que tenía abierta al pulsar «Comprar»: la última que se abrió antes de
  // ese clic. Se mide contra el clic (y no contra la hora de la sesión) porque los dos los anotó
  // el mismo navegador.
  const ventana = clic ? ([...antes].reverse().find((e) => e.tipo === 'sell_pop' && e.momento <= clic.momento) ?? null) : null
  const segundosAntes = (e) => Math.max(0, Math.round((sesion.creada - e.momento) / 1000))
  const comprasAnteriores = new Set(
    actividad.eventos
      .filter((e) => COMPRAS.has(e.tipo) && e.sesion && e.sesion !== sesion.id && typeof e.momento === 'number' && e.momento < sesion.creada)
      .map((e) => e.sesion)
  )

  const recorrido = {
    estado: 'conocido',
    eventos: antes.length,
    veces,
    primera_actividad_utc: primera ? iso(primera.momento) : null,
    minutos_desde_la_primera_actividad: primera ? Math.max(0, Math.round((sesion.creada - primera.momento) / UN_MINUTO)) : null,
    minutos_desde_la_ultima_llegada: ultimaLlegada ? Math.max(0, Math.round((sesion.creada - ultimaLlegada.momento) / UN_MINUTO)) : null,
    segundos_de_la_ventana_al_clic: ventana ? Math.round((clic.momento - ventana.momento) / 1000) : null,
    dias_con_actividad: new Set(antes.map((e) => reloj(e.momento).dia)).size,
    compras_anteriores: comprasAnteriores.size,
    // El camino, paso por paso y en orden (del más viejo al más nuevo): qué hizo y cuántos
    // segundos faltaban para pulsar «Comprar». Solo el tipo de evento y el tiempo.
    camino: antes.slice(-PASOS_DEL_CAMINO).map((e) => ({
      tipo: NOMBRE_DE_TIPO.test(e.tipo) ? e.tipo : 'otros',
      segundos_antes: segundosAntes(e),
    })),
  }

  const origen = {
    ...origenDe(visitas[0], 'primera'),
    ...origenDe(visitas[visitas.length - 1], 'ultima'),
    con_gclid: antes.some((e) => e.conGclid),
    con_fbclid: antes.some((e) => e.conFbclid),
  }

  // Cómo estaba la persona al comprar: lo que dice su último clic en «Comprar» (o, si no quedó
  // anotado, lo último que hizo).
  const referencia = clic ?? antes[antes.length - 1] ?? null
  const contexto = {
    idioma: texto(referencia?.idioma, 12),
    pais: texto(referencia?.pais, 2),
    lada: lada(referencia?.lada),
    metodo_de_busqueda: texto(referencia?.metodo, 30),
    pais_por_ip: texto(referencia?.paisPorIp, 2),
    uso_gps: antes.some((e) => e.conGps),
    zona_horaria: texto(referencia?.zona, 60),
    hora_local: texto(referencia?.horaLocal, 5),
  }

  return { fila: { ...base, recorrido, origen, contexto }, completa, persona }
}

/**
 * La sincronización: trae de Stripe las ventas que faltan, arma su fila y la guarda; y vuelve a
 * armar las que quedaron sin terminar (la base de actividad no se pudo leer, la venta era muy
 * reciente o cambió el formato de la fila).
 *
 * El resultado se guarda un minuto: recargar la página no le pregunta a Stripe cada vez. Dos
 * cargas a la vez comparten una sola corrida.
 *
 * @param {object} piezas
 * @param {(opciones: { desde: number | null }) => Promise<{ estado: 'sin-llave' | 'error' } | { estado: 'ok', sesiones: any[], incompleto: boolean }>} piezas.leerPagadas
 * @param {{ resumen: () => any[], guardar: (venta: any) => void }} piezas.almacen
 * @param {{ ponerAlDia: () => number, valoresEn: (ms: number) => Record<string, unknown> }} piezas.historial
 * @param {(sesiones: { id: string, persona: string | null }[]) => any} piezas.leerActividad
 * @param {() => string[]} piezas.clavesDeFlags
 * @param {() => number} [piezas.ahora]
 * @param {number} [piezas.vigenciaMs]
 */
export function crearSincronizadorDeVentas({ leerPagadas, almacen, historial, leerActividad, clavesDeFlags, ahora = () => Date.now(), vigenciaMs = UN_MINUTO }) {
  let ultimo = null
  let enCurso = null

  async function correr() {
    // El historial primero: un flag que cambió sin pasar por el panel tiene que quedar anotado
    // antes de preguntar cuánto valía.
    try {
      historial.ponerAlDia()
    } catch (e) {
      console.error(`[ventas] No se pudo poner al día el historial de flags: ${e?.message ?? e}`)
    }

    const guardadas = almacen.resumen()
    const yaAnotadas = new Set(guardadas.map((g) => g.sesion))
    const masNueva = guardadas.reduce((maximo, g) => Math.max(maximo, g.creada), 0)

    const stripe = await leerPagadas({ desde: masNueva ? masNueva - MARGEN_HACIA_ATRAS : null })

    const porArmar = new Map()
    for (const g of guardadas) {
      if (g.completa && g.version === VERSION) continue
      porArmar.set(g.sesion, { id: g.sesion, creada: g.creada, importe: g.importe, moneda: g.moneda, pais: g.pais, persona: g.persona })
    }

    let nuevas = 0
    if (stripe.estado === 'ok') {
      for (const sesion of stripe.sesiones) {
        if (yaAnotadas.has(sesion.id)) continue
        porArmar.set(sesion.id, sesion)
        nuevas += 1
      }
    }

    let actividad = null

    if (porArmar.size > 0) {
      const lista = [...porArmar.values()].sort((a, b) => a.creada - b.creada)
      const lectura = leerActividad(lista.map(({ id, persona }) => ({ id, persona: persona ?? null })))
      const claves = clavesDeFlags()
      const momento = ahora()

      actividad = lectura.estado

      for (const sesion of lista) {
        // Sin la base de actividad, una fila que ya estaba guardada se deja como está: puede
        // tener su recorrido de una lectura anterior, y rearmarla ahora lo borraría. Sigue
        // pendiente (sin terminar, o de otra versión) y se rearma en la siguiente sincronización.
        if (lectura.estado !== 'ok' && yaAnotadas.has(sesion.id)) continue

        const suya = lectura.estado === 'ok' ? { estado: 'ok', ...lectura.porSesion.get(sesion.id) } : { estado: 'sin-acceso' }
        const { fila, completa, persona } = armarFila({
          sesion,
          banderas: historial.valoresEn(sesion.creada),
          clavesDeFlags: claves,
          actividad: suya,
          ahora: momento,
        })

        almacen.guardar({
          sesion: sesion.id,
          creada: sesion.creada,
          importe: sesion.importe ?? null,
          moneda: sesion.moneda ?? null,
          pais: sesion.pais ?? null,
          persona,
          fila,
          completa,
          version: VERSION,
        })
      }
    }

    return {
      estado: 'ok',
      stripe: stripe.estado,
      incompleto: stripe.estado === 'ok' && stripe.incompleto,
      actividad,
      nuevas,
      leidoEn: ahora(),
    }
  }

  /**
   * @param {{ forzar?: boolean }} [opciones]
   * @returns {Promise<{ estado: 'error' } | { estado: 'ok', stripe: 'ok' | 'sin-llave' | 'error', incompleto: boolean, actividad: 'ok' | 'sin-acceso' | null, nuevas: number, leidoEn: number }>}
   */
  return async function sincronizar({ forzar = false } = {}) {
    if (!forzar && ultimo && ahora() - ultimo.leidoEn < vigenciaMs) return ultimo

    enCurso ??= correr().finally(() => {
      enCurso = null
    })

    try {
      ultimo = await enCurso
      return ultimo
    } catch (e) {
      console.error(`[ventas] Falló la sincronización de ventas: ${e?.message ?? e}`)
      return { estado: 'error' }
    }
  }
}

function fechaLarga(dia) {
  const [a, m, d] = dia.split('-').map(Number)
  return `${d} ${MESES[m - 1]} ${a}`
}

/**
 * Una fecha ISO en UTC ('2026-12-22T04:05:06Z') escrita para leerse, en la hora del centro de
 * México: 'lunes 21 dic 2026, 22:05'. Devuelve null si no hay fecha o no se entiende.
 */
export function fechaParaLeer(isoUtc) {
  const ms = Date.parse(isoUtc ?? '')
  if (!Number.isFinite(ms)) return null

  const { dia, hora } = relojDe(ZONA)(ms)
  return `${diaDeLaSemana(dia)} ${fechaLarga(dia)}, ${hora}`
}

/**
 * Lo que pinta /admin/ventas: cada fila guardada con los textos ya armados (la fecha, el importe
 * con su símbolo, el nombre del país), de la más nueva a la más vieja.
 *
 * @param {{ sesion: string, importe: number | null, moneda: string | null, fila: any, completa: boolean }[]} guardadas
 * @param {(importe: number | null, moneda: string | null) => string | null} formatearImporte
 */
export function armarVistaDeVentas(guardadas, formatearImporte) {
  return guardadas.map(({ fila, completa, importe, moneda }) => ({
    fila,
    completa,
    textos: {
      cuando: `${fila.venta.dia_de_la_semana} ${fechaLarga(fila.venta.dia)}, ${fila.venta.hora}`,
      importe: formatearImporte(importe, moneda),
      pais: nombreDePais(fila.venta.pais_del_pago),
      paisDelVisitante: nombreDePais(fila.contexto?.pais),
      paisPorIp: nombreDePais(fila.contexto?.pais_por_ip),
      primeraActividad: fechaParaLeer(fila.recorrido?.primera_actividad_utc),
    },
  }))
}
