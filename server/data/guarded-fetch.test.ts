// The guarded fetch of the plugin site mark (#10491, #10498 rework): the
// addresses of THIS machine are refused even when they are public (the
// browser egress guard classes them "this-machine"), and the socket is
// pinned to the address the guard checked, so a DNS that would answer
// differently a second time cannot redirect the connection.
import { Readable } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { NetworkInterfaceInfo } from "node:os";
import { ownAddresses } from "../browser/egress/policy.ts";
import type { MediaProxyResolver, ResolvedAddress } from "../media/media-proxy-guard.ts";
import { type DownloadResponse, type DownloadTransport, GuardedOwnAddressError, guardedFetch } from "./guarded-fetch.ts";

const mocks = vi.hoisted(() => ({ requests: [] as Array<Record<string, unknown>> }));

// The machine's interfaces: two PUBLIC addresses the server itself holds.
const ownInterfaces: NodeJS.Dict<NetworkInterfaceInfo[]> = {
  en0: [{ address: "8.8.8.8", netmask: "255.255.255.0", family: "IPv4", mac: "00:00:00:00:00:00", internal: false, cidr: "8.8.8.8/24" }],
  en1: [{ address: "2606:2800:220:1:248:1893:25c8:1946", netmask: "", family: "IPv6", mac: "00:00:00:00:00:00", internal: false, cidr: null, scopeid: 0 }],
};
const own = ownAddresses(ownInterfaces);

// The real transport, observed: every request's options are captured and
// answered with an empty 200, so the pinning hook can be exercised.
vi.mock("node:https", () => ({
  request: (options: Record<string, unknown>, callback: (response: unknown) => void) => {
    mocks.requests.push(options);
    const stream = Readable.from([Buffer.alloc(0)]);
    Object.assign(stream, { statusCode: 200, headers: {} });
    queueMicrotask(() => callback(stream));
    return { on: () => {}, end: () => {} };
  },
}));

afterEach(() => {
  mocks.requests.length = 0;
});

/** A resolver from a fixed table; each name resolves once per call, so a
 * table entry can answer differently the second time (rebinding). */
function countingResolver(table: Record<string, string[]>): MediaProxyResolver & { calls: Record<string, number> } {
  const calls: Record<string, number> = {};
  return Object.assign(async (hostname: string) => {
    const found = table[hostname];
    if (!found) throw new Error("ENOTFOUND");
    calls[hostname] = (calls[hostname] ?? 0) + 1;
    return found.map((address) => ({ address, family: address.includes(":") ? 6 : 4 })) as ResolvedAddress[];
  }, { calls });
}

/** Records each request that went out. */
function transport() {
  const calls: string[] = [];
  const open: DownloadTransport = async (url) => {
    calls.push(url.href);
    const stream = Readable.from([Buffer.alloc(0)]);
    Object.assign(stream, { statusCode: 200, headers: {} });
    return stream as DownloadResponse;
  };
  return { calls, open };
}

describe("the addresses of this machine (#10498 rework)", () => {
  it("refuses a name that resolves to a public address the machine itself holds, before any request", async () => {
    const { calls, open } = transport();
    const dns = countingResolver({ "own4.example.test": ["8.8.8.8"], "own6.example.test": ["2606:2800:220:1:248:1893:25c8:1946"], "mixed.example.test": ["93.184.216.34", "8.8.8.8"] });
    for (const host of ["own4.example.test", "own6.example.test", "mixed.example.test"]) {
      await expect(guardedFetch(`https://${host}/i.png`, { transport: open, resolver: dns, own, maxBytes: 1024 })).rejects.toMatchObject({ name: "GuardedOwnAddressError", host });
    }
    expect(calls).toEqual([]);
  });

  it("passes a public address no interface of the machine holds", async () => {
    const { calls, open } = transport();
    const dns = countingResolver({ "elsewhere.example.test": ["93.184.216.34"] });
    const result = await guardedFetch("https://elsewhere.example.test/i.png", { transport: open, resolver: dns, own, maxBytes: 1024 });
    expect(result.status).toBe(200);
    expect(calls).toEqual(["https://elsewhere.example.test/i.png"]);
  });

  it("refuses a hop that redirects to an address of this machine", async () => {
    const { calls, open } = transport();
    const dns = countingResolver({ "notes.example.test": ["93.184.216.34"], "own4.example.test": ["8.8.8.8"] });
    const redirect = Object.assign(Readable.from([Buffer.alloc(0)]), { statusCode: 302, headers: { location: "https://own4.example.test/i.png" } }) as DownloadResponse;
    const hopping: DownloadTransport = async (url, address, signal) => (url.hostname === "notes.example.test" ? redirect : open(url, address, signal));
    await expect(guardedFetch("https://notes.example.test/i.png", { transport: hopping, resolver: dns, own, maxBytes: 1024 })).rejects.toBeInstanceOf(GuardedOwnAddressError);
    expect(calls).toEqual([]);
  });
});

describe("the socket is pinned to the checked address (#10498 rework)", () => {
  it("connects to the address the guard checked, even when a second resolution would answer differently", async () => {
    // the name answers 93.184.216.34 to the guard, and 1.1.1.1 to anything
    // that would ask DNS again: only the pin keeps the connection on the
    // checked address (remove it and the lookup hook is gone)
    let asked = 0;
    const dns: MediaProxyResolver = async () => {
      asked += 1;
      return [{ address: asked === 1 ? "93.184.216.34" : "1.1.1.1", family: 4 }] as ResolvedAddress[];
    };
    const result = await guardedFetch("https://rebind.example.test/i.png", { resolver: dns, maxBytes: 1024 });
    expect(result.status).toBe(200);
    expect(mocks.requests).toHaveLength(1);
    const options = mocks.requests[0]!;
    expect(options.hostname).toBe("rebind.example.test");
    const lookup = options.lookup as ((hostname: string, lookupOptions: { all?: boolean }, callback: (...args: unknown[]) => void) => void) | undefined;
    expect(lookup).toBeTypeOf("function");
    const all: unknown[] = [];
    lookup!("rebind.example.test", { all: true }, (...args) => all.push(args));
    expect(all).toEqual([[null, [{ address: "93.184.216.34", family: 4 }]]]);
    const single: unknown[] = [];
    lookup!("rebind.example.test", {}, (...args) => single.push(args));
    expect(single).toEqual([[null, "93.184.216.34", 4]]);
    // and the guard only ever asked once: nothing resolved the name a second time
    expect(asked).toBe(1);
  });
});