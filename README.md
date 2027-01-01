# AegisBlock

<p align="left">
  <img src="icons/icon128.png" alt="AegisBlock logo" width="64" height="64">
</p>

Bloqueador de anuncios, rastreadores, popunders y parámetros de seguimiento para **Google Chrome (Manifest V3)**, construido con APIs nativas del navegador (`declarativeNetRequest`), **sin dependencias npm** de compilación ni telemetría externa.

> **Propósito:** proyecto personal / portafolio de ingeniería de extensiones Chrome MV3. Documenta decisiones reales de arquitectura, límites de la plataforma y compromisos técnicos de forma transparente. No pretende sustituir a **uBlock Origin Lite** ni a **AdGuard** en producción.

---

## Características principales

- **Motor de red nativo MV3 (`declarativeNetRequest`)**: 10 rulesets estáticos independientes con **4.354 reglas agrupadas** (**103.313 entradas de dominio** + **3.953 reglas `urlFilter`** + **214 excepciones `@@`**) y compilador local para regenerarlas desde EasyList, EasyList Spanish, EasyPrivacy y NoCoin.
- **Limpiador de parámetros de seguimiento en URL**: elimina 53 parámetros tracking (`utm_*`, `fbclid`, `gclid`, `msclkid`, `igshid`, etc.) exclusivamente en navegaciones **`GET`** de `main_frame`, excluyendo dominios sensibles y preservando siempre parámetros críticos (`code`, `state`, `nonce`, `token`, `redirect_uri`, `client_id`, `SAML*`, `sig`, `expires`, `X-Amz-*`, `id`, `ref`, `source`, `v`, `t`, `list`, `q`).
- **Filtrado cosmético orientado a Core Web Vitals**:
  - `content/cosmetic-base.css` registrado en `document_start` vía `chrome.scripting.registerContentScripts` (sin esperar a `chrome.storage.local`).
  - `MutationObserver` unificado e incremental que inspecciona únicamente `addedNodes` con presupuesto de **4 ms por frame**.
- **Detector multi-señal de sliders flotantes de vídeo**: ocultación reversible y pausa del vídeo (sin borrar el nodo ni clicar el botón `X`), excluyendo `pictureInPictureElement`, el reproductor principal, chats, consentimientos y WebRTC.
- **Protección contra popunders y clickjacking**: intercepta `window.open`, `<a target="_blank">.click()`, `dispatchEvent` sintético y `<form target="_blank">` (preservando `<form target="namedIframe">` para 3-D Secure y `about:blank` tras clic real para OAuth), además de seguimiento multi-salto en `chrome.storage.session`.
- **Asistentes de vídeo aislados**:
  - **YouTube**: pruner en `MAIN` + `document_start` (`ytInitialPlayerResponse`, `fetch`, `XHR`) con *kill-switch*, sin tocar `googlevideo.com` ni `currentTime`, más fallback seguro de clic en "Saltar".
  - **Twitch** (*opt-in, desactivado por defecto*): escucha `stitched-ad` / `twitch-stitched` en `Worker`, neutraliza `FetchAds` en VOD y silencia/cubre pausas en directo restaurando volumen ante error, cambio de canal o timeout. Los scripts globales en `MAIN` (`anti-adblock.js`, `popunder-guard.js`) excluyen automáticamente `twitch.tv` para evitar conflictos con userscripts dedicados como **`vaft`**.
