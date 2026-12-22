import assert from 'node:assert/strict'
import { test } from 'node:test'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { formatearImporte } from '../currency.js'
import { leerSesionesPagadas } from './sesionesDePago.js'
import {
  MARGEN_DEL_CLIC,
  MARGEN_HACIA_ATRAS,
  PASOS_DEL_CAMINO,
  PLAZO_DE_LA_SESION,
  TIPOS_DE_EVENTO,
  VERSION,
  armarFila,
  armarVistaDeVentas,
  crearSincronizadorDeVentas,
  fechaParaLeer,
} from './ventas.js'
import { crearAlmacenDeVentas } from './ventasGuardadas.js'

const ms = (texto) => Date.parse(`${texto}Z`)
const MINUTO = 60 * 1000
const HORA = 60 * MINUTO
const DIA = 24 * HORA

// La pantalla de pago se abrió el martes 22 de diciembre a las 04:05:06 UTC: lunes 21, 22:05 en el centro de México.
const CREADA = ms('2026-12-22T04:05:06')
const SESION = { id: 'cs_live_a1B2c3D4e5F6g7H8i9J0kLmN', creada: CREADA, importe: 10000, moneda: 'mxn', pais: 'MX', persona: 'GA1.1.111.222' }

let siguiente = 1
/** Un evento como lo entrega actividad.js. */
function ev(tipo, momento, extra = {}) {
  const cuando = typeof momento === 'string' ? ms(momento) : momento
  return {
    id: siguiente++,
    tipo,
    momento: cuando,
    dicho: cuando,
    recibido: cuando,
    persona: 'GA1.1.111.222',
    sesion: null,
    idioma: 'es',
    pais: 'MX',
    lada: '+52',
    metodo: 'none',
    paisPorIp: null,
    conGps: false,
    utmSource: null,
    utmMedium: null,
    utmCampaign: null,
    utmTerm: null,
    utmContent: null,
    conGclid: false,
    conFbclid: false,
    zona: 'America/Mexico_City',
    horaLocal: null,
    ...extra,
  }
}

const actividadDe = (eventos, deLaSesion = [], persona = 'GA1.1.111.222') => ({ estado: 'ok', persona, eventos, deLaSesion })

test('armarFila: la venta, las banderas, el recorrido antes de comprar, el origen y el contexto', () => {
  const eventos = [
    // Ayer: llegó por un anuncio, buscó y se fue.
    ev('ad_visit', '2026-12-21T02:00:00', { utmSource: 'google', utmMedium: 'cpc', utmCampaign: 'geoservices-mx', utmTerm: 'simulador de rastreo', conGclid: true }),
    ev('phone_search', '2026-12-21T02:01:00', { metodo: 'phone' }),
    ev('map_wait', '2026-12-21T02:01:30'),
    ev('sell_pop', '2026-12-21T02:01:31'),
    ev('page_close', '2026-12-21T02:03:00'),
    // Hoy: volvió directo, buscó dos veces, vio la ventana y pulsó Comprar.
    ev('organic_visit', '2026-12-22T04:00:00'),
    ev('phone_search', '2026-12-22T04:01:00', { metodo: 'phone' }),
    ev('phone_search', '2026-12-22T04:02:00', { metodo: 'phone', conGps: true }),
    ev('map_wait', '2026-12-22T04:03:00'),
    ev('map_interaction', '2026-12-22T04:03:10'),
    ev('zoom_in', '2026-12-22T04:03:12'),
    ev('sell_pop', '2026-12-22T04:04:00'),
    ev('buy_click', '2026-12-22T04:05:04', { idioma: 'en', pais: 'US', lada: '+1', metodo: 'phone', paisPorIp: 'MX', horaLocal: '22:05' }),
    // Después de pulsar Comprar: ya no es parte del recorrido.
    ev('page_close', '2026-12-22T04:09:00'),
    ev('purchase', '2026-12-22T04:10:00', { sesion: SESION.id }),
    ev('phone_search', '2026-12-23T10:00:00'),
  ]
  const deLaSesion = [
    ev('stripe_purchase', '2026-12-22T04:08:36', { sesion: SESION.id }),
    ev('purchase', '2026-12-22T04:10:00', { sesion: SESION.id }),
  ]

  const { fila, completa, persona } = armarFila({
    sesion: SESION,
    banderas: { sell: true, 'price-level': 100, 'price-test': '' },
    clavesDeFlags: ['safe-mode', 'sell', 'price-level', 'price-test'],
    actividad: actividadDe(eventos, deLaSesion),
    ahora: CREADA + 2 * DIA,
  })

  assert.equal(completa, true)
  assert.equal(persona, 'GA1.1.111.222')
  assert.deepEqual(fila, {
    version: VERSION,
    venta: {
      clave: 'g7H8i9J0kLmN',
      fecha_utc: '2026-12-22T04:05:06Z',
      dia: '2026-12-21',
      hora: '22:05',
      dia_de_la_semana: 'lunes',
      importe: 100,
      moneda: 'MXN',
      pais_del_pago: 'MX',
      volvio_al_sitio: true,
      segundos_hasta_pagar: 210,
      segundos_hasta_volver: 294,
    },
    banderas: { 'safe-mode': null, sell: true, 'price-level': 100, 'price-test': '' },
    recorrido: {
      estado: 'conocido',
      eventos: 13,
      veces: {
        ad_visit: 1,
        organic_visit: 1,
        phone_search: 3,
        map_wait: 2,
        map_interaction: 1,
        zoom_in: 1,
        zoom_out: 0,
        sell_pop: 2,
        buy_click: 1,
        flake_out: 0,
        page_refresh: 0,
        page_close: 1,
        lada_change: 0,
        language_change: 0,
      },
      primera_actividad_utc: '2026-12-21T02:00:00Z',
      minutos_desde_la_primera_actividad: 26 * 60 + 5,
      // La última llegada fue la de hoy a las 04:00:00; la ventana se abrió 04:04:00 y el clic fue 04:05:04.
      minutos_desde_la_ultima_llegada: 5,
      segundos_de_la_ventana_al_clic: 64,
      dias_con_actividad: 2,
      compras_anteriores: 0,
      camino: [
        { tipo: 'ad_visit', segundos_antes: 93906 },
        { tipo: 'phone_search', segundos_antes: 93846 },
        { tipo: 'map_wait', segundos_antes: 93816 },
        { tipo: 'sell_pop', segundos_antes: 93815 },
        { tipo: 'page_close', segundos_antes: 93726 },
        { tipo: 'organic_visit', segundos_antes: 306 },
        { tipo: 'phone_search', segundos_antes: 246 },
        { tipo: 'phone_search', segundos_antes: 186 },
        { tipo: 'map_wait', segundos_antes: 126 },
        { tipo: 'map_interaction', segundos_antes: 116 },
        { tipo: 'zoom_in', segundos_antes: 114 },
        { tipo: 'sell_pop', segundos_antes: 66 },
        { tipo: 'buy_click', segundos_antes: 2 },
      ],
    },
    origen: {
      primera_visita: 'anuncio',
      primera_utm_source: 'google',
      primera_utm_medium: 'cpc',
      primera_utm_campaign: 'geoservices-mx',
      primera_utm_term: 'simulador de rastreo',
      primera_utm_content: null,
      ultima_visita: 'sin anuncio',
      ultima_utm_source: null,
      ultima_utm_medium: null,
      ultima_utm_campaign: null,
      ultima_utm_term: null,
      ultima_utm_content: null,
      con_gclid: true,
      con_fbclid: false,
    },
    contexto: {
      idioma: 'en',
      pais: 'US',
      lada: 1,
      metodo_de_busqueda: 'phone',
      pais_por_ip: 'MX',
      uso_gps: true,
      zona_horaria: 'America/Mexico_City',
      hora_local: '22:05',
    },
  })
  assert.deepEqual(Object.keys(fila.recorrido.veces), TIPOS_DE_EVENTO)
})

