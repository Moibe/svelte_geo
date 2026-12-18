/**
 * El importe del price_id de prueba (flags price-testing + price-test), leído de Stripe.
 *
 * Ese precio no está en el catálogo (static/product-details*.json), así que sin esto el modal
 * no sabía cuánto se iba a cobrar y ocultaba la cifra. Se pregunta a Stripe con la llave de
 * SOLO LECTURA de la cuenta Geospace (STRIPE_API_KEY_GEOSPACE), únicamente con GET.
 *
 * Los precios de Stripe son inmutables (cambiar uno es crear otro), así que la respuesta de
 * cada price_id se guarda para siempre en memoria: Stripe se consulta una vez por price_id
 * y por arranque del proceso. Lo que falla NO se guarda, para reintentar en la siguiente.
 *
 * Este módulo no importa $env ni la base, para poder probarlo con `node --test`: el endpoint
 * (src/routes/api/precio-prueba) le pasa la llave y el fetch.
 */

const FORMA_DE_ID = /^price_[A-Za-z0-9]+$/

/**
 * @param {{ clave?: string, fetchFn?: typeof fetch, timeoutMs?: number }} opciones
 * @returns {(priceId: string) => Promise<{ estado: 'ok', price: { id: string, currency: string, unit_amount: number } } | { estado: 'sin-llave' | 'id-invalido' | 'sin-importe' | 'error' }>}
 */
export function crearConsultaDePrecio({ clave = '', fetchFn = fetch, timeoutMs = 5000 } = {}) {
  const guardados = new Map()

  return async function consultar(priceId) {
    if (!clave.trim()) return { estado: 'sin-llave' }
    if (!FORMA_DE_ID.test(priceId ?? '')) return { estado: 'id-invalido' }
    if (guardados.has(priceId)) return { estado: 'ok', price: guardados.get(priceId) }

    let respuesta
    try {
      respuesta = await fetchFn(`https://api.stripe.com/v1/prices/${priceId}`, {
        headers: { Authorization: `Bearer ${clave.trim()}` },
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (e) {
      console.error(`[precio-prueba] Stripe no respondió por ${priceId}: ${e?.message ?? e}`)
      return { estado: 'error' }
    }

    if (!respuesta.ok) {
      console.error(`[precio-prueba] Stripe respondió ${respuesta.status} por ${priceId}`)
      return { estado: 'error' }
    }

    const precio = await respuesta.json().catch(() => null)
    // Un precio por niveles o de importe libre no trae unit_amount: no hay una cifra que mostrar.
    if (!Number.isInteger(precio?.unit_amount) || typeof precio?.currency !== 'string') {
      return { estado: 'sin-importe' }
    }

    const price = { id: priceId, currency: precio.currency, unit_amount: precio.unit_amount }
    guardados.set(priceId, price)
    return { estado: 'ok', price }
  }
}
