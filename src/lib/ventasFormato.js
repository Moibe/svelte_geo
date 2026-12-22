/**
 * El formato de la fila de una llegada a la pantalla de pago (la que arma $lib/server/ventas.js):
 * los eventos que cuenta, cómo se llaman en español, qué significa cada dato y cómo se descarga.
 *
 * Vive fuera de $lib/server porque lo usan los dos lados: el servidor para armar la fila y las
 * descargas (CSV y JSON), y la página /admin/ventas para pintarla. Aquí no hay nada secreto ni se
 * importa nada del servidor.
 */

/**
 * Los eventos que anota el sitio, en el orden en que suelen ocurrir. Cada fila lleva el conteo
 * de todos (cero incluido), para que todas tengan las mismas columnas.
 */
export const TIPOS_DE_EVENTO = [
  'ad_visit',
  'organic_visit',
  'phone_search',
  'map_wait',
  'map_interaction',
  'zoom_in',
  'zoom_out',
  'sell_pop',
  'buy_click',
  'flake_out',
  'page_refresh',
  'page_close',
  'lada_change',
  'language_change',
]

/** Cómo se le dice a cada evento en la página. Un tipo que no esté aquí se muestra con su nombre. */
export const ROTULOS_DE_EVENTO = {
  ad_visit: 'Llegó desde un anuncio',
  organic_visit: 'Llegó sin anuncio',
  phone_search: 'Buscó un número',
  map_wait: 'Se quedó viendo el mapa',
  map_interaction: 'Tocó el mapa',
  zoom_in: 'Acercó el mapa',
  zoom_out: 'Alejó el mapa',
  sell_pop: 'Vio la ventana de compra',
  buy_click: 'Pulsó «Comprar»',
  flake_out: 'Volvió del pago sin pagar',
  page_refresh: 'Recargó la página',
  page_close: 'Cerró o dejó la página',
  lada_change: 'Cambió la lada',
  language_change: 'Cambió el idioma',
  otros: 'Otros eventos',
}

/**
 * El rótulo de un tipo de evento; el que no tenga uno se muestra con su nombre. Con Object.hasOwn
 * porque el tipo lo escribe quien manda el evento: uno llamado «constructor» no debe encontrar
 * nada heredado.
 */
export function rotuloDeEvento(tipo) {
  return Object.hasOwn(ROTULOS_DE_EVENTO, tipo) ? ROTULOS_DE_EVENTO[tipo] : String(tipo)
}

/** Las dos formas de llegar al sitio: con ellas empieza cada visita. */
export const LLEGADAS = ['ad_visit', 'organic_visit']

/** Los cuatro que tienen interruptor en el panel («Conversiones») más el clic de compra: lo primero que se mira. */
export const EVENTOS_PRINCIPALES = ['phone_search', 'map_wait', 'map_interaction', 'sell_pop', 'buy_click']

/**
 * Cómo se escriben en la página el sistema y el navegador, que en la fila van en minúsculas
 * («ios», «chrome»). Lo que no esté aquí se muestra como viene, con mayúscula inicial.
 */
const NOMBRES_DE_DISPOSITIVO = {
  android: 'Android',
  ios: 'iOS',
  windows: 'Windows',
  macos: 'macOS',
  linux: 'Linux',
  chromeos: 'ChromeOS',
  chrome: 'Chrome',
  safari: 'Safari',
  firefox: 'Firefox',
  edge: 'Edge',
  samsung: 'Samsung Internet',
  opera: 'Opera',
}

/** 'ios' -> 'iOS'; 'teléfono' -> 'Teléfono'; null si no hay dato. */
export function nombreDeDispositivo(valor) {
  if (typeof valor !== 'string' || !valor) return null
  if (Object.hasOwn(NOMBRES_DE_DISPOSITIVO, valor)) return NOMBRES_DE_DISPOSITIVO[valor]
  return valor.charAt(0).toUpperCase() + valor.slice(1)
}

const CAMPOS_DE_PAGO = [
  'clave',
  'resultado',
  'fecha_utc',
  'dia',
  'hora',
  'dia_de_la_semana',
  'importe',
  'moneda',
  'pais_del_pago',
  'volvio_al_sitio',
  'segundos_hasta_pagar',
  'segundos_hasta_volver',
  'intentos_anteriores',
  'compro_despues',
]

const CAMPOS_DE_RECORRIDO = [
  'primera_actividad_utc',
  'minutos_desde_la_primera_actividad',
  'minutos_desde_la_ultima_llegada',
  'segundos_de_la_ventana_al_clic',
  'dias_con_actividad',
  'compras_anteriores',
]