test('armarFila: en la fila no va ningún identificador (ni el de Analytics ni el número completo de la sesión)', () => {
  const { fila } = armarFila({ sesion: SESION, actividad: actividadDe([ev('buy_click', CREADA - 1000)]), ahora: CREADA })
  const volcado = JSON.stringify(fila)

  assert.equal(volcado.includes('GA1.1.111.222'), false)
  assert.equal(volcado.includes(SESION.id), false)
  assert.equal(fila.venta.clave.length, 12)
})

test('armarFila: el clic en Comprar anotado hasta dos minutos después de la hora de la sesión sí cuenta; lo posterior no', () => {
  const { fila } = armarFila({
    sesion: SESION,
    actividad: actividadDe([
      ev('buy_click', CREADA + MARGEN_DEL_CLIC),
      ev('page_close', CREADA + MARGEN_DEL_CLIC + 1),
      ev('map_wait', null),
    ]),
    ahora: CREADA,
  })

  assert.equal(fila.recorrido.eventos, 1)
  assert.equal(fila.recorrido.veces.buy_click, 1)
  assert.equal(fila.recorrido.veces.page_close, 0)
  assert.equal(fila.recorrido.minutos_desde_la_primera_actividad, 0, 'nunca negativo')
  assert.deepEqual(fila.recorrido.camino, [{ tipo: 'buy_click', segundos_antes: 0 }], 'nunca negativo')
})

test('armarFila: el camino va en orden aunque la base lo entregue revuelto, y solo lleva tipo y tiempo', () => {
  const { fila } = armarFila({
    sesion: SESION,
    actividad: actividadDe([
      ev('buy_click', CREADA - 2000),
      ev('organic_visit', CREADA - 60_000, { utmSource: 'no-va', pais: 'MX' }),
      ev('sell_pop', CREADA - 10_000),
    ]),
    ahora: CREADA,
  })

  assert.deepEqual(fila.recorrido.camino, [
    { tipo: 'organic_visit', segundos_antes: 60 },
    { tipo: 'sell_pop', segundos_antes: 10 },
    { tipo: 'buy_click', segundos_antes: 2 },
  ])
  assert.equal(fila.recorrido.minutos_desde_la_ultima_llegada, 1)
  assert.equal(fila.recorrido.segundos_de_la_ventana_al_clic, 8)
})

test('armarFila: el camino guarda como mucho los últimos pasos; los conteos sí cuentan todo', () => {
  const muchos = Array.from({ length: PASOS_DEL_CAMINO + 50 }, (_, i) => ev('map_interaction', CREADA - (PASOS_DEL_CAMINO + 60 - i) * 1000))
  const { fila } = armarFila({ sesion: SESION, actividad: actividadDe([ev('organic_visit', CREADA - DIA), ...muchos, ev('buy_click', CREADA - 1000)]), ahora: CREADA })

  assert.equal(fila.recorrido.eventos, PASOS_DEL_CAMINO + 52)
  assert.equal(fila.recorrido.veces.map_interaction, PASOS_DEL_CAMINO + 50)
  assert.equal(fila.recorrido.camino.length, PASOS_DEL_CAMINO)
  assert.deepEqual(fila.recorrido.camino.at(-1), { tipo: 'buy_click', segundos_antes: 1 })
  assert.equal(fila.recorrido.camino[0].tipo, 'map_interaction', 'se quedan los más nuevos: la llegada de ayer ya no cabe')
  // La llegada sigue contando para lo demás aunque no quepa en el camino.
  assert.equal(fila.recorrido.minutos_desde_la_ultima_llegada, 24 * 60)
  assert.equal(fila.origen.ultima_visita, 'sin anuncio')
})

