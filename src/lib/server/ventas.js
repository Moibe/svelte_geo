/**
 * El registro de cada llegada a la pantalla de pago, pagara o no la persona, para estudiarlas
 * después: con qué configuración del sitio ocurrió, qué hizo antes quien llegó y cómo terminó.
 *
 * Cada llegada es UNA fila que junta tres fuentes:
 *   1. la sesión de pago de Stripe: cuándo se abrió la pantalla de pago (el momento en que la
 *      persona pulsó «Comprar»), cómo terminó (pagada, vencida sin pago o todavía abierta), el
 *      importe, la moneda y, si pagó, desde qué país;
 *   2. el historial de flags (historialDeFlags.js): cómo estaba cada flag en ese momento;
 *   3. la base de actividad (actividad.js): todo lo que ese navegador hizo en el sitio ANTES
 *      de pulsar «Comprar» (visitas, búsquedas, permanencias en el mapa, veces que vio la
 *      ventana de compra…), de dónde llegó la primera vez y la última, en qué idioma y desde qué
 *      clase de dispositivo, y si después volvió al sitio.
 *
 * Las pagadas y las no pagadas llevan exactamente los mismos datos, para poder compararlas: lo
 * que las distingue es `pago.resultado`.
 *
 * La fila se guarda en la tabla `ventas` de la base de la app, ya armada. No se arma al momento
 * de pulsar «Comprar» (no hace falta tocar el camino del pago): las tres fuentes conservan sus
 * fechas, así que se puede armar después y sale igual. La sincronización corre cuando alguien
 * abre /admin/ventas: lee de Stripe las sesiones que todavía no están anotadas y arma su fila, y
 * vuelve a mirar las que seguían abiertas.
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
import { NAVEGADORES, SISTEMAS, TIPOS_DE_DISPOSITIVO } from '../dispositivo.js'
import { TIPOS_DE_EVENTO } from '../ventasFormato.js'
import { ZONA, nombreDePais, relojDe } from './sesionesDePago.js'

export { TIPOS_DE_EVENTO }

/**
 * Versión del formato de la fila. Al cambiar qué lleva la fila se sube este número, y en la
 * siguiente sincronización las filas guardadas con una versión anterior se vuelven a armar.
 *
 *   1: solo las ventas (bloque «venta»).
 *   2: toda llegada a la pantalla de pago, pagara o no (bloque «pago» con su resultado), el
 *      recorrido cortado en el clic de «Comprar» y la clase de dispositivo.
 */
export const VERSION = 2

/**
 * Cómo terminó la pantalla de pago, con las palabras que lleva la fila. Las claves son los
 * estados que da sesionesDePago.js (y los que guarda la columna `estado` de la tabla).
 */
export const RESULTADOS = { pagada: 'pagada', vencida: 'sin pagar', abierta: 'abierta' }

// Los eventos que se cuentan (TIPOS_DE_EVENTO) viven en $lib/ventasFormato.js, que también usa la
// página. Si la base de actividad trae algún tipo que no está en esa lista, se agrega tal cual a
// la fila que lo tenga.

/** Las compras no son parte del recorrido: son su resultado. */
const COMPRAS = new Set(['purchase', 'stripe_purchase'])

const VISITAS = { ad_visit: 'anuncio', organic_visit: 'sin anuncio' }

/** La clase de dispositivo, como la dice la fila (ver $lib/dispositivo.js para lo que manda el navegador). */
const DISPOSITIVOS = { mobile: 'teléfono', tablet: 'tableta', desktop: 'computadora' }
const OTRO_SISTEMA = { other: 'otro' }
const OTRO_NAVEGADOR = { in_app: 'dentro de una app', other: 'otro' }

const UN_MINUTO = 60 * 1000
const UNA_HORA = 60 * UN_MINUTO
const UN_DIA = 24 * UNA_HORA

