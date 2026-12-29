/**
 * AegisBlock — YouTube Player Response Pruner (world: "MAIN", document_start)
 * Prunes adPlacements, playerAds, and adSlots from ytInitialPlayerResponse, fetch, and XHR.
 * - Does NOT touch googlevideo.com streams
 * - Does NOT force currentTime or auto-reload
 * - Built-in error kill-switch so player playback never breaks
 */

(() => {
  const MAX_ERRORS = 5;
  let errorCount = 0;
  let disabled = false;

  const AD_KEYS = ["adPlacements", "playerAds", "adSlots", "adBreakHeartbeatParams"];

  function shouldBail() {
    return disabled || errorCount >= MAX_ERRORS;
  }

  function recordError() {
    errorCount++;
    if (errorCount >= MAX_ERRORS) disabled = true;
  }

  function pruneAdObject(obj) {
    if (!obj || typeof obj !== "object" || shouldBail()) return obj;
    try {
      for (const key of AD_KEYS) {
        if (key in obj) {
          delete obj[key];
        }
      }
      // Handle nested playerResponse in some endpoints
      if (obj.playerResponse && typeof obj.playerResponse === "object") {
        pruneAdObject(obj.playerResponse);
      }
      if (Array.isArray(obj)) {
        for (const item of obj) {
          if (item && typeof item === "object" && item.playerResponse) {
            pruneAdObject(item.playerResponse);
          }
        }
      }
    } catch {
      recordError();
    }
    return obj;
  }

  function isPlayerEndpoint(url) {
    if (!url || typeof url !== "string") return false;
    return url.includes("/youtubei/v1/player") || url.includes("/youtubei/v1/next");
  }

  // 1. Intercept window.ytInitialPlayerResponse
  try {
    let initialVal = window.ytInitialPlayerResponse;
    if (initialVal) pruneAdObject(initialVal);

    Object.defineProperty(window, "ytInitialPlayerResponse", {
      configurable: true,
      enumerable: true,
      get() {
        return initialVal;
      },
      set(val) {
        initialVal = pruneAdObject(val);
      }
    });
  } catch {
    recordError();
  }

  // 2. Wrap window.fetch for post-load / mid-video player responses
  try {
    const origFetch = window.fetch;
    if (typeof origFetch === "function") {
      window.fetch = async function (...args) {
        const res = await origFetch.apply(this, args);
        if (shouldBail()) return res;

        try {
          const reqUrl = typeof args[0] === "string" ? args[0] : (args[0]?.url || "");
          if (!isPlayerEndpoint(reqUrl)) return res;

          const ct = res.headers?.get?.("content-type") || "";
          if (!ct.includes("application/json")) return res;

          const clone = res.clone();
          const data = await clone.json();
          pruneAdObject(data);

          const headers = new Headers(res.headers);
          headers.delete("content-length");
          headers.delete("content-encoding");

          return new Response(JSON.stringify(data), {
            status: res.status,
            statusText: res.statusText,
            headers
          });
        } catch {
          recordError();
          return res;
        }
      };
    }
  } catch {
    recordError();
  }

  // 3. Wrap XMLHttpRequest responseText/response for player JSON endpoints
  try {
    const origOpen = XMLHttpRequest.prototype.open;
    const urlMap = new WeakMap();

    XMLHttpRequest.prototype.open = function (method, url, ...rest) {
      try {
        urlMap.set(this, String(url || ""));
      } catch {
        // ignore
      }
      return origOpen.call(this, method, url, ...rest);
    };

    const descText = Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, "responseText");
    if (descText?.get) {
      Object.defineProperty(XMLHttpRequest.prototype, "responseText", {
        configurable: true,
        get() {
          const raw = descText.get.call(this);
          if (shouldBail()) return raw;
          const url = urlMap.get(this) || "";
          if (!isPlayerEndpoint(url) || !raw || raw[0] !== "{") return raw;
          try {
            const parsed = JSON.parse(raw);
            pruneAdObject(parsed);
            return JSON.stringify(parsed);
          } catch {
            recordError();
            return raw;
          }
        }
      });
    }
  } catch {
    recordError();
  }
})();
