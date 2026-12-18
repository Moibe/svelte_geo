<script>
  import { onMount, onDestroy } from 'svelte';
  import { _ } from 'svelte-i18n';
  import { crearSesionPago, getProductDetailsByCountry, getGAClientId, obtenerImporteDePrueba } from './stripe.js';
  import { getPMCConfig, onPMCChange, getStripeModeConfig, onStripeModeChange, getPriceTestConfig, onPriceTestChange } from './flags.js';
  import { logConversion } from './conversionLogger.js';
  import { guardar, guardarCoordenadasDelPago, leer } from './almacenamiento.js';
  import { toMajorUnits, formatearImporte } from './currency.js';
  import { log, warn, error } from './logger.js';
  
  export let isVisible = false;
  export let onClose = () => {};
  export let countryCode = '';
  export let countryISO = 'MX'; // Código ISO del país (de geolocalización real)

  let paymentMethodConfig = null; // PMC desde Firestore (geo-stripe.PMC)
  let unsubscribePMC;
  let priceTestOverride = null;   // Override de precio para pruebas en producción (geo-stripe.price-test)
  let unsubscribePriceTest;
  export let mapLat = 19.4326;
  export let mapLng = -99.1332;
  export let priceLevel = 200;
  // true = modo simulador: la nota del cobro aclara que no se localizó ningún
  // teléfono real. Ver sim.modalNote.
  export let simulation = false;

  let isLoading = false;
  let errorMessage = '';
  let productDetails = null;
  let loadingDetails = false;
  let isProductionMode = false; // true = producción, false = sandbox
  let unsubscribeStripeMode = null;

  // Mapeo de códigos de país a monedas
  const currencyMap = {
    '+1': { code: 'USD', symbol: '$' },
    '+52': { code: 'MXN', symbol: '$' },
    '+54': { code: 'ARS', symbol: '$' },
    '+55': { code: 'BRL', symbol: 'R$' },
    '+56': { code: 'CLP', symbol: '$' },
    '+57': { code: 'COP', symbol: '$' },
    '+51': { code: 'PEN', symbol: 'S/' },
    '+58': { code: 'VES', symbol: 'Bs.' },
    '+593': { code: 'USD', symbol: '$' },
    '+591': { code: 'BOB', symbol: 'Bs.' },
    '+595': { code: 'PYG', symbol: '₲' },
    '+598': { code: 'UYU', symbol: '$U' },
    '+34': { code: 'EUR', symbol: '€' },
    '+33': { code: 'EUR', symbol: '€' },
    '+49': { code: 'EUR', symbol: '€' },
    '+351': { code: 'EUR', symbol: '€' },
    '+355': { code: 'ALL', symbol: 'L' },
    '+43': { code: 'EUR', symbol: '€' },
    '+32': { code: 'EUR', symbol: '€' },
    '+352': { code: 'EUR', symbol: '€' },
    '+353': { code: 'EUR', symbol: '€' },
    '+39': { code: 'EUR', symbol: '€' },
    '+31': { code: 'EUR', symbol: '€' },
    '+30': { code: 'EUR', symbol: '€' },
    '+358': { code: 'EUR', symbol: '€' },
    '+44': { code: 'GBP', symbol: '£' },
    '+359': { code: 'EUR', symbol: '€' },
    '+61': { code: 'AUD', symbol: '$' },
    '+82': { code: 'KRW', symbol: '₩' },
    '+36': { code: 'HUF', symbol: 'Ft' },
    '+234': { code: 'NGN', symbol: '₦' },
    '+60': { code: 'MYR', symbol: 'RM' },
    '+45': { code: 'DKK', symbol: 'kr' },
    '+852': { code: 'HKD', symbol: 'HK$' },
    '+976': { code: 'MNT', symbol: '₮' },
    '+224': { code: 'GNF', symbol: 'FG' },
    '+264': { code: 'NAD', symbol: 'N$' },
    '+256': { code: 'UGX', symbol: 'USh' },
    '+267': { code: 'BWP', symbol: 'P' },
    '+374': { code: 'AMD', symbol: '֏' },
    '+7': { code: 'RUB', symbol: '₽' },
    '+66': { code: 'THB', symbol: '฿' },
    '+258': { code: 'MZN', symbol: 'MT' },
    '+65': { code: 'SGD', symbol: 'S$' },
    '+373': { code: 'MDL', symbol: 'L' },
    '+995': { code: 'GEL', symbol: '₾' },
    '+1246': { code: 'BBD', symbol: 'Bds$' },
    '+505': { code: 'NIO', symbol: 'C$' },
    '+501': { code: 'BZD', symbol: 'BZ$' },
    '+212': { code: 'MAD', symbol: 'MAD' },
    '+380': { code: 'UAH', symbol: '₴' },
    '+244': { code: 'AOA', symbol: 'Kz' },
    '+1868': { code: 'TTD', symbol: 'TT$' },
    '+679': { code: 'FJD', symbol: 'FJ$' },
    '+20': { code: 'EGP', symbol: 'E£' },
    '+253': { code: 'DJF', symbol: 'Fdj' },
    '+95': { code: 'MMK', symbol: 'K' },
    '+260': { code: 'ZMW', symbol: 'ZK' },
    '+47': { code: 'NOK', symbol: 'kr' },
    '+853': { code: 'MOP', symbol: 'MOP$' },
    '+1876': { code: 'JMD', symbol: 'J$' },
    '+91': { code: 'INR', symbol: '₹' },
    '+974': { code: 'QAR', symbol: 'QR' },
    '+257': { code: 'BIF', symbol: 'FBu' },
    '+266': { code: 'LSL', symbol: 'L' },
    '+254': { code: 'KES', symbol: 'KSh' },
    '+269': { code: 'KMF', symbol: 'CF' },
    '+689': { code: 'XPF', symbol: '₣' },
    '+86': { code: 'CNY', symbol: '¥' },
    '+856': { code: 'LAK', symbol: '₭' },
    '+268': { code: 'SZL', symbol: 'E' },
    '+504': { code: 'HNL', symbol: 'L' },
    '+354': { code: 'ISK', symbol: 'kr' },
    '+966': { code: 'SAR', symbol: 'SR' },
    '+972': { code: 'ILS', symbol: '₪' },
    '+967': { code: 'YER', symbol: 'YR' },
    '+261': { code: 'MGA', symbol: 'Ar' },
    '+250': { code: 'RWF', symbol: 'RF' },
    '+48': { code: 'PLN', symbol: 'zł' },
    '+500': { code: 'FKP', symbol: '£' },
    '+1767': { code: 'XCD', symbol: 'EC$' },
    '+502': { code: 'GTQ', symbol: 'Q' },
    '+46': { code: 'SEK', symbol: 'kr' },
    '+41': { code: 'CHF', symbol: 'CHF' },
    '+977': { code: 'NPR', symbol: 'Rs' },
    '+231': { code: 'LRD', symbol: 'L$' },
    '+265': { code: 'MWK', symbol: 'MK' },
    '+232': { code: 'SLE', symbol: 'Le' },
    '+297': { code: 'AWG', symbol: 'Afl' },
    '+63': { code: 'PHP', symbol: '₱' },
    '+238': { code: 'CVE', symbol: 'Esc' },
    '+592': { code: 'GYD', symbol: 'G$' },
    '+213': { code: 'DZD', symbol: 'DA' },
    '+387': { code: 'BAM', symbol: 'KM' },
    '+420': { code: 'CZK', symbol: 'Kč' },
    '+230': { code: 'MUR', symbol: 'Rs' },
    '+597': { code: 'SRD', symbol: 'SR$' },
    '+252': { code: 'SOS', symbol: 'Sh' },
    '+389': { code: 'MKD', symbol: 'ден' },
    '+1242': { code: 'BSD', symbol: 'B$' },
    '+64': { code: 'NZD', symbol: 'NZ$' },
    '+220': { code: 'GMD', symbol: 'D' },
    '+84': { code: 'VND', symbol: '₫' },
    '+678': { code: 'VUV', symbol: 'VT' },
    '+685': { code: 'WST', symbol: 'WS$' },
    '+255': { code: 'TZS', symbol: 'TSh' },
    '+350': { code: 'GIP', symbol: '£' },
    '+375': { code: 'BYN', symbol: 'Br' },
    '+676': { code: 'TOP', symbol: 'T$' },
    '+62': { code: 'IDR', symbol: 'Rp' },
    '+381': { code: 'RSD', symbol: 'din' },
    '+506': { code: 'CRC', symbol: '₡' },
    '+1441': { code: 'BMD', symbol: 'BD$' },
    '+599': { code: 'ANG', symbol: 'NAf' },
    '+290': { code: 'SHP', symbol: '£' },
    '+248': { code: 'SCR', symbol: 'SR' },
    '+960': { code: 'MVR', symbol: 'Rf' },
    '+94': { code: 'LKR', symbol: 'Rs' },
    '+855': { code: 'KHR', symbol: '៛' },
    '+40': { code: 'RON', symbol: 'lei' },
  };

  onMount(async () => {
    // Cargar modo de Stripe desde Firestore
    try {
      isProductionMode = await getStripeModeConfig();
      
      // Escuchar cambios en tiempo real
      unsubscribeStripeMode = onStripeModeChange(async (isProd) => {
        isProductionMode = isProd;
        log('💳 Stripe Mode actualizado:', isProd ? 'PRODUCTION' : 'SANDBOX');
        // Recargar PMC con el nuevo modo
        if (unsubscribePMC) unsubscribePMC();
        paymentMethodConfig = await getPMCConfig(isProd);
        unsubscribePMC = onPMCChange((pmc) => {
          paymentMethodConfig = pmc;
        }, isProd);
        // Recargar detalles del producto si el modal está visible
        if (isVisible && countryCode) {
          productDetails = null;
          loadProductDetails();
        }
      });
    } catch (err) {
      error('❌ Error al cargar Stripe Mode:', err);
      isProductionMode = false; // Default a sandbox por seguridad
    }

    try {
      paymentMethodConfig = await getPMCConfig(isProductionMode);
      unsubscribePMC = onPMCChange((pmc) => {
        paymentMethodConfig = pmc;
      }, isProductionMode);
    } catch (err) {
      error('❌ Error al cargar PMC:', err);
      paymentMethodConfig = null;
    }

    try {
      priceTestOverride = await getPriceTestConfig();
      if (priceTestOverride) log('🧪 PROD TEST PRICE override activo:', priceTestOverride);
      unsubscribePriceTest = onPriceTestChange((price) => {
        priceTestOverride = price;
        log('🧪 PROD TEST PRICE actualizado:', price || 'desactivado');
        if (isVisible && countryCode) {
          productDetails = null;
          loadProductDetails();
        }
      });
    } catch (err) {
      error('❌ Error al cargar price-test:', err);
      priceTestOverride = null;
    }
  });

  onDestroy(() => {
    if (unsubscribeStripeMode) unsubscribeStripeMode();
    if (unsubscribePMC) unsubscribePMC();
    if (unsubscribePriceTest) unsubscribePriceTest();
  });

  function getCurrency(code) {
    return currencyMap[code] || { code: 'USD', symbol: '$' };
  }

  // Lo que se muestra es lo que Stripe va a cobrar: el importe y la moneda del
  // PRECIO, no el `formatted` del catálogo (que divide entre 100 a ciegas y en
  // 16 precios mostraba una cifra 100 veces menor a la cobrada) ni la moneda del
  // país del visitante (cuando no hay precio para su país se cobra el de México,
  // y "$200 BRL" decía una moneda que no era la cobrada). Ver formatearImporte.
  // Si el precio no trae importe se cae al texto de siempre.
  function etiquetaPrecio(price) {
    const mostrado = formatearImporte(price?.unit_amount, price?.currency);
    if (mostrado) return mostrado;

    const respaldo = price?.formatted ?? '';
    const codigo = getCurrency(countryCode).code;
    return respaldo.endsWith(codigo) ? respaldo : `${respaldo} ${codigo}`.trim();
  }

  // El mismo texto de etiquetaPrecio, partido para dibujarlo a la Stripe: la cifra
  // grande y el código de moneda chico al lado ("$200" + "MXN"). Si no termina en
  // un código de tres letras ("CHF 5", donde Intl ya lo usó de símbolo) va completo.
  function partesDelPrecio(price) {
    const texto = etiquetaPrecio(price);
    const corte = texto.match(/^(.*\S)\s+([A-Z]{3})$/);
    return corte ? { monto: corte[1], moneda: corte[2] } : { monto: texto, moneda: '' };
  }

  // Con un price_id de prueba el importe del catálogo NO es el que se va a cobrar: se
  // muestra el del price_id de prueba si se pudo leer de Stripe, y si no, ninguna
  // cifra (Stripe enseña la real al pagar).
  $: precio =
    productDetails && (!productDetails.precioDePrueba || productDetails.importeDePruebaConocido)
      ? partesDelPrecio(productDetails.price)
      : null;

  // "Pago Seguro con Stripe ®" con "Stripe" resaltado. Los seis idiomas lo dicen
  // tal cual; si una traducción no lo trajera, va el texto entero sin resaltar.
  $: [antesDeStripe, despuesDeStripe] = $_('modal.securePayment').split(/Stripe(.*)/s);

  // El diálogo toma el foco al abrirse, para que un lector de pantalla lo anuncie.
  function enfocar(nodo) {
    nodo.focus({ preventScroll: true });
  }

  // Cargar detalles del producto cuando se muestra el modal, cambia el pa\u00eds o cambia el nivel de precio
  $: if (isVisible && countryCode && priceLevel && countryISO !== undefined) {
    productDetails = null;
    errorMessage = '';
    loadProductDetails();
  }

  async function loadProductDetails() {
    loadingDetails = true;
    
    try {
      // Siempre consultar precios por país (tanto en sandbox como producción)
      productDetails = await getProductDetailsByCountry(countryCode, isProductionMode, priceLevel, countryISO);
      
      if (!isProductionMode) {
        const testPriceId = import.meta.env.VITE_STRIPE_TEST_PRICE_ID;
        if (testPriceId) {
          log('🧪 SANDBOX MODE - Precio por país cargado, overridiendo priceId con test:', testPriceId, '(original:', productDetails.priceId + ')');
          productDetails = { ...productDetails, priceId: testPriceId, precioDePrueba: true };
        } else {
          log('🧪 SANDBOX MODE - Precio por país cargado (sin test price override)');
        }
      } else if (priceTestOverride) {
        log('🧪 PROD TEST PRICE aplicado:', priceTestOverride, '(reemplaza:', productDetails.priceId + ')');
        productDetails = { ...productDetails, priceId: priceTestOverride, precioDePrueba: true };
        // Lo que se cobra es el importe de ESE price_id, no el del catálogo: se le pide a Stripe
        // (vía el servidor) para mostrarlo. Si no se puede, la cifra se queda oculta.
        const importe = await obtenerImporteDePrueba(priceTestOverride);
        if (importe) productDetails = { ...productDetails, price: importe, importeDePruebaConocido: true };
      } else {
        log('🏭 PRODUCTION MODE - Precio por país cargado');
      }
    } catch (err) {
      // El precio ya no cae a un fallback de México, así que este error es
      // visible a propósito: sin precio no se puede cobrar bien.
      error('Error loading product details:', err);
      productDetails = null;
      errorMessage = $_('modal.priceLoadError');
    } finally {
      loadingDetails = false;
    }
  }

  async function handlePayment() {
    isLoading = true;
    errorMessage = '';
    
    try {
      if (!productDetails?.priceId) {
        throw new Error('No se pudieron cargar los detalles del producto.');
      }

      // Guardar coordenadas del mapa antes de ir a Stripe. Esta NO pide permiso en la UE, el Reino
      // Unido y Suiza: es lo que hace falta para devolverle a quien paga el mapa que pagó, o sea el
      // servicio mismo. Por eso lleva fecha y CADUCA a las 24 h (ver $lib/almacenamiento.js).
      guardarCoordenadasDelPago(mapLat, mapLng);

      // Guardar datos de la compra para el evento de conversión
      // El monto y la moneda se toman del objeto price de Stripe, que es lo que
      // de verdad se cobra. `price.amount` no existe (el campo es `unit_amount`),
      // y dividir entre 100 a ciegas rompe las monedas sin subunidad — de ahí
      // toMajorUnits. Antes esto producía NaN, que localStorage serializaba
      // como null y llegaba así a Google Ads: conversiones sin valor.
      const stripePrice = productDetails.price || {};
      // Con un price_id de prueba (flag price-testing) lo que se cobra NO es este
      // precio del catálogo, así que reportarlo como valor de la conversión le
      // mentiría a Google Ads: sin valor (null) es lo honesto.
      const purchaseValue = productDetails.precioDePrueba
        ? null
        : toMajorUnits(stripePrice.unit_amount, stripePrice.currency);
      if (purchaseValue === null) {
        warn(
          productDetails.precioDePrueba
            ? '🧪 Precio de prueba activo: la conversión se reportará sin valor'
            : '⚠️ unit_amount no utilizable; la conversión se reportará sin valor:',
          stripePrice
        );
      }

      const purchaseData = {
        transaction_id: `txn_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
        value: purchaseValue,
        currency: (stripePrice.currency || getCurrency(countryCode).code).toUpperCase(),
        price_id: productDetails.priceId,
        price_level: priceLevel, // 100 o 200: con el que se pagó, aunque el interruptor cambie antes de volver de Stripe
        country_code: countryCode,
        country_iso: countryISO, // Usar ISO real de geolocalización
        timestamp: Date.now()
      };
      purchaseData.isProduction = isProductionMode;
      // Estos dos solo sirven para medir (informar la conversión, registrar el abandono):
      // con el permiso de la persona van al dispositivo; sin él, no (ver $lib/almacenamiento.js).
      guardar('purchase_data', JSON.stringify(purchaseData));
      guardar('pending_checkout', 'true');
      log('💾 Datos de compra guardados para conversión:', purchaseData);

      // Registrar clic en botón de compra en MariaDB
      const ctxRaw = leer('conversion_context');
      const ctx = ctxRaw ? JSON.parse(ctxRaw) : {};
      logConversion({
        type: 'buy_click',
        gaClientId: getGAClientId(),
        phone: ctx.phone || '',
        language: ctx.language || 'es',
        ipDetection: ctx.ipDetection || null,
        gpsDetection: ctx.gpsDetection || null,
        searchMethod: ctx.searchMethod || 'none',
        locationShown: { lat: mapLat, lng: mapLng },
        countryISO: countryISO,
        countryCode: countryCode,
        utmSource: ctx.utmSource || null,
        utmMedium: ctx.utmMedium || null,
        utmCampaign: ctx.utmCampaign || null,
        utmTerm: ctx.utmTerm || null,
        utmContent: ctx.utmContent || null,
        gclid: ctx.gclid || null,
        fbclid: ctx.fbclid || null,
      });
      log('🛒 buy_click registrado en MariaDB');

      const gaClientId = getGAClientId();
      const baseUrl = window.location.origin;

      await crearSesionPago(
        productDetails.priceId,
        1,
        'payment',
        {
          gaCliente: gaClientId,
          sitio: 'svelte-geo',
          app: 'geo',
          ...(paymentMethodConfig ? { paymentMethodConfiguration: paymentMethodConfig } : {}),
          successUrl: `${baseUrl}?payment=success`,
          cancelUrl: `${baseUrl}?payment=cancelled`,
          isProductionMode: isProductionMode // Pasar modo de Stripe
        }
      );
    } catch (err) {
      // El detalle técnico (el error del backend, "Failed to fetch"…) va al log y
      // no a la pantalla: llegaba en español, o en crudo, a una interfaz en
      // cualquiera de los seis idiomas.
      error('Error al crear la sesión de pago:', err);
      errorMessage = $_('modal.checkoutError');
      isLoading = false;
    }
  }
</script>

{#if isVisible}
  <div class="modal-overlay">
    <!-- Sin botón de cerrar a propósito: el modal es la puerta de pago (nunca llamó a onClose). -->
    <div
      class="compra"
      role="dialog"
      aria-modal="true"
      aria-labelledby="compra-titulo"
      aria-busy={loadingDetails}
      tabindex="-1"
      use:enfocar
    >
      <span class="compra-sello">{$_('modal.acceso')}</span>
      <h2 id="compra-titulo">{$_('modal.title')}</h2>

      {#if loadingDetails}
        <div class="compra-precio">
          <span class="compra-esqueleto" role="status" aria-label={$_('modal.loading')}></span>
        </div>
      {:else if precio}
        <div class="compra-precio">
          <span class="compra-monto">{precio.monto}</span>
          {#if precio.moneda}<span class="compra-moneda">{precio.moneda}</span>{/if}
        </div>
      {/if}

      <div class="compra-nota">
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="8" cy="8" r="8" fill="#635bff" opacity="0.12" /><path d="M8 7.2v4M8 4.9v.1" fill="none" stroke="#635bff" stroke-width="1.7" stroke-linecap="round" /></svg>
        <p>{simulation ? $_('sim.modalNote') : $_('sim.modalNoteSafe')}</p>
      </div>

      {#if errorMessage}
        <div class="compra-error" role="alert">{errorMessage}</div>
      {/if}

      <button
        class="compra-boton"
        on:click={handlePayment}
        disabled={isLoading || loadingDetails || !productDetails}
      >
        {#if isLoading}
          <span class="spinner" aria-hidden="true"></span>
          <span>{$_('modal.processing')}</span>
        {:else}
          <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M4.5 7V5a3.5 3.5 0 0 1 7 0v2h.5A1.5 1.5 0 0 1 13.5 8.5v5A1.5 1.5 0 0 1 12 15H4a1.5 1.5 0 0 1-1.5-1.5v-5A1.5 1.5 0 0 1 4 7zm1.6 0h3.8V5a1.9 1.9 0 0 0-3.8 0z" fill="currentColor" /></svg>
          <span>{$_('modal.buyButton')}</span>
        {/if}
      </button>

      <p class="compra-seguro">
        <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M4.5 7V5a3.5 3.5 0 0 1 7 0v2h.5A1.5 1.5 0 0 1 13.5 8.5v5A1.5 1.5 0 0 1 12 15H4a1.5 1.5 0 0 1-1.5-1.5v-5A1.5 1.5 0 0 1 4 7zm1.6 0h3.8V5a1.9 1.9 0 0 0-3.8 0z" fill="currentColor" /></svg>
        <span>
          {#if despuesDeStripe !== undefined}
            {antesDeStripe}<strong>Stripe</strong>{despuesDeStripe}
          {:else}
            {antesDeStripe}
          {/if}
        </span>
      </p>
    </div>
  </div>
{/if}

<style>
  .modal-overlay {
    position: fixed;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    background: linear-gradient(135deg, rgba(30, 60, 114, 0.7) 0%, rgba(42, 82, 152, 0.7) 100%);
    backdrop-filter: blur(4px);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 2000;
  }

  /* Con el lenguaje visual de Stripe (igual que el de splashmix): tarjeta blanca,
     tinta azul marino, franja de color arriba, botón morado a todo lo ancho con candado. */
  .compra {
    position: relative;
    box-sizing: border-box;
    width: 90%;
    max-width: 420px;
    max-height: calc(100vh - 32px);
    overflow-y: auto;
    padding: 32px 28px 20px;
    background: #fff;
    border-radius: 12px;
    box-shadow: 0 50px 100px -20px rgba(50, 50, 93, 0.35), 0 30px 60px -30px rgba(0, 0, 0, 0.45);
    color: #0a2540;
    text-align: start;
    outline: none;
  }

  .compra::before {
    content: '';
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    height: 4px;
    background: linear-gradient(90deg, #635bff 0%, #00d4ff 100%);
  }

  .compra-sello {
    display: inline-block;
    padding: 3px 9px;
    border-radius: 999px;
    background: rgba(99, 91, 255, 0.1);
    color: #5046e5;
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }

  .compra h2 {
    margin: 12px 0 0;
    font-size: 21px;
    font-weight: 700;
    line-height: 1.25;
    letter-spacing: -0.01em;
    color: #0a2540;
  }

  .compra-precio {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 8px;
    min-height: 50px;
    margin-top: 14px;
  }

  .compra-monto {
    font-size: 42px;
    font-weight: 700;
    line-height: 1.15;
    letter-spacing: -0.02em;
    font-variant-numeric: tabular-nums;
  }

  .compra-moneda {
    font-size: 15px;
    font-weight: 600;
    color: #697386;
  }

  /* Mientras llega el precio: una barra que respira, en vez de un "Cargando..." de título. */
  .compra-esqueleto {
    display: block;
    width: 150px;
    height: 40px;
    align-self: center;
    border-radius: 8px;
    background: linear-gradient(90deg, #eef2f7 0%, #f6f9fc 50%, #eef2f7 100%);
    background-size: 200% 100%;
    animation: respirar 1.2s ease-in-out infinite;
  }

  @keyframes respirar {
    from {
      background-position: 100% 0;
    }
    to {
      background-position: -100% 0;
    }
  }

  .compra-nota {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    margin-top: 16px;
    padding: 16px 0 0;
    border-top: 1px solid #e6ebf1;
  }

  .compra-nota svg {
    flex-shrink: 0;
    margin-top: 2px;
  }

  .compra-nota p {
    margin: 0;
    font-size: 13px;
    line-height: 1.5;
    color: #425466;
  }

  .compra-error {
    margin-top: 16px;
    padding: 10px 12px;
    border-radius: 8px;
    background: #fff5f5;
    border: 1px solid #fdd8d8;
    color: #c0123c;
    font-size: 13.5px;
    line-height: 1.4;
  }

  .compra-boton {
    width: 100%;
    height: 46px;
    margin-top: 20px;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 9px;
    background: #635bff;
    border: none;
    border-radius: 8px;
    color: #fff;
    font: inherit;
    font-size: 16px;
    font-weight: 600;
    cursor: pointer;
    box-shadow: 0 4px 6px rgba(50, 50, 93, 0.11), 0 1px 3px rgba(0, 0, 0, 0.08);
    transition: background 0.15s ease, box-shadow 0.15s ease, transform 0.15s ease;
  }

  .compra-boton:hover:not(:disabled) {
    background: #5046e5;
    box-shadow: 0 7px 14px rgba(50, 50, 93, 0.16), 0 3px 6px rgba(0, 0, 0, 0.1);
    transform: translateY(-1px);
  }

  .compra-boton:active:not(:disabled) {
    transform: translateY(0);
  }

  .compra-boton:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }

  .compra-boton:focus-visible {
    outline: 2px solid #635bff;
    outline-offset: 2px;
  }

  .spinner {
    width: 16px;
    height: 16px;
    border: 2px solid rgba(255, 255, 255, 0.3);
    border-top-color: #fff;
    border-radius: 50%;
    animation: girar 0.8s linear infinite;
  }

  @keyframes girar {
    to {
      transform: rotate(360deg);
    }
  }

  .compra-seguro {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    margin: 14px 0 0;
    font-size: 12.5px;
    color: #697386;
  }

  .compra-seguro strong {
    color: #635bff;
    font-weight: 800;
    letter-spacing: -0.02em;
  }

  @media (max-width: 400px) {
    .compra {
      padding: 28px 20px 18px;
    }

    .compra-monto {
      font-size: 36px;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .compra-esqueleto,
    .spinner {
      animation-duration: 2.4s;
    }

    .compra-boton {
      transition: none;
    }
  }
</style>
