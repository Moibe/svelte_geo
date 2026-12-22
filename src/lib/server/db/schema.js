import { sql } from 'drizzle-orm'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

/**
 * Cuentas que pueden entrar al panel de administracion.
 *
 * Mismo patron que shape_up: scrypt guardado como "saltHex:hashHex", sin
 * libreria de auth. La seguridad viene de la aleatoriedad del token de sesion
 * y de que el servidor nunca guarda el token crudo, no de una clave compartida.
 */
export const usuarios = sqliteTable('usuarios', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  usuario: text('usuario').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  creadoEn: text('creado_en')
    .notNull()
    .default(sql`(datetime('now'))`),
})

/**
 * Sesiones abiertas.
 *
 * El id es el SHA-256 del token; el token crudo vive SOLO en la cookie. Asi,
 * alguien que se lleve la base no puede suplantar a nadie con lo que hay ahi.
 */
export const sesiones = sqliteTable('sesiones', {
  id: text('id').primaryKey(),
  usuarioId: integer('usuario_id')
    .notNull()
    .references(() => usuarios.id, { onDelete: 'cascade' }),
  expiraEn: integer('expira_en').notNull(), // unix ms
})

/**
 * Los flags que antes vivian en Firestore.
 *
 * Es una tabla clave/valor y no una fila con columnas a proposito: asi el
 * formulario del panel se arma SOLO a partir de estas filas (tipo, etiqueta,
 * grupo, orden), y agregar un flag nuevo es insertar una fila en vez de tocar
 * el schema, la UI y el codigo que lo lee.
 *
 * `valor` va como TEXT con JSON adentro para que un booleano, un numero y un
 * string se guarden igual sin inventar tres columnas.
 */
export const flags = sqliteTable('flags', {
  clave: text('clave').primaryKey(),
  valor: text('valor').notNull(),
  tipo: text('tipo').notNull(), // 'boolean' | 'number' | 'texto'
  etiqueta: text('etiqueta').notNull(),
  descripcion: text('descripcion'),
  grupo: text('grupo').notNull(),
  orden: integer('orden').notNull().default(0),
  actualizadoEn: text('actualizado_en')
    .notNull()
    .default(sql`(datetime('now'))`),
})

/**
 * Historial de cambios de los flags: una fila cada vez que un flag cambia de valor.
 *
 * La tabla `flags` solo sabe el valor de AHORA. Para estudiar las ventas hace falta saber
 * que configuracion habia cuando ocurrio cada una, y eso no se puede reconstruir despues:
 * hay que irlo anotando. Con esto se responde "como estaban los flags tal dia a tal hora".
 *
 * `valor` va igual que en `flags` (JSON en texto). `desde` es UTC con el mismo formato que
 * `flags.actualizado_en` ('AAAA-MM-DD HH:MM:SS'), asi que se comparan como texto.
 *
 * `origen`:
 *   - 'inicio':    el valor que tenia el flag cuando empezo el historial (su `desde` es el
 *                  `actualizado_en` de ese momento: se sabe que valia eso al menos desde ahi).
 *   - 'panel':     un cambio hecho desde /admin.
 *   - 'detectado': el valor de la base no coincidia con el ultimo anotado (un flag nuevo que
 *                  agrego el seed, o un cambio hecho a mano en la base).
 *
 * Nunca se borra ni se edita: solo se agregan filas. Ver $lib/server/historialDeFlags.js.
 */
export const flagsHistorial = sqliteTable('flags_historial', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  clave: text('clave').notNull(),
  valor: text('valor').notNull(),
  desde: text('desde')
    .notNull()
    .default(sql`(datetime('now'))`),
  origen: text('origen').notNull(),
})

/**
 * Una fila por cada vez que alguien llego a la pantalla de pago de Stripe, pagara o no, para
 * estudiarlas despues. (La tabla se llama `ventas` porque nacio solo con las pagadas.)
 *
 * `estado` dice como termino esa pantalla de pago: 'pagada', 'vencida' (Stripe la cierra a las
 * 24 horas si nadie paga) o 'abierta' (todavia puede pagar). Es lo que dice Stripe; la
 * sincronizacion lo actualiza mientras siga abierta.
 *
 * `fila` (JSON) es el registro de estudio ya armado: los flags que habia cuando la persona
 * pulso «Comprar», los conteos de lo que hizo antes en el sitio, de donde llego y el
 * importe. Lo arma $lib/server/ventas.js a partir de tres fuentes: la sesion de pago de
 * Stripe, el historial de flags y la base de actividad (tracking).
 *
 * Las columnas sueltas son los datos de la sesion de Stripe con los que la fila se puede
 * volver a armar sin preguntarle otra vez a Stripe (si la base de actividad no se pudo leer
 * la primera vez, o si el formato de la fila cambia: `version`).
 *
 * `persona` es el identificador de Analytics del navegador que pago (el mismo que guarda la
 * base de actividad en cada evento). Es lo que une la venta con su recorrido; NO sale del
 * servidor ni va en las descargas. Si alguien pide que se borren sus datos, a sus filas de
 * esta tabla se les vacia `persona` y se marcan sin terminar, DESPUES de borrar lo suyo de la
 * base de actividad: asi se rearman solas, ya sin recorrido (el paso a paso esta en COOKIES.md,
 * «Lo que este trabajo NO resuelve», punto 8). Borrar la fila no sirve: se volveria a anotar
 * desde Stripe.
 *
 * `completa` es false mientras la fila pueda cambiar: no se pudo leer la base de actividad,
 * la pantalla de pago sigue abierta, o es tan reciente que todavia puede llegar el regreso de
 * la persona al sitio.
 */
export const ventas = sqliteTable('ventas', {
  sesion: text('sesion').primaryKey(), // cs_... de Stripe
  creada: integer('creada').notNull(), // unix ms: cuando se abrio la pantalla de pago
  importe: integer('importe'), // amount_total tal cual viene de Stripe (en la subunidad)
  moneda: text('moneda'),
  pais: text('pais'),
  persona: text('persona'),
  // 'pagada' | 'vencida' | 'abierta'. Las filas anteriores a esta columna eran todas ventas.
  estado: text('estado').notNull().default('pagada'),
  fila: text('fila').notNull(),
  completa: integer('completa', { mode: 'boolean' }).notNull().default(false),
  version: integer('version').notNull(),
  anotadaEn: text('anotada_en')
    .notNull()
    .default(sql`(datetime('now'))`),
})
