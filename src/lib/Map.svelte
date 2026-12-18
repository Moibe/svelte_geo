<script>
  import { onMount, onDestroy, createEventDispatcher } from 'svelte';
  import { _ } from 'svelte-i18n';
  // El CSS sí se importa estáticamente: un import de CSS no ejecuta nada en el
  // servidor, así que no es un hazard de SSR. Antes venía de unpkg por CDN.
  import 'leaflet/dist/leaflet.css';

  // Leaflet toca `window` al evaluarse, así que NO puede importarse arriba: con
  // SSR encendido, el bundle del servidor reventaría al cargar este módulo.
  // Se carga dinámicamente dentro de onMount, que solo corre en el navegador.
  // El `.default` no es opcional: leaflet no declara campo `module` en su
  // package.json, es CJS/UMD, y sin él `L` sería el namespace del módulo.
  let L;

  export let lat = 19.4326;
  export let lng = -99.1332;
  // true = modo simulador (el de número de teléfono): la ubicación es ilustrativa
  // y no sale de ninguna búsqueda del número, y las etiquetas del mapa lo dicen.
  // Las antenas lo son siempre: se reparten al azar alrededor del punto.
  export let simulation = false;
  export let mapInteractionEnabled = false; // Si true, emite evento al interactuar
  export let mapWaitEnabled = false;         // Si true, emite evento al pasar X segundos
  export let mapWaitTime = 30;               // Segundos a esperar (desde Firestore)

  const dispatch = createEventDispatcher();
  let mapContainer;
  let map;
  let interactionFired = false; // Solo disparar una vez por sesión
  let waitFired = false;        // Solo disparar una vez por sesión
  let waitTimer = null;
  
  // Función para generar puntos aleatorios alrededor del principal
  function generateRandomPoints(centerLat, centerLng, count = 8) {
    const points = [];

    for (let i = 0; i < count; i++) {
      // Radio pequeño para mantener visibilidad en zoom 17 (aprox 500m)
      const radius = 0.004;
      const angle = (i / count) * 2 * Math.PI + Math.random() * 0.5; // Distribución circular con variación
      const distance = Math.random() * radius + 0.001; // Distancia variable

      const newLat = centerLat + (distance * Math.cos(angle));
      const newLng = centerLng + (distance * Math.sin(angle));

      points.push({ lat: newLat, lng: newLng });
    }

    return points;
  }

  // ── Ícono de antena ────────────────────────────────────────────────────────────────────────
  // Una torre verde con ondas de radio a los lados de la punta, todo con contorno blanco y
  // sombra para que resalte sobre cualquier calle. Las ondas están quietas a propósito (el
  // único elemento animado del mapa es el teléfono). Antes eran una línea de 3 px en rojo,
  // amarillo o verde al azar: casi no se veían, y los colores parecían un semáforo de señal.
  // Coordenadas en un viewBox de 24×28: la punta está en (12, 9) y la base en y = 25.
  const ANTENA_VERDE = '#2f9e44';
  const ANTENA_TORRE = 'M12 10 L7.5 25 M12 10 L16.5 25 M8.7 21 H15.3 M9.9 17 H14.1 M10.6 13.5 H13.4';
  // Dos arcos a cada lado, centrados en la punta, de ±40°: radios 5 y 8.5.
  const ANTENA_ONDAS =
    'M8.17 5.79 A5 5 0 0 0 8.17 12.21 M15.83 5.79 A5 5 0 0 1 15.83 12.21 ' +
    'M5.49 3.54 A8.5 8.5 0 0 0 5.49 14.46 M18.51 3.54 A8.5 8.5 0 0 1 18.51 14.46';

  /** El SVG de la antena: primero el contorno blanco (trazos anchos) y encima la antena verde. */
  function antenaSvg(ancho, alto) {
    return `<svg class="ant" viewBox="0 0 24 28" width="${ancho}" height="${alto}" aria-hidden="true">
      <g fill="none" stroke="#fff" stroke-linecap="round" stroke-linejoin="round">
        <path d="${ANTENA_ONDAS}" stroke-width="4.6"/><path d="${ANTENA_TORRE}" stroke-width="5"/>
      </g>
      <circle cx="12" cy="9" r="3.4" fill="#fff"/>
      <g fill="none" stroke="${ANTENA_VERDE}" stroke-linecap="round" stroke-linejoin="round">
        <path d="${ANTENA_ONDAS}" stroke-width="2"/><path d="${ANTENA_TORRE}" stroke-width="2.4"/>
      </g>
      <circle cx="12" cy="9" r="2" fill="${ANTENA_VERDE}"/>
    </svg>`;
  }

  // Todas las antenas son iguales: un solo ícono para todas. Se ancla en la base de la torre,
  // y el popup abre arriba de la antena en vez de taparla.
  function createAntennaIcon() {
    return L.divIcon({
      className: 'antenna-marker',
      html: antenaSvg(34, 40),
      iconSize: [34, 40],
      iconAnchor: [17, 36],
      popupAnchor: [0, -34]
    });
  }

  // Función para crear ícono de dispositivo móvil
  function createPhoneIcon() {
    return L.divIcon({
      className: 'phone-marker',
      html: `<div style="
        position: relative;
        width: 32px;
        height: 32px;
      ">
        <!-- Brillo: dos ondas que salen del teléfono, desfasadas (estilos en .phone-halo) -->
        <div class="phone-halo"></div>
        <div class="phone-halo phone-halo-2"></div>
        <!-- Cuerpo del teléfono (el resplandor que late va en .phone-cuerpo) -->
        <div class="phone-cuerpo" style="
          position: absolute;
          top: 50%;
          left: 50%;
          transform: translate(-50%, -50%);
          width: 22px;
          height: 30px;
          background-color: #4A90E2;
          border-radius: 5px;
          border: 2px solid white;
        "></div>
        <!-- Pantalla -->
        <div style="
          position: absolute;
          top: 50%;
          left: 50%;
          transform: translate(-50%, -58%);
          width: 16px;
          height: 18px;
          background-color: #87CEEB;
          border-radius: 2px;
        "></div>
        <!-- Botón home -->
        <div style="
          position: absolute;
          top: 50%;
          left: 50%;
          transform: translate(-50%, -25%);
          width: 5px;
          height: 5px;
          background-color: white;
          border-radius: 50%;
        "></div>
      </div>`,
      iconSize: [32, 32],
      iconAnchor: [16, 32]
    });
  }

  onMount(async () => {
    L = (await import('leaflet')).default;

    const coords = [lat, lng];

    // Crear el mapa
    map = L.map(mapContainer).setView(coords, 17);

    // Agregar tiles de OpenStreetMap
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    // Los popups reciben una FUNCIÓN y no una cadena: Leaflet la evalúa al abrirlos,
    // así que siguen el idioma del momento. Con una cadena armada aquí, una sola vez,
    // se quedaban en el idioma en que se creó el mapa aunque la leyenda (que sí es
    // reactiva) cambiara.

    // Agregar marcador principal (dispositivo móvil)
    const phoneIcon = createPhoneIcon();
    L.marker(coords, { icon: phoneIcon })
      .addTo(map)
      .bindPopup(() => `📱 ${simulation ? $_('map.devicePopupSim') : $_('map.devicePopup')}`);

    // Generar y agregar las antenas
    const antennaIcon = createAntennaIcon();
    const randomPoints = generateRandomPoints(lat, lng);
    randomPoints.forEach((point, index) => {
      L.marker([point.lat, point.lng], { icon: antennaIcon })
        .addTo(map)
        .bindPopup(() => `📡 ${$_('map.antennaPopup', { values: { n: index + 1 } })}`);
    });

    // Detectar cualquier interacción con el mapa (solo se dispara una vez)
    // Siempre dispara el evento - App.svelte decide si enviar a GA4
    const fireInteraction = () => {
      if (!interactionFired) {
        interactionFired = true;
        dispatch('mapInteracted');
      }
    };
    map.on('click', fireInteraction);
    map.on('dragstart', fireInteraction);
    map.on('zoomstart', fireInteraction);

    // Detectar zoom in/out
    let previousZoom = map.getZoom();
    map.on('zoomend', () => {
      const currentZoom = map.getZoom();
      if (currentZoom > previousZoom) {
        dispatch('mapZoom', { direction: 'in', from: previousZoom, to: currentZoom });
      } else if (currentZoom < previousZoom) {
        dispatch('mapZoom', { direction: 'out', from: previousZoom, to: currentZoom });
      }
      previousZoom = currentZoom;
    });

    // Timer de permanencia en mapa (siempre se ejecuta si hay tiempo configurado)
    // App.svelte decide si enviar a GA4
    if (mapWaitTime > 0) {
      waitTimer = setTimeout(() => {
        if (!waitFired) {
          waitFired = true;
          dispatch('mapWaited');
        }
      }, mapWaitTime * 1000);
    }
  });

  onDestroy(() => {
    if (waitTimer) clearTimeout(waitTimer);
    // Liberar el mapa: Leaflet deja listeners de resize y de rueda colgados del
    // window. Antes daba igual porque la página se recargaba entera; ahora que
    // SvelteKit monta y desmonta sin recargar, se acumularían.
    if (map) {
      map.remove();
      map = null;
    }
  });