test('armarFila: los dos tiempos de la visita quedan vacíos cuando falta con qué medirlos', () => {
  const de = (eventos) => armarFila({ sesion: SESION, actividad: actividadDe(eventos), ahora: CREADA }).fila.recorrido

  // Sin ninguna llegada anotada y sin ventana de compra.
  const sinNada = de([ev('buy_click', CREADA - 1000)])
  assert.equal(sinNada.minutos_desde_la_ultima_llegada, null)
  assert.equal(sinNada.segundos_de_la_ventana_al_clic, null)

  // Con ventana pero sin el clic anotado: no hay contra qué medir.
  assert.equal(de([ev('sell_pop', CREADA - 5000)]).segundos_de_la_ventana_al_clic, null)

  // Una ventana que se abrió DESPUÉS del clic no es la de esta compra: vale la anterior.
  const dosVentanas = de([ev('sell_pop', CREADA - 30_000), ev('buy_click', CREADA - 10_000), ev('sell_pop', CREADA - 4000)])
  assert.equal(dosVentanas.segundos_de_la_ventana_al_clic, 20)

  // Varias visitas y varios clics: cuenta la última llegada y el último clic.
  const variasVisitas = de([
    ev('ad_visit', CREADA - 3 * DIA),
    ev('sell_pop', CREADA - 3 * DIA + 60_000),
    ev('buy_click', CREADA - 3 * DIA + 70_000),
    ev('flake_out', CREADA - 3 * DIA + 120_000),
    ev('organic_visit', CREADA - 10 * MINUTO),
    ev('sell_pop', CREADA - 45_000),
    ev('buy_click', CREADA - 3000),
  ])
  assert.equal(variasVisitas.minutos_desde_la_ultima_llegada, 10)
  assert.equal(variasVisitas.segundos_de_la_ventana_al_clic, 42)
})

test('armarFila: un tipo de evento con nombre de algo heredado («constructor», «toString») no confunde a nadie', () => {
  const { fila } = armarFila({
    sesion: SESION,
    actividad: actividadDe([
      ev('constructor', CREADA - 5000),
      ev('constructor', CREADA - 4000),
      ev('toString', CREADA - 3000),
      ev('__proto__', CREADA - 2500),
      ev('hasOwnProperty', CREADA - 2000),
      ev('buy_click', CREADA - 1000),
    ]),
    ahora: CREADA,
  })

  // «constructor» es un nombre válido de columna: se cuenta como cualquier tipo nuevo. Los otros tres no lo son.
  assert.equal(fila.recorrido.veces.constructor, 2)
  assert.equal(fila.recorrido.veces.otros, 3)
  assert.equal(Object.hasOwn(fila.recorrido.veces, 'toString'), false)
  assert.equal(Object.hasOwn(fila.recorrido.veces, 'hasOwnProperty'), false)
  assert.equal(Object.getPrototypeOf(fila.recorrido.veces), Object.prototype)
  // Ninguno cuenta como llegada al sitio.
  assert.equal(fila.origen.primera_visita, null)
  assert.equal(fila.recorrido.minutos_desde_la_ultima_llegada, null)
  assert.deepEqual(
    fila.recorrido.camino.map((paso) => paso.tipo),
    ['constructor', 'constructor', 'otros', 'otros', 'otros', 'buy_click']
  )
  // Y la fila sobrevive a guardarse y leerse de nuevo tal cual.
  assert.deepEqual(JSON.parse(JSON.stringify(fila)), fila)
})

test('armarFila: las compras no cuentan como actividad; las de otras sesiones anteriores son compras anteriores', () => {
  const { fila } = armarFila({
    sesion: SESION,
    actividad: actividadDe([
      ev('phone_search', '2026-11-01T00:00:00'),
      ev('stripe_purchase', '2026-11-01T00:10:00', { sesion: 'cs_live_vieja' }),
      ev('purchase', '2026-11-01T00:11:00', { sesion: 'cs_live_vieja' }),
      ev('stripe_purchase', '2026-11-05T00:10:00', { sesion: 'cs_live_otra' }),
      ev('buy_click', CREADA - 5000),
      ev('stripe_purchase', CREADA + 60_000, { sesion: SESION.id }),
      ev('stripe_purchase', CREADA + 3 * DIA, { sesion: 'cs_live_posterior' }),
    ]),
    ahora: CREADA,
  })

  assert.equal(fila.recorrido.eventos, 2)
  assert.equal(fila.recorrido.compras_anteriores, 2)
  assert.equal('purchase' in fila.recorrido.veces, false)
})

test('armarFila: sin acceso a la base de actividad el recorrido queda pendiente y la fila no está completa', () => {
  const { fila, completa, persona } = armarFila({
    sesion: SESION,
    banderas: { sell: true },
    clavesDeFlags: ['sell'],
    actividad: { estado: 'sin-acceso' },
    ahora: CREADA + 30 * DIA,
  })

  assert.equal(completa, false)
  assert.equal(persona, 'GA1.1.111.222')
  assert.equal(fila.recorrido.estado, 'sin-acceso')
  assert.equal(fila.recorrido.veces, null)
  assert.equal(fila.recorrido.camino, null)
  assert.equal(fila.recorrido.minutos_desde_la_ultima_llegada, null)
  assert.equal(fila.venta.volvio_al_sitio, null)
  assert.equal(fila.origen.con_gclid, null)
  assert.equal(fila.contexto.uso_gps, null)
  assert.deepEqual(fila.banderas, { sell: true })
  assert.equal(fila.venta.importe, 100)
})

test('armarFila: sin identificador de Analytics no hay recorrido, pero sí se sabe si volvió y cuánto tardó en pagar', () => {
  const sesion = { ...SESION, persona: null }
  const { fila, completa, persona } = armarFila({
    sesion,
    actividad: actividadDe([], [ev('stripe_purchase', CREADA + 90_000, { sesion: sesion.id, persona: null })], null),
    ahora: CREADA + 2 * DIA,
  })

  assert.equal(completa, true)
  assert.equal(persona, null)
  assert.equal(fila.recorrido.estado, 'sin-identificador')
  assert.equal(fila.recorrido.eventos, null)
  assert.equal(fila.recorrido.camino, null)
  assert.equal(fila.venta.volvio_al_sitio, false)
  assert.equal(fila.venta.segundos_hasta_pagar, 90)
  assert.equal(fila.venta.segundos_hasta_volver, null)
})

