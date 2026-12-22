/**
 * Límite de intentos para las puertas del panel que comprueban una contraseña: el login
 * (/admin/login) y el cambio de contraseña (/admin/me).
 *
 * POR QUÉ EXISTE
 *
 * Hasta el 2026-12-22 el login evaluaba cada intento que le llegara, sin tope: quien quisiera
 * podía probar contraseñas una tras otra. Ese día, en los registros de nginx, se vio a un
 * tercero probando contraseñas en el panel de OTRO sitio del mismo servidor. Aquí nadie lo
 * había intentado todavía, y se cerró antes de que alguien lo hiciera.
 *
 * QUÉ SE CUENTA
 *
 * Solo los intentos que se evaluaron y fallaron. Mientras alguien está en espera, sus intentos
 * NO se evalúan (ni se gasta scrypt en ellos) y tampoco se cuentan: la espera no se alarga por
 * insistir, y el ritmo máximo queda en lo que dicen las reglas. Un acierto borra la cuenta.
 *
 * DOS CUENTAS EN EL LOGIN, Y POR QUÉ NO BASTA UNA
 *
 *   1. Por dirección de quien se conecta (5 fallos en 15 minutos, 20 en 24 horas). Es la que
 *      para al caso normal: una máquina probando contraseñas.
 *   2. Por nombre de usuario, venga de donde venga (20 en 15 minutos, 100 en 24 horas). Las
 *      direcciones son baratas: quien reparte sus intentos entre muchas no llega nunca al
 *      tope de la primera cuenta. Esta es más holgada a propósito, para que solo salte con
 *      un ataque repartido y no por los tropiezos de una persona. Y es la que queda si la app
 *      no logra saber la dirección (ver abajo).
 *
 * Se cuenta el nombre que se ESCRIBIÓ, exista o no la cuenta: si solo se contaran los que
 * existen, la espera delataría cuáles existen.
 *
 * LO QUE CUESTA: con la segunda cuenta, quien conozca un nombre de usuario y ataque desde
 * muchas direcciones puede dejar en pausa el login de ESE usuario mientras insista. Las
 * sesiones ya abiertas siguen funcionando (duran 30 días y se renuevan), y se prefirió eso a
 * dejar sin tope un ataque repartido.
 *
 * LA DIRECCIÓN
 *
 * Sale de `event.getClientAddress()`. En producción es el último tramo de X-Forwarded-For
 * (ADDRESS_HEADER + XFF_DEPTH=1 en el .env del droplet), que es el que escribe nginx con la
 * dirección de quien se le conectó: lo que el visitante mande en esa cabecera queda a la
 * izquierda y no se lee. El puerto de la app no se alcanza desde fuera (comprobado el
 * 2026-12-22), así que nadie más que nginx puede escribirla.
 *
 * Si la app no ve una dirección de visitante (la cabecera no llegó, o lo que ve es 127.0.0.1,
 * o sea el propio proxy), NO se cuenta por dirección: sería un solo cajón para todo el mundo,
 * y cinco fallos de cualquiera dejarían fuera al dueño. Queda la cuenta por usuario.
 *
 * De una IPv6 se cuenta su /64: quien tiene una tiene las 2^64 de su red, y contarlas una por
 * una no limitaría nada.
 *
 * DÓNDE VIVE
 *
 * En memoria, en este proceso: se pierde al reiniciar (cada despliegue), y eso es aceptable.
 * Si algún día la app corre en varios procesos (pm2 en modo cluster), cada uno llevaría su
 * cuenta y los topes se multiplicarían: habría que pasarla a la base.
 *
 * La dirección y el nombre NO se escriben en ningún registro ni en la base: son claves de un
 * Map que caduca solo (24 horas como mucho). La política de privacidad dice que «la aplicación
 * no anota tu IP en sus propios registros técnicos», y esto no lo cambia. Guardarlas en la
 * base o imprimirlas en un log sí lo cambiaría: habría que tocar la política en los seis
 * idiomas.
 *
 * Este módulo no importa nada, para poder probarlo con `node --test`.
 */

const MINUTO = 60 * 1000
const HORA = 60 * MINUTO

/** Cada regla: como mucho `max` fallos dentro de los últimos `ventana` milisegundos. */
export const REGLAS_POR_DIRECCION = Object.freeze([
  Object.freeze({ max: 5, ventana: 15 * MINUTO }),
  Object.freeze({ max: 20, ventana: 24 * HORA }),
])

export const REGLAS_POR_USUARIO = Object.freeze([
  Object.freeze({ max: 20, ventana: 15 * MINUTO }),
  Object.freeze({ max: 100, ventana: 24 * HORA }),
])