/**
 * El clic en «Comprar» se anota en la base de actividad un instante ANTES de que Stripe cree la
 * sesión, y la hora de cada evento es la de llegada al servidor (la misma clase de reloj que el
 * de Stripe), así que el clic queda antes de la hora de la sesión. El margen cubre la carrera
 * entre los dos avisos (el del clic puede llegar un poco después) y nada más: uno amplio haría
 * pasar por «el clic de esta pantalla de pago» el de un segundo intento hecho enseguida.
 */
export const MARGEN_DEL_CLIC = 30 * 1000

/**
 * Y hasta cuánto ANTES de abrirse la pantalla de pago puede estar su clic. Lo normal es un
 * segundo; cuando el servicio que crea la sesión de Stripe estaba dormido se han visto 54. Un
 * «Comprar» más viejo que esto es de otro intento: si el de esta pantalla no quedó anotado (el
 * aviso no llegó, o el navegador lo bloqueó), se dice que no hay clic en vez de tomar ese, que
 * cortaría el recorrido días antes y le pondría a la fila el contexto de otra visita.
 */
export const ANTES_DEL_CLIC = 10 * UN_MINUTO

/**
 * Una pantalla de pago de Stripe vive 24 horas. Hasta una hora después de eso todavía puede
 * llegar algo de ella (el pago, el regreso de la persona al sitio): mientras tanto la fila no se
 * da por terminada y se vuelve a armar en cada sincronización. Es también el plazo dentro del
 * cual cuenta un regreso al sitio, para que la fila diga lo mismo se arme cuando se arme.
 */
export const PLAZO_DE_LA_SESION = 25 * UNA_HORA

/** Cuánto hacia atrás de la sesión más nueva ya anotada se vuelve a preguntar a Stripe. */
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

/**
 * Una etiqueta de la clase de dispositivo: solo las de la lista fija (la base de actividad
 * guarda lo que le manden), dicha como va en la fila. Cualquier otra cosa, sin dato.
 */
function etiqueta(valor, permitidas, comoSeDice = {}) {
  if (typeof valor !== 'string' || !permitidas.includes(valor)) return null
  return Object.hasOwn(comoSeDice, valor) ? comoSeDice[valor] : valor
}

function diaDeLaSemana(dia) {
  const [a, m, d] = dia.split('-').map(Number)
  return DIAS_DE_LA_SEMANA[new Date(Date.UTC(a, m - 1, d)).getUTCDay()]
}

