import { test } from 'node:test'
import assert from 'node:assert/strict'
import { armarVista, crearLectorDeSesiones } from './sesionesDePago.js'

const UN_DIA = 24 * 60 * 60 * 1000
// Mediodía del 22 de diciembre de 2026 en el centro de México (UTC-6).
const AHORA = Date.UTC(2026, 11, 22, 18, 0, 0)
const segundos = (ms) => Math.floor(ms / 1000)

/** Una sesión con la forma en que la devuelve Stripe, incluidos datos que NO deben salir. */
function deStripe({ id, creada, status = 'expired', pago = 'unpaid', importe = 10000, moneda = 'mxn', pais = null, sitio = 'svelte-geo', ga = null }) {
  return {
    id,
    object: 'checkout.session',
    created: segundos(creada),
    status,
    payment_status: pago,
    amount_total: importe,
    currency: moneda,
    livemode: true,
    customer_details: pais ? { email: 'alguien@example.com', name: 'Alguien', address: { country: pais, postal_code: '01000' } } : null,
    metadata: { sitio, ...(ga ? { gaCliente: ga } : {}) },
    success_url: 'https://geoservices.space?payment=success&session_id={CHECKOUT_SESSION_ID}',
  }
}

/** Un fetch falso que contesta una página por llamada y anota las URLs. */
function stripeFalso(paginas) {
  const llamadas = []
  let n = 0
  const fn = async (url, opciones) => {
    llamadas.push({ url, opciones })
    const pagina = paginas[Math.min(n++, paginas.length - 1)]
    if (pagina instanceof Error) throw pagina
    if (pagina.status) return { ok: false, status: pagina.status, json: async () => ({}) }
    return { ok: true, status: 200, json: async () => pagina }
  }
  return { fn, llamadas }
}

async function callando(fn) {
  const original = console.error
  console.error = () => {}
  try {
    return await fn()
  } finally {
    console.error = original
  }
}

test('lee de Stripe con la llave, solo con GET, y se queda con lo mínimo de cada sesión', async () => {
  const { fn, llamadas } = stripeFalso([
    {
      has_more: false,
      data: [
        deStripe({ id: 'cs_live_aaa', creada: AHORA - 1000, status: 'open', ga: '111.222' }),
        deStripe({ id: 'cs_live_bbb', creada: AHORA - UN_DIA, status: 'complete', pago: 'paid', importe: 1000, pais: 'MX' }),
      ],
    },
  ])
  const leer = crearLectorDeSesiones({ clave: ' rk_live_x ', fetchFn: fn, ahora: () => AHORA })

  const r = await leer()

  assert.equal(r.estado, 'ok')
  assert.equal(r.viejo, false)
  assert.equal(r.incompleto, false)
  assert.equal(r.leidoEn, AHORA)
  assert.deepEqual(r.sesiones, [
    { id: 'cs_live_aaa', creada: segundos(AHORA - 1000) * 1000, estado: 'abierta', importe: 10000, moneda: 'mxn', pais: null, persona: '111.222' },
    { id: 'cs_live_bbb', creada: segundos(AHORA - UN_DIA) * 1000, estado: 'pagada', importe: 1000, moneda: 'mxn', pais: 'MX', persona: null },
  ])
  assert.equal(llamadas.length, 1)
  assert.equal(llamadas[0].url, 'https://api.stripe.com/v1/checkout/sessions?limit=100')
  assert.equal(llamadas[0].opciones.headers.Authorization, 'Bearer rk_live_x')
  assert.equal(llamadas[0].opciones.method, undefined, 'solo GET')
  assert.ok(!JSON.stringify(r).includes('example.com'), 'el correo del comprador no se conserva')
})

test('los cuatro estados: pagada, pendiente, abierta y vencida', async () => {
  const { fn } = stripeFalso([
    {
      has_more: false,
      data: [
        deStripe({ id: 'cs_1', creada: AHORA - 1, status: 'complete', pago: 'paid' }),
        deStripe({ id: 'cs_2', creada: AHORA - 2, status: 'complete', pago: 'no_payment_required' }),
        deStripe({ id: 'cs_3', creada: AHORA - 3, status: 'complete', pago: 'unpaid' }),
        deStripe({ id: 'cs_4', creada: AHORA - 4, status: 'open' }),
        deStripe({ id: 'cs_5', creada: AHORA - 5, status: 'expired' }),
      ],
    },
  ])
  const r = await crearLectorDeSesiones({ clave: 'rk', fetchFn: fn, ahora: () => AHORA })()
  assert.deepEqual(r.sesiones.map((s) => s.estado), ['pagada', 'pagada', 'pendiente', 'abierta', 'vencida'])
})

