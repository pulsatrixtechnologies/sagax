// My devices (2026-11-07): every Sagax desktop signed in to the account is
// one of the person's devices, with a per-device access level for bots
// (always, ask, never) that holds across reconnects and server restarts.
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DESKTOP_DEVICE_OFFLINE, DesktopBridges, type DesktopBridgeOperation, type DesktopBridgeRegistration } from "./desktop-bridge.ts";
import { isOwnerOnlyProtected } from "../owner-only-acl.ts";

const ADA = "pr_11111111-1111-4111-8111-111111111111";
const BOB = "pr_22222222-2222-4222-8222-222222222222";
const secret = "c".repeat(64);
const registration = (name: string, platform: DesktopBridgeRegistration["platform"] = "darwin"): DesktopBridgeRegistration => ({
  id: randomUUID(), name, platform, attachmentsDir: "/var/folders/x/T/Sagax/attachments",
  capabilities: { shell: true, files: true, fetch: true, browser: true, computer: false, localVm: true },
});
const shell: DesktopBridgeOperation = { action: "run_command", command: "echo hi" } as DesktopBridgeOperation;
const folders: string[] = [];
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }); });

function setup(file?: string) {
  let at = 1_000_000;
  const bridges = new DesktopBridges((session) => (session.startsWith("ada") ? ADA : session.startsWith("bob") ? BOB : null), () => at, undefined, undefined, file);
  const mac = registration("Work MacBook");
  const mini = registration("Mac mini");
  bridges.register(mac, "ada-1", secret);
  at += 10;
  bridges.register(mini, "ada-2", secret);
  bridges.register(registration("Bob PC", "win32"), "bob-1", secret);
  return { bridges, mac, mini, later: (ms: number) => { at += ms; } };
}

