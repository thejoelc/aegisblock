/**
 * AegisBlock — Manifest V3 Background Service Worker (v1.1)
 * Upgrades:
 *  - Grouped DNR rule sync + getAvailableStaticRuleCount() quota reporting
 *  - Zero-CLS static CSS registration via chrome.scripting.registerContentScripts
 *  - Isolated YouTube MAIN-world pruner registration (disabled on sensitive/whitelisted)
 *  - Temporary 5-minute per-tab pause via session DNR rules + auto-expiry alarm
 *  - Layer-by-layer site diagnostics overrides ("Esta web no funciona")
 *  - Clean URL copier context menu & helper
 *  - Strict sender validation on all runtime messages
 */

import { normalizeDomain, isValidCssSelector, parseFilterListText } from "../shared/filter-parser.js";
import { isSensitiveDomain, cleanTrackingUrl, SENSITIVE_DOMAINS } from "../shared/sensitive-domains.js";

const STATIC_RULESETS = [
  "ads_ruleset",
  "trackers_ruleset",
  "malware_ruleset",
  "annoyances_ruleset",
  "social_ruleset",
  "url_cleaner_ruleset",
  "compiled_easylist_ruleset",
  "compiled_es_ruleset",
  "compiled_privacy_ruleset",
  "compiled_nocoin_ruleset"
];

const ID_RANGES = {
  SENSITIVE_ALLOW_ID: 900,
  WHITELIST_START: 1,
  WHITELIST_END: 499,
  CUSTOM_BLOCK_START: 1000,
  CUSTOM_BLOCK_END: 1999,
  CUSTOM_ALLOW_START: 2000,
  CUSTOM_ALLOW_END: 2999,
  LISTS_START: 3000,
  LISTS_END: 24999
};

const CONTENT_SCRIPT_ALLOWED_MESSAGES = new Set([
  "aegis_get_cosmetic_config",
  "aegis_record_blocks",
  "aegis_add_cosmetic_rule"
]);

const UNSAFE_SELECTOR_RE = /([{};]|@import|url\s*\(|<\/style)/i;

function isSafeSelector(sel) {
  return isValidCssSelector(sel) && !UNSAFE_SELECTOR_RE.test(sel);
}

function isValidExcludePattern(dom) {
  const clean = normalizeDomain(dom);
  return clean && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(clean) ? `*://*.${clean}/*` : null;
}

function isExtensionPage(sender) {
  const base = chrome.runtime.getURL("");
  return !!(sender && sender.id === chrome.runtime.id && typeof sender.url === "string" && sender.url.startsWith(base));
}

async function getSpawnedMap() {
  try {
    if (chrome.storage?.session) {
      const data = await chrome.storage.session.get("aegisSpawnedTabs");
      return data.aegisSpawnedTabs && typeof data.aegisSpawnedTabs === "object" ? data.aegisSpawnedTabs : {};
    }
  } catch {
    // ignore
  }
  return Object.fromEntries(recentSpawnedTabs.entries());
}

async function saveSpawnedMap(mapObj) {
  const now = Date.now();
  const trimmed = {};
  for (const [k, v] of Object.entries(mapObj)) {
    if (v && now - v.createdAt < 10000) trimmed[k] = v;
  }
  try {
    if (chrome.storage?.session) {
      await chrome.storage.session.set({ aegisSpawnedTabs: trimmed });
    }
  } catch {
    // ignore
  }
  recentSpawnedTabs.clear();
  for (const [k, v] of Object.entries(trimmed)) recentSpawnedTabs.set(Number(k), v);
}

const SESSION_PAUSE_START = 50000;
const COSMETIC_SCRIPT_ID = "aegis_base_css";
const YT_PRUNER_SCRIPT_ID = "aegis_yt_pruner";
const ANTI_ADBLOCK_SCRIPT_ID = "aegis_anti_adblock";
const POPUNDER_SCRIPT_ID = "aegis_popunder_guard";
const TWITCH_SCRIPT_ID = "aegis_twitch_guard";

const POPUNDER_NAV_RE = /(^|\.)(mediabuying\d*\.com|popads\.net|popcash\.net|popmyads\.com|popunder\.net|propellerads\.com|propellerclick\.com|adsterra\.com|highperformanceformat\.com|profitabledisplaynetwork\.com|hilltopads\.net|clickadu\.com|monetag\.com|exoclick\.com|exosrv\.com|exdynsrv\.com|magsrv\.com|realsrv\.com|pemsrv\.com|oclasrv\.com|juicyads\.com|trafficjunky\.(net|com)|trafficstars\.com|traffichaus\.com|trafficfactory\.biz|tsyndicate\.com|adspyglass\.com|adtng\.com|adxpansion\.com|ero-advertising\.com|plugrush\.com|bidgear\.com|onclkds\.com|onclickalgo\.com|onclickprediction\.com|directrev\.com|adcash\.com|secrets\.ai|evadav\.com|pushground\.com|richads\.com|zeropark\.com)/i;
const POPUNDER_PATH_RE = /\/(lgod|popunder|pop_under|pop\.php|go\.php\?|click\.php\?|out\.php\?|clk\/|afu\.php)/i;
const CAM_AD_DOMAIN_RE = /(^|\.)(stripchat\.com|chaturbate\.com|bongacams\.com|cam4\.com|livejasmin\.com|camsoda\.com|myfreecams\.com|xlovecam\.com|jerkmate\.com|imlive\.com|flirt4free\.com|cams\.com)/i;
const AFFILIATE_QUERY_RE = /(?:[?&](?:p1=[^&]*&.*sourceId=|sourceId=\d+|zoneid=|creative_id=|subid=|aff_id=|click_id=|campaign_id=))/i;

// Track recently spawned tabs (tabId -> { sourceTabId, createdAt }) for multi-hop redirect detection
const recentSpawnedTabs = new Map();
const MAX_INSPECTOR_LOGS = 160;
const ESTIMATED_KB_PER_BLOCK = 48;
const ESTIMATED_MS_PER_BLOCK = 120;

const DEFAULT_SETTINGS = {
  enabled: true,
  rulesets: {
    ads_ruleset: true,
    trackers_ruleset: true,
    malware_ruleset: true,
    annoyances_ruleset: false, // OFF by default (lowers cookie/CMP false positives)
    social_ruleset: false,     // OFF by default (preserves widgets & embedded logins)
    url_cleaner_ruleset: true,
    compiled_easylist_ruleset: true,
    compiled_es_ruleset: true,
    compiled_privacy_ruleset: true,
    compiled_nocoin_ruleset: true
  },
  features: {
    cosmeticFiltering: true,
    collapseEmptySlots: true,
    youtubeHelper: true,
    twitchHelper: false, // OPT-IN, OFF by default (ToS risk warning)
    antiAdblock: true,
    popunderBlocker: true,
    sensitiveMode: true,
    showBadge: true,
    autoRefreshLists: true
  },
  whitelist: [],
  siteOverrides: {}, // { "domain.com": { disableCosmetic?: bool, disableScripts?: bool } }
  tempPauses: {},    // { [tabId]: { domain: string, expiresAt: number, ruleId: number } }
  customRules: [],
  cosmeticRules: [],
  filterLists: [],
  lastCompileReport: null,
  stats: {
    totalBlocked: 0,
    networkBlocked: 0,
    cosmeticBlocked: 0,
    videoAdsSkipped: 0,
    dailyHistory: {},
    domainCounts: {}
  },
  tabCounts: {},
  inspectorLog: []
};

let stateCache = null;
let saveTimer = null;
let syncPromise = Promise.resolve();

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function deepMergeDefaults(stored) {
  const base = structuredClone(DEFAULT_SETTINGS);
  if (!stored || typeof stored !== "object") return base;
  return {
    ...base,
    ...stored,
    rulesets: { ...base.rulesets, ...(stored.rulesets || {}) },
    features: { ...base.features, ...(stored.features || {}) },
    siteOverrides: stored.siteOverrides && typeof stored.siteOverrides === "object" ? stored.siteOverrides : {},
    tempPauses: stored.tempPauses && typeof stored.tempPauses === "object" ? stored.tempPauses : {},
    stats: {
      ...base.stats,
      ...(stored.stats || {}),
      dailyHistory: { ...(stored.stats?.dailyHistory || {}) },
      domainCounts: { ...(stored.stats?.domainCounts || {}) }
    },
    whitelist: Array.isArray(stored.whitelist) ? stored.whitelist : [],
    customRules: Array.isArray(stored.customRules) ? stored.customRules : [],
    cosmeticRules: Array.isArray(stored.cosmeticRules) ? stored.cosmeticRules : [],
    filterLists: Array.isArray(stored.filterLists) ? stored.filterLists : [],
    tabCounts: stored.tabCounts && typeof stored.tabCounts === "object" ? stored.tabCounts : {},
    inspectorLog: Array.isArray(stored.inspectorLog) ? stored.inspectorLog.slice(0, MAX_INSPECTOR_LOGS) : []
  };
}

async function loadState() {
  if (stateCache) return stateCache;
  const data = await chrome.storage.local.get("aegisState");
  stateCache = deepMergeDefaults(data.aegisState);
  return stateCache;
}

function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(async () => {
    saveTimer = null;
    if (!stateCache) return;
    trimHistory(stateCache);
    await chrome.storage.local.set({ aegisState: stateCache });
  }, 450);
}

