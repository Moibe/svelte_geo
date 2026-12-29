import assert from 'node:assert/strict'
import test from 'node:test'
import { countryCodeMap, ubicacionDeArranque } from './geoLocation.js'

test('ubicacionDeArranque toma el país que resolvió el servidor', () => {
  assert.deepEqual(ubicacionDeArranque('US'), { countryCode: '+1', isoCode: 'US', conocido: true })
  assert.deepEqual(ubicacionDeArranque('ES'), { countryCode: '+34', isoCode: 'ES', conocido: true })
  assert.deepEqual(ubicacionDeArranque('MX'), { countryCode: '+52', isoCode: 'MX', conocido: true })
  assert.deepEqual(ubicacionDeArranque('DE'), { countryCode: '+49', isoCode: 'DE', conocido: true })
})

test('ubicacionDeArranque tolera minúsculas y espacios', () => {
  assert.deepEqual(ubicacionDeArranque(' us '), { countryCode: '+1', isoCode: 'US', conocido: true })
})

test('países que comparten código telefónico (+1) dan el mismo precio de catálogo', () => {
  assert.equal(ubicacionDeArranque('CA').countryCode, '+1')
  assert.equal(ubicacionDeArranque('US').countryCode, '+1')
})

test('sin país conocido cae a México y lo dice (conocido: false)', () => {
  for (const iso of [null, undefined, '', '  ', 'ZZ', 'XX', 'USA', 42, {}, [], 'constructor', '__proto__', 'toString']) {
    assert.deepEqual(ubicacionDeArranque(iso), { countryCode: '+52', isoCode: 'MX', conocido: false }, `entrada: ${String(iso)}`)
  }
})

test('todo país de la tabla produce un código que el catálogo de precios entiende (+ y dígitos)', () => {
  for (const iso of Object.keys(countryCodeMap)) {
    const r = ubicacionDeArranque(iso)

    assert.equal(r.conocido, true, iso)
    assert.match(r.countryCode, /^\+\d{1,4}$/, iso)
  }
})

test('todo código del catálogo de precios es alcanzable desde un país de la tabla (salvo los ya conocidos)', async () => {
  const { readFileSync } = await import('node:fs')
  const catalogos = ['static/product-details.json', 'static/product-details-100.json'].map((f) => JSON.parse(readFileSync(f, 'utf8')))
  const alcanzables = new Set(Object.values(countryCodeMap))
  // Las entradas de dos letras ('KZ', 'CA') son por ISO (paises que comparten codigo telefonico): el pais tiene que existir.
  const sinPais = new Set(catalogos.flatMap((c) => Object.keys(c)).filter((k) => (/^[A-Z]{2}$/.test(k) ? !Object.prototype.hasOwnProperty.call(countryCodeMap, k) : !alcanzables.has(k))))

  // Códigos con precio propio en el catálogo pero SIN un país en countryCodeMap que lleve a ellos: esos
  // visitantes caen al precio de México. Se agregan países a la tabla para vaciar esta lista; si aparece
  // un código nuevo aquí, es un precio que nadie puede obtener.
  const CONOCIDOS = []

  assert.deepEqual([...sinPais].sort(), [...CONOCIDOS].sort())
})

test('los dos niveles del catálogo de precios tienen los mismos países y la misma moneda en cada uno', async () => {
  const { readFileSync } = await import('node:fs')
  const [n200, n100] = ['static/product-details.json', 'static/product-details-100.json'].map((f) => JSON.parse(readFileSync(f, 'utf8')))

  assert.deepEqual(Object.keys(n100).sort(), Object.keys(n200).sort())

  for (const codigo of Object.keys(n100)) {
    assert.equal(n100[codigo].price.currency, n200[codigo].price.currency, `moneda de ${codigo}`)
    // El nivel 200 es el doble del 100 (con holgura por el redondeo a cifras «bonitas» de cada moneda).
    const razon = n200[codigo].price.unit_amount / n100[codigo].price.unit_amount
    assert.ok(razon > 1.7 && razon < 2.5, `${codigo} ${n100[codigo].price.currency}: razón 200/100 = ${razon.toFixed(2)}`)
    // Lo que el catálogo dice cobrar es un precio de Stripe real (los ids empiezan por price_).
    assert.match(n100[codigo].priceId, /^price_/)
    assert.match(n200[codigo].priceId, /^price_/)
  }
})

test('todo país de la tabla tiene su precio en el catálogo: ninguno cae al de México', async () => {
  const { readFileSync } = await import('node:fs')

  // Un país sin entrada ve «$100 MXN», que se puede leer como 100 dólares. Si aparece uno aquí, falta
  // agregarlo a los dos JSON (en dólares si la cuenta de Stripe no puede cobrar en su moneda).
  for (const archivo of ['static/product-details.json', 'static/product-details-100.json']) {
    const catalogo = JSON.parse(readFileSync(archivo, 'utf8'))
    const sinPrecio = Object.entries(countryCodeMap)
      .filter(([iso, codigo]) => !catalogo[iso] && !catalogo[codigo])
      .map(([iso]) => iso)

    assert.deepEqual(sinPrecio, [], archivo)
  }
})

test('en cada nivel, una moneda tiene un solo precio (las entradas de un país se copian a mano)', async () => {
  const { readFileSync } = await import('node:fs')

  for (const archivo of ['static/product-details.json', 'static/product-details-100.json']) {
    const catalogo = JSON.parse(readFileSync(archivo, 'utf8'))
    const porMoneda = {}

    for (const [codigo, { priceId, price }] of Object.entries(catalogo)) {
      assert.equal(price.id, priceId, `${archivo} ${codigo}: price.id no es el priceId`)
      porMoneda[price.currency] ??= priceId
      assert.equal(priceId, porMoneda[price.currency], `${archivo} ${codigo}: otro precio en ${price.currency}`)
    }

    // Como resolverPrecio(): la entrada por ISO manda sobre la del código telefónico.
    const moneda = (iso) => (catalogo[iso] ?? catalogo[ubicacionDeArranque(iso).countryCode]).price.currency
    // Usan el euro.
    for (const iso of 'MT CY ME XK AD MC SM VA AX GF MQ GP BL MF RE YT PM'.split(' ')) {
      assert.equal(moneda(iso), 'eur', `${archivo} ${iso}`)
    }
    // Usan el dólar, o Stripe no deja que una cuenta mexicana cobre en su moneda, o son territorios a los
    // que se decidió cobrar en dólares (ver PRECIOS_STRIPE.md).
    const dolar =
      'SV EC BH KW OM JO TN IQ SY LY SD IR VE CU GH ZW TM BT ' +
      'GG JE IM SJ CC CX EH BQ AS GU MP VI VG TC SX GL FO FM MH PW TL CK NU TK KI NR NF TV NC WF IO PS MR ER SS ST KP'
    for (const iso of dolar.split(' ')) assert.equal(moneda(iso), 'usd', `${archivo} ${iso}`)
    // Y los países con los que esos territorios comparten código siguen con la suya.
    assert.deepEqual(['GB', 'NO', 'AU', 'MA', 'CW', 'FI', 'IT'].map(moneda), ['gbp', 'nok', 'aud', 'mad', 'ang', 'eur', 'eur'], archivo)
  }
})
