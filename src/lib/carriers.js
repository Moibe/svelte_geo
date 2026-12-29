/**
 * Mapeo de códigos de país a sus operadores telefónicos principales
 */
export const carriersByCountry = {
  '+1': ['AT&T', 'Verizon', 'T-Mobile', 'Sprint'],
  '+52': ['Telcel', 'AT&T', 'Movistar', 'Unefon'],
  '+54': ['Movistar', 'Claro', 'Personal', 'Tuenti'],
  '+55': ['Vivo', 'Claro', 'TIM', 'Oi'],
  '+56': ['Movistar', 'Entel', 'Claro', 'WOM'],
  '+57': ['Claro', 'Movistar', 'Tigo', 'Avantel'],
  '+51': ['Movistar', 'Claro', 'Entel', 'Bitel'],
  '+58': ['Movistar', 'Digitel', 'Movilnet'],
  '+593': ['Claro', 'Movistar', 'CNT'],
  '+591': ['Entel', 'Tigo', 'Viva'],
  '+595': ['Tigo', 'Claro', 'Personal', 'Vox'],
  '+598': ['Movistar', 'Claro', 'Antel'],
  '+34': ['Movistar', 'Vodafone', 'Orange', 'Yoigo'],
  '+33': ['Orange', 'SFR', 'Bouygues', 'Free'],
  '+49': ['Deutsche Telekom', 'Vodafone', 'O2', 'E-Plus'],
  '+44': ['EE', 'O2', 'Vodafone', 'Three'],
  '+39': ['TIM', 'Vodafone', 'Wind Tre', 'Iliad'],
  '+351': ['MEO', 'NOS', 'Vodafone'],
  '+507': ['Cable & Wireless', 'Claro', 'Movistar', 'Digicel'],
  '+506': ['Kolbi', 'Claro', 'Movistar'],
  '+503': ['Claro', 'Tigo', 'Movistar', 'Digicel'],
  '+502': ['Claro', 'Tigo', 'Movistar'],
  '+504': ['Claro', 'Tigo', 'Hondutel'],
  '+505': ['Claro', 'Movistar', 'Cootel'],
  '+1809': ['Claro', 'Altice', 'Viva'], // República Dominicana
  // Países de las campañas en inglés, alemán y árabe. Marcas vigentes al 2026-12-29 (varias cambiaron de
  // nombre hace poco: Telekom en Grecia, One en Hungría, Norlys en Dinamarca, Sýn en Islandia, One NZ).
  // El operador «3» va como «3 (Three)»: el número suelto en la animación parece una cuenta regresiva.
  '+353': ['Three', 'Vodafone', 'eir'], // Irlanda
  '+356': ['Epic', 'GO', 'Melita'], // Malta
  '+46': ['Telia', 'Telenor', 'Tele2', 'Tre'], // Suecia
  '+45': ['TDC', 'Norlys', 'Telenor', '3 (Three)'], // Dinamarca
  '+47': ['Telenor', 'Telia', 'Ice'], // Noruega
  '+358': ['Elisa', 'DNA', 'Telia'], // Finlandia
  '+354': ['Síminn', 'Nova', 'Sýn'], // Islandia
  '+385': ['Hrvatski Telekom', 'A1', 'Telemach'], // Croacia
  '+30': ['Telekom', 'Vodafone', 'Nova'], // Grecia
  '+357': ['Cyta', 'Epic', 'PrimeTel', 'Cablenet'], // Chipre
  '+40': ['Orange', 'Digi', 'Vodafone'], // Rumanía
  '+421': ['O2', 'Orange', 'Telekom', '4ka'], // Eslovaquia
  '+386': ['Telekom Slovenije', 'A1', 'Telemach', 'T-2'], // Eslovenia
  '+372': ['Telia', 'Elisa', 'Tele2'], // Estonia
  '+371': ['LMT', 'Tele2', 'Bite'], // Letonia
  '+370': ['Tele2', 'Telia', 'Bitė'], // Lituania
  '+36': ['Magyar Telekom', 'Yettel', 'One'], // Hungría
  '+420': ['T-Mobile', 'O2', 'Vodafone'], // Chequia
  '+352': ['POST', 'Tango', 'Orange'], // Luxemburgo
  '+43': ['A1', 'Magenta', 'Drei'], // Austria
  '+41': ['Swisscom', 'Sunrise', 'Salt'], // Suiza
  '+423': ['FL1', '7acht', 'Swisscom'], // Liechtenstein
  '+61': ['Telstra', 'Optus', 'Vodafone'], // Australia
  '+64': ['One NZ', 'Spark', '2degrees'], // Nueva Zelanda
  '+65': ['Singtel', 'StarHub', 'M1', 'SIMBA'], // Singapur
  '+852': ['China Mobile', 'csl', '3 (Three)', 'SmarTone'], // Hong Kong
  '+27': ['Vodacom', 'MTN', 'Cell C', 'Telkom'], // Sudáfrica
  '+966': ['stc', 'Mobily', 'Zain'], // Arabia Saudita
  '+973': ['Batelco', 'Zain', 'stc'], // Baréin
  '+974': ['Ooredoo', 'Vodafone'], // Catar
  '+971': ['e& (etisalat)', 'du'], // Emiratos Árabes Unidos
  '+965': ['Zain', 'Ooredoo', 'stc'], // Kuwait
  '+968': ['Omantel', 'Ooredoo', 'Vodafone'], // Omán
};

/**
 * Obtiene los carriers del país especificado
 * @param {string} countryCode - Código de país (ej: '+52')
 * @returns {string[]} Nombres de los operadores, o [] si el país no tiene lista: quien los muestra pone
 *   entonces un texto traducido (antes salía «Carrier 1», «Carrier 2»… tal cual en pantalla)
 */
export function getCarriers(countryCode) {
  return carriersByCountry[countryCode] ?? [];
}

/**
 * Genera mensaje dinámico con los carriers del país
 * @param {string} countryCode - Código de país (ej: '+52')
 * @returns {string} Mensaje formateado con los carriers
 */
export function getCarriersMessage(countryCode) {
  const carriers = getCarriers(countryCode);
  return carriers.join(' • ');
}
