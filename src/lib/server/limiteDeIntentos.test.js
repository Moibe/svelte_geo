import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  REGLAS_POR_CUENTA,
  REGLAS_POR_DIRECCION,
  REGLAS_POR_USUARIO,
  claveDeDireccion,
  claveDeUsuario,
  crearContador,
  crearLimiteDeLogin,
  direccionSegura,
  segundosDeEspera,
  textoDeEspera,
} from './limiteDeIntentos.js'

const MINUTO = 60 * 1000
const HORA = 60 * MINUTO
const T0 = Date.UTC(2026, 11, 22, 12, 0, 0)

// ── El contador ─────────────────────────────────────────────────────────────

test('contador: por debajo del tope no hay espera; al llegar, hasta que salga el fallo más viejo', () => {
  const c = crearContador({ reglas: [{ max: 3, ventana: 10 * MINUTO }] })

  assert.equal(c.espera('a', T0), 0)

  c.anotar('a', T0)
  c.anotar('a', T0 + 1 * MINUTO)
  assert.equal(c.espera('a', T0 + 2 * MINUTO), 0)

  c.anotar('a', T0 + 2 * MINUTO)
  // Tres dentro de la ventana: se libera cuando el primero (T0) cumpla sus diez minutos.
  assert.equal(c.espera('a', T0 + 2 * MINUTO), 8 * MINUTO)
  assert.equal(c.espera('a', T0 + 10 * MINUTO - 1), 1)
  assert.equal(c.espera('a', T0 + 10 * MINUTO), 0)
})

test('contador: la ventana se desliza; al salir un fallo cabe exactamente un intento más', () => {
  const c = crearContador({ reglas: [{ max: 3, ventana: 10 * MINUTO }] })

  c.anotar('a', T0)
  c.anotar('a', T0 + 1 * MINUTO)
  c.anotar('a', T0 + 2 * MINUTO)

  // Sale el de T0: quedan dos, cabe uno.
  assert.equal(c.espera('a', T0 + 10 * MINUTO), 0)
  c.anotar('a', T0 + 10 * MINUTO)

  // Otra vez tres dentro (1, 2 y 10): ahora manda el del minuto 1.
  assert.equal(c.espera('a', T0 + 10 * MINUTO), 1 * MINUTO)
  assert.equal(c.espera('a', T0 + 11 * MINUTO), 0)
})

test('contador: cada clave lleva su cuenta', () => {
  const c = crearContador({ reglas: [{ max: 2, ventana: 10 * MINUTO }] })

  c.anotar('a', T0)
  c.anotar('a', T0)

  assert.ok(c.espera('a', T0) > 0)
  assert.equal(c.espera('b', T0), 0)
})

test('contador: con dos reglas manda la espera más larga', () => {
  const c = crearContador({ reglas: REGLAS_POR_DIRECCION })

  // Tres tandas de cinco fallos, cada una en cuanto se libera la anterior: manda la regla corta.
  let ahora = T0

  for (let tanda = 0; tanda < 3; tanda++) {
    assert.equal(c.espera('a', ahora), 0, `tanda ${tanda}`)
    for (let i = 0; i < 5; i++) c.anotar('a', ahora)
    assert.equal(c.espera('a', ahora), 15 * MINUTO, `tanda ${tanda}`)
    ahora += 15 * MINUTO
  }

  // La cuarta tanda completa veinte fallos en 24 horas: desde ese momento manda la regla larga,
  // y la espera dura hasta que la primera tanda (T0) cumpla su día.
  assert.equal(ahora, T0 + 45 * MINUTO)
  assert.equal(c.espera('a', ahora), 0)
  for (let i = 0; i < 5; i++) c.anotar('a', ahora)

  assert.equal(c.espera('a', ahora), 23 * HORA + 15 * MINUTO)
  assert.equal(c.espera('a', ahora + 15 * MINUTO), 23 * HORA, 'pasados los quince minutos sigue en espera')
  assert.equal(c.espera('a', T0 + 24 * HORA - 1), 1)
  // Al cumplirse el día salen los cinco de la primera tanda: quedan quince, y vuelve a poder.
  assert.equal(c.espera('a', T0 + 24 * HORA), 0)
})

