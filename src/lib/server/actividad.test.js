import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import Database from 'better-sqlite3'
import { TOLERANCIA_DEL_RELOJ, crearLectorDeActividad, momentoDe } from './actividad.js'

const carpeta = mkdtempSync(join(tmpdir(), 'actividad-'))
after(() => rmSync(carpeta, { recursive: true, force: true }))

/**
 * Una base con las columnas de map_interactions que importan (las mismas de la API de tracking).
 * `conDispositivo` le agrega las tres de la clase de dispositivo, que la base de verdad puede no tener todavía.
 */
function baseDePrueba(nombre, filas, { conDispositivo = false } = {}) {
  const ruta = join(carpeta, nombre)
  const base = new Database(ruta)
  base.pragma('journal_mode = WAL')
  base.exec(`
    CREATE TABLE map_interactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, search_method TEXT,
      timestamp_utc TEXT, timestamp_user TEXT, timestamp_cdmx TEXT,
      ga_client_id TEXT, phone TEXT, language TEXT, country_iso TEXT, country_code TEXT,
      location_shown_lat REAL, location_shown_lng REAL,
      ip_detection_iso_code TEXT, ip_detection_country_code TEXT, ip_detection_lat REAL, ip_detection_lng REAL,
      gps_detection_iso_code TEXT, gps_detection_country_code TEXT, gps_detection_lat REAL, gps_detection_lng REAL,
      utm_source TEXT, utm_medium TEXT, utm_campaign TEXT, utm_term TEXT, utm_content TEXT, gclid TEXT, fbclid TEXT,
      purchase_value REAL, purchase_currency TEXT, stripe_id TEXT,
      created_at TEXT, updated_at TEXT
    )
  `)
  if (conDispositivo) {
    for (const columna of ['device_type', 'device_os', 'device_browser']) base.exec(`ALTER TABLE map_interactions ADD COLUMN ${columna} TEXT DEFAULT NULL`)
  }
  for (const fila of filas) {
    const columnas = Object.keys(fila)
    base
      .prepare(`INSERT INTO map_interactions (${columnas.join(', ')}) VALUES (${columnas.map(() => '?').join(', ')})`)
      .run(...Object.values(fila))
  }
  base.close()
  return ruta
}

const ms = (texto) => Date.parse(`${texto}Z`)

test('lee los eventos de la persona de cada sesión, sin teléfono ni coordenadas ni el valor del gclid', () => {
  const ruta = baseDePrueba('una.db', [
    {
      type: 'ad_visit', ga_client_id: 'GA1.1.111.222', language: 'es', country_iso: 'MX', country_code: '+52',
      search_method: 'none', ip_detection_iso_code: 'MX', ip_detection_lat: 19.4, ip_detection_lng: -99.1,
      utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'geoservices-mx', utm_term: 'simulador', gclid: 'Cj0KCQ',
      phone: '5512345678', location_shown_lat: 19.5, location_shown_lng: -99.2,
      timestamp_utc: '2026-12-22T04:00:00', timestamp_user: '2026-12-21T22:00:00 (America/Mexico_City)', created_at: '2026-12-22T04:00:01',
    },
    {
      type: 'phone_search', ga_client_id: 'GA1.1.111.222', language: 'es', country_iso: 'MX', search_method: 'phone',
      gps_detection_iso_code: 'MX', gps_detection_lat: 19.4,
      timestamp_utc: '2026-12-22T04:01:00', timestamp_user: '2026-12-21T22:01:00 (America/Mexico_City)', created_at: '2026-12-22T04:01:01',
    },
    { type: 'organic_visit', ga_client_id: 'GA1.1.999.999', timestamp_utc: '2026-12-22T04:02:00', created_at: '2026-12-22T04:02:00' },
    {
      type: 'stripe_purchase', ga_client_id: 'GA1.1.111.222', stripe_id: 'cs_live_a', country_iso: 'MX',
      purchase_value: 100, purchase_currency: 'MXN', timestamp_utc: '2026-12-22T04:06:10', created_at: '2026-12-22T04:06:12',
    },
  ])
  const lector = crearLectorDeActividad({ ruta })

  const lectura = lector.leer([{ id: 'cs_live_a', persona: 'GA1.1.111.222' }])

  assert.equal(lectura.estado, 'ok')
  const { persona, eventos, deLaSesion } = lectura.porSesion.get('cs_live_a')
  assert.equal(persona, 'GA1.1.111.222')
  assert.deepEqual(eventos.map((e) => e.tipo), ['ad_visit', 'phone_search', 'stripe_purchase'])
  assert.deepEqual(deLaSesion.map((e) => e.tipo), ['stripe_purchase'])

  assert.deepEqual(eventos[0], {
    id: 1,
    tipo: 'ad_visit',
    // Llegó un segundo después de la hora que dijo el navegador: manda la llegada.
    momento: ms('2026-12-22T04:00:01'),
    dicho: ms('2026-12-22T04:00:00'),
    recibido: ms('2026-12-22T04:00:01'),
    persona: 'GA1.1.111.222',
    sesion: null,
    idioma: 'es',
    pais: 'MX',
    lada: '+52',
    metodo: 'none',
    paisPorIp: 'MX',
    conGps: false,
    utmSource: 'google',
    utmMedium: 'cpc',
    utmCampaign: 'geoservices-mx',
    utmTerm: 'simulador',
    utmContent: null,
    conGclid: true,
    conFbclid: false,
    zona: 'America/Mexico_City',
    horaLocal: '22:00',
    // Esta base todavía no tiene las columnas del dispositivo: el dato va vacío y lo demás se lee igual.
    dispositivo: null,
    sistema: null,
    navegador: null,
  })
  assert.equal(eventos[1].conGps, true)

  // Nada de lo que no hace falta: ni el teléfono, ni coordenadas, ni el identificador del clic.
  const volcado = JSON.stringify([...lectura.porSesion.values()])
  for (const prohibido of ['5512345678', 'Cj0KCQ', '19.4', '-99.1', '19.5']) {
    assert.equal(volcado.includes(prohibido), false, `no debe salir ${prohibido}`)
  }
})

