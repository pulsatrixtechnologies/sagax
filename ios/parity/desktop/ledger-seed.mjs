#!/usr/bin/env node
// Seeds ios/parity/desktop/ledger.json from the iPad parity plan's inventory
// tables (the four area tables, 764 rows: SH-, CV-, LB-, ST-).
//
//   node ios/parity/desktop/ledger-seed.mjs --plan <path to PLAN.md> [--mac-commit <sha>] [--out ios/parity/desktop/ledger.json]
//
// This runs once to open the ledger. After that the ledger is edited by the
// lot that closes a row (verdict, verifiedAt, note); do not re-seed over it
// (the script refuses to overwrite an existing file unless --force).
//
// The ledger is a record, not a gate (D-20261209-057): ledger-lib.mjs reads
// it to print the Mac components that have no row, and nothing fails.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const planPath = opt("--plan");
if (!planPath) {
  console.error("usage: ledger-seed.mjs --plan <PLAN.md> [--mac-commit <sha>] [--out <file>] [--force]");
  process.exit(2);
}
const out = opt("--out", join(HERE, "ledger.json"));
if (existsSync(out) && !args.includes("--force")) {
  console.error(`${out} exists: the ledger is edited by hand after the seed (use --force to re-seed).`);
  process.exit(2);
}
const macCommit = opt("--mac-commit", "c7a6c324f8");

// The lots that close rows, from the plan's section 4.2 "Rows:" lines.
// "SH-036..048" is a range inside one prefix; a bare id is one row.
export const LOT_ROWS = {
  L1: ["SH-001", "SH-003", "SH-014", "SH-031", "SH-034", "SH-036..048", "SH-051..057", "SH-058..060", "SH-063..070", "SH-072", "SH-100..110", "SH-113", "SH-121", "SH-123", "SH-130", "SH-190..197", "SH-220", "CV-H01..14", "CV-K02", "CV-C01"],
  L2: ["CV-T01..52", "CV-K11", "CV-K12"],
  L3: ["CV-K01..45"],
  L4: ["CV-C01..23", "CV-M01..07", "CV-F01..12", "SH-130", "SH-141..147"],
  L5: ["ST-001..134", "ST-300..306"],
  L6: ["ST-140..178"],
  L7: ["LB-040..090"],
  L8: ["LB-100..107", "SH-016", "SH-017", "ST-248", "ST-249", "LB-431", "LB-432"],
  L9: ["SH-102", "SH-207", "CV-C14", "CV-F09", "ST-120..134", "ST-300..306"],
  L10: ["LB-340..355", "LB-380..390", "LB-400..418"],
  L11: ["LB-001..036", "LB-300..315"],
  L12: ["SH-180..189", "SH-201..209", "SH-220..222", "SH-241..247"],
  L13: ["ST-210..227"],
  L14: ["LB-200..219", "LB-422", "LB-423", "CV-K13", "CV-K14", "SH-176"],
  L15: ["CV-P01..15", "CV-H11"],
  L16: ["CV-V01..08", "CV-C20", "SH-027"],
  L17: ["SH-009", "SH-010", "SH-044", "SH-061", "SH-147..149", "SH-160..179", "LB-434", "LB-435"],
  L18: ["SH-001"],
};
// Where a row sits in a range of one lot and is named alone by another, the
// lot that names it alone closes it (the other stays in alsoLots).
const PRIMARY = {
  "SH-009": "L17", "SH-010": "L17", "SH-044": "L17", "SH-061": "L17", "SH-016": "L8", "SH-017": "L8", "SH-027": "L16",
  "SH-176": "L14", "SH-207": "L9", "CV-C14": "L9", "CV-F09": "L9", "CV-C20": "L16", "CV-H11": "L15", "CV-K13": "L14", "CV-K14": "L14",
  "CV-K11": "L2", "CV-K12": "L2", "ST-248": "L8", "ST-249": "L8", "ST-300": "L9", "ST-301": "L9", "ST-302": "L9", "ST-303": "L9",
  "ST-304": "L9", "ST-305": "L9", "ST-306": "L9", "SH-147": "L4", "SH-148": "L17", "SH-149": "L17", "SH-001": "L1",
};