async function saveNow() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (!stateCache) return;
  trimHistory(stateCache);
  await chrome.storage.local.set({ aegisState: stateCache });
}

function trimHistory(state) {
  const keys = Object.keys(state.stats.dailyHistory).sort();
  if (keys.length > 30) {
    for (const k of keys.slice(0, keys.length - 30)) {
      delete state.stats.dailyHistory[k];
    }
  }
  const domEntries = Object.entries(state.stats.domainCounts);
  if (domEntries.length > 250) {
    domEntries.sort((a, b) => b[1] - a[1]);
    state.stats.domainCounts = Object.fromEntries(domEntries.slice(0, 200));
  }
}

function domainMatchesList(host, list) {
  const cleanHost = normalizeDomain(host);
  if (!cleanHost) return false;
  for (const w of list) {
    const cleanW = normalizeDomain(w);
    if (!cleanW) continue;
    if (cleanHost === cleanW || cleanHost.endsWith(`.${cleanW}`)) return true;
  }
  return false;
}

function getSiteOverride(state, host) {
  const clean = normalizeDomain(host);
  if (!clean) return {};
  return state.siteOverrides[clean] || {};
}

function queueFullSync() {
  syncPromise = syncPromise.then(() => syncAll()).catch((err) => {
    console.warn("[AegisBlock] Sync error:", err);
  });
  return syncPromise;
}

async function syncStaticRulesets(state) {
  const enableIds = [];
  const disableIds = [];
  for (const id of STATIC_RULESETS) {
    if (state.enabled && state.rulesets[id]) enableIds.push(id);
    else disableIds.push(id);
  }
  await chrome.declarativeNetRequest.updateEnabledRulesets({
    enableRulesetIds: enableIds,
    disableRulesetIds: disableIds
  });
}

