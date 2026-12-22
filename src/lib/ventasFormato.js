/**
 * El formato de la fila de una venta (la que arma $lib/server/ventas.js): los eventos que
 * cuenta, cómo se llaman en español, qué significa cada dato y cómo se descarga.
 *
 * Vive fuera de $lib/server porque lo usan los dos lados: el servidor para armar la fila y la
 * página /admin/ventas para pintarla y para generar las descargas (CSV y JSON) en el navegador,
 * con las filas que ya tiene cargadas. Aquí no hay nada secreto ni se importa nada del servidor.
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

const CAMPOS_DE_VENTA = [
  'clave',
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

const CAMPOS_DE_CONTEXTO = ['idioma', 'pais', 'lada', 'metodo_de_busqueda', 'pais_por_ip', 'uso_gps', 'zona_horaria', 'hora_local']

/**
 * Qué significa cada dato. Va dentro de la descarga en JSON, para que quien la estudie (una
 * persona o una IA) no tenga que adivinar.
 */
export const DICCIONARIO = {
  venta: {
    clave: 'Últimos 12 caracteres del número de la sesión de pago de Stripe. Sirve para encontrar la venta en Stripe.',
    fecha_utc: 'Momento en que se abrió la pantalla de pago de Stripe, es decir, cuando la persona pulsó «Comprar» (UTC).',
    dia: 'Ese mismo momento, como día de calendario en la hora del centro de México.',
    hora: 'Ese mismo momento, como hora del centro de México.',
    dia_de_la_semana: 'Día de la semana de ese día (hora del centro de México).',
    importe: 'Lo cobrado, en unidades de la moneda (100 = cien pesos, no centavos).',
    moneda: 'Moneda del cobro.',
    pais_del_pago: 'País de quien pagó según Stripe (el de su medio de pago).',
    volvio_al_sitio: 'Si después de pagar la persona regresó al sitio y su navegador anotó la compra. Solo en ese caso la compra pudo informarse a Google Analytics y Google Ads desde su navegador.',
    segundos_hasta_pagar: 'Segundos entre abrir la pantalla de pago y el cobro. Vacío si no se sabe.',
    segundos_hasta_volver: 'Segundos entre abrir la pantalla de pago y el regreso al sitio. Vacío si no volvió o no se sabe.',
  },
  banderas:
    'El valor de cada bandera (flag) del panel en el momento en que se abrió la pantalla de pago. Vacío o null = no se sabe: el historial de cambios de banderas todavía no cubría esa fecha.',
  recorrido: {
    estado: '«conocido»: se encontró la actividad de ese navegador. «sin-identificador»: el pago no traía el identificador de Analytics del navegador (no dio permiso de analítica, o lo bloquea) y no se puede saber qué hizo antes. «sin-eventos»: el pago sí traía el identificador, pero no hay ningún evento suyo anterior a la compra (por ejemplo, porque se borraron a petición de la persona); tampoco se sabe qué hizo. «sin-acceso»: no se pudo leer la base de actividad; se vuelve a intentar. Fuera de «conocido», los datos del recorrido, del origen y del contexto van vacíos: vacío quiere decir «no se sabe», no cero.',
    eventos: 'Total de eventos anotados de ese navegador antes de pulsar «Comprar», contando todas sus visitas y no solo la última.',
    veces: 'Cuántas veces ocurrió cada evento antes de pulsar «Comprar»: ad_visit (llegó desde un anuncio), organic_visit (llegó sin anuncio), phone_search (buscó un número), map_wait (se quedó en el mapa el tiempo fijado en el panel), map_interaction (tocó el mapa), zoom_in y zoom_out, sell_pop (vio la ventana de compra), buy_click (pulsó «Comprar», incluida la vez que terminó en esta venta), flake_out (volvió de la pantalla de pago sin pagar), page_refresh, page_close, lada_change, language_change.',
    primera_actividad_utc: 'El primer evento que se tiene de ese navegador (UTC).',
    minutos_desde_la_primera_actividad: 'Minutos entre ese primer evento y pulsar «Comprar».',
    minutos_desde_la_ultima_llegada:
      'Minutos entre su última llegada al sitio y pulsar «Comprar»: cuánto llevaba la visita en la que compró. Una llegada es una visita nueva (ad_visit u organic_visit); recargar la página o volver de la pantalla de pago no cuenta como llegada. Vacío si no hay ninguna llegada anotada.',
    segundos_de_la_ventana_al_clic:
      'Segundos entre que se le abrió la ventana de compra y el clic en «Comprar» que terminó en esta venta: cuánto tardó en decidirse con la ventana abierta. Vacío si no quedaron anotados los dos.',
    dias_con_actividad: 'En cuántos días de calendario distintos (hora del centro de México) hubo actividad antes de comprar.',
    compras_anteriores: 'Cuántas compras anteriores tiene anotadas ese mismo navegador.',
    camino:
      'Lo que hizo antes de pulsar «Comprar», paso por paso y en orden (del más viejo al más nuevo). Cada paso lleva el tipo de evento y «segundos_antes»: cuántos segundos faltaban para que se abriera la pantalla de pago. Son como máximo los últimos 200 pasos: si «eventos» es mayor, faltan los más viejos. En el CSV va en una sola celda, solo los tipos, separados por « > ».',
  },
  origen: {
    primera_visita: 'Cómo llegó la primera vez: «anuncio» si la dirección traía parámetros de campaña o un identificador de clic; «sin anuncio» si no.',
    primera_utm: 'primera_utm_source, _medium, _campaign, _term y _content: los parámetros de campaña de esa primera llegada.',
    ultima_visita: 'Lo mismo para la última llegada antes de comprar.',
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
 * Las columnas de la tabla de ventas: una por dato, en orden fijo. Las de banderas salen de los
 * flags del panel (en su orden) más cualquier otra que aparezca en las filas; las de eventos, de
 * la lista fija más cualquier tipo nuevo que traiga alguna fila.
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
    ...CAMPOS_DE_VENTA.map((campo) => ({ nombre: campo === 'clave' ? 'venta' : campo, valor: (fila) => fila.venta?.[campo] })),
    ...claves.map((clave) => ({ nombre: `bandera_${columna(clave)}`, valor: (fila) => propia(fila.banderas, clave) })),
    { nombre: 'recorrido', valor: (fila) => fila.recorrido?.estado },
    { nombre: 'eventos_antes_de_comprar', valor: (fila) => fila.recorrido?.eventos },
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

/** El CSV de las ventas: una fila por venta. */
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

/**
 * Todo junto en un JSON: qué es, qué significa cada dato, las banderas con su nombre y su
 * descripción, las ventas y el historial de cambios de banderas.
 *
 * @param {{ filas: any[], flags?: any[], cambios?: any[], generado?: number }} datos
 */
export function jsonDeVentas({ filas, flags = [], cambios = [], generado = Date.now() }) {
  return JSON.stringify(
    {
      que_es:
        'Registro de ventas de geoservices.space. Cada elemento de «ventas» es una venta lograda, con la configuración del sitio (banderas) en el momento en que la persona pulsó «Comprar», lo que hizo antes en el sitio, de dónde llegó y cuánto pagó. «cambios_de_banderas» es el historial de la configuración: sirve para saber qué había puesto en cualquier otro momento. No contiene números de teléfono, direcciones IP, correos ni identificadores de personas.',
      generado_utc: `${new Date(generado).toISOString().slice(0, 19)}Z`,
      diccionario: DICCIONARIO,
      origen_de_los_cambios: {
        inicio: 'El valor que tenía la bandera cuando empezó el historial; su fecha es la de su último cambio conocido.',
        panel: 'Un cambio hecho desde el panel.',
        detectado: 'Un cambio que no pasó por el panel (una bandera nueva, o una edición directa en la base).',
      },
      banderas: flags.map(({ clave, etiqueta, descripcion, grupo, tipo }) => ({ clave, nombre: etiqueta, descripcion: descripcion ?? null, grupo, tipo })),
      ventas: filas,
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