function recorridoVacio(estado) {
  return {
    estado,
    eventos: null,
    clic_anotado: null,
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
  dispositivo: null,
  sistema: null,
  navegador: null,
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

/** El estado de una sesión, o 'pagada' si no lo trae (las filas anteriores a la versión 2 eran todas ventas). */
const estadoDe = (sesion) => (Object.hasOwn(RESULTADOS, sesion?.estado ?? '') ? sesion.estado : 'pagada')

/**
 * El país de facturación, que solo se anota de quien pagó. De una pantalla de pago que no
 * terminó en pago Stripe casi nunca lo tiene; si lo trae (la persona alcanzó a escribir su
 * dirección y no pagó), no se guarda: la política de privacidad dice que se guarda «si pagaste».
 */
const paisDe = (sesion) => (estadoDe(sesion) === 'pagada' ? (sesion?.pais ?? null) : null)

/**
 * El bloque «pago» de una fila con lo que dice Stripe de la sesión. Lo que depende de la base de
 * actividad (si volvió al sitio y los tiempos) queda vacío: lo llena `armarFila`.
 */
function pagoDe(sesion) {
  const { dia, hora } = relojDe(ZONA)(sesion.creada)

  return {
    clave: sesion.id.slice(-12),
    resultado: RESULTADOS[estadoDe(sesion)],
    fecha_utc: iso(sesion.creada),
    dia,
    hora,
    dia_de_la_semana: diaDeLaSemana(dia),
    importe: toMajorUnits(sesion.importe, sesion.moneda),
    moneda: sesion.moneda ? String(sesion.moneda).toUpperCase() : null,
    pais_del_pago: paisDe(sesion),
    volvio_al_sitio: null,
    segundos_hasta_pagar: null,
    segundos_hasta_volver: null,
  }
}

/**
 * Arma la fila de una llegada a la pantalla de pago.
 *
 * @param {object} datos
 * @param {{ id: string, creada: number, estado?: 'pagada' | 'vencida' | 'abierta', importe: number | null, moneda: string | null, pais: string | null, persona?: string | null }} datos.sesion
 *   La sesión de pago (como la devuelve sesionesDePago.js, o como quedó guardada en la tabla).
 * @param {Record<string, unknown>} [datos.banderas] El valor de cada flag al abrirse la pantalla de pago (historial.valoresEn).
 * @param {string[]} [datos.clavesDeFlags] Los flags que existen hoy: los que no tengan historial para esa fecha van como null.
 * @param {{ estado: 'sin-acceso' } | { estado: 'ok', persona: string | null, eventos: any[], deLaSesion: any[] }} datos.actividad
 * @param {number} [datos.ahora]
 * @returns {{ fila: object, completa: boolean, persona: string | null }}
 */
export function armarFila({ sesion, banderas = {}, clavesDeFlags = [], actividad, ahora = Date.now() }) {
  const reloj = relojDe(ZONA)
  const estado = estadoDe(sesion)
  const pagada = estado === 'pagada'
  const hayActividad = actividad?.estado === 'ok'
  const persona = (hayActividad ? actividad.persona : null) ?? sesion.persona ?? null

  const pago = pagoDe(sesion)

  // Todos los flags que existen hoy (los que no tengan dato para esa fecha, null) más los que
  // el historial conozca de entonces aunque ya no existan.
  const filaDeBanderas = {}
  for (const clave of clavesDeFlags) filaDeBanderas[clave] = clave in banderas ? banderas[clave] : null
  for (const [clave, valor] of Object.entries(banderas)) if (!(clave in filaDeBanderas)) filaDeBanderas[clave] = valor

  const base = { version: VERSION, pago, banderas: filaDeBanderas }
  const sinRecorrido = (motivo, completa) => ({
    fila: { ...base, recorrido: recorridoVacio(motivo), origen: { ...ORIGEN_VACIO }, contexto: { ...CONTEXTO_VACIO } },
    completa,
    persona,
  })

  if (!hayActividad) return sinRecorrido('sin-acceso', false)

  const dentroDelPlazo = (ms) => {
    if (typeof ms !== 'number') return null
    const transcurrido = ms - sesion.creada
    return transcurrido > 0 && transcurrido <= PLAZO_DE_LA_SESION ? Math.round(transcurrido / 1000) : null
  }

  if (pagada) {
    // Lo que se anotó con el número de esta sesión: el pago (lo anota el servicio de avisos de
    // Stripe, con la hora del cobro) y el regreso de la persona al sitio (lo anota su navegador).
    const aviso = actividad.deLaSesion.find((e) => e.tipo === 'stripe_purchase')
    const regreso = actividad.deLaSesion.find((e) => e.tipo === 'purchase')

    pago.volvio_al_sitio = Boolean(regreso)
    pago.segundos_hasta_pagar = dentroDelPlazo(aviso?.dicho)
    pago.segundos_hasta_volver = dentroDelPlazo(regreso?.recibido)
  }

  // Mientras la pantalla de pago siga abierta la persona todavía puede pagar; y una llegada
  // reciente todavía puede cambiar (falta el regreso al sitio, por ejemplo).
  const completa = estado !== 'abierta' && ahora - sesion.creada > PLAZO_DE_LA_SESION

  // Sin el identificador del navegador no se sabe cuáles eventos fueron suyos: ni lo que hizo
  // antes ni, si no pagó, si volvió al sitio.
  if (!persona) return sinRecorrido('sin-identificador', completa)

  // Todo lo que hizo, en orden. Las compras no cuentan: son el resultado, no el recorrido.
  const suyos = actividad.eventos
    .filter((e) => typeof e.momento === 'number' && !COMPRAS.has(e.tipo))
    .sort((a, b) => a.momento - b.momento || a.id - b.id)

  // El clic que abrió ESTA pantalla de pago: el último «Comprar» anotado poco antes de la hora
  // de la sesión (o hasta el margen después). El recorrido termina ahí; lo que sigue ya es
  // «después».
  const limite = sesion.creada + MARGEN_DEL_CLIC
  const desdeCuando = sesion.creada - ANTES_DEL_CLIC
  let indiceDelClic = -1
  suyos.forEach((e, i) => {
    if (e.tipo === 'buy_click' && e.momento >= desdeCuando && e.momento <= limite) indiceDelClic = i
  })
  const clic = indiceDelClic >= 0 ? suyos[indiceDelClic] : null
  // Sin ese clic anotado, el recorrido es lo que haya hasta la hora de la sesión.
  const antes = clic ? suyos.slice(0, indiceDelClic + 1) : suyos.filter((e) => e.momento <= limite)
  const despues = suyos.slice(antes.length)

  if (!pagada) {
    // Volvió sin pagar: el navegador lo anota («flake_out») la siguiente vez que abre el sitio.
    // Es de ESTA pantalla de pago el primero que haya después de su clic y antes de que la
    // persona volviera a pulsar «Comprar» (eso ya abrió otra pantalla de pago, con su propia fila).
    const siguienteClic = despues.findIndex((e) => e.tipo === 'buy_click')
    const tramo = siguienteClic >= 0 ? despues.slice(0, siguienteClic) : despues
    const vuelta = tramo.find((e) => e.tipo === 'flake_out')
    const segundos = dentroDelPlazo(vuelta?.momento)

    pago.volvio_al_sitio = segundos !== null
    pago.segundos_hasta_volver = segundos
  }

  // Con identificador pero sin un solo evento suyo anterior: eso no es «no hizo nada» (para
  // llegar a la pantalla de pago hay que pulsar «Comprar», y ese clic se anota), es que no hay
  // registros —por ejemplo, porque se borraron a petición de la persona—. El recorrido queda sin
  // dato, no en ceros, para que al estudiarlas no cuente como alguien que llegó sin hacer nada.
  if (antes.length === 0) return sinRecorrido('sin-eventos', completa)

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

  const primera = antes[0]
  const visitas = antes.filter((e) => Object.hasOwn(VISITAS, e.tipo))
  const ultimaLlegada = visitas[visitas.length - 1] ?? null
  // La ventana de compra que tenía abierta al pulsar «Comprar»: la última que se abrió antes de
  // ese clic. Se mide contra el clic (y no contra la hora de la sesión) porque los dos los anotó
  // el mismo navegador.
  const ventana = clic ? ([...antes].reverse().find((e) => e.tipo === 'sell_pop') ?? null) : null
  const segundosAntes = (e) => Math.max(0, Math.round((sesion.creada - e.momento) / 1000))
  const comprasAnteriores = new Set(
    actividad.eventos
      .filter((e) => COMPRAS.has(e.tipo) && e.sesion && e.sesion !== sesion.id && typeof e.momento === 'number' && e.momento < sesion.creada)
      .map((e) => e.sesion)
  )

  const recorrido = {
    estado: 'conocido',
    eventos: antes.length,
    // Si se encontró el clic de ESTA pantalla de pago. Cuando no, el recorrido es lo que se sabe
    // de ese navegador hasta entonces: puede faltarle lo último que hizo.
    clic_anotado: Boolean(clic),
    veces,
    primera_actividad_utc: iso(primera.momento),
    minutos_desde_la_primera_actividad: Math.max(0, Math.round((sesion.creada - primera.momento) / UN_MINUTO)),
    minutos_desde_la_ultima_llegada: ultimaLlegada ? Math.max(0, Math.round((sesion.creada - ultimaLlegada.momento) / UN_MINUTO)) : null,
    segundos_de_la_ventana_al_clic: ventana ? Math.max(0, Math.round((clic.momento - ventana.momento) / 1000)) : null,
    dias_con_actividad: new Set(antes.map((e) => reloj(e.momento).dia)).size,
    compras_anteriores: comprasAnteriores.size,
    // El camino, paso por paso y en orden (del más viejo al más nuevo): qué hizo y cuántos
    // segundos faltaban para que se abriera la pantalla de pago. Solo el tipo de evento y el tiempo.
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

  // Cómo estaba la persona al pulsar «Comprar»: lo que dice ese clic. Si no quedó anotado, lo
  // último que hizo, pero solo si fue poco antes: lo de una visita de días atrás (otra hora,
  // quizá otro idioma u otra búsqueda) no describe a quien llegó a esta pantalla de pago, y
  // entonces el contexto va vacío.
  const ultimo = antes[antes.length - 1]
  const referencia = clic ?? (ultimo.momento >= desdeCuando ? ultimo : null)
  const contexto = {
    idioma: texto(referencia?.idioma, 12),
    pais: texto(referencia?.pais, 2),
    lada: lada(referencia?.lada),
    metodo_de_busqueda: texto(referencia?.metodo, 30),
    pais_por_ip: texto(referencia?.paisPorIp, 2),
    uso_gps: antes.some((e) => e.conGps),
    zona_horaria: texto(referencia?.zona, 60),
    hora_local: texto(referencia?.horaLocal, 5),
    dispositivo: etiqueta(referencia?.dispositivo, TIPOS_DE_DISPOSITIVO, DISPOSITIVOS),
    sistema: etiqueta(referencia?.sistema, SISTEMAS, OTRO_SISTEMA),
    navegador: etiqueta(referencia?.navegador, NAVEGADORES, OTRO_NAVEGADOR),
  }

  return { fila: { ...base, recorrido, origen, contexto }, completa, persona }
}

/**
 * Una fila guardada con el formato anterior (versión 1: solo ventas, con el bloque «venta»),
 * puesta en el formato de hoy sin volver a leer nada: lo que traía se conserva y lo nuevo va
 * vacío. La sincronización la rearma entera en cuanto puede leer la base de actividad.
 */
export function filaAlDia(fila) {
  if (!fila || typeof fila !== 'object' || fila.pago) return fila

  const { venta, version, ...resto } = fila
  const { clave = null, ...loDemas } = venta ?? {}

  return {
    version: VERSION,
    pago: { clave, resultado: RESULTADOS.pagada, ...loDemas },
    ...resto,
    // De una fila del formato anterior no se sabe si su recorrido terminaba en el clic de esa venta.
    recorrido: { clic_anotado: null, ...resto.recorrido },
    contexto: { ...CONTEXTO_VACIO, ...resto.contexto },
  }
}

/**
 * Una fila ya armada, con lo que dice Stripe AHORA de su sesión (cómo terminó, cuánto, desde
 * qué país) y sin tocar lo demás. Es para cuando no se puede leer la base de actividad: rearmar
 * la fila borraría el recorrido que ya tuviera.
 *
 * Si cambió cómo terminó (seguía abierta y ya pagó, o venció), lo que la fila decía sobre el
 * regreso al sitio ya no vale —no significa lo mismo volver después de pagar que volver sin
 * pagar— y queda vacío hasta que se pueda rearmar.
 */
function conLoDeStripe(fila, sesion) {
  const anterior = fila?.pago ?? {}
  const pago = pagoDe(sesion)

  if (anterior.resultado === pago.resultado) {
    pago.volvio_al_sitio = anterior.volvio_al_sitio ?? null
    pago.segundos_hasta_pagar = anterior.segundos_hasta_pagar ?? null
    pago.segundos_hasta_volver = anterior.segundos_hasta_volver ?? null
  }

  return { ...fila, version: VERSION, pago }
}

/**
 * La sincronización: trae de Stripe las sesiones de pago que faltan, arma su fila y la guarda;
 * pone al día las que cambiaron (seguían abiertas y ya pagaron o vencieron); y vuelve a armar
 * las que quedaron sin terminar (la base de actividad no se pudo leer, la llegada era muy
 * reciente o cambió el formato de la fila).
 *
 * El resultado se guarda un minuto: recargar la página no le pregunta a Stripe cada vez. Dos
 * cargas a la vez comparten una sola corrida.
 *
 * @param {object} piezas
 * @param {(opciones: { desde: number | null, hasta: number | null }) => Promise<{ estado: 'sin-llave' | 'error' } | { estado: 'ok', sesiones: any[], incompleto: boolean, faltaHasta?: number | null }>} piezas.leerSesiones
 * @param {{ resumen: () => any[], guardar: (llegada: any) => void, fila: (sesion: string) => any }} piezas.almacen
 * @param {{ ponerAlDia: () => number, valoresEn: (ms: number) => Record<string, unknown> }} piezas.historial
 * @param {(sesiones: { id: string, persona: string | null }[]) => any} piezas.leerActividad
 * @param {() => string[]} piezas.clavesDeFlags
 * @param {() => number} [piezas.ahora]
 * @param {number} [piezas.vigenciaMs]
 */
export function crearSincronizadorDeVentas({ leerSesiones, almacen, historial, leerActividad, clavesDeFlags, ahora = () => Date.now(), vigenciaMs = UN_MINUTO }) {
  let ultimo = null
  let enCurso = null
  // Lo que Stripe no alcanzó a entregar en una pasada (entrega de la más nueva a la más vieja,
  // con tope): el periodo que falta leer. La siguiente pasada sigue por ahí.
  let pendiente = null

  function anotarLoQueFalta(desde, hasta) {
    if (!Number.isFinite(hasta)) return
    if (!pendiente) pendiente = { desde, hasta }
    else pendiente = { desde: pendiente.desde === null || desde === null ? null : Math.min(pendiente.desde, desde), hasta: Math.max(pendiente.hasta, hasta) }
  }

  /** Lee de Stripe lo nuevo y, si en la pasada anterior quedó algo sin leer, sigue con eso. */
  async function leerDeStripe(desde) {
    const principal = await leerSesiones({ desde, hasta: null })
    if (principal.estado !== 'ok') return { estado: principal.estado, sesiones: [] }

    const sesiones = [...principal.sesiones]
    const porRetomar = pendiente
    pendiente = null

    if (principal.incompleto) anotarLoQueFalta(desde, principal.faltaHasta)

    if (porRetomar) {
      const resto = await leerSesiones({ desde: porRetomar.desde, hasta: porRetomar.hasta })

      if (resto.estado === 'ok') {
        sesiones.push(...resto.sesiones)
        if (resto.incompleto) anotarLoQueFalta(porRetomar.desde, resto.faltaHasta)
      } else {
        anotarLoQueFalta(porRetomar.desde, porRetomar.hasta)
      }
    }

    return { estado: 'ok', sesiones, incompleto: principal.incompleto || pendiente !== null }
  }

  async function correr() {
    // El historial primero: un flag que cambió sin pasar por el panel tiene que quedar anotado
    // antes de preguntar cuánto valía.
    try {
      historial.ponerAlDia()
    } catch (e) {
      console.error(`[ventas] No se pudo poner al día el historial de flags: ${e?.message ?? e}`)
    }

    const guardadas = almacen.resumen()
    const porSesion = new Map(guardadas.map((g) => [g.sesion, g]))

    // Desde cuándo preguntar. La primera vez, y cuando hay filas de un formato anterior (la
    // versión 1 solo anotaba las pagadas), todo el historial. Después, desde una semana antes de
    // la más nueva ya anotada, y nunca después de la más vieja que siga abierta: esa hay que
    // volver a mirarla hasta saber cómo terminó.
    let desde = null
    if (guardadas.length > 0 && guardadas.every((g) => g.version === VERSION)) {
      desde = guardadas.reduce((maximo, g) => Math.max(maximo, g.creada), 0) - MARGEN_HACIA_ATRAS
      for (const g of guardadas) if (estadoDe(g) === 'abierta') desde = Math.min(desde, g.creada - UN_MINUTO)
    }

    const stripe = await leerDeStripe(desde)

    // Una fila de un formato anterior solo se rearma en una pasada en la que Stripe respondió. Es
    // su versión vieja la que hace que se pida todo el historial (arriba): si se pusiera al día
    // sin haberlo leído, las llegadas sin pago de antes ya no se pedirían nunca. Mientras tanto
    // la página la muestra convertida al vuelo (filaAlDia).
    const porArmar = new Map()
    for (const g of guardadas) {
      if (g.completa && g.version === VERSION) continue
      if (g.version !== VERSION && stripe.estado !== 'ok') continue
      porArmar.set(g.sesion, { id: g.sesion, creada: g.creada, estado: estadoDe(g), importe: g.importe, moneda: g.moneda, pais: g.pais, persona: g.persona })
    }

    let nuevas = 0
    const vistas = new Set()
    for (const leida of stripe.sesiones) {
      if (vistas.has(leida.id)) continue
      vistas.add(leida.id)

      // El país de facturación solo se anota de quien pagó (ver paisDe).
      const sesion = { ...leida, pais: paisDe(leida) }
      const guardada = porSesion.get(sesion.id)
      if (!guardada) {
        porArmar.set(sesion.id, sesion)
        nuevas += 1
        continue
      }

      // Ya anotada: solo importa si Stripe dice ahora otra cosa (seguía abierta y ya pagó o
      // venció). El identificador de la persona NO se vuelve a tomar de Stripe: si se vació para
      // atender una solicitud de borrado, vacío se queda.
      const cambio = estadoDe(guardada) !== estadoDe(sesion) || guardada.importe !== sesion.importe || guardada.moneda !== sesion.moneda || guardada.pais !== sesion.pais
      if (cambio) porArmar.set(sesion.id, { ...sesion, persona: guardada.persona })
    }

    let actividad = null

    if (porArmar.size > 0) {
      const lista = [...porArmar.values()].sort((a, b) => a.creada - b.creada)
      const lectura = leerActividad(lista.map(({ id, persona }) => ({ id, persona: persona ?? null })))
      const claves = clavesDeFlags()
      const momento = ahora()

      actividad = lectura.estado

      for (const sesion of lista) {
        const columnas = { sesion: sesion.id, creada: sesion.creada, estado: estadoDe(sesion), importe: sesion.importe ?? null, moneda: sesion.moneda ?? null, pais: paisDe(sesion) }
        const guardada = porSesion.get(sesion.id)

        // Sin la base de actividad, una fila que ya estaba guardada no se rearma: puede tener su
        // recorrido de una lectura anterior, y rearmarla ahora lo borraría. Lo que sí se pone al
        // día es lo que no depende de esa base: el formato de la fila y lo que dice Stripe. Queda
        // sin terminar, y se rearma en la primera sincronización que pueda leer la actividad.
        //
        // La excepción es la fila guardada SIN el identificador de la persona. Ahí no hay
        // recorrido que cuidar (el recorrido solo se conoce por ese identificador) y sí puede
        // haber uno que ya no debe estar: para atender una solicitud de borrado se vacía el
        // identificador y se marca la fila sin terminar (COOKIES.md). Esa se rearma siempre:
        // sin acceso queda sin recorrido desde ya, sin esperar a que la base vuelva a leerse.
        if (lectura.estado !== 'ok' && guardada?.persona) {
          const cambio = guardada.version !== VERSION || estadoDe(guardada) !== columnas.estado || guardada.importe !== columnas.importe || guardada.moneda !== columnas.moneda || guardada.pais !== columnas.pais
          if (!cambio) continue

          const anterior = almacen.fila(sesion.id)
          if (anterior) {
            almacen.guardar({ ...columnas, persona: guardada.persona ?? null, fila: conLoDeStripe(filaAlDia(anterior), sesion), completa: false, version: VERSION })
            continue
          }
          // La fila guardada no se pudo leer: no hay nada que conservar, se arma de nuevo.
        }

        const suya = lectura.estado === 'ok' ? { estado: 'ok', ...lectura.porSesion.get(sesion.id) } : { estado: 'sin-acceso' }
        const { fila, completa, persona } = armarFila({
          sesion,
          banderas: historial.valoresEn(sesion.creada),
          clavesDeFlags: claves,
          actividad: suya,
          ahora: momento,
        })

        almacen.guardar({ ...columnas, persona, fila, completa, version: VERSION })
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
 * Lo que pinta /admin/ventas y lo que llevan las descargas: cada fila guardada con los textos ya
 * armados (la fecha, el importe con su símbolo, el nombre del país), en el orden en que llegan.
 *
 * Aquí se agregan a cada fila dos datos que no salen de su propia sesión sino de las demás del
 * mismo navegador, y que por eso no se guardan (cambian cuando llega otra): cuántas veces había
 * llegado ya a la pantalla de pago sin pagar, y si después compró. Se calculan con `todas`, que
 * tiene que traer TODAS las llegadas anotadas aunque `guardadas` sea solo una parte.
 *
 * Y aquí se quedan el identificador de la persona y el número completo de la sesión: lo que
 * devuelve se puede mandar al navegador tal cual.
 *
 * @param {{ creada: number, persona: string | null, importe: number | null, moneda: string | null, fila: any, completa: boolean }[]} guardadas
 * @param {(importe: number | null, moneda: string | null) => string | null} formatearImporte
 * @param {{ creada: number, persona: string | null, estado?: string }[]} [todas]
 */
export function armarVistaDeVentas(guardadas, formatearImporte, todas = guardadas) {
  const porPersona = new Map()
  for (const llegada of todas) {
    if (!llegada.persona) continue
    if (!porPersona.has(llegada.persona)) porPersona.set(llegada.persona, [])
    porPersona.get(llegada.persona).push({ creada: llegada.creada, pagada: estadoDe(llegada) === 'pagada' })
  }

  return guardadas.map(({ fila: guardada, completa, importe, moneda, persona, creada }) => {
    const fila = filaAlDia(guardada)
    const suyas = persona ? (porPersona.get(persona) ?? []) : null
    const pago = {
      ...fila.pago,
      intentos_anteriores: suyas ? suyas.filter((otra) => !otra.pagada && otra.creada < creada).length : null,
      compro_despues: suyas ? suyas.some((otra) => otra.pagada && otra.creada > creada) : null,
    }

    return {
      fila: { ...fila, pago },
      completa,
      textos: {
        cuando: pago.dia ? `${pago.dia_de_la_semana} ${fechaLarga(pago.dia)}, ${pago.hora}` : null,
        importe: formatearImporte(importe, moneda),
        pais: nombreDePais(pago.pais_del_pago),
        paisDelVisitante: nombreDePais(fila.contexto?.pais),
        paisPorIp: nombreDePais(fila.contexto?.pais_por_ip),
        primeraActividad: fechaParaLeer(fila.recorrido?.primera_actividad_utc),
      },
    }
  })
}

/**
 * Cuántas llegadas hay anotadas de cada clase, para las cifras de la página: todas, las que
 * pagaron, las que se cerraron sin pago y las que siguen con la pantalla de pago abierta.
 *
 * @param {{ estado?: string }[]} guardadas
 */
export function totalesDe(guardadas) {
  const cuantas = (estado) => guardadas.filter((llegada) => estadoDe(llegada) === estado).length

  return { llegadas: guardadas.length, pagadas: cuantas('pagada'), sinPagar: cuantas('vencida'), abiertas: cuantas('abierta') }
}