test('momento: manda la hora de llegada al servidor, salvo en una fila anotada mucho después de lo que dice', () => {
  const ruta = baseDePrueba('horas.db', [
    // Reloj del dispositivo adelantado un día: vale la llegada al servidor.
    { type: 'map_wait', ga_client_id: 'p', timestamp_utc: '2026-12-23T04:00:00', created_at: '2026-12-22T04:00:00' },
    // Reloj del dispositivo atrasado cinco minutos: también vale la llegada.
    { type: 'map_interaction', ga_client_id: 'p', timestamp_utc: '2026-12-22T04:00:00', created_at: '2026-12-22T04:05:00' },
    // Fila importada de la base anterior: la llegada es el día en que se importó; vale la del evento.
    { type: 'sell_pop', ga_client_id: 'p', timestamp_utc: '2026-03-03T01:10:00', created_at: '2026-10-22T20:21:46' },
    // Anotada 16 horas después de lo que dice: tampoco es un evento recién ocurrido.
    { type: 'zoom_in', ga_client_id: 'p', timestamp_utc: '2026-10-04T02:00:00', created_at: '2026-10-04T18:51:01' },
    // Sin hora del navegador.
    { type: 'buy_click', ga_client_id: 'p', created_at: '2026-12-22T05:00:00' },
    // Sin hora de llegada.
    { type: 'flake_out', ga_client_id: 'p', timestamp_utc: '2026-12-22T06:00:00' },
    // Sin ninguna.
    { type: 'page_close', ga_client_id: 'p' },
  ])

  const { eventos } = crearLectorDeActividad({ ruta }).leer([{ id: 'cs_x', persona: 'p' }]).porSesion.get('cs_x')

  assert.deepEqual(
    eventos.map((e) => e.momento),
    [
      ms('2026-12-22T04:00:00'),
      ms('2026-12-22T04:05:00'),
      ms('2026-03-03T01:10:00'),
      ms('2026-10-04T02:00:00'),
      ms('2026-12-22T05:00:00'),
      ms('2026-12-22T06:00:00'),
      null,
    ]
  )
  assert.equal(eventos[0].zona, null)
  assert.equal(eventos[0].horaLocal, null)
})

test('momentoDe: el límite entre «reloj atrasado» y «fila anotada después» es la tolerancia', () => {
  const dicho = ms('2026-12-22T04:00:00')

  assert.equal(momentoDe(dicho, dicho), dicho)
  assert.equal(momentoDe(dicho, dicho + TOLERANCIA_DEL_RELOJ), dicho + TOLERANCIA_DEL_RELOJ)
  assert.equal(momentoDe(dicho, dicho + TOLERANCIA_DEL_RELOJ + 1), dicho)
  assert.equal(momentoDe(dicho, dicho - 400 * 24 * 3600 * 1000), dicho - 400 * 24 * 3600 * 1000, 'un reloj adelantado un año no manda')
  assert.equal(momentoDe(null, dicho), dicho)
  assert.equal(momentoDe(dicho, null), dicho)
  assert.equal(momentoDe(null, null), null)
})

test('la clase de dispositivo se lee cuando la base ya tiene esas columnas', () => {
  const ruta = baseDePrueba(
    'con-dispositivo.db',
    [
      { type: 'organic_visit', ga_client_id: 'p', created_at: '2026-12-22T04:00:00', device_type: 'mobile', device_os: 'android', device_browser: 'in_app' },
      // Un evento anterior al cambio, o uno que anotó el servicio de avisos de Stripe: sin dato.
      { type: 'stripe_purchase', ga_client_id: 'p', stripe_id: 'cs_y', created_at: '2026-12-22T04:10:00' },
      { type: 'page_close', ga_client_id: 'p', created_at: '2026-12-22T04:11:00', device_type: '', device_os: '', device_browser: '' },
    ],
    { conDispositivo: true }
  )
  const lector = crearLectorDeActividad({ ruta })

  const { eventos } = lector.leer([{ id: 'cs_y', persona: 'p' }]).porSesion.get('cs_y')

  assert.deepEqual(
    eventos.map(({ dispositivo, sistema, navegador }) => [dispositivo, sistema, navegador]),
    [
      ['mobile', 'android', 'in_app'],
      [null, null, null],
      [null, null, null],
    ]
  )
  assert.deepEqual(lector.salud(), { legible: true, dispositivo: true })
})