const CAMPOS_DE_ORIGEN = [
  'primera_visita',
  'primera_utm_source',
  'primera_utm_medium',
  'primera_utm_campaign',
  'primera_utm_term',
  'primera_utm_content',
  'ultima_visita',
  'ultima_utm_source',
  'ultima_utm_medium',
  'ultima_utm_campaign',
  'ultima_utm_term',
  'ultima_utm_content',
  'con_gclid',
  'con_fbclid',
]

const CAMPOS_DE_CONTEXTO = [
  'idioma',
  'pais',
  'lada',
  'metodo_de_busqueda',
  'pais_por_ip',
  'uso_gps',
  'zona_horaria',
  'hora_local',
  'dispositivo',
  'sistema',
  'navegador',
]

/**
 * Qué significa cada dato. Va dentro de la descarga en JSON, para que quien la estudie (una
 * persona o una IA) no tenga que adivinar.
 */
export const DICCIONARIO = {
  pago: {
    clave: 'Últimos 12 caracteres del número de la sesión de pago de Stripe. Sirve para encontrarla en Stripe.',
    resultado:
      'Cómo terminó esa pantalla de pago. «pagada»: la persona pagó; es una venta. «sin pagar»: la pantalla de pago se cerró sin que pagara (Stripe la vence a las 24 horas). «abierta»: todavía no vence y la persona aún puede pagar; esa fila es provisional y termina siendo una de las otras dos.',
    fecha_utc: 'Momento en que se abrió la pantalla de pago de Stripe, es decir, cuando la persona pulsó «Comprar» (UTC).',
    dia: 'Ese mismo momento, como día de calendario en la hora del centro de México.',
    hora: 'Ese mismo momento, como hora del centro de México.',
    dia_de_la_semana: 'Día de la semana de ese día (hora del centro de México).',
    importe: 'Lo cobrado —o, si no pagó, lo que se le iba a cobrar—, en unidades de la moneda (100 = cien pesos, no centavos).',
    moneda: 'Moneda de ese importe.',
    pais_del_pago: 'País de quien pagó según Stripe (el de su dirección de facturación). Vacío si no pagó.',
    volvio_al_sitio:
      'Si después de abrir la pantalla de pago la persona regresó al sitio y su navegador lo anotó, dentro de las 25 horas siguientes. En una «pagada» es el regreso después de pagar: solo en ese caso la compra pudo informarse a Google Analytics y Google Ads desde su navegador. En una «sin pagar» o «abierta» es que volvió al sitio sin haber pagado. «no» quiere decir que no quedó anotado ningún regreso; vacío, que no se puede saber (no hay identificador del navegador o no se pudo leer la base de actividad).',
    segundos_hasta_pagar: 'Segundos entre abrir la pantalla de pago y el cobro. Vacío si no pagó o no se sabe.',
    segundos_hasta_volver: 'Segundos entre abrir la pantalla de pago y ese regreso al sitio. Vacío si no volvió o no se sabe.',
    intentos_anteriores:
      'Cuántas veces había llegado antes ese mismo navegador a la pantalla de pago sin pagar. Se calcula al descargar, con todo lo anotado hasta ese momento. Vacío si no hay identificador del navegador.',
    compro_despues:
      'Si ese mismo navegador pagó en una llegada posterior a esta: en una «sin pagar», que terminó comprando en otro intento; en una «pagada», que volvió a comprar. Se calcula al descargar, con todo lo anotado hasta ese momento («no» puede pasar a «si» más adelante). Vacío si no hay identificador del navegador.',
  },
  banderas:
    'El valor de cada bandera (flag) del panel en el momento en que se abrió la pantalla de pago. Vacío o null = no se sabe: el historial de cambios de banderas todavía no cubría esa fecha.',
  recorrido: {
    estado:
      '«conocido»: se encontró la actividad de ese navegador. «sin-identificador»: la sesión de pago no traía el identificador de Analytics del navegador (no dio permiso de analítica, o lo bloquea) y no se puede saber qué hizo antes. «sin-eventos»: sí traía el identificador, pero no hay ningún evento suyo anterior (por ejemplo, porque se borraron a petición de la persona); tampoco se sabe qué hizo. «sin-acceso»: no se pudo leer la base de actividad; se vuelve a intentar. Fuera de «conocido», los datos del recorrido, del origen y del contexto van vacíos: vacío quiere decir «no se sabe», no cero.',
    eventos: 'Total de eventos anotados de ese navegador hasta pulsar «Comprar» (ese clic incluido), contando todas sus visitas y no solo la última.',
    clic_anotado:
      'Si quedó anotado el clic en «Comprar» que abrió esta pantalla de pago (se busca desde 10 minutos antes de que se abriera hasta 30 segundos después). «si»: el recorrido termina exactamente en ese clic y el contexto es el de ese clic. «no»: ese clic no llegó a anotarse (el aviso se perdió, o el navegador lo bloqueó); el recorrido es entonces todo lo que se sabe de ese navegador hasta que se abrió la pantalla de pago y puede faltarle lo último que hizo, «segundos_de_la_ventana_al_clic» va vacío, y el contexto se toma de lo último que hizo solo si fue dentro de esos 10 minutos (si no, va vacío). Vacío: no se sabe (la fila no tiene recorrido, o se armó antes de que existiera este dato).',
    veces:
      'Cuántas veces ocurrió cada evento hasta pulsar «Comprar»: ad_visit (llegó desde un anuncio), organic_visit (llegó sin anuncio), phone_search (buscó un número), map_wait (se quedó en el mapa el tiempo fijado en el panel), map_interaction (tocó el mapa), zoom_in y zoom_out, sell_pop (vio la ventana de compra), buy_click (pulsó «Comprar», incluida la vez que abrió esta pantalla de pago), flake_out (volvió de una pantalla de pago anterior sin pagar), page_refresh, page_close, lada_change, language_change.',
    primera_actividad_utc: 'El primer evento que se tiene de ese navegador (UTC).',
    minutos_desde_la_primera_actividad: 'Minutos entre ese primer evento y abrirse la pantalla de pago.',
    minutos_desde_la_ultima_llegada:
      'Minutos entre su última llegada al sitio y abrirse la pantalla de pago: cuánto llevaba esa visita. Una llegada es una visita nueva (ad_visit u organic_visit); recargar la página o volver de la pantalla de pago no cuenta como llegada. Vacío si no hay ninguna llegada anotada.',
    segundos_de_la_ventana_al_clic:
      'Segundos entre que se le abrió la ventana de compra y el clic en «Comprar» que abrió esta pantalla de pago: cuánto tardó en decidirse con la ventana abierta. Vacío si no quedaron anotados los dos.',
    dias_con_actividad: 'En cuántos días de calendario distintos (hora del centro de México) hubo actividad hasta pulsar «Comprar».',
    compras_anteriores: 'Cuántas compras anteriores tiene anotadas ese mismo navegador.',
    camino:
      'Lo que hizo hasta pulsar «Comprar», paso por paso y en orden (del más viejo al más nuevo); el último paso es ese clic, si quedó anotado. Cada paso lleva el tipo de evento y «segundos_antes»: cuántos segundos faltaban para que se abriera la pantalla de pago. Son como máximo los últimos 200 pasos: si «eventos» es mayor, faltan los más viejos. En el CSV va en una sola celda, solo los tipos, separados por « > ».',
  },
  origen: {
    primera_visita: 'Cómo llegó la primera vez: «anuncio» si la dirección traía parámetros de campaña o un identificador de clic; «sin anuncio» si no.',
    primera_utm: 'primera_utm_source, _medium, _campaign, _term y _content: los parámetros de campaña de esa primera llegada.',
    ultima_visita: 'Lo mismo para la última llegada antes de pulsar «Comprar».',
    ultima_utm: 'ultima_utm_source, _medium, _campaign, _term y _content: los parámetros de campaña de esa última llegada.',
    con_gclid: 'Si alguno de sus eventos traía un identificador de clic de Google Ads (no se guarda el identificador, solo si lo había).',
    con_fbclid: 'Lo mismo para un identificador de clic de Meta.',
  },
  contexto: {
    idioma: 'Idioma del sitio cuando pulsó «Comprar».',
    pais: 'País del visitante según su IP: el que decide el precio que se le mostró.',
    lada: 'Código telefónico de ese país, sin el signo +.',
    metodo_de_busqueda: 'La búsqueda que había hecho: phone (un número en el simulador), browser (la ubicación de su navegador), ip (por su IP) o none.',
    pais_por_ip: 'El país que devolvió la búsqueda por IP, si hizo una.',
    uso_gps: 'Si en algún momento usó la ubicación de su navegador.',
    zona_horaria: 'Zona horaria del dispositivo.',
    hora_local: 'La hora del reloj de la persona cuando pulsó «Comprar».',
    dispositivo:
      'Clase de dispositivo desde el que pulsó «Comprar»: «teléfono», «tableta» o «computadora». Vacío si ese clic es anterior a que se empezara a anotar este dato.',
    sistema: 'Su sistema, en general y sin versión: android, ios (iPhone o iPad), windows, macos, linux, chromeos u «otro». Vacío igual que «dispositivo».',
    navegador:
      'Su navegador, en general y sin versión: chrome, safari, firefox, edge, samsung, opera, «dentro de una app» (el navegador que traen dentro Instagram, Facebook, TikTok y otras apps) u «otro». Vacío igual que «dispositivo».',
  },
}