/** Para el cambio de contraseña, donde se cuenta por cuenta (ya hay sesión). */
export const REGLAS_POR_CUENTA = Object.freeze([
  Object.freeze({ max: 5, ventana: 15 * MINUTO }),
  Object.freeze({ max: 20, ventana: 24 * HORA }),
])

/** Cuántas claves distintas recuerda un contador antes de soltar las más viejas. */
const MAX_CLAVES = 10_000

/** Cada cuánto se barren las claves que ya no tienen ningún fallo vigente. */
const CADA_CUANTO_LIMPIAR = 15 * MINUTO

/** Un nombre de usuario más largo que esto se cuenta por su principio. */
const LARGO_MAXIMO_DE_USUARIO = 64

/**
 * Un contador de fallos por clave, con ventanas deslizantes.
 *
 * Guarda las horas de los últimos fallos de cada clave. No decide qué es un fallo ni qué clave
 * usar: eso lo hace quien lo llama. Una clave `null` nunca se cuenta ni se limita.
 *
 * @param {{ reglas: ReadonlyArray<{ max: number, ventana: number }>, maxClaves?: number }} opciones
 */
export function crearContador({ reglas, maxClaves = MAX_CLAVES } = {}) {
  if (!Array.isArray(reglas) || reglas.length === 0) {
    throw new TypeError('crearContador: hace falta al menos una regla')
  }

  for (const regla of reglas) {
    if (!Number.isInteger(regla?.max) || regla.max < 1 || !(regla.ventana > 0)) {
      throw new TypeError('crearContador: cada regla lleva un `max` entero y una `ventana` en milisegundos')
    }
  }

  const ventanaMayor = Math.max(...reglas.map((r) => r.ventana))
  // Nunca hace falta recordar más fallos que el tope más alto.
  const tope = Math.max(...reglas.map((r) => r.max))

  /** @type {Map<string, number[]>} clave → horas de sus fallos, de la más vieja a la más nueva */
  const fallos = new Map()
  let ultimaLimpieza = -Infinity

  /** Los fallos de una clave que siguen dentro de la ventana mayor, o null si no le queda ninguno. */
  function vigentes(clave, ahora) {
    const lista = fallos.get(clave)
    if (!lista) return null

    let caducados = 0
    while (caducados < lista.length && lista[caducados] <= ahora - ventanaMayor) caducados++
    if (caducados > 0) lista.splice(0, caducados)

    if (lista.length === 0) {
      fallos.delete(clave)
      return null
    }

    return lista
  }

  function limpiar(ahora) {
    ultimaLimpieza = ahora

    for (const [clave, lista] of fallos) {
      if (lista[lista.length - 1] <= ahora - ventanaMayor) fallos.delete(clave)
    }

    // Si aun así sobran, se sueltan las que llevan más tiempo sin fallar (el Map conserva el
    // orden de inserción, y `anotar` reinserta la clave en cada fallo).
    for (const clave of fallos.keys()) {
      if (fallos.size <= maxClaves) break
      fallos.delete(clave)
    }
  }

  return {
    /**
     * Milisegundos que le falta esperar a esta clave; 0 si puede intentarlo ya.
     *
     * @param {string | null | undefined} clave
     * @param {number} [ahora]
     */
    espera(clave, ahora = Date.now()) {
      if (clave == null) return 0

      const lista = vigentes(clave, ahora)
      if (!lista) return 0

      let mayor = 0

      for (const { max, ventana } of reglas) {
        if (lista.length < max) continue

        // El fallo número `max` contando desde el más nuevo. Si sigue dentro de la ventana, hay
        // `max` o más dentro, y la espera termina cuando ESE salga: ahí quedan `max - 1`.
        const decisivo = lista[lista.length - max]
        const falta = decisivo + ventana - ahora

        // Nunca más que la ventana, aunque el reloj del servidor haya retrocedido.
        if (falta > 0) mayor = Math.max(mayor, Math.min(falta, ventana))
      }

      return mayor
    },

    /**
     * Anota un fallo de esta clave.
     *
     * @param {string | null | undefined} clave
     * @param {number} [ahora]
     */
    anotar(clave, ahora = Date.now()) {
      if (clave == null) return

      const lista = vigentes(clave, ahora) ?? []
      const ultimo = lista.length > 0 ? lista[lista.length - 1] : -Infinity

      // Si el reloj retrocedió, el fallo se anota a la hora del anterior: la lista queda en orden.
      lista.push(Math.max(ahora, ultimo))
      if (lista.length > tope) lista.splice(0, lista.length - tope)

      fallos.delete(clave)
      fallos.set(clave, lista)

      if (fallos.size > maxClaves || ahora - ultimaLimpieza >= CADA_CUANTO_LIMPIAR) limpiar(ahora)
    },

    /** Borra la cuenta de esta clave (tras un acierto). */
    olvidar(clave) {
      if (clave != null) fallos.delete(clave)
    },

    /** Cuántas claves recuerda ahora mismo. */
    get claves() {
      return fallos.size
    },
  }
}

