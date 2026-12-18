/**
 * El número de la sesión de pago de Stripe (cs_live_… o cs_test_…) que viene en la URL de
 * regreso del pago: `?payment=success&session_id=cs_…`. Lo pone Stripe al sustituir
 * `{CHECKOUT_SESSION_ID}` en la URL que arma el servicio stripe-kraken.
 *
 * Se guarda en la fila `purchase` de la base de tracking (columna stripe_id) para emparejarla
 * con la fila `stripe_purchase` que anota el servicio de avisos de Stripe con el mismo número.
 *
 * Devuelve null si no viene o no tiene la forma de un número de sesión: la URL la puede
 * escribir cualquiera, y lo que no parezca de Stripe no se manda a la base.
 *
 * @param {URLSearchParams} parametros
 * @returns {string|null}
 */
export function sesionDeStripe(parametros) {
  const valor = parametros?.get('session_id') ?? '';
  return /^cs_(live|test)_[A-Za-z0-9]{10,250}$/.test(valor) ? valor : null;
}
