import assert from 'node:assert/strict'
import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { rutaInterna } from '../rutaInterna.js'
import { RUTA_DE_LOGIN, destinoSinSesion, esRutaDelPanel, pideSesion } from './guardDelPanel.js'

test('pideSesion: todo lo que cuelga de /admin pide sesión, menos el login', () => {
  for (const id of ['/admin', '/admin/(panel)', '/admin/(panel)/me', '/admin/(panel)/pagos', '/admin/(panel)/ventas', '/admin/logout', '/admin/algo/nuevo']) {
    assert.equal(pideSesion(id), true, id)
  }

  assert.equal(pideSesion('/admin/login'), false)
})

test('pideSesion: las páginas públicas, la API y lo que no es una ruta no piden sesión', () => {
  for (const id of ['/', '/[[lang=lang]]', '/[[lang=lang]]/privacy', '/api/flags', '/api/health', '/sitemap.xml', '/administracion', '/admins', null, undefined, '']) {
    assert.equal(pideSesion(id), false, String(id))
    assert.equal(esRutaDelPanel(id), false, String(id))
  }
})

test('pideSesion: parecerse al login no basta', () => {
  for (const id of ['/admin/login/otra', '/admin/loginx', '/admin/(panel)/login', '/admin/Login']) {
    assert.equal(pideSesion(id), true, id)
  }
})

test('destinoSinSesion: una lectura vuelve a donde iba; una acción, a su página', () => {
  assert.equal(destinoSinSesion({ metodo: 'GET', pathname: '/admin/ventas', search: '' }), '/admin/login?volver=%2Fadmin%2Fventas')
  assert.equal(destinoSinSesion({ metodo: 'GET', pathname: '/admin/pagos', search: '?dias=30' }), '/admin/login?volver=%2Fadmin%2Fpagos%3Fdias%3D30')
  assert.equal(destinoSinSesion({ metodo: 'HEAD', pathname: '/admin', search: '' }), '/admin/login?volver=%2Fadmin')
  // La acción no se repite al entrar: se vuelve a la página, sin el «?/alternar».
  assert.equal(destinoSinSesion({ metodo: 'POST', pathname: '/admin', search: '?/alternar' }), '/admin/login?volver=%2Fadmin')
  assert.equal(destinoSinSesion({ metodo: 'DELETE', pathname: '/admin/ventas', search: '?x=1' }), '/admin/login?volver=%2Fadmin%2Fventas')
})

test('destinoSinSesion: quien quiso cerrar una sesión que ya no tenía va al login a secas', () => {
  assert.equal(destinoSinSesion({ metodo: 'POST', pathname: '/admin/logout', search: '', idDeRuta: '/admin/logout' }), '/admin/login')
  assert.equal(destinoSinSesion({ metodo: 'GET', pathname: '/admin/logout', search: '', idDeRuta: '/admin/logout' }), '/admin/login')
  // Las demás rutas no cambian por llevar su id.
  assert.equal(destinoSinSesion({ metodo: 'GET', pathname: '/admin/ventas', search: '', idDeRuta: '/admin/(panel)/ventas' }), '/admin/login?volver=%2Fadmin%2Fventas')
})

test('destinoSinSesion: quien pidió una descarga vuelve a la página que la ofrece, no al archivo', () => {
  const descarga = { pathname: '/admin/ventas/descargar', search: '?archivo=csv', idDeRuta: '/admin/(panel)/ventas/descargar' }

  assert.equal(destinoSinSesion({ metodo: 'GET', ...descarga }), '/admin/login?volver=%2Fadmin%2Fventas')
  assert.equal(destinoSinSesion({ metodo: 'POST', ...descarga }), '/admin/login?volver=%2Fadmin%2Fventas')
  // Escrita de otra forma llega a la misma ruta, y se decide igual.
  assert.equal(destinoSinSesion({ metodo: 'GET', ...descarga, pathname: '/%61dmin/ventas/descargar' }), '/admin/login?volver=%2Fadmin%2Fventas')
  // Un id con nombre de algo heredado no encuentra nada.
  assert.equal(destinoSinSesion({ metodo: 'GET', pathname: '/admin/x', search: '', idDeRuta: 'constructor' }), '/admin/login?volver=%2Fadmin%2Fx')
})

test('destinoSinSesion: el destino es siempre una ruta interna que el login acepta', () => {
  for (const pathname of ['/admin', '/admin/ventas', '/%61dmin', '/admin/me']) {
    const destino = destinoSinSesion({ metodo: 'GET', pathname, search: '?a=1&b=2' })
    const volver = new URL(destino, 'https://geoservices.space').searchParams.get('volver')

    assert.ok(destino.startsWith(`${RUTA_DE_LOGIN}?volver=`))
    assert.equal(rutaInterna(volver, 'RECHAZADA'), `${pathname}?a=1&b=2`)
  }
})

/** Todos los ids de ruta que existen bajo src/routes/admin, como los arma SvelteKit. */
function rutasDelPanel(carpeta = 'src/routes/admin', id = '/admin') {
  const ids = []
  const entradas = readdirSync(carpeta)

  if (entradas.some((nombre) => /^\+(page|server)(\.server)?\.(js|ts|svelte)$/.test(nombre))) ids.push(id)

  for (const nombre of entradas) {
    const ruta = join(carpeta, nombre)
    if (statSync(ruta).isDirectory()) ids.push(...rutasDelPanel(ruta, `${id}/${nombre}`))
  }

  return ids
}

test('cada ruta que hoy existe bajo /admin pide sesión, y la única abierta es el login', () => {
  const ids = rutasDelPanel()

  assert.ok(ids.includes('/admin/(panel)'), 'la prueba encontró las rutas del panel')
  assert.ok(ids.includes('/admin/login'))
  assert.deepEqual(
    ids.filter((id) => !pideSesion(id)),
    ['/admin/login']
  )
})