test('armarFila: con identificador pero sin ningún evento anterior, el recorrido queda sin dato y no en ceros', () => {
  const { fila, completa, persona } = armarFila({
    sesion: SESION,
    banderas: { sell: true },
    clavesDeFlags: ['sell'],
    // Lo único que hay de esa persona es posterior a la compra.
    actividad: actividadDe([ev('page_close', CREADA + HORA), ev('purchase', CREADA + 5 * MINUTO, { sesion: SESION.id })], [ev('purchase', CREADA + 5 * MINUTO, { sesion: SESION.id })]),
    ahora: CREADA + 2 * DIA,
  })

  assert.equal(fila.recorrido.estado, 'sin-eventos')
  assert.equal(fila.recorrido.eventos, null)
  assert.equal(fila.recorrido.veces, null)
  assert.equal(fila.recorrido.camino, null)
  assert.equal(fila.recorrido.compras_anteriores, null)
  assert.equal(fila.origen.primera_visita, null)
  assert.equal(fila.contexto.idioma, null)
  // Lo de la venta sí se sabe, y la fila ya no tiene por qué cambiar.
  assert.equal(fila.venta.volvio_al_sitio, true)
  assert.equal(fila.venta.segundos_hasta_volver, 300)
  assert.deepEqual(fila.banderas, { sell: true })
  assert.equal(completa, true)
  assert.equal(persona, 'GA1.1.111.222')
})

test('armarFila: usa la persona que encontró la base de actividad cuando la sesión no la trae', () => {
  const { fila, persona } = armarFila({
    sesion: { ...SESION, persona: null },
    actividad: actividadDe([ev('buy_click', CREADA - 1000)], [], 'GA1.1.de.la.base'),
    ahora: CREADA,
  })

  assert.equal(persona, 'GA1.1.de.la.base')
  assert.equal(fila.recorrido.estado, 'conocido')
})

test('armarFila: los tiempos solo valen dentro de la vida de la sesión (una compra importada trae la misma hora y no cuenta)', () => {
  const caso = (dicho, recibido) =>
    armarFila({
      sesion: SESION,
      actividad: actividadDe([], [ev('stripe_purchase', dicho, { dicho, recibido, sesion: SESION.id }), ev('purchase', recibido, { dicho, recibido, sesion: SESION.id })]),
      ahora: CREADA,
    }).fila.venta

  // Importada meses después con la hora de la sesión: no se sabe cuánto tardó.
  const importada = caso(CREADA, CREADA + 60 * DIA)
  assert.deepEqual([importada.segundos_hasta_pagar, importada.segundos_hasta_volver], [null, null])
  assert.equal(importada.volvio_al_sitio, true)

  assert.equal(caso(CREADA + PLAZO_DE_LA_SESION, CREADA + 1000).segundos_hasta_pagar, 25 * 3600)
  assert.equal(caso(CREADA + PLAZO_DE_LA_SESION + 1, CREADA + 1000).segundos_hasta_pagar, null)
  assert.equal(caso(CREADA - 5000, CREADA + 1000).segundos_hasta_pagar, null)
  assert.equal(caso(CREADA + 1000, CREADA + 61_400).segundos_hasta_volver, 61)
})

test('armarFila: una venta de menos de 25 horas todavía puede cambiar', () => {
  const armar = (ahora) => armarFila({ sesion: SESION, actividad: actividadDe([]), ahora }).completa

  assert.equal(armar(CREADA + 1000), false)
  assert.equal(armar(CREADA + PLAZO_DE_LA_SESION), false)
  assert.equal(armar(CREADA + PLAZO_DE_LA_SESION + 1), true)
})

test('armarFila: tipos de evento nuevos se agregan con su nombre; un nombre raro va a «otros»', () => {
  const { fila } = armarFila({
    sesion: SESION,
    actividad: actividadDe([
      ev('share_click', CREADA - 4000),
      ev('share_click', CREADA - 3000),
      ev('=cmd|calc', CREADA - 2000),
      ev('Con Espacios', CREADA - 1000),
    ]),
    ahora: CREADA,
  })

  assert.equal(fila.recorrido.veces.share_click, 2)
  assert.equal(fila.recorrido.veces.otros, 2)
  assert.equal(fila.recorrido.eventos, 4)
  assert.deepEqual(Object.keys(fila.recorrido.veces).slice(TIPOS_DE_EVENTO.length), ['share_click', 'otros'])
})

test('armarFila: los textos de la base de actividad se recortan y la lada va como número', () => {
  const largo = 'x'.repeat(300)
  const { fila } = armarFila({
    sesion: SESION,
    actividad: actividadDe([
      ev('ad_visit', CREADA - 9000, { utmSource: `  ${largo}  `, utmCampaign: '   ' }),
      ev('buy_click', CREADA - 1000, { idioma: largo, pais: 'MXXX', lada: '+1-809', zona: largo, horaLocal: '22:05:59', metodo: largo }),
    ]),
    ahora: CREADA,
  })

  assert.equal(fila.origen.primera_utm_source.length, 120)
  assert.equal(fila.origen.primera_utm_campaign, null)
  assert.equal(fila.contexto.idioma.length, 12)
  assert.equal(fila.contexto.pais, 'MX')
  assert.equal(fila.contexto.lada, 1809)
  assert.equal(fila.contexto.zona_horaria.length, 60)
  assert.equal(fila.contexto.hora_local, '22:05')
  assert.equal(fila.contexto.metodo_de_busqueda.length, 30)
})

test('armarFila: monedas sin centavos, importe desconocido y banderas que ya no existen', () => {
  const enYenes = armarFila({ sesion: { ...SESION, importe: 1780, moneda: 'jpy', pais: 'JP' }, actividad: actividadDe([]), ahora: CREADA }).fila
  assert.equal(enYenes.venta.importe, 1780)
  assert.equal(enYenes.venta.moneda, 'JPY')

  const sinImporte = armarFila({ sesion: { ...SESION, importe: null, moneda: null, pais: null }, actividad: actividadDe([]), ahora: CREADA }).fila
  assert.equal(sinImporte.venta.importe, null)
  assert.equal(sinImporte.venta.moneda, null)

  const conRetirada = armarFila({ sesion: SESION, banderas: { vieja: 5, sell: false }, clavesDeFlags: ['sell', 'nueva'], actividad: actividadDe([]), ahora: CREADA }).fila
  assert.deepEqual(conRetirada.banderas, { sell: false, nueva: null, vieja: 5 })
})

