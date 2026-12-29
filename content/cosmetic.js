/**
 * AegisBlock — Cosmetic Filtering, Incremental MutationObserver (INP-safe) & YouTube Skip Fallback
 * Base CSS is injected synchronously at document_start via chrome.scripting.registerContentScripts (zero CLS).
 * This script handles custom/list selectors, incremental addedNodes collapse, and safe skip-button fallback.
 */

(() => {
  if (window.__aegisCosmeticLoaded) return;
  window.__aegisCosmeticLoaded = true;

  const HOST = location.hostname.replace(/^www\./i, "").toLowerCase();
  const IS_YOUTUBE = /(^|\.)youtube\.com$/i.test(HOST);
  const CUSTOM_STYLE_ID = "aegisblock-custom-style";

  // Narrow selector match for newly added nodes only (no global querySelectorAll!)
  const AD_NODE_SELECTOR =
    "ins.adsbygoogle, div[id^='div-gpt-ad-'], ytd-ad-slot-renderer, shreddit-ad-post, iframe[src*='doubleclick.net'], iframe[src*='googlesyndication.com']";
  const AD_WRAPPER_RE = /(^|[\s_-])(ad-slot|ad-wrapper|ad-container|adbox|adsense-wrapper)($|[\s_-])/i;

  let active = false;
  let features = {
    cosmeticFiltering: true,
    collapseEmptySlots: true,
    youtubeHelper: true
  };

  let pendingReportedCount = 0;
  let reportTimer = null;
  let observer = null;
  let pendingNodes = [];
  let rafScheduled = false;

  // YouTube skip-button fallback state (strictly rate-limited, NO currentTime forcing!)
  let videoInterval = null;
  let skipAttemptsForCurrentAd = 0;
  let lastSkipAt = 0;

  function queueReport(n, source = "cosmetic") {
    if (n <= 0) return;
    if (source === "video") {
      chrome.runtime.sendMessage({
        type: "aegis_record_blocks",
        count: n,
        source: "video",
        pageDomain: HOST
      }).catch(() => {});
      return;
    }
    pendingReportedCount += n;
    if (reportTimer) return;
    reportTimer = setTimeout(() => {
      const c = pendingReportedCount;
      pendingReportedCount = 0;
      reportTimer = null;
      if (c > 0) {
        chrome.runtime.sendMessage({
          type: "aegis_record_blocks",
          count: c,
          source: "cosmetic",
          pageDomain: HOST
        }).catch(() => {});
      }
    }, 1500);
  }

  function injectCustomStyle(customSelectors = []) {
    const unique = Array.from(new Set(customSelectors.filter(Boolean)));
    if (unique.length === 0) {
      document.getElementById(CUSTOM_STYLE_ID)?.remove();
      return;
    }

    const css = `${unique.join(",\n")} {\n  display: none !important;\n  visibility: hidden !important;\n  min-height: 0 !important;\n  height: 0 !important;\n  max-height: 0 !important;\n  pointer-events: none !important;\n}\n`;

    let styleEl = document.getElementById(CUSTOM_STYLE_ID);
    if (!styleEl) {
      styleEl = document.createElement("style");
      styleEl.id = CUSTOM_STYLE_ID;
      styleEl.setAttribute("data-aegisblock", "custom");
      const target = document.head || document.documentElement;
      if (target) {
        target.appendChild(styleEl);
      } else {
        document.addEventListener("DOMContentLoaded", () => {
          (document.head || document.documentElement)?.appendChild(styleEl);
        }, { once: true });
      }
    }
    styleEl.textContent = css;
  }

  function removeCustomStyle() {
    document.getElementById(CUSTOM_STYLE_ID)?.remove();
  }

  function processNode(node) {
    if (!node || node.nodeType !== 1 || node.hasAttribute("data-aegis-seen")) return 0;
    let found = 0;

    if (node.matches && node.matches(AD_NODE_SELECTOR)) {
      node.setAttribute("data-aegis-seen", "1");
      found++;
      collapseSafeParent(node);
    }

    // Only inspect direct subtree if added node is reasonably small container
    if (node.firstElementChild && node.querySelectorAll) {
      const children = node.querySelectorAll(AD_NODE_SELECTOR);
      for (const el of children) {
        if (el.hasAttribute("data-aegis-seen")) continue;
        el.setAttribute("data-aegis-seen", "1");
        found++;
        collapseSafeParent(el);
      }
    }
    return found;
  }

  function collapseSafeParent(el) {
    const parent = el.parentElement;
    if (!parent || parent.children.length !== 1) return;
    const pCls = typeof parent.className === "string" ? parent.className : "";
    const pId = parent.id || "";
    if (AD_WRAPPER_RE.test(`${pCls} ${pId}`)) {
      parent.style.setProperty("display", "none", "important");
    }
  }

  // Safe anti-adblock modal dismisser moved to ISOLATED world (unified observer, rate-limited!)
  const ADBLOCK_TEXT_RE = /(ads?\s*blocker\s*detected|adblock(er)?\s*detected|bloqueador\s+de\s+anuncios|extensiones\s+para\s+bloquear\s+anuncios|disable\s+(your|these)\s+ads?\s*blocker|desactiva(r)?\s+(el|tu)\s+bloqueador)/i;
  const PAYWALL_GUARD_RE = /(suscr[ií]bete|subscribe|paywall|start\s+your\s+trial|inicia(r)?\s+sesi[oó]n|sign\s+in\s+to\s+(continue|read)|compra(r)?\s+un\s+plan|membership)/i;
  let modalsDismissedCount = 0;
  let lastModalUrl = location.href;
  const MAX_MODAL_DISMISSALS = 6;
  let modalCheckPending = false;

  function dismissAntiAdblockModal(candidateNodes) {
    if (!active || !features.antiAdblock || window !== window.top) return;
    if (location.href !== lastModalUrl) {
      lastModalUrl = location.href;
      modalsDismissedCount = 0;
    }
    if (modalsDismissedCount >= MAX_MODAL_DISMISSALS) return;
    if (!document.body || !document.documentElement) return;

    const list = candidateNodes && candidateNodes.length > 0
      ? candidateNodes
      : document.querySelectorAll("body > div, body > section, body > aside");

    // Fast pre-filter on text before calling expensive getComputedStyle!
    const matching = [];
    for (const el of list) {
      if (!el || el.nodeType !== 1 || el.hasAttribute("data-aegis-modal-hidden") || el.id === "aegisblock-picker-root") continue;
      const txt = (el.textContent || "").trim();
      if (!txt || txt.length > 1500) continue;
      if (PAYWALL_GUARD_RE.test(txt)) continue;
      if (ADBLOCK_TEXT_RE.test(txt)) matching.push(el);
    }
    if (matching.length === 0) return;

    const htmlSt = window.getComputedStyle(document.documentElement);
    const bodySt = window.getComputedStyle(document.body);
    const scrollLocked =
      htmlSt.overflow === "hidden" || bodySt.overflow === "hidden" ||
      htmlSt.overflowY === "hidden" || bodySt.overflowY === "hidden";
    const vw = window.innerWidth || 1000;
    const vh = window.innerHeight || 700;

    for (const el of matching) {
      if (modalsDismissedCount >= MAX_MODAL_DISMISSALS) break;
      const st = window.getComputedStyle(el);
      if (st.position !== "fixed" && st.position !== "absolute") continue;
      const z = parseInt(st.zIndex, 10);
      if (!Number.isFinite(z) || z < 900) continue;
      const r = el.getBoundingClientRect();
      if (r.width < vw * 0.45 || r.height < vh * 0.35) continue;
      if (!scrollLocked && z < 9999) continue;

      el.setAttribute("data-aegis-modal-hidden", "1");
      el.style.setProperty("display", "none", "important");
      el.style.setProperty("visibility", "hidden", "important");
      el.style.setProperty("pointer-events", "none", "important");
      modalsDismissedCount++;
      queueReport(1, "cosmetic");

      if (scrollLocked) {
        document.documentElement.style.setProperty("overflow", "auto", "important");
        document.body.style.setProperty("overflow", "auto", "important");
      }
    }
  }

  // Time-budgeted batch drain (<= 4 ms per animation frame -> INP-friendly!)
  function drainAddedNodes() {
    rafScheduled = false;
    if (!active || !features.collapseEmptySlots) {
      pendingNodes = [];
      return;
    }

    const start = performance.now();
    let hiddenCount = 0;
    const modalCandidates = [];

    while (pendingNodes.length > 0) {
      if (performance.now() - start >= 4) {
        rafScheduled = true;
        requestAnimationFrame(drainAddedNodes);
        break;
      }
      const node = pendingNodes.shift();
      hiddenCount += processNode(node);
      if (modalsDismissedCount < MAX_MODAL_DISMISSALS && node.tagName && /^(DIV|SECTION|ASIDE)$/.test(node.tagName)) {
        modalCandidates.push(node);
      }
    }

    if (modalCandidates.length > 0 && !modalCheckPending) {
      modalCheckPending = true;
      dismissAntiAdblockModal(modalCandidates);
      modalCheckPending = false;
    }

    if (hiddenCount > 0) queueReport(hiddenCount, "cosmetic");
  }

  function startObserver() {
    if (observer || !document.documentElement) return;
    observer = new MutationObserver((mutations) => {
      if (!active || !features.collapseEmptySlots) return;
      for (const m of mutations) {
        if (!m.addedNodes || m.addedNodes.length === 0) continue;
        for (const n of m.addedNodes) {
          if (n.nodeType === 1) pendingNodes.push(n);
        }
      }
      if (pendingNodes.length > 0 && !rafScheduled) {
        rafScheduled = true;
        requestAnimationFrame(drainAddedNodes);
      }
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  function stopObserver() {
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    pendingNodes = [];
  }

  // Safe YouTube skip-button fallback ONLY (NO currentTime forcing, max retries!)
  function startYouTubeSkipFallback() {
    if (!IS_YOUTUBE || videoInterval || !features.youtubeHelper || window !== window.top) return;

    videoInterval = setInterval(() => {
      if (!active || !features.youtubeHelper) return;
      const player = document.querySelector("#movie_player");
      if (!player) return;

      const isAdShowing = player.classList.contains("ad-showing") || player.classList.contains("ad-interrupting");
      if (!isAdShowing) {
        skipAttemptsForCurrentAd = 0;
        return;
      }

      const now = Date.now();
      if (skipAttemptsForCurrentAd >= 5 || now - lastSkipAt < 900) return;

      const skipBtn = player.querySelector(
        ".ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern"
      );
      if (skipBtn && skipBtn.offsetParent !== null) {
        skipBtn.click();
        skipAttemptsForCurrentAd++;
        lastSkipAt = now;
        queueReport(1, "video");
      }
    }, 550);
  }

  function stopYouTubeSkipFallback() {
    if (videoInterval) {
      clearInterval(videoInterval);
      videoInterval = null;
    }
  }

  // Safe multi-signal floating video-ad slider detector (reversible, strict exclusions!)
  let primaryVideoEl = null;
  function capturePrimaryVideo() {
    if (primaryVideoEl && primaryVideoEl.isConnected) return primaryVideoEl;
    const videos = document.querySelectorAll("video");
    let best = null;
    let bestArea = 0;
    for (const v of videos) {
      if (v.srcObject) continue; // skip WebRTC video calls
      const r = v.getBoundingClientRect();
      const area = r.width * r.height;
      if (area > bestArea && r.width >= 380 && r.height >= 220) {
        bestArea = area;
        best = v;
      }
    }
    if (best) primaryVideoEl = best;
    return primaryVideoEl;
  }

  const CLOSE_BTN_RE = /(close|cerrar|dismiss|skip|×|✕|✖)/i;
  const CHAT_CONSENT_RE = /(chat|intercom|crisp|zendesk|drift|tawk|hubspot|consent|cookie|privacy|gdpr|dialog|modal)/i;

  function scanFloatingVideoSliders() {
    if (!active || !features.collapseEmptySlots || window !== window.top) return;
    if (!document.body) return;
    capturePrimaryVideo();

    const vw = window.innerWidth || 1200;
    const vh = window.innerHeight || 800;
    const candidates = document.querySelectorAll("div, aside, section");
    let hiddenCount = 0;

    for (const el of candidates) {
      if (el.hasAttribute("data-aegis-slider-hidden") || el.id === "aegisblock-picker-root") continue;
      if (el.getAttribute("role") === "dialog" || el.getAttribute("role") === "complementary") continue;
      const ident = `${el.id || ""} ${typeof el.className === "string" ? el.className : ""}`;
      if (CHAT_CONSENT_RE.test(ident)) continue;

      const st = window.getComputedStyle(el);
      if (st.position !== "fixed" && st.position !== "sticky") continue;
      const z = parseInt(st.zIndex, 10);
      if (!Number.isFinite(z) || z < 500) continue;

      const r = el.getBoundingClientRect();
      if (r.width < 170 || r.width > Math.min(680, vw * 0.65)) continue;
      if (r.height < 95 || r.height > Math.min(500, vh * 0.65)) continue;

      // Signal 1: Anchored near a viewport corner
      const nearRight = vw - r.right <= 56;
      const nearLeft = r.left <= 56;
      const nearBottom = vh - r.bottom <= 56;
      const nearTop = r.top <= 56;
      if (!((nearBottom || nearTop) && (nearRight || nearLeft))) continue;

      // Signal 2: Contains muted/autoplay video OR third-party iframe
      const vid = el.querySelector("video");
      const iframe = el.querySelector("iframe[src]");
      let hasMediaSignal = false;
      if (vid) {
        if (vid === document.pictureInPictureElement || vid === primaryVideoEl || vid.srcObject) continue;
        if (vid.autoplay || vid.muted) hasMediaSignal = true;
      } else if (iframe) {
        try {
          const iUrl = new URL(iframe.src, location.href);
          if (iUrl.origin !== location.origin) hasMediaSignal = true;
        } catch {
          // ignore
        }
      }
      if (!hasMediaSignal) continue;

      // Signal 3: Contains a small close button ("CLOSE X", "×", etc.)
      let hasCloseBtn = false;
      const btns = el.querySelectorAll("button, span, div, a");
      for (const b of btns) {
        if (b.children.length > 2) continue;
        const label = `${b.textContent || ""} ${b.getAttribute("aria-label") || ""} ${b.getAttribute("title") || ""}`.trim();
        if (label.length > 0 && label.length <= 16 && CLOSE_BTN_RE.test(label)) {
          const br = b.getBoundingClientRect();
          if (br.width > 0 && br.width <= 120 && br.height > 0 && br.height <= 44) {
            hasCloseBtn = true;
            break;
          }
        }
      }
      if (!hasCloseBtn) continue;

      // All 3 signals matched -> reversible hide + pause video (do NOT remove node or click fake X!)
      el.setAttribute("data-aegis-slider-hidden", "1");
      el.style.setProperty("display", "none", "important");
      el.style.setProperty("visibility", "hidden", "important");
      el.style.setProperty("pointer-events", "none", "important");
      if (vid && !vid.paused) {
        try { vid.pause(); } catch {}
      }
      hiddenCount++;
    }

    if (hiddenCount > 0) queueReport(hiddenCount, "cosmetic");
  }

  function initialScanOnce() {
    if (!active || !features.collapseEmptySlots) return;
    const found = document.querySelectorAll(AD_NODE_SELECTOR);
    let newlyHidden = 0;
    for (const el of found) {
      if (el.hasAttribute("data-aegis-seen")) continue;
      el.setAttribute("data-aegis-seen", "1");
      newlyHidden++;
      collapseSafeParent(el);
    }
    if (newlyHidden > 0) queueReport(newlyHidden, "cosmetic");
    dismissAntiAdblockModal();
    scanFloatingVideoSliders();
    // Catch delayed floating video sliders & modals cleanly
    setTimeout(() => {
      dismissAntiAdblockModal();
      scanFloatingVideoSliders();
    }, 900);
    setTimeout(scanFloatingVideoSliders, 3000);
  }

  function init() {
    chrome.runtime.sendMessage({ type: "aegis_get_cosmetic_config", host: HOST }, (res) => {
      if (chrome.runtime.lastError || !res?.ok) return;
      active = !!res.active;
      if (res.features) features = { ...features, ...res.features };

      if (!active) {
        removeCustomStyle();
        stopObserver();
        stopYouTubeSkipFallback();
        return;
      }

      if (features.cosmeticFiltering) {
        injectCustomStyle(res.selectors || []);
      } else {
        removeCustomStyle();
      }

      const startDynamic = () => {
        initialScanOnce();
        startObserver();
        startYouTubeSkipFallback();
      };
      if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", startDynamic, { once: true });
      } else {
        startDynamic();
      }
    });
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === "aegis_config_updated") {
      init();
    } else if (msg?.type === "aegis_apply_instant_selector" && msg.selector) {
      injectCustomStyle([msg.selector]);
      init();
    }
  });

  init();
})();