/** Los cuatro números de una IPv4 escrita con puntos, o null. */
function partesDeIpv4(texto) {
  const partes = texto.split('.')
  if (partes.length !== 4) return null

  const numeros = []

  for (const parte of partes) {
    // Sin ceros a la izquierda: «010» hay quien lo lee como 8 y quien lo lee como 10.
    if (!/^(0|[1-9]\d{0,2})$/.test(parte)) return null

    const numero = Number(parte)
    if (numero > 255) return null

    numeros.push(numero)
  }

  return numeros
}

/** Los ocho grupos de 16 bits de una IPv6 (con «::» y con una IPv4 al final si la trae), o null. */
function gruposDeIpv6(texto) {
  if (!texto.includes(':')) return null

  let cola = []
  const corte = texto.lastIndexOf(':')
  const final = texto.slice(corte + 1)

  if (final.includes('.')) {
    const v4 = partesDeIpv4(final)
    if (!v4) return null

    cola = [v4[0] * 256 + v4[1], v4[2] * 256 + v4[3]]
    // Se quita la IPv4 con su «:», salvo que ese «:» fuera la mitad de un «::».
    texto = texto.slice(0, corte)
    if (texto.endsWith(':')) texto += ':'
  }

  const mitades = texto.split('::')
  if (mitades.length > 2) return null

  const leer = (trozo) => (trozo === '' ? [] : trozo.split(':').map((h) => (/^[0-9a-f]{1,4}$/.test(h) ? parseInt(h, 16) : NaN)))

  let grupos

  if (mitades.length === 1) {
    grupos = [...leer(mitades[0]), ...cola]
    if (grupos.length !== 8) return null
  } else {
    const antes = leer(mitades[0])
    const despues = [...leer(mitades[1]), ...cola]
    const faltan = 8 - antes.length - despues.length

    // «::» vale por al menos un grupo de ceros.
    if (faltan < 1) return null

    grupos = [...antes, ...new Array(faltan).fill(0), ...despues]
  }

  return grupos.some(Number.isNaN) ? null : grupos
}

const esLocalV4 = (v4) => v4[0] === 127 || v4.every((n) => n === 0)

/**
 * La clave con la que se cuenta una dirección, o null si no sirve para contar.
 *
 * Una IPv4, tal cual. Una IPv6, su /64. Una IPv4 escrita dentro de una IPv6 (::ffff:a.b.c.d),
 * esa IPv4. Y null para lo que no es una dirección de visitante: la propia máquina (127.x,
 * ::1), «sin dirección» (0.0.0.0, ::) o un texto que no es una IP (ver arriba por qué eso no se
 * cuenta en vez de contarse todo junto).
 *
 * @param {unknown} direccion lo que devuelve `event.getClientAddress()`
 * @returns {string | null}
 */
export function claveDeDireccion(direccion) {
  if (typeof direccion !== 'string') return null

  let texto = direccion.trim().toLowerCase()

  // «[2001:db8::1]:443» y «203.0.113.7:51234»: algunos proxies agregan el puerto.
  if (texto.startsWith('[')) {
    const cierre = texto.indexOf(']')
    if (cierre === -1) return null
    texto = texto.slice(1, cierre)
  } else if (/^[\d.]+:\d+$/.test(texto)) {
    texto = texto.slice(0, texto.indexOf(':'))
  }

  // La zona de una dirección de enlace local: fe80::1%eth0.
  const zona = texto.indexOf('%')
  if (zona !== -1) texto = texto.slice(0, zona)

  const v4 = partesDeIpv4(texto)
  if (v4) return esLocalV4(v4) ? null : v4.join('.')

  const grupos = gruposDeIpv6(texto)
  if (!grupos) return null

  if (grupos.slice(0, 5).every((g) => g === 0) && grupos[5] === 0xffff) {
    const dentro = [grupos[6] >> 8, grupos[6] & 255, grupos[7] >> 8, grupos[7] & 255]
    return esLocalV4(dentro) ? null : dentro.join('.')
  }

  // «::» (sin dirección) y «::1» (la propia máquina).
  if (grupos.slice(0, 7).every((g) => g === 0) && grupos[7] <= 1) return null

  return `${grupos.slice(0, 4).map((g) => g.toString(16)).join(':')}::/64`
}

