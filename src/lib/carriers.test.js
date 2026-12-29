import assert from 'node:assert/strict'
import test from 'node:test'
import { carriersByCountry, getCarriers } from './carriers.js'
import { countryCodeMap } from './geoLocation.js'

// Los países a los que apuntan las campañas de anuncios (reparto del 2026-12-29).
const EN_CAMPANA =
  'MX US FR PT BO CL CO CR SV ES GT HN PA PE PR DO UY ' +
  'GB CA AU IE NZ SG ZA HK MT SE DK NO FI IS HR GR CY RO SK SI EE LV LT HU CZ LU ' +
  'DE AT CH LI SA BH QA AE KW OM'

test('todo país de las campañas tiene sus operadores', () => {
  for (const iso of EN_CAMPANA.split(' ')) assert.ok(getCarriers(countryCodeMap[iso]).length >= 2, iso)
})

test('cada lista trae de 2 a 4 operadores, sin repetidos ni textos de relleno', () => {
  for (const [codigo, operadores] of Object.entries(carriersByCountry)) {
    assert.ok(operadores.length >= 2 && operadores.length <= 4, codigo)
    assert.equal(new Set(operadores).size, operadores.length, codigo)
    for (const nombre of operadores) assert.ok(nombre.trim() && !/^carrier/i.test(nombre), `${codigo}: ${nombre}`)
  }
})

test('un país sin lista no inventa operadores', () => {
  assert.deepEqual(getCarriers('+376'), [])
  assert.deepEqual(getCarriers(undefined), [])
})
