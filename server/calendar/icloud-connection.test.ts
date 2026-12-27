// A person's own iCloud calendar (#9803): Apple answers the check, the
// password stays in that person's sealed store, and revoking one person's
// connection leaves everyone else's working.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PersonConnections, principalDir } from "../people/person-connections.ts";
import { PollerError, type PollerHttpRequest } from "../triggers/trigger-pollers.ts";
import { checkIcloudAccount, IcloudCalendars, type IcloudAccount } from "./icloud-connection.ts";

const key = { kind: "key" as const, key: Buffer.alloc(32, 7) };
const PRINCIPAL_ANSWER = `<?xml version="1.0"?><multistatus xmlns="DAV:"><response><href>/</href><propstat><prop><current-user-principal><href>/1000001/principal/</href></current-user-principal></prop><status>HTTP/1.1 200 OK</status></propstat></response></multistatus>`;
const ADA = { appleId: "ada@example.com", password: "aaaa-bbbb-cccc-dddd" };
const BEA = { appleId: "bea@example.com", password: "eeee-ffff-gggg-hhhh" };

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function setup(check: (account: IcloudAccount) => Promise<void> = async () => undefined, active: (id: string) => boolean = () => true) {
  const dir = mkdtempSync(join(tmpdir(), "sagax-icloud-"));
  dirs.push(dir);
  const store = () => new PersonConnections(dir, () => key);
  const connections = store();
  return { dir, connections, reopen: store, calendars: new IcloudCalendars({ connections, check, active, now: () => 42 }) };
}

function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => { open = resolve; });
  return { open, opened };
}

describe("checkIcloudAccount", () => {
  it("asks Apple who the account is, with the password in the header only", async () => {
    const requests: PollerHttpRequest[] = [];
    await checkIcloudAccount(ADA, async (request) => { requests.push(request); return { status: 207, text: PRINCIPAL_ANSWER }; });
    expect(requests).toEqual([expect.objectContaining({ url: "https://caldav.icloud.com/", method: "PROPFIND" })]);
    expect(requests[0]!.headers).toMatchObject({ depth: "0", authorization: `Basic ${Buffer.from(`${ADA.appleId}:${ADA.password}`).toString("base64")}` });
    expect(requests[0]!.body).not.toContain(ADA.password);
  });

  it.each([401, 403])("says the account was refused on a %i, without Apple's own words", async (status) => {
    await expect(checkIcloudAccount(ADA, async () => ({ status, text: `bad ${ADA.password}` })))
      .rejects.toMatchObject({ code: "icloud_refused", status: 400, message: expect.not.stringContaining(ADA.password) });
  });

  it.each([
    ["a server error", async () => ({ status: 503, text: "" })],
    ["an answer that names no account", async () => ({ status: 207, text: "<multistatus xmlns=\"DAV:\"/>" })],
    ["a failed connection", async () => { throw new PollerError("timeout"); }],
  ])("says iCloud could not be reached on %s", async (_name, http) => {
    await expect(checkIcloudAccount(ADA, http)).rejects.toMatchObject({ code: "icloud_unreachable", status: 502 });
  });
});

describe("IcloudCalendars", () => {
  it("revokes one person's connection and leaves the other working, across a restart", async () => {
    const { calendars, connections, reopen } = setup();
    await calendars.connect("pr_ada", ADA);
    await calendars.connect("pr_bea", BEA);

    expect(calendars.disconnect("pr_ada")).toEqual({ connected: false });

    expect(connections.icloudCalendar("pr_ada")).toBeUndefined();
    expect(calendars.status("pr_bea")).toEqual({ connected: true, appleId: BEA.appleId, connectedAt: 42 });
    const restarted = reopen();
    expect(restarted.icloudCalendar("pr_ada")).toBeUndefined();
    expect(restarted.icloudCalendar("pr_bea")).toEqual({ ...BEA, connectedAt: 42 });
  });

  it("keeps the password sealed on disk and out of every answer", async () => {
    const { calendars, dir } = setup();
    const answer = await calendars.connect("pr_ada", ADA);
    expect(answer).toEqual({ connected: true, appleId: ADA.appleId, connectedAt: 42 });
    const onDisk = readFileSync(join(principalDir(dir, "pr_ada"), "capabilities.enc"), "utf8");
    expect(onDisk).not.toContain(ADA.password);
    expect(onDisk).not.toContain(ADA.appleId);
  });

  it("keeps the person's other connections when the calendar is revoked", async () => {
    const { calendars, connections } = setup();
    connections.setGithub("pr_ada", { token: "gho_fake", login: "ada", via: "token", connectedAt: 1 });
    await calendars.connect("pr_ada", ADA);
    calendars.disconnect("pr_ada");
    expect(connections.github("pr_ada")?.login).toBe("ada");
  });

  it("keeps the working connection when a new password is refused", async () => {
    const check = vi.fn(async (account: IcloudAccount) => { if (account.password === "wrong") throw new Error("refused"); });
    const { calendars, connections } = setup(check);
    await calendars.connect("pr_ada", ADA);
    await expect(calendars.connect("pr_ada", { ...ADA, password: "wrong" })).rejects.toThrow("refused");
    expect(connections.icloudCalendar("pr_ada")?.password).toBe(ADA.password);
  });

  it("does not bring back a connection revoked while Apple was answering", async () => {
    const { open, opened } = gate();
    const { calendars, connections } = setup(() => opened);
    const connecting = calendars.connect("pr_ada", ADA);
    calendars.disconnect("pr_ada");
    open();
    await expect(connecting).rejects.toMatchObject({ code: "superseded", status: 409 });
    expect(connections.icloudCalendar("pr_ada")).toBeUndefined();
  });

  it("lets another person's revoke pass without touching a connection under way", async () => {
    const { open, opened } = gate();
    const { calendars } = setup(() => opened);
    const connecting = calendars.connect("pr_ada", ADA);
    calendars.disconnect("pr_bea");
    open();
    await expect(connecting).resolves.toMatchObject({ connected: true });
  });

  it("saves nothing for an account deleted while Apple was answering", async () => {
    const { open, opened } = gate();
    let active = true;
    const { calendars, connections } = setup(() => opened, () => active);
    const connecting = calendars.connect("pr_ada", ADA);
    active = false;
    open();
    await expect(connecting).rejects.toMatchObject({ code: "superseded" });
    expect(connections.icloudCalendar("pr_ada")).toBeUndefined();
  });
});