/** Un nombre que se puede usar como parte de un nombre de columna. */
const columna = (texto) => String(texto).replace(/[^A-Za-z0-9]+/g, '_')

/**
 * El valor de una propiedad PROPIA del objeto. Las claves de `banderas` y de `veces` no son fijas
 * (una bandera nueva, un tipo de evento nuevo): con objeto[clave] una que se llamara
 * «constructor» devolvería lo heredado en las filas que no la tienen.
 */
const propia = (objeto, clave) => (objeto && Object.hasOwn(objeto, clave) ? objeto[clave] : undefined)

/** El camino en una sola celda: 'organic_visit > map_wait > sell_pop > buy_click'. */
function caminoEnTexto(camino) {
  if (!Array.isArray(camino)) return null
  return camino.map((paso) => paso?.tipo ?? 'otros').join(' > ')
}

/**
 * Las columnas de la tabla: una por dato, en orden fijo, las mismas para las pagadas y las no
 * pagadas. Las de banderas salen de los flags del panel (en su orden) más cualquier otra que
 * aparezca en las filas; las de eventos, de la lista fija más cualquier tipo nuevo que traiga
 * alguna fila.
 *
 * @param {any[]} filas
 * @param {{ clave: string }[]} [flags]
 * @returns {{ nombre: string, valor: (fila: any) => unknown }[]}
 */
