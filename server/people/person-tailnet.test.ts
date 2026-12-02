// The tailnet node of #5795 (D-20261130-005), one per person. These cases read
// the two rules that decision sets: the person's bots reach their own tailnet,
// and no other person reaches it (isolation between persons). The node itself is a double here;
// the process behind it is person-tailnet-node.ts.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { PersonTailnet, PersonTailnetError, personalUrlUsesTailnet, type TailnetNodeHandle, type TailnetNodeHost } from "./person-tailnet.ts";
import { TailnetNodeFailure } from "./person-tailnet-node.ts";
import { principalDir } from "./person-connections.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const key = { kind: "key" as const, key: Buffer.alloc(32, 7) };
const AUTH_KEY = "tskey-auth-SECRETd7f2";

interface Started {
  principalId: string;
  stateDir: string;
  authKey: string;
  hostname: string;
  stopped: boolean;
  handle: TailnetNodeHandle;
}

/** A node double: it answers with a loopback proxy per person, so a test can
 * see whose proxy a mount would get. */
function fakeHost(outcome: { device?: TailnetNodeHandle["device"]; fail?: Error; proxyFor?: (principalId: string) => string } = {}) {
  const started: Started[] = [];
  const host: TailnetNodeHost = {
    async start(input) {
      if (outcome.fail) throw outcome.fail;
      const handle: TailnetNodeHandle = {
        proxyUrl: outcome.proxyFor ? outcome.proxyFor(input.principalId) : `http://127.0.0.1:${10_500 + started.length}`,
        device: outcome.device ?? { name: `sagax-${input.principalId}`, addresses: ["100.64.9.9"] },
        stop: async () => {
          const record = started.find((entry) => entry.handle === handle);
          if (record) record.stopped = true;
        },
      };
      started.push({ ...input, stopped: false, handle });
      return handle;
    },
  };
  return { host, started };
}

function tailnet(host: TailnetNodeHost) {
  const dir = mkdtempSync(join(tmpdir(), "sagax-tailnet-"));
  dirs.push(dir);
  mkdirSync(join(dir, "principals"), { recursive: true });
  return { dir, tailnet: new PersonTailnet(dir, { keySource: () => key, host }) };
}