describe("the person's devices", () => {
  it("lists every desktop of the person, this one first, never another person's", () => {
    const { bridges } = setup();
    const devices = bridges.devices(ADA, "ada-1");
    expect(devices.map((device) => [device.name, device.current, device.online, device.access, device.kind])).toEqual([
      ["Work MacBook", true, true, "always", "computer"],
      ["Mac mini", false, true, "always", "computer"],
    ]);
    expect(bridges.devices(BOB, "bob-1").map((device) => device.name)).toEqual(["Bob PC"]);
    expect(bridges.status(ADA).every((entry) => entry.access === "always")).toBe(true);
  });

  it("refuses an unknown access level and another person's device", () => {
    const { bridges } = setup();
    expect(() => bridges.setAccess(ADA, "mac mini", "sometimes" as never)).toThrow(/access/);
    expect(() => bridges.setAccess(BOB, "mac mini", "never")).toThrow(/not in your list/);
  });

  it("Never allow: the device leaves the bots' choice and a request naming it is refused", async () => {
    const { bridges, mac, mini } = setup();
    expect(bridges.current(ADA)?.id).toBe(mini.id);
    bridges.setAccess(ADA, "Mac mini", "never");
    expect(bridges.current(ADA)?.id).toBe(mac.id);
    expect(bridges.status(ADA).find((entry) => entry.id === mini.id)?.access).toBe("never");
    await expect(bridges.request(ADA, shell, () => true, undefined, mini.id)).rejects.toMatchObject({ code: "access_never", status: 403 });
    bridges.setAccess(ADA, "Work MacBook", "never");
    expect(bridges.connected(ADA)).toBe(false);
  });

  it("Ask every time: a bot's request waits on the approval, a denial runs nothing", async () => {
    const { bridges, mini } = setup();
    bridges.setAccess(ADA, mini.id, "ask");
    const asked: Array<{ name: string; botId: string }> = [];
    let answer = false;
    bridges.setAskHook(async ({ device, context }) => { asked.push({ name: device.name, botId: context.botId }); return answer; });
    await expect(bridges.request(ADA, shell, () => true, undefined, undefined, { botId: "b1", threadId: "t1" })).rejects.toMatchObject({ code: "access_denied" });
    expect(asked).toEqual([{ name: "Mac mini", botId: "b1" }]);
    answer = true;
    const pending = bridges.request(ADA, shell, () => true, undefined, undefined, { botId: "b1", threadId: "t1" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const job = await bridges.poll(mini.id, "ada-2", secret, 0);
    expect(job?.operation).toEqual(shell);
    bridges.complete(mini.id, "ada-2", secret, job!.id, { ok: true });
    await expect(pending).resolves.toEqual({ ok: true });
  });

  it("M-20261119-034: two Macs in Always allow, the old one connected last and silent for hours: a bot reads and runs on the Mac online, no card, never for another person", async () => {
    let at = 1_000_000;
    const bridges = new DesktopBridges((session) => (session.startsWith("ada") ? ADA : session.startsWith("bob") ? BOB : null), () => at);
    const mac = registration("Jean-Example-Macbook-Pro.local");
    const old = registration("JeanExampleMBP.localdomain");
    bridges.register(mac, "ada-now", secret);
    at += 10;
    bridges.register(old, "ada-old", secret);
    bridges.setAccess(ADA, mac.id, "always");
    bridges.setAccess(ADA, old.id, "always");
    at += 3 * 60 * 60_000;
    bridges.register(mac, "ada-now", secret); // its app keeps polling
    expect(bridges.devices(ADA).map((device) => [device.name, device.online, device.access])).toEqual([
      ["Jean-Example-Macbook-Pro.local", true, "always"], ["JeanExampleMBP.localdomain", false, "always"],
    ]);
    expect(bridges.current(ADA)?.id).toBe(mac.id);
    bridges.setAskHook(async () => { throw new Error("Always allow raised a card"); });
    const context = { botId: "b1", threadId: "t1" };
    const read: DesktopBridgeOperation = { action: "read_file", path: "~/notes.md", max_bytes: 1000, encoding: "utf8" };
    for (const operation of [read, shell]) {
      const pending = bridges.request(ADA, operation, () => true, undefined, undefined, context);
      await new Promise((resolve) => setTimeout(resolve, 0));
      const job = await bridges.poll(mac.id, "ada-now", secret, 0);
      expect(job?.operation).toEqual(operation);
      bridges.complete(mac.id, "ada-now", secret, job!.id, { content: [{ type: "text", text: "ok" }] });
      await expect(pending).resolves.toEqual({ content: [{ type: "text", text: "ok" }] });
    }
    await expect(bridges.request(BOB, shell, () => true, undefined, undefined, context)).rejects.toMatchObject({ code: "not_connected" });
    await expect(bridges.request(BOB, shell, () => true, undefined, mac.id, context)).rejects.toMatchObject({ code: "not_connected" });
    expect(await bridges.poll(mac.id, "ada-now", secret, 0)).toBeNull();
  });

  it("a path to the person's private network follows the same rule and card, for them only (#9928)", async () => {
    const { bridges, mini } = setup();
    const turn = { botId: "b1", threadId: "t1" };
    const asked = vi.fn(async () => true);
    bridges.setAskHook(asked);
    expect(await bridges.allows(ADA, mini.id, turn)).toBe(true);
    expect(asked).not.toHaveBeenCalled();
    bridges.setAccess(ADA, mini.id, "ask");
    expect(await bridges.allows(ADA, mini.id, turn)).toBe(true);
    asked.mockResolvedValueOnce(false);
    expect(await bridges.allows(ADA, mini.id, turn)).toBe(false);
    bridges.setAccess(ADA, mini.id, "never");
    expect(await bridges.allows(ADA, mini.id, turn)).toBe(false);
    expect(asked).toHaveBeenCalledTimes(2);
    bridges.setAccess(ADA, mini.id, "always");
    expect(await bridges.allows("pr_99999999-9999-4999-8999-999999999999", mini.id, turn)).toBe(false);
    expect(await bridges.allows(null, mini.id, turn)).toBe(false);
  });

  it("honors a device revocation while a bot approval is pending", async () => {
    const { bridges, mini } = setup();
    bridges.setAccess(ADA, mini.id, "ask");
    bridges.setAskHook(async () => {
      bridges.setAccess(ADA, mini.id, "never");
      return true;
    });
    await expect(bridges.request(ADA, shell, () => true, undefined, mini.id, { botId: "b1", threadId: "t1" }))
      .rejects.toMatchObject({ code: "access_never" });
    expect(await bridges.poll(mini.id, "ada-2", secret, 0)).toBeNull();
  });

  it("keeps the access and the last presence across a reconnect and a server restart", () => {
    const folder = mkdtempSync(join(tmpdir(), "sagax-devices-")); folders.push(folder);
    const file = join(folder, "devices.json");
    const first = setup(file);
    first.bridges.setAccess(ADA, "Mac mini", "ask");
    // the app restarts: a new registration id, same computer
    const again = registration("Mac mini");
    first.bridges.register(again, "ada-2", secret);
    expect(first.bridges.devices(ADA, "ada-2").find((device) => device.name === "Mac mini")?.access).toBe("ask");
    const restarted = new DesktopBridges((session) => (session.startsWith("ada") ? ADA : null), () => 9_000_000, undefined, undefined, file);
    const remembered = restarted.devices(ADA, "ada-9");
    expect(remembered.map((device) => [device.name, device.online, device.access])).toEqual([
      ["Mac mini", false, "ask"],
      ["Work MacBook", false, "always"],
    ]);
    expect(remembered[0]!.lastSeenAt).toBeGreaterThan(0);
    expect(remembered[0]!.desktopId).toBeNull();
  });

  it("forgets a removed device", () => {
    const { bridges, mini, later } = setup();
    bridges.setAccess(ADA, "Mac mini", "never");
    later(60_000);
    bridges.register(registration("Work MacBook"), "ada-1", secret);
    bridges.remove(ADA, mini.id);
    expect(bridges.devices(ADA, "ada-1").map((device) => device.name)).toEqual(["Work MacBook"]);
  });
});

describe("a remembered computer", () => {
  it("can be removed while its app is closed and the server restarted", () => {
    const folder = mkdtempSync(join(tmpdir(), "sagax-devices-")); folders.push(folder);
    const file = join(folder, "devices.json");
    setup(file);
    const restarted = new DesktopBridges((session) => (session.startsWith("ada") ? ADA : null), () => 9_000_000, undefined, undefined, file);
    restarted.remove(ADA, "mac mini");
    expect(restarted.devices(ADA).map((device) => device.name)).toEqual(["Work MacBook"]);
  });
});

// M-20261129-036: a turn that named one of the person's computers works on
// that machine. The bridge could already route to a desktop id; what was
// missing was that anything ever named one.
describe("the computer a turn named by name", () => {
  it("gives the turn that desktop, not the one that connected last", async () => {
    const { bridges, mac, mini } = setup();
    // "Mac mini" connected last, so it is the one an unnamed turn would get
    expect(bridges.current(ADA)?.id).toBe(mini.id);
    expect(bridges.deviceIdFor(ADA, "work macbook")).toBe(mac.id);
    expect(bridges.deviceIdFor(ADA, "Mac mini")).toBe(mini.id);
    const answer = bridges.request(ADA, shell, () => true, undefined, bridges.deviceIdFor(ADA, "Work MacBook"));
    expect(await bridges.poll(mini.id, "ada-2", secret, 10)).toBeNull();
    const job = await bridges.poll(mac.id, "ada-1", secret, 10);
    expect(job?.operation).toEqual(shell);
    bridges.complete(mac.id, "ada-1", secret, job!.id, { stdout: "hi" });
    await expect(answer).resolves.toEqual({ stdout: "hi" });
  });

  it("answers that the computer they named is asleep, and runs nothing", async () => {
    const folder = mkdtempSync(join(tmpdir(), "sagax-devices-")); folders.push(folder);
    const { bridges } = setup(join(folder, "devices.json"));
    bridges.closeSession("ada-2");
    expect(bridges.devices(ADA).find((device) => device.name === "Mac mini")?.online).toBe(false);
    const routed = bridges.deviceIdFor(ADA, "Mac mini");
    expect(routed).toBe(DESKTOP_DEVICE_OFFLINE);
    await expect(bridges.request(ADA, shell, () => true, undefined, routed))
      .rejects.toMatchObject({ code: "not_connected", message: expect.stringMatching(/not connected right now/) });
    // their other computer is up and idle: nothing ran there instead
    const idle = bridges.status(ADA).find((desktop) => desktop.name === "Work MacBook");
    expect(idle?.online).toBe(true);
    expect(idle?.busy).toBe(false);
  });

  it("keeps the usual desktop for a computer they dropped from their list, and for no name at all", () => {
    const { bridges, mini } = setup();
    expect(bridges.deviceIdFor(ADA, "un poste quelle na jamais eu")).toBeUndefined();
    expect(bridges.deviceIdFor(ADA, undefined)).toBeUndefined();
    expect(bridges.deviceIdFor(null, "mac mini")).toBeUndefined();
    // a computer of hers by name, never one of Bob's, even when it is the
    // only one his bots would otherwise reach
    expect(bridges.deviceIdFor(BOB, "mac mini")).toBeUndefined();
    expect(mini.id).toBeTruthy();
  });

  it("refuses a computer closed to bots by name, and still routes one set to Ask", async () => {
    const { bridges, mini } = setup();
    bridges.setAccess(ADA, "mac mini", "never");
    const answer = bridges.request(ADA, shell, () => true, undefined, bridges.deviceIdFor(ADA, "Mac mini"));
    await expect(answer).rejects.toMatchObject({ code: "access_never" });
    bridges.setAccess(ADA, "mac mini", "always");
    const routed = bridges.request(ADA, shell, () => true, undefined, bridges.deviceIdFor(ADA, "Mac mini"));
    const job = await bridges.poll(mini.id, "ada-2", secret, 10);
    bridges.complete(mini.id, "ada-2", secret, job!.id, { stdout: "hi" });
    await expect(routed).resolves.toEqual({ stdout: "hi" });
  });
});

// 2026-12-06: macOS names a computer after the network it is on
// ("ADA-MBP.localdomain" at home, "Ada-MacBook.local" elsewhere). Each name
// used to be a computer of its own: two rows for one Mac, the person's words
// pointing at the one asleep, and its access level back at Always allow.
describe("one computer under another name", () => {
  const named = (name: string, aliases: string[]): DesktopBridgeRegistration => ({ ...registration(name), aliases });

  it("folds the rows of its other names into one, keeping the stricter access and the name the person gave it", () => {
    const folder = mkdtempSync(join(tmpdir(), "sagax-devices-")); folders.push(folder);
    const file = join(folder, "devices.json");
    let at = 1_000_000;
    const bridges = new DesktopBridges((session) => (session.startsWith("ada") ? ADA : session.startsWith("bob") ? BOB : null), () => at, join(folder, "labels.json"), join(folder, "apps.json"), file);
    const home = registration("ADA-MBP.localdomain");
    bridges.register(home, "ada-1", secret);
    bridges.setAccess(ADA, "ADA-MBP.localdomain", "ask");
    bridges.rename(ADA, "ADA-MBP.localdomain", "Mon portable");
    bridges.disconnect(home.id, "ada-1", secret);
    at += 60_000;
    bridges.register(registration("Ada-MacBook.local"), "ada-1", secret);
    bridges.setAccess(ADA, "Ada-MacBook.local", "never");
    bridges.register(registration("Bob PC", "win32"), "bob-1", secret);
    at += 60_000;
    // the app now registers under the name the person gave the Mac, and says
    // which network names it had
    const stable = named("Ada's MacBook Pro", ["ADA-MBP.localdomain", "Ada-MacBook.local"]);
    bridges.register(stable, "ada-1", secret);
    const rows = bridges.devices(ADA, "ada-1");
    expect(rows.map((row) => [row.key, row.name, row.online, row.access])).toEqual([["ada's macbook pro", "Mon portable", true, "never"]]);
    expect(rows[0]!.desktopId).toBe(stable.id);
    // another person's computer is never touched
    expect(bridges.devices(BOB).map((row) => row.name)).toEqual(["Bob PC"]);
    // and it holds after a server restart
    const restarted = new DesktopBridges((session) => (session.startsWith("ada") ? ADA : null), () => at, join(folder, "labels.json"), join(folder, "apps.json"), file);
    expect(restarted.devices(ADA).map((row) => [row.key, row.name, row.access])).toEqual([["ada's macbook pro", "Mon portable", "never"]]);
  });

  it("folds the name its own session last connected under, with no aliases from an older app", () => {
    const { bridges } = setup();
    bridges.setAccess(ADA, "Work MacBook", "ask");
    // the app was killed, then came back under its new network name
    bridges.register(registration("Work-MacBook.lan"), "ada-1", secret);
    expect(bridges.devices(ADA, "ada-1").map((row) => [row.key, row.online, row.access])).toEqual([
      ["work-macbook.lan", true, "ask"],
      ["mac mini", true, "always"],
    ]);
  });

  it("folds the rows an older app leaves under its network names, by the app that left them, across a server restart", () => {
    const folder = mkdtempSync(join(tmpdir(), "sagax-devices-")); folders.push(folder);
    const file = join(folder, "devices.json");
    let at = 1_000_000;
    const first = new DesktopBridges((session) => (session.startsWith("ada") ? ADA : null), () => at, undefined, undefined, file);
    const home = registration("ADA-MBP.localdomain");
    first.register(home, "ada-app", secret);
    first.setAccess(ADA, "ADA-MBP.localdomain", "ask");
    first.disconnect(home.id, "ada-app", secret);
    // another Mac of hers, another app: never folded
    first.register(registration("Studio"), "ada-studio", secret);
    at += 60_000;
    // the same app on another network: no aliases from an older app, one row still
    const road = registration("Ada-MacBook.local");
    first.register(road, "ada-app", secret);
    expect(first.devices(ADA, "ada-app").map((row) => [row.key, row.online, row.access])).toEqual([
      ["ada-macbook.local", true, "ask"],
      ["studio", false, "always"],
    ]);
    first.disconnect(road.id, "ada-app", secret);
    // the file keeps a one-way tag of the app, never its session
    expect(readFileSync(file, "utf8")).not.toContain("ada-app");
    const restarted = new DesktopBridges((session) => (session.startsWith("ada") ? ADA : null), () => at + 60_000, undefined, undefined, file);
    restarted.register(registration("ADA-MBP.localdomain"), "ada-app", secret);
    expect(restarted.devices(ADA, "ada-app").map((row) => [row.key, row.online, row.access])).toEqual([
      ["ada-mbp.localdomain", true, "ask"],
      ["studio", false, "always"],
    ]);
  });

  it("never folds another computer of theirs that is connected under that name", () => {
    const { bridges, mini } = setup();
    bridges.register(named("Ada's MacBook Pro", ["Mac mini"]), "ada-3", secret);
    const rows = bridges.devices(ADA, "ada-3");
    expect(rows.map((row) => row.key).sort()).toEqual(["ada's macbook pro", "mac mini", "work macbook"]);
    expect(rows.find((row) => row.key === "mac mini")?.desktopId).toBe(mini.id);
  });
});

describe("the person's preference order (D-20261207-056)", () => {
  it("ranks the saved order ahead of the most recent connection, and the device list keeps its sort", async () => {
    const { bridges, mac, mini } = setup();
    expect(bridges.current(ADA)?.id).toBe(mini.id);
    bridges.setOrder(ADA, ["computer:work macbook", "computer:mac mini", "cloud"]);
    expect(bridges.current(ADA)?.id).toBe(mac.id);
    expect(bridges.devices(ADA, "ada-1").map((device) => device.key)).toEqual(["work macbook", "mac mini"]);
    expect(bridges.orderOf(ADA)).toEqual(["computer:work macbook", "computer:mac mini", "cloud"]);
    const pending = bridges.request(ADA, shell, () => true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const job = await bridges.poll(mac.id, "ada-1", secret, 0);
    expect(job?.operation).toEqual(shell);
    bridges.complete(mac.id, "ada-1", secret, job!.id, { ok: true });
    await expect(pending).resolves.toEqual({ ok: true });
    bridges.disconnect(mac.id, "ada-1", secret);
    expect(bridges.current(ADA)?.id).toBe(mini.id);
  });

  it("keeps a folded name at the same rank and drops a removed computer", () => {
    const { bridges, mac } = setup();
    bridges.setOrder(ADA, ["computer:work macbook", "computer:mac mini", "cloud"]);
    bridges.disconnect(mac.id, "ada-1", secret);
    bridges.register(registration("Work-MacBook.lan"), "ada-1", secret);
    expect(bridges.orderOf(ADA)).toEqual(["computer:work-macbook.lan", "computer:mac mini", "cloud"]);
    bridges.disconnect(bridges.current(ADA)!.id, "ada-1", secret);
    bridges.remove(ADA, "work-macbook.lan");
    expect(bridges.orderOf(ADA)).toEqual(["computer:mac mini", "cloud"]);
  });

  it("refuses another person's computer and stores the file for the owner only", () => {
    const folder = mkdtempSync(join(tmpdir(), "sagax-order-"));
    folders.push(folder);
    let at = 1_000_000;
    const file = join(folder, "order.json");
    const bridges = new DesktopBridges((session) => (session.startsWith("ada") ? ADA : session.startsWith("bob") ? BOB : null), () => at, undefined, undefined, undefined, file);
    const mac = registration("Laptop");
    bridges.register(mac, "ada-1", secret);
    at += 10;
    bridges.register(registration("Tower"), "ada-2", secret);
    bridges.setOrder(ADA, ["computer:laptop", "computer:tower", "cloud"]);
    expect(() => bridges.setOrder(BOB, ["computer:laptop", "cloud"])).toThrow(/not in your list/);
    expect(bridges.orderOf(BOB)).toBeNull();
    // Windows reports 0666 for a writable file. The order store writes through
    // writeFileAtomic, which applies the owner-only ACL (#5258).
    expect(isOwnerOnlyProtected(file)).toBe(true);
    const restarted = new DesktopBridges(() => ADA, () => at, undefined, undefined, undefined, file);
    expect(restarted.orderOf(ADA)).toEqual(["computer:laptop", "computer:tower", "cloud"]);
    expect(readFileSync(file, "utf8")).not.toContain(BOB);
  });
});