export function columnasDeVentas(filas, flags = []) {
  const claves = flags.map((f) => f.clave)
  const tipos = [...TIPOS_DE_EVENTO]

  for (const fila of filas) {
    for (const clave of Object.keys(fila.banderas ?? {})) if (!claves.includes(clave)) claves.push(clave)
    for (const tipo of Object.keys(fila.recorrido?.veces ?? {})) if (!tipos.includes(tipo)) tipos.push(tipo)
  }
  // «otros» siempre al final.
  if (tipos.includes('otros')) tipos.push(tipos.splice(tipos.indexOf('otros'), 1)[0])

  return [
    ...CAMPOS_DE_PAGO.map((campo) => ({ nombre: campo, valor: (fila) => fila.pago?.[campo] })),
    ...claves.map((clave) => ({ nombre: `bandera_${columna(clave)}`, valor: (fila) => propia(fila.banderas, clave) })),
    { nombre: 'recorrido', valor: (fila) => fila.recorrido?.estado },
    { nombre: 'eventos_hasta_pulsar_comprar', valor: (fila) => fila.recorrido?.eventos },
    { nombre: 'clic_anotado', valor: (fila) => fila.recorrido?.clic_anotado },
    // Con el recorrido conocido, un evento que no aparece ocurrió cero veces; sin recorrido, no se sabe.
    ...tipos.map((tipo) => ({ nombre: `veces_${columna(tipo)}`, valor: (fila) => (fila.recorrido?.veces ? (propia(fila.recorrido.veces, tipo) ?? 0) : null) })),
    ...CAMPOS_DE_RECORRIDO.map((campo) => ({ nombre: campo, valor: (fila) => fila.recorrido?.[campo] })),
    ...CAMPOS_DE_ORIGEN.map((campo) => ({ nombre: campo, valor: (fila) => fila.origen?.[campo] })),
    ...CAMPOS_DE_CONTEXTO.map((campo) => ({ nombre: campo, valor: (fila) => fila.contexto?.[campo] })),
    // Al final, por larga: la lista de pasos en una sola celda.
    { nombre: 'camino', valor: (fila) => caminoEnTexto(fila.recorrido?.camino) },
  ]
}

/**
 * Una celda de CSV.
 *
 * Los textos de las filas vienen, en parte, de lo que cualquier visitante puede escribir en la
 * dirección de la página (los parámetros de campaña). Una hoja de cálculo ejecuta como fórmula
 * una celda que empieza con = + - o @, así que a esas se les antepone un apóstrofo: se ve el
 * texto tal cual y no se ejecuta nada. Los números y los sí/no no pasan por ahí.
 */
