// 2026-12-17: the request_credential tool text tells the bot that a secret
// already granted under a name comes back without a new card every time,
// until the person removes it from their Vault, and the value can come from
// the Vault (secret plan section 7, lot 7).
import { describe, expect, it } from "vitest";

import { DEF_REQUEST_CREDENTIAL } from "./core.ts";

const GRANTED_AGAIN = "A secret already granted under that name comes back without a new card, every time, until the person removes it from their Vault; the value can come from the Vault.";

describe("request_credential tool text", () => {
  it("says a secret granted under a name comes back without a new card (2026-12-17)", () => {
    expect(DEF_REQUEST_CREDENTIAL.description).toContain(GRANTED_AGAIN);
  });
});