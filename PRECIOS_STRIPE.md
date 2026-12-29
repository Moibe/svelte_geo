# Precios de Stripe a corregir — monedas sin subunidad

> **RESUELTO el 2026-10-17.** Se revisó el catálogo real de Stripe (más amplio que la lista de abajo: 30 precios mal
> cargados, 15 de ellos en el catálogo de la app): por cada uno se creó un precio nuevo con el monto corregido (÷100;
> VND del nivel 100 ÷10, a 150000) y se archivó el viejo; `static/product-details*.json` apunta a los nuevos `price_id`.
> CLP e ISK estaban bien. Quedan 15 precios corregidos en Stripe que la app no usa (XAF, XOF, JPY nivel 100 y los de
> nivel 200 de otros países): si se agregan al catálogo, esos países dejan de caer al precio de México. Lo de abajo
> queda como historia del problema. El script `scripts/fetch-product-details.js`, que dividía entre 100 a ciegas, se reescribió
> el 2026-10-21 (ver «Cómo corregirlo» y «Qué ya se arregló en el código»).

> Detectado el 2026-09-20 mientras se arreglaba el valor de conversión que
> llegaba `null` a Google Ads. **Esto no se puede arreglar desde el código**:
> hay que tocar el catálogo en el dashboard de Stripe.

## El problema

Stripe expresa `unit_amount` en la subunidad de la moneda (centavos) para la
mayoría de monedas, **pero en las llamadas "zero-decimal" el valor ya está en
unidades enteras**: para JPY, `unit_amount: 1780` son ¥1780, no ¥17.80.

El script viejo `scripts/fetch-product-details.js` (reescrito el 2026-10-21)
hacía `unit_amount / 100` a ciegas para toda moneda al calcular el campo
`formatted`, y los precios del catálogo se cargaron con esa misma lógica. El
resultado: en esas monedas **Stripe cobra 100× lo que la app muestra**.

Calibrado contra las monedas de dos decimales del mismo catálogo
(USD 600→$6, EUR 500→€5, GBP 400→£4, MXN 10000→$100 en el producto de $100;
USD 1200→$12, EUR 1000→€10 en el de $200), el valor que la app muestra es el
precio que se pretendía cobrar.

La lista de monedas sin subunidad vive en
[`src/lib/currency.js`](src/lib/currency.js).

## Cómo corregirlo

Los precios de Stripe son **inmutables**: no se editan. Por cada uno hay que
crear un precio nuevo con el `unit_amount` corregido, archivar el viejo, y
después poner al día los JSON:

```bash
npm run fetch-product-details              # simulacro: muestra qué cambiaría
npm run fetch-product-details -- --aplicar  # escribe los dos JSON
```

El script no regenera el catálogo desde cero (la relación código telefónico →
moneda no sale de Stripe): refresca cada entrada existente con el precio activo
de su moneda y nunca agrega ni quita países. Detalles en la cabecera de
[`scripts/fetch-product-details.js`](scripts/fetch-product-details.js).

## Países que cobran con el precio de otra moneda (2026-12-29)

Un país sin entrada en el catálogo ve el precio de México, «$100 MXN», que se
puede leer como 100 dólares. Veintidós países estaban así y ya tienen la suya, con
los mismos `price_id` que ya existían (no se creó ningún precio en Stripe):

- **En euros, que es su moneda**: Malta (+356), Chipre (+357), Montenegro (+382) y
  Kosovo (+383).
- **En dólares, que es su moneda oficial**: El Salvador (+503) y Ecuador (+593).
- **En dólares porque no se puede cobrar en la suya**: Baréin (+973), Kuwait (+965),
  Omán (+968), Jordania (+962), Túnez (+216), Irak (+964), Siria (+963), Libia
  (+218), Sudán (+249), Irán (+98), Venezuela (+58), Cuba (+53), Ghana (+233),
  Zimbabue (+263), Turkmenistán (+993) y Bután (+975). Su moneda no está entre las
  134 en las que puede cobrar una cuenta mexicana (`GET /v1/country_specs/MX`).

Con esto, todos los países de la tabla de
[`src/lib/geoLocation.js`](src/lib/geoLocation.js) tienen precio, y una prueba lo
exige.

El mismo día entraron a la tabla los 50 países y territorios que faltaban (antes el
sitio los trataba como México, también en los registros):