test('contador: olvidar borra la cuenta', () => {
  const c = crearContador({ reglas: [{ max: 2, ventana: 10 * MINUTO }] })

  c.anotar('a', T0)
  c.anotar('a', T0)
  assert.ok(c.espera('a', T0) > 0)

  c.olvidar('a')
  assert.equal(c.espera('a', T0), 0)
  assert.equal(c.claves, 0)
})

test('contador: una clave nula ni se cuenta ni se limita', () => {
  const c = crearContador({ reglas: [{ max: 1, ventana: 10 * MINUTO }] })

  for (const clave of [null, undefined]) {
    c.anotar(clave, T0)
    c.anotar(clave, T0)
    assert.equal(c.espera(clave, T0), 0)
    c.olvidar(clave)
  }

  assert.equal(c.claves, 0)
})

test('contador: no recuerda más fallos que el tope más alto, ni claves sin fallos vigentes', () => {
  const c = crearContador({ reglas: [{ max: 3, ventana: 10 * MINUTO }] })

  // Quien llama no anota mientras hay espera, pero si lo hiciera la lista no crece sin fin.
  for (let i = 0; i < 50; i++) c.anotar('a', T0 + i)
  assert.equal(c.espera('a', T0 + 49), 10 * MINUTO - 2)

  // Pasada la ventana, consultar la clave la suelta.
  assert.equal(c.espera('a', T0 + 11 * MINUTO), 0)
  assert.equal(c.claves, 0)
})

test('contador: al pasarse de claves suelta primero las caducadas y después las que llevan más sin fallar', () => {
  const c = crearContador({ reglas: [{ max: 2, ventana: 10 * MINUTO }], maxClaves: 3 })

  c.anotar('vieja', T0)
  c.anotar('activa', T0 + 1 * MINUTO)
  c.anotar('media', T0 + 2 * MINUTO)
  // «activa» vuelve a fallar: pasa a ser la más reciente.
  c.anotar('activa', T0 + 3 * MINUTO)
  assert.equal(c.claves, 3)

  // La cuarta clave desborda: se va «vieja», que es la que lleva más tiempo sin fallar.
  c.anotar('nueva', T0 + 4 * MINUTO)
  assert.equal(c.claves, 3)
  assert.ok(c.espera('activa', T0 + 4 * MINUTO) > 0, 'la que está en espera no se pierde')

  // Mucho después, un fallo nuevo barre todas las que ya caducaron.
  c.anotar('otra', T0 + 2 * HORA)
  assert.equal(c.claves, 1)
})

test('contador: si el reloj retrocede, la espera no pasa de la ventana', () => {
  const c = crearContador({ reglas: [{ max: 2, ventana: 10 * MINUTO }] })

  c.anotar('a', T0)
  c.anotar('a', T0)

  // El reloj del servidor se atrasó una hora.
  assert.equal(c.espera('a', T0 - HORA), 10 * MINUTO)

  // Y un fallo anotado «en el pasado» no desordena la lista.
  const d = crearContador({ reglas: [{ max: 2, ventana: 10 * MINUTO }] })
  d.anotar('a', T0)
  d.anotar('a', T0 - HORA)
  assert.equal(d.espera('a', T0), 10 * MINUTO)
  assert.equal(d.espera('a', T0 + 10 * MINUTO), 0)
})

test('contador: sin reglas, o con una regla mal escrita, no se crea', () => {
  assert.throws(() => crearContador(), TypeError)
  assert.throws(() => crearContador({ reglas: [] }), TypeError)
  assert.throws(() => crearContador({ reglas: [{ max: 0, ventana: MINUTO }] }), TypeError)
  assert.throws(() => crearContador({ reglas: [{ max: 2.5, ventana: MINUTO }] }), TypeError)
  assert.throws(() => crearContador({ reglas: [{ max: 2, ventana: 0 }] }), TypeError)
  assert.throws(() => crearContador({ reglas: [{ max: 2 }] }), TypeError)
})