test('varias sesiones de la misma persona comparten una sola lectura de sus eventos', () => {
  const ruta = baseDePrueba('repetida.db', [
    { type: 'buy_click', ga_client_id: 'p', created_at: '2026-12-22T04:00:00' },
    { type: 'buy_click', ga_client_id: 'p', created_at: '2026-12-22T04:05:00' },
    { type: 'buy_click', ga_client_id: 'otra', created_at: '2026-12-22T04:06:00' },
  ])

  const { porSesion } = crearLectorDeActividad({ ruta }).leer([
    { id: 'cs_1', persona: 'p' },
    { id: 'cs_2', persona: 'p' },
    { id: 'cs_3', persona: 'otra' },
  ])

  assert.equal(porSesion.get('cs_1').eventos.length, 2)
  assert.equal(porSesion.get('cs_1').eventos, porSesion.get('cs_2').eventos, 'la misma lista, no otra lectura')
  assert.equal(porSesion.get('cs_3').eventos.length, 1)
})

test('sin identificador en la sesión usa el de la compra anotada con su número; sin ninguno, no hay recorrido', () => {
  const ruta = baseDePrueba('sin-persona.db', [
    { type: 'phone_search', ga_client_id: 'GA1.1.5.5', timestamp_utc: '2026-12-22T04:00:00', created_at: '2026-12-22T04:00:00' },
    { type: 'purchase', ga_client_id: 'GA1.1.5.5', stripe_id: 'cs_live_b', timestamp_utc: '2026-12-22T04:09:00', created_at: '2026-12-22T04:09:00' },
    { type: 'stripe_purchase', stripe_id: 'cs_live_c', timestamp_utc: '2026-12-22T05:00:00', created_at: '2026-12-22T05:00:00' },
  ])

  const { porSesion } = crearLectorDeActividad({ ruta }).leer([{ id: 'cs_live_b', persona: null }, { id: 'cs_live_c' }, { id: 'cs_live_d', persona: 'nadie' }])

  assert.equal(porSesion.get('cs_live_b').persona, 'GA1.1.5.5')
  assert.deepEqual(porSesion.get('cs_live_b').eventos.map((e) => e.tipo), ['phone_search', 'purchase'])
  assert.deepEqual(porSesion.get('cs_live_c'), { persona: null, eventos: [], deLaSesion: porSesion.get('cs_live_c').deLaSesion })
  assert.equal(porSesion.get('cs_live_c').deLaSesion.length, 1)
  assert.deepEqual(porSesion.get('cs_live_d'), { persona: 'nadie', eventos: [], deLaSesion: [] })
})

test('sin el archivo responde «sin acceso» y no crea nada', () => {
  const ruta = join(carpeta, 'no-existe.db')
  const lector = crearLectorDeActividad({ ruta })

  assert.deepEqual(lector.leer([{ id: 'cs_x', persona: 'p' }]), { estado: 'sin-acceso' })
  assert.deepEqual(lector.salud(), { legible: false, dispositivo: false })
  assert.throws(() => new Database(ruta, { readonly: true, fileMustExist: true }))
})

test('abre en solo lectura: no puede escribir en la base', () => {
  const ruta = baseDePrueba('lectura.db', [])
  let abierta = null
  const lector = crearLectorDeActividad({
    ruta,
    abrir: (r) => {
      abierta = new Database(r, { readonly: true, fileMustExist: true })
      return abierta
    },
  })

  lector.leer([])
  assert.equal(abierta.open, false, 'la conexión se cierra al terminar')

  const otra = new Database(ruta, { readonly: true, fileMustExist: true })
  assert.throws(() => otra.prepare("INSERT INTO map_interactions (type) VALUES ('x')").run(), /readonly/)
  otra.close()
})

test('salud: legible con la tabla, no legible sin ella, y se guarda un minuto', () => {
  const buena = baseDePrueba('buena.db', [])
  let reloj = 1_000_000
  let aperturas = 0
  const lector = crearLectorDeActividad({
    ruta: buena,
    ahora: () => reloj,
    abrir: (r) => {
      aperturas += 1
      return new Database(r, { readonly: true, fileMustExist: true })
    },
  })

  assert.deepEqual(lector.salud(), { legible: true, dispositivo: false })
  assert.deepEqual(lector.salud(), { legible: true, dispositivo: false })
  assert.equal(aperturas, 1)
  reloj += 61_000
  lector.salud()
  assert.equal(aperturas, 2)

  const vacia = join(carpeta, 'vacia.db')
  new Database(vacia).close()
  assert.deepEqual(crearLectorDeActividad({ ruta: vacia }).salud(), { legible: false, dispositivo: false })
})
