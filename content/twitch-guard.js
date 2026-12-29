/**
 * AegisBlock — Twitch Experimental Ad Guard (OPT-IN, OFF by default! v2.0)
 * Safety guarantees:
 *  - Registered ONLY on *://*.twitch.tv/* when explicitly enabled
 *  - Never blocks *.ttvnw.net or usher.ttvnw.net, never fakes ad-viewed beacons
 *  - Restores exact mute state & removes overlay on:
 *      (a) end of ad break, (b) SPA channel navigation, (c) video error, (d) 3-min safety timeout
 */

(() => {
  if (window.__aegisTwitchGuardLoaded) return;
  window.__aegisTwitchGuardLoaded = true;

  const AD_MARKER_RE = /(stitched-ad|twitch-stitched)/i;
  const MAX_ERRORS = 5;
  const MAX_COVER_MS = 3 * 60 * 1000;
  let errorCount = 0;
  let disabled = false;

  let savedMuted = null;
  let adActive = false;
  let adStartedAt = 0;
  let coverEl = null;
  let lastStateChangeAt = 0;
  let lastUrl = location.href;
  let trackedVideo = null;

  function recordError() {
    errorCount++;
    if (errorCount >= MAX_ERRORS) {
      disabled = true;
      forceRestore();
    }
  }

  function forceRestore() {
    adActive = false;
    adStartedAt = 0;
    removeCover();
    const video = trackedVideo || document.querySelector('[data-a-target="video-player"] video');
    if (video && savedMuted !== null) {
      try { video.muted = savedMuted; } catch {}
    }
    savedMuted = null;
  }

  // 1. Neutralize VOD FetchAds GraphQL response ONLY
  try {
    const origFetch = window.fetch;
    if (typeof origFetch === "function") {
      window.fetch = async function (...args) {
        const res = await origFetch.apply(this, args);
        if (disabled) return res;
        try {
          const url = typeof args[0] === "string" ? args[0] : (args[0]?.url || "");
          if (!url.includes("gql.twitch.tv/gql")) return res;
          const bodyStr = typeof args[1]?.body === "string" ? args[1].body : "";
          if (!bodyStr.includes("FetchAds")) return res;

          const clone = res.clone();
          const json = await clone.json();
          if (Array.isArray(json)) {
            for (const item of json) {
              if (item?.data?.video?.adProperties) item.data.video.adProperties = null;
              if (item?.data?.video?.vodAdSchedule) item.data.video.vodAdSchedule = null;
            }
          } else if (json?.data?.video) {
            if ("adProperties" in json.data.video) json.data.video.adProperties = null;
            if ("vodAdSchedule" in json.data.video) json.data.video.vodAdSchedule = null;
          }
          const headers = new Headers(res.headers);
          headers.delete("content-length");
          headers.delete("content-encoding");
          return new Response(JSON.stringify(json), {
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

  // 2. Observe Twitch Worker safely for exact stitched-ad markers
  try {
    const OrigWorker = window.Worker;
    if (typeof OrigWorker === "function") {
      window.Worker = new Proxy(OrigWorker, {
        construct(target, args, newTarget) {
          const worker = Reflect.construct(target, args, newTarget);
          try {
            worker.addEventListener("message", (evt) => {
              if (disabled) return;
              if (typeof evt?.data === "string" && AD_MARKER_RE.test(evt.data)) {
                setAdActive(true);
              }
            });
          } catch {
            // ignore
          }
          return worker;
        }
      });
    }
  } catch {
    recordError();
  }

  function ensureCover(container) {
    if (coverEl && coverEl.isConnected) return coverEl;
    coverEl = document.createElement("div");
    coverEl.id = "aegisblock-twitch-cover";
    coverEl.style.cssText = [
      "position:absolute",
      "inset:0",
      "z-index:50",
      "background:rgba(7,11,20,0.88)",
      "backdrop-filter:blur(8px)",
      "display:flex",
      "flex-direction:column",
      "align-items:center",
      "justify-content:center",
      "color:#e2e8f0",
      "font-family:-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif",
      "pointer-events:none",
      "text-align:center",
      "gap:6px"
    ].join(";");
    const title = document.createElement("div");
    title.style.cssText = "font-size:15px;font-weight:700;color:#38bdf8;";
    title.textContent = "AegisBlock · Anuncio de Twitch silenciado";
    const sub = document.createElement("div");
    sub.style.cssText = "font-size:12px;color:#94a3b8;";
    sub.textContent = "El stream continúa intacto sin cortes ni errores #2000/#3000.";
    coverEl.append(title, sub);
    container.appendChild(coverEl);
    return coverEl;
  }

  function removeCover() {
    if (coverEl) {
      coverEl.remove();
      coverEl = null;
    }
  }

  function attachVideoErrorGuard(video) {
    if (!video || video === trackedVideo) return;
    trackedVideo = video;
    video.addEventListener("error", forceRestore, { once: true });
    video.addEventListener("emptied", forceRestore);
  }

  function setAdActive(nowAd) {
    const now = Date.now();
    if (nowAd === adActive || now - lastStateChangeAt < 400) return;
    adActive = nowAd;
    lastStateChangeAt = now;

    const player = document.querySelector('[data-a-target="video-player"]');
    const video = player?.querySelector("video");
    if (video) attachVideoErrorGuard(video);

    if (nowAd) {
      adStartedAt = now;
      if (video && savedMuted === null) savedMuted = video.muted;
      if (video && !video.muted) video.muted = true;
      if (player) ensureCover(player);
    } else {
      forceRestore();
    }
  }

  // Restore cleanly on SPA navigation / popstate / timeout
  window.addEventListener("popstate", forceRestore);

  let domAdStreak = 0;
  let domClearStreak = 0;
  setInterval(() => {
    if (disabled) return;

    // Channel change detection
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      forceRestore();
      return;
    }
    // Safety timeout (never leave user muted/covered forever)
    if (adActive && adStartedAt > 0 && Date.now() - adStartedAt > MAX_COVER_MS) {
      forceRestore();
      return;
    }

    const adLabel = document.querySelector('[data-a-target="video-ad-label"], [data-a-target="video-ad-countdown"]');
    if (adLabel) {
      domAdStreak++;
      domClearStreak = 0;
      if (domAdStreak >= 1) setAdActive(true);
    } else {
      domClearStreak++;
      domAdStreak = 0;
      if (adActive && domClearStreak >= 2) setAdActive(false);
    }
  }, 750);
})();
