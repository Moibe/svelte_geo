import assert from 'node:assert/strict'
import { test } from 'node:test'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { eq } from 'drizzle-orm'
import { flags, flagsHistorial } from './db/schema.js'
import { aIso, aTextoDeBase, crearHistorialDeFlags } from './historialDeFlags.js'

const T = (texto) => Date.parse(aIso(texto))

/** Una base en memoria con las migraciones de verdad (así también se prueban). */
function baseDePrueba() {
  const sqlite = new Database(':memory:')
  const db = drizzle(sqlite)
  migrate(db, { migrationsFolder: './drizzle' })
  return db
}

function ponerFlag(db, clave, valor, actualizadoEn, tipo = 'boolean') {
  db.insert(flags)
    .values({ clave, valor: JSON.stringify(valor), tipo, etiqueta: clave, grupo: 'Prueba', orden: 1, actualizadoEn })
    .run()
}

function cambiarFlag(db, clave, valor, actualizadoEn) {
  db.update(flags).set({ valor: JSON.stringify(valor), actualizadoEn }).where(eq(flags.clave, clave)).run()
}

function filaDe(db, clave) {
  return db.select().from(flags).where(eq(flags.clave, clave)).all()[0]
}

test('aTextoDeBase y aIso son inversas y usan el formato de la base', () => {
  assert.equal(aTextoDeBase(Date.UTC(2026, 11, 22, 4, 5, 6)), '2026-12-22 04:05:06')
  assert.equal(aIso('2026-12-22 04:05:06'), '2026-12-22T04:05:06Z')
  assert.equal(T('2026-12-22 04:05:06'), Date.UTC(2026, 11, 22, 4, 5, 6))
})

test('ponerAlDia anota cada flag con su valor y su fecha de último cambio, una sola vez', () => {
  const db = baseDePrueba()
  ponerFlag(db, 'sell', true, '2026-11-02 10:00:00')
  ponerFlag(db, 'price-level', 100, '2026-12-01 08:30:00', 'number')
  const historial = crearHistorialDeFlags(db)

  assert.equal(historial.ponerAlDia(), 2)
  assert.equal(historial.ponerAlDia(), 0, 'la segunda vez no hay nada que anotar')

  assert.deepEqual(historial.cambios(), [
    { clave: 'sell', valor: true, desde: '2026-11-02T10:00:00Z', origen: 'inicio' },
    { clave: 'price-level', valor: 100, desde: '2026-12-01T08:30:00Z', origen: 'inicio' },
  ])
  assert.equal(historial.total(), 2)
})

test('valoresEn: antes de la primera fecha conocida el flag no aparece (no se inventa)', () => {
  const db = baseDePrueba()
  ponerFlag(db, 'sell', true, '2026-11-02 10:00:00')
  ponerFlag(db, 'price-level', 100, '2026-12-01 08:30:00', 'number')
  const historial = crearHistorialDeFlags(db)
  historial.ponerAlDia()

  assert.deepEqual(historial.valoresEn(T('2026-10-20 01:39:16')), {})
  assert.deepEqual(historial.valoresEn(T('2026-11-15 00:00:00')), { sell: true })
  assert.deepEqual(historial.valoresEn(T('2026-12-01 08:30:00')), { sell: true, 'price-level': 100 })
})

test('anotarCambio: deja el valor anterior y el nuevo, y valoresEn responde bien antes y después', () => {
  const db = baseDePrueba()
  ponerFlag(db, 'sell', true, '2026-11-02 10:00:00')
  let reloj = T('2026-12-22 12:00:00')
  const historial = crearHistorialDeFlags(db, { ahora: () => reloj })

  // Como lo hace flags.js: lee la fila, la cambia y después anota.
  const antes = filaDe(db, 'sell')
  cambiarFlag(db, 'sell', false, '2026-12-22 12:00:00')
  assert.equal(historial.anotarCambio(antes, JSON.stringify(false)), 2)

  assert.deepEqual(historial.cambios(), [
    { clave: 'sell', valor: true, desde: '2026-11-02T10:00:00Z', origen: 'inicio' },
    { clave: 'sell', valor: false, desde: '2026-12-22T12:00:00Z', origen: 'panel' },
  ])
  assert.deepEqual(historial.valoresEn(T('2026-12-22 11:59:59')), { sell: true })
  assert.deepEqual(historial.valoresEn(T('2026-12-22 12:00:00')), { sell: false })

  // Lo que dice la base ya coincide con el historial: ponerAlDia no agrega nada.
  assert.equal(historial.ponerAlDia(), 0)

  // Un segundo cambio ya no repite el valor anterior.
  reloj = T('2026-12-23 09:00:00')
  const antes2 = filaDe(db, 'sell')
  cambiarFlag(db, 'sell', true, '2026-12-23 09:00:00')
  assert.equal(historial.anotarCambio(antes2, JSON.stringify(true)), 1)
  assert.deepEqual(historial.valoresEn(T('2026-12-23 09:00:01')), { sell: true })
})

