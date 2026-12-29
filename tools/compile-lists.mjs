/**
 * AegisBlock — Local Node.js Filter List Compiler (Zero dependencies)
 * Usage: node tools/compile-lists.mjs
 *
 * Fetches public EasyList, EasyList Spanish, EasyPrivacy, and NoCoin lists,
 * compiles them into grouped Chrome MV3 declarativeNetRequest JSON rulesets,
 * enforces sanity & quota checks, and writes them to ./rules/compiled_*.json
 * (You can then register them in manifest.json under rule_resources or import them in the UI).
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseFilterListText } from "../shared/filter-parser.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RULES_DIR = path.resolve(__dirname, "..", "rules");

const SOURCES = [
  {
    id: "compiled_easylist",
    url: "https://easylist.to/easylist/easylist.txt",
    minExpected: 20,
    maxDnrRules: 2500
  },
  {
    id: "compiled_es",
    url: "https://easylist-downloads.adblockplus.org/easylistspanish.txt",
    minExpected: 5,
    maxDnrRules: 1000
  },
  {
    id: "compiled_privacy",
    url: "https://easylist.to/easylist/easyprivacy.txt",
    minExpected: 10,
    maxDnrRules: 2000
  },
  {
    id: "compiled_nocoin",
    url: "https://raw.githubusercontent.com/hoshsadiq/adblock-nocoin-list/master/nocoin.txt",
    minExpected: 1,
    maxDnrRules: 300
  }
];

const MAX_TOTAL_COMPILED_DNR = 12000;

async function main() {
  fs.mkdirSync(RULES_DIR, { recursive: true });
  let totalRules = 0;

  for (const src of SOURCES) {
    console.log(`Downloading ${src.id} from ${src.url} ...`);
    const res = await fetch(src.url);
    if (!res.ok) {
      throw new Error(`Failed to fetch ${src.url}: HTTP ${res.status}`);
    }
    const text = await res.text();
    const compiled = parseFilterListText(text, src.maxDnrRules, 0);

    if (compiled.stats.compiledDnr < src.minExpected) {
      throw new Error(
        `${src.id}: sanity check failed (got ${compiled.stats.compiledDnr} rules, expected >= ${src.minExpected})`
      );
    }

    const withIds = compiled.dnrRules.map((rule, idx) => ({
      id: idx + 1,
      ...rule
    }));

    totalRules += withIds.length;
    if (totalRules > MAX_TOTAL_COMPILED_DNR) {
      throw new Error(`Quota exceeded: ${totalRules} > ${MAX_TOTAL_COMPILED_DNR}`);
    }

    const outPath = path.join(RULES_DIR, `${src.id}.json`);
    fs.writeFileSync(outPath, JSON.stringify(withIds, null, 2), "utf-8");
    console.log(
      `[OK] ${src.id}.json -> ${withIds.length} grouped DNR rules (${compiled.stats.groupedDomains} domains, ${compiled.stats.duplicates} dupes, ${compiled.stats.unsupported} unsupported)`
    );
  }

  console.log(`\nCompilation complete! Total compiled static DNR rules: ${totalRules}`);
  console.log("To enable them, add entries to manifest.json -> declarative_net_request.rule_resources.");
}

main().catch((err) => {
  console.error("Compiler failed:", err.message);
  process.exit(1);
});
