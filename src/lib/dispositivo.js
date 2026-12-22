/**
 * Qué clase de dispositivo usa quien visita, en términos generales: si es un teléfono, una
 * tableta o una computadora, con qué sistema y con qué navegador. Tres etiquetas, cada una de
 * una lista corta y fija.
 *
 * Va en cada evento del registro propio (conversionLogger.js), para poder estudiar después si se
 * compra igual desde un teléfono que desde una computadora, o desde el navegador que traen dentro
 * las apps (Instagram, Facebook, TikTok…), donde pagar suele fallar más.
 *
 * QUÉ NO SALE DEL DISPOSITIVO: la cadena completa con la que se identifica el navegador (el «user
 * agent»), la versión del sistema o del navegador, la marca o el modelo, ni el tamaño de la
 * pantalla. Se calcula aquí, en el navegador, y solo viajan las tres etiquetas; con ellas no se
 * distingue a una persona de otra. La política de privacidad lo declara (`privacy.sections` en
 * src/lib/locales): si se agrega una etiqueta más fina, hay que cambiarla también ahí.
 *
 * Este módulo no toca `navigator` al cargarse y la función que clasifica recibe todo como
 * parámetro, para poder probarla con `node --test`.
 */

/**
 * Los valores que puede llevar cada etiqueta. Al armar la fila de una llegada a la pantalla de
 * pago, el servidor del sitio descarta cualquiera que no esté en estas listas (ventas.js); el
 * servicio que guarda los eventos solo comprueba que tengan forma de etiqueta.
 */
export const TIPOS_DE_DISPOSITIVO = ['mobile', 'tablet', 'desktop']
export const SISTEMAS = ['android', 'ios', 'windows', 'macos', 'linux', 'chromeos', 'other']
export const NAVEGADORES = ['chrome', 'safari', 'firefox', 'edge', 'samsung', 'opera', 'in_app', 'other']

const SIN_DATO = Object.freeze({ tipo: null, sistema: null, navegador: null })

/**
 * El navegador que traen dentro las apps: Facebook, Instagram, TikTok, Snapchat, Line, WhatsApp,
 * X/Twitter, Pinterest, LinkedIn, WeChat, la app de Google en iPhone, y cualquier app de Android
 * que abra la página en su propia ventana («; wv»).
 */
const DENTRO_DE_UNA_APP =
  /FBAN|FBAV|FB_IAB|Instagram|TikTok|musical_ly|BytedanceWebview|Snapchat|\bLine\/|WhatsApp|Twitter|Pinterest|LinkedInApp|MicroMessenger|\bGSA\/|; wv\)/i

/**
 * @param {object} datos
 * @param {string} [datos.userAgent] `navigator.userAgent`
 * @param {boolean | null} [datos.movil] `navigator.userAgentData.mobile`, donde exista
 * @param {number} [datos.puntosTactiles] `navigator.maxTouchPoints`
 * @returns {{ tipo: string | null, sistema: string | null, navegador: string | null }}
 */
export function describirDispositivo({ userAgent = '', movil = null, puntosTactiles = 0 } = {}) {
  const ua = typeof userAgent === 'string' ? userAgent : ''
  if (!ua) return SIN_DATO

  // Un iPad se presenta desde hace años como una Mac: lo delata que tiene pantalla táctil.
  const esIpad = /iPad/.test(ua) || (/Macintosh/.test(ua) && puntosTactiles > 1)
  const esIphone = /iPhone|iPod/.test(ua)
  const esAndroid = /Android/i.test(ua)

  let sistema = 'other'
  // El orden importa: un iPhone dice «like Mac OS X» y un Android dice «Linux».
  if (esIpad || esIphone) sistema = 'ios'
  else if (esAndroid) sistema = 'android'
  else if (/Windows/i.test(ua)) sistema = 'windows'
  else if (/CrOS/.test(ua)) sistema = 'chromeos'
  else if (/Macintosh|Mac OS X/.test(ua)) sistema = 'macos'
  else if (/Linux|X11/.test(ua)) sistema = 'linux'

  let tipo = 'desktop'
  if (esIpad) tipo = 'tablet'
  else if (esIphone) tipo = 'mobile'
  // Las tabletas con Android no dicen «Mobile»; los teléfonos sí.
  else if (esAndroid) tipo = /Mobile/i.test(ua) ? 'mobile' : 'tablet'
  else if (movil === true || /Mobi/i.test(ua)) tipo = 'mobile'
  else if (/Tablet|PlayBook|Silk/i.test(ua)) tipo = 'tablet'

  let navegador = 'other'
  // El orden importa: Edge, Samsung y Opera también dicen «Chrome», y Chrome también dice «Safari».
  if (DENTRO_DE_UNA_APP.test(ua)) navegador = 'in_app'
  else if (/Edg(e|A|iOS)?\//.test(ua)) navegador = 'edge'
  else if (/SamsungBrowser\//.test(ua)) navegador = 'samsung'
  else if (/OPR\/|OPT\/|OPiOS\/|Opera/.test(ua)) navegador = 'opera'
  else if (/Firefox\/|FxiOS\//.test(ua)) navegador = 'firefox'
  else if (/Chrome\/|CriOS\/|Chromium\//.test(ua)) navegador = 'chrome'
  else if (/Safari\//.test(ua)) navegador = 'safari'

  return { tipo, sistema, navegador }
}

let delNavegador = null

/**
 * Las tres etiquetas del dispositivo de quien está viendo la página. Se calculan una sola vez
 * por carga. Nunca lanza: si algo falla, las tres van vacías y el evento se registra igual.
 */
export function dispositivoDelNavegador() {
  if (delNavegador) return delNavegador

  try {
    if (typeof navigator === 'undefined') return SIN_DATO

    delNavegador = describirDispositivo({
      userAgent: navigator.userAgent,
      movil: navigator.userAgentData?.mobile ?? null,
      puntosTactiles: navigator.maxTouchPoints ?? 0,
    })
  } catch {
    delNavegador = SIN_DATO
  }

  return delNavegador
}
