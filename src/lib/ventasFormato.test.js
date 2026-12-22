import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  DICCIONARIO,
  EVENTOS_PRINCIPALES,
  LLEGADAS,
  ROTULOS_DE_EVENTO,
  TIPOS_DE_EVENTO,
  aCsv,
  columnasDeVentas,
  csvDeCambios,
  csvDeVentas,
  jsonDeVentas,
  nombreDeArchivo,
  rotuloDeEvento,
} from './ventasFormato.js'

const veces = (extra = {}) => ({ ...Object.fromEntries(TIPOS_DE_EVENTO.map((t) => [t, 0])), ...extra })

function fila(cambios = {}) {
  return {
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
      segundos_hasta_pagar: 210,
      segundos_hasta_volver: null,
    },
    banderas: { sell: true, 'price-level': 100, 'price-test': '', 'safe-mode': null },
    recorrido: {
      estado: 'conocido',
      eventos: 5,
      veces: veces({ ad_visit: 1, phone_search: 2, sell_pop: 1, buy_click: 1 }),
      primera_actividad_utc: '2026-12-22T04:00:00Z',
      minutos_desde_la_primera_actividad: 5,
      minutos_desde_la_ultima_llegada: 5,
      segundos_de_la_ventana_al_clic: 64,
      dias_con_actividad: 1,
      compras_anteriores: 0,
      camino: [
        { tipo: 'ad_visit', segundos_antes: 306 },
        { tipo: 'phone_search', segundos_antes: 246 },
        { tipo: 'phone_search', segundos_antes: 186 },
        { tipo: 'sell_pop', segundos_antes: 66 },
        { tipo: 'buy_click', segundos_antes: 2 },
      ],
    },
    origen: {
      primera_visita: 'anuncio',
      primera_utm_source: 'google',
      primera_utm_medium: 'cpc',
      primera_utm_campaign: 'geoservices-mx',
      primera_utm_term: 'simulador de rastreo, gratis',
      primera_utm_content: null,
      ultima_visita: 'anuncio',
      ultima_utm_source: 'google',
      ultima_utm_medium: 'cpc',
      ultima_utm_campaign: 'geoservices-mx',
      ultima_utm_term: 'simulador de rastreo, gratis',
      ultima_utm_content: null,
      con_gclid: true,
      con_fbclid: false,
    },
    contexto: { idioma: 'es', pais: 'MX', lada: 52, metodo_de_busqueda: 'phone', pais_por_ip: null, uso_gps: false, zona_horaria: 'America/Mexico_City', hora_local: '22:05' },
    ...cambios,
  }
}

const FLAGS = [
  { clave: 'safe-mode', etiqueta: 'Safe Mode', descripcion: 'Busca por navegador/IP.', grupo: 'Modo', tipo: 'boolean' },
  { clave: 'sell', etiqueta: 'Vender', descripcion: null, grupo: 'Venta', tipo: 'boolean' },
  { clave: 'price-level', etiqueta: 'Nivel de precio', descripcion: 'Qué catálogo se usa.', grupo: 'Venta', tipo: 'number' },
]

/** Parte un CSV sencillo (sin saltos de línea dentro de las celdas) en filas de celdas. */
function leerCsv(texto) {
  return texto
    .replace(/^\uFEFF/, '')
    .trimEnd()
    .split('\r\n')
    .map((linea) => {
      const celdas = []
      let actual = ''
      let entreComillas = false
      for (let i = 0; i < linea.length; i++) {
        const c = linea[i]
        if (entreComillas) {
          if (c === '"' && linea[i + 1] === '"') {
            actual += '"'
            i++
          } else if (c === '"') entreComillas = false
          else actual += c
        } else if (c === '"') entreComillas = true
        else if (c === ',') {
          celdas.push(actual)
          actual = ''
        } else actual += c
      }
      celdas.push(actual)
      return celdas
    })
}

test('cada tipo de evento tiene su rótulo, y los principales existen', () => {
  for (const tipo of TIPOS_DE_EVENTO) assert.equal(typeof ROTULOS_DE_EVENTO[tipo], 'string', tipo)
  for (const tipo of EVENTOS_PRINCIPALES) assert.ok(TIPOS_DE_EVENTO.includes(tipo), tipo)
  for (const tipo of LLEGADAS) assert.ok(TIPOS_DE_EVENTO.includes(tipo), tipo)
  assert.equal(new Set(TIPOS_DE_EVENTO).size, TIPOS_DE_EVENTO.length)
})

test('rotuloDeEvento: el nombre en español, o el tipo tal cual si no tiene uno (aunque se llame como algo heredado)', () => {
  assert.equal(rotuloDeEvento('sell_pop'), 'Vio la ventana de compra')
  assert.equal(rotuloDeEvento('otros'), 'Otros eventos')
  assert.equal(rotuloDeEvento('share_click'), 'share_click')
  assert.equal(rotuloDeEvento('constructor'), 'constructor')
  assert.equal(rotuloDeEvento('toString'), 'toString')
})