test('armarFila: sin clic en Comprar anotado, el contexto sale de lo último que hizo', () => {
  const { fila } = armarFila({
    sesion: SESION,
    actividad: actividadDe([ev('organic_visit', CREADA - 9000, { idioma: 'es' }), ev('sell_pop', CREADA - 1000, { idioma: 'pt', pais: 'BR', lada: '+55' })]),
    ahora: CREADA,
  })

  assert.equal(fila.contexto.idioma, 'pt')
  assert.equal(fila.contexto.lada, 55)
  assert.equal(fila.origen.primera_visita, 'sin anuncio')
  assert.equal(fila.origen.ultima_visita, 'sin anuncio')
})

// ── La sincronización ────────────────────────────────────────────────────────────────────────

/** Un almacén en memoria con la misma forma que ventasGuardadas.js. */
function almacenDePrueba(iniciales = []) {
  const filas = new Map(iniciales.map((v) => [v.sesion, v]))
  return {
    filas,
    resumen: () => [...filas.values()].map(({ fila, ...resto }) => resto),
    guardar: (venta) => filas.set(venta.sesion, venta),
  }
}

function piezas({ sesiones = [SESION], guardadas = [], lectura = null, reloj = { ahora: CREADA + 2 * DIA }, stripe = null } = {}) {
  const llamadas = { stripe: [], actividad: [], ponerAlDia: 0 }
  const almacen = almacenDePrueba(guardadas)

  const sincronizar = crearSincronizadorDeVentas({
    leerPagadas: async (opciones) => {
      llamadas.stripe.push(opciones)
      return stripe ?? { estado: 'ok', sesiones, incompleto: false }
    },
    almacen,
    historial: {
      ponerAlDia: () => {
        llamadas.ponerAlDia += 1
        return 0
      },
      valoresEn: (momento) => ({ sell: true, momento }),
    },
    leerActividad: (pedidas) => {
      llamadas.actividad.push(pedidas)
      if (lectura) return lectura
      // Un clic en «Comprar» de hace un mes: anterior a cualquiera de las ventas de estas pruebas.
      return {
        estado: 'ok',
        porSesion: new Map(pedidas.map((p) => [p.id, { persona: p.persona, eventos: [ev('buy_click', CREADA - 30 * DIA)], deLaSesion: [] }])),
      }
    },
    clavesDeFlags: () => ['sell', 'verbose'],
    ahora: () => reloj.ahora,
  })

  return { sincronizar, almacen, llamadas, reloj }
}

test('sincronizar: la primera vez lee todo Stripe, arma la fila de cada venta y la guarda', async () => {
  const { sincronizar, almacen, llamadas } = piezas()

  const resultado = await sincronizar()

  assert.deepEqual(resultado, { estado: 'ok', stripe: 'ok', incompleto: false, actividad: 'ok', nuevas: 1, leidoEn: CREADA + 2 * DIA })
  assert.deepEqual(llamadas.stripe, [{ desde: null }])
  assert.deepEqual(llamadas.actividad, [[{ id: SESION.id, persona: 'GA1.1.111.222' }]])
  assert.equal(llamadas.ponerAlDia, 1)

  const guardada = almacen.filas.get(SESION.id)
  assert.deepEqual(
    { ...guardada, fila: null },
    { sesion: SESION.id, creada: CREADA, importe: 10000, moneda: 'mxn', pais: 'MX', persona: 'GA1.1.111.222', fila: null, completa: true, version: VERSION }
  )
  assert.deepEqual(guardada.fila.banderas, { sell: true, verbose: null, momento: CREADA })
  assert.equal(guardada.fila.recorrido.veces.buy_click, 1)
})

test('sincronizar: guarda el resultado un minuto, y «forzar» vuelve a leer', async () => {
  const { sincronizar, llamadas, reloj } = piezas()

  await sincronizar()
  reloj.ahora += 59_000
  await sincronizar()
  assert.equal(llamadas.stripe.length, 1)

  await sincronizar({ forzar: true })
  assert.equal(llamadas.stripe.length, 2)

  reloj.ahora += 61_000
  await sincronizar()
  assert.equal(llamadas.stripe.length, 3)
})

test('sincronizar: con ventas ya anotadas solo le pide a Stripe desde una semana antes de la más nueva, y no las rearma', async () => {
  const completa = { sesion: 'cs_live_ya', creada: CREADA - 10 * DIA, importe: 1000, moneda: 'mxn', pais: 'MX', persona: 'p', fila: { marca: 'intacta' }, completa: true, version: VERSION }
  const { sincronizar, almacen, llamadas } = piezas({
    guardadas: [completa],
    sesiones: [{ ...SESION }, { id: 'cs_live_ya', creada: completa.creada, importe: 1000, moneda: 'mxn', pais: 'MX', persona: 'p' }],
  })

  const resultado = await sincronizar()

  assert.deepEqual(llamadas.stripe, [{ desde: CREADA - 10 * DIA - MARGEN_HACIA_ATRAS }])
  assert.equal(resultado.nuevas, 1)
  assert.deepEqual(llamadas.actividad[0].map((p) => p.id), [SESION.id])
  assert.deepEqual(almacen.filas.get('cs_live_ya').fila, { marca: 'intacta' })
  assert.equal(almacen.filas.size, 2)
})

test('sincronizar: sin nada que armar no abre la base de actividad', async () => {
  const completa = { sesion: SESION.id, creada: CREADA, importe: 10000, moneda: 'mxn', pais: 'MX', persona: 'p', fila: {}, completa: true, version: VERSION }
  const { sincronizar, llamadas } = piezas({ guardadas: [completa] })

  const resultado = await sincronizar()

  assert.equal(resultado.actividad, null)
  assert.equal(resultado.nuevas, 0)
  assert.equal(llamadas.actividad.length, 0)
})