async function syncRegisteredContentScripts(state) {
  if (!chrome.scripting?.registerContentScripts) return;
  const toUnregister = [];
  try {
    const existing = await chrome.scripting.getRegisteredContentScripts();
    for (const s of existing) {
      if (
        s.id === COSMETIC_SCRIPT_ID ||
        s.id === YT_PRUNER_SCRIPT_ID ||
        s.id === ANTI_ADBLOCK_SCRIPT_ID ||
        s.id === POPUNDER_SCRIPT_ID ||
        s.id === TWITCH_SCRIPT_ID
      ) {
        toUnregister.push(s.id);
      }
    }
  } catch {
    // ignore
  }
  if (toUnregister.length > 0) {
    await chrome.scripting.unregisterContentScripts({ ids: toUnregister }).catch(() => {});
  }

  if (!state.enabled) return;

  function buildExcludedMatches(domains) {
    const out = new Set();
    for (const d of domains) {
      const pat = isValidExcludePattern(d);
      if (pat) out.add(pat);
    }
    return Array.from(out);
  }

  // 1. Register zero-CLS base cosmetic CSS (excluded on whitelist & cosmetic-disabled overrides)
  if (state.features.cosmeticFiltering) {
    const doms = [...state.whitelist];
    for (const [d, ov] of Object.entries(state.siteOverrides)) {
      if (ov?.disableCosmetic) doms.push(d);
    }
    if (state.features.sensitiveMode) doms.push(...SENSITIVE_DOMAINS);
    const excluded = buildExcludedMatches(doms);
    const spec = {
      id: COSMETIC_SCRIPT_ID,
      matches: ["http://*/*", "https://*/*"],
      css: ["content/cosmetic-base.css"],
      runAt: "document_start",
      allFrames: true
    };
    if (excluded.length > 0) spec.excludeMatches = excluded;
    await chrome.scripting.registerContentScripts([spec]).catch((err) => {
      console.warn("[AegisBlock] Base CSS registration error:", err);
    });
  }

  // 2. Register YouTube MAIN-world player response pruner ONLY when enabled & not excluded
  const ytOv = getSiteOverride(state, "youtube.com");
  const ytExcluded = domainMatchesList("youtube.com", state.whitelist) || !!ytOv.disableScripts;
  if (state.features.youtubeHelper && !ytExcluded) {
    await chrome.scripting.registerContentScripts([{
      id: YT_PRUNER_SCRIPT_ID,
      matches: ["*://*.youtube.com/*"],
      js: ["content/youtube-pruner.js"],
      runAt: "document_start",
      world: "MAIN",
      allFrames: false
    }]).catch((err) => {
      console.warn("[AegisBlock] YouTube pruner registration error:", err);
    });
  }

  // Shared exclusion list for MAIN-world scripts (whitelist + disableScripts + sensitiveMode + twitch.tv when using external userscripts)
  const mainScriptDoms = [...state.whitelist, "twitch.tv"];
  for (const [d, ov] of Object.entries(state.siteOverrides)) {
    if (ov?.disableScripts) mainScriptDoms.push(d);
  }
  if (state.features.sensitiveMode) mainScriptDoms.push(...SENSITIVE_DOMAINS);
  const mainExcluded = buildExcludedMatches(mainScriptDoms);

  // 3. Register minimal Anti-Anti-Adblock scriptlet
  if (state.features.antiAdblock) {
    const spec = {
      id: ANTI_ADBLOCK_SCRIPT_ID,
      matches: ["http://*/*", "https://*/*"],
      js: ["content/anti-adblock.js"],
      runAt: "document_start",
      world: "MAIN",
      allFrames: false
    };
    if (mainExcluded.length > 0) spec.excludeMatches = mainExcluded;
    await chrome.scripting.registerContentScripts([spec]).catch((err) => {
      console.warn("[AegisBlock] Anti-adblock scriptlet registration error:", err);
    });
  }

  // 4. Register Popunder & Clickjacking Overlay Guard
  if (state.features.popunderBlocker) {
    const spec = {
      id: POPUNDER_SCRIPT_ID,
      matches: ["http://*/*", "https://*/*"],
      js: ["content/popunder-guard.js"],
      runAt: "document_start",
      world: "MAIN",
      allFrames: true
    };
    if (mainExcluded.length > 0) spec.excludeMatches = mainExcluded;
    await chrome.scripting.registerContentScripts([spec]).catch((err) => {
      console.warn("[AegisBlock] Popunder guard registration error:", err);
    });
  }

  // 5. Register Twitch Experimental Ad Guard (OPT-IN only, OFF by default!)
  const twOv = getSiteOverride(state, "twitch.tv");
  const twExcluded = domainMatchesList("twitch.tv", state.whitelist) || !!twOv.disableScripts;
  if (state.features.twitchHelper && !twExcluded) {
    await chrome.scripting.registerContentScripts([{
      id: TWITCH_SCRIPT_ID,
      matches: ["*://*.twitch.tv/*"],
      js: ["content/twitch-guard.js"],
      runAt: "document_start",
      world: "MAIN",
      allFrames: false
    }]).catch((err) => {
      console.warn("[AegisBlock] Twitch guard registration error:", err);
    });
  }
}

async function syncAll() {
  const state = await loadState();
  await syncStaticRulesets(state);

  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  const removeRuleIds = existing.map((r) => r.id);
  const addRules = [];

  if (state.enabled) {
    // 0. Modo Sensible global DNR guard (overrides ALL 4,354 static rules on banks/OAuth/Cl@ve/Redsys/CAPTCHAs!)
    if (state.features.sensitiveMode) {
      addRules.push({
        id: ID_RANGES.SENSITIVE_ALLOW_ID,
        priority: 950,
        action: { type: "allowAllRequests" },
        condition: {
          requestDomains: SENSITIVE_DOMAINS,
          resourceTypes: ["main_frame", "sub_frame"]
        }
      });
    }

    // 1. Whitelist (grouped single rule!)
    const validWhitelist = Array.from(new Set(state.whitelist.map(normalizeDomain).filter(Boolean)));
    if (validWhitelist.length > 0) {
      addRules.push({
        id: ID_RANGES.WHITELIST_START,
        priority: 1000,
        action: { type: "allowAllRequests" },
        condition: {
          requestDomains: validWhitelist.slice(0, 400),
          resourceTypes: ["main_frame", "sub_frame"]
        }
      });
    }

    // 2. Custom rules (grouped automatically by parser!)
    let bId = ID_RANGES.CUSTOM_BLOCK_START;
    let aId = ID_RANGES.CUSTOM_ALLOW_START;
    const compiledCustom = parseFilterListText(state.customRules.join("\n"), 900, 0);
    for (const r of compiledCustom.dnrRules) {
      if (r.action.type === "allow") {
        if (aId > ID_RANGES.CUSTOM_ALLOW_END) continue;
        addRules.push({ ...r, id: aId++, priority: 500 });
      } else {
        if (bId > ID_RANGES.CUSTOM_BLOCK_END) continue;
        addRules.push({ ...r, id: bId++, priority: 100 });
      }
    }

    // 3. Subscribed / imported filter lists
    const maxDynamic = typeof chrome.declarativeNetRequest.MAX_NUMBER_OF_DYNAMIC_RULES === "number"
      ? chrome.declarativeNetRequest.MAX_NUMBER_OF_DYNAMIC_RULES
      : 5000;
    const budget = Math.max(0, Math.min(ID_RANGES.LISTS_END - ID_RANGES.LISTS_START, maxDynamic - addRules.length - 50));
    let lId = ID_RANGES.LISTS_START;
    let addedListRules = 0;

    for (const list of state.filterLists) {
      if (!list.enabled || !Array.isArray(list.dnrRules)) continue;
      for (const r of list.dnrRules) {
        if (addedListRules >= budget || lId > ID_RANGES.LISTS_END) break;
        addRules.push({
          ...r,
          id: lId++,
          priority: r.action.type === "allow" ? 50 : 10
        });
        addedListRules++;
      }
    }
  }

  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds,
    addRules
  });

  await syncRegisteredContentScripts(state);
  await syncTempPauseSessionRules(state);
  await refreshAllTabBadges();
}

async function syncTempPauseSessionRules(state) {
  const now = Date.now();
  const expiredTabIds = [];
  for (const [tabId, entry] of Object.entries(state.tempPauses)) {
    if (!entry || entry.expiresAt <= now) expiredTabIds.push(tabId);
  }
  for (const id of expiredTabIds) {
    delete state.tempPauses[id];
  }
  if (expiredTabIds.length > 0) scheduleSave();

  const existing = await chrome.declarativeNetRequest.getSessionRules();
  const removeRuleIds = existing.map((r) => r.id);
  const addRules = [];
  let rid = SESSION_PAUSE_START;

  for (const [tabIdStr, entry] of Object.entries(state.tempPauses)) {
    const tabId = Number(tabIdStr);
    if (!Number.isInteger(tabId) || tabId < 0) continue;
    addRules.push({
      id: rid++,
      priority: 1500,
      action: { type: "allowAllRequests" },
      condition: {
        tabIds: [tabId],
        resourceTypes: ["main_frame", "sub_frame"]
      }
    });
  }

  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds,
    addRules
  });
}