- **En euros, que es su moneda (13)**: Andorra, Mónaco, San Marino, Vaticano, Åland,
  Guayana Francesa, Martinica, Guadalupe, San Bartolomé, San Martín, Reunión,
  Mayotte y San Pedro y Miquelón.
- **En dólares (37)**: los demás. De ellos, 19 usan una moneda que el catálogo ya
  tiene (libra: Guernesey, Jersey e Isla de Man; corona danesa: Groenlandia y Feroe;
  corona noruega: Svalbard; dólar australiano: Cocos, Navidad, Kiribati, Nauru,
  Norfolk y Tuvalu; dólar neozelandés: Cook, Niue y Tokelau; franco CFP: Nueva
  Caledonia y Wallis y Futuna; dirham: Sáhara Occidental; séquel: Palestina). Se
  podrían pasar a la suya cambiando su entrada.

Guernesey, Jersey, Isla de Man, Svalbard, Cocos, Navidad, Sáhara Occidental y Caribe
neerlandés comparten código telefónico con un país de otra moneda, así que su
entrada va por ISO (`GG`, `JE`, `IM`, `SJ`, `CC`, `CX`, `EH`, `BQ`).

Ahora solo ve el precio de México, además de México, quien llega de una dirección
que no se puede ubicar o de un lugar sin población propia, como la Antártida.

---

## Los 14 con el patrón claro: `unit_amount` corregido = actual ÷ 100

### Producto $200 — `static/product-details.json`

| ☐ | País | Moneda | Actual | Stripe cobra | App muestra | **Corregir a** | `price_id` |
|---|---|---|---|---|---|---|---|
| ☐ | +81 | JPY | 178000 | ¥178,000 | ¥1,780 | **1780** | `price_1T1cOpIYi36CbmfWQZ8yh0gE` |
| ☐ | +82 | KRW | 1679000 | ₩1,679,000 | ₩16,790 | **16790** | `price_1T1cLeIYi36CbmfWwXl0Ha8y` |
| ☐ | +84 | VND | 29900000 | ₫29,900,000 | ₫299,000 | **299000** | `price_1T1cgaIYi36CbmfWHF7mejsZ` |

### Producto $100 — `static/product-details-100.json`

| ☐ | País | Moneda | Actual | Stripe cobra | App muestra | **Corregir a** | `price_id` |
|---|---|---|---|---|---|---|---|
| ☐ | +257 | BIF | 1700000 | 1,700,000 | 17,000 | **17000** | `price_1T6n4jIYi36CbmfWLnQKrNjK` |
| ☐ | +253 | DJF | 102600 | 102,600 | 1,026 | **1026** | `price_1T6xJDIYi36CbmfWRs9vDf1B` |
| ☐ | +224 | GNF | 5050000 | 5,050,000 | 50,500 | **50500** | `price_1T6n6lIYi36CbmfWUG7l3JLB` |
| ☐ | +269 | KMF | 240000 | 240,000 | 2,400 | **2400** | `price_1T6n5kIYi36CbmfWErbEdGTU` |
| ☐ | +82 | KRW | 840000 | ₩840,000 | ₩8,400 | **8400** | `price_1T6n5qIYi36CbmfWx53wwOAd` |
| ☐ | +261 | MGA | 2400000 | 2,400,000 | 24,000 | **24000** | `price_1T6negIYi36CbmfW88mbCcJ3` |
| ☐ | +595 | PYG | 3700000 | ₲3,700,000 | ₲37,000 | **37000** | `price_1T6x04IYi36CbmfWelUfLuDf` |
| ☐ | +250 | RWF | 800000 | 800,000 | 8,000 | **8000** | `price_1T6x9oIYi36CbmfWb8usqZGt` |
| ☐ | +256 | UGX | 2090000 | 2,090,000 | 20,900 | **20900** | `price_1T6xImIYi36CbmfW3rjkwL5X` |
| ☐ | +678 | VUV | 68300 | 68,300 | 683 | **683** | `price_1T6xIwIYi36CbmfWyOF05iBo` |
| ☐ | +689 | XPF | 58900 | 58,900 | 589 | **589** | `price_1T6x0AIYi36CbmfWVaBDDUde` |

---

## Los 3 que NO encajan — verificar antes de tocar

### 🇨🇱 CLP (+56) — `price_1T6n5JIYi36CbmfWqEjGbir0` — producto $100

Actual `5000`. Stripe cobra **CLP 5,000**; la app muestra **$50**.

