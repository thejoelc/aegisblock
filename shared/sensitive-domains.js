/**
 * AegisBlock — Sensitive Domains Guard & Safe URL Cleaner Helpers
 * Shared across background worker, popup, and options (ES module).
 */

export const SENSITIVE_DOMAINS = [
  // OAuth / Identity Providers
  "accounts.google.com",
  "oauth2.googleapis.com",
  "login.microsoftonline.com",
  "login.live.com",
  "appleid.apple.com",
  "auth0.com",
  "okta.com",
  // Payments & 3-D Secure
  "paypal.com",
  "checkout.stripe.com",
  "js.stripe.com",
  "stripe.com",
  "3dsecure.net",
  "adyen.com",
  "braintreegateway.com",
  "redsys.es",
  "sis.redsys.es",
  "bizum.es",
  // CAPTCHA / Anti-bot (never interfere)
  "recaptcha.net",
  "hcaptcha.com",
  "challenges.cloudflare.com",
  // Spanish Government & e-ID (Cl@ve, AEAT, Sedes)
  "clave.gob.es",
  "agenciatributaria.gob.es",
  "agenciatributaria.es",
  "sede.administracion.gob.es",
  "sede.seg-social.gob.es",
  "seg-social.es",
  "dnielectronico.es",
  "fnmt.es",
  // Major Spanish Banks
  "bancosantander.es",
  "santander.es",
  "bbva.es",
  "caixabank.es",
  "bancosabadell.com",
  "bankinter.com",
  "ing.es",
  "openbank.es",
  "kutxabank.es",
  "unicajabanco.es",
  "abanca.com",
  "iberCaja.es",
  // DRM License / Media Auth
  "widevine.com",
  "license.widevine.com",
  "playready.directtaps.net"
].map((d) => d.toLowerCase());

// Strictly safe tracking query parameters (removed only on GET main_frame navigations)
export const SAFE_TRACKING_PARAMS = [
  "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content",
  "utm_id", "utm_name", "utm_reader", "utm_viz_id", "utm_pubreferrer",
  "utm_swu", "utm_referrer", "utm_social", "utm_social-type",
  "fbclid", "gclid", "gclsrc", "dclid", "gbraid", "wbraid",
  "msclkid", "twclid", "ttclid", "yclid", "ymclid",
  "mc_cid", "mc_eid", "igshid", "igsh",
  "_ga", "_gl", "_hsenc", "_hsmi",
  "hsa_acc", "hsa_cam", "hsa_grp", "hsa_ad", "hsa_src", "hsa_tgt", "hsa_kw",
  "hsa_mt", "hsa_net", "hsa_ver",
  "mkt_tok", "oly_anon_id", "oly_enc_id", "vero_id", "vero_conv",
  "s_kwcid", "scid", "rb_clickid", "wickedid", "zanpid"
];

// Parameters that must NEVER be stripped (safety guard)
export const PROTECTED_PARAMS = new Set([
  "code", "state", "nonce", "token", "access_token", "id_token", "refresh_token",
  "redirect_uri", "client_id", "response_type", "scope",
  "samlrequest", "samlresponse", "relaystate",
  "sig", "signature", "expires", "expiry", "policy", "key-pair-id",
  "id", "ref", "source", "v", "t", "list", "q"
]);

export const PARAM_REASONS = {
  fbclid: "Rastreo de clics de Meta / Facebook",
  gclid: "Rastreo de anuncios de Google Ads",
  gclsrc: "Rastreo de Google Ads",
  gbraid: "Atribución de Google Ads",
  wbraid: "Atribución de Google Ads",
  dclid: "Rastreo de DoubleClick",
  msclkid: "Rastreo de Microsoft / Bing Ads",
  twclid: "Rastreo de X / Twitter Ads",
  ttclid: "Rastreo de TikTok Ads",
  yclid: "Rastreo de Yandex Ads",
  ymclid: "Rastreo de Yandex Market",
  mc_cid: "ID de campaña de Mailchimp",
  mc_eid: "ID de correo de Mailchimp",
  igshid: "Rastreo de enlaces de Instagram",
  igsh: "Rastreo de enlaces de Instagram",
  _ga: "Identificador de Google Analytics",
  _gl: "Enlazador entre dominios de Google",
  _hsenc: "Rastreo de correo HubSpot",
  _hsmi: "ID de mensaje HubSpot",
  mkt_tok: "Token de seguimiento Marketo",
  oly_anon_id: "ID de seguimiento Omeda",
  oly_enc_id: "ID de seguimiento Omeda",
  vero_id: "ID de seguimiento Vero",
  vero_conv: "Conversión de Vero",
  s_kwcid: "ID de palabra clave Adobe",
  scid: "ID de seguimiento de campaña",
  rb_clickid: "ID de clic de publicidad",
  wickedid: "Rastreo Wicked Reports",
  zanpid: "Rastreo de afiliación Awin/Zanox"
};

export function getParamReason(param) {
  const lower = String(param || "").toLowerCase();
  if (lower.startsWith("utm_")) return "Etiqueta de campaña UTM (analítica)";
  if (lower.startsWith("hsa_")) return "Atribución de anuncios HubSpot";
  return PARAM_REASONS[lower] || "Parámetro de seguimiento";
}

export function isSensitiveDomain(hostname) {
  if (!hostname || typeof hostname !== "string") return false;
  const host = hostname.trim().toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
  for (const d of SENSITIVE_DOMAINS) {
    if (host === d || host.endsWith(`.${d}`)) return true;
  }
  return false;
}

/**
 * Clean tracking params from a URL safely.
 * Returns { cleanUrl, removed: [{ key, value, reason }], changed: boolean }
 */
export function cleanTrackingUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (!/^https?:$/i.test(parsed.protocol)) {
      return { cleanUrl: rawUrl, removed: [], changed: false };
    }
    if (isSensitiveDomain(parsed.hostname)) {
      return { cleanUrl: rawUrl, removed: [], changed: false };
    }

    const removed = [];
    const safeSet = new Set(SAFE_TRACKING_PARAMS);
    const toDelete = [];

    for (const [key, value] of parsed.searchParams.entries()) {
      const lower = key.toLowerCase();
      if (PROTECTED_PARAMS.has(lower) || lower.startsWith("x-amz-")) continue;
      if (safeSet.has(lower)) {
        toDelete.push(key);
        removed.push({ key, value, reason: getParamReason(lower) });
      }
    }

    if (toDelete.length === 0) {
      return { cleanUrl: rawUrl, removed: [], changed: false };
    }
    for (const key of new Set(toDelete)) {
      parsed.searchParams.delete(key);
    }
    return { cleanUrl: parsed.toString(), removed, changed: true };
  } catch {
    return { cleanUrl: rawUrl, removed: [], changed: false };
  }
}