test('columnasDeVentas: orden fijo, banderas en el orden del panel y las que no estén al final', () => {
  const nombres = columnasDeVentas([fila()], FLAGS).map((c) => c.nombre)

  assert.deepEqual(nombres.slice(0, 11), [
    'venta',
    'fecha_utc',
    'dia',
    'hora',
    'dia_de_la_semana',
    'importe',
    'moneda',
    'pais_del_pago',
    'volvio_al_sitio',
    'segundos_hasta_pagar',
    'segundos_hasta_volver',
  ])
  assert.deepEqual(nombres.slice(11, 15), ['bandera_safe_mode', 'bandera_sell', 'bandera_price_level', 'bandera_price_test'])
  assert.deepEqual(nombres.slice(15, 17), ['recorrido', 'eventos_antes_de_comprar'])
  assert.deepEqual(
    nombres.slice(17, 17 + TIPOS_DE_EVENTO.length),
    TIPOS_DE_EVENTO.map((t) => `veces_${t}`)
  )
  const trasLosEventos = 17 + TIPOS_DE_EVENTO.length
  assert.deepEqual(nombres.slice(trasLosEventos, trasLosEventos + 6), [
    'primera_actividad_utc',
    'minutos_desde_la_primera_actividad',
    'minutos_desde_la_ultima_llegada',
    'segundos_de_la_ventana_al_clic',
    'dias_con_actividad',
    'compras_anteriores',
  ])
  assert.deepEqual(nombres.slice(-2), ['hora_local', 'camino'], 'el camino, por largo, va al final')
  assert.equal(new Set(nombres).size, nombres.length, 'sin columnas repetidas')
})

test('columnasDeVentas: una bandera o un evento llamado como algo heredado no saca valores de donde no los hay', () => {
  const rara = fila()
  rara.banderas = { ...rara.banderas, constructor: 7 }
  rara.recorrido.veces = { ...rara.recorrido.veces, constructor: 2 }

  const [encabezado, laRara, laNormal] = leerCsv(csvDeVentas([rara, fila()], FLAGS))
  const de = (linea) => Object.fromEntries(encabezado.map((nombre, i) => [nombre, linea[i]]))

  assert.equal(de(laRara).bandera_constructor, '7')
  assert.equal(de(laRara).veces_constructor, '2')
  assert.equal(de(laNormal).bandera_constructor, '', 'la fila que no tiene esa bandera: vacío')
  assert.equal(de(laNormal).veces_constructor, '0', 'la fila que no tuvo ese evento: cero')
})

test('columnasDeVentas: un tipo de evento nuevo agrega su columna, y «otros» va al final de los eventos', () => {
  const conNuevo = fila()
  conNuevo.recorrido.veces = { ...conNuevo.recorrido.veces, otros: 2, share_click: 3 }
  const nombres = columnasDeVentas([fila(), conNuevo], FLAGS).map((c) => c.nombre)
  const inicio = nombres.indexOf('veces_ad_visit')

  assert.deepEqual(nombres.slice(inicio + TIPOS_DE_EVENTO.length, inicio + TIPOS_DE_EVENTO.length + 3), ['veces_share_click', 'veces_otros', 'primera_actividad_utc'])
})

test('csvDeVentas: una línea por venta, con sí/no, números y vacíos donde no se sabe', () => {
  const sinRecorrido = fila({
    recorrido: {
      estado: 'sin-identificador',
      eventos: null,
      veces: null,
      primera_actividad_utc: null,
      minutos_desde_la_primera_actividad: null,
      minutos_desde_la_ultima_llegada: null,
      segundos_de_la_ventana_al_clic: null,
      dias_con_actividad: null,
      compras_anteriores: null,
      camino: null,
    },
  })
  const texto = csvDeVentas([fila(), sinRecorrido], FLAGS)

  assert.equal(texto.charCodeAt(0), 0xfeff, 'empieza con la marca de UTF-8')
  assert.ok(texto.endsWith('\r\n'))

  const [encabezado, primera, segunda] = leerCsv(texto)
  const de = (linea) => Object.fromEntries(encabezado.map((nombre, i) => [nombre, linea[i]]))
  const a = de(primera)
  const b = de(segunda)

  assert.equal(encabezado.length, primera.length)
  assert.equal(encabezado.length, segunda.length)
  assert.equal(a.venta, 'g7H8i9J0kLmN')
  assert.equal(a.importe, '100')
  assert.equal(a.volvio_al_sitio, 'si')
  assert.equal(a.segundos_hasta_volver, '')
  assert.equal(a.bandera_sell, 'si')
  assert.equal(a.bandera_price_level, '100')
  assert.equal(a.bandera_price_test, '')
  assert.equal(a.bandera_safe_mode, '', 'una bandera sin dato queda vacía, no «no»')
  assert.equal(a.recorrido, 'conocido')
  assert.equal(a.veces_phone_search, '2')
  assert.equal(a.veces_map_wait, '0')
  assert.equal(a.primera_utm_term, 'simulador de rastreo, gratis', 'la coma dentro del texto no parte la celda')
  assert.equal(a.con_gclid, 'si')
  assert.equal(a.con_fbclid, 'no')
  assert.equal(a.lada, '52')
  assert.equal(a.uso_gps, 'no')
  assert.equal(a.minutos_desde_la_ultima_llegada, '5')
  assert.equal(a.segundos_de_la_ventana_al_clic, '64')
  assert.equal(a.camino, 'ad_visit > phone_search > phone_search > sell_pop > buy_click')

  assert.equal(b.recorrido, 'sin-identificador')
  assert.equal(b.camino, '', 'sin recorrido no hay camino')
  assert.equal(b.eventos_antes_de_comprar, '')
  assert.equal(b.veces_phone_search, '', 'sin recorrido no se sabe: vacío, no cero')
})