- **Escudo anti-detección**: stubs locales (`adsbygoogle.js`, `gpt.js`, `ad_status.js`) con `use_dynamic_url: true`, flags genéricos mínimos en `MAIN` y cierre seguro de modales en `ISOLATED` (excluye paywalls/login y reinicia su límite al cambiar de ruta SPA).
- **Modo sensible automático**: desactiva scriptlets, filtrado cosmético y bloqueos de red sobre OAuth (Google, Microsoft, Apple), pagos (PayPal, Stripe, Redsys, Bizum, 3-D Secure), CAPTCHAs, banca española principal, Cl@ve/AEAT/sedes electrónicas y DRM. Comprueba también `location.ancestorOrigins` en iframes anidados.
- **Selector visual en Shadow DOM cerrado**: vista previa, conteo de nodos afectados, indicador de robustez (`Alta` / `Media` / `Baja`), deshacer (`↓`) y navegación hacia el padre (`↑`).
- **Herramientas de diagnóstico**: pausa temporal de 5 min por pestaña (reglas de sesión MV3), diagnóstico por capas (*"¿Esta web no funciona?"*), copiar enlace limpio, inspector en vivo (en modo desarrollador), salud de selectores, informe de compilación y respaldo/restauración `.json` validado.

---

## Arquitectura

```mermaid
flowchart TD
    subgraph Chrome["Chrome MV3 Engine"]
        DNR["declarativeNetRequest (10 rulesets estáticos + dinámicos + sesión)"]
        NAV["webNavigation (multi-salto popunders en storage.session)"]
    end

    SW["Service Worker (background/service-worker.js)"]
    ST[("chrome.storage.local & session")]
    POP["Popup UI (popup/)"]
    OPT["Panel Avanzado (options/)"]

    subgraph Page["Pestaña web"]
        CSS["cosmetic-base.css (document_start)"]
        ISO["cosmetic.js & picker.js (ISOLATED)"]
        MAIN["youtube-pruner / twitch-guard / popunder-guard / anti-adblock (MAIN)"]
    end

    POP <-->|"mensajes privilegiados"| SW
    OPT <-->|"mensajes privilegiados"| SW
    SW <--> ST
    SW --> DNR
    SW --> NAV
    SW -->|"registerContentScripts + excludeMatches"| Page
    ISO -->|"mensajes restringidos (sender.url)"| SW
```

### Jerarquía explícita de prioridades DNR

| Prioridad | Tipo de regla | Alcance |
|---:|---|---|
| `10` | `block` | Rulesets estáticos y listas compiladas |
| `20` | `redirect` | Stubs locales (`adsbygoogle.js`, `gpt.js`, `ad_status.js`) |
| `50` | `allow` | Excepciones `@@` de listas compiladas |
| `100` | `block` | Reglas personalizadas del usuario |
| `500` | `allow` | Excepciones personalizadas del usuario |
| `950` | `allowAllRequests` | Modo sensible (banca, pagos, OAuth, Cl@ve, CAPTCHAs, DRM) |
| `1000` | `allowAllRequests` | Lista blanca permanente por dominio |
| `1500` | `allowAllRequests` | Pausa temporal de 5 min por pestaña (regla de sesión) |

Los redirects locales (`20`) superan a los bloqueos (`10`), pero **ceden siempre** ante excepciones `@@` (`50`), reglas del usuario, modo sensible y lista blanca.

---

## Rulesets incluidos

| Ruleset | Reglas | Dominios agrupados | Reglas `urlFilter` | Excepciones `@@` | Estado inicial |
|---|---:|---:|---:|---:|---|
| `ads_ruleset` | 21 | 192 | 20 (3 stubs) | 0 | Activo |
| `trackers_ruleset` | 8 | 132 | 7 | 0 | Activo |
| `malware_ruleset` | 1 | 60 | 0 | 0 | Activo |
| `annoyances_ruleset` | 1 | 54 | 0 | 0 | Desactivado |
| `social_ruleset` | 1 | 35 | 0 | 0 | Desactivado |
| `url_cleaner_ruleset` | 1 | 0 | 1 (53 params) | 0 | Activo |
| `compiled_easylist_ruleset` | 1.720 | 54.619 | 1.553 | 50 | Activo |
| `compiled_es_ruleset` | 572 | 59 | 550 | 54 | Activo |
| `compiled_privacy_ruleset` | 1.923 | 47.967 | 1.721 | 106 | Activo |
| `compiled_nocoin_ruleset` | 106 | 195 | 101 | 4 | Activo |
| **Total** | **4.354** | **103.313** | **3.953** | **214** | — |

