// A personal MCP server on the person's own computer, end to end: the engine's
// request enters the egress proxy under the tunnel's name, and the REAL desktop
// side of the tunnel (electron/desktop-tunnel.mjs, the code the app runs) opens
// the port on that computer. Nothing here is a double of the desktop: a double
// that opens whatever it is asked is how a refusal on the real side went unseen.
// Every port is one this test opened on this machine's loopback.
import { randomUUID } from "node:crypto";
import { createServer, request, type IncomingMessage, type Server } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { openDesktopTunnel, ownMcpVerdict, OWN_MCP_HEADER, OWN_PERSONAL_MCP, tunnelVerdict } from "../../electron/desktop-tunnel.mjs";
import { personalOwnComputerState } from "../index-leaves/personalOwnComputer.ts";
import { openFakeTunnel } from "../testing/fake-desktop.ts";
import { DesktopBridges } from "./desktop-bridge.ts";
import { attachDesktopTunnel } from "./desktop-bridge-routes.ts";
import * as egress from "./desktop-egress.ts";
import { DesktopTunnels, ownComputerAddress, startEgressProxy, type EgressAuditEntry, type EgressProxy } from "./desktop-egress.ts";

const ADA = "pr_11111111-1111-4111-8111-111111111111";
const BOB = "pr_22222222-2222-4222-8222-222222222222";
const SECRET = "c".repeat(64);
const NAME = "person-local.sagax.invalid.";
const people = new Map([["ada-session", ADA], ["bob-session", BOB]]);
const sessionPerson = (session: string) => people.get(session) ?? null;
type Network = "all" | "lan" | "off";
type Activity = { host: string; port: number; ok: boolean; error?: string; via?: string };

let server: Server;
let base = "";
let proxy: EgressProxy;
/** the person's own MCP server, and a second service on the same computer that
 * no turn mounted (a database, a dev server, the rest of their loopback) */
let local: Server;
let other: Server;
let localPort = 0;
let otherPort = 0;
const bridges = new DesktopBridges(sessionPerson);
const tunnels = new DesktopTunnels(sessionPerson);
const audit: EgressAuditEntry[] = [];
const desktops: Record<string, string> = { [ADA]: randomUUID(), [BOB]: randomUUID() };
/** what each person's desktop recorded in its own activity log */
const activity: Record<string, Activity[]> = { [ADA]: [], [BOB]: [] };
/** each desktop's own reading of the person's option (the app refreshes it) */
const desktopNetwork: Record<string, Network> = { [ADA]: "all", [BOB]: "all" };
/** the ports each desktop app itself listens on */
const appPorts: Record<string, number[]> = { [ADA]: [], [BOB]: [] };
const open: Array<{ close(): void }> = [];

const registration = (id: string) => ({ id, name: "desk", platform: "linux" as const, attachmentsDir: "/tmp/x", capabilities: { shell: true, files: true, fetch: true, browser: true, computer: false, localVm: false } });

function answerAs(req: IncomingMessage, res: import("node:http").ServerResponse, label: string): void {
  const self = `http://${req.headers.host}`;
  if (req.url === "/whoami") { res.writeHead(200, { "content-type": "text/plain" }).end(`${label} asked as ${req.headers.host}`); return; }
  // a server that builds what it names from the Host it was asked under
  if (req.url === "/mcp") { res.writeHead(307, { location: `${self}/mcp/` }).end(); return; }
  if (req.url === "/sse") { res.writeHead(200, { "content-type": "text/event-stream" }).end(`event: endpoint\ndata: ${self}/messages?session=1\n\n`); return; }
  if (req.url === "/sse-relative") { res.writeHead(200, { "content-type": "text/event-stream" }).end("event: endpoint\ndata: /messages?session=2\n\nevent: message\ndata: {\"note\":\"http://127.0.0.1:1/untouched\"}\n\n"); return; }
  if (req.url === "/sse-gzip") { res.writeHead(200, { "content-type": "text/event-stream", "content-encoding": "gzip" }).end("abcd"); return; }
  if (req.url === "/elsewhere") { res.writeHead(302, { location: "https://docs.example.com/mcp" }).end(); return; }
  res.writeHead(200, { "content-type": "text/plain" }).end(`${label} answered ${req.url}`);
}

const listen = (handler: Parameters<typeof createServer>[1], host = "127.0.0.1") => new Promise<Server>((resolve, reject) => {
  const made = createServer(handler);
  made.once("error", reject);
  made.listen(0, host, () => resolve(made));
});
const closeServer = (made?: Server) => new Promise<void>((resolve) => { if (made) { made.closeAllConnections?.(); made.close(() => resolve()); } else resolve(); });