function getActiveTempPause(state, tabId) {
  if (tabId == null || tabId < 0) return null;
  const entry = state.tempPauses[tabId];
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    delete state.tempPauses[tabId];
    syncTempPauseSessionRules(state).catch(() => {});
    scheduleSave();
    return null;
  }
  return entry;
}

function formatBadgeCount(n) {
  if (!n || n <= 0) return "";
  if (n < 1000) return String(n);
  if (n < 10000) return `${(n / 1000).toFixed(1)}k`;
  return "9k+";
}

async function updateTabBadge(tabId, urlHint) {
  const state = await loadState();
  if (tabId == null || tabId < 0) return;

  try {
    let url = urlHint || "";
    if (!url) {
      const tab = await chrome.tabs.get(tabId);
      url = tab?.url || "";
    }
    const host = normalizeDomain(url);
    const whitelisted = host && domainMatchesList(host, state.whitelist);
    const tempPause = getActiveTempPause(state, tabId);
    const sensitive = state.features.sensitiveMode && host && isSensitiveDomain(host);

    if (!state.enabled) {
      await chrome.action.setBadgeText({ tabId, text: "OFF" });
      await chrome.action.setBadgeBackgroundColor({ tabId, color: "#475569" });
      return;
    }
    if (tempPause) {
      await chrome.action.setBadgeText({ tabId, text: "5m" });
      await chrome.action.setBadgeBackgroundColor({ tabId, color: "#D97706" });
      return;
    }
    if (whitelisted) {
      await chrome.action.setBadgeText({ tabId, text: "||" });
      await chrome.action.setBadgeBackgroundColor({ tabId, color: "#64748B" });
      return;
    }
    if (sensitive) {
      await chrome.action.setBadgeText({ tabId, text: "SEG" });
      await chrome.action.setBadgeBackgroundColor({ tabId, color: "#10B981" });
      return;
    }
    if (!state.features.showBadge) {
      await chrome.action.setBadgeText({ tabId, text: "" });
      return;
    }

    const count = state.tabCounts[tabId] || 0;
    await chrome.action.setBadgeText({ tabId, text: formatBadgeCount(count) });
    await chrome.action.setBadgeBackgroundColor({ tabId, color: "#0EA5E9" });
  } catch {
    // Tab closed
  }
}

async function refreshAllTabBadges() {
  try {
    const tabs = await chrome.tabs.query({});
    await Promise.all(tabs.map((t) => updateTabBadge(t.id, t.url)));
  } catch {
    // ignore
  }
}

function incrementBlockStats(state, { tabId, domain, pageDomain, type, ruleset, action, source, count = 1 }) {
  const day = todayKey();
  state.stats.totalBlocked += count;
  if (source === "network") state.stats.networkBlocked += count;
  else if (source === "video") state.stats.videoAdsSkipped += count;
  else state.stats.cosmeticBlocked += count;

  state.stats.dailyHistory[day] = (state.stats.dailyHistory[day] || 0) + count;
  const statDomain = normalizeDomain(domain) || normalizeDomain(pageDomain) || "";
  if (statDomain) {
    state.stats.domainCounts[statDomain] = (state.stats.domainCounts[statDomain] || 0) + count;
  }
  if (tabId != null && tabId >= 0) {
    state.tabCounts[tabId] = (state.tabCounts[tabId] || 0) + count;
  }

  if (source === "network" || source === "video") {
    state.inspectorLog.unshift({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      ts: Date.now(),
      tabId: tabId ?? -1,
      domain: statDomain || "desconocido",
      pageDomain: normalizeDomain(pageDomain) || "",
      type: type || "other",
      ruleset: ruleset || "custom",
      action: action || "block",
      source
    });
    if (state.inspectorLog.length > MAX_INSPECTOR_LOGS) {
      state.inspectorLog.length = MAX_INSPECTOR_LOGS;
    }
  }
  scheduleSave();
}

function setupContextMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: "aegis_pick_element",
      title: "AegisBlock: Bloquear un elemento en esta página",
      contexts: ["page", "image", "frame", "video", "audio", "link"]
    });
    chrome.contextMenus.create({
      id: "aegis_copy_clean_url",
      title: "AegisBlock: Copiar enlace limpio (sin rastreadores)",
      contexts: ["link", "page"]
    });
    chrome.contextMenus.create({
      id: "aegis_toggle_site",
      title: "AegisBlock: Pausar / Reanudar en este sitio",
      contexts: ["page"]
    });
  });
}

async function launchPickerOnTab(tabId) {
  if (tabId == null || tabId < 0) return { ok: false, error: "Pestaña inválida" };
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["content/picker.js"]
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err?.message || "No se puede iniciar el selector en esta página" };
  }
}