test('pagina con starting_after, descarta otros sitios y deja de pedir al pasar la fecha de corte', async () => {
  const { fn, llamadas } = stripeFalso([
    {
      has_more: true,
      data: [
        deStripe({ id: 'cs_nueva', creada: AHORA - UN_DIA }),
        deStripe({ id: 'cs_otro_sitio', creada: AHORA - 2 * UN_DIA, sitio: 'splashmix' }),
        deStripe({ id: 'cs_fin_1', creada: AHORA - 3 * UN_DIA }),
      ],
    },
    {
      // La última de esta página ya es más vieja que el corte: aunque Stripe diga que hay más, no se pide.
      has_more: true,
      data: [deStripe({ id: 'cs_dentro', creada: AHORA - 89 * UN_DIA }), deStripe({ id: 'cs_vieja', creada: AHORA - 91 * UN_DIA })],
    },
    { has_more: false, data: [deStripe({ id: 'cs_no_debe_pedirse', creada: AHORA - 200 * UN_DIA })] },
  ])

  const r = await crearLectorDeSesiones({ clave: 'rk', fetchFn: fn, ahora: () => AHORA })()

  assert.deepEqual(r.sesiones.map((s) => s.id), ['cs_nueva', 'cs_fin_1', 'cs_dentro'])
  assert.equal(r.incompleto, false)
  assert.deepEqual(llamadas.map((l) => l.url), [
    'https://api.stripe.com/v1/checkout/sessions?limit=100',
    'https://api.stripe.com/v1/checkout/sessions?limit=100&starting_after=cs_fin_1',
  ])
})

test('con más páginas de las permitidas avisa que la lectura quedó incompleta', async () => {
  let n = 0
  const fn = async () => ({ ok: true, status: 200, json: async () => ({ has_more: true, data: [deStripe({ id: `cs_${++n}`, creada: AHORA - n * 1000 })] }) })
  const r = await crearLectorDeSesiones({ clave: 'rk', fetchFn: fn, ahora: () => AHORA, maxPaginas: 3 })()
  assert.equal(r.sesiones.length, 3)
  assert.equal(r.incompleto, true)
})

test('guarda la lectura un minuto; pasado el minuto, o al forzar, vuelve a leer', async () => {
  const { fn, llamadas } = stripeFalso([{ has_more: false, data: [] }])
  let reloj = AHORA
  const leer = crearLectorDeSesiones({ clave: 'rk', fetchFn: fn, ahora: () => reloj })

  await leer()
  reloj += 59_000
  await leer()
  assert.equal(llamadas.length, 1, 'dentro del minuto no se vuelve a preguntar')

  await leer({ forzar: true })
  assert.equal(llamadas.length, 2, 'forzar lee aunque la lectura sea reciente')

  reloj += 60_000
  const r = await leer()
  assert.equal(llamadas.length, 3, 'pasado el minuto se vuelve a leer')
  assert.equal(r.leidoEn, reloj)
})

test('dos cargas a la vez comparten una sola lectura', async () => {
  const { fn, llamadas } = stripeFalso([{ has_more: false, data: [] }])
  const leer = crearLectorDeSesiones({ clave: 'rk', fetchFn: fn, ahora: () => AHORA })
  const [a, b] = await Promise.all([leer(), leer()])
  assert.equal(llamadas.length, 1)
  assert.deepEqual(a, b)
})

test('sin llave no consulta a Stripe', async () => {
  const { fn, llamadas } = stripeFalso([{ has_more: false, data: [] }])
  assert.deepEqual(await crearLectorDeSesiones({ clave: '  ', fetchFn: fn })(), { estado: 'sin-llave' })
  assert.equal(llamadas.length, 0)
})

