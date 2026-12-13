// The iPad parity ledger (ios/parity/desktop/ledger.json) lists each Mac screen
// and its iPad twin. This file is a notice, not a gate (D-20261209-057,
// M-20261209-044): it ALWAYS passes, and prints the Mac component files that
// no ledger row names, so whoever adds a Mac screen sees the iPad twin is
// missing. The same list as issue text: `node ios/parity/desktop/ledger-notice.mjs`.
//
// The only assertions are on the ledger's own shape (valid JSON, known
// verdicts): a malformed ledger would hide the notice, which is a repair, and
// a Mac component without a row is never a failure.
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

const root = resolve(__dirname, "..", "..");
const VERDICTS = ["SAME", "PARTIAL", "MISSING", "IPAD ONLY", "UNKNOWN", "NOT APPLICABLE"];

type Row = { id: string; verdict: string; mac: string[]; lot: string | null };
type Lib = {
  tokenNames: (token: string, file: string) => boolean;
  loadLedger: (root: string) => { rows: Row[]; macOnly: Record<string, string> };
  unledgered: (root: string) => string[];
  issueText: (root: string, missing: string[]) => string;
};

describe("iPad parity ledger notice (never fails on a missing row)", () => {
  it("has well-formed rows", async () => {
    const lib = (await import(pathToFileURL(join(root, "ios/parity/desktop/ledger-lib.mjs")).href)) as Lib;
    const ledger = lib.loadLedger(root);
    expect(ledger.rows.length).toBeGreaterThan(0);
    const ids = ledger.rows.map((row) => row.id);
    expect(ids.filter((id, i) => ids.indexOf(id) !== i), "ids written twice").toEqual([]);
    expect(ledger.rows.filter((row) => !VERDICTS.includes(row.verdict)).map((row) => row.id), "rows with an unknown verdict").toEqual([]);
  });

  it("resolves the neutral linked bot identifier to just its settings component", async () => {
    const lib = (await import(pathToFileURL(join(root, "ios/parity/desktop/ledger-lib.mjs")).href)) as Lib;
    const token = lib.loadLedger(root).rows.find((row) => row.id === "ST-107")?.mac[0];
    expect(token).toBe("settings/linked-bot");
    // Synthetic paths keep the notice advisory when the desktop gains a screen.
    expect(lib.tokenNames(token!, "src/components/settings/LinkedDemoBotSettings.tsx")).toBe(true);
    expect(lib.tokenNames(token!, "src/components/settings/LinkedDemoBotSettings.test.tsx")).toBe(false);
    expect(lib.tokenNames(token!, "src/components/sidebar/LinkedDemoBotSettings.tsx")).toBe(false);
  });

  it("prints the Mac components with no ledger row", async () => {
    const lib = (await import(pathToFileURL(join(root, "ios/parity/desktop/ledger-lib.mjs")).href)) as Lib;
    const missing = lib.unledgered(root);
    if (missing.length > 0) {
      console.warn(`\n[ios parity notice] ${missing.length} Mac components have no ledger row (not a failure):\n${missing.map((file) => `  ${file}`).join("\n")}\n`);
    }
    expect(Array.isArray(missing)).toBe(true);
  });
});
