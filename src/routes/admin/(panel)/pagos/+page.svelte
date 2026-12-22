<script>
  import { enhance } from '$app/forms'
  import { invalidateAll } from '$app/navigation'

  let { data } = $props()

  let actualizando = $state(false)

  // El estado nunca se dice solo con color: cada uno lleva su signo y su texto.
  const ESTADOS = {
    pagada: { icono: '✓', texto: 'Pagó' },
    pendiente: { icono: '◷', texto: 'Pago en proceso' },
    abierta: { icono: '…', texto: 'Aún abierta' },
    vencida: { icono: '–', texto: 'No pagó' },
  }

  let hoy = $derived(data.vista?.periodos.find((p) => p.clave === 'hoy'))
  let ayer = $derived(data.vista?.periodos.find((p) => p.clave === 'ayer'))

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

  // Al volver a la pestaña (o al desbloquear el teléfono) con una lectura de hace más de un
  // minuto, se pide otra sola: así lo que se ve al abrirla es lo de ahora.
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
</script>

<svelte:head>
  <title>Pagos · geoservices</title>
  <meta name="robots" content="noindex" />
</svelte:head>

<div class="contenido">
  <header>
    <div>
      <h1>Pagos</h1>
      <p class="sub">
        Cada vez que alguien pulsa «Comprar» y llega a la pantalla de pago de Stripe, y si
        terminó pagando. Días y horas del centro de México.
      </p>
    </div>

    <form method="POST" action="?/actualizar" use:enhance={alActualizar} class="actualizar">
      <button type="submit" class="boton" disabled={actualizando}>
        {actualizando ? 'Leyendo…' : 'Actualizar'}
      </button>
      {#if data.estado === 'ok'}
        <span class="leido">Leído de Stripe a las {data.vista.leido}</span>
      {/if}
    </form>
  </header>

  {#if data.estado === 'sin-llave'}
    <p class="aviso error" role="alert">
      El servidor no tiene la llave de lectura de Stripe (<code>STRIPE_API_KEY_GEOSPACE</code>),
      así que no puede leer las llegadas a la pantalla de pago.
    </p>
  {:else if data.estado !== 'ok'}
    <p class="aviso error" role="alert">
      Stripe no respondió. Pulsa «Actualizar» para intentarlo de nuevo.
    </p>
  {:else}
    {#if data.viejo}
      <p class="aviso" role="status">
        No se pudo leer de Stripe en este momento: se muestra la lectura de las {data.vista.leido}.
      </p>
    {/if}
    {#if data.incompleto}
      <p class="aviso" role="status">
        Hay más llegadas de las que se alcanzaron a leer: las cifras de los periodos largos
        pueden quedar cortas.
      </p>
    {/if}

    <div class="cuerpo" class:atenuado={actualizando}>
      <section class="cifras" aria-label="Hoy">
        <div class="cifra principal">
          <span class="rotulo">Llegaron hoy a la pantalla de pago</span>
          <span class="valor">{hoy.veces}</span>
          <span class="pie">Ayer: {ayer.veces}</span>
        </div>

        <div class="cifra">
          <span class="rotulo">Pagaron hoy</span>
          <span class="valor">{hoy.pagaron}</span>
          <span class="pie">Ayer: {ayer.pagaron}</span>
        </div>

        <div class="cifra">
          <span class="rotulo">Última llegada</span>
          {#if !data.vista.ultima}
            <span class="valor">—</span>
            <span class="pie">Nadie en {data.vista.dias} días</span>
          {:else if data.vista.ultima.fecha === 'Hoy'}
            <span class="valor">{data.vista.ultima.hora}</span>
            <span class="pie">Hoy · {data.vista.ultima.hace}</span>
          {:else}
            <span class="valor">{data.vista.ultima.fecha}</span>
            <span class="pie">{data.vista.ultima.hora} · {data.vista.ultima.hace}</span>
          {/if}
        </div>
      </section>

      <section>
        <h2>Por periodo</h2>

        <div class="marco">
          <table>
            <thead>
              <tr>
                <th scope="col">Periodo</th>
                <th scope="col" class="num">Llegaron</th>
                <th scope="col" class="num">Personas</th>
                <th scope="col" class="num">Pagaron</th>
                <th scope="col" class="num">Cobrado</th>
              </tr>
            </thead>
            <tbody>
              {#each data.vista.periodos as p (p.clave)}
                <tr>
                  <th scope="row">{p.etiqueta}</th>
                  <td class="num" data-rotulo="Llegaron">{p.veces}</td>
                  <td class="num" data-rotulo="Personas">{p.personas}</td>
                  <td class="num" data-rotulo="Pagaron">{p.pagaron}</td>
                  <td class="num" data-rotulo="Cobrado">{p.cobrado || '—'}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>

        <p class="nota">
          «Llegaron» cuenta veces. «Personas» junta a quien lo intentó más de una vez desde el
          mismo navegador, así que es aproximado. Los periodos son días de calendario: «Últimos 7
          días» es hoy y los 6 anteriores.
        </p>
      </section>

      <section>
        <h2>Llegadas</h2>

        {#if data.vista.lista.length === 0}
          <p class="vacio">
            Nadie ha llegado a la pantalla de pago en los últimos {data.vista.dias} días.
          </p>
        {:else}
          <ul class="llegadas">
            {#each data.vista.lista as fila (fila.clave)}
              <li class="fila">
                <div class="texto">
                  <span class="cuando">
                    {fila.fecha}, {fila.hora}
                    {#if fila.intento > 1}<span class="intento">{fila.intento}.º intento</span>{/if}
                  </span>
                  <span class="detalle">
                    {fila.importe ?? 'Importe desconocido'}{#if fila.pais}&nbsp;· {fila.pais}{/if}
                  </span>
                </div>

                <span class="estado" class:pagada={fila.estado === 'pagada'} class:apagado={fila.estado === 'vencida'}>
                  <span class="icono" aria-hidden="true">{ESTADOS[fila.estado].icono}</span>
                  {ESTADOS[fila.estado].texto}
                </span>
              </li>
            {/each}
          </ul>

          {#if data.vista.total > data.vista.lista.length}
            <p class="nota">Se muestran las {data.vista.lista.length} más recientes de {data.vista.total}.</p>
          {/if}
          <p class="nota">
            «Aún abierta»: la pantalla de pago sigue vigente y todavía puede pagar; Stripe la
            vence a las 24 horas. «No pagó»: venció sin pago.
          </p>
        {/if}
      </section>
    </div>
  {/if}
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

  .aviso code {
    font-family: ui-monospace, 'Cascadia Code', Menlo, monospace;
    font-size: 0.82rem;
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
    grid-template-columns: 1.4fr 1fr 1fr;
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

  /* Las cifras grandes van con los números normales de la fuente: los de ancho fijo se ven
     sueltos a este tamaño y solo hacen falta donde las cifras se alinean en columna. */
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

  .marco {
    border-radius: 12px;
    background: rgba(255, 255, 255, 0.08);
    border: 1px solid rgba(255, 255, 255, 0.14);
    overflow-x: auto;
  }

  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.9rem;
  }

  th,
  td {
    padding: 0.65rem 1.1rem;
    text-align: left;
    white-space: nowrap;
  }

  thead th {
    font-size: 0.78rem;
    font-weight: 500;
    color: rgba(255, 255, 255, 0.62);
    border-bottom: 1px solid rgba(255, 255, 255, 0.14);
  }

  tbody th {
    font-weight: 600;
  }

  tbody tr + tr > * {
    border-top: 1px solid rgba(255, 255, 255, 0.08);
  }

  .num {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }

  .nota {
    margin: 0.6rem 0 0;
    font-size: 0.8rem;
    color: rgba(255, 255, 255, 0.6);
    line-height: 1.4;
  }

  .vacio {
    margin: 0;
    padding: 1.1rem;
    border-radius: 12px;
    background: rgba(255, 255, 255, 0.08);
    border: 1px dashed rgba(255, 255, 255, 0.25);
    font-size: 0.9rem;
    color: rgba(255, 255, 255, 0.75);
  }

  .llegadas {
    list-style: none;
    margin: 0;
    padding: 0;
  }

  .fila {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    padding: 0.8rem 1.1rem;
    border-radius: 12px;
    background: rgba(255, 255, 255, 0.08);
    border: 1px solid rgba(255, 255, 255, 0.14);
  }

  .fila + .fila {
    margin-top: 0.5rem;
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

  .intento {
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
  }

  /* El texto del estado va en el color del texto; el color lo lleva el signo de al lado. */
  .estado {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    flex-shrink: 0;
    font-size: 0.85rem;
    white-space: nowrap;
  }

  .estado.apagado {
    color: rgba(255, 255, 255, 0.7);
  }

  .icono {
    display: inline-grid;
    place-items: center;
    width: 1.3rem;
    height: 1.3rem;
    border-radius: 50%;
    background: rgba(255, 255, 255, 0.16);
    font-size: 0.8rem;
    font-weight: 700;
    line-height: 1;
    color: #fff;
  }

  /* El mismo verde de los interruptores encendidos del panel. */
  .estado.pagada .icono {
    background: #2e7d32;
    box-shadow: 0 0 0 1px #4caf50;
  }

  @media (max-width: 560px) {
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

    .principal {
      grid-column: 1 / -1;
    }

    /* En el teléfono la tabla no cabe a lo ancho: cada periodo pasa a ser una tarjeta con su
       nombre arriba y las cuatro cifras debajo, cada una con su rótulo. */
    .marco {
      background: none;
      border: 0;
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
      grid-template-columns: repeat(4, 1fr);
      gap: 0.35rem 0.6rem;
      padding: 0.75rem 1rem;
      border-radius: 12px;
      background: rgba(255, 255, 255, 0.08);
      border: 1px solid rgba(255, 255, 255, 0.14);
    }

    tbody tr + tr {
      margin-top: 0.5rem;
    }

    tbody tr + tr > * {
      border-top: 0;
    }

    tbody th {
      grid-column: 1 / -1;
      padding: 0;
    }

    td,
    td.num {
      padding: 0;
      text-align: left;
      white-space: normal;
    }

    td::before {
      content: attr(data-rotulo);
      display: block;
      font-size: 0.7rem;
      color: rgba(255, 255, 255, 0.6);
    }
  }
</style>
