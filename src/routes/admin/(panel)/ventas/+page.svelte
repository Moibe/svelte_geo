<script>
  import { enhance } from '$app/forms'
  import { invalidateAll } from '$app/navigation'
  import {
    EVENTOS_PRINCIPALES,
    LLEGADAS,
    csvDeCambios,
    csvDeVentas,
    jsonDeVentas,
    nombreDeArchivo,
    rotuloDeEvento,
  } from '$lib/ventasFormato.js'

  let { data } = $props()

  let actualizando = $state(false)

  // Con muchas ventas no se pintan todas de entrada: las más nuevas, y un botón para ver más.
  // Las descargas llevan siempre todas.
  const TANDA = 50
  const CAMBIOS_A_LA_VISTA = 100
  let ventasALaVista = $state(TANDA)

  let filas = $derived(data.ventas.map((venta) => venta.fila))
  let ultima = $derived(data.ventas[0] ?? null)
  // Las que todavía pueden cambiar: muy recientes, o sin su recorrido porque no se pudo leer la base de actividad.
  let porCompletar = $derived(data.ventas.filter((venta) => !venta.completa).length)
  // Los valores con los que empezó el historial no son cambios.
  let cambiosHechos = $derived(data.cambios.filter((cambio) => cambio.origen !== 'inicio').length)
  let etiquetas = $derived(new Map(data.flags.map((flag) => [flag.clave, flag.etiqueta])))

  /** Los flags agrupados como en el panel («Modo», «Venta», «Tiempos»…), en su mismo orden. */
  let grupos = $derived.by(() => {
    const lista = []

    for (const flag of data.flags) {
      let grupo = lista.find((g) => g.nombre === flag.grupo)
      if (!grupo) {
        grupo = { nombre: flag.grupo, flags: [] }
        lista.push(grupo)
      }
      grupo.flags.push(flag)
    }

    return lista
  })

  // Las llegadas y lo que tiene interruptor en el panel se muestran siempre, aunque valgan cero;
  // el resto, solo si ocurrió.
  const SIEMPRE = new Set([...LLEGADAS, ...EVENTOS_PRINCIPALES])

  /** Cuántos pasos del camino se pintan como máximo: los últimos. */
  const PASOS_A_LA_VISTA = 40

  const METODOS = {
    phone: 'Un número en el simulador',
    browser: 'La ubicación de su navegador',
    ip: 'Por su IP',
    none: 'Ninguna',
  }

  const ORIGENES = {
    inicio: 'Valor inicial',
    panel: 'Cambio en el panel',
    detectado: 'Cambio detectado',
  }

  /** Cómo se escribe el valor de una bandera. El estado nunca se dice solo con color: lleva signo y texto. */
  function valorDeBandera(valor) {
    if (valor === null || valor === undefined) return { tipo: 'nada', texto: 'Sin dato' }
    if (valor === true) return { tipo: 'si', icono: '✓', texto: 'Encendida' }
    if (valor === false) return { tipo: 'no', icono: '–', texto: 'Apagada' }
    if (valor === '') return { tipo: 'dato', texto: '(vacío)' }
    return { tipo: 'dato', texto: String(valor) }
  }

  /** Las banderas de una fila que ya no existen en el panel. */
  function retiradas(banderas) {
    return Object.keys(banderas ?? {}).filter((clave) => !etiquetas.has(clave))
  }

  function sinBanderas(banderas) {
    return Object.values(banderas ?? {}).every((valor) => valor === null || valor === undefined)
  }

  function conteos(veces) {
    return Object.entries(veces ?? {})
      .filter(([tipo, n]) => SIEMPRE.has(tipo) || n > 0)
      .map(([tipo, n]) => ({ tipo, n, rotulo: rotuloDeEvento(tipo) }))
  }

  /**
   * El camino de la última visita: desde su última llegada al sitio hasta pulsar «Comprar», con
   * las repeticiones seguidas juntas («Tocó el mapa ×3»). Si no hay ninguna llegada anotada, todo
   * lo que se tenga.
   */
  function caminoDe(recorrido) {
    const camino = Array.isArray(recorrido?.camino) ? recorrido.camino : []
    let inicio = -1
    camino.forEach((paso, i) => {
      if (LLEGADAS.includes(paso.tipo)) inicio = i
    })

    const pasos = []
    for (const paso of camino.slice(Math.max(inicio, 0))) {
      const anterior = pasos[pasos.length - 1]
      if (anterior && anterior.tipo === paso.tipo) anterior.veces += 1
      else pasos.push({ tipo: paso.tipo, rotulo: rotuloDeEvento(paso.tipo), veces: 1 })
    }

    return {
      conLlegada: inicio >= 0,
      recortado: pasos.length > PASOS_A_LA_VISTA,
      pasos: pasos.slice(-PASOS_A_LA_VISTA),
    }
  }

  function duracion(segundos) {
    if (segundos === null || segundos === undefined) return null
    if (segundos < 60) return `${segundos} s`

    const minutos = Math.floor(segundos / 60)
    if (minutos < 60) return segundos % 60 ? `${minutos} min ${segundos % 60} s` : `${minutos} min`

    return minutos % 60 ? `${Math.floor(minutos / 60)} h ${minutos % 60} min` : `${Math.floor(minutos / 60)} h`
  }

  function lapso(minutos) {
    if (minutos === null || minutos === undefined) return null
    if (minutos < 1) return 'menos de un minuto'
    if (minutos < 60) return `${minutos} min`

    const horas = Math.floor(minutos / 60)
    if (horas < 24) return minutos % 60 ? `${horas} h ${minutos % 60} min` : `${horas} h`

    const dias = Math.floor(horas / 24)
    const texto = `${dias} ${dias === 1 ? 'día' : 'días'}`
    return horas % 24 ? `${texto} ${horas % 24} h` : texto
  }

  /** Los dos tiempos de la visita en la que compró, en una frase cada uno. Solo los que se saben. */
  function tiemposDe(recorrido, conLlegada) {
    const frases = []
    const visita = lapso(recorrido.minutos_desde_la_ultima_llegada)
    const ventana = duracion(recorrido.segundos_de_la_ventana_al_clic)

    if (conLlegada && visita) frases.push(`Esa visita empezó ${visita} antes de pulsar «Comprar».`)
    if (ventana) frases.push(`Con la ventana de compra abierta tardó ${ventana} en decidirse.`)

    return frases.join(' ')
  }

  function llegada(origen, cual) {
    const tipo = origen?.[`${cual}_visita`]
    if (!tipo) return null
    if (tipo !== 'anuncio') return 'Sin anuncio'

    const campana = [origen[`${cual}_utm_source`], origen[`${cual}_utm_medium`], origen[`${cual}_utm_campaign`]].filter(Boolean).join(' / ')
    const termino = origen[`${cual}_utm_term`]

    return `Desde un anuncio${campana ? ` (${campana})` : ''}${termino ? ` · «${termino}»` : ''}`
  }

  function siONo(valor) {
    if (valor === null || valor === undefined) return null
    return valor ? 'Sí' : 'No'
  }

  /** Los datos sueltos de una venta: de dónde llegó y cómo estaba al comprar. Solo los que se saben. */
  function datosDe(venta) {
    const { fila, textos } = venta
    const { origen, contexto } = fila
    const clics = [origen?.con_gclid ? 'Google' : null, origen?.con_fbclid ? 'Meta' : null].filter(Boolean)
    const metodo = contexto?.metodo_de_busqueda

    return [
      ['Primera llegada', llegada(origen, 'primera')],
      ['Última llegada', llegada(origen, 'ultima')],
      ['Clic en un anuncio de', clics.length ? clics.join(' y ') : null],
      ['Idioma del sitio', contexto?.idioma],
      ['País del visitante', textos.paisDelVisitante],
      ['Búsqueda que hizo', metodo ? (Object.hasOwn(METODOS, metodo) ? METODOS[metodo] : metodo) : null],
      ['Usó la ubicación del navegador', siONo(contexto?.uso_gps)],
      ['Zona horaria', contexto?.zona_horaria],
      ['Hora en su reloj', contexto?.hora_local],
      ['Tardó en pagar', duracion(fila.venta.segundos_hasta_pagar)],
      ['Volvió al sitio después de pagar', siONo(fila.venta.volvio_al_sitio)],
    ].filter(([, valor]) => valor !== null && valor !== undefined && valor !== '')
  }

  /**
   * use:enhance del botón «Actualizar». Igual que en la página de flags: esta función ES el
   * manejador, y lo que devuelve es lo que corre después de la respuesta.
   */
  function alActualizar() {
    actualizando = true

    return async ({ update }) => {
      await update({ reset: false })
      actualizando = false
    }
  }

  // Al volver a la pestaña con una lectura de hace más de un minuto, se pide otra sola.
  $effect(() => {
    const alVolver = async () => {
      if (document.visibilityState !== 'visible' || actualizando) return
      if (Date.now() - (data.leidoEn ?? 0) < 60_000) return

      actualizando = true
      try {
        await invalidateAll()
      } finally {
        actualizando = false
      }
    }

    document.addEventListener('visibilitychange', alVolver)
    return () => document.removeEventListener('visibilitychange', alVolver)
  })

  /** Arma el archivo en el navegador, con las filas que ya están en la página, y lo baja. */
  function descargar(nombre, contenido, tipo) {
    const url = URL.createObjectURL(new Blob([contenido], { type: tipo }))
    const enlace = document.createElement('a')

    enlace.href = url
    enlace.download = nombre
    document.body.append(enlace)
    enlace.click()
    enlace.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const sinTextos = (cambios) => cambios.map(({ cuando, ...cambio }) => cambio)

  function descargarCsv() {
    descargar(nombreDeArchivo('ventas', 'csv'), csvDeVentas(filas, data.flags), 'text/csv;charset=utf-8')
  }

  function descargarJson() {
    descargar(
      nombreDeArchivo('ventas', 'json'),
      jsonDeVentas({ filas, flags: data.flags, cambios: sinTextos(data.cambios) }),
      'application/json;charset=utf-8'
    )
  }

  function descargarCambios() {
    descargar(nombreDeArchivo('cambios-de-banderas', 'csv'), csvDeCambios(sinTextos(data.cambios), data.flags), 'text/csv;charset=utf-8')
  }
</script>

<svelte:head>
  <title>Ventas · geoservices</title>
  <meta name="robots" content="noindex" />
</svelte:head>

<div class="contenido">
  <header>
    <div>
      <h1>Ventas</h1>
      <p class="sub">
        Una fila por cada venta: las banderas que estaban puestas cuando la persona pulsó
        «Comprar» y lo que hizo antes en el sitio. Días y horas del centro de México.
      </p>
    </div>

    <form method="POST" action="?/actualizar" use:enhance={alActualizar} class="actualizar">
      <button type="submit" class="boton" disabled={actualizando}>
        {actualizando ? 'Leyendo…' : 'Actualizar'}
      </button>
      {#if data.leido}
        <span class="leido">Leído de Stripe a las {data.leido}</span>
      {/if}
    </form>
  </header>

  {#if data.estado === 'error'}
    <p class="aviso error" role="alert">
      No se pudieron anotar ni leer las ventas en la base del sitio. Pulsa «Actualizar» para
      intentarlo de nuevo.
    </p>
  {/if}
  {#if data.stripe === 'sin-llave'}
    <p class="aviso error" role="alert">
      El servidor no tiene la llave de lectura de Stripe (<code>STRIPE_API_KEY_GEOSPACE</code>),
      así que no puede saber si hay ventas nuevas. Abajo están las que ya se habían anotado.
    </p>
  {:else if data.stripe === 'error'}
    <p class="aviso" role="status">
      Stripe no respondió, así que no se sabe si hay ventas nuevas: abajo están las que ya se
      habían anotado. Pulsa «Actualizar» para intentarlo de nuevo.
    </p>
  {/if}
  {#if data.actividad === 'sin-acceso'}
    <p class="aviso" role="status">
      No se pudo leer la base de actividad, así que a las ventas más recientes les falta lo que la
      persona hizo antes de comprar. Se completan solas en la siguiente lectura.
    </p>
  {/if}
  {#if data.incompleto}
    <p class="aviso" role="status">
      Stripe tiene más ventas de las que se alcanzaron a leer en esta pasada. Pulsa «Actualizar»
      para seguir anotando.
    </p>
  {/if}

  <div class="cuerpo" class:atenuado={actualizando}>
    <section class="cifras" aria-label="Resumen">
      <div class="cifra principal">
        <span class="rotulo">Ventas anotadas</span>
        <span class="valor">{data.ventas.length}</span>
        <span class="pie">
          {#if data.ventas.length === 0}
            Todavía ninguna
          {:else if porCompletar === 0}
            Cada una con su fila completa
          {:else}
            {porCompletar} todavía {porCompletar === 1 ? 'puede' : 'pueden'} completarse
          {/if}
        </span>
      </div>

      <div class="cifra">
        <span class="rotulo">Última venta</span>
        {#if ultima}
          <span class="valor">{ultima.textos.importe ?? '—'}</span>
          <span class="pie">{ultima.textos.cuando}</span>
        {:else}
          <span class="valor">—</span>
          <span class="pie">Todavía ninguna</span>
        {/if}
      </div>

      <div class="cifra">
        <span class="rotulo">Cambios de banderas</span>
        <span class="valor">{cambiosHechos}</span>
        <span class="pie">Anotados desde que existe el historial</span>
      </div>
    </section>

    <section>
      <h2>Descargar para estudiarlas</h2>

      <div class="descargas">
        <button type="button" class="boton" onclick={descargarCsv} disabled={filas.length === 0}>
          Ventas en CSV
        </button>
        <button type="button" class="boton" onclick={descargarJson} disabled={filas.length === 0}>
          Todo en JSON
        </button>
        <button type="button" class="boton" onclick={descargarCambios} disabled={data.cambios.length === 0}>
          Cambios de banderas en CSV
        </button>
      </div>

      <p class="nota">
        El CSV trae una línea por venta y se abre con Excel. El JSON trae lo mismo más la
        explicación de cada dato y el historial de banderas: es el mejor para dárselo a una IA.
        Ninguno lleva teléfonos, direcciones IP, correos ni identificadores de personas.
      </p>
    </section>

    <section>
      <h2>Ventas</h2>

      {#if data.ventas.length === 0}
        <p class="vacio">
          Todavía no hay ventas anotadas. En cuanto Stripe registre un pago de este sitio, al
          abrir esta página aparece aquí con su fila.
        </p>
      {:else}
        {#each data.ventas.slice(0, ventasALaVista) as venta, i (venta.fila.venta.clave)}
          {@const fila = venta.fila}
          {@const recorrido = fila.recorrido}
          {@const datos = datosDe(venta)}
          {@const camino = caminoDe(recorrido)}
          {@const tiempos = recorrido.estado === 'conocido' ? tiemposDe(recorrido, camino.conLlegada) : ''}
          <details class="venta" open={i === 0}>
            <summary>
              <span class="texto">
                <span class="cuando">
                  {venta.textos.cuando}
                  {#if fila.banderas?.['price-testing'] === true}
                    <span class="marca">Precio de prueba</span>
                  {/if}
                  {#if recorrido.compras_anteriores > 0}
                    <span class="marca">Ya había comprado</span>
                  {/if}
                  {#if recorrido.estado === 'sin-acceso'}
                    <span class="marca">Falta su recorrido</span>
                  {:else}
                    {#if recorrido.estado !== 'conocido'}
                      <span class="marca">Sin recorrido</span>
                    {/if}
                    {#if !venta.completa}
                      <span class="marca">Reciente: aún puede completarse</span>
                    {/if}
                  {/if}
                </span>
                <span class="detalle">
                  {venta.textos.importe ?? 'Importe desconocido'}{#if venta.textos.pais}&nbsp;· pagó desde {venta.textos.pais}{/if}
                </span>
              </span>
              <span class="abrir" aria-hidden="true"></span>
            </summary>

            <div class="bloques">
              <div class="bloque">
                <h3>Banderas cuando pulsó «Comprar»</h3>

                {#if sinBanderas(fila.banderas)}
                  <p class="sin-dato">
                    No se sabe: el historial de banderas todavía no cubría esa fecha. De cada
                    bandera se conoce su valor desde la última vez que se cambió.
                  </p>
                {:else}
                  <div class="grupos">
                    {#each grupos as grupo (grupo.nombre)}
                      <div class="grupo">
                        <h4>{grupo.nombre}</h4>
                        <dl class="pares">
                          {#each grupo.flags as flag (flag.clave)}
                            {@const valor = valorDeBandera(fila.banderas?.[flag.clave])}
                            <div class="par" class:larga={valor.tipo === 'dato' && flag.tipo === 'texto'}>
                              <dt>{flag.etiqueta}</dt>
                              <dd class="bandera" class:apagado={valor.tipo === 'no' || valor.tipo === 'nada'}>
                                {#if valor.icono}
                                  <span class="icono" class:si={valor.tipo === 'si'} aria-hidden="true">{valor.icono}</span>
                                {/if}
                                <span class:codigo={valor.tipo === 'dato' && flag.tipo === 'texto'}>{valor.texto}</span>
                              </dd>
                            </div>
                          {/each}
                        </dl>
                      </div>
                    {/each}

                    {#if retiradas(fila.banderas).length > 0}
                      <div class="grupo">
                        <h4>Ya no están en el panel</h4>
                        <dl class="pares">
                          {#each retiradas(fila.banderas) as clave (clave)}
                            {@const valor = valorDeBandera(fila.banderas[clave])}
                            <div class="par">
                              <dt><span class="codigo">{clave}</span></dt>
                              <dd class="bandera" class:apagado={valor.tipo === 'no' || valor.tipo === 'nada'}>
                                {#if valor.icono}
                                  <span class="icono" class:si={valor.tipo === 'si'} aria-hidden="true">{valor.icono}</span>
                                {/if}
                                <span>{valor.texto}</span>
                              </dd>
                            </div>
                          {/each}
                        </dl>
                      </div>
                    {/if}
                  </div>
                {/if}
              </div>

              <div class="bloque">
                <h3>Lo que hizo antes de comprar</h3>

                {#if recorrido.estado === 'conocido'}
                  {#if camino.pasos.length > 0}
                    <div class="parte">
                      <h4>{camino.conLlegada ? 'Su última visita, en orden' : 'Lo que hizo, en orden'}</h4>
                      <ol class="camino">
                        {#if camino.recortado}
                          <li><span class="paso" aria-label="Hay pasos anteriores que no se muestran">…</span></li>
                        {/if}
                        {#each camino.pasos as paso, n (n)}
                          <li>
                            <span class="paso" class:final={paso.tipo === 'buy_click' && n === camino.pasos.length - 1}>
                              {paso.rotulo}{#if paso.veces > 1}<span class="repite">&nbsp;×{paso.veces}</span>{/if}
                            </span>
                          </li>
                        {/each}
                      </ol>
                      {#if tiempos}
                        <p class="nota">{tiempos}</p>
                      {/if}
                    </div>
                  {/if}

                  <div class="parte">
                    <h4>En total, contando todas sus visitas</h4>
                    <dl class="pares doble conteos">
                      {#each conteos(recorrido.veces) as conteo (conteo.tipo)}
                        <div class="par" class:cero={conteo.n === 0}>
                          <dt>{conteo.rotulo}</dt>
                          <dd class="num">{conteo.n}</dd>
                        </div>
                      {/each}
                    </dl>
                  </div>

                  <p class="nota">
                    {recorrido.eventos}
                    {recorrido.eventos === 1 ? 'evento anotado' : 'eventos anotados'} de ese navegador
                    antes de pulsar «Comprar»{#if venta.textos.primeraActividad}, el primero el {venta.textos.primeraActividad}
                      ({lapso(recorrido.minutos_desde_la_primera_actividad)} antes){/if}.
                    {#if recorrido.dias_con_actividad > 1}
                      Estuvo en el sitio en {recorrido.dias_con_actividad} días distintos.
                    {/if}
                    {#if recorrido.compras_anteriores > 0}
                      Ya tenía {recorrido.compras_anteriores}
                      {recorrido.compras_anteriores === 1 ? 'compra anterior' : 'compras anteriores'}.
                    {/if}
                  </p>
                {:else if recorrido.estado === 'sin-identificador'}
                  <p class="sin-dato">
                    No se sabe: el pago llegó sin el identificador de Analytics del navegador (la
                    persona no dio permiso de analítica, o su navegador lo bloquea), así que no hay
                    forma de saber cuáles eventos fueron suyos.
                  </p>
                {:else if recorrido.estado === 'sin-eventos'}
                  <p class="sin-dato">
                    No se sabe: no hay ningún evento anotado de ese navegador antes de la compra.
                  </p>
                {:else}
                  <p class="sin-dato">
                    Todavía no se pudo leer la base de actividad. Se completa sola en la siguiente
                    lectura.
                  </p>
                {/if}
              </div>

              {#if datos.length > 0}
                <div class="bloque">
                  <h3>De dónde llegó y cómo compró</h3>

                  <dl class="pares doble">
                    {#each datos as [rotulo, valor] (rotulo)}
                      <div class="par">
                        <dt>{rotulo}</dt>
                        <dd>{valor}</dd>
                      </div>
                    {/each}
                  </dl>
                </div>
              {/if}
            </div>
          </details>
        {/each}

        {#if data.ventas.length > ventasALaVista}
          <button type="button" class="boton mas" onclick={() => (ventasALaVista += TANDA)}>
            Ver más ventas (faltan {data.ventas.length - ventasALaVista})
          </button>
        {/if}
      {/if}
    </section>

    <section>
      <h2>Historial de banderas</h2>

      {#if data.cambios.length === 0}
        <p class="vacio">Todavía no hay nada anotado en el historial de banderas.</p>
      {:else}
        <details class="venta">
          <summary>
            <span class="texto">
              <span class="cuando">{data.cambios.length} {data.cambios.length === 1 ? 'valor anotado' : 'valores anotados'}</span>
              <span class="detalle">
                Con qué valor empezó cada bandera y cada cambio desde entonces. De aquí sale la
                configuración que tenía el sitio en cualquier momento.
              </span>
            </span>
            <span class="abrir" aria-hidden="true"></span>
          </summary>

          <div class="marco">
            <table>
              <thead>
                <tr>
                  <th scope="col">Desde</th>
                  <th scope="col">Bandera</th>
                  <th scope="col">Valor</th>
                  <th scope="col">Qué es</th>
                </tr>
              </thead>
              <tbody>
                {#each [...data.cambios].reverse().slice(0, CAMBIOS_A_LA_VISTA) as cambio, n (n)}
                  {@const valor = valorDeBandera(cambio.valor)}
                  <tr>
                    <td data-rotulo="Desde">{cambio.cuando ?? cambio.desde}</td>
                    <th scope="row">{etiquetas.get(cambio.clave) ?? cambio.clave}</th>
                    <td data-rotulo="Valor">
                      <span class="bandera" class:apagado={valor.tipo === 'no' || valor.tipo === 'nada'}>
                        {#if valor.icono}
                          <span class="icono" class:si={valor.tipo === 'si'} aria-hidden="true">{valor.icono}</span>
                        {/if}
                        <span>{valor.texto}</span>
                      </span>
                    </td>
                    <td data-rotulo="Qué es">{ORIGENES[cambio.origen] ?? cambio.origen}</td>
                  </tr>
                {/each}
              </tbody>
            </table>

            {#if data.cambios.length > CAMBIOS_A_LA_VISTA}
              <p class="nota">
                Aquí están los {CAMBIOS_A_LA_VISTA} más recientes. La descarga «Cambios de banderas en CSV»
                los trae todos.
              </p>
            {/if}
          </div>
        </details>
      {/if}
    </section>
  </div>
</div>

<style>
  .contenido {
    max-width: 52rem;
    margin: 0 auto;
    padding: 2rem 1.25rem 4rem;
  }

  header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 1.25rem;
    margin-bottom: 1.75rem;
  }

  h1 {
    margin: 0;
    font-size: 1.8rem;
    letter-spacing: -0.01em;
  }

  .sub {
    margin: 0.35rem 0 0;
    font-size: 0.9rem;
    color: rgba(255, 255, 255, 0.7);
    max-width: 34rem;
  }

  .actualizar {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 0.35rem;
    flex-shrink: 0;
  }

  .boton {
    padding: 0.5rem 0.9rem;
    border-radius: 9px;
    border: 1px solid rgba(255, 255, 255, 0.3);
    background: rgba(255, 255, 255, 0.12);
    color: #fff;
    cursor: pointer;
    font-size: 0.85rem;
    font-family: inherit;
  }

  .boton:hover:not(:disabled) {
    background: rgba(255, 255, 255, 0.22);
  }

  .boton:disabled {
    opacity: 0.6;
    cursor: default;
  }

  .leido {
    font-size: 0.75rem;
    color: rgba(255, 255, 255, 0.6);
    white-space: nowrap;
  }

  .aviso {
    margin: 0 0 1.25rem;
    padding: 0.8rem 1.1rem;
    border-radius: 12px;
    background: rgba(255, 255, 255, 0.08);
    border: 1px solid rgba(255, 255, 255, 0.3);
    font-size: 0.9rem;
    line-height: 1.4;
  }

  .aviso.error {
    border-color: rgba(255, 138, 128, 0.8);
  }

  .aviso code,
  .codigo {
    font-family: ui-monospace, 'Cascadia Code', Menlo, monospace;
    font-size: 0.8rem;
    overflow-wrap: anywhere;
  }

  /* Mientras se vuelve a leer se conserva lo que había, atenuado: sin saltos de pantalla. */
  .cuerpo {
    transition: opacity 0.15s ease;
  }

  .cuerpo.atenuado {
    opacity: 0.55;
  }

  section {
    margin-bottom: 2rem;
  }

  h2 {
    margin: 0 0 0.6rem;
    font-size: 0.78rem;
    text-transform: uppercase;
    letter-spacing: 0.09em;
    color: rgba(255, 255, 255, 0.55);
  }

  .cifras {
    display: grid;
    grid-template-columns: 1fr 1.4fr 1fr;
    gap: 0.6rem;
  }

  .cifra {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    padding: 1rem 1.1rem;
    border-radius: 12px;
    background: rgba(255, 255, 255, 0.08);
    border: 1px solid rgba(255, 255, 255, 0.14);
  }

  .rotulo {
    font-size: 0.82rem;
    color: rgba(255, 255, 255, 0.7);
  }

  .valor {
    font-size: 2rem;
    font-weight: 600;
    line-height: 1.15;
    letter-spacing: -0.01em;
  }

  .principal .valor {
    font-size: 3.25rem;
    line-height: 1.05;
  }

  .pie {
    font-size: 0.8rem;
    color: rgba(255, 255, 255, 0.62);
  }

  .descargas {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  .nota {
    margin: 0.6rem 0 0;
    font-size: 0.8rem;
    color: rgba(255, 255, 255, 0.6);
    line-height: 1.45;
  }

  .vacio {
    margin: 0;
    padding: 1.1rem;
    border-radius: 12px;
    background: rgba(255, 255, 255, 0.08);
    border: 1px dashed rgba(255, 255, 255, 0.25);
    font-size: 0.9rem;
    color: rgba(255, 255, 255, 0.75);
    line-height: 1.45;
  }

  /* Cada venta es una tarjeta que se abre: cerrada muestra cuándo, cuánto y desde dónde. */
  .venta {
    border-radius: 12px;
    background: rgba(255, 255, 255, 0.08);
    border: 1px solid rgba(255, 255, 255, 0.14);
  }

  .venta + .venta {
    margin-top: 0.5rem;
  }

  .mas {
    display: block;
    margin: 0.75rem auto 0;
  }

  summary {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    padding: 0.8rem 1.1rem;
    cursor: pointer;
    list-style: none;
    border-radius: 12px;
  }

  summary::-webkit-details-marker {
    display: none;
  }

  summary:hover {
    background: rgba(255, 255, 255, 0.05);
  }

  summary:focus-visible {
    outline: 2px solid #fff;
    outline-offset: 2px;
  }

  .texto {
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
    min-width: 0;
  }

  .cuando {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.2rem 0.5rem;
    font-size: 0.95rem;
    font-weight: 600;
  }

  .marca {
    padding: 0.1rem 0.5rem;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.14);
    font-size: 0.72rem;
    font-weight: 500;
    color: rgba(255, 255, 255, 0.85);
    white-space: nowrap;
  }

  .detalle {
    font-size: 0.82rem;
    color: rgba(255, 255, 255, 0.62);
    line-height: 1.4;
  }

  /* La flecha que dice si la tarjeta está abierta. */
  .abrir {
    flex-shrink: 0;
    width: 0.55rem;
    height: 0.55rem;
    margin-right: 0.2rem;
    border-right: 2px solid rgba(255, 255, 255, 0.7);
    border-bottom: 2px solid rgba(255, 255, 255, 0.7);
    transform: rotate(45deg);
    transition: transform 0.15s ease;
  }

  details[open] > summary .abrir {
    transform: rotate(-135deg);
  }

  .bloques {
    padding: 0.2rem 1.1rem 1.1rem;
  }

  .bloque {
    padding-top: 0.9rem;
    border-top: 1px solid rgba(255, 255, 255, 0.1);
  }

  .bloque + .bloque {
    margin-top: 1rem;
  }

  h3 {
    margin: 0 0 0.6rem;
    font-size: 0.9rem;
    font-weight: 600;
  }

  h4 {
    margin: 0 0 0.3rem;
    font-size: 0.72rem;
    font-weight: 500;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: rgba(255, 255, 255, 0.55);
  }

  /* Los grupos se reparten en dos columnas parejas: un grupo corto no deja un hueco debajo. */
  .grupos {
    columns: 2;
    column-gap: 1.75rem;
    margin-bottom: -1rem;
  }

  .grupo {
    break-inside: avoid;
    padding-bottom: 1rem;
  }

  .parte + .parte {
    margin-top: 1rem;
  }

  .pares {
    margin: 0;
  }

  /* Listas largas de dato y valor: en pantalla ancha, a dos columnas. */
  .doble {
    columns: 2;
    column-gap: 1.75rem;
  }

  .doble .par {
    break-inside: avoid;
    border-top: 1px solid rgba(255, 255, 255, 0.07);
  }

  /* El camino: los pasos en orden, con una flecha entre uno y el siguiente. */
  .camino {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem 0;
    margin: 0;
    padding: 0;
    list-style: none;
    font-size: 0.82rem;
  }

  .camino li {
    display: inline-flex;
    align-items: center;
  }

  .camino li:not(:last-child)::after {
    content: '→';
    content: '→' / '';
    margin: 0 0.4rem;
    color: rgba(255, 255, 255, 0.5);
  }

  .paso {
    padding: 0.18rem 0.55rem;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.1);
    white-space: nowrap;
  }

  .paso.final {
    background: rgba(255, 255, 255, 0.24);
    font-weight: 600;
  }

  .repite {
    color: rgba(255, 255, 255, 0.72);
  }

  .par {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.75rem;
    padding: 0.28rem 0;
    font-size: 0.86rem;
  }

  .par + .par {
    border-top: 1px solid rgba(255, 255, 255, 0.07);
  }

  dt {
    color: rgba(255, 255, 255, 0.8);
    min-width: 0;
  }

  dd {
    margin: 0;
    text-align: right;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  /* El texto del valor va en el color del texto; el color lo lleva el signo de al lado. */
  /* «Encendida» y «Apagada» no se parten ni se encogen: si falta espacio, el que se parte es el
     nombre de la bandera. Un identificador largo sí puede partirse. */
  .bandera {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    white-space: nowrap;
    flex-shrink: 0;
  }

  .bandera:has(.codigo) {
    white-space: normal;
    flex-shrink: 1;
  }

  .bandera.apagado {
    color: rgba(255, 255, 255, 0.65);
  }

  .icono {
    display: inline-grid;
    place-items: center;
    flex-shrink: 0;
    width: 1.15rem;
    height: 1.15rem;
    border-radius: 50%;
    background: rgba(255, 255, 255, 0.16);
    font-size: 0.72rem;
    font-weight: 700;
    line-height: 1;
    color: #fff;
  }

  /* El mismo verde de los interruptores encendidos del panel. */
  .icono.si {
    background: #2e7d32;
    box-shadow: 0 0 0 1px #4caf50;
  }

  .num {
    font-variant-numeric: tabular-nums;
    font-weight: 600;
    flex-shrink: 0;
  }

  .cero {
    color: rgba(255, 255, 255, 0.55);
  }

  .cero dt {
    color: inherit;
  }

  .cero .num {
    font-weight: 400;
  }

  .sin-dato {
    margin: 0;
    font-size: 0.86rem;
    color: rgba(255, 255, 255, 0.7);
    line-height: 1.45;
    max-width: 38rem;
  }

  .marco {
    margin: 0 1.1rem 1.1rem;
    border-top: 1px solid rgba(255, 255, 255, 0.1);
    overflow-x: auto;
  }

  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.86rem;
  }

  th,
  td {
    padding: 0.5rem 0.75rem 0.5rem 0;
    text-align: left;
    vertical-align: baseline;
  }

  thead th {
    font-size: 0.76rem;
    font-weight: 500;
    color: rgba(255, 255, 255, 0.62);
    border-bottom: 1px solid rgba(255, 255, 255, 0.14);
  }

  tbody th {
    font-weight: 600;
  }

  tbody tr + tr > * {
    border-top: 1px solid rgba(255, 255, 255, 0.07);
  }

  tbody td:first-child {
    white-space: nowrap;
    color: rgba(255, 255, 255, 0.8);
  }

  @media (max-width: 640px) {
    header {
      flex-direction: column;
    }

    .actualizar {
      flex-direction: row;
      align-items: center;
      gap: 0.6rem;
    }

    .cifras {
      grid-template-columns: 1fr 1fr;
    }

    .cifras .cifra:nth-child(2) {
      grid-column: 1 / -1;
      grid-row: 2;
    }

    .grupos,
    .doble {
      columns: 1;
    }

    /* Un valor largo (un identificador de Stripe) no cabe al lado de su nombre: va debajo. */
    .par.larga {
      flex-direction: column;
      align-items: flex-start;
      gap: 0.1rem;
    }

    .par.larga dd {
      text-align: left;
    }

    /* En el teléfono la tabla del historial no cabe a lo ancho: cada cambio pasa a ser un
       renglón con la bandera arriba, su valor debajo a todo lo ancho y, al final, desde cuándo y
       qué es, cada dato con su rótulo. */
    .marco {
      overflow: visible;
    }

    table,
    tbody,
    tbody th,
    td {
      display: block;
    }

    thead {
      display: none;
    }

    tbody tr {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 0.3rem 0.75rem;
      padding: 0.7rem 0;
    }

    tbody tr + tr {
      border-top: 1px solid rgba(255, 255, 255, 0.1);
    }

    tbody tr + tr > * {
      border-top: 0;
    }

    tbody th {
      grid-column: 1 / -1;
      grid-row: 1;
      padding: 0;
    }

    td {
      padding: 0;
    }

    tbody td:nth-child(3) {
      grid-column: 1 / -1;
      grid-row: 2;
    }

    tbody td:first-child {
      grid-column: 1;
      grid-row: 3;
      white-space: normal;
    }

    tbody td:nth-child(4) {
      grid-column: 2;
      grid-row: 3;
    }

    td .bandera {
      white-space: normal;
      overflow-wrap: anywhere;
    }

    td::before {
      content: attr(data-rotulo);
      display: block;
      font-size: 0.7rem;
      color: rgba(255, 255, 255, 0.6);
    }
  }
</style>
