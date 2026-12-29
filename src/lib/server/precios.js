import catalogo200 from '../../../static/product-details.json'
import catalogo100 from '../../../static/product-details-100.json'

/**
 * Catalogo de precios de Stripe, resuelto EN EL SERVIDOR.
 *
 * Antes el navegador se bajaba el archivo entero para usar UNA entrada:
 * 25.7 KB del catalogo de $200 o 48.8 KB del de $100, en cada visita que
 * abriera el modal. Ahora el servidor manda solo el precio que toca.
 *
 * Los JSON se importan desde static/ en vez de duplicarlos: siguen siendo el
 * mismo unico archivo que pone al dia `npm run fetch-product-details`, y siguen
 * sirviendose en /product-details.json por si algo externo los consume. Vite
 * los inlinea en el bundle del servidor, asi que no hay lectura de disco en
 * tiempo de request.
 */

const CATALOGOS = {
  100: catalogo100,
  200: catalogo200,
}

/** Pais de respaldo del catalogo, igual que el que ya usaba el cliente. */
const PAIS_RESPALDO = '+52'

/**
 * Detalles del producto para un pais y nivel de precio.
 *
 * Devuelve null cuando no hay nada que cobrar, en vez de inventar un precio:
 * el modal muestra el error y deshabilita la compra. Es la misma leccion que
 * el fallback silencioso a Mexico de stripe.js, que ante CUALQUIER fallo
 * cobraba MXN con price_id de produccion a un cliente de cualquier pais.
 *
 * El catalogo se indexa por CODIGO TELEFONICO, salvo las excepciones de paises que comparten codigo con
 * otro de otra moneda (Kazajistan comparte +7 con Rusia, Canada comparte +1 con EE. UU., Jersey comparte
 * +44 con el Reino Unido): esos llevan una entrada por su ISO de dos letras ('KZ', 'CA', 'JE'), que tiene
 * prioridad sobre la del codigo.
 *
 * @param {string} pais  - codigo telefonico, ej '+52'
 * @param {number} nivel - 100 o 200
 * @param {string} [iso] - ISO de dos letras del pais, ej 'KZ' (opcional)
 * @returns {{detalles: object, exacto: boolean}|null}
 */
export function resolverPrecio(pais, nivel, iso = '') {
  const catalogo = CATALOGOS[nivel] || CATALOGOS[200]

  const claveIso = /^[A-Z]{2}$/.test(iso) && catalogo[iso] ? iso : null
  const clave = claveIso || (catalogo[pais] ? pais : null)

  const exacto = Boolean(clave)
  const detalles = clave ? catalogo[clave] : catalogo[PAIS_RESPALDO]

  if (!detalles || !detalles.priceId) return null

  return { detalles, exacto }
}