const split = (id) => {
  const m = /^([A-Z]+-[A-Z]?)(\d+)$/.exec(id);
  return m ? { prefix: m[1], n: Number(m[2]) } : null;
};
const matches = (id, spec) => {
  const a = split(id);
  if (!spec.includes("..")) return id === spec;
  const [from, to] = spec.split("..");
  const f = split(from);
  return Boolean(a && f && a.prefix === f.prefix && a.n >= f.n && a.n <= Number(to));
};
const lotsOf = (id) => Object.entries(LOT_ROWS).filter(([, specs]) => specs.some((s) => matches(id, s))).map(([lot]) => lot);

const FILE = /[A-Za-z0-9_@.\-/[\]]+\.(?:tsx|ts|mjs|css|html|swift|js)\b(?:-parts\/[A-Za-z0-9_.\-/]+\.(?:tsx|ts))?/g;
const GLOB = /[A-Za-z0-9_.\-/]+\/\*(?![A-Za-z0-9])/g;
const files = (text) => {
  const found = new Set();
  for (const m of text.matchAll(FILE)) {
    const token = m[0].replace(/[.,;)]+$/, "");
    // "Sidebar.tsx-parts/X.tsx" names X inside the folder "Sidebar.tsx-parts"
    found.add(token);
  }
  for (const m of text.matchAll(GLOB)) found.add(m[0]);
  return [...found];
};

const rows = [];
for (const line of readFileSync(planPath, "utf8").split("\n")) {
  if (!/^\| (SH|CV|LB|ST)-[A-Z]?\d+/.test(line)) continue;
  const cells = line.trim().replace(/^\||\|$/g, "").split(" | ").map((c) => c.trim());
  if (cells.length !== 7) continue;
  const [id, surface, macFiles, , swiftFiles, verdictRaw, evidence] = cells;
  const verdict = verdictRaw.startsWith("n/a") ? "NOT APPLICABLE" : verdictRaw;
  const lots = lotsOf(id);
  const lot = PRIMARY[id] ?? lots[0] ?? null;
  rows.push({
    id,
    area: { SH: "shell", CV: "conversation", LB: "library-routines-records", ST: "settings-bots-rooms" }[id.slice(0, 2)],
    surface,
    mac: files(macFiles),
    swift: files(swiftFiles).filter((f) => f.endsWith(".swift") || f.includes("/")),
    verdict,
    lot: verdict === "SAME" || verdict === "IPAD ONLY" || verdict === "NOT APPLICABLE" ? null : lot ?? "unassigned",
    alsoLots: lots.filter((l) => l !== lot),
    verifiedAt: macCommit,
    note: evidence,
  });
}
const ledger = {
  schema: 1,
  about:
    "Parity ledger: each Mac screen or card and its iPad twin (M-20261209-044). A record, never a gate (D-20261209-057): ios/parity/desktop/ledger-notice.mjs prints the Mac components with no row. Verdicts: SAME, PARTIAL, MISSING, IPAD ONLY, UNKNOWN, NOT APPLICABLE. verifiedAt is the Mac commit the row was last compared against. lot is the lot that closes the row (plan section 4.2); alsoLots are other lots that touch it.",
  seededFrom: "iPad parity plan, sections 1 and 2 (2026-12-09)",
  macCommit,
  // A Mac component file that is not a screen of its own (a hook, a helper,
  // a Windows-only piece): "src/components/X.tsx": "why". Counts as covered.
  macOnly: {},
  rows,
};
writeFileSync(out, `${JSON.stringify(ledger, null, 1)}\n`);
const count = {};
for (const r of rows) count[r.verdict] = (count[r.verdict] ?? 0) + 1;
console.log(`wrote ${out}: ${rows.length} rows`, count);