**Acá el patrón se invierte: el cobro parece correcto y lo que está mal es lo
que se muestra.** CLP 5,000 está en el orden del resto del catálogo para ese
producto; CLP 50 sería regalarlo.

**☐ NO aplicar la regla.** Si se "corrige" a 50, se pasa de cobrar bien a
cobrar centavos. Lo que habría que arreglar es el `formatted`.

### 🇻🇳 VND (+84) — `price_1T6xJ3IYi36CbmfWQyVvJuBh` — producto $100

Actual `1500000`. Stripe cobra **₫1,500,000**; la app muestra **₫15,000**.

**Ninguno de los dos valores encaja** con lo que cobran las demás monedas de
ese mismo producto: el cobro queda muy alto y el corregido muy bajo.

**☐ Necesita un valor decidido a mano** contra el tipo de cambio real.

> Ojo: el VND del producto **$200** sí sigue el patrón normal y está en la
> tabla de arriba.

### 🇮🇸 ISK ×2 — producto $200 `price_1T1cOIIYi36CbmfWKjFuCBBc` · producto $100 `price_1T6ncdIYi36CbmfWyFXDYF4x`

Stripe **reclasificó la corona islandesa a dos decimales**, así que estos
probablemente ya están bien. Por eso ISK quedó fuera de la lista de
zero-decimal en `src/lib/currency.js`.

**☐ Confirmar en el dashboard** que Stripe la trata como moneda de dos
decimales antes de decidir.

---

## Qué ya se arregló en el código

- [`src/lib/currency.js`](src/lib/currency.js) — `toMajorUnits()` respeta las
  monedas sin subunidad, así que el valor que se reporta a GA/Ads es el que
  Stripe **realmente cobra**. Analytics no miente aunque el catálogo esté mal.
- [`src/lib/Modal.svelte`](src/lib/Modal.svelte) — usa `price.unit_amount`
  (el campo `price.amount` no existía: daba `NaN`, que `localStorage`
  serializaba como `null`, y así llegaba a Google Ads).
- La moneda ahora sale del objeto `price` de Stripe, no del mapa local.

**Resuelto el 2026-10-21**: `scripts/fetch-product-details.js` se reescribió y
ya respeta las monedas sin subunidad (usa `toMajorUnits()`). Su primera corrida
corrigió el campo `formatted` de 9 entradas que seguían con la cifra de antes
(CLP «$50» → «$5000», VND, LBP, AFN, ALL, SOS), sin tocar ningún `price_id`.

---

## Si algún día agregás más productos

Hoy la app vende **un solo producto** en dos niveles de precio (100 y 200), así
que hay una cosa deliberadamente apagada que convendría prender:

### Los datos de artículo no se envían a GA4

El código empuja un arreglo `items` en el evento `purchase`
([+page.svelte](src/routes/[[lang=lang]]/+page.svelte), dentro del bloque de
retorno de Stripe):

```js
items: [{
  item_id:       data.price_id,
  item_name:     'Mapa Completo GPS',
  item_category: 'Geolocalización',
  price:         data.value,
  quantity:      1
}]
```

Pero la etiqueta `GA4 - purchase` en GTM tiene **"Enviar datos de comercio
electrónico" en `false`**, así que GTM ignora ese arreglo y manda solo
`transaction_id`, `value` y `currency`.

**Por qué se dejó así (2026-10-12):** con un único producto, el informe de
artículos de GA4 mostraría siempre "Mapa Completo GPS" y una lista de
`price_id` crípticos (uno por país). Esa misma información, con más contexto,
ya está en la base propia de tracking (`country_iso`, `country_code`,
`purchase_value`, `purchase_currency`).

**Cuándo deja de aplicar:** en cuanto vendas **más de un producto distinto** y
quieras comparar cuál rinde mejor. Ahí el informe de artículos sí aporta.

**Cómo prenderlo:** GTM → Etiquetas → `GA4 - purchase` → lápiz → *Más ajustes*
→ activar el envío de datos de comercio electrónico, eligiendo la capa de datos
como origen. Después verificarlo en Vista previa: en el hit deberían aparecer
parámetros `pr1`, `pr2`… con el detalle de cada artículo.

> Ojo: `item_name` está **hardcodeado** como `'Mapa Completo GPS'`. Si agregás
> productos, hay que hacer que ese nombre salga del producto real, o todos los
> artículos se van a reportar con el mismo nombre y el informe no va a servir
> para nada.
