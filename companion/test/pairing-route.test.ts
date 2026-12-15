// POST /api/pair through the sidecar with the real registry (upstream 4760):
// phone apps already installed still pair with the six digits, a desktop
// that types the 12-character code pairs too, and a device that guesses is
// told the clock time its lock ends while another device still pairs.
import { rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { once } from "node:events";
import { afterEach, beforeEach, expect, it } from "vitest";

import { DeviceRegistry, MAX_PAIRING_ATTEMPTS } from "../src/devices.ts";
import { formatPairingCode } from "../src/pairing-code.ts";
import { createProxyHandler } from "../src/proxy.ts";
import { DATA_DIR } from "../src/state.ts";

const servers: Server[] = [];
beforeEach(() => rmSync(DATA_DIR, { recursive: true, force: true }));
afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

async function sidecar(devices: DeviceRegistry): Promise<number> {
  const proxy = createProxyHandler({
    harnessPort: 9,
    authenticate: (token) => devices.authenticate(token),
    redeem: (code, deviceName, pairRequestId, replacesToken, source) => devices.redeem(code, deviceName, pairRequestId, replacesToken, source),
    serverName: () => "Fixture",
  });
  const server = createServer(proxy);
  servers.push(server);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no test port");
  return address.port;
}

const pair = async (port: number, body: Record<string, unknown>) => {
  const response = await fetch(`http://127.0.0.1:${port}/api/pair`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() as Record<string, unknown> };
};

it("pairs an installed phone app with the six digits and a desktop with the 12-character code", async () => {
  const devices = new DeviceRegistry();
  const port = await sidecar(devices);
  // the field and the value an installed phone app sends today
  const { code } = devices.openPairing();
  expect(await pair(port, { code, deviceName: "iPhone" })).toMatchObject({ status: 201, body: { token: expect.any(String) } });
  // what this lot's desktop client sends: the typed code, normalized
  const { pairingCode } = devices.openPairing();
  expect(await pair(port, { code: formatPairingCode(pairingCode).toLowerCase(), deviceName: "Desktop" })).toMatchObject({ status: 201 });
  expect(devices.count()).toBe(2);
});

it("tells a guessing device when its lock ends", async () => {
  const devices = new DeviceRegistry();
  const port = await sidecar(devices);
  devices.openPairing();
  let last = await pair(port, { code: "ZZZZ-ZZZZ-ZZZZ", deviceName: "Guess" });
  // a wrong code is 401; the lock is 429, as the server's own pairing answers
  expect(last.status).toBe(401);
  for (let i = 1; i < MAX_PAIRING_ATTEMPTS; i++) last = await pair(port, { code: "ZZZZ-ZZZZ-ZZZZ", deviceName: "Guess" });
  expect(last).toMatchObject({ status: 429, body: { code: "pairing_locked", retryAt: expect.any(Number), error: expect.stringMatching(/try again at \d{1,2}:\d{2} [AP]M$/) } });
  // the lock is this address's: the registry still pairs another device
  const { pairingCode } = devices.pairing()!;
  expect(devices.redeem(pairingCode, "iPhone", undefined, undefined, "192.168.1.40")).toHaveProperty("token");
});