/**
 * La clave con la que se cuenta un nombre de usuario, o null si viene vacío.
 *
 * En minúsculas y sin espacios alrededor, para que «Admin», « admin» y «ＡＤＭＩＮ» no sean
 * tres cuentas distintas con sus propios intentos. La búsqueda de la cuenta sí distingue
 * mayúsculas; contar juntas las variantes es pasarse de estricto, que aquí es el lado seguro.
 *
 * @param {unknown} nombre
 * @returns {string | null}
 */
export function claveDeUsuario(nombre) {
  if (typeof nombre !== 'string') return null

  const limpio = nombre.normalize('NFKC').trim().toLowerCase()
  if (!limpio) return null

  return limpio.length > LARGO_MAXIMO_DE_USUARIO ? limpio.slice(0, LARGO_MAXIMO_DE_USUARIO) : limpio
}

/**
 * La dirección de quien hace la petición, o null si no se puede saber.
 *
 * `getClientAddress()` LANZA cuando ADDRESS_HEADER está configurado y la petición no trae esa
 * cabecera (cualquiera que no pase por nginx, como una prueba directa a 127.0.0.1:3900).
 *
 * @param {() => string} getClientAddress el de `event`
 * @returns {string | null}
 */
export function direccionSegura(getClientAddress) {
  try {
    const direccion = getClientAddress()
    return typeof direccion === 'string' ? direccion : null
  } catch {
    return null
  }
}

/**
 * El límite del login: la cuenta por dirección y la cuenta por usuario, juntas.
 *
 * `quien` es `{ direccion, usuario }` tal como llegan (la dirección de `direccionSegura`, el
 * usuario como se escribió): aquí se convierten en claves.
 *
 * @param {{ reglasPorDireccion?: ReadonlyArray<{ max: number, ventana: number }>, reglasPorUsuario?: ReadonlyArray<{ max: number, ventana: number }>, maxClaves?: number }} [opciones]
 */
export function crearLimiteDeLogin({ reglasPorDireccion = REGLAS_POR_DIRECCION, reglasPorUsuario = REGLAS_POR_USUARIO, maxClaves } = {}) {
  const porDireccion = crearContador({ reglas: reglasPorDireccion, maxClaves })
  const porUsuario = crearContador({ reglas: reglasPorUsuario, maxClaves })

  return {
    /** Milisegundos que le falta esperar a este intento; 0 si se puede evaluar ya. */
    espera({ direccion, usuario }, ahora = Date.now()) {
      return Math.max(porDireccion.espera(claveDeDireccion(direccion), ahora), porUsuario.espera(claveDeUsuario(usuario), ahora))
    },

    /** El intento se evaluó y falló (usuario que no existe o contraseña mala: da igual cuál). */
    anotarFallo({ direccion, usuario }, ahora = Date.now()) {
      porDireccion.anotar(claveDeDireccion(direccion), ahora)
      porUsuario.anotar(claveDeUsuario(usuario), ahora)
    },

    /**
     * Entró. Se borran sus dos cuentas: quien se equivocó cuatro veces y a la quinta acertó no
     * tiene por qué arrastrar esos cuatro fallos. (No abre un atajo: todas las cuentas del
     * panel son de administración, así que quien puede acertar con una ya está dentro.)
     */
    anotarAcierto({ direccion, usuario }) {
      porDireccion.olvidar(claveDeDireccion(direccion))
      porUsuario.olvidar(claveDeUsuario(usuario))
    },
  }
}

/**
 * El aviso que ve quien tiene que esperar. Redondea hacia arriba: nunca invita a volver antes
 * de tiempo.
 *
 * @param {number} milisegundos
 */
export function textoDeEspera(milisegundos) {
  const minutos = Math.ceil(milisegundos / MINUTO)
  let cuanto

  if (minutos <= 1) cuanto = 'un minuto'
  else if (minutos <= 120) cuanto = `${minutos} minutos`
  else cuanto = `${Math.ceil(minutos / 60)} horas`

  return `Demasiados intentos. Espera ${cuanto} y vuelve a intentarlo.`
}

/** Los segundos para la cabecera Retry-After. */
export const segundosDeEspera = (milisegundos) => Math.max(1, Math.ceil(milisegundos / 1000))

// ── Los contadores de la app ────────────────────────────────────────────────
// Uno por proceso. Las pruebas crean los suyos y no tocan estos.

export const limiteDeLogin = crearLimiteDeLogin()

export const limiteDeCambioDePassword = crearContador({ reglas: REGLAS_POR_CUENTA })
