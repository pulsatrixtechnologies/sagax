// 2026-12-17: the request_credential tool text says a secret granted under
// a name returns without a new card until removed from the Vault; the review
// asked for one short sentence in the tool text only, paid for by tightening
// the same text (secret plan section 7, lot 7).
import { describe, expect, it } from "vitest";

import { DEF_REQUEST_CREDENTIAL } from "./core.ts";

const GRANTED_AGAIN = "A secret granted under that name returns without a card until removed from the Vault.";

describe("request_credential tool text", () => {
  it("says a secret granted under a name comes back without a new card (2026-12-17)", () => {
    expect(DEF_REQUEST_CREDENTIAL.description).toContain(GRANTED_AGAIN);
  });
});