test('aCsv: un texto que una hoja de cálculo leería como fórmula sale con apóstrofo, y las comillas se duplican', () => {
  // La segunda columna solo está para que una celda vacía no deje la línea entera vacía.
  const columnas = [
    { nombre: 'texto', valor: (f) => f },
    { nombre: 'fin', valor: () => 'x' },
  ]
  const lineas = leerCsv(aCsv(columnas, ['=HYPERLINK("http://x","clic")', '+52', '-1+1', '@SUM(A1)', '\tcon tab', 'dice "hola"', 'normal', -5, 0, true, false, null, undefined, NaN]))

  assert.deepEqual(
    lineas.slice(1).map((l) => l[0]),
    ["'=HYPERLINK(\"http://x\",\"clic\")", "'+52", "'-1+1", "'@SUM(A1)", "'\tcon tab", 'dice "hola"', 'normal', '-5', '0', 'si', 'no', '', '', '']
  )
})

test('aCsv: un salto de línea dentro de una celda queda entre comillas', () => {
  const texto = aCsv([{ nombre: 'a', valor: (f) => f }], ['uno\ndos'])

  assert.equal(texto, '\uFEFFa\r\n"uno\ndos"\r\n')
})

test('csvDeCambios: una línea por cambio con el nombre que la bandera tiene en el panel', () => {
  const texto = csvDeCambios(
    [
      { clave: 'sell', valor: true, desde: '2026-11-02T10:00:00Z', origen: 'inicio' },
      { clave: 'price-level', valor: 200, desde: '2026-12-22T12:00:00Z', origen: 'panel' },
      { clave: 'retirada', valor: 'abc', desde: '2026-12-23T12:00:00Z', origen: 'detectado' },
    ],
    FLAGS
  )

  assert.deepEqual(leerCsv(texto), [
    ['desde_utc', 'bandera', 'nombre_en_el_panel', 'valor', 'origen'],
    ['2026-11-02T10:00:00Z', 'sell', 'Vender', 'si', 'inicio'],
    ['2026-12-22T12:00:00Z', 'price-level', 'Nivel de precio', '200', 'panel'],
    ['2026-12-23T12:00:00Z', 'retirada', '', 'abc', 'detectado'],
  ])
})

test('jsonDeVentas: lleva las ventas, el diccionario, las banderas con su nombre y los cambios', () => {
  const cambios = [{ clave: 'sell', valor: true, desde: '2026-11-02T10:00:00Z', origen: 'inicio' }]
  const datos = JSON.parse(jsonDeVentas({ filas: [fila()], flags: FLAGS, cambios, generado: Date.UTC(2026, 11, 22, 18, 0, 0) }))

  assert.equal(datos.generado_utc, '2026-12-22T18:00:00Z')
  assert.equal(typeof datos.que_es, 'string')
  assert.deepEqual(datos.ventas, [fila()])
  assert.deepEqual(datos.cambios_de_banderas, cambios)
  assert.deepEqual(datos.banderas[0], { clave: 'safe-mode', nombre: 'Safe Mode', descripcion: 'Busca por navegador/IP.', grupo: 'Modo', tipo: 'boolean' })
  assert.equal(datos.banderas[1].descripcion, null)
  assert.deepEqual(datos.diccionario, DICCIONARIO)
  assert.deepEqual(Object.keys(datos.origen_de_los_cambios), ['inicio', 'panel', 'detectado'])
})

test('el diccionario explica cada dato de la venta, del recorrido y del contexto', () => {
  const f = fila()

  for (const campo of Object.keys(f.venta)) assert.equal(typeof DICCIONARIO.venta[campo], 'string', `venta.${campo}`)
  for (const campo of Object.keys(f.recorrido)) assert.equal(typeof DICCIONARIO.recorrido[campo], 'string', `recorrido.${campo}`)
  for (const campo of Object.keys(f.contexto)) assert.equal(typeof DICCIONARIO.contexto[campo], 'string', `contexto.${campo}`)
  for (const tipo of TIPOS_DE_EVENTO) assert.ok(DICCIONARIO.recorrido.veces.includes(tipo), tipo)
})

test('nombreDeArchivo lleva la fecha del día', () => {
  assert.equal(nombreDeArchivo('ventas', 'csv', Date.UTC(2026, 11, 22, 23, 59)), 'ventas-geoservices-2026-12-22.csv')
})