</script>

<div class="map-container" bind:this={mapContainer}>
  <!-- Leyenda dentro del mapa -->
  <div class="map-legend">
    <div class="legend-title">{simulation ? $_('sim.mapBadge') : $_('map.deviceFound')}</div>
    <div class="legend-item">
      <div class="legend-icon">
        <!-- Ícono del dispositivo móvil -->
        <div style="
          position: relative;
          width: 20px;
          height: 20px;
        ">
          <div style="
            position: absolute;
            top: 50%;
            left: 50%;
            transform: translate(-50%, -50%);
            width: 14px;
            height: 18px;
            background-color: #4A90E2;
            border-radius: 3px;
            border: 1px solid white;
            box-shadow: 0 2px 6px rgba(0,0,0,0.3);
          "></div>
          <div style="
            position: absolute;
            top: 50%;
            left: 50%;
            transform: translate(-50%, -58%);
            width: 10px;
            height: 12px;
            background-color: #87CEEB;
            border-radius: 1px;
          "></div>
          <div style="
            position: absolute;
            top: 50%;
            left: 50%;
            transform: translate(-50%, -25%);
            width: 3px;
            height: 3px;
            background-color: white;
            border-radius: 50%;
          "></div>
        </div>
      </div>
      <span class="legend-text">{simulation ? $_('map.devicePopupSim') : $_('map.devicePopup')}</span>
    </div>
    
    <div class="legend-item">
      <div class="legend-icon">
        <!-- El mismo ícono que en el mapa (antenaSvg): un SVG fijo armado en este archivo. -->
        {@html antenaSvg(17, 20)}
      </div>
      <span class="legend-text">{$_('map.antenna')}</span>
    </div>
  </div>