test('sincronizar: rearma las que quedaron sin terminar o son de otra versión, aunque Stripe no responda', async () => {
  const pendiente = { sesion: 'cs_live_pendiente', creada: CREADA - 3 * DIA, importe: 20000, moneda: 'mxn', pais: 'MX', persona: 'GA1.1.9.9', fila: { recorrido: { estado: 'sin-acceso' } }, completa: false, version: VERSION }
  const vieja = { sesion: 'cs_live_version_vieja', creada: CREADA - 5 * DIA, importe: 600, moneda: 'usd', pais: 'US', persona: null, fila: {}, completa: true, version: VERSION - 1 }
  const { sincronizar, almacen, llamadas } = piezas({ guardadas: [pendiente, vieja], stripe: { estado: 'error' } })

  const resultado = await sincronizar()

  assert.deepEqual(resultado, { estado: 'ok', stripe: 'error', incompleto: false, actividad: 'ok', nuevas: 0, leidoEn: CREADA + 2 * DIA })
  // De la más vieja a la más nueva.
  assert.deepEqual(llamadas.actividad[0], [
    { id: 'cs_live_version_vieja', persona: null },
    { id: 'cs_live_pendiente', persona: 'GA1.1.9.9' },
  ])

  const rearmada = almacen.filas.get('cs_live_pendiente')
  assert.equal(rearmada.completa, true)
  assert.equal(rearmada.fila.recorrido.estado, 'conocido')
  assert.equal(rearmada.fila.venta.importe, 200)
  assert.equal(almacen.filas.get('cs_live_version_vieja').version, VERSION)
  assert.equal(almacen.filas.get('cs_live_version_vieja').fila.venta.moneda, 'USD')
})

test('sincronizar: si la base de actividad no se deja leer, la venta se anota igual y queda pendiente', async () => {
  const { sincronizar, almacen } = piezas({ lectura: { estado: 'sin-acceso' } })

  const resultado = await sincronizar()

  assert.equal(resultado.actividad, 'sin-acceso')
  assert.equal(resultado.nuevas, 1)
  const guardada = almacen.filas.get(SESION.id)
  assert.equal(guardada.completa, false)
  assert.equal(guardada.fila.recorrido.estado, 'sin-acceso')
  assert.equal(guardada.persona, 'GA1.1.111.222')
})

test('sincronizar: sin la base de actividad no pisa una fila que ya tenía su recorrido; las nuevas sí se anotan', async () => {
  const conRecorrido = { recorrido: { estado: 'conocido', eventos: 7 } }
  // Reciente: todavía sin terminar, pero ya con lo que hizo la persona.
  const reciente = { sesion: 'cs_live_reciente', creada: CREADA - HORA, importe: 10000, moneda: 'mxn', pais: 'MX', persona: 'GA1.1.9.9', fila: conRecorrido, completa: false, version: VERSION }
  // De un formato anterior: toca rearmarla, pero no a costa de perder lo que tiene.
  const vieja = { sesion: 'cs_live_version_vieja', creada: CREADA - 5 * DIA, importe: 600, moneda: 'usd', pais: 'US', persona: 'GA1.1.8.8', fila: conRecorrido, completa: true, version: VERSION - 1 }
  const { sincronizar, almacen } = piezas({ guardadas: [reciente, vieja], lectura: { estado: 'sin-acceso' } })

  const resultado = await sincronizar()

  assert.equal(resultado.actividad, 'sin-acceso')
  assert.equal(resultado.nuevas, 1)
  assert.equal(almacen.filas.get('cs_live_reciente'), reciente, 'intacta')
  assert.equal(almacen.filas.get('cs_live_version_vieja'), vieja, 'intacta, y sigue en su versión para rearmarse después')
  assert.equal(almacen.filas.get(SESION.id).fila.recorrido.estado, 'sin-acceso')
  assert.equal(almacen.filas.get(SESION.id).completa, false)
})

test('sincronizar: al atender un borrado de datos (identificador vaciado y fila marcada sin terminar) la fila se rearma sin recorrido ni identificador', async () => {
  // Así queda la fila después del UPDATE que describe COOKIES.md: sin `persona` y con `completa` en falso.
  const borrada = {
    sesion: 'cs_live_de_quien_pidio_borrar',
    creada: CREADA - 40 * DIA,
    importe: 10000,
    moneda: 'mxn',
    pais: 'MX',
    persona: null,
    fila: { recorrido: { estado: 'conocido', eventos: 12 }, origen: { primera_utm_term: 'algo' } },
    completa: false,
    version: VERSION,
  }
  // En la base de actividad ya no queda nada suyo: ni eventos ni las compras con el número de la sesión.
  const lectura = { estado: 'ok', porSesion: new Map([[borrada.sesion, { persona: null, eventos: [], deLaSesion: [] }]]) }
  const { sincronizar, almacen, llamadas } = piezas({ guardadas: [borrada], sesiones: [], lectura })

  await sincronizar()

  assert.deepEqual(llamadas.actividad[0], [{ id: borrada.sesion, persona: null }])
  const rearmada = almacen.filas.get(borrada.sesion)
  assert.equal(rearmada.persona, null)
  assert.equal(rearmada.completa, true, 'ya no se vuelve a armar')
  assert.equal(rearmada.fila.recorrido.estado, 'sin-identificador')
  assert.equal(rearmada.fila.recorrido.eventos, null)
  assert.equal(rearmada.fila.origen.primera_utm_term, null)
  // Lo de la venta (cuándo, cuánto, con qué banderas) se conserva.
  assert.equal(rearmada.fila.venta.importe, 100)
  assert.deepEqual(rearmada.fila.banderas, { sell: true, verbose: null, momento: borrada.creada })
})