// ── Las claves ──────────────────────────────────────────────────────────────

test('claveDeDireccion: una IPv4 se cuenta tal cual', () => {
  assert.equal(claveDeDireccion('203.0.113.7'), '203.0.113.7')
  assert.equal(claveDeDireccion('  203.0.113.7 '), '203.0.113.7')
  assert.equal(claveDeDireccion('203.0.113.7:51234'), '203.0.113.7')
  assert.equal(claveDeDireccion('10.0.0.8'), '10.0.0.8')
  assert.equal(claveDeDireccion('255.255.255.255'), '255.255.255.255')
})

test('claveDeDireccion: una IPv4 escrita dentro de una IPv6 es esa IPv4', () => {
  assert.equal(claveDeDireccion('::ffff:203.0.113.7'), '203.0.113.7')
  assert.equal(claveDeDireccion('::FFFF:203.0.113.7'), '203.0.113.7')
  assert.equal(claveDeDireccion('::ffff:cb00:7107'), '203.0.113.7')
  assert.equal(claveDeDireccion('0:0:0:0:0:ffff:203.0.113.7'), '203.0.113.7')
})

test('claveDeDireccion: de una IPv6 se cuenta su /64, se escriba como se escriba', () => {
  const red = '2001:db8:1:2::/64'

  assert.equal(claveDeDireccion('2001:db8:1:2::1'), red)
  assert.equal(claveDeDireccion('2001:0db8:0001:0002:ffff:ffff:ffff:ffff'), red)
  assert.equal(claveDeDireccion('2001:DB8:1:2:0:0:0:9'), red)
  assert.equal(claveDeDireccion('[2001:db8:1:2::1]:443'), red)
  assert.equal(claveDeDireccion('2001:db8:1:2:a:b:c:d'), red)

  // Otra red, otra cuenta.
  assert.equal(claveDeDireccion('2001:db8:1:3::1'), '2001:db8:1:3::/64')
  assert.equal(claveDeDireccion('2001:db8::1'), '2001:db8:0:0::/64')
  assert.equal(claveDeDireccion('fe80::1%eth0'), 'fe80:0:0:0::/64')
  assert.equal(claveDeDireccion('1:2:3:4:5:6:7::'), '1:2:3:4::/64')
})

test('claveDeDireccion: la propia máquina y «sin dirección» no sirven para contar', () => {
  for (const local of ['127.0.0.1', '127.8.9.10', '0.0.0.0', '::1', '::', '0:0:0:0:0:0:0:1', '::ffff:127.0.0.1', '::ffff:0.0.0.0', '[::1]:3900']) {
    assert.equal(claveDeDireccion(local), null, local)
  }
})

test('claveDeDireccion: lo que no es una dirección tampoco', () => {
  const basura = [
    '', '   ', 'unknown', 'localhost', '999.1.1.1', '256.1.1.1', '1.2.3', '1.2.3.4.5', '01.2.3.4', '1.2.3.-4', 'a.b.c.d',
    ':::', '1::2::3', '12345::1', 'g::1', '1:2:3:4:5:6:7', '1:2:3:4:5:6:7:8:9', '1:2:3:4:5:6:7:8::', '::ffff:999.0.0.1', '[2001:db8::1',
    '203.0.113.7, 198.51.100.2', null, undefined, 5, {}, [],
  ]

  for (const cosa of basura) {
    assert.equal(claveDeDireccion(cosa), null, String(cosa))
  }
})

test('claveDeUsuario: mayúsculas, espacios y letras de ancho completo no abren cuentas aparte', () => {
  assert.equal(claveDeUsuario('admin'), 'admin')
  assert.equal(claveDeUsuario('  Admin '), 'admin')
  assert.equal(claveDeUsuario('ADMIN'), 'admin')
  assert.equal(claveDeUsuario('ＡＤＭＩＮ'), 'admin')
  assert.equal(claveDeUsuario('José'), claveDeUsuario('JOSÉ'))
})

