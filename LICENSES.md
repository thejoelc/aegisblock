# Attribution & Third-Party Filter List Licenses

AegisBlock's own source code is original. The precompiled static rulesets in `rules/compiled_*.json` are **transformed subsets** (filtered and grouped into Chrome Manifest V3 `declarativeNetRequest` JSON format via `tools/compile-lists.mjs` and `shared/filter-parser.js`) derived from the following public filter lists:

## 1. EasyList & EasyPrivacy
- **Sources:**
  - `https://easylist.to/easylist/easylist.txt` → `rules/compiled_easylist.json`
  - `https://easylist.to/easylist/easyprivacy.txt` → `rules/compiled_privacy.json`
- **License:** Dual-licensed under **GNU General Public License v3.0+ (GPLv3+)** or **Creative Commons Attribution-ShareAlike 3.0 Unported (CC BY-SA 3.0+)** — see `https://easylist.to/`.
- **Modifications:** Rules with unsupported MV3 DNR modifiers, raw regex patterns, procedural cosmetics, and malformed `urlFilter` strings were dropped (never widened). Compatible pure-domain rules were deduplicated and grouped into `requestDomains` arrays.

## 2. EasyList Spanish
- **Source:** `https://easylist-downloads.adblockplus.org/easylistspanish.txt` → `rules/compiled_es.json`
- **License:** Same upstream dual licensing as EasyList (**GPLv3+ / CC BY-SA 3.0+**).
- **Modifications:** Same strict transformation pipeline via `tools/compile-lists.mjs`.

## 3. NoCoin Filter List
- **Source:** `https://raw.githubusercontent.com/hoshsadiq/adblock-nocoin-list/master/nocoin.txt` → `rules/compiled_nocoin.json`
- **License:** **MIT License** — copyright Hosh Sadiq.
- **Modifications:** Converted to grouped MV3 DNR JSON rules via `tools/compile-lists.mjs`.

## Notes
- No upstream uBlock Origin GPLv3 scriptlet source code is copied into this repository.
- Any redistributed build that includes the compiled lists above must preserve this notice and comply with the corresponding upstream licenses.