test('sincronizar: sin la llave de Stripe no truena y lo dice', async () => {
  const { sincronizar, almacen } = piezas({ stripe: { estado: 'sin-llave' } })

  assert.deepEqual(await sincronizar(), { estado: 'ok', stripe: 'sin-llave', incompleto: false, actividad: null, nuevas: 0, leidoEn: CREADA + 2 * DIA })
  assert.equal(almacen.filas.size, 0)
})

test('sincronizar: avisa cuando Stripe no alcanzó a entregar todo', async () => {
  const { sincronizar } = piezas({ stripe: { estado: 'ok', sesiones: [], incompleto: true } })

  assert.equal((await sincronizar()).incompleto, true)
})

test('sincronizar: un fallo del almacén se responde como error y no se queda guardado', async () => {
  const { sincronizar, almacen, llamadas } = piezas()
  const guardarDeVerdad = almacen.guardar
  almacen.guardar = () => {
    throw new Error('disco lleno')
  }

  assert.deepEqual(await sincronizar(), { estado: 'error' })

  almacen.guardar = guardarDeVerdad
  assert.equal((await sincronizar()).estado, 'ok', 'la siguiente vez lo vuelve a intentar')
  assert.equal(llamadas.stripe.length, 2)
})

test('sincronizar: dos cargas a la vez comparten una sola corrida', async () => {
  const { sincronizar, llamadas } = piezas()

  const [a, b] = await Promise.all([sincronizar(), sincronizar()])

  assert.equal(a, b)
  assert.equal(llamadas.stripe.length, 1)
})

test('sincronizar: un fallo al poner al día el historial no impide anotar la venta', async () => {
  const almacen = almacenDePrueba()
  const sincronizar = crearSincronizadorDeVentas({
    leerPagadas: async () => ({ estado: 'ok', sesiones: [SESION], incompleto: false }),
    almacen,
    historial: {
      ponerAlDia: () => {
        throw new Error('sin tabla')
      },
      valoresEn: () => ({}),
    },
    leerActividad: () => ({ estado: 'sin-acceso' }),
    clavesDeFlags: () => [],
    ahora: () => CREADA,
  })

  assert.equal((await sincronizar()).estado, 'ok')
  assert.equal(almacen.filas.has(SESION.id), true)
})

// ── El almacén de verdad ─────────────────────────────────────────────────────────────────────

function baseDePrueba() {
  const sqlite = new Database(':memory:')
  const db = drizzle(sqlite)
  migrate(db, { migrationsFolder: './drizzle' })
  return { db, sqlite }
}

test('almacén: guarda, reemplaza conservando la fecha en que se anotó, y devuelve de la más nueva a la más vieja', () => {
  const { db, sqlite } = baseDePrueba()
  const almacen = crearAlmacenDeVentas(db)
  const venta = { sesion: 'cs_live_1', creada: 1000, importe: 10000, moneda: 'mxn', pais: 'MX', persona: 'p1', fila: { venta: { clave: 'uno' } }, completa: false, version: 1 }

  almacen.guardar(venta)
  sqlite.prepare("UPDATE ventas SET anotada_en = '2026-01-01 00:00:00'").run()
  almacen.guardar({ ...venta, fila: { venta: { clave: 'uno', rearmada: true } }, completa: true, persona: 'p1-nueva' })
  almacen.guardar({ sesion: 'cs_live_2', creada: 2000, importe: null, moneda: null, pais: null, persona: null, fila: { venta: { clave: 'dos' } }, completa: true, version: 1 })

  assert.deepEqual(
    almacen.resumen().sort((a, b) => a.creada - b.creada),
    [
      { sesion: 'cs_live_1', creada: 1000, importe: 10000, moneda: 'mxn', pais: 'MX', persona: 'p1-nueva', completa: true, version: 1 },
      { sesion: 'cs_live_2', creada: 2000, importe: null, moneda: null, pais: null, persona: null, completa: true, version: 1 },
    ]
  )
  assert.deepEqual(almacen.todas(), [
    { sesion: 'cs_live_2', importe: null, moneda: null, fila: { venta: { clave: 'dos' } }, completa: true },
    { sesion: 'cs_live_1', importe: 10000, moneda: 'mxn', fila: { venta: { clave: 'uno', rearmada: true } }, completa: true },
  ])
  assert.equal(sqlite.prepare("SELECT anotada_en FROM ventas WHERE sesion = 'cs_live_1'").get().anotada_en, '2026-01-01 00:00:00')
})

test('almacén: una fila ilegible se salta sin tumbar la lista', () => {
  const { db, sqlite } = baseDePrueba()
  const almacen = crearAlmacenDeVentas(db)
  almacen.guardar({ sesion: 'cs_live_buena', creada: 1, importe: 1, moneda: 'mxn', pais: 'MX', persona: null, fila: { ok: true }, completa: true, version: 1 })
  sqlite.prepare("INSERT INTO ventas (sesion, creada, fila, version) VALUES ('cs_live_rota', 2, '{no es json', 1)").run()

  assert.deepEqual(
    almacen.todas().map((v) => v.sesion),
    ['cs_live_buena']
  )
})

test('la sincronización completa sobre el almacén de verdad, y la vista que va a la página', async () => {
  const { db } = baseDePrueba()
  const almacen = crearAlmacenDeVentas(db)
  const sincronizar = crearSincronizadorDeVentas({
    leerPagadas: async () => ({ estado: 'ok', sesiones: [SESION], incompleto: false }),
    almacen,
    historial: { ponerAlDia: () => 0, valoresEn: () => ({ sell: true }) },
    leerActividad: (pedidas) => ({ estado: 'ok', porSesion: new Map(pedidas.map((p) => [p.id, { persona: p.persona, eventos: [], deLaSesion: [] }])) }),
    clavesDeFlags: () => ['sell'],
    ahora: () => CREADA + 2 * DIA,
  })

  await sincronizar()
  await sincronizar({ forzar: true })

  const vista = armarVistaDeVentas(almacen.todas(), formatearImporte)
  assert.equal(vista.length, 1)
  assert.equal(vista[0].completa, true)
  assert.deepEqual(vista[0].textos, {
    cuando: 'lunes 21 dic 2026, 22:05',
    importe: '$100 MXN',
    pais: 'México',
    paisDelVisitante: null,
    paisPorIp: null,
    primeraActividad: null,
  })
  assert.equal(fechaParaLeer('2026-12-22T04:05:06Z'), 'lunes 21 dic 2026, 22:05')
  assert.equal(fechaParaLeer(null), null)
  assert.equal(fechaParaLeer('no es fecha'), null)
  assert.equal(vista[0].fila.venta.clave, SESION.id.slice(-12))
  assert.equal(JSON.stringify(vista).includes(SESION.id), false, 'el número de la sesión no va a la página')
  assert.equal(JSON.stringify(vista).includes('GA1.1.111.222'), false, 'ni el identificador de la persona')
})