test('claveDeUsuario: vacío no es una clave; uno larguísimo se cuenta por su principio', () => {
  for (const vacio of ['', '   ', null, undefined, 7, {}]) {
    assert.equal(claveDeUsuario(vacio), null, String(vacio))
  }

  const largo = 'x'.repeat(5000)
  assert.equal(claveDeUsuario(largo).length, 64)
  assert.equal(claveDeUsuario(largo), claveDeUsuario(largo + 'otra-cola'))
})

test('direccionSegura: devuelve la dirección, y null si no se puede saber', () => {
  assert.equal(direccionSegura(() => '203.0.113.7'), '203.0.113.7')
  assert.equal(
    direccionSegura(() => {
      throw new Error('ADDRESS_HEADER=x-forwarded-for but is absent from request')
    }),
    null
  )
  assert.equal(direccionSegura(() => undefined), null)
})

// ── El límite del login ─────────────────────────────────────────────────────

test('login: cinco fallos desde una dirección la dejan en espera, pruebe el usuario que pruebe', () => {
  const limite = crearLimiteDeLogin()
  const direccion = '203.0.113.7'

  for (let i = 0; i < 5; i++) {
    assert.equal(limite.espera({ direccion, usuario: `u${i}` }, T0), 0, `intento ${i + 1}`)
    limite.anotarFallo({ direccion, usuario: `u${i}` }, T0)
  }

  assert.equal(limite.espera({ direccion, usuario: 'otro-mas' }, T0), 15 * MINUTO)
  // Otra dirección no paga por esta, ni siquiera con uno de los nombres ya probados.
  assert.equal(limite.espera({ direccion: '198.51.100.2', usuario: 'u0' }, T0), 0)
  // Pasados los quince minutos vuelve a poder.
  assert.equal(limite.espera({ direccion, usuario: 'otro-mas' }, T0 + 15 * MINUTO), 0)
})

test('login: veinte fallos sobre un usuario lo dejan en espera aunque cada uno venga de otra dirección', () => {
  const limite = crearLimiteDeLogin()

  for (let i = 0; i < 20; i++) {
    const quien = { direccion: `198.51.100.${i + 1}`, usuario: 'admin' }
    assert.equal(limite.espera(quien, T0), 0, `intento ${i + 1}`)
    limite.anotarFallo(quien, T0)
  }

  const nueva = '203.0.113.99'

  assert.equal(limite.espera({ direccion: nueva, usuario: 'admin' }, T0), 15 * MINUTO)
  assert.equal(limite.espera({ direccion: nueva, usuario: ' ADMIN ' }, T0), 15 * MINUTO, 'escrito de otra forma es el mismo usuario')
  // Esa misma dirección puede probar otro usuario: la espera es del nombre, no de ella.
  assert.equal(limite.espera({ direccion: nueva, usuario: 'otra-cuenta' }, T0), 0)
})

test('login: si no se sabe la dirección no se cuenta por dirección, pero la cuenta por usuario sigue', () => {
  for (const direccion of [null, '127.0.0.1', '::1', 'unknown']) {
    const limite = crearLimiteDeLogin()

    // Diez fallos con nombres distintos: con una dirección de verdad habría espera desde el sexto.
    for (let i = 0; i < 10; i++) {
      assert.equal(limite.espera({ direccion, usuario: `u${i}` }, T0), 0, `${direccion}, intento ${i + 1}`)
      limite.anotarFallo({ direccion, usuario: `u${i}` }, T0)
    }

    // Sobre un mismo nombre, el tope del usuario sí llega.
    for (let i = 0; i < 20; i++) limite.anotarFallo({ direccion, usuario: 'admin' }, T0)
    assert.equal(limite.espera({ direccion, usuario: 'admin' }, T0), 15 * MINUTO, String(direccion))
  }
})

