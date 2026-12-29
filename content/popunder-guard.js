/**
 * AegisBlock — Hardened Popunder, Clickjacking & Synthetic-Click Guard (v2.0)
 * - Checks location.ancestorOrigins to abort inside nested payment / 3-D Secure / OAuth frames
 * - Preserves <form target="namedIframe"> (required by 3-D Secure ACS flows!)
 * - Coalesces pointerdown/mousedown/touchstart/click into ONE physical gesture budget
 * - Allows blank window.open after a genuine trusted click on a visible button/link (OAuth compatibility)
 */

(() => {
  const SENSITIVE_RE = /(^|\.)(accounts\.google\.com|oauth2\.googleapis\.com|login\.microsoftonline\.com|login\.live\.com|appleid\.apple\.com|auth0\.com|okta\.com|paypal\.com|stripe\.com|3dsecure\.net|adyen\.com|braintreegateway\.com|redsys\.es|bizum\.es|recaptcha\.net|hcaptcha\.com|challenges\.cloudflare\.com|clave\.gob\.es|agenciatributaria\.(gob\.)?es|seg-social\.es|dnielectronico\.es|fnmt\.es|bancosantander\.es|santander\.es|bbva\.es|caixabank\.es|bancosabadell\.com|bankinter\.com|ing\.es|openbank\.es|kutxabank\.es|unicajabanco\.es|abanca\.com|ibercaja\.es)$/i;

  function isInsideSensitiveAncestor() {
    try {
      if (SENSITIVE_RE.test(location.hostname)) return true;
      const origins = location.ancestorOrigins;
      if (origins && origins.length > 0) {
        for (let i = 0; i < origins.length; i++) {
          const host = new URL(origins[i]).hostname;
          if (SENSITIVE_RE.test(host)) return true;
        }
      }
    } catch {
      // ignore
    }
    return false;
  }

  if (isInsideSensitiveAncestor()) return;

  const POPUNDER_DOMAIN_RE = /(^|\.)(mediabuying\d*\.com|popads\.net|popcash\.net|popmyads\.com|popunder\.net|propellerads\.com|propellerclick\.com|adsterra\.com|highperformanceformat\.com|profitabledisplaynetwork\.com|hilltopads\.net|clickadu\.com|monetag\.com|exoclick\.com|exosrv\.com|exdynsrv\.com|magsrv\.com|realsrv\.com|pemsrv\.com|oclasrv\.com|juicyads\.com|trafficjunky\.(net|com)|trafficstars\.com|traffichaus\.com|trafficfactory\.biz|tsyndicate\.com|adspyglass\.com|adtng\.com|adxpansion\.com|ero-advertising\.com|plugrush\.com|bidgear\.com|onclkds\.com|onclickalgo\.com|onclickprediction\.com|directrev\.com|adcash\.com|secrets\.ai|evadav\.com|pushground\.com|richads\.com|zeropark\.com)/i;
  const POPUNDER_PATH_RE = /\/(lgod|popunder|pop_under|pop\.php|go\.php\?|click\.php\?|out\.php\?|clk\/|afu\.php)/i;
  const CAM_AD_DOMAIN_RE = /(^|\.)(stripchat\.com|chaturbate\.com|bongacams\.com|cam4\.com|livejasmin\.com|camsoda\.com|myfreecams\.com|xlovecam\.com|jerkmate\.com|imlive\.com|flirt4free\.com|cams\.com)/i;
  const AFFILIATE_QUERY_RE = /(?:[?&](?:p1=[^&]*&.*sourceId=|sourceId=\d+|zoneid=|creative_id=|subid=|aff_id=|click_id=|campaign_id=))/i;

  function maskNative(fn, orig) {
    try {
      const origStr = Function.prototype.toString.call(orig);
      Object.defineProperty(fn, "toString", {
        configurable: true,
        value: new Proxy(Function.prototype.toString, {
          apply(target, thisArg, args) {
            if (thisArg === fn) return origStr;
            return Reflect.apply(target, thisArg, args);
          }
        })
      });
    } catch {
      // ignore
    }
    return fn;
  }

  // Coalesce pointerdown -> mousedown -> touchstart -> click into ONE physical gesture
  let gesture = { startedAt: 0, href: "", isSubmit: false, isButton: false, used: false };

  function recordGesture(e) {
    if (!e || !e.isTrusted) return;
    const now = Date.now();
    const target = e.target;
    const a = target?.closest?.("a[href]");
    const btn = target?.closest?.("button, input[type='submit'], input[type='button'], [role='button']");
    const submitBtn = target?.closest?.("button[type='submit'], input[type='submit'], button:not([type])");

    // Same physical gesture burst (within 180 ms) -> keep original `used` state & enrich fields
    if (now - gesture.startedAt < 180) {
      if (!gesture.href && a && a.isConnected) gesture.href = a.href || "";
      if (submitBtn) gesture.isSubmit = true;
      if (btn) gesture.isButton = true;
      return;
    }

    gesture = {
      startedAt: now,
      href: a && a.isConnected ? (a.href || "") : "",
      isSubmit: !!submitBtn,
      isButton: !!btn,
      used: false
    };
  }

  for (const evt of ["pointerdown", "mousedown", "touchstart", "click"]) {
    window.addEventListener(evt, recordGesture, { capture: true, passive: true });
  }

  function isAllowedOAuth(rawUrl) {
    try {
      return SENSITIVE_RE.test(new URL(rawUrl, location.href).hostname);
    } catch {
      return false;
    }
  }

  function isPopunderUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== "string") return false;
    try {
      const parsed = new URL(rawUrl, location.href);
      if (SENSITIVE_RE.test(parsed.hostname)) return false;
      if (POPUNDER_DOMAIN_RE.test(parsed.hostname)) return true;
      if (parsed.origin !== location.origin) {
        if (POPUNDER_PATH_RE.test(parsed.pathname + parsed.search)) return true;
        if (CAM_AD_DOMAIN_RE.test(parsed.hostname)) return true;
        if (AFFILIATE_QUERY_RE.test(parsed.search)) return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  function isCrossOrigin(rawUrl) {
    try {
      const parsed = new URL(rawUrl, location.href);
      if (!/^https?:$/i.test(parsed.protocol)) return false;
      return parsed.origin !== location.origin;
    } catch {
      return false;
    }
  }

  function consumeBudget(allowBlankOnButton, urlStr) {
    const fresh = (Date.now() - gesture.startedAt) < 650;
    if (!fresh || gesture.used) return false;
    if (urlStr && gesture.href && gesture.href === urlStr) {
      gesture.used = true;
      return true;
    }
    if (allowBlankOnButton && (gesture.isButton || gesture.href)) {
      gesture.used = true;
      return true;
    }
    return false;
  }

  function makeFakeWindow() {
    return {
      closed: false,
      opener: null,
      location: { href: "about:blank", assign() {}, replace() {} },
      focus() {},
      blur() {},
      close() { this.closed = true; },
      postMessage() {},
      document: { write() {}, close() {}, open() {} }
    };
  }

  // 1. Intercept window.open
  try {
    const origOpen = window.open;
    const wrappedOpen = function (url, target, features) {
      const urlStr = typeof url === "string" ? url : (url ? String(url) : "");
      if (urlStr && isAllowedOAuth(urlStr)) return origOpen.apply(this, arguments);
      if (urlStr && isPopunderUrl(urlStr)) return makeFakeWindow();

      const featStr = typeof features === "string" ? features.toLowerCase() : "";
      const looksLikePopup = /(width|height|left|top|popup)\s*=/.test(featStr);
      const isBlank = !urlStr || urlStr === "about:blank";

      // Allow blank OAuth/checkout popup when triggered by a real visible button click
      if (isBlank && consumeBudget(true, "")) {
        return origOpen.apply(this, arguments);
      }
      if (looksLikePopup && (isBlank || isCrossOrigin(urlStr)) && !consumeBudget(false, urlStr)) {
        return makeFakeWindow();
      }
      if (urlStr && isCrossOrigin(urlStr) && !consumeBudget(false, urlStr)) {
        return makeFakeWindow();
      }
      return origOpen.apply(this, arguments);
    };
    window.open = maskNative(wrappedOpen, origOpen);
  } catch {
    // ignore
  }

  // 2. Block detached/hidden <a target="_blank">.click()
  try {
    const origClick = HTMLElement.prototype.click;
    const wrappedClick = function () {
      if (this && this.tagName === "A") {
        const href = this.getAttribute("href") || this.href || "";
        const target = (this.getAttribute("target") || "").toLowerCase();
        if (href && isPopunderUrl(href)) return;
        if (target === "_blank" && href && isCrossOrigin(href) && !isAllowedOAuth(href)) {
          if (!this.isConnected || !consumeBudget(false, href)) return;
        }
      }
      return origClick.apply(this, arguments);
    };
    HTMLElement.prototype.click = maskNative(wrappedClick, origClick);
  } catch {
    // ignore
  }

  // 3. Block synthetic dispatchEvent('click') on detached popunder <a>
  try {
    const origDispatch = EventTarget.prototype.dispatchEvent;
    const wrappedDispatch = function (event) {
      if (event && event.type === "click" && !event.isTrusted && this && this.tagName === "A") {
        const href = this.getAttribute("href") || this.href || "";
        const target = (this.getAttribute("target") || "").toLowerCase();
        if (href && isPopunderUrl(href)) return false;
        if (target === "_blank" && href && isCrossOrigin(href) && !isAllowedOAuth(href) && !this.isConnected) {
          return false;
        }
      }
      return origDispatch.apply(this, arguments);
    };
    EventTarget.prototype.dispatchEvent = maskNative(wrappedDispatch, origDispatch);
  } catch {
    // ignore
  }

  // 4. Guard <form target="_blank"> abuse ONLY (NEVER touch named iframe targets used by 3-D Secure!)
  function shouldBlockForm(form) {
    if (!form || form.tagName !== "FORM") return false;
    const target = (form.getAttribute("target") || "").toLowerCase();
    const action = form.getAttribute("action") || "";
    if (action && isPopunderUrl(action)) return true;
    // Only guard literal "_blank" cross-origin forms without genuine submit click
    if (target === "_blank" && action && isCrossOrigin(action) && !isAllowedOAuth(action)) {
      const freshSubmit = (Date.now() - gesture.startedAt < 700) && gesture.isSubmit;
      if (!freshSubmit) return true;
    }
    return false;
  }

  try {
    const origSubmit = HTMLFormElement.prototype.submit;
    HTMLFormElement.prototype.submit = maskNative(function () {
      if (shouldBlockForm(this)) return;
      return origSubmit.apply(this, arguments);
    }, origSubmit);
  } catch {
    // ignore
  }

  try {
    if (HTMLFormElement.prototype.requestSubmit) {
      const origReqSubmit = HTMLFormElement.prototype.requestSubmit;
      HTMLFormElement.prototype.requestSubmit = maskNative(function () {
        if (shouldBlockForm(this)) return;
        return origReqSubmit.apply(this, arguments);
      }, origReqSubmit);
    }
  } catch {
    // ignore
  }

  window.addEventListener("submit", (e) => {
    if (shouldBlockForm(e.target)) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }, true);

  // 5. Neutralize huge transparent clickjacking overlays
  function neutralizeTransparentOverlays() {
    if (!document.body) return;
    const vw = window.innerWidth || 1000;
    const vh = window.innerHeight || 700;
    const candidates = document.querySelectorAll("body > div, body > a, body > span");
    for (const el of candidates) {
      if (el.dataset?.aegisOverlayChecked || el.id === "aegisblock-picker-root") continue;
      if (el.tagName === "DIALOG" || el.getAttribute("role") === "dialog") continue;

      const st = window.getComputedStyle(el);
      if (st.position !== "fixed" && st.position !== "absolute") continue;
      const z = parseInt(st.zIndex, 10);
      if (!Number.isFinite(z) || z < 9999) continue;
      if (st.pointerEvents === "none" || st.display === "none" || st.visibility === "hidden") continue;

      const r = el.getBoundingClientRect();
      if (r.width < vw * 0.6 || r.height < vh * 0.6) continue;

      const op = parseFloat(st.opacity);
      const bg = st.backgroundColor || "";
      const isTransparentBg = bg === "transparent" || /^rgba\(\s*\d+,\s*\d+,\s*\d+,\s*0(\.0+)?\s*\)$/.test(bg);
      const hasNoText = !(el.textContent || "").trim();

      if (op <= 0.05 || (isTransparentBg && hasNoText)) {
        el.dataset.aegisOverlayChecked = "1";
        el.style.setProperty("pointer-events", "none", "important");
        el.style.setProperty("display", "none", "important");
      }
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => setTimeout(neutralizeTransparentOverlays, 400), { once: true });
  } else {
    setTimeout(neutralizeTransparentOverlays, 400);
  }
  window.addEventListener("mousedown", () => {
    setTimeout(neutralizeTransparentOverlays, 150);
  }, { passive: true, capture: true });
})();
