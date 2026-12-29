/**
 * AegisBlock — Automated Verification Suite (Zero dependencies)
 * Usage: node tools/run-tests.mjs
 *
 * Verifies:
 *  1. manifest.json integrity, referenced files, and web_accessible_resources use_dynamic_url
 *  2. All 10 static DNR rulesets (unique IDs, valid resourceTypes, ASCII urlFilters, no '$' or mid-pipe '|')
 *  3. Priority hierarchy: static block (10) < stub redirect (20) < static @@ allow (50)
 *  4. Filter parser strictness (@@ exceptions, grouping, dedupe, never widens unsupported modifiers)
 *  5. Sensitive domains guard & safe URL cleaner (never strips OAuth/signed params)
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseFilterListText, normalizeDomain } from "../shared/filter-parser.js";
import { cleanTrackingUrl, isSensitiveDomain } from "../shared/sensitive-domains.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const VALID_RESOURCE_TYPES = new Set([
  "main_frame", "sub_frame", "stylesheet", "script", "image", "font",
  "object", "xmlhttprequest", "ping", "csp_report", "media", "websocket",
  "webtransport", "webbundle", "other"
]);
const VALID_ACTIONS = new Set(["block", "redirect", "allow", "upgradeScheme", "modifyHeaders", "allowAllRequests"]);

// 1. Validate manifest.json & referenced files
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf-8"));
assert.equal(manifest.manifest_version, 3, "manifest_version must be 3");

const refs = [
  ...Object.values(manifest.icons || {}),
  ...Object.values(manifest.action?.default_icon || {}),
  manifest.action?.default_popup,
  manifest.options_ui?.page,
  manifest.background?.service_worker,
  ...(manifest.content_scripts || []).flatMap((cs) => [...(cs.js || []), ...(cs.css || [])])
].filter(Boolean);

for (const rel of refs) {
  assert.ok(fs.existsSync(path.join(ROOT, rel)), `Missing file referenced in manifest: ${rel}`);
}

for (const war of manifest.web_accessible_resources || []) {
  assert.equal(war.use_dynamic_url, true, "web_accessible_resources must use use_dynamic_url: true");
  for (const rel of war.resources || []) {
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `Missing web_accessible_resource: ${rel}`);
  }
}

// 2. Validate all static DNR rulesets & priority hierarchy
let totalRules = 0;
let totalDomains = 0;
let totalUrlFilters = 0;
let totalAllows = 0;

for (const rs of manifest.declarative_net_request?.rule_resources || []) {
  const full = path.join(ROOT, rs.path);
  assert.ok(fs.existsSync(full), `Missing ruleset file: ${rs.path}`);
  const rules = JSON.parse(fs.readFileSync(full, "utf-8"));
  assert.ok(Array.isArray(rules), `${rs.path} must be an array`);

  const ids = new Set();
  for (const r of rules) {
    assert.ok(Number.isInteger(r.id) && r.id >= 1, `${rs.id}: invalid id ${r.id}`);
    assert.ok(!ids.has(r.id), `${rs.id}: duplicate id ${r.id}`);
    ids.add(r.id);

    const actionType = r.action?.type;
    assert.ok(VALID_ACTIONS.has(actionType), `${rs.id}#${r.id}: invalid action ${actionType}`);

    const cond = r.condition || {};
    for (const rt of cond.resourceTypes || []) {
      assert.ok(VALID_RESOURCE_TYPES.has(rt), `${rs.id}#${r.id}: invalid resourceType ${rt}`);
    }

    if (cond.urlFilter !== undefined) {
      assert.ok(/^[\x00-\x7F]*$/.test(cond.urlFilter), `${rs.id}#${r.id}: non-ASCII urlFilter`);
      const trimmed = cond.urlFilter.replace(/^\|\|?/, "").replace(/\|$/, "");
      assert.ok(!cond.urlFilter.includes("$") && !trimmed.includes("|"), `${rs.id}#${r.id}: malformed urlFilter ${cond.urlFilter}`);
      totalUrlFilters++;
    }
    if (Array.isArray(cond.requestDomains)) {
      totalDomains += cond.requestDomains.length;
    }

    // Priority hierarchy checks
    if (rs.id === "ads_ruleset" && actionType === "redirect") {
      assert.equal(r.priority, 20, `${rs.id}#${r.id}: stub redirect must be priority 20 (< allow 50, > block 10)`);
    }
    if (rs.id.startsWith("compiled_") && actionType === "allow") {
      assert.equal(r.priority, 50, `${rs.id}#${r.id}: @@ allow must be priority 50`);
      totalAllows++;
    }
    if (rs.id.startsWith("compiled_") && actionType === "block") {
      assert.equal(r.priority, 10, `${rs.id}#${r.id}: compiled block must be priority 10`);
    }
  }

  totalRules += rules.length;
  console.log(`[OK] ${rs.id}: ${rules.length} rules`);
}

// 3. Test strict filter parser
const parsed = parseFilterListText([
  "! comment",
  "||a.com^$third-party",
  "||b.com^$third-party",
  "||a.com^$third-party",
  "@@||safe.com^$script",
  "||c.com^$redirect=noopjs",
  "||d.com^$csp=script-src",
  "/^https?:\\/\\/regex\\.com$/$script",
  "example.com##+js(abort)",
  "example.com##.banner"
].join("\n"));

assert.equal(parsed.stats.groupedDomains, 3, "Expected 3 grouped domains (a, b, safe)");
assert.equal(parsed.stats.duplicates, 1, "Expected 1 duplicate");
assert.equal(parsed.stats.unsupported, 4, "Expected 4 strictly rejected unsupported rules");
assert.equal(parsed.stats.compiledCosmetic, 1, "Expected 1 cosmetic rule");
assert.ok(parsed.dnrRules.some((r) => r.action.type === "allow" && r.priority === 50), "Expected @@ allow rule at priority 50");
assert.equal(normalizeDomain("https://www.Example.COM/path?a=1"), "example.com");

// 4. Test safe URL cleaner & sensitive domains guard
const clean1 = cleanTrackingUrl("https://news.example.com/art?id=42&utm_source=x&fbclid=abc&X-Amz-Signature=keep&state=ok");
assert.equal(clean1.changed, true);
assert.equal(clean1.removed.length, 2);
assert.ok(clean1.cleanUrl.includes("id=42"));
assert.ok(clean1.cleanUrl.includes("X-Amz-Signature=keep"));
assert.ok(clean1.cleanUrl.includes("state=ok"));

const clean2 = cleanTrackingUrl("https://accounts.google.com/o/oauth2?utm_source=x&code=123");
assert.equal(clean2.changed, false);
assert.equal(isSensitiveDomain("clave.gob.es"), true);
assert.equal(isSensitiveDomain("sis.redsys.es"), true);
assert.equal(isSensitiveDomain("example.com"), false);

console.log(`\nALL TESTS PASSED! (${totalRules} static rules, ${totalDomains} domain entries, ${totalUrlFilters} urlFilter rules, ${totalAllows} compiled @@ allow rules)`);
