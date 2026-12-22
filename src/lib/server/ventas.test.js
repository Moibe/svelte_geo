import assert from 'node:assert/strict'
import { test } from 'node:test'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { formatearImporte } from '../currency.js'
import { DICCIONARIO, columnasDeVentas } from '../ventasFormato.js'
import { leerSesionesDelSitio } from './sesionesDePago.js'
import {
  ANTES_DEL_CLIC,
  MARGEN_DEL_CLIC,
  MARGEN_HACIA_ATRAS,
  PASOS_DEL_CAMINO,
  PLAZO_DE_LA_SESION,
  RESULTADOS,
  TIPOS_DE_EVENTO,
  VERSION,
  armarFila,
  armarVistaDeVentas,
  crearSincronizadorDeVentas,
  fechaParaLeer,
  filaAlDia,
  totalesDe,
} from './ventas.js'
import { crearAlmacenDeVentas } from './ventasGuardadas.js'

const ms = (texto) => Date.parse(`${texto}Z`)
const MINUTO = 60 * 1000
const HORA = 60 * MINUTO
const DIA = 24 * HORA

// La pantalla de pago se abrió el martes 22 de diciembre a las 04:05:06 UTC: lunes 21, 22:05 en el centro de México.
const CREADA = ms('2026-12-22T04:05:06')
/** Una llegada que pagó: una venta. */
const SESION = { id: 'cs_live_a1B2c3D4e5F6g7H8i9J0kLmN', creada: CREADA, estado: 'pagada', importe: 10000, moneda: 'mxn', pais: 'MX', persona: 'GA1.1.111.222' }
/** Una llegada cuya pantalla de pago venció sin pago. */
const VENCIDA = { id: 'cs_live_z9Y8x7W6v5U4t3S2r1Q0pOnM', creada: CREADA, estado: 'vencida', importe: 10000, moneda: 'mxn', pais: null, persona: 'GA1.1.111.222' }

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
    dispositivo: null,
    sistema: null,
    navegador: null,
    ...extra,
  }
}

const actividadDe = (eventos, deLaSesion = [], persona = 'GA1.1.111.222') => ({ estado: 'ok', persona, eventos, deLaSesion })

test('armarFila: el pago, las banderas, el recorrido hasta pulsar Comprar, el origen y el contexto de una venta', () => {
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
    ev('buy_click', '2026-12-22T04:05:04', {
      idioma: 'en',
      pais: 'US',
      lada: '+1',
      metodo: 'phone',
      paisPorIp: 'MX',
      horaLocal: '22:05',
      dispositivo: 'mobile',
      sistema: 'android',
      navegador: 'chrome',
    }),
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
    pago: {
      clave: 'g7H8i9J0kLmN',
      resultado: 'pagada',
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
      clic_anotado: true,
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
      dispositivo: 'teléfono',
      sistema: 'android',
      navegador: 'chrome',
    },
  })
  assert.deepEqual(Object.keys(fila.recorrido.veces), TIPOS_DE_EVENTO)
})

test('armarFila: quien llegó a la pantalla de pago y no pagó lleva la misma fila, con su resultado y si volvió al sitio', () => {
  const eventos = [
    ev('organic_visit', CREADA - 10 * MINUTO),
    ev('phone_search', CREADA - 9 * MINUTO, { metodo: 'phone' }),
    ev('sell_pop', CREADA - 62_000),
    ev('buy_click', CREADA - 2000, { metodo: 'phone', dispositivo: 'mobile', sistema: 'ios', navegador: 'in_app' }),
    // Minuto y medio después volvió sin pagar, y siguió en el sitio: eso ya no es el recorrido.
    ev('flake_out', CREADA + 95_000),
    ev('phone_search', CREADA + 120_000),
    ev('page_close', CREADA + 200_000),
  ]

  const { fila, completa, persona } = armarFila({
    sesion: VENCIDA,
    banderas: { sell: true },
    clavesDeFlags: ['sell'],
    actividad: actividadDe(eventos),
    ahora: CREADA + 2 * DIA,
  })

  assert.equal(completa, true)
  assert.equal(persona, 'GA1.1.111.222')
  assert.deepEqual(fila.pago, {
    clave: VENCIDA.id.slice(-12),
    resultado: 'sin pagar',
    fecha_utc: '2026-12-22T04:05:06Z',
    dia: '2026-12-21',
    hora: '22:05',
    dia_de_la_semana: 'lunes',
    // Lo que se le iba a cobrar.
    importe: 100,
    moneda: 'MXN',
    pais_del_pago: null,
    volvio_al_sitio: true,
    segundos_hasta_pagar: null,
    segundos_hasta_volver: 95,
  })
  assert.equal(fila.recorrido.estado, 'conocido')
  assert.equal(fila.recorrido.eventos, 4)
  assert.deepEqual(
    { ...fila.recorrido.veces },
    { ...Object.fromEntries(TIPOS_DE_EVENTO.map((tipo) => [tipo, 0])), organic_visit: 1, phone_search: 1, sell_pop: 1, buy_click: 1 }
  )
  assert.deepEqual(fila.recorrido.camino, [
    { tipo: 'organic_visit', segundos_antes: 600 },
    { tipo: 'phone_search', segundos_antes: 540 },
    { tipo: 'sell_pop', segundos_antes: 62 },
    { tipo: 'buy_click', segundos_antes: 2 },
  ])
  assert.equal(fila.recorrido.minutos_desde_la_ultima_llegada, 10)
  assert.equal(fila.recorrido.segundos_de_la_ventana_al_clic, 60)
  assert.equal(fila.recorrido.dias_con_actividad, 1)
  assert.equal(fila.origen.ultima_visita, 'sin anuncio')
  assert.deepEqual([fila.contexto.dispositivo, fila.contexto.sistema, fila.contexto.navegador], ['teléfono', 'ios', 'dentro de una app'])
  // Las mismas claves que una venta: para poder compararlas columna por columna.
  const venta = armarFila({ sesion: SESION, banderas: { sell: true }, clavesDeFlags: ['sell'], actividad: actividadDe(eventos), ahora: CREADA + 2 * DIA }).fila
  for (const bloque of ['pago', 'banderas', 'recorrido', 'origen', 'contexto']) assert.deepEqual(Object.keys(fila[bloque]), Object.keys(venta[bloque]), bloque)
})

test('armarFila: el país de facturación solo va en la fila de quien pagó', () => {
  const eventos = [ev('buy_click', CREADA - 2000)]

  // Stripe puede tener el país de quien alcanzó a escribir su dirección y no pagó: no se anota.
  for (const estado of ['vencida', 'abierta']) {
    const { fila } = armarFila({ sesion: { ...VENCIDA, estado, pais: 'MX' }, actividad: actividadDe(eventos), ahora: CREADA + 2 * DIA })
    assert.equal(fila.pago.pais_del_pago, null, estado)
  }

  const { fila } = armarFila({ sesion: SESION, actividad: actividadDe(eventos), ahora: CREADA + 2 * DIA })
  assert.equal(fila.pago.pais_del_pago, 'MX')
})

test('armarFila: en la fila no va ningún identificador (ni el de Analytics ni el número completo de la sesión)', () => {
  for (const sesion of [SESION, VENCIDA]) {
    const { fila } = armarFila({ sesion, actividad: actividadDe([ev('buy_click', CREADA - 1000)]), ahora: CREADA })
    const volcado = JSON.stringify(fila)

    assert.equal(volcado.includes('GA1.1.111.222'), false)
    assert.equal(volcado.includes(sesion.id), false)
    assert.equal(fila.pago.clave.length, 12)
  }
})

test('armarFila: el clic en Comprar anotado hasta 30 segundos después de la hora de la sesión sí cuenta; lo posterior no', () => {
  assert.equal(MARGEN_DEL_CLIC, 30_000)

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

  // Un clic anotado pasado el margen ya no es el de esta pantalla de pago.
  const tarde = armarFila({ sesion: SESION, actividad: actividadDe([ev('sell_pop', CREADA - 5000), ev('buy_click', CREADA + MARGEN_DEL_CLIC + 1)]), ahora: CREADA }).fila
  assert.equal(tarde.recorrido.eventos, 1)
  assert.equal(tarde.recorrido.veces.buy_click, 0)
})