test('login: un acierto borra las dos cuentas de quien entró', () => {
  const limite = crearLimiteDeLogin()
  const quien = { direccion: '203.0.113.7', usuario: 'admin' }

  for (let i = 0; i < 4; i++) limite.anotarFallo(quien, T0)
  limite.anotarAcierto(quien)

  // Vuelve a tener sus cinco intentos completos.
  for (let i = 0; i < 4; i++) limite.anotarFallo(quien, T0)
  assert.equal(limite.espera(quien, T0), 0)

  limite.anotarFallo(quien, T0)
  assert.equal(limite.espera(quien, T0), 15 * MINUTO)
})

test('login: el acierto de uno no borra la cuenta de otra dirección', () => {
  const limite = crearLimiteDeLogin()
  const atacante = '198.51.100.2'

  for (let i = 0; i < 5; i++) limite.anotarFallo({ direccion: atacante, usuario: 'admin' }, T0)

  // El dueño entra desde su casa.
  limite.anotarAcierto({ direccion: '203.0.113.7', usuario: 'admin' })

  assert.equal(limite.espera({ direccion: atacante, usuario: 'admin' }, T0), 15 * MINUTO)
})

test('login: dos direcciones de la misma red IPv6 comparten la cuenta', () => {
  const limite = crearLimiteDeLogin()

  for (let i = 0; i < 5; i++) {
    limite.anotarFallo({ direccion: `2001:db8:1:2::${i + 1}`, usuario: `u${i}` }, T0)
  }

  assert.equal(limite.espera({ direccion: '2001:db8:1:2:ffff::9', usuario: 'x' }, T0), 15 * MINUTO)
  assert.equal(limite.espera({ direccion: '2001:db8:1:3::1', usuario: 'x' }, T0), 0)
})

test('las reglas: la del usuario es más holgada que la de la dirección', () => {
  assert.deepEqual(REGLAS_POR_DIRECCION, [{ max: 5, ventana: 15 * MINUTO }, { max: 20, ventana: 24 * HORA }])
  assert.deepEqual(REGLAS_POR_USUARIO, [{ max: 20, ventana: 15 * MINUTO }, { max: 100, ventana: 24 * HORA }])
  assert.deepEqual(REGLAS_POR_CUENTA, [{ max: 5, ventana: 15 * MINUTO }, { max: 20, ventana: 24 * HORA }])

  REGLAS_POR_USUARIO.forEach((regla, i) => {
    assert.ok(regla.max > REGLAS_POR_DIRECCION[i].max)
    assert.equal(regla.ventana, REGLAS_POR_DIRECCION[i].ventana)
  })
})

// ── El aviso ────────────────────────────────────────────────────────────────

test('textoDeEspera: redondea hacia arriba y nunca invita a volver antes de tiempo', () => {
  const aviso = (cuanto) => `Demasiados intentos. Espera ${cuanto} y vuelve a intentarlo.`

  assert.equal(textoDeEspera(1), aviso('un minuto'))
  assert.equal(textoDeEspera(60 * 1000), aviso('un minuto'))
  assert.equal(textoDeEspera(60 * 1000 + 1), aviso('2 minutos'))
  assert.equal(textoDeEspera(15 * MINUTO), aviso('15 minutos'))
  assert.equal(textoDeEspera(14 * MINUTO + 1), aviso('15 minutos'))
  assert.equal(textoDeEspera(120 * MINUTO), aviso('120 minutos'))
  assert.equal(textoDeEspera(120 * MINUTO + 1), aviso('3 horas'))
  assert.equal(textoDeEspera(23 * HORA), aviso('23 horas'))
  assert.equal(textoDeEspera(24 * HORA), aviso('24 horas'))
})

test('segundosDeEspera: para Retry-After, en segundos enteros y al menos uno', () => {
  assert.equal(segundosDeEspera(1), 1)
  assert.equal(segundosDeEspera(1000), 1)
  assert.equal(segundosDeEspera(1001), 2)
  assert.equal(segundosDeEspera(15 * MINUTO), 900)
})
