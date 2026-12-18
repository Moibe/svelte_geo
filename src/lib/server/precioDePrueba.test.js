import { test } from 'node:test'
import assert from 'node:assert/strict'
import { crearConsultaDePrecio } from './precioDePrueba.js'

/** Un fetch falso que anota las llamadas y contesta lo que se le diga. */
function fetchFalso(contestar) {
  const llamadas = []
  const fn = async (url, opciones) => {
    llamadas.push({ url, opciones })
    return contestar(url, opciones)
  }
  return { fn, llamadas }
}

const okCon = (cuerpo) => ({ ok: true, status: 200, json: async () => cuerpo })

test('lee el importe de Stripe con la llave y lo guarda: una sola consulta por price_id', async () => {
  const { fn, llamadas } = fetchFalso(() => okCon({ id: 'price_ABC1', currency: 'mxn', unit_amount: 1000, nickname: 'x' }))
  const consultar = crearConsultaDePrecio({ clave: 'rk_live_x', fetchFn: fn })

  const a = await consultar('price_ABC1')
  const b = await consultar('price_ABC1')

  assert.deepEqual(a, { estado: 'ok', price: { id: 'price_ABC1', currency: 'mxn', unit_amount: 1000 } })
  assert.deepEqual(b, a)
  assert.equal(llamadas.length, 1)
  assert.equal(llamadas[0].url, 'https://api.stripe.com/v1/prices/price_ABC1')
  assert.equal(llamadas[0].opciones.headers.Authorization, 'Bearer rk_live_x')
  assert.equal(llamadas[0].opciones.method, undefined, 'solo GET')
})

test('sin llave no consulta a Stripe', async () => {
  const { fn, llamadas } = fetchFalso(() => okCon({}))
  assert.deepEqual(await crearConsultaDePrecio({ clave: '  ', fetchFn: fn })('price_ABC1'), { estado: 'sin-llave' })
  assert.equal(llamadas.length, 0)
})

test('un price_id con otra forma no llega a la URL', async () => {
  const { fn, llamadas } = fetchFalso(() => okCon({}))
  const consultar = crearConsultaDePrecio({ clave: 'rk', fetchFn: fn })
  for (const malo of ['', null, 'prod_X', 'price_../../customers', 'price_a?expand=x']) {
    assert.deepEqual(await consultar(malo), { estado: 'id-invalido' }, String(malo))
  }
  assert.equal(llamadas.length, 0)
})

test('un error de Stripe no se guarda: la siguiente vez se reintenta', async () => {
  let veces = 0
  const { fn, llamadas } = fetchFalso(() =>
    ++veces === 1 ? { ok: false, status: 500, json: async () => ({}) } : okCon({ currency: 'usd', unit_amount: 50 })
  )
  const consultar = crearConsultaDePrecio({ clave: 'rk', fetchFn: fn })
  const errorOriginal = console.error
  console.error = () => {}
  try {
    assert.deepEqual(await consultar('price_Z9'), { estado: 'error' })
  } finally {
    console.error = errorOriginal
  }
  assert.equal((await consultar('price_Z9')).estado, 'ok')
  assert.equal(llamadas.length, 2)
})

test('una red caída o un precio sin unit_amount no truenan', async () => {
  const errorOriginal = console.error
  console.error = () => {}
  try {
    const caida = crearConsultaDePrecio({ clave: 'rk', fetchFn: async () => { throw new Error('ECONNRESET') } })
    assert.deepEqual(await caida('price_A'), { estado: 'error' })
  } finally {
    console.error = errorOriginal
  }
  const porNiveles = crearConsultaDePrecio({ clave: 'rk', fetchFn: async () => okCon({ currency: 'mxn', unit_amount: null }) })
  assert.deepEqual(await porNiveles('price_A'), { estado: 'sin-importe' })
})