function celda(valor) {
  if (valor === null || valor === undefined) return ''
  if (typeof valor === 'boolean') return valor ? 'si' : 'no'
  if (typeof valor === 'number') return Number.isFinite(valor) ? String(valor) : ''

  let texto = String(valor)
  if (/^[=+\-@\t\r\n]/.test(texto)) texto = `'${texto}`
  if (/[",\r\n]/.test(texto)) texto = `"${texto.replace(/"/g, '""')}"`

  return texto
}

/**
 * Un CSV que Excel abre bien: con la marca de UTF-8 al inicio (sin ella los acentos salen rotos)
 * y finales de línea de Windows.
 *
 * @param {{ nombre: string, valor: (fila: any) => unknown }[]} columnas
 * @param {any[]} filas
 */
export function aCsv(columnas, filas) {
  const lineas = [columnas.map((c) => celda(c.nombre)).join(',')]

  for (const fila of filas) lineas.push(columnas.map((c) => celda(c.valor(fila))).join(','))

  return `\uFEFF${lineas.join('\r\n')}\r\n`
}

/** El CSV de las llegadas a la pantalla de pago: una fila por llegada, pagara o no. */
export function csvDeVentas(filas, flags = []) {
  return aCsv(columnasDeVentas(filas, flags), filas)
}

/** El CSV del historial de banderas: una fila por cambio. */
export function csvDeCambios(cambios, flags = []) {
  const etiquetas = new Map(flags.map((f) => [f.clave, f.etiqueta]))

  return aCsv(
    [
      { nombre: 'desde_utc', valor: (c) => c.desde },
      { nombre: 'bandera', valor: (c) => c.clave },
      { nombre: 'nombre_en_el_panel', valor: (c) => etiquetas.get(c.clave) ?? null },
      { nombre: 'valor', valor: (c) => c.valor },
      { nombre: 'origen', valor: (c) => c.origen },
    ],
    cambios
  )
}

/** Cuántas filas hay de cada resultado. */
export function resumenDeResultados(filas) {
  const cuantas = (resultado) => filas.filter((fila) => fila.pago?.resultado === resultado).length

  return { llegadas: filas.length, pagadas: cuantas('pagada'), sin_pagar: cuantas('sin pagar'), abiertas: cuantas('abierta') }
}

/**
 * Todo junto en un JSON: qué es, qué significa cada dato, las banderas con su nombre y su
 * descripción, las llegadas a la pantalla de pago y el historial de cambios de banderas.
 *
 * @param {{ filas: any[], flags?: any[], cambios?: any[], generado?: number }} datos
 */
export function jsonDeVentas({ filas, flags = [], cambios = [], generado = Date.now() }) {
  return JSON.stringify(
    {
      que_es:
        'Registro de llegadas a la pantalla de pago de geoservices.space. Cada elemento de «llegadas_al_pago» es una vez que alguien pulsó «Comprar» y llegó a la pantalla de pago de Stripe, pagara o no: lo dice «pago.resultado», y las «pagada» son las ventas. Cada una lleva la configuración del sitio (banderas) en ese momento, lo que la persona hizo antes en el sitio, de dónde llegó, desde qué clase de dispositivo y el importe. Las pagadas y las no pagadas llevan exactamente los mismos datos, para poder compararlas. «cambios_de_banderas» es el historial de la configuración: sirve para saber qué había puesto en cualquier otro momento. No contiene números de teléfono, direcciones IP, correos ni identificadores de personas.',
      generado_utc: `${new Date(generado).toISOString().slice(0, 19)}Z`,
      resumen: resumenDeResultados(filas),
      diccionario: DICCIONARIO,
      origen_de_los_cambios: {
        inicio: 'El valor que tenía la bandera cuando empezó el historial; su fecha es la de su último cambio conocido.',
        panel: 'Un cambio hecho desde el panel.',
        detectado: 'Un cambio que no pasó por el panel (una bandera nueva, o una edición directa en la base).',
      },
      banderas: flags.map(({ clave, etiqueta, descripcion, grupo, tipo }) => ({ clave, nombre: etiqueta, descripcion: descripcion ?? null, grupo, tipo })),
      llegadas_al_pago: filas,
      cambios_de_banderas: cambios,
    },
    null,
    2
  )
}

/** El nombre del archivo de una descarga, con la fecha del día: 'ventas-geoservices-2026-12-22.csv'. */
export function nombreDeArchivo(base, extension, ahora = Date.now()) {
  return `${base}-geoservices-${new Date(ahora).toISOString().slice(0, 10)}.${extension}`
}
