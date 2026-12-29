import { addMessages, init, locale } from 'svelte-i18n';
import { browser } from '$app/environment';
import { COOKIE_IDIOMA, IDIOMA_POR_DEFECTO, esRTL, idiomaDeRuta, normalizarIdioma } from './idiomas.js';

// Importar traducciones
import en from './locales/en.json';
import es from './locales/es.json';
import pt from './locales/pt.json';
import fr from './locales/fr.json';
import de from './locales/de.json';
import ar from './locales/ar.json';

// Registrar traducciones
addMessages('en', en);
addMessages('es', es);
addMessages('pt', pt);
addMessages('fr', fr);
addMessages('de', de);
addMessages('ar', ar);

// Mapeo de códigos de país (+código telefónico) a idiomas
export const countryToLanguage = {
  // Español
  '+34': 'es',  // España
  '+52': 'es',  // México
  '+54': 'es',  // Argentina
  '+56': 'es',  // Chile
  '+57': 'es',  // Colombia
  '+51': 'es',  // Perú
  '+58': 'es',  // Venezuela
  '+593': 'es', // Ecuador
  '+591': 'es', // Bolivia
  '+595': 'es', // Paraguay
  '+598': 'es', // Uruguay
  '+502': 'es', // Guatemala
  '+503': 'es', // El Salvador
  '+504': 'es', // Honduras
  '+505': 'es', // Nicaragua
  '+506': 'es', // Costa Rica
  '+507': 'es', // Panamá
  '+376': 'es', // Andorra (el catalán no está entre los seis idiomas)

  // Inglés (por defecto para otros países)
  '+1': 'en',   // USA/Canadá
  '+44': 'en',  // Reino Unido
  '+61': 'en',  // Australia
  '+64': 'en',  // Nueva Zelanda
  '+27': 'en',  // Sudáfrica
  '+353': 'en', // Irlanda
  
  // Portugués
  '+351': 'pt', // Portugal
  '+55': 'pt',  // Brasil
  '+239': 'pt', // Santo Tomé y Príncipe
  '+670': 'pt', // Timor-Leste

  // Francés
  '+33': 'fr',  // Francia
  '+32': 'fr',  // Bélgica
  '+41': 'fr',  // Suiza (francófona)
  '+352': 'fr', // Luxemburgo
  '+237': 'fr', // Camerún
  '+225': 'fr', // Costa de Marfil
  '+221': 'fr', // Senegal
  '+243': 'fr', // RD Congo
  '+509': 'fr', // Haití
  '+377': 'fr', // Mónaco
  '+262': 'fr', // Reunión y Mayotte
  '+590': 'fr', // Guadalupe, San Bartolomé y San Martín
  '+594': 'fr', // Guayana Francesa
  '+596': 'fr', // Martinica
  '+508': 'fr', // San Pedro y Miquelón
  '+687': 'fr', // Nueva Caledonia
  '+681': 'fr', // Wallis y Futuna

  // Alemán
  '+49': 'de',  // Alemania
  '+43': 'de',  // Austria
  '+423': 'de', // Liechtenstein

  // Árabe
  '+966': 'ar', // Arabia Saudita
  '+971': 'ar', // Emiratos Árabes Unidos
  '+20':  'ar', // Egipto
  '+212': 'ar', // Marruecos
  '+213': 'ar', // Argelia
  '+216': 'ar', // Túnez
  '+218': 'ar', // Libia
  '+962': 'ar', // Jordania
  '+961': 'ar', // Líbano
  '+963': 'ar', // Siria
  '+964': 'ar', // Iraq
  '+965': 'ar', // Kuwait
  '+968': 'ar', // Omán
  '+974': 'ar', // Qatar
  '+973': 'ar', // Baréin
  '+967': 'ar', // Yemen
  '+970': 'ar', // Palestina
  '+249': 'ar', // Sudán
  '+222': 'ar', // Mauritania
  '+252': 'ar', // Somalia

  // Otros países europeos (inglés como fallback)
  '+39': 'en',  // Italia
};

