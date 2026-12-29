<script>
  import { onDestroy } from 'svelte';
  import { _ } from 'svelte-i18n';
  import { getCarriers } from './carriers.js';
  
  export let isVisible = true;
  export let countryCode = '+52'; // Código de país por defecto
  export let isSafeMode = false; // Nuevo: indica si está en Safe Mode

  let messages = [];

  // Generar mensajes dinámicamente cuando cambia el país, idioma o modo
  $: {
    if (isSafeMode) {
      // Mensajes para Safe Mode (sin carriers)
      messages = [
        $_('spinner.safe.searchingGPS'),
        $_('spinner.safe.searchingBrowser'),
        $_('spinner.safe.searchingIPv4'),
        $_('spinner.safe.searchingIPv6'),
        $_('spinner.safe.positionDefined'),
        $_('spinner.safe.deviceLocated'),
        $_('spinner.safe.buildingMap'),
        $_('spinner.safe.placingMarkers'),
        $_('spinner.safe.loading'),
      ];
    } else {
      // Mensajes para Modo Normal (con carriers)
      const carriers = getCarriers(countryCode);
      messages = [
        $_('spinner.generatingGPS'),
        $_('spinner.triangulating'),
        $_('spinner.reactivating'),
        // Cada operador como un mensaje individual; sin lista para el país, tres textos generales
        ...(carriers.length > 0
          ? carriers
          : [$_('spinner.carriersLocal'), $_('spinner.carriersNational'), $_('spinner.carriersInternational')]),
        $_('spinner.otherCarriers'),
        $_('spinner.positionDefined'),
        $_('spinner.deviceFound'),
      ];
    }
  }

  let currentMessageIndex = 0;
  let temporizador = null;

  $: if (isVisible) {
    currentMessageIndex = 0;
  }

  // La animación dura siempre lo mismo que la espera de terminarBusqueda() (+page.svelte): los mensajes se
  // reparten ese tiempo, sean cuantos sean, y el último dura 3 s y se queda hasta que sale el mapa. Con un
  // tiempo fijo por mensaje, un país con menos de cuatro operadores acababa antes y dejaba la pantalla vacía.
  const DURACION_MS = 16500;
  const ULTIMO_MS = 3000;

  function programarSiguiente(visible, indice, total) {
    clearTimeout(temporizador);
    if (!visible || indice >= total - 1) return;

    temporizador = setTimeout(() => {
      currentMessageIndex += 1;
    }, (DURACION_MS - ULTIMO_MS) / (total - 1));
  }

  $: programarSiguiente(isVisible, currentMessageIndex, messages.length);

  onDestroy(() => clearTimeout(temporizador));
</script>

{#if isVisible && currentMessageIndex < messages.length}
  <!-- role="status": los mensajes que van cambiando se anuncian a los lectores de
       pantalla; antes la animación era muda para ellos. -->
  <div class="spinner-overlay" role="status">
    <div class="spinner-container">
      <div class="spinner"></div>
      <p class="message">{messages[currentMessageIndex]}</p>
      {#if !isSafeMode}
        <!-- Los mensajes de arriba son parte de la ficción del simulador (no se
             consulta ninguna antena ni operador): el aviso está a la vista todo
             el tiempo que dura la animación. -->
        <p class="sim-notice">{$_('sim.spinnerNotice')}</p>
      {/if}
    </div>
  </div>
{/if}

<style>
  .spinner-overlay {
    position: fixed;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    background: rgba(5, 82, 204, 0.9);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 1000;
  }

  .spinner-container {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2rem;
  }

  .spinner {
    width: 60px;
    height: 60px;
    border: 4px solid rgba(255, 255, 255, 0.2);
    border-top: 4px solid white;
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
  }

  @keyframes spin {
    from {
      transform: rotate(0deg);
    }
    to {
      transform: rotate(360deg);
    }
  }

  .message {
    color: white;
    font-size: 1.2rem;
    font-weight: 600;
    margin: 0;
    text-align: center;
    letter-spacing: 0.5px;
  }

  /* Más cerca del mensaje que del círculo: el .spinner-container deja 2rem de
     separación entre elementos, y el aviso va pegado al mensaje. */
  .sim-notice {
    margin: -1.2rem 0 0;
    padding: 0.3rem 0.8rem;
    font-size: 0.85rem;
    font-weight: 600;
    text-align: center;
    color: #fff;
    background: rgba(255, 255, 255, 0.18);
    border: 1px solid rgba(255, 255, 255, 0.4);
    border-radius: 999px;
  }
</style>