test('si Stripe falla sin lectura anterior da error; con una anterior, la devuelve marcada como vieja', async () => {
  const sinAnterior = crearLectorDeSesiones({ clave: 'rk', fetchFn: stripeFalso([{ status: 500 }]).fn, ahora: () => AHORA })
  assert.deepEqual(await callando(() => sinAnterior()), { estado: 'error' })

  const caida = crearLectorDeSesiones({ clave: 'rk', fetchFn: stripeFalso([new Error('ECONNRESET')]).fn, ahora: () => AHORA })
  assert.deepEqual(await callando(() => caida()), { estado: 'error' })

  const { fn } = stripeFalso([{ has_more: false, data: [deStripe({ id: 'cs_buena', creada: AHORA - 1000 })] }, { status: 503 }])
  let reloj = AHORA
  const leer = crearLectorDeSesiones({ clave: 'rk', fetchFn: fn, ahora: () => reloj })
  await leer()
  reloj += 5 * 60_000
  const r = await callando(() => leer())
  assert.equal(r.estado, 'ok')
  assert.equal(r.viejo, true)
  assert.equal(r.leidoEn, AHORA, 'conserva la hora de la lectura buena')
  assert.deepEqual(r.sesiones.map((s) => s.id), ['cs_buena'])
})

// ── armarVista ───────────────────────────────────────────────────────────────

const sesion = (id, creada, extra = {}) => ({ id, creada, estado: 'vencida', importe: 10000, moneda: 'mxn', pais: null, persona: null, ...extra })
const periodo = (vista, clave) => vista.periodos.find((p) => p.clave === clave)

test('los días se cortan a la medianoche del centro de México, no a la de UTC', () => {
  const vista = armarVista(
    [
      sesion('cs_hoy_0000', Date.UTC(2026, 11, 22, 6, 0, 0)), // 00:00 del 22 en México
      sesion('cs_ayer_2359', Date.UTC(2026, 11, 22, 5, 59, 0)), // 23:59 del 21 en México
    ],
    { ahora: AHORA }
  )

  assert.equal(periodo(vista, 'hoy').veces, 1)
  assert.equal(periodo(vista, 'ayer').veces, 1)
  assert.deepEqual(vista.lista.map((f) => [f.fecha, f.hora]), [['Hoy', '00:00'], ['Ayer', '23:59']])
})

test('resume por periodo: veces, personas, pagos y lo cobrado por moneda', () => {
  const vista = armarVista(
    [
      sesion('cs_a', AHORA - 2 * 60 * 60 * 1000, { estado: 'abierta', persona: 'p1' }),
      sesion('cs_b', AHORA - 3 * 60 * 60 * 1000, { persona: 'p1' }),
      sesion('cs_c', AHORA - UN_DIA, { estado: 'pagada', pais: 'MX', persona: 'p2' }),
      sesion('cs_d', AHORA - 5 * UN_DIA, { estado: 'pagada', importe: 600, moneda: 'usd', pais: 'US' }),
      sesion('cs_e', AHORA - 20 * UN_DIA, { estado: 'pagada', importe: 20000, pais: 'MX' }),
      sesion('cs_f', AHORA - 60 * UN_DIA, { estado: 'pagada', importe: 1780, moneda: 'jpy', pais: 'JP' }),
      sesion('cs_g', AHORA - 60 * UN_DIA),
    ],
    { ahora: AHORA }
  )

  assert.deepEqual(vista.periodos, [
    { clave: 'hoy', etiqueta: 'Hoy', veces: 2, personas: 1, pagaron: 0, cobrado: '' },
    { clave: 'ayer', etiqueta: 'Ayer', veces: 1, personas: 1, pagaron: 1, cobrado: '$100 MXN' },
    { clave: '7', etiqueta: 'Últimos 7 días', veces: 4, personas: 3, pagaron: 2, cobrado: '$100 MXN + $6 USD' },
    { clave: '30', etiqueta: 'Últimos 30 días', veces: 5, personas: 4, pagaron: 3, cobrado: '$300 MXN + $6 USD' },
    { clave: '90', etiqueta: 'Últimos 90 días', veces: 7, personas: 6, pagaron: 4, cobrado: '$300 MXN + ¥1780 JPY + $6 USD' },
  ])
})