/**
 * Obtiene el idioma basado en el código de país
 * @param {string} countryCode - Código telefónico del país (ej: '+52')
 * @returns {string} Código de idioma ('es', 'en' o 'pt')
 */
export function getLanguageFromCountry(countryCode) {
  return countryToLanguage[countryCode] || 'en';
}

/**
 * Obtiene el idioma del navegador (navigator.language)
 * @returns {string} Código de idioma ('es', 'en' o 'pt')
 */
export function getLanguageFromBrowser() {
  // En Node `navigator` EXISTE (v22 lo define) y devuelve el locale del
  // proceso: no explota, simplemente daría el idioma del droplet a todo el
  // mundo. Por eso el guard es por `browser` y no por `typeof navigator`.
  if (!browser) return IDIOMA_POR_DEFECTO;

  const browserLang = navigator.language || navigator.userLanguage;
  const langCode = browserLang.split('-')[0].toLowerCase();
  if (langCode === 'es') return 'es';
  if (langCode === 'pt') return 'pt';
  if (langCode === 'fr') return 'fr';
  if (langCode === 'de') return 'de';
  if (langCode === 'ar') return 'ar';
  return 'en';
}

/**
 * Obtiene el idioma de la URL path (/es, /en, /pt, /fr, /de o /ar).
 * @returns {string|null} Código de idioma, o null si la URL no declara ninguno
 */
export function getLanguageFromPath() {
  if (!browser) return null;

  // Se compara el primer segmento COMPLETO (idiomaDeRuta) y no con startsWith:
  // /estado empieza con "es" y /endpoint con "en", y ninguno es un idioma.
  return idiomaDeRuta(window.location.pathname);
}

/**
 * Establece el idioma basado en el país detectado
 * Orden de prioridad:
 * 1. localStorage (preferencia guardada del usuario)
 * 2. Detección por país (countryCode)
 * 3. Idioma del navegador
 * 4. URL path (/es, /en o /pt)
 * 5. Fallback a inglés
 * @param {string} countryCode - Código telefónico del país
 */
/**
 * Preferencia explícita del usuario, de la cookie o del localStorage.
 *
 * Se lee primero la cookie porque es la única que el SERVIDOR puede ver: sin
 * ella, un load() del servidor siempre resolvería `undefined` y se perdería la
 * elección del usuario en el primer render. El localStorage queda como
 * respaldo para quien ya venía usando la app desde antes de que existiera la
 * cookie; leerlo aquí es lo que migra esos casos (guardarPreferencia escribe
 * ambos).
 *
 * @returns {string|null}
 */
export function preferenciaGuardada() {
  if (!browser) return null;

  const deCookie = document.cookie
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${COOKIE_IDIOMA}=`));

  if (deCookie) {
    const valor = normalizarIdioma(decodeURIComponent(deCookie.split('=')[1]));
    if (valor) return valor;
  }

  return normalizarIdioma(localStorage.getItem(COOKIE_IDIOMA));
}

/**
 * Guarda la preferencia en cookie Y en localStorage.
 *
 * La cookie es la que lee el servidor; el localStorage se conserva porque hay
 * código que ya lo leía. Un año de vida y SameSite=Lax: no es un dato sensible
 * y solo tiene que sobrevivir el ida y vuelta a Stripe.
 *
 * @param {string} lang
 */
export function guardarPreferencia(lang) {
  if (!browser) return;

  const unAnio = 60 * 60 * 24 * 365;
  // Secure solo en https: en http local (pruebas) el navegador descartaría la cookie.
  const seguro = location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${COOKIE_IDIOMA}=${encodeURIComponent(lang)}; path=/; max-age=${unAnio}; SameSite=Lax${seguro}`;

  try {
    localStorage.setItem(COOKIE_IDIOMA, lang);
  } catch {
    // Modo privado o almacenamiento bloqueado: la cookie ya quedó, alcanza.
  }
}

