import { error, json } from '@sveltejs/kit'
import { env } from '$env/dynamic/private'
import { obtenerFlags } from '$lib/server/flags.js'
import { crearConsultaDePrecio } from '$lib/server/precioDePrueba.js'

let consultar = null

/**
 * El importe del price_id de prueba vigente: GET /api/precio-prueba
 *
 * No recibe el price_id: usa el del flag `price-test`, así el endpoint no sirve para leer
 * cualquier precio de la cuenta. 404 si la prueba está apagada; 503 si el servidor no tiene
 * la llave de Stripe; 502 si Stripe falló. En cualquiera de esos casos el modal oculta la
 * cifra, como antes de que existiera esto.
 */
export async function GET() {
  const { priceTesting, priceTest } = obtenerFlags()
  if (!priceTesting || !priceTest) error(404, 'El precio de prueba está apagado')

  consultar ??= crearConsultaDePrecio({ clave: env.STRIPE_API_KEY_GEOSPACE ?? '' })
  const resultado = await consultar(priceTest)

  if (resultado.estado === 'sin-llave') error(503, 'Sin llave de Stripe en el servidor')
  if (resultado.estado !== 'ok') error(502, 'No se pudo leer el precio de prueba en Stripe')

  return json({ priceId: priceTest, price: resultado.price }, { headers: { 'cache-control': 'no-store' } })
}