</div>

<!-- Antes aquí decía "Posición actual ...." con cuatro puntos que parpadeaban, y eso
     sugiere un seguimiento en vivo que no existe: es UNA lectura, desplazada a
     propósito hasta unos kilómetros, y el mapa nunca se actualiza. Ahora dice lo que es. -->
<div class="location-text">
  {simulation ? $_('sim.spinnerNotice') : $_('map.devicePopup')}
</div>

<style>
  :global(.leaflet-container) {
    font-family: system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial;
  }

  /* El teléfono brilla para que se note en el mapa: un resplandor azul que late en el cuerpo
     y dos ondas que salen de él, desfasadas. El HTML del ícono lo arma createPhoneIcon(); por
     eso estos estilos son :global (Leaflet lo inserta fuera del componente). */
  :global(.phone-marker .phone-cuerpo) {
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.4), 0 0 10px 3px rgba(74, 144, 226, 0.75);
    animation: phone-latido 1.6s ease-in-out infinite;
  }

  :global(.phone-marker .phone-halo) {
    position: absolute;
    top: 50%;
    left: 50%;
    width: 30px;
    height: 30px;
    margin: -15px 0 0 -15px;
    border-radius: 50%;
    background: rgba(74, 144, 226, 0.35);
    border: 2px solid rgba(74, 144, 226, 0.8);
    pointer-events: none;
    animation: phone-onda 2.4s ease-out infinite;
  }

  :global(.phone-marker .phone-halo-2) {
    animation-delay: 1.2s;
  }

  /* La antena (antenaSvg): sombra para despegarla del mapa; sin animación a propósito. */
  :global(.antenna-marker .ant) {
    display: block;
    overflow: visible;
    filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.35));
  }

  @keyframes -global-phone-latido {
    0%,
    100% {
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.4), 0 0 8px 2px rgba(74, 144, 226, 0.6);
    }
    50% {
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.4), 0 0 22px 9px rgba(135, 206, 250, 0.95);
    }
  }

  @keyframes -global-phone-onda {
    from {
      transform: scale(0.6);
      opacity: 0.9;
    }
    to {
      transform: scale(3.2);
      opacity: 0;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    :global(.phone-marker .phone-cuerpo) {
      animation: none;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.4), 0 0 16px 6px rgba(135, 206, 250, 0.9);
    }

    :global(.phone-marker .phone-halo) {
      display: none;
    }
  }

  .map-container {
    width: 100%;
    height: 600px;
    border-radius: 8px;
    overflow: hidden;
    border: 2px solid #90caf9;
    box-sizing: border-box;
    position: relative;
  }

  .map-legend {
    position: absolute;
    top: 10px;
    right: 10px;
    background: white;
    border-radius: 8px;
    padding: 12px;
    box-shadow: 0 4px 12px rgba(0,0,0,0.15);
    border: 1px solid #e0e0e0;
    min-width: 180px;
    width: 200px;
    z-index: 1000;
  }

  .legend-title {
    font-size: 12px;
    font-weight: 600;
    color: #333;
    margin-bottom: 8px;
    text-align: center;
    border-bottom: 1px solid #eee;
    padding-bottom: 4px;
  }

  .legend-item {
    display: flex;
    align-items: center;
    margin-bottom: 6px;
    gap: 8px;
  }

  .legend-item:last-child {
    margin-bottom: 0;
  }

  .legend-icon {
    width: 20px;
    height: 20px;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .legend-text {
    font-size: 11px;
    color: #555;
    font-weight: 500;
  }

  .location-text {
    color: white;
    margin-top: 12px;
    margin-left: 16px;
    margin-bottom: 16px;
    font-size: 14px;
    font-weight: 500;
  }
</style>