/**
 * Refleja el idioma en el <html>: el atributo `lang` y la dirección.
 *
 * Antes el árabe aplicaba dir="rtl" sobre <main>, no sobre <html>, así que el
 * documento seguía declarándose `lang="en"` para un usuario árabe. Eso lo leen
 * los lectores de pantalla y los buscadores, no solo el layout.
 *
 * @param {string} lang
 */
export function aplicarIdiomaAlDocumento(lang) {
  if (!browser || !lang) return;

  document.documentElement.lang = lang;
  document.documentElement.dir = esRTL(lang) ? 'rtl' : 'ltr';
}

/**
 * ¿El selector de idioma está a mitad de un cambio?
 *
 * El selector pone el idioma nuevo Y navega a la URL de ese idioma. Entre una cosa
 * y la otra la URL sigue siendo la vieja, y el efecto del layout que hace mandar a
 * la URL (+layout.svelte) veía "URL en español, idioma en inglés" y lo revertía a
 * español hasta que la navegación terminaba: tres cambios de <html lang> en vez de
 * uno. `navigating` de SvelteKit no sirve aquí, porque todavía no está encendido
 * en ese instante.
 */
export const cambioDeIdioma = { enCurso: false };

export function setLanguageFromCountry(countryCode) {
  // Solo tiene sentido en el navegador: en el servidor el idioma lo fija
  // +layout.svelte por request, y llamar locale.set() desde acá escribiría en
  // un store de MÓDULO compartido entre todas las requests concurrentes.
  if (!browser) return;

  // Una URL con idioma (/es, /pt…) YA lo decidió, y aquí no se toca.
  //
  // Esto antes iba al final de la cadena, y es lo que rompía el SEO
  // multilingüe: Googlebot ejecuta JavaScript, llega con una IP de EE. UU. y sin
  // cookie, así que la detección por país devolvía 'en' y pisaba el HTML que el
  // servidor ya había entregado en español. El buscador veía /es en español en
  // el HTML y lo indexaba en inglés después de renderizar, justo lo contrario de
  // lo que prometen el canonical y el hreflang. El idioma del layout lo fija la
  // URL (ver +layout.svelte); la detección solo opera cuando la URL no dice nada.
  if (getLanguageFromPath()) return;

  // Se resuelve UN idioma y después se aplica una sola vez, en vez de repetir
  // locale.set en cada rama: así el <html lang> nunca queda desfasado.
  const idioma =
    // Prioridad 1: el usuario ya eligió manualmente
    preferenciaGuardada() ||
    // Prioridad 2: el país detectado
    (countryCode ? getLanguageFromCountry(countryCode) : null) ||
    // Prioridad 3: el idioma del navegador
    getLanguageFromBrowser() ||
    // Prioridad 4: inglés
    IDIOMA_POR_DEFECTO;

  locale.set(idioma);
  aplicarIdiomaAlDocumento(idioma);
}

// Inicializar con el idioma apropiado según las prioridades
function initializeLanguage() {
  // En el servidor este módulo se evalúa al importarse, antes de que exista
  // request alguna, así que no hay idioma que resolver todavía: el correcto lo
  // fija +layout.svelte por request, de forma síncrona durante el render.
  // Devolver algo fijo acá evita reventar al cargar el módulo.
  if (!browser) return IDIOMA_POR_DEFECTO;

  // La URL primero: ver el comentario de setLanguageFromCountry.
  const pathLanguage = getLanguageFromPath();
  if (pathLanguage) {
    return pathLanguage;
  }

  const savedLanguage = preferenciaGuardada();
  if (savedLanguage) {
    return savedLanguage;
  }

  const browserLanguage = getLanguageFromBrowser();
  return browserLanguage || IDIOMA_POR_DEFECTO;
}

init({
  fallbackLocale: IDIOMA_POR_DEFECTO,
  initialLocale: initializeLanguage(),
});