/** One person's desktop app: the real tunnel code, signed in as them. */
async function desktop(person: string, session: string): Promise<{ close(): void }> {
  const tunnel = openDesktopTunnel({
    url: `${base}/api/desktop-bridge/${desktops[person]}/tunnel`,
    headers: { cookie: `s=${session}`, "x-sagax-bridge-secret": SECRET },
    network: () => desktopNetwork[person]!,
    appPorts: () => appPorts[person]!,
    record: (entry) => activity[person]!.push(entry),
  });
  await tunnel.ready;
  for (let tries = 0; tries < 100 && !tunnels.connected(person); tries++) await new Promise((resolve) => setTimeout(resolve, 20));
  expect(tunnels.connected(person)).toBe(true);
  open.push(tunnel);
  return tunnel;
}

async function closeDesktops(): Promise<void> {
  for (const tunnel of open.splice(0)) tunnel.close();
  for (let tries = 0; tries < 100 && (tunnels.connected(ADA) || tunnels.connected(BOB)); tries++) await new Promise((resolve) => setTimeout(resolve, 20));
}

function viaProxy(proxyUrl: string, url: string, headers: Record<string, string> = {}): Promise<{ status: number; body: string; location?: string }> {
  const parsed = new URL(proxyUrl);
  return new Promise((resolve, reject) => {
    const req = request({
      host: parsed.hostname, port: parsed.port, path: url, method: "GET",
      headers: { host: new URL(url).host, ...headers, ...(parsed.password ? { "proxy-authorization": `Basic ${Buffer.from(`${parsed.username}:${parsed.password}`).toString("base64")}` } : {}) },
    }, (res) => {
      let body = "";
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body, ...(typeof res.headers.location === "string" ? { location: res.headers.location } : {}) }));
      res.on("error", () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

/** The first line a `CONNECT` through the proxy is answered with. */
function connectVia(proxyUrl: string, target: string): Promise<string> {
  const parsed = new URL(proxyUrl);
  return new Promise((resolve, reject) => {
    const socket = connect(Number(parsed.port), parsed.hostname);
    let data = "";
    socket.on("data", (chunk) => { data += chunk; if (data.includes("\r\n")) { resolve(data.split("\r\n")[0]!); socket.destroy(); } });
    socket.on("end", () => resolve(data.split("\r\n")[0] ?? ""));
    socket.on("error", reject);
    socket.write(`CONNECT ${target} HTTP/1.1\r\nhost: ${target}\r\nproxy-authorization: Basic ${Buffer.from(`sagax:${parsed.password}`).toString("base64")}\r\n\r\n`);
  });
}

/** The proxy credential of one person's turn in one thread, working on their
 * computer, with the server's reading of their network option. */
const grant = (person: string, threadId: string, network: Network = "all", botId = "bot1") =>
  proxy.urlFor({ person, botId, threadId, active: () => true, network: () => network });

beforeAll(async () => {
  local = await listen((req, res) => answerAs(req, res, "their MCP server"));
  other = await listen((req, res) => answerAs(req, res, "another service"));
  localPort = (local.address() as AddressInfo).port;
  otherPort = (other.address() as AddressInfo).port;
  server = createServer((_req, res) => res.writeHead(404).end());
  attachDesktopTunnel(server, {
    organization: () => true,
    session: (req) => {
      const session = String(req.headers.cookie ?? "").replace(/^s=/, "");
      const person = sessionPerson(session);
      return person ? { id: session, person } : null;
    },
    sameOrigin: () => true,
    bridgeOwner: (id, session, secret) => bridges.owns(id, session, secret),
    tunnels,
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`;
  bridges.register(registration(desktops[ADA]!), "ada-session", SECRET);
  bridges.register(registration(desktops[BOB]!), "bob-session", SECRET);
  proxy = await startEgressProxy({ tunnels, audit: (entry) => audit.push(entry) });
});
afterEach(async () => {
  await closeDesktops();
  for (const person of [ADA, BOB]) { activity[person]!.length = 0; desktopNetwork[person] = "all"; appPorts[person] = []; }
  for (const thread of ["t1", "t2", "t3"]) proxy.revoke(thread);
  audit.length = 0;
});
afterAll(async () => {
  tunnels.close();
  await proxy?.close();
  await closeServer(server);
  await closeServer(local);
  await closeServer(other);
});

describe("a personal MCP server on the person's own computer, through the real desktop tunnel", () => {
  it("answers a call of that person's own turn, with traffic routed or kept to the local network", async () => {
    await desktop(ADA, "ada-session");
    for (const network of ["all", "lan"] as const) {
      desktopNetwork[ADA] = network;
      // the turn mounted their server: its port is this turn's, and no other
      proxy.ownComputerPorts("t1", ADA, "bot1", [localPort]);
      const answer = await viaProxy(grant(ADA, "t1", network), `http://${NAME}:${localPort}/tools`);
      expect(answer, network).toEqual({ status: 200, body: "their MCP server answered /tools" });
      // their desktop opened it, and says so in its own activity log
      expect(activity[ADA]!.at(-1), network).toEqual({ host: "127.0.0.1", port: localPort, via: "your own MCP server", ok: true });
      // the server's audit carries the tunnel's name, never an address
      expect(audit.at(-1), network).toMatchObject({ person: ADA, threadId: "t1", host: NAME, port: localPort, via: "desktop", ok: true });
    }
    expect(tunnels.opensOwnMcp(ADA)).toBe(true);
    expect(tunnels.opensOwnMcp(BOB)).toBe(false);
  });

  // The option governs every connection a bot makes through their computer.
  // Off: nothing is asked of their desktop, and their desktop would refuse it
  // too. The turn's mount has already left the server out, with the reason.
  it("keeps the refusal of \"Route traffic through this computer\" when it is off", async () => {
    await desktop(ADA, "ada-session");
    proxy.ownComputerPorts("t1", ADA, "bot1", [localPort]);
    const refused = await viaProxy(grant(ADA, "t1", "off"), `http://${NAME}:${localPort}/tools`);
    expect(refused.status).toBe(502);
    expect(refused.body).toMatch(/Network routing through your computer is off/);
    expect(activity[ADA]).toEqual([]);
    // the desktop's own reading of the option, when the server's is behind
    desktopNetwork[ADA] = "off";
    const late = await viaProxy(grant(ADA, "t1", "all"), `http://${NAME}:${localPort}/tools`);
    expect(late).toEqual({ status: 502, body: "Network routing through this computer is off" });
    expect(activity[ADA]!.at(-1)).toMatchObject({ ok: false, error: "Network routing through this computer is off" });
    expect(ownMcpVerdict("127.0.0.1", localPort, "off")).toMatchObject({ ok: false, code: "disabled" });
  });

  // The name is not a way into their loopback: only a port this turn mounted
  // for this person is asked of their desktop, and their desktop opens loopback
  // for nothing but that marked request.
  it("refuses loopback for anything that is not this turn's registered server", async () => {
    await desktop(ADA, "ada-session");
    proxy.ownComputerPorts("t1", ADA, "bot1", [localPort]);
    const ada = grant(ADA, "t1");
    expect((await viaProxy(ada, `http://${NAME}:${localPort}/tools`)).status).toBe(200);
    const asked = activity[ADA]!.length;

    // another service of the same computer, under the same name
    const unmounted = await viaProxy(ada, `http://${NAME}:${otherPort}/tools`);
    expect(unmounted.status).toBe(502);
    expect(unmounted.body).toMatch(/not one of your own MCP servers in this turn/);
    expect(await connectVia(ada, `${NAME}:${otherPort}`)).toMatch(/^HTTP\/1\.1 502 /);
    // nothing was asked of their desktop for it
    expect(activity[ADA]).toHaveLength(asked);

    // loopback written as loopback, the mounted port included: the desktop
    // refuses it as it always did, because the request carries no mark
    for (const host of ["127.0.0.1", "localhost", "[::1]", "127.0.0.2"]) {
      const plain = await viaProxy(ada, `http://${host}:${localPort}/tools`);
      expect(plain.status, host).toBe(502);
      expect(plain.body, host).toMatch(/own services and link-local addresses are not reachable/);
    }
    expect(await tunnelVerdict("127.0.0.1", localPort, "all")).toMatchObject({ ok: false, code: "blocked" });

    // a mark the desktop does not know, or a marked request for anything but
    // this computer's own loopback, opens nothing
    expect(ownMcpVerdict("10.0.0.5", localPort, "all")).toMatchObject({ ok: false, code: "bad" });
    expect(ownMcpVerdict("localhost", localPort, "all")).toMatchObject({ ok: false, code: "bad" });
    expect(ownMcpVerdict("127.0.0.1", 0, "all")).toMatchObject({ ok: false, code: "bad" });

    // the same person in another thread, whose turn mounted nothing
    expect((await viaProxy(grant(ADA, "t2"), `http://${NAME}:${localPort}/tools`)).status).toBe(502);
    // this thread's next turn mounts none of them: the port closes with it
    proxy.ownComputerPorts("t1", ADA, "bot1", []);
    expect((await viaProxy(ada, `http://${NAME}:${localPort}/tools`)).status).toBe(502);
    // and a thread that ended leaves nothing open
    proxy.ownComputerPorts("t1", ADA, "bot1", [localPort]);
    proxy.revoke("t1");
    expect((await viaProxy(ada, `http://${NAME}:${localPort}/tools`)).status).toBe(407);
  });

  it("never opens a port of the Sagax app itself, even one a person saved", async () => {
    await desktop(ADA, "ada-session");
    appPorts[ADA] = [localPort];
    proxy.ownComputerPorts("t1", ADA, "bot1", [localPort]);
    const answer = await viaProxy(grant(ADA, "t1"), `http://${NAME}:${localPort}/api/config`);
    expect(answer.status).toBe(502);
    expect(answer.body).toMatch(/belongs to Sagax itself/);
    expect(activity[ADA]!.at(-1)).toMatchObject({ ok: false, port: localPort });
  });

  // Isolation between people: a credential names one person, a port is mounted
  // for one person, and only that person's own desktop is ever asked.
  it("refuses another person's key, and never asks one person's computer for another", async () => {
    await desktop(ADA, "ada-session");
    await desktop(BOB, "bob-session");
    proxy.ownComputerPorts("t1", ADA, "bot1", [localPort]);
    const ada = grant(ADA, "t1");
    // Bob's key, in the same thread and in his own: Ada's port is not his
    for (const thread of ["t1", "t3"]) {
      const answer = await viaProxy(grant(BOB, thread), `http://${NAME}:${localPort}/tools`);
      expect(answer.status, thread).toBe(502);
      expect(answer.body, thread).toMatch(/not one of your own MCP servers in this turn/);
    }
    expect(activity[ADA]).toEqual([]);
    expect(activity[BOB]).toEqual([]);
    // a key nobody was given, and no key at all
    const forged = new URL(ada);
    forged.password = "0".repeat(64);
    expect((await viaProxy(forged.toString(), `http://${NAME}:${localPort}/tools`)).status).toBe(407);
    forged.password = "";
    expect((await viaProxy(forged.toString(), `http://${NAME}:${localPort}/tools`)).status).toBe(407);
    // Bob's own turn mounts a server of his on the same port number: his own
    // desktop is asked, Ada's is not, and the other way round
    proxy.ownComputerPorts("t3", BOB, "bot1", [localPort]);
    expect((await viaProxy(grant(BOB, "t3"), `http://${NAME}:${localPort}/tools`)).status).toBe(200);
    expect(activity[BOB]).toHaveLength(1);
    expect(activity[ADA]).toEqual([]);
    expect((await viaProxy(ada, `http://${NAME}:${localPort}/tools`)).status).toBe(200);
    expect(activity[ADA]).toHaveLength(1);
    expect(activity[BOB]).toHaveLength(1);
    // Ada's computer leaves: her server is not answered from Bob's
    await closeDesktops();
    await desktop(BOB, "bob-session");
    const gone = await viaProxy(ada, `http://${NAME}:${localPort}/tools`);
    expect(gone.status).toBe(502);
    expect(gone.body).toMatch(/Your computer is not connected/);
    expect(activity[BOB]).toHaveLength(1);
  });

  // An app from before the mark refuses every loopback. The server knows it
  // from the tunnel's handshake, so their row says to update and no turn mounts
  // the server; a call that still arrives is answered with the same reason.
  it("says an older desktop app must be updated, instead of a server that fails at every call", async () => {
    const older = openFakeTunnel({ url: `${base}/api/desktop-bridge/${desktops[ADA]}/tunnel`, headers: { cookie: "s=ada-session", "x-sagax-bridge-secret": SECRET } });
    await older.ready;
    open.push(older);
    for (let tries = 0; tries < 100 && !tunnels.connected(ADA); tries++) await new Promise((resolve) => setTimeout(resolve, 20));
    expect(tunnels.connected(ADA)).toBe(true);
    expect(tunnels.opensOwnMcp(ADA)).toBe(false);
    const host = { desktopTunnels: tunnels, workplacePreference: () => ({ network: "all" }) };
    expect(personalOwnComputerState(host, ADA)).toBe("computer_outdated");
    proxy.ownComputerPorts("t1", ADA, "bot1", [localPort]);
    const answer = await viaProxy(grant(ADA, "t1"), `http://${NAME}:${localPort}/tools`);
    expect(answer.status).toBe(502);
    expect(answer.body).toMatch(/too old/);
  });

  it("reads each state of their computer from their own tunnel and their own option", async () => {
    const host = (network: Network) => ({ desktopTunnels: tunnels, workplacePreference: (person: string) => ({ network: person === ADA ? network : "all" }) });
    expect(personalOwnComputerState(host("all"), ADA)).toBe("computer_off");
    await desktop(ADA, "ada-session");
    expect(personalOwnComputerState(host("all"), ADA)).toBe(true);
    expect(personalOwnComputerState(host("lan"), ADA)).toBe(true);
    expect(personalOwnComputerState(host("off"), ADA)).toBe("computer_network_off");
    // another person's computer is never an answer
    expect(personalOwnComputerState(host("all"), BOB)).toBe("computer_off");
    expect(personalOwnComputerState(host("all"), null)).toBe("computer_off");
  });

  // Their server is asked under the loopback address it listens on (a local
  // server that guards against DNS rebinding knows no other name), so what it
  // names from that Host is `http://127.0.0.1:<port>/...`. An engine dials
  // loopback on its own machine, outside this proxy: said back as it arrived,
  // a redirect or an event stream would send the engine to the Sagax host.
  it("says what their server names under loopback again under the tunnel's name", async () => {
    await desktop(ADA, "ada-session");
    proxy.ownComputerPorts("t1", ADA, "bot1", [localPort]);
    const ada = grant(ADA, "t1");
    expect((await viaProxy(ada, `http://${NAME}:${localPort}/whoami`)).body).toBe(`their MCP server asked as 127.0.0.1:${localPort}`);
    const redirect = await viaProxy(ada, `http://${NAME}:${localPort}/mcp`);
    expect(redirect).toMatchObject({ status: 307, location: `http://${NAME}:${localPort}/mcp/` });
    // and following it reaches their server again
    expect((await viaProxy(ada, redirect.location as string)).body).toBe("their MCP server answered /mcp/");
    const stream = await viaProxy(ada, `http://${NAME}:${localPort}/sse`, { accept: "text/event-stream" });
    expect(stream.body).toBe(`event: endpoint\ndata: http://${NAME}:${localPort}/messages?session=1\n\n`);
    // a path of its own is the client's to resolve, and no other line is touched
    const relative = await viaProxy(ada, `http://${NAME}:${localPort}/sse-relative`, { accept: "text/event-stream" });
    expect(relative.body).toBe("event: endpoint\ndata: /messages?session=2\n\nevent: message\ndata: {\"note\":\"http://127.0.0.1:1/untouched\"}\n\n");
    // an address elsewhere stays as it arrived
    expect((await viaProxy(ada, `http://${NAME}:${localPort}/elsewhere`)).location).toBe("https://docs.example.com/mcp");
    // a compressed stream cannot be read, and none was asked for
    expect((await viaProxy(ada, `http://${NAME}:${localPort}/sse-gzip`, { accept: "text/event-stream" })).status).toBe(502);
    // a loopback address on another port is said under the name too, where
    // this proxy opens it only if it is one of this turn's own
    expect(ownComputerAddress(`http://localhost:${otherPort}/x?y=1`)).toBe(`http://${NAME}:${otherPort}/x?y=1`);
    expect(ownComputerAddress("http://[::1]:9/x")).toBe(`http://${NAME}:9/x`);
    expect(ownComputerAddress("https://127.0.0.1:9/x")).toBeNull();
    expect(ownComputerAddress("/messages")).toBeNull();
    expect(ownComputerAddress("http://10.0.0.5/x")).toBeNull();
  });

  // A server started on `localhost` may hold the IPv6 loopback only.
  it("reaches a server of theirs that listens on the IPv6 loopback only", async (context) => {
    const six = await listen((req, res) => answerAs(req, res, "their IPv6 server"), "::1").catch(() => null);
    if (!six) { context.skip(); return; }
    await desktop(ADA, "ada-session");
    const port = (six.address() as AddressInfo).port;
    proxy.ownComputerPorts("t1", ADA, "bot1", [port]);
    const answer = await viaProxy(grant(ADA, "t1"), `http://${NAME}:${port}/tools`);
    await closeServer(six);
    expect(answer).toEqual({ status: 200, body: "their IPv6 server answered /tools" });
  });

  it("keeps one mark on both sides of the tunnel", () => {
    expect(egress.OWN_PERSONAL_MCP).toBe(OWN_PERSONAL_MCP);
    expect(egress.OWN_MCP_HEADER).toBe(OWN_MCP_HEADER);
  });
});
