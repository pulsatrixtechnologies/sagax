// The one opening of this computer's own loopback (electron/desktop-tunnel.mjs):
// the port of a personal MCP server the person saved on this computer, and only
// when the server marks the request as such. Every port is one this test opened.
import assert from "node:assert/strict";
import net from "node:net";
import test from "node:test";

import { MANAGED_COMPANION_ORIGIN_PORT } from "./companion-origin-gateway.mjs";
import { openDesktopTunnel, ownMcpVerdict, OWN_MCP_HEADER, OWN_PERSONAL_MCP, TUNNEL, tunnelMessage } from "./desktop-tunnel.mjs";

function echoServer(host = "127.0.0.1") {
  return new Promise((resolve, reject) => {
    const server = net.createServer(socket => { socket.on("error", () => {}); socket.write("hello:"); socket.pipe(socket); });
    server.once("error", reject);
    server.listen(0, host, () => resolve(server));
  });
}

/** A tunnel on a socket this test holds: what the server sends is handed to
 * `onmessage`, and what the desktop answers is kept in `frames`. */
function tunnelOn({ network = "all", appPorts = [], resolveProxy } = {}) {
  const frames = [];
  const records = [];
  const handshake = {};
  class FakeSocket {
    constructor(_url, options) { Object.assign(handshake, options?.headers); this.bufferedAmount = 0; this.readyState = 1; FakeSocket.last = this; queueMicrotask(() => this.onopen?.()); }
    send(data) { frames.push(Buffer.from(data)); }
    close() { this.onclose?.(); }
  }
  const tunnel = openDesktopTunnel({
    url: "ws://server.test/tunnel", headers: { cookie: "s=1" }, WebSocketImpl: FakeSocket,
    network: () => network, appPorts: () => appPorts, resolveProxy, record: entry => records.push(entry),
  });
  const ask = async (stream, target) => {
    const before = frames.length;
    FakeSocket.last.onmessage({ data: tunnelMessage(TUNNEL.OPEN, stream, Buffer.from(JSON.stringify(target))) });
    for (let tries = 0; tries < 100 && frames.length === before; tries++) await new Promise(resolve => setTimeout(resolve, 20));
    const frame = frames[before];
    return frame[0] === TUNNEL.FAILED ? { type: "failed", ...JSON.parse(frame.subarray(5).toString()) } : { type: frame[0] === TUNNEL.OPENED ? "opened" : frame[0] };
  };
  return { tunnel, frames, records, handshake, ask };
}

test("the tunnel tells the server it opens a personal MCP port, beside the headers it was given", async () => {
  const { tunnel, handshake } = tunnelOn();
  await tunnel.ready;
  assert.deepEqual(handshake, { cookie: "s=1", [OWN_MCP_HEADER]: OWN_PERSONAL_MCP });
  tunnel.close();
});

test("a marked request opens the person's own MCP port on this computer; the same port without the mark stays refused", async () => {
  const echo = await echoServer();
  const port = echo.address().port;
  const asked = [];
  const { tunnel, frames, records, ask } = tunnelOn({ resolveProxy: async url => { asked.push(url); return "PROXY 127.0.0.1:1"; } });
  await tunnel.ready;
  assert.deepEqual(await ask(1, { host: "127.0.0.1", port, own: OWN_PERSONAL_MCP }), { type: "opened" });
  for (let tries = 0; tries < 100 && !frames.some(frame => frame[0] === TUNNEL.DATA); tries++) await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(frames.find(frame => frame[0] === TUNNEL.DATA).subarray(5).toString(), "hello:");
  assert.deepEqual(records, [{ host: "127.0.0.1", port, via: "your own MCP server", ok: true }]);
  // straight to loopback: the system proxy is never asked about it
  assert.deepEqual(asked, []);
  // no mark: this computer's own services, as before
  for (const host of ["127.0.0.1", "localhost", "::1"]) {
    const refused = await ask(2, { host, port });
    assert.equal(refused.type, "failed", host);
    assert.equal(refused.code, "blocked", host);
  }
  // a mark this app does not know opens nothing, and neither does a marked
  // request for anything but this computer's loopback
  assert.equal((await ask(3, { host: "127.0.0.1", port, own: "anything" })).code, "bad");
  assert.equal((await ask(4, { host: "10.0.0.5", port, own: OWN_PERSONAL_MCP })).code, "bad");
  assert.equal((await ask(5, { host: "localhost", port, own: OWN_PERSONAL_MCP })).code, "bad");
  assert.equal((await ask(6, { host: "127.0.0.1", port: "80", own: OWN_PERSONAL_MCP })).code, "bad");
  tunnel.close(); echo.close();
});

test("a marked request follows the person's network option: off refuses, local network only opens", async () => {
  const echo = await echoServer();
  const port = echo.address().port;
  const off = tunnelOn({ network: "off" });
  await off.tunnel.ready;
  assert.deepEqual(await off.ask(1, { host: "127.0.0.1", port, own: OWN_PERSONAL_MCP }), { type: "failed", code: "disabled", message: "Network routing through this computer is off" });
  off.tunnel.close();
  const lan = tunnelOn({ network: "lan" });
  await lan.tunnel.ready;
  assert.deepEqual(await lan.ask(1, { host: "127.0.0.1", port, own: OWN_PERSONAL_MCP }), { type: "opened" });
  lan.tunnel.close(); echo.close();
  assert.deepEqual(ownMcpVerdict("127.0.0.1", port, "all"), { ok: true, address: "127.0.0.1" });
  assert.equal(ownMcpVerdict("127.0.0.1", port, "off").code, "disabled");
  // the app's own listeners at a fixed port are never opened, listed or not
  assert.equal(ownMcpVerdict("127.0.0.1", MANAGED_COMPANION_ORIGIN_PORT, "all").code, "blocked");
});

test("a marked request never opens a port of this app itself", async () => {
  const echo = await echoServer();
  const port = echo.address().port;
  const { tunnel, records, ask } = tunnelOn({ appPorts: [port] });
  await tunnel.ready;
  const refused = await ask(1, { host: "127.0.0.1", port, own: OWN_PERSONAL_MCP });
  assert.equal(refused.code, "blocked");
  assert.match(refused.message, /belongs to Sagax itself/);
  assert.equal(records.at(-1).ok, false);
  tunnel.close(); echo.close();
});

test("a marked request for a port nothing listens on says so, without an address of this computer", async () => {
  const dead = await echoServer();
  const port = dead.address().port;
  await new Promise(resolve => dead.close(resolve));
  const { tunnel, ask } = tunnelOn();
  await tunnel.ready;
  const refused = await ask(1, { host: "127.0.0.1", port, own: OWN_PERSONAL_MCP });
  assert.equal(refused.code, "refused");
  assert.equal(refused.message, `Could not connect to port ${port} on this computer: is your MCP server running?`);
  tunnel.close();
});

test("a marked request reaches a server that listens on the IPv6 loopback only", async t => {
  const six = await echoServer("::1").catch(() => null);
  if (!six) { t.skip("no IPv6 loopback on this machine"); return; }
  const { tunnel, ask } = tunnelOn();
  await tunnel.ready;
  assert.deepEqual(await ask(1, { host: "127.0.0.1", port: six.address().port, own: OWN_PERSONAL_MCP }), { type: "opened" });
  tunnel.close(); six.close();
});
