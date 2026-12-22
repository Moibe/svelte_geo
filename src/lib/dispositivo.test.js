import assert from 'node:assert/strict'
import { test } from 'node:test'
import { NAVEGADORES, SISTEMAS, TIPOS_DE_DISPOSITIVO, describirDispositivo } from './dispositivo.js'

const de = (userAgent, extra = {}) => describirDispositivo({ userAgent, ...extra })

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'
const IPAD_COMO_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15'
const ANDROID = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36'
const ANDROID_TABLETA = 'Mozilla/5.0 (Linux; Android 13; SM-X700) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
const WINDOWS_CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'

test('teléfonos: iPhone y Android', () => {
  assert.deepEqual(de(IPHONE), { tipo: 'mobile', sistema: 'ios', navegador: 'safari' })
  assert.deepEqual(de(ANDROID), { tipo: 'mobile', sistema: 'android', navegador: 'chrome' })
})

test('tabletas: el iPad que se presenta como Mac se reconoce por la pantalla táctil, y la de Android porque no dice «Mobile»', () => {
  assert.deepEqual(de(IPAD_COMO_MAC, { puntosTactiles: 5 }), { tipo: 'tablet', sistema: 'ios', navegador: 'safari' })
  assert.deepEqual(de('Mozilla/5.0 (iPad; CPU OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1'), {
    tipo: 'tablet',
    sistema: 'ios',
    navegador: 'safari',
  })
  assert.deepEqual(de(ANDROID_TABLETA), { tipo: 'tablet', sistema: 'android', navegador: 'chrome' })
})

test('computadoras: Windows, Mac (sin pantalla táctil), Linux y ChromeOS', () => {
  assert.deepEqual(de(WINDOWS_CHROME), { tipo: 'desktop', sistema: 'windows', navegador: 'chrome' })
  assert.deepEqual(de(IPAD_COMO_MAC, { puntosTactiles: 0 }), { tipo: 'desktop', sistema: 'macos', navegador: 'safari' })
  assert.deepEqual(de('Mozilla/5.0 (X11; Linux x86_64; rv:126.0) Gecko/20100101 Firefox/126.0'), { tipo: 'desktop', sistema: 'linux', navegador: 'firefox' })
  assert.deepEqual(de('Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'), {
    tipo: 'desktop',
    sistema: 'chromeos',
    navegador: 'chrome',
  })
  // Una computadora con pantalla táctil y Windows sigue siendo una computadora.
  assert.equal(de(WINDOWS_CHROME, { puntosTactiles: 10 }).tipo, 'desktop')
})

test('navegadores que también dicen «Chrome» o «Safari»: Edge, Samsung, Opera, Firefox y Chrome en iPhone', () => {
  assert.equal(de(`${WINDOWS_CHROME} Edg/126.0.0.0`).navegador, 'edge')
  assert.equal(de('Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36 EdgA/126.0.0.0').navegador, 'edge')
  assert.equal(de('Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36').navegador, 'samsung')
  assert.equal(de(`${WINDOWS_CHROME} OPR/111.0.0.0`).navegador, 'opera')
  assert.equal(de('Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/127.0 Mobile/15E148 Safari/605.1.15').navegador, 'firefox')
  assert.deepEqual(de('Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.153 Mobile/15E148 Safari/604.1'), {
    tipo: 'mobile',
    sistema: 'ios',
    navegador: 'chrome',
  })
})

test('el navegador de dentro de una app: Instagram, Facebook, TikTok y la ventana propia de una app de Android', () => {
  const dentro = [
    `${IPHONE.replace(' Version/17.5', '')} Instagram 331.0.0.29.90 (iPhone15,2; iOS 17_5; es_MX; es; scale=3.00; 1179x2556; 604431834)`,
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/21F90 [FBAN/FBIOS;FBAV/467.0.0.36.107;FBBV/606531534]',
    'Mozilla/5.0 (Linux; Android 13; SM-A536E Build/TP1A.220624.014; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.6478.134 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/470.0.0.37.68;]',
    'Mozilla/5.0 (Linux; Android 12; moto g(60)) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/125.0.0.0 Mobile Safari/537.36 musical_ly_2023405040 BytedanceWebview/d8a21c6',
    'Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP2A.240705.005; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.6478.134 Mobile Safari/537.36',
  ]

  for (const userAgent of dentro) {
    const d = de(userAgent)
    assert.equal(d.navegador, 'in_app', userAgent)
    assert.equal(d.tipo, 'mobile', userAgent)
  }
  // Una línea de transporte o un modelo con «line» en el nombre no es la app Line.
  assert.equal(de(ANDROID.replace('K)', 'Streamline X)')).navegador, 'chrome')
})

test('lo que avisa el propio navegador (userAgentData.mobile) decide cuando el texto no lo dice', () => {
  const sinPistas = 'Mozilla/5.0 (Unknown; Linux) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'

  assert.equal(de(sinPistas, { movil: true }).tipo, 'mobile')
  assert.equal(de(sinPistas, { movil: false }).tipo, 'desktop')
  assert.equal(de(sinPistas).tipo, 'desktop')
})

test('sin datos, o con algo que no es texto, las tres etiquetas van vacías y nada truena', () => {
  const vacio = { tipo: null, sistema: null, navegador: null }

  assert.deepEqual(describirDispositivo(), vacio)
  assert.deepEqual(describirDispositivo({}), vacio)
  assert.deepEqual(de(''), vacio)
  assert.deepEqual(de(null), vacio)
  assert.deepEqual(de(12345), vacio)
})

test('algo desconocido cae en «other», nunca en un valor fuera de las listas', () => {
  const raros = ['curl/8.4.0', 'Mozilla/5.0 (PlayStation 5 3.21) AppleWebKit/605.1.15 (KHTML, like Gecko)', '<script>alert(1)</script>', 'x'.repeat(5000)]

  for (const userAgent of [...raros, IPHONE, ANDROID, ANDROID_TABLETA, WINDOWS_CHROME, IPAD_COMO_MAC]) {
    const d = de(userAgent)
    assert.ok(TIPOS_DE_DISPOSITIVO.includes(d.tipo), `tipo de ${userAgent.slice(0, 30)}`)
    assert.ok(SISTEMAS.includes(d.sistema), `sistema de ${userAgent.slice(0, 30)}`)
    assert.ok(NAVEGADORES.includes(d.navegador), `navegador de ${userAgent.slice(0, 30)}`)
  }
  assert.deepEqual(de('curl/8.4.0'), { tipo: 'desktop', sistema: 'other', navegador: 'other' })
})

test('las etiquetas no llevan versión, modelo ni nada del texto original', () => {
  const d = de('Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36')
  const volcado = JSON.stringify(d)

  assert.equal(/[0-9]/.test(volcado), false, 'ni un dígito: sin versiones')
  assert.equal(volcado.includes('SM-'), false, 'sin modelo')
})
