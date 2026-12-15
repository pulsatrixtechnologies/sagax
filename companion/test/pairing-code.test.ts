// The sidecar's copy of the pairing code rule must stay the shared one
// (electron/pairing-code.mjs, re-exported by shared/pairing-code.ts): one
// rule, two builds (upstream 4760).
import { describe, expect, it } from "vitest";

import * as shared from "../../shared/pairing-code.ts";
import * as companion from "../src/pairing-code.ts";

describe("the companion's pairing code", () => {
  it("is the shared rule", () => {
    expect(companion.PAIRING_CODE_ALPHABET).toBe(shared.PAIRING_CODE_ALPHABET);
    expect(companion.PAIRING_CODE_LENGTH).toBe(shared.PAIRING_CODE_LENGTH);
    for (const typed of [" abcd-efgh jklm ", "0O1I", "ab_cd", "ÄBC", ""]) {
      expect(companion.normalizePairingCode(typed)).toBe(shared.normalizePairingCode(typed));
    }
    expect(companion.formatPairingCode("ABCDEFGHJKLM")).toBe(shared.formatPairingCode("ABCDEFGHJKLM"));
    for (let i = 0; i < 20; i++) expect(shared.readPairingInput(companion.generatePairingCode()).kind).toBe("code");
  });
});