async function fetchAndCompileRemoteList(url) {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status} al descargar la lista`);
  const text = await res.text();
  return parseFilterListText(text, 1500, 350);
}

// Lifecycle
chrome.runtime.onInstalled.addListener(async () => {
  await loadState();
  await saveNow();
  setupContextMenus();
  await queueFullSync();
  chrome.alarms.create("aegis_refresh_lists", { periodInMinutes: 60 * 24 });
  chrome.alarms.create("aegis_expire_pauses", { periodInMinutes: 1 });
});

chrome.runtime.onStartup.addListener(async () => {
  await loadState();
  setupContextMenus();
  await queueFullSync();
  chrome.alarms.create("aegis_expire_pauses", { periodInMinutes: 1 });
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  const state = await loadState();
  if (changeInfo.status === "loading" && changeInfo.url) {
    state.tabCounts[tabId] = 0;
    scheduleSave();
  }
  if (changeInfo.status === "complete" || changeInfo.url) {
    await updateTabBadge(tabId, changeInfo.url || tab?.url);
  }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const state = await loadState();
  let dirty = false;
  if (tabId in state.tabCounts) {
    delete state.tabCounts[tabId];
    dirty = true;
  }
  if (tabId in state.tempPauses) {
    delete state.tempPauses[tabId];
    await syncTempPauseSessionRules(state);
    dirty = true;
  }
  if (dirty) scheduleSave();
});

// Multi-hop popunder navigation guard (tracks spawned tabs & closes chained ad redirects)
async function evaluatePopunderHop(tabId, url, sourceTabId) {
  const state = await loadState();
  if (!state.enabled || !state.features.popunderBlocker) return;
  if (sourceTabId != null && getActiveTempPause(state, sourceTabId)) return;

  const targetDomain = normalizeDomain(url || "");
  if (!targetDomain || isSensitiveDomain(targetDomain)) return;

  let sourceDomain = "";
  if (sourceTabId != null && sourceTabId >= 0) {
    try {
      const src = await chrome.tabs.get(sourceTabId);
      sourceDomain = normalizeDomain(src?.url || "");
    } catch {
      // ignore
    }
  }
  const isCrossSiteSpawn = sourceDomain && targetDomain !== sourceDomain && !targetDomain.endsWith(`.${sourceDomain}`);

  let isMatch = POPUNDER_NAV_RE.test(targetDomain);
  if (!isMatch) {
    try {
      const parsed = new URL(url);
      const pathAndQuery = parsed.pathname + parsed.search;
      if (POPUNDER_PATH_RE.test(pathAndQuery)) isMatch = true;
      else if (isCrossSiteSpawn && CAM_AD_DOMAIN_RE.test(targetDomain)) isMatch = true;
      else if (isCrossSiteSpawn && AFFILIATE_QUERY_RE.test(parsed.search)) isMatch = true;
    } catch {
      // ignore
    }
  }
  // Extra heuristic: standalone popup window spawned cross-site with affiliate query params
  if (!isMatch && isCrossSiteSpawn) {
    try {
      const spawnedTab = await chrome.tabs.get(tabId);
      const win = await chrome.windows.get(spawnedTab.windowId);
      if (win?.type === "popup" && CAM_AD_DOMAIN_RE.test(targetDomain)) isMatch = true;
    } catch {
      // ignore
    }
  }
  if (!isMatch) return;

  recentSpawnedTabs.delete(tabId);
  try {
    await chrome.tabs.remove(tabId);
    incrementBlockStats(state, {
      tabId: sourceTabId ?? -1,
      domain: targetDomain,
      pageDomain: sourceDomain,
      type: "popunder",
      ruleset: "popunder_guard",
      action: "block",
      source: "network",
      count: 1
    });
    if (sourceTabId != null && sourceTabId >= 0) updateTabBadge(sourceTabId);
  } catch {
    // Tab already closed
  }
}

if (chrome.webNavigation?.onCreatedNavigationTarget) {
  chrome.webNavigation.onCreatedNavigationTarget.addListener(async (details) => {
    const map = await getSpawnedMap();
    map[details.tabId] = { sourceTabId: details.sourceTabId, createdAt: Date.now() };
    await saveSpawnedMap(map);
    await evaluatePopunderHop(details.tabId, details.url, details.sourceTabId);
  });
}

if (chrome.webNavigation?.onBeforeRedirect) {
  chrome.webNavigation.onBeforeRedirect.addListener(async (details) => {
    if (details.frameId !== 0) return;
    const map = await getSpawnedMap();
    const spawned = map[details.tabId];
    if (!spawned || Date.now() - spawned.createdAt > 8000) return;
    await evaluatePopunderHop(details.tabId, details.redirectUrl, spawned.sourceTabId);
  });
}

if (chrome.webNavigation?.onCommitted) {
  chrome.webNavigation.onCommitted.addListener(async (details) => {
    if (details.frameId !== 0) return;
    const map = await getSpawnedMap();
    const spawned = map[details.tabId];
    if (!spawned || Date.now() - spawned.createdAt > 8000) return;
    await evaluatePopunderHop(details.tabId, details.url, spawned.sourceTabId);
  });
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!tab?.id) return;
  if (info.menuItemId === "aegis_pick_element") {
    await launchPickerOnTab(tab.id);
  } else if (info.menuItemId === "aegis_copy_clean_url") {
    const raw = info.linkUrl || info.pageUrl || tab.url || "";
    const cleaned = cleanTrackingUrl(raw);
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        args: [cleaned.cleanUrl, cleaned.removed.length],
        func: (text, count) => {
          navigator.clipboard?.writeText(text).catch(() => {});
          const toast = document.createElement("div");
          toast.textContent = count > 0
            ? `AegisBlock: Enlace limpio copiado (${count} parámetro${count === 1 ? "" : "s"} eliminado${count === 1 ? "" : "s"})`
            : "AegisBlock: Enlace copiado (ya estaba limpio)";
          toast.style.cssText = "position:fixed;bottom:20px;right:20px;z-index:2147483647;background:#0f172a;color:#6ee7b7;border:1px solid #10b981;padding:10px 14px;border-radius:10px;font:600 12px/1.3 -apple-system,Segoe UI,sans-serif;box-shadow:0 12px 30px rgba(0,0,0,.45);";
          document.documentElement.appendChild(toast);
          setTimeout(() => toast.remove(), 2200);
        }
      });
    } catch {
      // Ignore restricted tabs
    }
  } else if (info.menuItemId === "aegis_toggle_site") {
    const dom = normalizeDomain(tab.url || "");
    if (!dom) return;
    const state = await loadState();
    const idx = state.whitelist.indexOf(dom);
    if (idx === -1) state.whitelist.push(dom);
    else state.whitelist.splice(idx, 1);
    await saveNow();
    await queueFullSync();
    chrome.tabs.sendMessage(tab.id, { type: "aegis_config_updated" }).catch(() => {});
  }
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  const state = await loadState();
  if (alarm.name === "aegis_expire_pauses") {
    const before = Object.keys(state.tempPauses).length;
    await syncTempPauseSessionRules(state);
    if (Object.keys(state.tempPauses).length !== before) {
      await refreshAllTabBadges();
    }
    return;
  }

  if (alarm.name === "aegis_refresh_lists" && state.features.autoRefreshLists) {
    let changed = false;
    for (const list of state.filterLists) {
      if (!list.url || !list.enabled) continue;
      try {
        const compiled = await fetchAndCompileRemoteList(list.url);
        list.dnrRules = compiled.dnrRules;
        list.cosmeticRules = compiled.cosmeticRules;
        list.dnrCount = compiled.stats.compiledDnr;
        list.cosmeticCount = compiled.stats.compiledCosmetic;
        list.updatedAt = Date.now();
        list.lastError = "";
        changed = true;
      } catch (err) {
        list.lastError = err?.message || "Error al actualizar";
        changed = true;
      }
    }
    if (changed) {
      await saveNow();
      await queueFullSync();
    }
  }
});

// Live DNR match tracking (unpacked Developer Mode; strip permission before Web Store publish)
if (chrome.declarativeNetRequest?.onRuleMatchedDebug) {
  chrome.declarativeNetRequest.onRuleMatchedDebug.addListener(async (info) => {
    const state = await loadState();
    if (!state.enabled) return;

    const req = info.request || {};
    const rule = info.rule || {};
    const tabId = req.tabId;
    const reqDomain = normalizeDomain(req.url || "");
    const pageDomain = normalizeDomain(req.initiator || "");

    if (rule.ruleId >= SESSION_PAUSE_START) return;
    if (rule.rulesetId === "_dynamic" && rule.ruleId >= ID_RANGES.WHITELIST_START && rule.ruleId <= ID_RANGES.WHITELIST_END) return;
    if (rule.rulesetId === "_dynamic" && rule.ruleId >= ID_RANGES.CUSTOM_ALLOW_START && rule.ruleId <= ID_RANGES.CUSTOM_ALLOW_END) return;

    incrementBlockStats(state, {
      tabId,
      domain: reqDomain,
      pageDomain,
      type: req.type,
      ruleset: rule.rulesetId || "unknown",
      action: rule.rulesetId === "url_cleaner_ruleset" ? "redirect" : "block",
      source: "network",
      count: 1
    });

    if (tabId >= 0) updateTabBadge(tabId);
  });
}

function buildPublicSummary(state, activeTab) {
  const url = activeTab?.url || "";
  const host = normalizeDomain(url);
  const tabId = activeTab?.id;
  const tabBlocked = tabId != null ? (state.tabCounts[tabId] || 0) : 0;
  const whitelisted = host ? domainMatchesList(host, state.whitelist) : false;
  const sensitive = !!(state.features.sensitiveMode && host && isSensitiveDomain(host));
  const tempPause = getActiveTempPause(state, tabId);
  const siteOverride = getSiteOverride(state, host);
  const cleanInfo = /^https?:\/\//i.test(url) ? cleanTrackingUrl(url) : { cleanUrl: url, removed: [], changed: false };

  const history14 = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    history14.push({
      date: key,
      label: `${d.getDate()}/${d.getMonth() + 1}`,
      count: state.stats.dailyHistory[key] || 0
    });
  }

  const topDomains = Object.entries(state.stats.domainCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([domain, count]) => ({ domain, count }));

  return {
    enabled: state.enabled,
    rulesets: state.rulesets,
    features: state.features,
    whitelist: state.whitelist,
    customRules: state.customRules,
    cosmeticRules: state.cosmeticRules,
    lastCompileReport: state.lastCompileReport,
    filterLists: state.filterLists.map((l) => ({
      id: l.id,
      name: l.name,
      url: l.url || "",
      enabled: !!l.enabled,
      updatedAt: l.updatedAt || 0,
      dnrCount: l.dnrCount || 0,
      cosmeticCount: l.cosmeticCount || 0,
      lastError: l.lastError || ""
    })),
    stats: {
      totalBlocked: state.stats.totalBlocked,
      networkBlocked: state.stats.networkBlocked,
      cosmeticBlocked: state.stats.cosmeticBlocked,
      videoAdsSkipped: state.stats.videoAdsSkipped,
      dataSavedBytes: state.stats.totalBlocked * ESTIMATED_KB_PER_BLOCK * 1024,
      timeSavedMs: state.stats.totalBlocked * ESTIMATED_MS_PER_BLOCK,
      history14,
      topDomains
    },
    activeTab: {
      id: tabId ?? null,
      url,
      domain: host,
      blocked: tabBlocked,
      whitelisted,
      sensitive,
      tempPauseExpiresAt: tempPause?.expiresAt || 0,
      siteOverride,
      cleanUrl: cleanInfo,
      isWebPage: /^https?:\/\//i.test(url)
    }
  };
}

function getCosmeticSelectorsForHost(state, host, tabId) {
  const cleanHost = normalizeDomain(host);
  const ov = getSiteOverride(state, cleanHost);
  const tempPause = getActiveTempPause(state, tabId);
  const sensitive = !!(state.features.sensitiveMode && cleanHost && isSensitiveDomain(cleanHost));

  if (
    !state.enabled ||
    tempPause ||
    sensitive ||
    !state.features.cosmeticFiltering ||
    ov.disableCosmetic ||
    (cleanHost && domainMatchesList(cleanHost, state.whitelist))
  ) {
    return {
      active: false,
      sensitive,
      selectors: [],
      features: {
        ...state.features,
        youtubeHelper: state.features.youtubeHelper && !ov.disableScripts && !sensitive
      }
    };
  }

  const selectors = [];
  for (const r of state.cosmeticRules) {
    if (!r?.selector) continue;
    if (r.domain === "*" || (cleanHost && (cleanHost === r.domain || cleanHost.endsWith(`.${r.domain}`)))) {
      selectors.push(r.selector);
    }
  }
  for (const list of state.filterLists) {
    if (!list.enabled || !Array.isArray(list.cosmeticRules)) continue;
    for (const r of list.cosmeticRules) {
      if (!r?.selector || !Array.isArray(r.domains)) continue;
      if (r.domains.includes("*") || r.domains.some((d) => cleanHost === d || cleanHost.endsWith(`.${d}`))) {
        selectors.push(r.selector);
      }
    }
  }

  return {
    active: true,
    sensitive: false,
    selectors: Array.from(new Set(selectors)),
    features: {
      ...state.features,
      youtubeHelper: state.features.youtubeHelper && !ov.disableScripts
    }
  };
}

// Message handler with strict sender & privilege separation
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!sender || sender.id !== chrome.runtime.id) {
    sendResponse({ ok: false, error: "Origen no autorizado" });
    return false;
  }
  const msgType = msg?.type;
  if (!isExtensionPage(sender) && !CONTENT_SCRIPT_ALLOWED_MESSAGES.has(msgType)) {
    sendResponse({ ok: false, error: "Acción privilegiada no permitida desde contenido web" });
    return false;
  }

  (async () => {
    const state = await loadState();

    switch (msg?.type) {
      case "aegis_get_state": {
        const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
        sendResponse({ ok: true, state: buildPublicSummary(state, tabs[0]) });
        return;
      }

      case "aegis_get_cosmetic_config": {
        const host = msg.host || normalizeDomain(sender.tab?.url || "");
        sendResponse({ ok: true, ...getCosmeticSelectorsForHost(state, host, sender.tab?.id) });
        return;
      }

      case "aegis_record_blocks": {
        const count = Math.max(1, Math.min(200, Number(msg.count) || 1));
        const tabId = sender.tab?.id;
        const pageDomain = normalizeDomain(msg.pageDomain || sender.tab?.url || "");
        incrementBlockStats(state, {
          tabId,
          domain: msg.domain || pageDomain,
          pageDomain,
          type: msg.source === "video" ? "video_ad" : "cosmetic",
          ruleset: msg.source === "video" ? "video_helper" : "cosmetic_engine",
          action: msg.source === "video" ? "skip" : "hide",
          source: msg.source === "video" ? "video" : "cosmetic",
          count
        });
        if (tabId >= 0) updateTabBadge(tabId, sender.tab?.url);
        sendResponse({ ok: true });
        return;
      }

      case "aegis_set_enabled": {
        state.enabled = !!msg.enabled;
        await saveNow();
        await queueFullSync();
        sendResponse({ ok: true, enabled: state.enabled });
        return;
      }

      case "aegis_toggle_ruleset": {
        const id = msg.rulesetId;
        if (STATIC_RULESETS.includes(id)) {
          state.rulesets[id] = !!msg.enabled;
          await saveNow();
          await queueFullSync();
        }
        sendResponse({ ok: true });
        return;
      }

      case "aegis_set_feature": {
        if (msg.key && msg.key in state.features) {
          state.features[msg.key] = !!msg.value;
          await saveNow();
          await queueFullSync();
        }
        sendResponse({ ok: true });
        return;
      }

      case "aegis_set_site_override": {
        const dom = normalizeDomain(msg.domain);
        if (!dom) {
          sendResponse({ ok: false, error: "Dominio inválido" });
          return;
        }
        const cur = state.siteOverrides[dom] || {};
        if (typeof msg.disableCosmetic === "boolean") cur.disableCosmetic = msg.disableCosmetic;
        if (typeof msg.disableScripts === "boolean") cur.disableScripts = msg.disableScripts;
        if (!cur.disableCosmetic && !cur.disableScripts) delete state.siteOverrides[dom];
        else state.siteOverrides[dom] = cur;
        await saveNow();
        await queueFullSync();
        sendResponse({ ok: true, siteOverride: state.siteOverrides[dom] || {} });
        return;
      }

      case "aegis_temp_pause_tab": {
        const tabId = Number(msg.tabId);
        const minutes = Math.max(1, Math.min(60, Number(msg.minutes) || 5));
        if (!Number.isInteger(tabId) || tabId < 0) {
          sendResponse({ ok: false, error: "Pestaña inválida" });
          return;
        }
        if (msg.cancel) {
          delete state.tempPauses[tabId];
        } else {
          state.tempPauses[tabId] = {
            domain: normalizeDomain(msg.domain || ""),
            expiresAt: Date.now() + minutes * 60 * 1000
          };
        }
        await saveNow();
        await syncTempPauseSessionRules(state);
        await updateTabBadge(tabId);
        sendResponse({ ok: true, expiresAt: state.tempPauses[tabId]?.expiresAt || 0 });
        return;
      }

      case "aegis_toggle_whitelist": {
        const dom = normalizeDomain(msg.domain);
        if (!dom) {
          sendResponse({ ok: false, error: "Dominio inválido" });
          return;
        }
        const idx = state.whitelist.indexOf(dom);
        let whitelisted = false;
        if (msg.force === true && idx === -1) {
          state.whitelist.push(dom);
          whitelisted = true;
        } else if (msg.force === false && idx !== -1) {
          state.whitelist.splice(idx, 1);
          whitelisted = false;
        } else if (idx === -1) {
          state.whitelist.push(dom);
          whitelisted = true;
        } else {
          state.whitelist.splice(idx, 1);
          whitelisted = false;
        }
        state.whitelist.sort();
        await saveNow();
        await queueFullSync();
        sendResponse({ ok: true, domain: dom, whitelisted });
        return;
      }

      case "aegis_add_custom_rule": {
        const rule = String(msg.rule || "").trim();
        if (!rule) {
          sendResponse({ ok: false, error: "La regla está vacía" });
          return;
        }
        const parsed = parseFilterListText(rule, 10, 10);
        if (parsed.stats.compiledDnr === 0 && parsed.stats.compiledCosmetic === 0) {
          const reason = Object.keys(parsed.stats.unsupportedReasons || {})[0] || "sintaxis no compatible";
          sendResponse({ ok: false, error: `No compatible (${reason}). Usa ej: ||ads.ejemplo.com^, @@||seguro.com^ o dominio.com##.banner` });
          return;
        }
        if (parsed.stats.compiledCosmetic > 0 && parsed.stats.compiledDnr === 0) {
          for (const c of parsed.cosmeticRules) {
            for (const d of c.domains) {
              state.cosmeticRules.push({
                id: `c-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                domain: d,
                selector: c.selector,
                createdAt: Date.now()
              });
            }
          }
        } else if (!state.customRules.includes(rule)) {
          state.customRules.unshift(rule);
        }
        await saveNow();
        await queueFullSync();
        sendResponse({ ok: true });
        return;
      }

      case "aegis_remove_custom_rule": {
        const rule = String(msg.rule || "");
        state.customRules = state.customRules.filter((r) => r !== rule);
        await saveNow();
        await queueFullSync();
        sendResponse({ ok: true });
        return;
      }

      case "aegis_add_cosmetic_rule": {
        const selector = String(msg.selector || "").trim();
        const rawDomain = String(msg.domain || "*").trim();
        const domain = rawDomain === "*" ? "*" : normalizeDomain(rawDomain);
        if (!domain) {
          sendResponse({ ok: false, error: "Dominio inválido" });
          return;
        }
        if (!isSafeSelector(selector)) {
          sendResponse({ ok: false, error: "Selector CSS inválido o inseguro" });
          return;
        }
        const exists = state.cosmeticRules.some((r) => r.domain === domain && r.selector === selector);
        if (!exists) {
          state.cosmeticRules.unshift({
            id: `c-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            domain,
            selector,
            createdAt: Date.now()
          });
          await saveNow();
        }
        sendResponse({ ok: true });
        return;
      }

      case "aegis_remove_cosmetic_rule": {
        state.cosmeticRules = state.cosmeticRules.filter((r) => r.id !== msg.id);
        await saveNow();
        sendResponse({ ok: true });
        return;
      }

      case "aegis_check_cosmetic_health": {
        const results = state.cosmeticRules.map((r) => {
          let validSyntax = isValidCssSelector(r.selector);
          return {
            id: r.id,
            domain: r.domain,
            selector: r.selector,
            status: validSyntax ? "ok" : "invalid"
          };
        });
        sendResponse({ ok: true, results });
        return;
      }

      case "aegis_import_filter_list": {
        const name = String(msg.name || "Lista personalizada").trim().slice(0, 80);
        const url = String(msg.url || "").trim();
        const rawText = String(msg.rawText || "");
        let compiled;
        if (url) {
          if (!/^https?:\/\//i.test(url)) {
            sendResponse({ ok: false, error: "La URL debe comenzar con http:// o https://" });
            return;
          }
          compiled = await fetchAndCompileRemoteList(url);
        } else if (rawText.trim()) {
          compiled = parseFilterListText(rawText, 1500, 350);
        } else {
          sendResponse({ ok: false, error: "Introduce una URL o pega el texto de las reglas" });
          return;
        }

        const listObj = {
          id: `list-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name,
          url,
          enabled: true,
          updatedAt: Date.now(),
          dnrCount: compiled.stats.compiledDnr,
          cosmeticCount: compiled.stats.compiledCosmetic,
          dnrRules: compiled.dnrRules,
          cosmeticRules: compiled.cosmeticRules,
          lastError: ""
        };
        state.filterLists.unshift(listObj);
        state.lastCompileReport = {
          listName: name,
          at: Date.now(),
          ...compiled.stats
        };
        await saveNow();
        await queueFullSync();
        sendResponse({ ok: true, stats: compiled.stats });
        return;
      }

      case "aegis_toggle_filter_list": {
        const list = state.filterLists.find((l) => l.id === msg.id);
        if (list) {
          list.enabled = !!msg.enabled;
          await saveNow();
          await queueFullSync();
        }
        sendResponse({ ok: true });
        return;
      }

      case "aegis_delete_filter_list": {
        state.filterLists = state.filterLists.filter((l) => l.id !== msg.id);
        await saveNow();
        await queueFullSync();
        sendResponse({ ok: true });
        return;
      }

      case "aegis_refresh_filter_list": {
        const list = state.filterLists.find((l) => l.id === msg.id);
        if (!list || !list.url) {
          sendResponse({ ok: false, error: "Esta lista no tiene una URL remota" });
          return;
        }
        try {
          const compiled = await fetchAndCompileRemoteList(list.url);
          list.dnrRules = compiled.dnrRules;
          list.cosmeticRules = compiled.cosmeticRules;
          list.dnrCount = compiled.stats.compiledDnr;
          list.cosmeticCount = compiled.stats.compiledCosmetic;
          list.updatedAt = Date.now();
          list.lastError = "";
          state.lastCompileReport = { listName: list.name, at: Date.now(), ...compiled.stats };
          await saveNow();
          await queueFullSync();
          sendResponse({ ok: true, stats: compiled.stats });
        } catch (err) {
          list.lastError = err?.message || "Error al actualizar";
          await saveNow();
          sendResponse({ ok: false, error: list.lastError });
        }
        return;
      }

      case "aegis_get_inspector_log": {
        sendResponse({ ok: true, logs: state.inspectorLog });
        return;
      }

      case "aegis_clear_inspector_log": {
        state.inspectorLog = [];
        await saveNow();
        sendResponse({ ok: true });
        return;
      }

      case "aegis_reset_stats": {
        state.stats = structuredClone(DEFAULT_SETTINGS.stats);
        state.tabCounts = {};
        await saveNow();
        await refreshAllTabBadges();
        sendResponse({ ok: true });
        return;
      }

      case "aegis_launch_picker": {
        let tabId = msg.tabId;
        if (tabId == null) {
          const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
          tabId = tabs[0]?.id;
        }
        const res = await launchPickerOnTab(tabId);
        sendResponse(res);
        return;
      }

      case "aegis_export_config": {
        const payload = {
          app: "AegisBlock",
          version: "1.1.0",
          exportedAt: new Date().toISOString(),
          enabled: state.enabled,
          rulesets: state.rulesets,
          features: state.features,
          whitelist: state.whitelist,
          siteOverrides: state.siteOverrides,
          customRules: state.customRules,
          cosmeticRules: state.cosmeticRules,
          filterLists: state.filterLists.map((l) => ({
            id: l.id,
            name: l.name,
            url: l.url,
            enabled: l.enabled
          }))
        };
        sendResponse({ ok: true, config: payload });
        return;
      }

      case "aegis_import_config": {
        const cfg = msg.config;
        if (!cfg || typeof cfg !== "object" || cfg.app !== "AegisBlock") {
          sendResponse({ ok: false, error: "Archivo de respaldo inválido" });
          return;
        }
        if (typeof cfg.enabled === "boolean") state.enabled = cfg.enabled;
        if (cfg.rulesets && typeof cfg.rulesets === "object") {
          for (const id of STATIC_RULESETS) {
            if (typeof cfg.rulesets[id] === "boolean") state.rulesets[id] = cfg.rulesets[id];
          }
        }
        if (cfg.features && typeof cfg.features === "object") {
          for (const k of Object.keys(DEFAULT_SETTINGS.features)) {
            if (typeof cfg.features[k] === "boolean") state.features[k] = cfg.features[k];
          }
        }
        if (Array.isArray(cfg.whitelist)) {
          state.whitelist = Array.from(new Set(cfg.whitelist.slice(0, 1000).map(normalizeDomain).filter(Boolean))).sort();
        }
        if (cfg.siteOverrides && typeof cfg.siteOverrides === "object") {
          const cleanOv = {};
          for (const [k, v] of Object.entries(cfg.siteOverrides).slice(0, 500)) {
            const dom = normalizeDomain(k);
            if (!dom || !v || typeof v !== "object") continue;
            cleanOv[dom] = {
              disableCosmetic: !!v.disableCosmetic,
              disableScripts: !!v.disableScripts
            };
          }
          state.siteOverrides = cleanOv;
        }
        if (Array.isArray(cfg.customRules)) {
          state.customRules = cfg.customRules.slice(0, 1000).map((s) => String(s).trim().slice(0, 300)).filter(Boolean);
        }
        if (Array.isArray(cfg.cosmeticRules)) {
          state.cosmeticRules = cfg.cosmeticRules
            .slice(0, 1000)
            .filter((r) => r && typeof r.domain === "string" && isSafeSelector(r.selector))
            .map((r) => ({
              id: `c-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              domain: r.domain === "*" ? "*" : normalizeDomain(r.domain),
              selector: r.selector.trim(),
              createdAt: Number(r.createdAt) || Date.now()
            }))
            .filter((r) => r.domain);
        }
        await saveNow();
        await queueFullSync();
        sendResponse({ ok: true });
        return;
      }

      case "aegis_factory_reset": {
        stateCache = structuredClone(DEFAULT_SETTINGS);
        await saveNow();
        await queueFullSync();
        sendResponse({ ok: true });
        return;
      }

      case "aegis_get_rule_counts": {
        const dynamic = await chrome.declarativeNetRequest.getDynamicRules();
        const session = await chrome.declarativeNetRequest.getSessionRules();
        const enabledRulesets = await chrome.declarativeNetRequest.getEnabledRulesets();
        const maxDynamic = typeof chrome.declarativeNetRequest.MAX_NUMBER_OF_DYNAMIC_RULES === "number"
          ? chrome.declarativeNetRequest.MAX_NUMBER_OF_DYNAMIC_RULES
          : 5000;
        let availableStatic = null;
        if (typeof chrome.declarativeNetRequest.getAvailableStaticRuleCount === "function") {
          availableStatic = await chrome.declarativeNetRequest.getAvailableStaticRuleCount();
        }
        sendResponse({
          ok: true,
          dynamicCount: dynamic.length,
          sessionCount: session.length,
          maxDynamic,
          availableStatic,
          enabledRulesets
        });
        return;
      }

      default:
        sendResponse({ ok: false, error: "Mensaje desconocido" });
    }
  })().catch((err) => {
    console.warn("[AegisBlock] Message error:", err);
    sendResponse({ ok: false, error: err?.message || "Error interno" });
  });
  return true;
});