test('armarFila: un «Comprar» de otro intento, muy anterior, no se toma por el clic de esta pantalla de pago', () => {
  assert.equal(ANTES_DEL_CLIC, 10 * MINUTO)

  // El clic de esta pantalla no quedó anotado; el último que hay es de hace tres días.
  const eventos = [
    ev('organic_visit', CREADA - 3 * DIA),
    ev('sell_pop', CREADA - 3 * DIA + 20_000),
    ev('buy_click', CREADA - 3 * DIA + 30_000, { idioma: 'en', horaLocal: '20:34' }),
    ev('flake_out', CREADA - 3 * DIA + 90_000),
    ev('organic_visit', CREADA - 5 * MINUTO),
    ev('phone_search', CREADA - 4 * MINUTO, { horaLocal: '22:01' }),
    ev('sell_pop', CREADA - 20_000, { horaLocal: '22:04' }),
    ev('page_close', CREADA + 5 * MINUTO),
  ]
  const { fila } = armarFila({ sesion: VENCIDA, actividad: actividadDe(eventos), ahora: CREADA + 2 * DIA })

  // El recorrido no se corta en el clic viejo: cuenta todo lo anterior a la pantalla de pago, y la fila dice que falta su clic.
  assert.equal(fila.recorrido.clic_anotado, false)
  assert.equal(fila.recorrido.eventos, 7)
  assert.equal(fila.recorrido.veces.buy_click, 1)
  assert.equal(fila.recorrido.minutos_desde_la_ultima_llegada, 5)
  assert.deepEqual(fila.recorrido.camino.at(-1), { tipo: 'sell_pop', segundos_antes: 20 })
  // Sin su clic no hay contra qué medir la ventana, y el contexto sale de lo último que hizo.
  assert.equal(fila.recorrido.segundos_de_la_ventana_al_clic, null)
  assert.equal(fila.contexto.idioma, 'es')
  assert.equal(fila.contexto.hora_local, '22:04')
  // Y el «volvió sin pagar» de hace tres días no es de esta pantalla.
  assert.equal(fila.pago.volvio_al_sitio, false)

  // El borde: diez minutos antes todavía es su clic (un servicio de pagos dormido tarda en abrir la pantalla).
  const con = (momento) => armarFila({ sesion: SESION, actividad: actividadDe([ev('sell_pop', momento - 5000), ev('buy_click', momento), ev('page_close', CREADA - 1000)]), ahora: CREADA }).fila.recorrido
  assert.equal(con(CREADA - ANTES_DEL_CLIC).eventos, 2, 'el recorrido termina en el clic')
  assert.equal(con(CREADA - ANTES_DEL_CLIC).clic_anotado, true)
  assert.equal(con(CREADA - ANTES_DEL_CLIC).segundos_de_la_ventana_al_clic, 5)
  assert.equal(con(CREADA - ANTES_DEL_CLIC - 1).eventos, 3, 'sin clic propio, todo lo anterior a la pantalla de pago')
  assert.equal(con(CREADA - ANTES_DEL_CLIC - 1).clic_anotado, false)
  assert.equal(con(CREADA - ANTES_DEL_CLIC - 1).segundos_de_la_ventana_al_clic, null)
})

test('armarFila: sin su clic y sin nada reciente, el contexto queda vacío en vez de tomarse de una visita vieja', () => {
  // Lo último que se sabe de ese navegador es de hace tres días (la base de actividad no anotó nada de esta visita).
  const viejos = [
    ev('organic_visit', CREADA - 3 * DIA, { conGps: true }),
    ev('sell_pop', CREADA - 3 * DIA + 20_000),
    ev('buy_click', CREADA - 3 * DIA + 30_000, { idioma: 'en', horaLocal: '20:34', dispositivo: 'mobile', sistema: 'android', navegador: 'chrome' }),
  ]
  const { fila } = armarFila({ sesion: VENCIDA, actividad: actividadDe(viejos), ahora: CREADA + 2 * DIA })

  assert.equal(fila.recorrido.estado, 'conocido')
  assert.equal(fila.recorrido.clic_anotado, false)
  assert.equal(fila.recorrido.eventos, 3)
  assert.equal(fila.recorrido.veces.buy_click, 1, 'el «Comprar» viejo cuenta como lo que es: un intento anterior')
  assert.deepEqual(fila.contexto, {
    idioma: null,
    pais: null,
    lada: null,
    metodo_de_busqueda: null,
    pais_por_ip: null,
    uso_gps: true,
    zona_horaria: null,
    hora_local: null,
    dispositivo: null,
    sistema: null,
    navegador: null,
  })
  // De dónde llegó sí se sabe: eso no depende del momento del clic.
  assert.equal(fila.origen.primera_visita, 'sin anuncio')

  // Con algo anotado en los diez minutos anteriores, el contexto sale de eso último.
  const { fila: conAlgo } = armarFila({
    sesion: VENCIDA,
    actividad: actividadDe([...viejos, ev('sell_pop', CREADA - ANTES_DEL_CLIC, { idioma: 'fr', horaLocal: '22:01', dispositivo: 'tablet', sistema: 'ios', navegador: 'safari' })]),
    ahora: CREADA + 2 * DIA,
  })
  assert.equal(conAlgo.recorrido.clic_anotado, false)
  assert.deepEqual(
    [conAlgo.contexto.idioma, conAlgo.contexto.hora_local, conAlgo.contexto.dispositivo, conAlgo.contexto.sistema, conAlgo.contexto.navegador],
    ['fr', '22:01', 'tableta', 'ios', 'safari']
  )
})

test('armarFila: dos intentos seguidos tienen cada uno su clic: el recorrido del primero termina en el suyo y el del segundo cuenta los dos', () => {
  const eventos = [
    ev('organic_visit', CREADA - 5 * MINUTO),
    ev('sell_pop', CREADA - 30_000),
    ev('buy_click', CREADA - 2000),
    // Se abre la primera pantalla de pago (CREADA). Vuelve sin pagar y lo intenta otra vez.
    ev('flake_out', CREADA + 40_000),
    ev('sell_pop', CREADA + 45_000),
    ev('buy_click', CREADA + 50_000),
    // Se abre la segunda (CREADA + 52 s), y esa sí la paga.
    ev('page_close', CREADA + 10 * MINUTO),
  ]
  const segunda = { ...SESION, id: 'cs_live_la_segunda_pantalla', creada: CREADA + 52_000 }

  const primero = armarFila({ sesion: VENCIDA, actividad: actividadDe(eventos), ahora: CREADA + 2 * DIA }).fila
  assert.equal(primero.recorrido.eventos, 3)
  assert.equal(primero.recorrido.veces.buy_click, 1)
  assert.equal(primero.recorrido.veces.flake_out, 0)
  assert.deepEqual(primero.recorrido.camino.at(-1), { tipo: 'buy_click', segundos_antes: 2 })
  assert.equal(primero.recorrido.segundos_de_la_ventana_al_clic, 28)
  assert.equal(primero.pago.volvio_al_sitio, true)
  assert.equal(primero.pago.segundos_hasta_volver, 40)

  const segundo = armarFila({ sesion: segunda, actividad: actividadDe(eventos), ahora: CREADA + 2 * DIA }).fila
  assert.equal(segundo.recorrido.eventos, 6)
  assert.equal(segundo.recorrido.veces.buy_click, 2)
  assert.equal(segundo.recorrido.veces.flake_out, 1)
  assert.equal(segundo.recorrido.veces.sell_pop, 2)
  assert.deepEqual(segundo.recorrido.camino.at(-1), { tipo: 'buy_click', segundos_antes: 2 })
  assert.equal(segundo.recorrido.segundos_de_la_ventana_al_clic, 5)
})

test('armarFila: si no pagó, «volvió al sitio» es el primer regreso sin pagar después de su clic y antes de volver a pulsar Comprar', () => {
  const vuelta = (eventos, sesion = VENCIDA) => {
    const { pago } = armarFila({ sesion, actividad: actividadDe(eventos), ahora: CREADA + 3 * DIA }).fila
    return [pago.volvio_al_sitio, pago.segundos_hasta_volver]
  }
  const clic = () => ev('buy_click', CREADA - 2000)

  // No volvió (o volvió con otro navegador): no hay nada anotado.
  assert.deepEqual(vuelta([clic(), ev('page_close', CREADA + 5000)]), [false, null])
  // Volvió, pero después de pulsar «Comprar» otra vez: ese regreso es de la otra pantalla de pago.
  assert.deepEqual(vuelta([clic(), ev('buy_click', CREADA + 5 * MINUTO), ev('flake_out', CREADA + 6 * MINUTO)]), [false, null])
  // Solo cuenta dentro del plazo de la sesión, para que la fila diga lo mismo se arme cuando se arme.
  assert.deepEqual(vuelta([clic(), ev('flake_out', CREADA + PLAZO_DE_LA_SESION)]), [true, 25 * 3600])
  assert.deepEqual(vuelta([clic(), ev('flake_out', CREADA + PLAZO_DE_LA_SESION + 1)]), [false, null])
  // Un regreso anterior, de otro intento, no es de esta.
  assert.deepEqual(vuelta([ev('buy_click', CREADA - DIA), ev('flake_out', CREADA - DIA + MINUTO), clic()]), [false, null])
  // Mientras la pantalla de pago sigue abierta se dice igual.
  assert.deepEqual(vuelta([clic(), ev('flake_out', CREADA + 30_000)], { ...VENCIDA, estado: 'abierta' }), [true, 30])
  // En una venta el regreso es otro: el que anota el navegador al volver de pagar, no un «volvió sin pagar».
  assert.deepEqual(vuelta([clic(), ev('flake_out', CREADA + 30_000)], SESION), [false, null])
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
  assert.equal(dosVentanas.eventos, 2, 'y tampoco cuenta en el recorrido')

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
  for (const sesion of [SESION, VENCIDA]) {
    const { fila, completa, persona } = armarFila({
      sesion,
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
    assert.equal(fila.pago.volvio_al_sitio, null)
    assert.equal(fila.origen.con_gclid, null)
    assert.equal(fila.contexto.uso_gps, null)
    assert.equal(fila.contexto.dispositivo, null)
    assert.deepEqual(fila.banderas, { sell: true })
    assert.equal(fila.pago.importe, 100)
    assert.equal(fila.pago.resultado, RESULTADOS[sesion.estado])
  }
})

test('armarFila: sin identificador de Analytics no hay recorrido; de una venta sí se sabe si volvió y cuánto tardó en pagar', () => {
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
  assert.equal(fila.pago.volvio_al_sitio, false)
  assert.equal(fila.pago.segundos_hasta_pagar, 90)
  assert.equal(fila.pago.segundos_hasta_volver, null)

  // De quien no pagó no se puede saber ni eso: su regreso solo lo anota su navegador.
  const sinPago = armarFila({ sesion: { ...VENCIDA, persona: null }, actividad: actividadDe([], [], null), ahora: CREADA + 2 * DIA })
  assert.equal(sinPago.completa, true)
  assert.equal(sinPago.fila.recorrido.estado, 'sin-identificador')
  assert.equal(sinPago.fila.pago.resultado, 'sin pagar')
  assert.equal(sinPago.fila.pago.volvio_al_sitio, null, 'no se sabe: vacío, no «no»')
  assert.equal(sinPago.fila.pago.segundos_hasta_volver, null)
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
  // Lo del pago sí se sabe, y la fila ya no tiene por qué cambiar.
  assert.equal(fila.pago.volvio_al_sitio, true)
  assert.equal(fila.pago.segundos_hasta_volver, 300)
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
    }).fila.pago

  // Importada meses después con la hora de la sesión: no se sabe cuánto tardó.
  const importada = caso(CREADA, CREADA + 60 * DIA)
  assert.deepEqual([importada.segundos_hasta_pagar, importada.segundos_hasta_volver], [null, null])
  assert.equal(importada.volvio_al_sitio, true)

  assert.equal(caso(CREADA + PLAZO_DE_LA_SESION, CREADA + 1000).segundos_hasta_pagar, 25 * 3600)
  assert.equal(caso(CREADA + PLAZO_DE_LA_SESION + 1, CREADA + 1000).segundos_hasta_pagar, null)
  assert.equal(caso(CREADA - 5000, CREADA + 1000).segundos_hasta_pagar, null)
  assert.equal(caso(CREADA + 1000, CREADA + 61_400).segundos_hasta_volver, 61)
})

