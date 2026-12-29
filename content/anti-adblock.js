/**
 * AegisBlock — Minimal Anti-Anti-Adblock Scriptlet (world: "MAIN", document_start)
 * - Checks location.ancestorOrigins to abort inside nested payment / 3-D Secure / OAuth / gov frames
 * - Minimal surface: only generic adblock flags & BlockAdBlock/FuckAdBlock stubs
 * - Visible modal dismissal runs in ISOLATED world inside content/cosmetic.js (unified observer!)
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

  const safeSet = (name, value) => {
    try {
      Object.defineProperty(window, name, {
        configurable: true,
        enumerable: false,
        get() { return value; },
        set() {}
      });
    } catch {
      // ignore
    }
  };

  safeSet("canRunAds", true);
  safeSet("isAdBlockActive", false);
  safeSet("adBlockDetected", false);
  safeSet("adblockDetected", false);
  safeSet("adBlockEnabled", false);
  safeSet("noAdBlock", true);

  const createDetectorStub = () => {
    const stub = {
      on(detected, fn) {
        if (!detected && typeof fn === "function") {
          try { setTimeout(fn, 1); } catch {}
        }
        return stub;
      },
      onDetected() { return stub; },
      onNotDetected(fn) {
        if (typeof fn === "function") {
          try { setTimeout(fn, 1); } catch {}
        }
        return stub;
      },
      check() { return false; },
      emitEvent() { return stub; },
      setOption() { return stub; },
      clearEvent() {}
    };
    return stub;
  };

  const detectorStub = createDetectorStub();
  safeSet("blockAdBlock", detectorStub);
  safeSet("fuckAdBlock", detectorStub);
  safeSet("sniffAdBlock", detectorStub);
  safeSet("BlockAdBlock", maskNative(function () { return detectorStub; }, function () {}));
  safeSet("FuckAdBlock", maskNative(function () { return detectorStub; }, function () {}));

  try {
    if (!window.adsbygoogle) {
      const arr = [];
      arr.loaded = true;
      arr.push = function () { return arr.length; };
      window.adsbygoogle = arr;
    }
  } catch {
    // ignore
  }
})();
