import { fail, redirect } from '@sveltejs/kit'
import {
  buscarUsuarioPorNombre,
  crearSesion,
  generarTokenDeSesion,
  ponerCookieDeSesion,
  verificarPasswordDeCuenta,
} from '$lib/server/auth.js'
import { direccionSegura, limiteDeLogin, segundosDeEspera, textoDeEspera } from '$lib/server/limiteDeIntentos.js'
import { rutaInterna } from '$lib/rutaInterna.js'

/**
 * Si ya hay sesion, no tiene sentido mostrar el formulario. El destino viene de la query, asi que
 * se valida igual que en la accion: /admin/login?volver=https://otro-sitio no puede sacar de aqui.
 */
export function load({ locals, url }) {
  if (locals.usuario) {
    redirect(303, rutaInterna(url.searchParams.get('volver')))
  }
}

export const actions = {
  default: async ({ request, cookies, url, getClientAddress, setHeaders }) => {
    const datos = await request.formData()
    const usuario = String(datos.get('usuario') ?? '').trim()
    const password = String(datos.get('password') ?? '')

    if (!usuario || !password) {
      return fail(400, { usuario, error: 'Falta el usuario o la contraseña' })
    }

    // Límite de intentos (ver limiteDeIntentos.js): se cuenta por la dirección de quien se
    // conecta y por el nombre que escribió, exista o no esa cuenta. Quien está en espera no
    // llega a que se evalúe su contraseña, ni siquiera si es la correcta.
    const quien = { direccion: direccionSegura(getClientAddress), usuario }
    const espera = limiteDeLogin.espera(quien)

    if (espera > 0) {
      setHeaders({ 'retry-after': String(segundosDeEspera(espera)) })
      return fail(429, { usuario, error: textoDeEspera(espera) })
    }

    const cuenta = buscarUsuarioPorNombre(usuario)

    // El mismo mensaje para "no existe" y "contraseña mala", y se verifica
    // igual cuando la cuenta no existe: si se respondiera distinto, o más
    // rápido, se podría averiguar qué usuarios existen probando nombres.
    const valida = verificarPasswordDeCuenta(password, cuenta)

    if (!cuenta || !valida) {
      limiteDeLogin.anotarFallo(quien)

      // Si con este fallo se le acabaron los intentos, se le dice ya: que no gaste el
      // siguiente (quizá con la contraseña buena) para enterarse de que tiene que esperar.
      const esperaAhora = limiteDeLogin.espera(quien)

      if (esperaAhora > 0) {
        setHeaders({ 'retry-after': String(segundosDeEspera(esperaAhora)) })
        return fail(429, { usuario, error: `Usuario o contraseña incorrectos. ${textoDeEspera(esperaAhora)}` })
      }

      return fail(400, { usuario, error: 'Usuario o contraseña incorrectos' })
    }

    limiteDeLogin.anotarAcierto(quien)

    const token = generarTokenDeSesion()
    const { expiraEn } = crearSesion(token, cuenta.id)
    ponerCookieDeSesion(cookies, token, expiraEn)

    // El destino viene de la query, asi que se valida que sea una ruta interna:
    // sin esto, /admin/login?volver=https://otro-sitio seria un redirect
    // abierto, util para phishing con un dominio que el usuario reconoce.
    redirect(303, rutaInterna(url.searchParams.get('volver')))
  },
}