test('armarFila: una llegada de menos de 25 horas todavía puede cambiar, y una pantalla de pago abierta nunca está terminada', () => {
  const armar = (estado, ahora) => armarFila({ sesion: { ...SESION, estado }, actividad: actividadDe([]), ahora }).completa

  assert.equal(armar('pagada', CREADA + 1000), false)
  assert.equal(armar('pagada', CREADA + PLAZO_DE_LA_SESION), false)
  assert.equal(armar('pagada', CREADA + PLAZO_DE_LA_SESION + 1), true)
  assert.equal(armar('vencida', CREADA + HORA), false)
  assert.equal(armar('vencida', CREADA + PLAZO_DE_LA_SESION + 1), true)
  assert.equal(armar('abierta', CREADA + HORA), false)
  assert.equal(armar('abierta', CREADA + 30 * DIA), false)

  // Una sesión sin estado es de antes de anotarlo: entonces solo se anotaban las ventas.
  const { estado: _, ...sinEstado } = SESION
  assert.equal(armarFila({ sesion: sinEstado, actividad: actividadDe([]), ahora: CREADA }).fila.pago.resultado, 'pagada')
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

test('armarFila: la clase de dispositivo solo acepta las etiquetas de la lista; cualquier otra cosa queda sin dato', () => {
  const de = (extra) => {
    const { contexto } = armarFila({ sesion: SESION, actividad: actividadDe([ev('buy_click', CREADA - 1000, extra)]), ahora: CREADA }).fila
    return [contexto.dispositivo, contexto.sistema, contexto.navegador]
  }

  assert.deepEqual(de({ dispositivo: 'desktop', sistema: 'windows', navegador: 'edge' }), ['computadora', 'windows', 'edge'])
  assert.deepEqual(de({ dispositivo: 'tablet', sistema: 'ios', navegador: 'in_app' }), ['tableta', 'ios', 'dentro de una app'])
  assert.deepEqual(de({ dispositivo: 'mobile', sistema: 'other', navegador: 'other' }), ['teléfono', 'otro', 'otro'])
  // Eventos de antes de que se anotara este dato.
  assert.deepEqual(de({}), [null, null, null])
  // La base de actividad guarda lo que le manden: una cadena completa del navegador, una fórmula
  // o el nombre de algo heredado no pasan a la fila.
  assert.deepEqual(de({ dispositivo: 'smart-tv', sistema: '=cmd|calc', navegador: 'Mozilla/5.0 (Linux; Android 14; Pixel 8)' }), [null, null, null])
  assert.deepEqual(de({ dispositivo: 'constructor', sistema: 'toString', navegador: '__proto__' }), [null, null, null])
  assert.deepEqual(de({ dispositivo: 7, sistema: {}, navegador: ['chrome'] }), [null, null, null])
})

test('armarFila: monedas sin centavos, importe desconocido y banderas que ya no existen', () => {
  const enYenes = armarFila({ sesion: { ...SESION, importe: 1780, moneda: 'jpy', pais: 'JP' }, actividad: actividadDe([]), ahora: CREADA }).fila
  assert.equal(enYenes.pago.importe, 1780)
  assert.equal(enYenes.pago.moneda, 'JPY')

  const sinImporte = armarFila({ sesion: { ...SESION, importe: null, moneda: null, pais: null }, actividad: actividadDe([]), ahora: CREADA }).fila
  assert.equal(sinImporte.pago.importe, null)
  assert.equal(sinImporte.pago.moneda, null)

  const conRetirada = armarFila({ sesion: SESION, banderas: { vieja: 5, sell: false }, clavesDeFlags: ['sell', 'nueva'], actividad: actividadDe([]), ahora: CREADA }).fila
  assert.deepEqual(conRetirada.banderas, { sell: false, nueva: null, vieja: 5 })
})

test('armarFila: sin clic en Comprar anotado, el contexto sale de lo último que hizo', () => {
  const { fila } = armarFila({
    sesion: SESION,
    actividad: actividadDe([ev('organic_visit', CREADA - 9000, { idioma: 'es' }), ev('sell_pop', CREADA - 1000, { idioma: 'pt', pais: 'BR', lada: '+55', dispositivo: 'desktop' })]),
    ahora: CREADA,
  })

  assert.equal(fila.contexto.idioma, 'pt')
  assert.equal(fila.contexto.lada, 55)
  assert.equal(fila.contexto.dispositivo, 'computadora')
  assert.equal(fila.origen.primera_visita, 'sin anuncio')
  assert.equal(fila.origen.ultima_visita, 'sin anuncio')
})

// ── El formato anterior ──────────────────────────────────────────────────────────────────────

/** Una fila como se guardaba con la versión 1: solo ventas, con el bloque «venta». */
const filaV1 = () => ({
  version: 1,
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
    segundos_hasta_pagar: 80,
    segundos_hasta_volver: 95,
  },
  banderas: { sell: true },
  recorrido: { estado: 'conocido', eventos: 7, primera_actividad_utc: '2026-12-22T04:00:00Z' },
  origen: { primera_visita: 'anuncio' },
  contexto: { idioma: 'es', pais: 'MX', lada: 52, metodo_de_busqueda: 'phone', pais_por_ip: null, uso_gps: false, zona_horaria: 'America/Mexico_City', hora_local: '22:05' },
})

test('filaAlDia: una fila del formato anterior pasa al de hoy sin perder nada; lo nuevo queda vacío', () => {
  const convertida = filaAlDia(filaV1())

  assert.deepEqual(convertida, {
    version: VERSION,
    pago: { ...filaV1().venta, resultado: 'pagada' },
    banderas: { sell: true },
    recorrido: { clic_anotado: null, ...filaV1().recorrido },
    origen: { primera_visita: 'anuncio' },
    contexto: { ...filaV1().contexto, dispositivo: null, sistema: null, navegador: null },
  })
  assert.deepEqual(Object.keys(convertida), ['version', 'pago', 'banderas', 'recorrido', 'origen', 'contexto'])
  assert.deepEqual(Object.keys(convertida.pago).slice(0, 2), ['clave', 'resultado'])

  // Una fila de hoy se devuelve tal cual, y lo que no es una fila también.
  const deHoy = armarFila({ sesion: VENCIDA, actividad: actividadDe([ev('buy_click', CREADA - 1000)]), ahora: CREADA }).fila
  assert.equal(filaAlDia(deHoy), deHoy)
  assert.equal(filaAlDia(null), null)
  assert.equal(filaAlDia(undefined), undefined)
})

// ── La sincronización ────────────────────────────────────────────────────────────────────────

const NADA_NUEVO = { estado: 'ok', sesiones: [], incompleto: false, faltaHasta: null }

/** Un almacén en memoria con la misma forma que ventasGuardadas.js. */
function almacenDePrueba(iniciales = []) {
  const filas = new Map(iniciales.map((v) => [v.sesion, v]))
  return {
    filas,
    resumen: () => [...filas.values()].map(({ fila, ...resto }) => resto),
    guardar: (llegada) => filas.set(llegada.sesion, llegada),
    fila: (sesion) => filas.get(sesion)?.fila ?? null,
  }
}

/**
 * @param {object} [opciones]
 * @param {any} [opciones.stripe] Lo que responde Stripe: un resultado fijo, o una función que recibe lo pedido y el número de llamada.
 */
function piezas({ sesiones = [SESION], guardadas = [], lectura = null, reloj = { ahora: CREADA + 2 * DIA }, stripe = null } = {}) {
  const llamadas = { stripe: [], actividad: [], ponerAlDia: 0 }
  const almacen = almacenDePrueba(guardadas)

  const sincronizar = crearSincronizadorDeVentas({
    leerSesiones: async (opciones) => {
      llamadas.stripe.push(opciones)
      if (typeof stripe === 'function') return stripe(opciones, llamadas.stripe.length)
      return stripe ?? { estado: 'ok', sesiones, incompleto: false, faltaHasta: null }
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
      // Un clic en «Comprar» de hace un mes: anterior a cualquiera de las llegadas de estas pruebas.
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

/** Una fila guardada, como la deja la sincronización. */
function guardada(sesion, extra = {}) {
  return { sesion, creada: CREADA, estado: 'pagada', importe: 10000, moneda: 'mxn', pais: 'MX', persona: 'p', fila: {}, completa: true, version: VERSION, ...extra }
}

test('sincronizar: la primera vez lee todo Stripe, arma la fila de cada llegada (pagara o no) y la guarda', async () => {
  const vencida = { ...VENCIDA, creada: CREADA - 3 * DIA }
  const abierta = { ...VENCIDA, id: 'cs_live_todavia_abierta', estado: 'abierta', creada: CREADA + 2 * DIA - HORA, persona: null }
  const { sincronizar, almacen, llamadas } = piezas({ sesiones: [abierta, SESION, vencida] })

  const resultado = await sincronizar()

  assert.deepEqual(resultado, { estado: 'ok', stripe: 'ok', incompleto: false, actividad: 'ok', nuevas: 3, leidoEn: CREADA + 2 * DIA })
  assert.deepEqual(llamadas.stripe, [{ desde: null, hasta: null }])
  // De la más vieja a la más nueva.
  assert.deepEqual(llamadas.actividad, [
    [
      { id: vencida.id, persona: 'GA1.1.111.222' },
      { id: SESION.id, persona: 'GA1.1.111.222' },
      { id: abierta.id, persona: null },
    ],
  ])
  assert.equal(llamadas.ponerAlDia, 1)

  const venta = almacen.filas.get(SESION.id)
  assert.deepEqual(
    { ...venta, fila: null },
    { sesion: SESION.id, creada: CREADA, estado: 'pagada', importe: 10000, moneda: 'mxn', pais: 'MX', persona: 'GA1.1.111.222', fila: null, completa: true, version: VERSION }
  )
  assert.deepEqual(venta.fila.banderas, { sell: true, verbose: null, momento: CREADA })
  assert.equal(venta.fila.recorrido.veces.buy_click, 1)
  assert.equal(venta.fila.pago.resultado, 'pagada')

  const sinPago = almacen.filas.get(vencida.id)
  assert.deepEqual([sinPago.estado, sinPago.completa, sinPago.pais, sinPago.fila.pago.resultado], ['vencida', true, null, 'sin pagar'])
  assert.deepEqual(sinPago.fila.banderas, { sell: true, verbose: null, momento: vencida.creada })

  // La que sigue abierta se anota desde ya, pero queda sin terminar: todavía puede pagar.
  const provisional = almacen.filas.get(abierta.id)
  assert.deepEqual([provisional.estado, provisional.completa, provisional.fila.pago.resultado], ['abierta', false, 'abierta'])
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

test('sincronizar: con llegadas ya anotadas solo le pide a Stripe desde una semana antes de la más nueva, y no las rearma', async () => {
  const completa = guardada('cs_live_ya', { creada: CREADA - 10 * DIA, importe: 1000, fila: { marca: 'intacta' } })
  const { sincronizar, almacen, llamadas } = piezas({
    guardadas: [completa],
    sesiones: [{ ...SESION }, { id: 'cs_live_ya', creada: completa.creada, estado: 'pagada', importe: 1000, moneda: 'mxn', pais: 'MX', persona: 'p' }],
  })

  const resultado = await sincronizar()

  assert.deepEqual(llamadas.stripe, [{ desde: CREADA - 10 * DIA - MARGEN_HACIA_ATRAS, hasta: null }])
  assert.equal(resultado.nuevas, 1)
  assert.deepEqual(llamadas.actividad[0].map((p) => p.id), [SESION.id])
  assert.deepEqual(almacen.filas.get('cs_live_ya').fila, { marca: 'intacta' })
  assert.equal(almacen.filas.size, 2)
})

test('sincronizar: mientras haya una pantalla de pago abierta, le sigue preguntando a Stripe por ella hasta saber cómo terminó', async () => {
  const venta = guardada('cs_live_venta', { creada: CREADA - DIA })
  const abierta = guardada('cs_live_abierta', { creada: CREADA - 20 * DIA, estado: 'abierta', pais: null, completa: false, persona: 'GA1.1.9.9' })
  const { sincronizar, almacen, llamadas } = piezas({
    guardadas: [venta, abierta],
    // Stripe ya la venció.
    sesiones: [{ id: 'cs_live_abierta', creada: abierta.creada, estado: 'vencida', importe: 10000, moneda: 'mxn', pais: null, persona: 'GA1.1.9.9' }],
  })

  const resultado = await sincronizar()

  // Sin la abierta habría pedido desde una semana antes de la venta; con ella, desde un minuto antes de la abierta.
  assert.deepEqual(llamadas.stripe, [{ desde: CREADA - 20 * DIA - MINUTO, hasta: null }])
  assert.equal(resultado.nuevas, 0)
  assert.deepEqual(llamadas.actividad[0], [{ id: 'cs_live_abierta', persona: 'GA1.1.9.9' }])

  const cerrada = almacen.filas.get('cs_live_abierta')
  assert.deepEqual([cerrada.estado, cerrada.completa, cerrada.fila.pago.resultado], ['vencida', true, 'sin pagar'])
  assert.equal(almacen.filas.get('cs_live_venta'), venta, 'la venta ni se toca')

  // Ya sin ninguna abierta, vuelve a la ventana de una semana.
  await sincronizar({ forzar: true })
  assert.deepEqual(llamadas.stripe[1], { desde: CREADA - DIA - MARGEN_HACIA_ATRAS, hasta: null })
})

test('sincronizar: sin nada que armar no abre la base de actividad', async () => {
  const { sincronizar, llamadas } = piezas({ guardadas: [guardada(SESION.id)] })

  const resultado = await sincronizar()

  assert.equal(resultado.actividad, null)
  assert.equal(resultado.nuevas, 0)
  assert.equal(llamadas.actividad.length, 0)
})

test('sincronizar: una abierta que ya pagó pasa a ser venta, y el identificador de la persona no se vuelve a tomar de Stripe', async () => {
  // El identificador se vació para atender una solicitud de borrado; Stripe lo sigue teniendo.
  const abierta = guardada('cs_live_abierta', { creada: CREADA + 2 * DIA - 2 * HORA, estado: 'abierta', pais: null, persona: null, completa: false, fila: { pago: { resultado: 'abierta' } } })
  const { sincronizar, almacen, llamadas } = piezas({
    guardadas: [abierta],
    sesiones: [{ id: 'cs_live_abierta', creada: abierta.creada, estado: 'pagada', importe: 10000, moneda: 'mxn', pais: 'MX', persona: 'GA1.1.de.stripe' }],
  })

  const resultado = await sincronizar()

  assert.equal(resultado.nuevas, 0)
  assert.deepEqual(llamadas.actividad[0], [{ id: 'cs_live_abierta', persona: null }])

  const venta = almacen.filas.get('cs_live_abierta')
  assert.deepEqual([venta.estado, venta.pais, venta.persona, venta.completa], ['pagada', 'MX', null, false])
  assert.equal(venta.fila.pago.resultado, 'pagada')
  assert.equal(venta.fila.pago.pais_del_pago, 'MX')
  assert.equal(venta.fila.recorrido.estado, 'sin-identificador')
  assert.equal(JSON.stringify(venta).includes('GA1.1.de.stripe'), false)
})

test('sincronizar: el país de facturación solo se guarda de quien pagó, aunque Stripe lo traiga de quien no', async () => {
  // Stripe puede tener el país de quien alcanzó a escribir su dirección y no pagó.
  const abierta = { ...VENCIDA, id: 'cs_live_con_direccion', creada: CREADA + 2 * DIA - 2 * HORA, estado: 'abierta', pais: 'MX' }
  const vencida = { ...VENCIDA, creada: CREADA - HORA, pais: 'US' }
  let deStripe = [SESION, abierta, vencida]
  const { sincronizar, almacen } = piezas({ stripe: () => ({ estado: 'ok', sesiones: deStripe, incompleto: false, faltaHasta: null }) })

  await sincronizar()

  for (const id of [abierta.id, vencida.id]) {
    assert.equal(almacen.filas.get(id).pais, null, id)
    assert.equal(almacen.filas.get(id).fila.pago.pais_del_pago, null, id)
  }
  assert.equal(almacen.filas.get(SESION.id).pais, 'MX')
  assert.equal(almacen.filas.get(SESION.id).fila.pago.pais_del_pago, 'MX')

  // La que seguía abierta paga: ahora sí se guarda su país. Y la vencida, que Stripe vuelve a
  // entregar con su país, no cuenta como cambiada: no se rearma en cada pasada.
  const vencidaAntes = almacen.filas.get(vencida.id)
  deStripe = [SESION, { ...abierta, estado: 'pagada' }, vencida]
  await sincronizar({ forzar: true })

  const pagada = almacen.filas.get(abierta.id)
  assert.deepEqual([pagada.estado, pagada.pais, pagada.fila.pago.pais_del_pago], ['pagada', 'MX', 'MX'])
  assert.equal(almacen.filas.get(vencida.id), vencidaAntes, 'la vencida, intacta')
})

test('sincronizar: una ya anotada y terminada no se toca aunque Stripe la vuelva a entregar igual', async () => {
  // Incluso si su identificador se vació y Stripe lo sigue trayendo.
  const terminada = guardada(SESION.id, { persona: null, fila: { marca: 'intacta' } })
  const { sincronizar, almacen, llamadas } = piezas({ guardadas: [terminada] })

  await sincronizar()

  assert.equal(almacen.filas.get(SESION.id), terminada)
  assert.equal(llamadas.actividad.length, 0)
})

test('sincronizar: si Stripe no responde rearma las que quedaron sin terminar, y deja las del formato anterior para cuando responda', async () => {
  const pendiente = guardada('cs_live_pendiente', { creada: CREADA - 3 * DIA, importe: 20000, persona: 'GA1.1.9.9', fila: { recorrido: { estado: 'sin-acceso' } }, completa: false })
  const vieja = guardada('cs_live_version_vieja', { creada: CREADA - 5 * DIA, importe: 600, moneda: 'usd', pais: 'US', persona: null, fila: filaV1(), version: VERSION - 1 })
  const { sincronizar, almacen, llamadas } = piezas({
    guardadas: [pendiente, vieja],
    stripe: (_, llamada) => (llamada === 1 ? { estado: 'error' } : NADA_NUEVO),
  })

  const resultado = await sincronizar()

  assert.deepEqual(resultado, { estado: 'ok', stripe: 'error', incompleto: false, actividad: 'ok', nuevas: 0, leidoEn: CREADA + 2 * DIA })
  // Habiendo una fila del formato anterior se pide todo el historial: antes solo se anotaban las ventas.
  assert.deepEqual(llamadas.stripe, [{ desde: null, hasta: null }])
  assert.deepEqual(llamadas.actividad[0], [{ id: 'cs_live_pendiente', persona: 'GA1.1.9.9' }])

  const rearmada = almacen.filas.get('cs_live_pendiente')
  assert.equal(rearmada.completa, true)
  assert.equal(rearmada.fila.recorrido.estado, 'conocido')
  assert.equal(rearmada.fila.pago.importe, 200)
  // La del formato anterior sigue igual: si pasara al de hoy sin haber leído Stripe, las llegadas
  // sin pago de antes ya no se pedirían nunca.
  assert.equal(almacen.filas.get('cs_live_version_vieja'), vieja)

  // Cuando Stripe responde, se vuelve a pedir todo y entonces sí se pone al día.
  await sincronizar({ forzar: true })
  assert.deepEqual(llamadas.stripe[1], { desde: null, hasta: null })
  assert.deepEqual(llamadas.actividad[1], [{ id: 'cs_live_version_vieja', persona: null }])
  assert.equal(almacen.filas.get('cs_live_version_vieja').version, VERSION)
  assert.equal(almacen.filas.get('cs_live_version_vieja').fila.pago.moneda, 'USD')

  // Y de ahí en adelante, solo la última semana.
  await sincronizar({ forzar: true })
  assert.deepEqual(llamadas.stripe[2], { desde: CREADA - 3 * DIA - MARGEN_HACIA_ATRAS, hasta: null })
})

test('sincronizar: si la base de actividad no se deja leer, la llegada se anota igual y queda pendiente', async () => {
  const { sincronizar, almacen } = piezas({ sesiones: [SESION, { ...VENCIDA, creada: CREADA - HORA }], lectura: { estado: 'sin-acceso' } })

  const resultado = await sincronizar()

  assert.equal(resultado.actividad, 'sin-acceso')
  assert.equal(resultado.nuevas, 2)
  for (const id of [SESION.id, VENCIDA.id]) {
    const anotada = almacen.filas.get(id)
    assert.equal(anotada.completa, false)
    assert.equal(anotada.fila.recorrido.estado, 'sin-acceso')
    assert.equal(anotada.persona, 'GA1.1.111.222')
  }
})

test('sincronizar: sin la base de actividad no pisa el recorrido que una fila ya tenía, pero sí la pone al día con el formato y con lo que dice Stripe', async () => {
  const conRecorrido = { estado: 'conocido', eventos: 7 }
  // Reciente: sin terminar, pero ya con lo que hizo la persona. Stripe dice lo mismo: no se toca.
  const reciente = guardada('cs_live_reciente', { creada: CREADA - HORA, persona: 'GA1.1.9.9', fila: { version: VERSION, pago: { resultado: 'pagada' }, recorrido: conRecorrido }, completa: false })
  // Del formato anterior: pasa al de hoy conservando lo que tiene.
  const vieja = guardada('cs_live_version_vieja', { creada: CREADA - 5 * DIA, importe: 600, moneda: 'usd', pais: 'US', persona: 'GA1.1.8.8', fila: filaV1(), version: VERSION - 1 })
  // Seguía abierta y Stripe dice que ya venció.
  const abierta = guardada('cs_live_abierta', {
    creada: CREADA - 2 * DIA,
    estado: 'abierta',
    pais: null,
    persona: 'GA1.1.7.7',
    completa: false,
    fila: { version: VERSION, pago: { clave: 'x', resultado: 'abierta', volvio_al_sitio: true, segundos_hasta_pagar: null, segundos_hasta_volver: 50 }, recorrido: conRecorrido },
  })
  const deStripe = ({ sesion, fila, completa, version, ...columnas }) => ({ id: sesion, ...columnas })
  const { sincronizar, almacen } = piezas({
    guardadas: [reciente, vieja, abierta],
    sesiones: [SESION, deStripe(reciente), deStripe(vieja), { ...deStripe(abierta), estado: 'vencida' }],
    lectura: { estado: 'sin-acceso' },
  })

  const resultado = await sincronizar()

  assert.equal(resultado.actividad, 'sin-acceso')
  assert.equal(resultado.nuevas, 1)
  assert.equal(almacen.filas.get('cs_live_reciente'), reciente, 'intacta')

  const alDia = almacen.filas.get('cs_live_version_vieja')
  assert.deepEqual([alDia.version, alDia.completa, alDia.estado, alDia.persona], [VERSION, false, 'pagada', 'GA1.1.8.8'])
  assert.deepEqual(alDia.fila.recorrido, { clic_anotado: null, ...filaV1().recorrido }, 'su recorrido se conserva')
  assert.equal(alDia.fila.venta, undefined)
  assert.deepEqual(alDia.fila.pago, {
    ...filaV1().venta,
    clave: 'cs_live_version_vieja'.slice(-12),
    resultado: 'pagada',
    fecha_utc: new Date(vieja.creada).toISOString().slice(0, 19) + 'Z',
    dia: '2026-12-16',
    dia_de_la_semana: 'miércoles',
    importe: 6,
    moneda: 'USD',
    pais_del_pago: 'US',
  })
  assert.equal(alDia.fila.contexto.dispositivo, null)
  assert.equal(alDia.fila.contexto.idioma, 'es')

  const vencida = almacen.filas.get('cs_live_abierta')
  assert.deepEqual([vencida.estado, vencida.completa, vencida.version], ['vencida', false, VERSION])
  assert.equal(vencida.fila.pago.resultado, 'sin pagar')
  assert.equal(vencida.fila.pago.volvio_al_sitio, null, 'cambió cómo terminó: lo del regreso ya no vale hasta rearmarla')
  assert.equal(vencida.fila.pago.segundos_hasta_volver, null)
  assert.deepEqual(vencida.fila.recorrido, conRecorrido)

  assert.equal(almacen.filas.get(SESION.id).fila.recorrido.estado, 'sin-acceso')
  assert.equal(almacen.filas.get(SESION.id).completa, false)
})

test('sincronizar: al atender un borrado de datos (identificador vaciado y fila marcada sin terminar) la fila se rearma sin recorrido ni identificador', async () => {
  // Así queda la fila después del UPDATE que describe COOKIES.md: sin `persona` y con `completa` en falso.
  const borrada = guardada('cs_live_de_quien_pidio_borrar', {
    creada: CREADA - 40 * DIA,
    persona: null,
    fila: { recorrido: { estado: 'conocido', eventos: 12 }, origen: { primera_utm_term: 'algo' } },
    completa: false,
  })
  // Lo mismo con una llegada suya que no terminó en pago.
  const borradaSinPago = guardada('cs_live_su_intento_sin_pago', {
    creada: CREADA - 41 * DIA,
    estado: 'vencida',
    pais: null,
    persona: null,
    fila: { pago: { volvio_al_sitio: true, segundos_hasta_volver: 30 }, recorrido: { estado: 'conocido', eventos: 9 } },
    completa: false,
  })
  // En la base de actividad ya no queda nada suyo: ni eventos ni las compras con el número de la sesión.
  const lectura = { estado: 'ok', porSesion: new Map([borrada, borradaSinPago].map((b) => [b.sesion, { persona: null, eventos: [], deLaSesion: [] }])) }
  const { sincronizar, almacen, llamadas } = piezas({ guardadas: [borrada, borradaSinPago], sesiones: [], lectura })

  await sincronizar()

  assert.deepEqual(llamadas.actividad[0], [
    { id: borradaSinPago.sesion, persona: null },
    { id: borrada.sesion, persona: null },
  ])
  const rearmada = almacen.filas.get(borrada.sesion)
  assert.equal(rearmada.persona, null)
  assert.equal(rearmada.completa, true, 'ya no se vuelve a armar')
  assert.equal(rearmada.fila.recorrido.estado, 'sin-identificador')
  assert.equal(rearmada.fila.recorrido.eventos, null)
  assert.equal(rearmada.fila.origen.primera_utm_term, null)
  // Lo del pago (cuándo, cuánto, con qué banderas) se conserva.
  assert.equal(rearmada.fila.pago.importe, 100)
  assert.deepEqual(rearmada.fila.banderas, { sell: true, verbose: null, momento: borrada.creada })

  const sinPago = almacen.filas.get(borradaSinPago.sesion)
  assert.deepEqual([sinPago.persona, sinPago.completa, sinPago.estado], [null, true, 'vencida'])
  assert.equal(sinPago.fila.recorrido.estado, 'sin-identificador')
  assert.equal(sinPago.fila.pago.resultado, 'sin pagar')
  assert.equal(sinPago.fila.pago.volvio_al_sitio, null)
  assert.equal(sinPago.fila.pago.segundos_hasta_volver, null)
})

test('sincronizar: un borrado de datos surte efecto aunque la base de actividad no se deje leer: la fila sin identificador pierde su recorrido de inmediato', async () => {
  // Así queda la fila después del UPDATE que describe COOKIES.md: sin `persona` y con `completa` en falso.
  const borrada = guardada('cs_live_de_quien_pidio_borrar', {
    creada: CREADA - 40 * DIA,
    persona: null,
    fila: {
      version: VERSION,
      pago: { resultado: 'pagada', volvio_al_sitio: true, segundos_hasta_pagar: 40, segundos_hasta_volver: 55 },
      recorrido: { estado: 'conocido', eventos: 12 },
      origen: { primera_utm_term: 'algo-que-buscó' },
      contexto: { idioma: 'es' },
    },
    completa: false,
  })
  // La de otra persona, también sin terminar, conserva lo suyo: su identificador sigue ahí.
  const ajena = guardada('cs_live_de_otra_persona', {
    creada: CREADA + 2 * DIA - HORA,
    persona: 'GA1.1.9.9',
    fila: { version: VERSION, pago: { resultado: 'pagada' }, recorrido: { estado: 'conocido', eventos: 7 } },
    completa: false,
  })
  const lectura = { estado: 'sin-acceso' }
  const { sincronizar, almacen } = piezas({ guardadas: [borrada, ajena], sesiones: [], lectura })

  const resultado = await sincronizar()

  assert.equal(resultado.actividad, 'sin-acceso')
  const rearmada = almacen.filas.get(borrada.sesion)
  assert.deepEqual([rearmada.persona, rearmada.completa, rearmada.estado], [null, false, 'pagada'])
  assert.equal(rearmada.fila.recorrido.estado, 'sin-acceso')
  assert.equal(rearmada.fila.recorrido.eventos, null)
  assert.equal(rearmada.fila.origen.primera_utm_term, null)
  assert.equal(rearmada.fila.contexto.idioma, null)
  assert.equal(rearmada.fila.pago.volvio_al_sitio, null)
  assert.equal(rearmada.fila.pago.segundos_hasta_volver, null)
  assert.equal(JSON.stringify(rearmada).includes('algo-que-buscó'), false)
  // Lo del pago (cuándo, cuánto, con qué banderas) se conserva.
  assert.equal(rearmada.fila.pago.importe, 100)
  assert.deepEqual(rearmada.fila.banderas, { sell: true, verbose: null, momento: borrada.creada })

  assert.equal(almacen.filas.get(ajena.sesion), ajena, 'la de otra persona, intacta')

  // Cuando la base vuelve a leerse (ya sin nada de quien pidió el borrado), su fila queda terminada.
  lectura.estado = 'ok'
  lectura.porSesion = new Map([
    [borrada.sesion, { persona: null, eventos: [], deLaSesion: [] }],
    [ajena.sesion, { persona: ajena.persona, eventos: [ev('buy_click', ajena.creada - 1000)], deLaSesion: [] }],
  ])
  await sincronizar({ forzar: true })

  const alFinal = almacen.filas.get(borrada.sesion)
  assert.deepEqual([alFinal.persona, alFinal.completa], [null, true])
  assert.equal(alFinal.fila.recorrido.estado, 'sin-identificador')
  assert.equal(almacen.filas.get(ajena.sesion).fila.recorrido.estado, 'conocido')
})

test('sincronizar: sin la llave de Stripe no truena y lo dice', async () => {
  const { sincronizar, almacen } = piezas({ stripe: { estado: 'sin-llave' } })

  assert.deepEqual(await sincronizar(), { estado: 'ok', stripe: 'sin-llave', incompleto: false, actividad: null, nuevas: 0, leidoEn: CREADA + 2 * DIA })
  assert.equal(almacen.filas.size, 0)
})

test('sincronizar: si Stripe no alcanzó a entregar todo lo avisa, y la siguiente pasada sigue donde se quedó', async () => {
  const masVieja = { ...VENCIDA, id: 'cs_live_mas_vieja', creada: CREADA - 40 * DIA }
  const respuestas = [
    // Primera pasada: llegó al tope de páginas; de un día antes de la venta hacia atrás quedó sin leer.
    { estado: 'ok', sesiones: [SESION], incompleto: true, faltaHasta: CREADA - DIA },
    // Segunda pasada: lo nuevo…
    { estado: 'ok', sesiones: [SESION], incompleto: false, faltaHasta: null },
    // …y lo que había quedado pendiente (Stripe puede repetir una sesión entre páginas: cuenta una vez).
    { estado: 'ok', sesiones: [masVieja, masVieja], incompleto: false, faltaHasta: null },
  ]
  const { sincronizar, almacen, llamadas } = piezas({ stripe: (_, llamada) => respuestas[llamada - 1] ?? NADA_NUEVO })

  const primera = await sincronizar()
  assert.equal(primera.incompleto, true)
  assert.equal(primera.nuevas, 1)
  assert.deepEqual(llamadas.stripe, [{ desde: null, hasta: null }])

  const segunda = await sincronizar({ forzar: true })
  assert.equal(segunda.incompleto, false)
  assert.equal(segunda.nuevas, 1)
  assert.deepEqual(llamadas.stripe.slice(1), [
    { desde: CREADA - MARGEN_HACIA_ATRAS, hasta: null },
    { desde: null, hasta: CREADA - DIA },
  ])
  assert.deepEqual([...almacen.filas.keys()].sort(), [SESION.id, masVieja.id].sort())

  // Ya no queda nada por retomar: una sola pregunta.
  await sincronizar({ forzar: true })
  assert.equal(llamadas.stripe.length, 4)
})

test('sincronizar: si falla la lectura de lo que había quedado pendiente, lo sigue debiendo', async () => {
  const masVieja = { ...VENCIDA, id: 'cs_live_mas_vieja', creada: CREADA - 40 * DIA }
  const respuestas = [
    { estado: 'ok', sesiones: [SESION], incompleto: true, faltaHasta: CREADA - DIA },
    NADA_NUEVO,
    { estado: 'error' },
    NADA_NUEVO,
    { estado: 'ok', sesiones: [masVieja], incompleto: false, faltaHasta: null },
  ]
  const { sincronizar, almacen, llamadas } = piezas({ stripe: (_, llamada) => respuestas[llamada - 1] ?? NADA_NUEVO })

  await sincronizar()
  const segunda = await sincronizar({ forzar: true })
  assert.equal(segunda.stripe, 'ok')
  assert.equal(segunda.incompleto, true, 'sigue faltando')
  assert.equal(almacen.filas.has(masVieja.id), false)

  const tercera = await sincronizar({ forzar: true })
  assert.equal(tercera.incompleto, false)
  assert.deepEqual(llamadas.stripe[4], { desde: null, hasta: CREADA - DIA })
  assert.equal(almacen.filas.has(masVieja.id), true)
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

test('sincronizar: un fallo al poner al día el historial no impide anotar la llegada', async () => {
  const almacen = almacenDePrueba()
  const sincronizar = crearSincronizadorDeVentas({
    leerSesiones: async () => ({ estado: 'ok', sesiones: [SESION], incompleto: false, faltaHasta: null }),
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

test('almacén: guarda cada llegada con su estado, reemplaza conservando la fecha en que se anotó, y las devuelve de la más nueva a la más vieja', () => {
  const { db, sqlite } = baseDePrueba()
  const almacen = crearAlmacenDeVentas(db)
  const llegada = { sesion: 'cs_live_1', creada: 1000, estado: 'abierta', importe: 10000, moneda: 'mxn', pais: null, persona: 'p1', fila: { pago: { clave: 'uno' } }, completa: false, version: VERSION }

  almacen.guardar(llegada)
  sqlite.prepare("UPDATE ventas SET anotada_en = '2026-01-01 00:00:00'").run()
  // Ya pagó: la misma sesión, con otro estado.
  almacen.guardar({ ...llegada, estado: 'pagada', pais: 'MX', fila: { pago: { clave: 'uno', rearmada: true } }, completa: true, persona: 'p1-nueva' })
  almacen.guardar({ sesion: 'cs_live_2', creada: 2000, estado: 'vencida', importe: null, moneda: null, pais: null, persona: null, fila: { pago: { clave: 'dos' } }, completa: true, version: VERSION })
  almacen.guardar({ sesion: 'cs_live_3', creada: 3000, estado: 'abierta', importe: 500, moneda: 'usd', pais: null, persona: 'p3', fila: { pago: { clave: 'tres' } }, completa: false, version: VERSION })

  assert.deepEqual(
    almacen.resumen().sort((a, b) => a.creada - b.creada),
    [
      { sesion: 'cs_live_1', creada: 1000, estado: 'pagada', importe: 10000, moneda: 'mxn', pais: 'MX', persona: 'p1-nueva', completa: true, version: VERSION },
      { sesion: 'cs_live_2', creada: 2000, estado: 'vencida', importe: null, moneda: null, pais: null, persona: null, completa: true, version: VERSION },
      { sesion: 'cs_live_3', creada: 3000, estado: 'abierta', importe: 500, moneda: 'usd', pais: null, persona: 'p3', completa: false, version: VERSION },
    ]
  )

  const uno = { sesion: 'cs_live_1', creada: 1000, estado: 'pagada', persona: 'p1-nueva', importe: 10000, moneda: 'mxn', fila: { pago: { clave: 'uno', rearmada: true } }, completa: true }
  const dos = { sesion: 'cs_live_2', creada: 2000, estado: 'vencida', persona: null, importe: null, moneda: null, fila: { pago: { clave: 'dos' } }, completa: true }
  const tres = { sesion: 'cs_live_3', creada: 3000, estado: 'abierta', persona: 'p3', importe: 500, moneda: 'usd', fila: { pago: { clave: 'tres' } }, completa: false }

  assert.deepEqual(almacen.todas(), [tres, dos, uno])
  assert.deepEqual(almacen.todas({ pagadas: true }), [uno])
  // Las que no pagaron: las vencidas y las que siguen abiertas.
  assert.deepEqual(almacen.todas({ pagadas: false }), [tres, dos])
  assert.deepEqual(almacen.todas({ pagadas: false, limite: 1 }), [tres])
  assert.deepEqual(almacen.todas({ limite: 2 }), [tres, dos])

  assert.deepEqual(almacen.fila('cs_live_1'), { pago: { clave: 'uno', rearmada: true } })
  assert.equal(almacen.fila('cs_live_no_existe'), null)
  assert.equal(sqlite.prepare("SELECT anotada_en FROM ventas WHERE sesion = 'cs_live_1'").get().anotada_en, '2026-01-01 00:00:00')
})

test('almacén: una fila ilegible se salta sin tumbar la lista, y una anotada antes de existir el estado cuenta como venta', () => {
  const { db, sqlite } = baseDePrueba()
  const almacen = crearAlmacenDeVentas(db)
  almacen.guardar({ sesion: 'cs_live_buena', creada: 1, estado: 'vencida', importe: 1, moneda: 'mxn', pais: null, persona: null, fila: { ok: true }, completa: true, version: VERSION })
  sqlite.prepare("INSERT INTO ventas (sesion, creada, fila, version) VALUES ('cs_live_rota', 2, '{no es json', 1)").run()
  // Así se guardaba antes de la columna `estado`: todas eran ventas.
  sqlite.prepare("INSERT INTO ventas (sesion, creada, fila, version) VALUES ('cs_live_de_antes', 3, '{}', 1)").run()

  assert.deepEqual(
    almacen.todas().map((v) => v.sesion),
    ['cs_live_de_antes', 'cs_live_buena']
  )
  assert.equal(almacen.fila('cs_live_rota'), null)
  assert.deepEqual(
    almacen.todas({ pagadas: true }).map((v) => [v.sesion, v.estado]),
    [['cs_live_de_antes', 'pagada']]
  )
  assert.equal(almacen.resumen().find((v) => v.sesion === 'cs_live_de_antes').estado, 'pagada')
})

test('la sincronización completa sobre el almacén de verdad, y la vista que va a la página', async () => {
  const { db } = baseDePrueba()
  const almacen = crearAlmacenDeVentas(db)
  // El mismo navegador lo había intentado dos horas antes sin pagar; y otro llegó sin identificador.
  const intento = { ...VENCIDA, creada: CREADA - 2 * HORA }
  const anonima = { ...VENCIDA, id: 'cs_live_sin_identificador_xx', creada: CREADA - 5 * HORA, persona: null }
  const sincronizar = crearSincronizadorDeVentas({
    leerSesiones: async () => ({ estado: 'ok', sesiones: [SESION, intento, anonima], incompleto: false, faltaHasta: null }),
    almacen,
    historial: { ponerAlDia: () => 0, valoresEn: () => ({ sell: true }) },
    leerActividad: (pedidas) => ({ estado: 'ok', porSesion: new Map(pedidas.map((p) => [p.id, { persona: p.persona, eventos: [], deLaSesion: [] }])) }),
    clavesDeFlags: () => ['sell'],
    ahora: () => CREADA + 2 * DIA,
  })

  await sincronizar()
  await sincronizar({ forzar: true })

  assert.deepEqual(totalesDe(almacen.resumen()), { llegadas: 3, pagadas: 1, sinPagar: 2, abiertas: 0 })

  const ventas = armarVistaDeVentas(almacen.todas({ pagadas: true }), formatearImporte, almacen.resumen())
  assert.equal(ventas.length, 1)
  assert.equal(ventas[0].completa, true)
  assert.deepEqual(ventas[0].textos, {
    cuando: 'lunes 21 dic 2026, 22:05',
    importe: '$100 MXN',
    pais: 'México',
    paisDelVisitante: null,
    paisPorIp: null,
    primeraActividad: null,
  })
  assert.equal(ventas[0].fila.pago.clave, SESION.id.slice(-12))
  assert.deepEqual([ventas[0].fila.pago.intentos_anteriores, ventas[0].fila.pago.compro_despues], [1, false])

  const sinPagar = armarVistaDeVentas(almacen.todas({ pagadas: false }), formatearImporte, almacen.resumen())
  assert.deepEqual(
    sinPagar.map((llegada) => [llegada.fila.pago.clave, llegada.fila.pago.resultado, llegada.fila.pago.intentos_anteriores, llegada.fila.pago.compro_despues]),
    [
      [intento.id.slice(-12), 'sin pagar', 0, true],
      [anonima.id.slice(-12), 'sin pagar', null, null],
    ]
  )
  assert.equal(sinPagar[0].textos.importe, '$100 MXN')
  assert.equal(sinPagar[0].textos.pais, null)

  assert.equal(fechaParaLeer('2026-12-22T04:05:06Z'), 'lunes 21 dic 2026, 22:05')
  assert.equal(fechaParaLeer(null), null)
  assert.equal(fechaParaLeer('no es fecha'), null)

  const volcado = JSON.stringify([ventas, sinPagar])
  for (const sesion of [SESION, intento, anonima]) assert.equal(volcado.includes(sesion.id), false, 'el número de la sesión no va a la página')
  assert.equal(volcado.includes('GA1.1.111.222'), false, 'ni el identificador de la persona')
})

// ── La vista ─────────────────────────────────────────────────────────────────────────────────

test('armarVistaDeVentas: de las demás llegadas del mismo navegador salen los intentos anteriores y si compró después', () => {
  const llegada = (creada, estado, persona) => ({
    sesion: `cs_${creada}`,
    creada,
    estado,
    persona,
    importe: 10000,
    moneda: 'mxn',
    completa: true,
    fila: { version: VERSION, pago: { clave: `c${creada}`, resultado: RESULTADOS[estado], dia: '2026-12-21', hora: '22:05', dia_de_la_semana: 'lunes', pais_del_pago: null }, recorrido: {}, contexto: {} },
  })
  const todas = [
    llegada(1000, 'vencida', 'A'),
    llegada(2000, 'abierta', 'A'),
    llegada(3000, 'pagada', 'A'),
    llegada(4000, 'vencida', 'A'),
    llegada(5000, 'pagada', 'B'),
    llegada(6000, 'vencida', null),
  ]

  const vista = armarVistaDeVentas(todas, formatearImporte)
  const de = (i) => [vista[i].fila.pago.intentos_anteriores, vista[i].fila.pago.compro_despues]

  assert.deepEqual(de(0), [0, true])
  assert.deepEqual(de(1), [1, true])
  // La venta: lo había intentado dos veces; después no volvió a comprar (aunque sí a intentarlo).
  assert.deepEqual(de(2), [2, false])
  assert.deepEqual(de(3), [2, false])
  assert.deepEqual(de(4), [0, false])
  // Sin identificador no se sabe: vacío, no cero.
  assert.deepEqual(de(5), [null, null])

  // Con solo una parte de las filas a la vista, las cuentas salen de todas las anotadas.
  const resumen = todas.map(({ creada, persona, estado }) => ({ creada, persona, estado }))
  const [sola] = armarVistaDeVentas([todas[2]], formatearImporte, resumen)
  assert.deepEqual([sola.fila.pago.intentos_anteriores, sola.fila.pago.compro_despues], [2, false])

  // Lo guardado no se toca: estos dos datos solo existen en la vista.
  assert.equal('intentos_anteriores' in todas[0].fila.pago, false)
  assert.equal(JSON.stringify(vista).includes('"persona"'), false)
})

test('armarVistaDeVentas: una fila guardada con el formato anterior se muestra con el de hoy', () => {
  const vieja = { sesion: 'cs_live_v1', creada: CREADA, estado: 'pagada', persona: null, importe: 10000, moneda: 'mxn', completa: true, fila: filaV1() }

  const [vista] = armarVistaDeVentas([vieja], formatearImporte)

  assert.equal(vista.fila.version, VERSION)
  assert.equal(vista.fila.venta, undefined)
  assert.deepEqual(vista.fila.pago, { ...filaV1().venta, resultado: 'pagada', intentos_anteriores: null, compro_despues: null })
  assert.equal(vista.fila.contexto.dispositivo, null)
  assert.equal(vista.fila.contexto.idioma, 'es')
  assert.deepEqual(vista.textos, {
    cuando: 'lunes 21 dic 2026, 22:05',
    importe: '$100 MXN',
    pais: 'México',
    paisDelVisitante: 'México',
    paisPorIp: null,
    primeraActividad: 'lunes 21 dic 2026, 22:00',
  })
})

test('totalesDe: cuántas llegadas hay de cada clase', () => {
  assert.deepEqual(totalesDe([]), { llegadas: 0, pagadas: 0, sinPagar: 0, abiertas: 0 })
  assert.deepEqual(
    totalesDe([{ estado: 'pagada' }, { estado: 'vencida' }, { estado: 'vencida' }, { estado: 'abierta' }, {}]),
    // La que no dice su estado es de antes de anotarlo: una venta.
    { llegadas: 5, pagadas: 2, sinPagar: 2, abiertas: 1 }
  )
})

test('cada dato de la fila tiene su columna en la descarga y su explicación en el diccionario', () => {
  const armada = armarFila({
    sesion: VENCIDA,
    banderas: { sell: true },
    clavesDeFlags: ['sell'],
    actividad: actividadDe([ev('organic_visit', CREADA - MINUTO), ev('buy_click', CREADA - 1000)]),
    ahora: CREADA + 2 * DIA,
  }).fila
  const [{ fila }] = armarVistaDeVentas([{ ...guardada(VENCIDA.id, { estado: 'vencida' }), fila: armada }], formatearImporte)
  const columnas = columnasDeVentas([fila], [{ clave: 'sell' }]).map((columna) => columna.nombre)

  assert.deepEqual(Object.keys(fila), ['version', 'pago', 'banderas', 'recorrido', 'origen', 'contexto'])
  for (const bloque of ['pago', 'origen', 'contexto']) {
    for (const campo of Object.keys(fila[bloque])) assert.ok(columnas.includes(campo), `falta la columna de ${bloque}.${campo}`)
  }
  // Del recorrido, tres datos van con otro nombre de columna: el estado, el total y los conteos.
  const conOtroNombre = { estado: 'recorrido', eventos: 'eventos_hasta_pulsar_comprar', veces: 'veces_buy_click' }
  for (const campo of Object.keys(fila.recorrido)) assert.ok(columnas.includes(conOtroNombre[campo] ?? campo), `falta la columna de recorrido.${campo}`)
  assert.ok(columnas.includes('bandera_sell'))

  for (const bloque of ['pago', 'recorrido', 'contexto']) {
    for (const campo of Object.keys(fila[bloque])) assert.equal(typeof DICCIONARIO[bloque][campo], 'string', `falta explicar ${bloque}.${campo}`)
  }
  // Las de campaña se explican juntas, por visita.
  for (const campo of Object.keys(fila.origen)) {
    const explicado = Object.hasOwn(DICCIONARIO.origen, campo) || Object.hasOwn(DICCIONARIO.origen, campo.replace(/_utm_.*$/, '_utm'))
    assert.ok(explicado, `falta explicar origen.${campo}`)
  }
  assert.equal(typeof DICCIONARIO.banderas, 'string')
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

test('leerSesionesDelSitio: trae las pagadas, las vencidas y las abiertas de este sitio, solo con GET y con lo mínimo', async () => {
  const { pedidos, fetchFn } = stripeDePrueba([
    {
      has_more: false,
      data: [
        sesionDeStripe('cs_live_1'),
        sesionDeStripe('cs_live_otro_sitio', { metadata: { sitio: 'splashmix' } }),
        // Completada con un medio de pago que confirma después: todavía no es ni venta ni abandono.
        sesionDeStripe('cs_live_por_confirmar', { payment_status: 'unpaid' }),
        sesionDeStripe('cs_live_gratis', { payment_status: 'no_payment_required', metadata: { sitio: 'svelte-geo' } }),
        sesionDeStripe('cs_live_vencida', { status: 'expired', payment_status: 'unpaid', customer_details: null }),
        sesionDeStripe('cs_live_abierta', { status: 'open', payment_status: 'unpaid', customer_details: null, metadata: { sitio: 'svelte-geo' } }),
      ],
    },
  ])

  const lectura = await leerSesionesDelSitio({ clave: ' rk_live_x ', fetchFn })

  const creada = Math.floor(CREADA / 1000) * 1000
  assert.deepEqual(lectura, {
    estado: 'ok',
    incompleto: false,
    faltaHasta: null,
    sesiones: [
      { id: 'cs_live_1', creada, estado: 'pagada', importe: 10000, moneda: 'mxn', pais: 'MX', persona: 'GA1.1.111.222' },
      { id: 'cs_live_gratis', creada, estado: 'pagada', importe: 10000, moneda: 'mxn', pais: 'MX', persona: null },
      { id: 'cs_live_vencida', creada, estado: 'vencida', importe: 10000, moneda: 'mxn', pais: null, persona: 'GA1.1.111.222' },
      { id: 'cs_live_abierta', creada, estado: 'abierta', importe: 10000, moneda: 'mxn', pais: null, persona: null },
    ],
  })
  assert.equal(pedidos.length, 1)
  assert.equal(pedidos[0].url.origin + pedidos[0].url.pathname, 'https://api.stripe.com/v1/checkout/sessions')
  // Sin filtro de estado: se piden todas, terminaran como terminaran.
  assert.deepEqual(Object.fromEntries(pedidos[0].url.searchParams), { limit: '100' })
  assert.equal(pedidos[0].opciones.method ?? 'GET', 'GET')
  assert.equal(pedidos[0].opciones.headers.Authorization, 'Bearer rk_live_x')
  assert.equal(JSON.stringify(lectura).includes('example.com'), false)
  assert.equal(JSON.stringify(lectura).includes('Nadie'), false)
})

test('leerSesionesDelSitio: «desde» y «hasta» acotan por fecha de creación (en segundos) y pagina hasta el final', async () => {
  const { pedidos, fetchFn } = stripeDePrueba([
    { has_more: true, data: [sesionDeStripe('cs_live_1'), sesionDeStripe('cs_live_2')] },
    { has_more: false, data: [sesionDeStripe('cs_live_3')] },
  ])

  const lectura = await leerSesionesDelSitio({ clave: 'rk', fetchFn, desde: CREADA - DIA + 999, hasta: CREADA + 999 })

  assert.deepEqual(
    lectura.sesiones.map((s) => s.id),
    ['cs_live_1', 'cs_live_2', 'cs_live_3']
  )
  assert.equal(lectura.incompleto, false)
  for (const pedido of pedidos) {
    assert.equal(pedido.url.searchParams.get('created[gte]'), String(Math.floor((CREADA - DIA + 999) / 1000)))
    assert.equal(pedido.url.searchParams.get('created[lte]'), String(CREADA / 1000))
    assert.equal(pedido.url.searchParams.has('status'), false)
  }
  assert.equal(pedidos[0].url.searchParams.has('starting_after'), false)
  assert.equal(pedidos[1].url.searchParams.get('starting_after'), 'cs_live_2')

  // Sin fechas no manda ninguno de los dos filtros.
  const todo = stripeDePrueba([{ has_more: false, data: [] }])
  await leerSesionesDelSitio({ clave: 'rk', fetchFn: todo.fetchFn })
  assert.deepEqual(Object.fromEntries(todo.pedidos[0].url.searchParams), { limit: '100' })
})

test('leerSesionesDelSitio: se detiene en el tope de páginas, lo avisa y dice hasta dónde llegó', async () => {
  const segundos = Math.floor(CREADA / 1000)
  const { pedidos, fetchFn } = stripeDePrueba([
    { has_more: true, data: [sesionDeStripe('cs_live_1')] },
    // La última que alcanzó a leer es de otro sitio: igual marca hasta dónde llegó.
    { has_more: true, data: [sesionDeStripe('cs_live_2', { created: segundos - 100 }), sesionDeStripe('cs_live_ajena', { created: segundos - 500, metadata: { sitio: 'splashmix' } })] },
    { has_more: true, data: [sesionDeStripe('cs_live_3')] },
  ])

  const lectura = await leerSesionesDelSitio({ clave: 'rk', fetchFn, maxPaginas: 2 })

  assert.equal(lectura.incompleto, true)
  assert.equal(lectura.faltaHasta, (segundos - 500) * 1000)
  assert.equal(lectura.sesiones.length, 2)
  assert.equal(pedidos.length, 2)
})

test('leerSesionesDelSitio: sin llave no pregunta; si Stripe falla responde error', async () => {
  const sinLlave = stripeDePrueba([])
  assert.deepEqual(await leerSesionesDelSitio({ clave: '  ', fetchFn: sinLlave.fetchFn }), { estado: 'sin-llave' })
  assert.equal(sinLlave.pedidos.length, 0)

  const caido = stripeDePrueba(['falla'])
  assert.deepEqual(await leerSesionesDelSitio({ clave: 'rk', fetchFn: caido.fetchFn }), { estado: 'error' })

  // Una página que falla a la mitad no deja una lectura a medias que parezca completa.
  const aMedias = stripeDePrueba([{ has_more: true, data: [sesionDeStripe('cs_live_1')] }, 'falla'])
  assert.deepEqual(await leerSesionesDelSitio({ clave: 'rk', fetchFn: aMedias.fetchFn }), { estado: 'error' })

  const sinRed = await leerSesionesDelSitio({
    clave: 'rk',
    fetchFn: async () => {
      throw new Error('sin red')
    },
  })
  assert.deepEqual(sinRed, { estado: 'error' })
})