---

## Instalación en Chrome

1. Clona o descarga este repositorio.
2. Abre `chrome://extensions/` en Chrome, Edge o Brave.
3. Activa el **Modo de desarrollador** (esquina superior derecha).
4. Pulsa **Cargar descomprimida** y selecciona la carpeta raíz del proyecto.
5. Fija **AegisBlock** en la barra de herramientas.

*(Opcional: tras cualquier cambio en reglas o scripts, pulsa **↻ Recargar** en la tarjeta de la extensión.)*

---

## Uso recomendado en Twitch (AegisBlock + `vaft` en Tampermonkey)

Como Twitch cambia sus anuncios con mucha frecuencia, un userscript dedicado se actualiza mucho más rápido que una extensión MV3. AegisBlock está preparado para convivir sin conflictos con **`vaft`** ([TwitchAdSolutions](https://github.com/ryanbr/TwitchAdSolutions)):

1. Deja **Twitch (opt-in)** en **OFF** dentro del popup de AegisBlock.
2. AegisBlock excluye automáticamente `twitch.tv` de sus scripts globales en `MAIN` (`anti-adblock.js` y `popunder-guard.js`) y **no** bloquea `gql.twitch.tv`, `usher.ttvnw.net`, `ttvnw.net` ni playlists `.m3u8`.
3. Instala `vaft.user.js` desde el [repositorio oficial de TwitchAdSolutions](https://github.com/ryanbr/TwitchAdSolutions) en **Tampermonkey** (se recomienda el userscript frente a la versión de scriptlet de uBO, y no usar ambos a la vez).
4. *(Opcional — priorizar calidad alta frente a salto rápido a 360p):* abre `F12 → Console` en una pestaña de `twitch.tv`, ejecuta y recarga:
   ```js
   localStorage.setItem('twitchAdSolutions_fastAutoplayFirstTry', 'false');
   ```
   Si algún corte se queda en 360p o congelado al terminar, añade también:
   ```js
   localStorage.setItem('twitchAdSolutions_earlyReleaseSkipReload', 'false');
   ```
5. Evita ejecutar varios bloqueadores de Twitch simultáneamente (ej. `TTV-AB` o `Purple AdBlock` junto a `vaft`), y ten en cuenta que extensiones como `7TV` pueden provocar pantalla negra o buffering en algunos cortes.

---

## Estructura del proyecto

```text
AdBlocker/
├── manifest.json                 # Configuración Manifest V3
├── LICENSES.md                   # Atribución y licencias de listas compiladas
├── background/
│   └── service-worker.js         # Motor central, DNR dinámico/sesión, auth y logs
├── content/
│   ├── cosmetic-base.css         # CSS base inyectado en document_start
│   ├── cosmetic.js               # Observer incremental, sliders y modales (ISOLATED)
│   ├── picker.js                 # Selector visual en Shadow DOM cerrado
│   ├── popunder-guard.js         # Guardia anti-popunder y anti-overlay (MAIN)
│   ├── anti-adblock.js           # Stubs genéricos mínimos (MAIN)
│   ├── youtube-pruner.js         # Poda de respuestas del reproductor de YouTube (MAIN)
│   └── twitch-guard.js           # Módulo opt-in para Twitch (MAIN, OFF por defecto)
├── shared/
│   ├── filter-parser.js          # Parser estricto EasyList / AdGuard / hosts
│   └── sensitive-domains.js      # Dominios protegidos y limpiador seguro de URLs
├── stubs/                        # Stubs locales con use_dynamic_url: true
│   ├── adsbygoogle.js
│   ├── gpt.js
│   ├── ad_status.js
│   └── noop.js
├── popup/                        # Popup de control rápido
├── options/                      # Panel avanzado (estadísticas, listas, inspector)
├── rules/                        # Rulesets estáticos base y compilados MV3
├── icons/                        # Iconos PNG (16, 32, 48, 128 px)
└── tools/
    ├── compile-lists.mjs         # Compilador local Node.js de listas públicas
    ├── run-tests.mjs             # Suite de validación y pruebas unitarias
    └── build-webstore.mjs        # Empaquetador limpio sin permisos de depuración
```

---

## Scripts y verificación

No requiere `npm install` (usa APIs estándar de Node.js):

```bash
# Validar manifest, los 10 rulesets, jerarquía de prioridades, parser y limpiador URL
node tools/run-tests.mjs

# Recompilar EasyList, EasyList Spanish, EasyPrivacy y NoCoin a rules/compiled_*.json
node tools/compile-lists.mjs

# Generar una build limpia en dist/webstore/ sin declarativeNetRequestFeedback
node tools/build-webstore.mjs
```

---

## Seguridad y privacidad

- **100% local:** cero servidores propios, cero analítica y cero telemetría. Estadísticas, reglas e historial se guardan únicamente en `chrome.storage.local` / `chrome.storage.session`.
- **Separación de privilegios en mensajería:** el service worker comprueba `sender.id` y `sender.url`. Los content scripts solo pueden consultar configuración cosmética, registrar conteos y guardar selectores validados; el resto de acciones están reservadas a páginas propias de la extensión (`popup/`, `options/`).
- **Importación `.json` endurecida:** valida esquema, tipos, límites de tamaño y rechaza selectores CSS con `{`, `}`, `;`, `@import`, `url(` o `</style`.
- **Recursos expuestos con `use_dynamic_url: true`:** evita fingerprinting trivial de la extensión mediante stubs.
- **Permiso de depuración:** `declarativeNetRequestFeedback` solo alimenta el **Inspector en vivo** en modo desarrollador; `tools/build-webstore.mjs` lo elimina automáticamente.

---

## Limitaciones conocidas

1. **Sin compilador cosmético masivo de EasyList:** el filtrado cosmético utiliza un CSS base curado, selectores creados por el usuario y heurística de sliders; no importa las decenas de miles de reglas `##` de EasyList/EasyList Spanish.
2. **Lista finita de dominios sensibles:** cubre los proveedores OAuth principales, banca española grande, Redsys/Bizum/Stripe/PayPal, Cl@ve/AEAT, CAPTCHAs y DRM, pero no bancos locales, SSO corporativos ni todos los ACS de 3-D Secure.
3. **`allowAllRequests` suspende todo en el marco protegido:** cuando Modo sensible o lista blanca aplican, también se desactivan reglas de malware dentro de ese marco.
4. **Superficie `world: "MAIN"`:** el código de una web puede detectar o esquivar parches en `MAIN`; no existe protección anti-adblock ni popunder infalible.
5. **Mantenimiento continuo en YouTube y Twitch:** las plataformas cambian frecuentemente sus reproductores; el módulo de Twitch es opt-in, está desactivado por defecto y usa fallback seguro (silenciar/cubrir) en lugar de manipular streams.
6. **Pruebas E2E pendientes:** `tools/run-tests.mjs` cubre reglas, prioridades, parser y limpieza de URLs, pero no sustituye tests automatizados en navegador real (Playwright) sobre checkout, OAuth, CAPTCHAs o CLS.

---

## Licencias y atribución

El código fuente propio de AegisBlock se distribuye bajo la licencia **MIT** ([`LICENSE`](./LICENSE)). Los rulesets compilados (`rules/compiled_*.json`) son subconjuntos transformados de **EasyList**, **EasyList Spanish**, **EasyPrivacy** (GPLv3+ / CC BY-SA 3.0+) y **NoCoin** (MIT). Consulta [`LICENSES.md`](./LICENSES.md) para el detalle completo.