test('anotarCambio: guardar el mismo valor no es un cambio', () => {
  const db = baseDePrueba()
  ponerFlag(db, 'wait-prod', 9, '2026-11-02 10:00:00', 'number')
  const historial = crearHistorialDeFlags(db, { ahora: () => T('2026-12-22 12:00:00') })

  const antes = filaDe(db, 'wait-prod')
  cambiarFlag(db, 'wait-prod', 9, '2026-12-22 12:00:00')

  assert.equal(historial.anotarCambio(antes, JSON.stringify(9)), 1, 'solo el valor de inicio')
  assert.equal(historial.anotarCambio(filaDe(db, 'wait-prod'), JSON.stringify(9)), 0)
  assert.deepEqual(
    historial.cambios().map((c) => c.origen),
    ['inicio']
  )
})

test('ponerAlDia detecta un cambio que no pasó por el panel y lo fecha con su actualizado_en', () => {
  const db = baseDePrueba()
  ponerFlag(db, 'gtm-delay', 0, '2026-12-01 00:00:00', 'number')
  const historial = crearHistorialDeFlags(db, { ahora: () => T('2026-12-25 00:00:00') })
  historial.ponerAlDia()

  // Alguien lo cambió directo en la base (o falló la anotación del panel).
  cambiarFlag(db, 'gtm-delay', 4, '2026-12-19 18:00:00')

  assert.equal(historial.ponerAlDia(), 1)
  assert.deepEqual(historial.cambios()[1], { clave: 'gtm-delay', valor: 4, desde: '2026-12-19T18:00:00Z', origen: 'detectado' })
  assert.deepEqual(historial.valoresEn(T('2026-12-19 17:59:59')), { 'gtm-delay': 0 })
  assert.deepEqual(historial.valoresEn(T('2026-12-20 00:00:00')), { 'gtm-delay': 4 })
})

test('ponerAlDia: un cambio a mano que no movió la fecha se anota desde que se detecta', () => {
  const db = baseDePrueba()
  ponerFlag(db, 'verbose', true, '2026-12-01 00:00:00')
  const historial = crearHistorialDeFlags(db, { ahora: () => T('2026-12-25 07:00:00') })
  historial.ponerAlDia()

  cambiarFlag(db, 'verbose', false, '2026-12-01 00:00:00')

  assert.equal(historial.ponerAlDia(), 1)
  assert.deepEqual(historial.cambios()[1], { clave: 'verbose', valor: false, desde: '2026-12-25T07:00:00Z', origen: 'detectado' })
})

test('un flag nuevo (lo agrega el seed) entra al historial en la siguiente puesta al día', () => {
  const db = baseDePrueba()
  ponerFlag(db, 'sell', true, '2026-11-02 10:00:00')
  const historial = crearHistorialDeFlags(db)
  historial.ponerAlDia()

  ponerFlag(db, 'nuevo', 'abc', '2026-12-30 10:00:00', 'texto')

  assert.equal(historial.ponerAlDia(), 1)
  assert.deepEqual(historial.valoresEn(T('2026-12-31 00:00:00')), { sell: true, nuevo: 'abc' })
})

test('dos cambios en el mismo segundo: vale el último que se anotó', () => {
  const db = baseDePrueba()
  ponerFlag(db, 'sell', true, '2026-11-02 10:00:00')
  const historial = crearHistorialDeFlags(db, { ahora: () => T('2026-12-22 12:00:00') })

  const a = filaDe(db, 'sell')
  cambiarFlag(db, 'sell', false, '2026-12-22 12:00:00')
  historial.anotarCambio(a, 'false')
  const b = filaDe(db, 'sell')
  cambiarFlag(db, 'sell', true, '2026-12-22 12:00:00')
  historial.anotarCambio(b, 'true')

  assert.deepEqual(historial.valoresEn(T('2026-12-22 12:00:00')), { sell: true })
  assert.equal(historial.ponerAlDia(), 0)
})

test('la tabla de ventas existe tras migrar y guarda una fila', () => {
  const db = baseDePrueba()
  const sqlite = db.$client
  sqlite
    .prepare('INSERT INTO ventas (sesion, creada, importe, moneda, pais, persona, fila, version) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run('cs_live_x', 1, 1000, 'mxn', 'MX', 'GA1.1.1.1', '{}', 1)
  const [fila] = sqlite.prepare('SELECT * FROM ventas').all()
  assert.equal(fila.completa, 0)
  assert.match(fila.anotada_en, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  assert.equal(db.select().from(flagsHistorial).all().length, 0)
})
