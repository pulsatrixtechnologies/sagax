// Who this computer says it is when the desktop bridge registers it
// (electron/computer-identity.mjs): the name the person gave a Mac, the network
// names it had, and a server that predates those names still gets the computer.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";

import { capabilityOffers, computerIdentity, registerComputer } from "./computer-identity.mjs";
import { createDesktopBridge } from "./desktop-bridge.mjs";

function sandboxHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "omb-identity-home-"));
  fs.mkdirSync(path.join(home, "app-data"));
  return home;
}

test("2026-12-06: a Mac registers under the name the person gave it, with the network names it had", async () => {
  const calls = [];
  const run = async (file, args) => {
    calls.push([file, ...args]);
    if (args[1] === "ComputerName") return { stdout: "Ada's MacBook Pro\n" };
    if (args[1] === "LocalHostName") return { stdout: "Adas-MacBook-Pro\n" };
    throw new Error("unexpected");
  };
  assert.deepEqual(await computerIdentity({ platform: "darwin", hostname: "ADA-MBP.localdomain", run }), {
    name: "Ada's MacBook Pro", aliases: ["ADA-MBP.localdomain", "Adas-MacBook-Pro.local"],
  });
  assert.deepEqual(calls.map(call => call.slice(0, 3)), [["/usr/sbin/scutil", "--get", "ComputerName"], ["/usr/sbin/scutil", "--get", "LocalHostName"]]);
  // no scutil answer: the host name, as before
  assert.deepEqual(await computerIdentity({ platform: "darwin", hostname: "Adas-MacBook-Pro.local", run: async () => { throw new Error("no"); } }), { name: "Adas-MacBook-Pro.local", aliases: [] });
  // a name that is already the host name is not an alias of itself
  assert.deepEqual(await computerIdentity({ platform: "darwin", hostname: "studio", run: async (_file, args) => ({ stdout: args[1] === "ComputerName" ? "Studio" : "" }) }), { name: "Studio", aliases: [] });
  // Windows and Linux keep their host name, which the network does not change
  assert.deepEqual(await computerIdentity({ platform: "win32", hostname: "NIMBUS-PC", run }), { name: "NIMBUS-PC", aliases: [] });
  assert.equal(calls.length, 2);
});

test("2026-12-06: the connect carries the other names, and an older server that refuses them still gets the computer", async () => {
  const bodies = [];
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const send = value => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(value)); };
    if (req.url === "/api/auth/session") return send({ kind: "session", identity: "perspicax" });
    if (req.url === "/api/me/preferences") return send({ preferences: {} });
    if (req.url === "/api/desktop-bridge/connect") {
      const parsed = JSON.parse(body);
      bodies.push(parsed);
      // an older server: the field is unknown
      if (parsed.aliases) { res.statusCode = 400; return send({ error: "Invalid desktop registration" }); }
      return send({ ok: true });
    }
    if (req.url.endsWith("/poll")) { await new Promise(resolve => setTimeout(resolve, 200)); return send({ job: null }); }
    res.statusCode = 404; send({});
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const home = sandboxHome();
  const bridge = createDesktopBridge({
    environment: () => ({ id: "org", name: "Example", origin }), fetch: globalThis.fetch, cookieHeader: async () => "",
    home, attachmentsDir: path.join(home, "tmp"), protectedPaths: [path.join(home, "app-data")], activityFile: path.join(home, "app-data", "bridge-activity.jsonl"),
    WebSocketImpl: null, platform: "darwin", retryMs: 50,
    identity: async () => ({ name: "Ada's MacBook Pro", aliases: ["ADA-MBP.localdomain"] }),
  });
  bridge.sync();
  for (let tries = 0; tries < 100 && bodies.length < 4; tries++) await new Promise(resolve => setTimeout(resolve, 30));
  bridge.close();
  server.close();
  assert.equal(bodies[0].name, "Ada's MacBook Pro");
  assert.deepEqual(bodies[0].aliases, ["ADA-MBP.localdomain"]);
  // #8850: the names go a second time with the newest offer from before the create-only write.
  assert.deepEqual(bodies[1].aliases, ["ADA-MBP.localdomain"]);
  assert.equal(bodies[0].capabilities.exclusiveWrite, true);
  assert.equal(bodies[0].capabilities.returnChunks, true);
  assert.equal(bodies[1].capabilities.exclusiveWrite, true);
  assert.equal(bodies[2].capabilities.exclusiveWrite, undefined);
  assert.equal(bodies[3].name, "Ada's MacBook Pro");
  assert.equal(bodies[3].aliases, undefined);
  assert.deepEqual(bodies[3].capabilities, bodies[0].capabilities);
  fs.rmSync(home, { recursive: true, force: true });
});

test("the newest offer says a file can be created without replacing one, and an older server still gets the computer (#8850)", async () => {
  // The capabilities a computer registers, written as pairs: the first is the "shell" capability.
  const base = Object.fromEntries([["shell", true], ["files", true], ["fetch", true], ["browser", false], ["computer", false], ["localVm", true]]);
  const offers = capabilityOffers({ capabilities: base }, false, null);
  assert.equal(offers[0].exclusiveWrite, true);
  assert.deepEqual(offers[0], { ...offers[1], returnChunks: true });
  assert.deepEqual(offers[1], { ...offers[2], exclusiveWrite: true });
  assert.deepEqual(offers.at(-1), base);
  // With agent sessions: the same step back, one capability at a time.
  const withSessions = capabilityOffers({ capabilities: base }, true, () => {});
  assert.deepEqual(withSessions.slice(2, 6).map(offer => [offer.agentSessions === true, offer.exclusiveWrite === true]), [[true, true], [false, true], [true, false], [false, false]]);
  // A server that predates the capability refuses it (400): the next offer goes.
  const sent = [];
  const reply = await registerComputer({
    hostname: "Tower", registration: { id: "id-1", platform: "win32", attachmentsDir: "C:\\tmp", capabilities: base }, offers,
    send: async (body) => { sent.push(body); if (body.capabilities.exclusiveWrite) throw Object.assign(new Error("Invalid desktop registration"), { status: 400 }); return { ok: true }; },
  });
  assert.deepEqual(reply, { ok: true });
  assert.equal(sent.length, 3);
  assert.equal(sent[2].capabilities.exclusiveWrite, undefined);
  // A Mac with other names, on a server that knows the names and not the new capability: the names still arrive.
  const named = [];
  await registerComputer({
    identity: async () => ({ name: "Ada's Mac", aliases: ["ada.local"] }), registration: { id: "id-2", platform: "darwin", attachmentsDir: "/tmp", capabilities: base }, offers,
    send: async (body) => { named.push(body); if (body.capabilities.exclusiveWrite) throw Object.assign(new Error("Invalid desktop registration"), { status: 400 }); return { ok: true }; },
  });
  assert.equal(named.length, 3);
  assert.deepEqual(named[2].aliases, ["ada.local"]);
  assert.deepEqual(named[2].capabilities, offers[2]);
});
