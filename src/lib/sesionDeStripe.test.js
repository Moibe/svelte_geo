import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sesionDeStripe } from './sesionDeStripe.js'

const de = (consulta) => sesionDeStripe(new URLSearchParams(consulta))

test('saca el número de sesión de la URL de regreso del pago', () => {
  const live = 'cs_live_a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8s9T0'
  assert.equal(de(`payment=success&session_id=${live}`), live)
  assert.equal(de('session_id=cs_test_a1B2c3D4e5F6g7H8'), 'cs_test_a1B2c3D4e5F6g7H8')
})

test('sin número, o con algo que no parece de Stripe, devuelve null', () => {
  for (const consulta of [
    'payment=success',
    'session_id=',
    'session_id={CHECKOUT_SESSION_ID}',
    'session_id=pi_3Abc1234567890',
    'session_id=cs_live_',
    'session_id=cs_live_abc',
    'session_id=cs_live_abcdefghij%27%20OR%201=1',
    'session_id=cs_otro_abcdefghijklmnop',
    `session_id=cs_live_${'a'.repeat(300)}`,
  ]) {
    assert.equal(de(consulta), null, consulta)
  }
  assert.equal(sesionDeStripe(null), null)
})
