// #9826 on a real organization server: an application stays with the person
// who authorized it. It never reaches another person's bots or teams, even a
// team of the same name, and no one else sees or ends it.
import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createSagaxClient } from "../../shared/sagax-sdk.ts";
import { removeTempDir, waitForExit } from "../testing/cleanup.ts";
import { startFakeOidcProvider, type FakeOidcProvider, type FakeOidcUser } from "../testing/fake-oidc-provider.ts";
import { hostTimeout } from "../testing/host-timeout.ts";
import { freePortBlock } from "../testing/ports.ts";
import { waitForServerReady } from "../testing/server-ready.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const FAKE_CLAUDE = join(ROOT, "server", "testing", "fake-claude-cli.ts");
const START_MS = 180_000;
const ADA: FakeOidcUser = { sub: "01J9APPSADA0000000000000AD", name: "Ada", preferred_username: "ada", role: "admin", teams: [] };
const BLAIR: FakeOidcUser = { sub: "01J9APPSBLAIR00000000000BL", name: "Blair", preferred_username: "blair", role: "employee", teams: [] };

describe.skipIf(process.platform === "win32")("applications on an organization server", () => {
  let child: ChildProcess;
  let home = "";
  let base = "";
  let log = "";
  let idp: FakeOidcProvider;

  const api = async (method: string, path: string, cookie: string, body?: unknown): Promise<{ status: number; body: any }> => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: { cookie, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json().catch(() => ({})) };
  };
  const signIn = async (user: FakeOidcUser): Promise<string> => {
    idp.user = { ...user };
    const pair = (setCookie: string) => setCookie.split(";")[0]!;
    const start = await fetch(`${base}/auth/oidc/start`, { redirect: "manual" });
    const binding = pair(start.headers.getSetCookie().find((c) => c.includes("_oidc="))!);
    const granted = await fetch(start.headers.get("location")!, { redirect: "manual" });
    const callback = await fetch(granted.headers.get("location")!, { redirect: "manual", headers: { cookie: binding } });
    return pair(callback.headers.getSetCookie().find((c) => c.startsWith("omb_session_") && !c.includes("_oidc="))!);
  };
  const createBot = async (cookie: string, name: string, team: string): Promise<{ id: string }> => {
    let made = await api("POST", "/api/bots", cookie, { name });
    // the directory read that grants the engine may land just after boot
    for (let tries = 0; made.status !== 201 && tries < 100; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 150));
      made = await api("POST", "/api/bots", cookie, { name });
    }
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect((await api("POST", "/api/sidebar-sections", cookie, { name: team, botIds: [made.body.bot.id] })).status).toBe(200);
    return made.body.bot;
  };

  /** The action history, as the organization's console reads it. */
  const history = async () => {
    const response = await fetch(`${base}/api/org/admin/audit?category=client`, { headers: { authorization: `Bearer ${idp.consoleAssertion({ sub: ADA.sub, aud: base, role: "admin" })}` } });
    return (await response.json() as { rows?: unknown[] }).rows ?? [];
  };
  /** The row with only the fields named here, at every depth. */
  const partial = (row: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(row).map(([key, value]) =>
    [key, value && typeof value === "object" && !Array.isArray(value) ? expect.objectContaining(partial(value as Record<string, unknown>)) : value]));

  beforeAll(async () => {
    chmodSync(FAKE_CLAUDE, 0o755);
    idp = await startFakeOidcProvider({ user: ADA });
    idp.directoryPeople = [ADA, BLAIR].map((user) => ({ ...idp.personOf(user), sagax_server_engines: ["claude"] }));
    const port = await freePortBlock([0, 1]);
    base = `http://127.0.0.1:${port}`;
    home = mkdtempSync(join(tmpdir(), "sagax-applications-org-"));
    mkdirSync(join(home, ".sagax"), { recursive: true });
    mkdirSync(join(home, "link"), { mode: 0o750 });
    writeFileSync(join(home, "link", "pulsabot.json"), JSON.stringify({
      version: 1, issuer: idp.issuer, client_id: "pulsa-bot", server_id: idp.serverId, origin: base, link_token: idp.linkToken,
    }), { mode: 0o640 });
    writeFileSync(join(home, ".sagax", "config.json"), JSON.stringify({
      instances: { claude: { driver: "claudeAgent", environment: { FAKE_CLAUDE_MODE: "happy" }, config: { cli: FAKE_CLAUDE, fullAuto: true } } },
    }));
    child = spawn(process.execPath, [join(ROOT, "server", "index.ts")], {
      cwd: ROOT,
      env: {
        PATH: process.env.PATH ?? "", HOME: home, USERPROFILE: home, SAGAX_PORT: String(port), SAGAX_WEBHOOK_PORT: String(port + 1),
        SAGAX_IDENTITY: "perspicax", SAGAX_PERSPICAX_ISSUER: idp.issuer, SAGAX_PUBLIC_URL: base,
        SAGAX_PERSPICAX_LINK_FILE: join(home, "link", "pulsabot.json"), SAGAX_PERSPICAX_DIRECTORY_SECONDS: "3600",
        SAGAX_ANTHROPIC_API_KEY: "sk-ant-test-org-key-000000", SAGAX_ORG_NAME: "Acme",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout!.on("data", (chunk) => (log += chunk));
    child.stderr!.on("data", (chunk) => (log += chunk));
    await waitForServerReady(child, base, () => log, undefined, START_MS);
  }, hostTimeout(START_MS + 30_000));

  afterAll(async () => {
    if (child) await waitForExit(child, { signal: "SIGTERM" });
    await idp?.close();
    if (home) await removeTempDir(home);
  });

  it("stays with its person: their team, their bots, their list, never an administrator's reach", async () => {
    const ada = await signIn(ADA);
    const blair = await signIn(BLAIR);
    const adasBot = await createBot(ada, "Ada Dispatch", "Support");
    const blairsBot = await createBot(blair, "Blair Dispatch", "Support");
    await createBot(blair, "Blair Ledger", "Finance");

    // another person's team does not exist for her, administrator or not
    expect(await api("POST", "/api/me/applications", ada, { name: "Nimbus", space: "Finance", actions: ["agents.read"] })).toMatchObject({ status: 404 });
    const made = await api("POST", "/api/me/applications", ada, { name: "Nimbus", space: "Support", actions: ["agents.read", "agents.send"] });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const { token, session } = made.body as { token: string; session: { id: string } };
    const sagax = createSagaxClient({ url: base, token });

    expect((await sagax.listAgents()).map((agent) => agent.id)).toEqual([adasBot.id]);
    expect((await sagax.sendPrompt(adasBot.id, "Please read the queue", { mode: "async" })).accepted).toBe(true);
    for (const refused of [() => sagax.getAgent(blairsBot.id), () => sagax.sendPrompt(blairsBot.id, "Hello"), () => sagax.readLatest(blairsBot.id)]) {
      await expect(refused()).rejects.toMatchObject({ status: 404, code: "unknown_agent" });
    }

    // the history says who was authorized to do what, and which application acted
    const app = { id: session.id, name: "Nimbus" };
    for (const row of [
      { action: "application.authorize", target: { kind: "session", ...app }, after: { space: { name: "Support" }, actions: ["agents.read", "agents.send"] }, actor: { kind: "person" } },
      { action: "agents.list_agents", after: { application: app } },
      { action: "agents.send_prompt", target: { id: adasBot.id }, after: { application: app } },
    ]) await expect.poll(history, { timeout: 10_000 }).toContainEqual(expect.objectContaining(partial(row)));

    // the space is the team itself: a new name keeps it, a deletion ends its reach
    expect((await api("PATCH", "/api/sidebar-sections?section=Support", ada, { name: "Care" })).status).toBe(200);
    expect((await sagax.listAgents()).map((agent) => agent.id)).toEqual([adasBot.id]);

    // neither listed to nor ended by someone else
    expect(JSON.stringify((await api("GET", "/api/me/sessions", blair)).body)).not.toContain(session.id);
    expect((await api("DELETE", `/api/me/sessions/${session.id}`, blair)).status).toBe(404);
    expect(await sagax.listAgents()).toHaveLength(1);

    expect((await api("DELETE", "/api/sidebar-sections?section=Care", ada)).status).toBe(200);
    expect(await sagax.listAgents()).toEqual([]);
    await expect(sagax.sendPrompt(adasBot.id, "Once more")).rejects.toMatchObject({ status: 404 });

    expect((await api("DELETE", `/api/me/sessions/${session.id}`, ada)).status).toBe(200);
    await expect(sagax.listAgents()).rejects.toMatchObject({ status: 401, code: "session_revoked" });
    expect(log).not.toContain(token);
  }, hostTimeout(90_000));
});