test('la lista va de la más nueva a la más vieja, con sus textos y sin datos de más', () => {
  const vista = armarVista(
    [
      sesion('cs_live_0000000000viernes', Date.UTC(2026, 11, 19, 2, 32, 39), {}), // jueves 18, 20:32 en México
      sesion('cs_live_000000000000pago', Date.UTC(2026, 9, 20, 1, 39, 16), { estado: 'pagada', importe: 1000, pais: 'MX', persona: '9.9' }),
      sesion('cs_live_00000000000ahora', AHORA - 7 * 60 * 60 * 1000, { estado: 'abierta' }),
    ],
    { ahora: AHORA, leidoEn: AHORA - 30_000 }
  )

  assert.deepEqual(vista.lista, [
    { clave: '0000000ahora', fecha: 'Hoy', hora: '05:00', importe: '$100 MXN', pais: null, estado: 'abierta', intento: 1 },
    { clave: '00000viernes', fecha: 'vie 18 dic', hora: '20:32', importe: '$100 MXN', pais: null, estado: 'vencida', intento: 1 },
    { clave: '00000000pago', fecha: 'lun 19 oct', hora: '19:39', importe: '$10 MXN', pais: 'México', estado: 'pagada', intento: 1 },
  ])
  assert.deepEqual(vista.ultima, { fecha: 'Hoy', hora: '05:00', hace: 'hace 7 h' })
  assert.equal(vista.total, 3)
  assert.equal(vista.leido, '11:59')
  assert.ok(!JSON.stringify(vista).includes('9.9'), 'el identificador de la persona no sale del servidor')
})

test('numera los intentos de una misma persona dentro de 24 horas', () => {
  const vista = armarVista(
    [
      sesion('cs_1', AHORA - 30 * 60 * 60 * 1000, { persona: 'p1' }),
      sesion('cs_2', AHORA - 3 * 60 * 60 * 1000, { persona: 'p1' }),
      sesion('cs_3', AHORA - 2 * 60 * 60 * 1000, { persona: 'p1' }),
      sesion('cs_4', AHORA - 1 * 60 * 60 * 1000, { persona: 'p2' }),
      sesion('cs_5', AHORA - 30 * 60 * 1000),
      sesion('cs_6', AHORA - 20 * 60 * 1000),
    ],
    { ahora: AHORA }
  )
  // De la más nueva a la más vieja: cs_6, cs_5, cs_4, cs_3, cs_2, cs_1.
  assert.deepEqual(vista.lista.map((f) => f.intento), [1, 1, 1, 2, 1, 1])
})

test('lo que quedó fuera de la ventana de días no cuenta, y la lista se corta sin perder el total', () => {
  const muchas = Array.from({ length: 12 }, (_, i) => sesion(`cs_${String(i).padStart(4, '0')}`, AHORA - i * 60_000))
  const vista = armarVista([...muchas, sesion('cs_fuera', AHORA - 95 * UN_DIA)], { ahora: AHORA, filas: 5 })

  assert.equal(vista.lista.length, 5)
  assert.equal(vista.total, 12)
  assert.equal(periodo(vista, '90').veces, 12)
  assert.equal(vista.lista[0].clave, 'cs_0000')
})

test('sin sesiones no truena: todo en cero y sin última llegada', () => {
  const vista = armarVista([], { ahora: AHORA })
  assert.equal(vista.ultima, null)
  assert.deepEqual(vista.lista, [])
  assert.ok(vista.periodos.every((p) => p.veces === 0 && p.personas === 0 && p.pagaron === 0 && p.cobrado === ''))
})

test('el tiempo transcurrido se dice en minutos, horas o días', () => {
  const hace = (ms) => armarVista([sesion('cs_x', AHORA - ms)], { ahora: AHORA }).ultima.hace
  assert.equal(hace(20_000), 'hace un momento')
  assert.equal(hace(5 * 60_000), 'hace 5 min')
  assert.equal(hace(3 * 60 * 60_000), 'hace 3 h')
  assert.equal(hace(UN_DIA + 1000), 'hace 1 día')
  assert.equal(hace(4 * UN_DIA), 'hace 4 días')
})