describe("a person's tailnet node", () => {
  it("joins with their key, in their own folder, and offers their proxy", async () => {
    const { host, started } = fakeHost();
    const { dir, tailnet: service } = tailnet(host);
    const view = await service.connect("pr_alice", { authKey: AUTH_KEY, hostname: "study-nas" });

    expect(view.phase).toBe("connected");
    expect(view.proxied).toBe(true);
    expect(view.device?.addresses).toEqual(["100.64.9.9"]);
    expect(service.connected("pr_alice")).toBe(true);

    // One node per person, inside that person's own folder: never a shared
    // node for the whole server.
    expect(started).toHaveLength(1);
    expect(started[0]!.principalId).toBe("pr_alice");
    expect(started[0]!.stateDir).toBe(join(principalDir(dir, "pr_alice"), "tailnet"));
    expect(started[0]!.hostname).toBe("study-nas");

    // The key travels to the node, and the store holds it sealed.
    expect(started[0]!.authKey).toBe(AUTH_KEY);
    const sealed = readFileSync(join(principalDir(dir, "pr_alice"), "tailnet.enc"), "utf8");
    expect(sealed).not.toContain("SECRETd7f2");
    expect(JSON.stringify(view)).not.toContain("SECRETd7f2");
  });

  it("is nobody else's tailnet", async () => {
    const { host } = fakeHost({ proxyFor: (principalId) => `http://127.0.0.1:${principalId === "pr_alice" ? 10_501 : 10_502}` });
    const { tailnet: service } = tailnet(host);
    await service.connect("pr_alice", { authKey: AUTH_KEY });

    // Their own bots reach their tailnet through their own node.
    expect(service.proxyFor("pr_alice")).toBe("http://127.0.0.1:10501");
    // Another person, on the same server, has no node at all: their own
    // tailnet URL is never sent through theirs.
    expect(service.proxyFor("pr_bob")).toBeUndefined();
    expect(service.connected("pr_bob")).toBe(false);
    expect(personalUrlUsesTailnet("http://study-nas.tailx.ts.net:8301/mcp", service.proxyFor("pr_alice")))
      .toBe("http://127.0.0.1:10501");
    expect(personalUrlUsesTailnet("http://study-nas.tailx.ts.net:8301/mcp", service.proxyFor("pr_bob")))
      .toBeNull();
    // A public address never goes through a tailnet node, not even their own.
    expect(personalUrlUsesTailnet("https://mcp.example.com/mcp", service.proxyFor("pr_alice"))).toBeNull();

    // And a second person's node is its own, on its own proxy.
    await service.connect("pr_bob", { authKey: "tskey-auth-OTHERk9m2" });
    expect(service.proxyFor("pr_bob")).toBe("http://127.0.0.1:10502");
    expect(service.proxyFor("pr_alice")).toBe("http://127.0.0.1:10501");
  });

  it("waits for a tailnet admin without pretending to be connected", async () => {
    const { host } = fakeHost({ device: { name: "sagax-pr_alice", addresses: [], pendingApproval: true } });
    const { tailnet: service } = tailnet(host);
    const view = await service.connect("pr_alice", { authKey: AUTH_KEY });
    expect(view.proxied).toBe(false);
    expect(service.proxyFor("pr_alice")).toBeUndefined();
    expect(view.error).toMatch(/admin/i);
  });

  it("says a plain reason when Tailscale refuses, and never repeats the key", async () => {
    const { host } = fakeHost({ fail: new Error("invalid auth key tskey-auth-SECRETd7f2 for this tailnet") });
    const { tailnet: service } = tailnet(host);
    const failure = await service.connect("pr_alice", { authKey: AUTH_KEY }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(PersonTailnetError);
    const message = (failure as PersonTailnetError).message;
    expect((failure as PersonTailnetError).code).toBe("node_failed");
    expect(message).toMatch(/fresh/i);
    expect(message).not.toContain("SECRETd7f2");
    expect(service.status("pr_alice").error).toBe(message);
    expect(JSON.stringify(service.status("pr_alice"))).not.toContain("SECRETd7f2");
  });

  it("names a missing Tailscale as missing, not as a bad key", async () => {
    const { host } = fakeHost({ fail: new TailnetNodeFailure("not-installed", "jc: tailscaled was not found") });
    const { tailnet: service } = tailnet(host);
    const failure = await service.connect("pr_alice", { authKey: AUTH_KEY }).catch((error: unknown) => error);
    expect((failure as PersonTailnetError).message).toMatch(/not installed/i);
    expect(service.status("pr_alice").phase).toBe("error");
  });

  it("refuses a key that is not an auth key, before starting anything", async () => {
    const { host, started } = fakeHost();
    const { tailnet: service } = tailnet(host);
    await expect(service.connect("pr_alice", { authKey: "hunter2" })).rejects.toThrow(/tskey-auth-/);
    expect(started).toHaveLength(0);
  });

  it("leaves the tailnet and forgets the key", async () => {
    const { host, started } = fakeHost();
    const { dir, tailnet: service } = tailnet(host);
    await service.connect("pr_alice", { authKey: AUTH_KEY });
    const view = await service.disconnect("pr_alice");
    expect(view.phase).toBe("disconnected");
    expect(started[0]!.stopped).toBe(true);
    expect(service.proxyFor("pr_alice")).toBeUndefined();
    expect(service.status("pr_alice")).toEqual({ phase: "disconnected", device: null, hint: null, error: null, proxied: false });
    expect(existsSync(join(principalDir(dir, "pr_alice"), "tailnet.enc"))).toBe(false);
  });

  it("replaces its own node on a second connect, and never starts two", async () => {
    const { host, started } = fakeHost();
    const { tailnet: service } = tailnet(host);
    await service.connect("pr_alice", { authKey: AUTH_KEY });
    await service.connect("pr_alice", { authKey: "tskey-auth-SECONDa1b2" });
    expect(started).toHaveLength(2);
    expect(started[0]!.stopped).toBe(true);
    expect(started[1]!.authKey).toBe("tskey-auth-SECONDa1b2");
    expect(service.proxyFor("pr_alice")).toBe("http://127.0.0.1:10501");
    await service.stopAll();
    expect(service.proxyFor("pr_alice")).toBeUndefined();
  });

  it("keeps a stored key across a restart without calling it connected", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sagax-tailnet-"));
    dirs.push(dir);
    mkdirSync(join(dir, "principals"), { recursive: true });
    const first = fakeHost();
    const a = new PersonTailnet(dir, { keySource: () => key, host: first.host });
    await a.connect("pr_alice", { authKey: AUTH_KEY });
    // A new launch: the key is still saved, no node is running yet.
    const second = fakeHost();
    const b = new PersonTailnet(dir, { keySource: () => key, host: second.host });
    const view = b.status("pr_alice");
    expect(view.phase).toBe("disconnected");
    expect(view.proxied).toBe(false);
    expect(view.hint).toBe("d7f2");
    expect(view.device?.name).toBe("sagax-pr_alice");
    expect(JSON.stringify(view)).not.toContain("SECRETd7f2");
  });
});