// ── La lectura de Stripe ─────────────────────────────────────────────────────────────────────

function sesionDeStripe(id, extra = {}) {
  return {
    id,
    created: Math.floor(CREADA / 1000),
    status: 'complete',
    payment_status: 'paid',
    amount_total: 10000,
    currency: 'mxn',
    customer_details: { address: { country: 'MX' }, email: 'nadie@example.com', name: 'Nadie' },
    metadata: { sitio: 'svelte-geo', gaCliente: 'GA1.1.111.222' },
    ...extra,
  }
}

function stripeDePrueba(paginas) {
  const pedidos = []
  const fetchFn = async (url, opciones) => {
    pedidos.push({ url: new URL(url), opciones })
    const cuerpo = paginas[pedidos.length - 1]
    if (cuerpo === 'falla') return { ok: false, status: 500, json: async () => ({}) }
    return { ok: true, status: 200, json: async () => cuerpo }
  }
  return { pedidos, fetchFn }
}

test('leerSesionesPagadas: pide solo las completadas, solo con GET, y devuelve las pagadas de este sitio con lo mínimo', async () => {
  const { pedidos, fetchFn } = stripeDePrueba([
    {
      has_more: false,
      data: [
        sesionDeStripe('cs_live_1'),
        sesionDeStripe('cs_live_otro_sitio', { metadata: { sitio: 'splashmix' } }),
        sesionDeStripe('cs_live_sin_cobrar', { payment_status: 'unpaid' }),
        sesionDeStripe('cs_live_gratis', { payment_status: 'no_payment_required', metadata: { sitio: 'svelte-geo' } }),
      ],
    },
  ])

  const lectura = await leerSesionesPagadas({ clave: ' rk_live_x ', fetchFn })

  const creada = Math.floor(CREADA / 1000) * 1000
  assert.deepEqual(lectura, {
    estado: 'ok',
    incompleto: false,
    sesiones: [
      { id: 'cs_live_1', creada, estado: 'pagada', importe: 10000, moneda: 'mxn', pais: 'MX', persona: 'GA1.1.111.222' },
      { id: 'cs_live_gratis', creada, estado: 'pagada', importe: 10000, moneda: 'mxn', pais: 'MX', persona: null },
    ],
  })
  assert.equal(pedidos.length, 1)
  assert.equal(pedidos[0].url.origin + pedidos[0].url.pathname, 'https://api.stripe.com/v1/checkout/sessions')
  assert.deepEqual(Object.fromEntries(pedidos[0].url.searchParams), { limit: '100', status: 'complete' })
  assert.equal(pedidos[0].opciones.method ?? 'GET', 'GET')
  assert.equal(pedidos[0].opciones.headers.Authorization, 'Bearer rk_live_x')
  assert.equal(JSON.stringify(lectura).includes('example.com'), false)
})

test('leerSesionesPagadas: con «desde» acota por fecha de creación (en segundos) y pagina hasta el final', async () => {
  const { pedidos, fetchFn } = stripeDePrueba([
    { has_more: true, data: [sesionDeStripe('cs_live_1'), sesionDeStripe('cs_live_2')] },
    { has_more: false, data: [sesionDeStripe('cs_live_3')] },
  ])

  const lectura = await leerSesionesPagadas({ clave: 'rk', fetchFn, desde: CREADA - DIA + 999 })

  assert.deepEqual(
    lectura.sesiones.map((s) => s.id),
    ['cs_live_1', 'cs_live_2', 'cs_live_3']
  )
  assert.equal(pedidos[0].url.searchParams.get('created[gte]'), String(Math.floor((CREADA - DIA + 999) / 1000)))
  assert.equal(pedidos[0].url.searchParams.has('starting_after'), false)
  assert.equal(pedidos[1].url.searchParams.get('starting_after'), 'cs_live_2')
  assert.equal(pedidos[1].url.searchParams.get('status'), 'complete')
})

test('leerSesionesPagadas: se detiene en el tope de páginas y lo avisa', async () => {
  const { pedidos, fetchFn } = stripeDePrueba([
    { has_more: true, data: [sesionDeStripe('cs_live_1')] },
    { has_more: true, data: [sesionDeStripe('cs_live_2')] },
    { has_more: true, data: [sesionDeStripe('cs_live_3')] },
  ])

  const lectura = await leerSesionesPagadas({ clave: 'rk', fetchFn, maxPaginas: 2 })

  assert.equal(lectura.incompleto, true)
  assert.equal(lectura.sesiones.length, 2)
  assert.equal(pedidos.length, 2)
})

test('leerSesionesPagadas: sin llave no pregunta; si Stripe falla responde error', async () => {
  const sinLlave = stripeDePrueba([])
  assert.deepEqual(await leerSesionesPagadas({ clave: '  ', fetchFn: sinLlave.fetchFn }), { estado: 'sin-llave' })
  assert.equal(sinLlave.pedidos.length, 0)

  const caido = stripeDePrueba(['falla'])
  assert.deepEqual(await leerSesionesPagadas({ clave: 'rk', fetchFn: caido.fetchFn }), { estado: 'error' })

  const sinRed = await leerSesionesPagadas({
    clave: 'rk',
    fetchFn: async () => {
      throw new Error('sin red')
    },
  })
  assert.deepEqual(sinRed, { estado: 'error' })
})
