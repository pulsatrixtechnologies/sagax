// 2026-12-17: the request_credential tool text is the one place that says a
// secret saved under a label comes back without a new card until the person
// removes it from the Vault; the added words are paid for by tightening the
// same tool text, so no prompt budget ceiling moves (secret plan section 7).
import { describe, expect, it } from "vitest";

import { DEF_REQUEST_CREDENTIAL } from "./core.ts";

const LASTS_UNTIL_REMOVED = "Saved under that label comes back, no card, until removed from the Vault.";

describe("request_credential tool text", () => {
  it("says a secret saved under a label comes back until it is removed from the Vault (2026-12-17)", () => {
    expect(DEF_REQUEST_CREDENTIAL.description).toContain(LASTS_UNTIL_REMOVED);
  });
});