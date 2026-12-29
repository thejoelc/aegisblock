/**
 * AegisBlock — Strict Filter List Parser (EasyList / AdGuard / Hosts -> Chrome MV3 DNR + Cosmetic)
 * Never silently widens a rule with unsupported modifiers to a broader block.
 */

const RESOURCE_TYPE_MAP = {
  script: "script",
  image: "image",
  img: "image",
  stylesheet: "stylesheet",
  css: "stylesheet",
  xmlhttprequest: "xmlhttprequest",
  xhr: "xmlhttprequest",
  subdocument: "sub_frame",
  font: "font",
  media: "media",
  object: "object",
  websocket: "websocket",
  ping: "ping",
  other: "other"
};

const DEFAULT_SUB_RESOURCES = [
  "sub_frame", "stylesheet", "script", "image", "font",
  "object", "xmlhttprequest", "ping", "media", "websocket", "other"
];

const VALID_DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i;

export function normalizeDomain(input) {
  if (!input || typeof input !== "string") return "";
  let s = input.trim().toLowerCase();
  if (!s) return "";
  try {
    if (s.includes("://")) {
      s = new URL(s).hostname;
    } else {
      s = s.split("/")[0].split("?")[0].split("#")[0];
    }
  } catch {
    s = s.replace(/^https?:\/\//, "").split("/")[0];
  }
  s = s.replace(/^www\./, "").replace(/:\d+$/, "").replace(/^\.+|\.+$/g, "");
  return VALID_DOMAIN_RE.test(s) ? s : "";
}

export function isValidCssSelector(selector) {
  if (!selector || typeof selector !== "string") return false;
  const trimmed = selector.trim();
  if (!trimmed || trimmed.length > 400) return false;
  if (/[{}]/.test(trimmed)) return false;
  return true;
}

/**
 * Parse a single ABP/EasyList/Hosts line strictly.
 * Returns { kind: 'dnr' | 'cosmetic' | 'ignore' | 'unsupported', reason?, ... }
 */
export function parseFilterLine(rawLine) {
  if (!rawLine || typeof rawLine !== "string") return { kind: "ignore" };
  const line = rawLine.trim();
  if (!line || line.startsWith("!") || line.startsWith("# ") || line.startsWith("[Adblock")) {
    return { kind: "ignore" };
  }
  if (line.startsWith("#") && !line.startsWith("##") && !line.startsWith("#@#") && !line.startsWith("#?#")) {
    return { kind: "ignore" };
  }

  // 1. Hosts file format: "0.0.0.0 domain.com" or "127.0.0.1 domain.com"
  const hostsMatch = line.match(/^(?:0\.0\.0\.0|127\.0\.0\.1)\s+([^\s#]+)/);
  if (hostsMatch) {
    const dom = normalizeDomain(hostsMatch[1]);
    if (!dom || dom === "localhost" || dom.endsWith(".local")) return { kind: "ignore" };
    return {
      kind: "dnr",
      isAllow: false,
      ruleType: "domain",
      domain: dom,
      resourceTypes: DEFAULT_SUB_RESOURCES,
      thirdParty: false,
      firstParty: false,
      initiatorDomains: null,
      excludedInitiatorDomains: null
    };
  }

  // 2. Unsupported procedural/scriptlet/exception cosmetic rules (never degrade!)
  if (line.includes("##+js(") || line.includes("#%#//scriptlet")) {
    return { kind: "unsupported", reason: "scriptlet_no_permitido_en_lista" };
  }
  if (line.includes("#@#")) {
    return { kind: "unsupported", reason: "excepcion_cosmetica_no_soportada" };
  }
  if (line.includes("#?#") || line.includes("#$#")) {
    return { kind: "unsupported", reason: "cosmetica_procedural_no_soportada" };
  }

  // 3. Cosmetic hiding rule: "domain1,domain2##.selector" or "##.selector"
  const cosmeticIdx = line.indexOf("##");
  if (cosmeticIdx !== -1) {
    const domainsPart = line.slice(0, cosmeticIdx).trim();
    const selector = line.slice(cosmeticIdx + 2).trim();
    if (!isValidCssSelector(selector)) {
      return { kind: "unsupported", reason: "selector_css_invalido" };
    }
    const domains = [];
    if (domainsPart) {
      for (const part of domainsPart.split(",")) {
        const p = part.trim();
        if (p.startsWith("~")) {
          return { kind: "unsupported", reason: "exclusion_dominio_cosmetica_no_soportada" };
        }
        const d = normalizeDomain(p);
        if (d) domains.push(d);
      }
      if (domains.length === 0) return { kind: "unsupported", reason: "dominio_cosmetico_invalido" };
    }
    return {
      kind: "cosmetic",
      domains: domains.length > 0 ? domains : ["*"],
      selector
    };
  }

  // 4. Network rule: optional "@@", pattern, optional "$modifiers"
  let body = line;
  let isAllow = false;
  if (body.startsWith("@@")) {
    isAllow = true;
    body = body.slice(2);
  }

  let optionsRaw = "";
  const dollarIdx = body.lastIndexOf("$");
  // Check if this is a regex rule like /foo$/ or /foo$/$script
  const isPureRegex = body.startsWith("/") && body.endsWith("/") && body.length > 2;
  if (isPureRegex) {
    return { kind: "unsupported", reason: "regex_no_soportada_en_importacion" };
  }
  if (dollarIdx === 0) {
    return { kind: "unsupported", reason: "regla_solo_modificadores" };
  }
  if (dollarIdx > 0) {
    const afterDollar = body.slice(dollarIdx + 1).trim();
    const beforeDollar = body.slice(0, dollarIdx).trim();
    // Distinguish regex ending with $/ from ABP $options
    if (beforeDollar.startsWith("/") && beforeDollar.endsWith("\\")) {
      return { kind: "unsupported", reason: "regex_no_soportada_en_importacion" };
    }
    optionsRaw = afterDollar;
    body = beforeDollar;
  }

  // Reject raw regex rules even after splitting $options (e.g. /^https?:\/\/.../$script)
  if ((body.startsWith("/") && body.endsWith("/") && body.length > 2) || body.startsWith("/^")) {
    return { kind: "unsupported", reason: "regex_no_soportada_en_importacion" };
  }

  let thirdParty = false;
  let firstParty = false;
  let resourceTypes = [];
  let initiatorDomains = [];
  let excludedInitiatorDomains = [];

  if (optionsRaw) {
    const opts = optionsRaw.split(",").map((o) => o.trim().toLowerCase()).filter(Boolean);
    for (const opt of opts) {
      if (opt === "third-party" || opt === "3p") {
        thirdParty = true;
      } else if (opt === "first-party" || opt === "1p" || opt === "~third-party" || opt === "~3p") {
        firstParty = true;
      } else if (opt === "important" || opt === "match-case") {
        // harmless metadata modifiers
      } else if (opt.startsWith("domain=")) {
        const list = opt.slice(7).split("|");
        for (const item of list) {
          if (item.startsWith("~")) {
            const d = normalizeDomain(item.slice(1));
            if (d) excludedInitiatorDomains.push(d);
            else return { kind: "unsupported", reason: "modificador_domain_invalido" };
          } else {
            const d = normalizeDomain(item);
            if (d) initiatorDomains.push(d);
            else return { kind: "unsupported", reason: "modificador_domain_invalido" };
          }
        }
      } else if (RESOURCE_TYPE_MAP[opt]) {
        resourceTypes.push(RESOURCE_TYPE_MAP[opt]);
      } else {
        // NEVER silently widen a rule when a modifier isn't supported!
        const modName = opt.split("=")[0].replace(/[^a-z0-9_~-]/g, "");
        return { kind: "unsupported", reason: `modificador_no_soportado:${modName || "desconocido"}` };
      }
    }
  }

  if (thirdParty && firstParty) {
    return { kind: "unsupported", reason: "modificadores_party_conflictivos" };
  }

  const finalTypes = resourceTypes.length > 0 ? Array.from(new Set(resourceTypes)) : DEFAULT_SUB_RESOURCES;

  // Domain anchor format: ||example.com^ or ||example.com
  const domainAnchor = body.match(/^\|\|([a-z0-9.-]+)\^?$/i);
  if (domainAnchor) {
    const dom = normalizeDomain(domainAnchor[1]);
    if (dom) {
      return {
        kind: "dnr",
        isAllow,
        ruleType: "domain",
        domain: dom,
        resourceTypes: finalTypes,
        thirdParty,
        firstParty,
        initiatorDomains: initiatorDomains.length ? initiatorDomains : null,
        excludedInitiatorDomains: excludedInitiatorDomains.length ? excludedInitiatorDomains : null
      };
    }
  }

  // Plain domain without syntax
  if (VALID_DOMAIN_RE.test(body)) {
    return {
      kind: "dnr",
      isAllow,
      ruleType: "domain",
      domain: body.toLowerCase(),
      resourceTypes: finalTypes,
      thirdParty,
      firstParty,
      initiatorDomains: initiatorDomains.length ? initiatorDomains : null,
      excludedInitiatorDomains: excludedInitiatorDomains.length ? excludedInitiatorDomains : null
    };
  }

  // URL filter rule (ASCII-only required by Chrome DNR, no unparsed '$', no mid-string '|')
  if (body.length >= 4 && body.length <= 200 && /^[\x20-\x7E]+$/.test(body)) {
    const trimmedPipes = body.replace(/^\|\|?/, "").replace(/\|$/, "");
    if (body.includes("$") || trimmedPipes.includes("|")) {
      return { kind: "unsupported", reason: "urlfilter_no_compatible_dnr" };
    }
    return {
      kind: "dnr",
      isAllow,
      ruleType: "urlFilter",
      urlFilter: body,
      resourceTypes: finalTypes,
      thirdParty,
      firstParty,
      initiatorDomains: initiatorDomains.length ? initiatorDomains : null,
      excludedInitiatorDomains: excludedInitiatorDomains.length ? excludedInitiatorDomains : null
    };
  }

  return { kind: "unsupported", reason: "sintaxis_no_reconocida" };
}

/**
 * Compile raw filter text into Chrome DNR rules (grouping compatible domains!) + cosmetic selectors.
 */
export function parseFilterListText(text, maxDnrRules = 1500, maxCosmeticRules = 350) {
  const lines = String(text || "").split(/\r?\n/);
  const groupedDomainBuckets = new Map();
  const urlRules = [];
  const cosmeticRules = [];
  const seenKeys = new Set();
  const unsupportedReasons = {};

  let ignored = 0;
  let unsupported = 0;
  let duplicates = 0;
  let truncated = false;

  for (const line of lines) {
    const parsed = parseFilterLine(line);
    if (parsed.kind === "ignore") {
      ignored++;
      continue;
    }
    if (parsed.kind === "unsupported") {
      unsupported++;
      const r = parsed.reason || "desconocido";
      unsupportedReasons[r] = (unsupportedReasons[r] || 0) + 1;
      continue;
    }

    if (parsed.kind === "dnr") {
      const party = parsed.thirdParty ? "3p" : parsed.firstParty ? "1p" : "any";
      const initKey = parsed.initiatorDomains ? parsed.initiatorDomains.slice().sort().join(",") : "";
      const exInitKey = parsed.excludedInitiatorDomains ? parsed.excludedInitiatorDomains.slice().sort().join(",") : "";
      const rtypeKey = parsed.resourceTypes.slice().sort().join(",");
      const key = `${parsed.isAllow ? "A" : "B"}|${parsed.ruleType}|${parsed.domain || parsed.urlFilter}|${party}|${rtypeKey}|${initKey}|${exInitKey}`;

      if (seenKeys.has(key)) {
        duplicates++;
        continue;
      }
      seenKeys.add(key);

      if (parsed.ruleType === "domain") {
        // Group pure domains by identical signature (massive MV3 performance & rule budget savings!)
        const bucketKey = `${parsed.isAllow ? "A" : "B"}|${party}|${rtypeKey}|${initKey}|${exInitKey}`;
        let bucket = groupedDomainBuckets.get(bucketKey);
        if (!bucket) {
          bucket = {
            isAllow: parsed.isAllow,
            party,
            resourceTypes: parsed.resourceTypes,
            initiatorDomains: parsed.initiatorDomains,
            excludedInitiatorDomains: parsed.excludedInitiatorDomains,
            domains: []
          };
          groupedDomainBuckets.set(bucketKey, bucket);
        }
        bucket.domains.push(parsed.domain);
      } else {
        if (urlRules.length >= maxDnrRules) {
          truncated = true;
          continue;
        }
        const condition = {
          urlFilter: parsed.urlFilter,
          resourceTypes: parsed.resourceTypes
        };
        if (parsed.thirdParty) condition.domainType = "thirdParty";
        if (parsed.firstParty) condition.domainType = "firstParty";
        if (parsed.initiatorDomains) condition.initiatorDomains = parsed.initiatorDomains;
        if (parsed.excludedInitiatorDomains) condition.excludedInitiatorDomains = parsed.excludedInitiatorDomains;

        urlRules.push({
          priority: parsed.isAllow ? 50 : 10,
          action: { type: parsed.isAllow ? "allow" : "block" },
          condition
        });
      }
    } else if (parsed.kind === "cosmetic") {
      if (cosmeticRules.length >= maxCosmeticRules) {
        truncated = true;
        continue;
      }
      const key = `C|${parsed.domains.join(",")}|${parsed.selector}`;
      if (seenKeys.has(key)) {
        duplicates++;
        continue;
      }
      seenKeys.add(key);
      cosmeticRules.push({
        domains: parsed.domains,
        selector: parsed.selector
      });
    }
  }

  // Convert grouped domain buckets into DNR rules (chunking max 2000 domains per rule)
  const dnrRules = [];
  let sourceDomainCount = 0;
  for (const bucket of groupedDomainBuckets.values()) {
    const uniqueDomains = Array.from(new Set(bucket.domains)).sort();
    sourceDomainCount += uniqueDomains.length;
    for (let i = 0; i < uniqueDomains.length; i += 2000) {
      if (dnrRules.length >= maxDnrRules) {
        truncated = true;
        break;
      }
      const condition = {
        requestDomains: uniqueDomains.slice(i, i + 2000),
        resourceTypes: bucket.resourceTypes
      };
      if (bucket.party === "3p") condition.domainType = "thirdParty";
      if (bucket.party === "1p") condition.domainType = "firstParty";
      if (bucket.initiatorDomains) condition.initiatorDomains = bucket.initiatorDomains;
      if (bucket.excludedInitiatorDomains) condition.excludedInitiatorDomains = bucket.excludedInitiatorDomains;

      dnrRules.push({
        priority: bucket.isAllow ? 50 : 10,
        action: { type: bucket.isAllow ? "allow" : "block" },
        condition
      });
    }
  }

  for (const ur of urlRules) {
    if (dnrRules.length >= maxDnrRules) {
      truncated = true;
      break;
    }
    dnrRules.push(ur);
  }

  return {
    dnrRules,
    cosmeticRules,
    stats: {
      totalLines: lines.length,
      compiledDnr: dnrRules.length,
      groupedDomains: sourceDomainCount,
      compiledCosmetic: cosmeticRules.length,
      duplicates,
      ignored,
      unsupported,
      unsupportedReasons,
      truncated
    }
  };
}
