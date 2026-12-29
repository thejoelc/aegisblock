/**
 * AegisBlock — Chrome Web Store Release Builder (Zero dependencies)
 * Usage: node tools/build-webstore.mjs
 *
 * Copies only runtime extension files to ./dist/webstore/ and removes
 * developer-only `declarativeNetRequestFeedback` permission from manifest.json.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const OUT = path.join(ROOT, "dist", "webstore");

const INCLUDE_DIRS = ["background", "content", "icons", "options", "popup", "rules", "shared", "stubs"];

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

for (const dir of INCLUDE_DIRS) {
  const src = path.join(ROOT, dir);
  if (fs.existsSync(src)) copyDir(src, path.join(OUT, dir));
}

const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf-8"));
manifest.permissions = (manifest.permissions || []).filter((p) => p !== "declarativeNetRequestFeedback");
fs.writeFileSync(path.join(OUT, "manifest.json"), JSON.stringify(manifest, null, 2), "utf-8");

console.log(`[OK] Clean Chrome Web Store build written to: ${OUT}`);
console.log("Removed dev-only permission: declarativeNetRequestFeedback");
console.log("Excluded dev files: tools/, PROMPT_CLAUDE.md, README.md");
