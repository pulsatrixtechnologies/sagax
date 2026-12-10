#!/usr/bin/env node
// Prints, as issue-ready text, the Mac components (src/components/**/*.tsx)
// that no row of ios/parity/desktop/ledger.json names. Always exits 0: it is a
// notice (D-20261209-057), not a gate.
//
//   node ios/parity/desktop/ledger-notice.mjs          the issue text
//   node ios/parity/desktop/ledger-notice.mjs --list   only the file paths
//   node ios/parity/desktop/ledger-notice.mjs --count  only the number
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { issueText, unledgered } from "./ledger-lib.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const missing = unledgered(ROOT);
if (process.argv.includes("--count")) console.log(missing.length);
else if (process.argv.includes("--list")) console.log(missing.join("\n"));
else console.log(issueText(ROOT, missing));
