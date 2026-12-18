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
    const colors = ['#e74c3c', '#f1c40f', '#27ae60']; // rojo, amarillo, verde
    
    for (let i = 0; i < count; i++) {
      // Radio pequeño para mantener visibilidad en zoom 17 (aprox 500m)
      const radius = 0.004; 
      const angle = (i / count) * 2 * Math.PI + Math.random() * 0.5; // Distribución circular con variación
      const distance = Math.random() * radius + 0.001; // Distancia variable
      
      const newLat = centerLat + (distance * Math.cos(angle));
      const newLng = centerLng + (distance * Math.sin(angle));
      const color = colors[Math.floor(Math.random() * colors.length)];
      
      points.push({ lat: newLat, lng: newLng, color });
    }
    
    return points;
  }
  
  // Función para crear íconos de colores personalizados (antenas)
  function createAntennaIcon(color) {
    return L.divIcon({
      className: 'antenna-marker',
      html: `<div style="
        position: relative;
        width: 24px;
        height: 24px;
      ">
        <!-- Torre de antena -->
        <div style="
          position: absolute;
          bottom: 2px;
          left: 50%;
          transform: translateX(-50%);
          width: 3px;
          height: 16px;
          background-color: ${color};
          border-radius: 1.5px;
        "></div>
        <!-- Antenas horizontales -->
        <div style="
          position: absolute;
          top: 4px;
          left: 50%;
          transform: translateX(-50%);
          width: 12px;
          height: 2px;
          background-color: ${color};
        "></div>
        <div style="
          position: absolute;
          top: 8px;
          left: 50%;
          transform: translateX(-50%);
          width: 8px;
          height: 2px;
          background-color: ${color};
        "></div>
        <!-- Base circular -->
        <div style="
          position: absolute;
          bottom: 0px;
          left: 50%;
          transform: translateX(-50%);
          width: 8px;
          height: 4px;
          background-color: ${color};
          border-radius: 4px 4px 0 0;
          border: 1px solid white;
        "></div>
      </div>`,
      iconSize: [24, 24],
      iconAnchor: [12, 22]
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

    // Generar y agregar antenas de colores
    const randomPoints = generateRandomPoints(lat, lng);
    randomPoints.forEach((point, index) => {
      const antennaIcon = createAntennaIcon(point.color);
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
        <!-- Ícono de antena -->
        <div style="
          position: relative;
          width: 20px;
          height: 20px;
        ">
          <div style="
            position: absolute;
            bottom: 2px;
            left: 50%;
            transform: translateX(-50%);
            width: 2px;
            height: 12px;
            background-color: #e74c3c;
            border-radius: 1px;
          "></div>
          <div style="
            position: absolute;
            top: 3px;
            left: 50%;
            transform: translateX(-50%);
            width: 10px;
            height: 1px;
            background-color: #e74c3c;
          "></div>
          <div style="
            position: absolute;
            top: 6px;
            left: 50%;
            transform: translateX(-50%);
            width: 6px;
            height: 1px;
            background-color: #e74c3c;
          "></div>
          <div style="
            position: absolute;
            bottom: 0px;
            left: 50%;
            transform: translateX(-50%);
            width: 6px;
            height: 3px;
            background-color: #e74c3c;
            border-radius: 3px 3px 0 0;
            border: 1px solid white;
          "></div>
        </div>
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
