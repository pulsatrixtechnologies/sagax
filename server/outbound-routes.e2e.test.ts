// The routes of the organization's phone calls on a real server: mounted at start, before the business layer is loaded, they
// answer through it (server/outbound-features.ts forwardOutbound).
import { expect, it } from "vitest";

import { startOrgServer } from "./testing/org-server-harness.ts";

const ADA = { sub: "01J9S6ADA00000000000000A1", name: "Ada", preferred_username: "ada", role: "admin", teams: [] } as const;
const KEY = "phone-routes-test-key-0123456789abcdef";

it.skipIf(process.platform === "win32")("a bot's call and the person's own call routes reach the phone service", async () => {
  const s = await startOrgServer({ user: ADA as never, env: { SAGAX_TEST_INTERNAL_CAPABILITY_KEY: KEY } });
  try {
    const ada = await s.signIn(ADA as never);
    expect(await s.api("GET", "/api/org/phone-calls", ada), "the organization's settings").toMatchObject({ status: 200 });
    const { id: botId, threadId } = (await s.api("POST", "/api/bots", ada, { name: "Nimbus" })).body.bot;
    const minted = await s.api("POST", "/api/testing/internal-capability", undefined, { botId, threadId }, { "x-openmausbot-test-capability": KEY });
    expect(minted.status, JSON.stringify(minted.body)).toBe(201);
    const call = await s.api("POST", "/api/internal/phone-call", undefined, { to: "+15145550142", objective: "Say it is ready." }, { authorization: `Bearer ${minted.body.token}` });
    expect(call.status, JSON.stringify(call.body)).toBe(200);
    expect(call.body.text).not.toContain("not available on this server");
  } finally {
    await s.close();
  }
}, 120_000);
