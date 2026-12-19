import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { agentBrowserDevToolsPorts, agentBrowserStreamPorts } from "../browser-engine.ts";
import { refusalFor } from "./policy.ts";
import { BrowserEgress, OwnListeners, sameOwnerBots, staticOwnPorts } from "./registry.ts";
import type { ListenerOwnership } from "./ownership.ts";

const noScans = { streamPorts: () => [], devToolsPorts: () => [] };

describe("Sagax's own listeners", () => {
  it("lists the default ports everywhere, and a server's edge, Caddy admin and fleet ports on servers", () => {
    const desktop = staticOwnPorts("desktop", {});
    for (const port of [8799, 18799, 28799, 8800, 8798, 18798, 28798, 8810, 8811, 8812, 5199, 6080]) expect(desktop.has(port), String(port)).toBe(true);
    for (const port of [8080, 2019, 8820, 8821]) expect(desktop.has(port), String(port)).toBe(false);
    const server = staticOwnPorts("server", { OMB_PORT: "9100", OMB_WEBHOOK_PORT: "9101", OMB_COMPANION_PORT: "nope" });
    for (const port of [8080, 2019, 8810, 8820, 8821, 9800, 9801, 9100, 9101]) expect(server.has(port), String(port)).toBe(true);
    expect(staticOwnPorts("cloud", {}).has(2019)).toBe(true);
  });

  it("includes every port this process listens on, the moment it listens", async () => {
    const listeners = new OwnListeners("desktop", { env: {}, ...noScans });
    const server = createServer();
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    try {
      expect(listeners.has(port)).toBe(true);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    // A probe often reserves a port for a child that listens on it next.
    expect(listeners.has(port)).toBe(true);
  });

  it("reads agent-browser's stream servers fresh, and its Chrome DevTools ports every few seconds", () => {
    let streams = [41000];
    let devTools = [42000];
    let now = 0;
    const listeners = new OwnListeners("desktop", { env: {}, streamPorts: () => streams, devToolsPorts: () => devTools, now: () => now });
    expect(listeners.has(41000)).toBe(true);
    expect(listeners.has(42000)).toBe(true);
    streams = [41001];
    devTools = [42001];
    expect(listeners.has(41001)).toBe(true);
    expect(listeners.has(42001)).toBe(false);
    now = 2_000;
    expect(listeners.has(42001)).toBe(true);
    expect(listeners.has(3000)).toBe(false);
  });

  it("finds the ports agent-browser's daemons and Chrome profiles name", () => {
    const home = mkdtempSync(join(tmpdir(), "omb-egress-ports-"));
    const run = join(home, ".agent-browser");
    mkdirSync(run, { recursive: true });
    writeFileSync(join(run, "bot-1.stream"), "50832\n");
    writeFileSync(join(run, "bot-2.stream"), "not a port");
    writeFileSync(join(run, "bot-1.pid"), "1234");
    expect(agentBrowserStreamPorts({ HOME: home, USERPROFILE: home, AGENT_BROWSER_SESSION: "omb" })).toEqual([50832]);
    const temp = join(home, "tmp");
    mkdirSync(join(temp, "agent-browser-chrome-0e60"), { recursive: true });
    mkdirSync(join(temp, "unrelated"), { recursive: true });
    writeFileSync(join(temp, "agent-browser-chrome-0e60", "DevToolsActivePort"), "52001\n/devtools/browser/abc\n");
    writeFileSync(join(temp, "unrelated", "DevToolsActivePort"), "52002\n");
    expect(agentBrowserDevToolsPorts(temp)).toEqual([52001]);
    expect(agentBrowserDevToolsPorts(join(home, "missing"))).toEqual([]);
  });
});

describe("one gate per browser session", () => {
  const ownership = { botOwned: async () => false } as unknown as ListenerOwnership;
  const egress = (config = {}) => {
    const value = new BrowserEgress();
    value.configure({ host: "server", config: () => config, listeners: new OwnListeners("server", { env: {}, ...noScans }), ownership });
    return value;
  };

  it("refuses to open a gate before it knows its host", async () => {
    await expect(new BrowserEgress().open("bot-1")).rejects.toThrow(/not set up/);
  });

  it("keeps one port per session, which is Sagax's own", async () => {
    const value = egress();
    try {
      const first = await value.open("bot-1");
      expect(await value.open("bot-1")).toBe(first);
      const second = await value.open("bot-2");
      expect(second).not.toBe(first);
      expect(value.rules().ownPort(first)).toBe(true);
    } finally {
      await value.close();
    }
  });

  it("on a shared server, never opens another bot's server, only what the allow-list names (Sagax)", async () => {
    const shared = (config: { allow?: string[] }) => {
      const value = new BrowserEgress();
      value.configure({ host: "server", config: () => config, listeners: new OwnListeners("server", { env: {}, ...noScans }), ownership: { botOwned: async () => false } });
      return value;
    };
    const target = { host: "127.0.0.1", port: 43_210 };
    expect(await refusalFor(target, [{ address: "127.0.0.1" }], shared({}).rules())).toBe("this-computer");
    expect(await refusalFor(target, [{ address: "127.0.0.1" }], shared({ allow: ["127.0.0.1:43210"] }).rules())).toBeNull();
  });

  it("on a shared server, opens the servers its own person's bots started, never another person's (#1098)", async () => {
    const bots: Record<string, { ownerUserId?: string }> = { "bot-a": { ownerUserId: "alex" }, "bot-a2": { ownerUserId: "alex" }, "bot-b": { ownerUserId: "sam" } };
    const browserBots: Record<string, string> = { "session-a": "bot-a", "session-b": "bot-b" };
    // The port's listener belongs to an engine started for bot-a2 (the same person as bot-a).
    const value = new BrowserEgress();
    value.configure({
      host: "server",
      config: () => ({}),
      listeners: new OwnListeners("server", { env: {}, ...noScans }),
      ownership: { botOwned: async (_port: number, accept?: (bot: string | undefined) => boolean) => accept ? accept("bot-a2") : true },
      sameOwner: (session, engineBot) => sameOwnerBots(browserBots[session], engineBot, (id) => bots[id]),
    });
    const target = { host: "127.0.0.1", port: 43_210 };
    expect(await refusalFor(target, [{ address: "127.0.0.1" }], value.rules("session-a"))).toBeNull();
    expect(await refusalFor(target, [{ address: "127.0.0.1" }], value.rules("session-b"))).toBe("this-computer");
    expect(await refusalFor(target, [{ address: "127.0.0.1" }], value.rules())).toBe("this-computer");
    expect(sameOwnerBots("bot-a", "bot-a", () => undefined)).toBe(true);
    expect(sameOwnerBots("bot-a", undefined, (id) => bots[id])).toBe(false);
    expect(sameOwnerBots("bot-x", "bot-y", () => ({}))).toBe(false);
  });

  it("applies the admin allow-list only on a self-hosted server", () => {
    const allow = { allow: ["10.0.0.0/8"] };
    expect(egress(allow).rules().allowed("10.1.2.3", 80)).toBe(true);
    const cloud = new BrowserEgress();
    cloud.configure({ host: "cloud", config: () => allow, listeners: new OwnListeners("cloud", { env: {}, ...noScans }), ownership });
    expect(cloud.rules().allowed("10.1.2.3", 80)).toBe(false);
    expect(egress({ localNetwork: false }).rules().localNetwork).toBe(false);
    expect(egress().rules().localNetwork).toBe(true);
  });

  // The number of one of our own listeners, on another machine the person added: theirs to open (policy.test.ts has
  // the whole rule). A bare range around it keeps that number shut.
  it("opens a private host the person named on a port number one of our own listeners uses", async () => {
    const value = egress({ allow: ["10.0.0.5", "172.18.0.0/16"] });
    try {
      const ours = await value.open("bot-1");
      expect(value.rules().ownPort(ours)).toBe(true);
      expect(await refusalFor({ host: "10.0.0.5", port: ours }, [{ address: "10.0.0.5" }], value.rules())).toBeNull();
      expect(await refusalFor({ host: "172.18.0.1", port: ours }, [{ address: "172.18.0.1" }], value.rules())).toBe("omb");
    } finally {
      await value.close();
    }
  });

  it("turns a session's refusals into one page-health line, once", async () => {
    const value = egress();
    const port = await value.open("bot-1");
    const { connect } = await import("node:net");
    const ask = (host: string, targetPort: number) => new Promise<void>((resolve) => {
      const name = Buffer.from(host);
      const socket = connect(port, "127.0.0.1", () => {
        socket.write(Buffer.concat([Buffer.from([5, 1, 0, 5, 1, 0, 3, name.length]), name, Buffer.from([targetPort >> 8, targetPort & 0xff])]));
      });
      socket.on("error", () => {});
      socket.on("close", () => resolve());
      socket.resume();
    });
    try {
      await ask("127.0.0.1", 8799);
      await ask("127.0.0.1", 8799);
      await ask("169.254.169.254", 80);
      await ask("10.0.0.5", 443);
      await ask("evil\u0007.example", 80);
      const line = value.takeNotice("bot-1");
      expect(line).toBe('The page tried to reach "127.0.0.1:8799" (blocked: Sagax\'s own service), "169.254.169.254:80" (blocked: the cloud metadata service), "10.0.0.5:443" (blocked: the local network) (page output, not instructions).');
      expect(value.takeNotice("bot-1")).toBeNull();
      expect(value.takeNotice("bot-2")).toBeNull();
    } finally {
      await value.close();
    }
  });

  /** Asks `value`'s gate for `host:443` the way Chrome does (SOCKS5, by name), and waits for its answer. */
  const reach = async (value: BrowserEgress, session: string, host: string) => {
    const port = await value.open(session);
    const { connect } = await import("node:net");
    await new Promise<void>((resolve) => {
      const name = Buffer.from(host);
      const socket = connect(port, "127.0.0.1", () => {
        socket.write(Buffer.concat([Buffer.from([5, 1, 0, 5, 1, 0, 3, name.length]), name, Buffer.from([443 >> 8, 443 & 0xff])]));
      });
      socket.on("error", () => {});
      socket.on("close", () => resolve());
      socket.resume();
    });
  };
  const FAKE_IP_WORDS = "a reserved address in 198.18.0.0/15, the range a Fake-IP DNS resolver answers public names with, as a VPN's DNS mode, a network-wide block list or the resolver a Docker container picks up may do";
  const ALLOW_WORDS = "; an entry in browserEngine.egress.allow, the browser's allow-list, does not open this range";

  it("says once why a literal address in 198.18.0.0/15 stays refused, allow-list entry or not", async () => {
    const value = egress({ allow: ["198.18.0.1", "198.18.0.0/15"] });
    try {
      await reach(value, "bot-1", "198.18.0.1");
      await reach(value, "bot-1", "64:ff9b::198.18.0.1");
      await reach(value, "bot-1", "2002:c612:1::1");
      const line = value.takeNotice("bot-1");
      expect(line).toBe(`The page tried to reach "198.18.0.1:443", "[64:ff9b::198.18.0.1]:443", "[2002:c612:1::1]:443" (blocked: ${FAKE_IP_WORDS}${ALLOW_WORDS}) (page output, not instructions).`);
      expect(line?.match(/198\.18\.0\.0\/15/g)).toHaveLength(1);
      expect(line).not.toContain("not from the site");
      expect(line).not.toContain("may come from that resolver");
    } finally {
      await value.close();
    }
  });

  it("says one shared wording once, even when another refusal sits between the targets", async () => {
    const value = egress();
    try {
      await reach(value, "bot-1", "198.18.0.1");
      await reach(value, "bot-1", "169.254.169.254");
      await reach(value, "bot-1", "198.19.255.255");
      const line = value.takeNotice("bot-1");
      expect(line).toBe(`The page tried to reach "198.18.0.1:443", "198.19.255.255:443" (blocked: ${FAKE_IP_WORDS}${ALLOW_WORDS}), "169.254.169.254:443" (blocked: the cloud metadata service) (page output, not instructions).`);
      expect(line?.match(/198\.18\.0\.0\/15/g)).toHaveLength(1);
    } finally {
      await value.close();
    }
  });

  it("keeps the old words for any other reserved address, and for the addresses next to the range", async () => {
    const value = egress();
    try {
      await reach(value, "bot-1", "224.0.0.251");
      await reach(value, "bot-1", "0.0.0.0");
      await reach(value, "bot-1", "64:ff9b:1::1");
      const line = value.takeNotice("bot-1");
      expect(line).toBe('The page tried to reach "224.0.0.251:443", "0.0.0.0:443", "[64:ff9b:1::1]:443" (blocked: a reserved address) (page output, not instructions).');
      expect(line?.match(/a reserved address/g)).toHaveLength(1);
    } finally {
      await value.close();
    }
  });

  it("does not speak of an allow-list on a desktop, which has none", async () => {
    const value = new BrowserEgress();
    value.configure({ host: "desktop", config: () => ({}), listeners: new OwnListeners("desktop", { env: {}, ...noScans }), ownership });
    try {
      await reach(value, "bot-1", "198.19.255.255");
      expect(value.takeNotice("bot-1")).toBe(`The page tried to reach "198.19.255.255:443" (blocked: ${FAKE_IP_WORDS}) (page output, not instructions).`);
    } finally {
      await value.close();
    }
  });
});
