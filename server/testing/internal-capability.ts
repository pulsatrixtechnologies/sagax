// A bot turn's capability for a real-server test: POST
// /api/testing/internal-capability, open only to a server started with
// SAGAX_TEST_INTERNAL_CAPABILITY_KEY (that key goes in the header). One helper
// for the tests that call the internal API as a bot's turn would.
import { expect } from "vitest";

export async function mintInternalCapability(url: string, key: string, claims: Record<string, unknown>): Promise<string> {
  const minted = await fetch(url + "/api/testing/internal-capability", {
    method: "POST", headers: { "content-type": "application/json", "x-sagax-test-capability": key }, body: JSON.stringify(claims),
  });
  expect(minted.status).toBe(201);
  const { token } = await minted.json() as { token: string };
  return token;
}
