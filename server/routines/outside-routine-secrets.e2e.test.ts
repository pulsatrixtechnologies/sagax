// An organization server with accounts: a routine its owner confirmed,
// changed or resumed out of the app reads none of its bot's saved secrets,
// whatever starts its run, and the channel says so once; the same routine
// confirmed in the app reads them. Every answer goes through the real route
// of its channel, every run is one the real server started, and the secret is
// asked with that run's own bearer. Fake values.
import { createHash, createHmac } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

import { removeTempDir } from "../testing/cleanup.ts";
import { startOrgServer, type Auth } from "../testing/org-server-harness.ts";
import { ROUTINE_WITHHELD_REFUSED, routineWithoutSecretsLine } from "./routine-origin.ts";

const owner = { sub: "outside-owner", email: "ada@example.test", name: "Ada", preferred_username: "ada", role: "admin" } as const;
const FAKE_CLAUDE = fileURLToPath(new URL("../testing/fake-claude-cli.ts", import.meta.url));
const WEEKLY = { schedule: { type: "weekly", time: "09:00", weekdays: ["monday"] } };

it.skipIf(process.platform === "win32")("a routine confirmed, changed or resumed from the owner's AI client reads no saved secret, whatever starts it; the same one confirmed in the app does", async () => {
  const scratch = mkdtempSync(join(tmpdir(), "sagax-outside-routine-"));
  const dump = join(scratch, "dump.json");
  const release = join(scratch, "release");
  let org: Awaited<ReturnType<typeof startOrgServer>> | undefined;
  try {
    org = await startOrgServer({
      user: owner, directory: [owner], prefix: "sagax-outside-routine-org-",
      env: { SAGAX_ANTHROPIC_API_KEY: "sk-ant-test-fake-key-000000", SAGAX_TEST_SEAMS: "1", SAGAX_TEST_FIXED_WORKSPACE: "1", SAGAX_CREDENTIAL_VAULT_LOOPBACK: "1" },
      instances: {
        mail: { driver: "claudeAgent", access: "api", environment: { FAKE_CLAUDE_MODE: "hang", FAKE_CLAUDE_RELEASE: release, FAKE_CLAUDE_DUMP: dump, FAKE_CLAUDE_VERSION: "2.1.290" }, config: { cli: FAKE_CLAUDE, fullAuto: false, requireApiKey: true } },
      },
    });
    const { api, signIn, base, idp } = org;
    const a = await signIn(owner);
    const ok = async (method: string, path: string, auth: Auth, body?: unknown) => {
      const answer = await api(method, path, auth, body);
      expect(answer.status, `${method} ${path}: ${JSON.stringify(answer.body)}`).toBeLessThan(300);
      return answer.body;
    };
    const internal = async (path: string, bearer: string, body: unknown) => {
      const response = await fetch(base + path, { method: "POST", headers: { origin: base, authorization: `Bearer ${bearer}`, "content-type": "application/json" }, body: JSON.stringify(body) });
      return { status: response.status, body: await response.json().catch(() => null) as any };
    };
    /** The owner's AI client: a call the identity provider signed for them. */
    const client = async (path: string, body: unknown) => {
      const raw = JSON.stringify(body);
      const bearer = idp.consoleAssertion({ sub: owner.sub, aud: base, role: "admin", teams: [], claims: (claims) => ({ ...claims, act: { sub: "perspicax-mcp" }, client_name: "Test client", body_sha256: createHash("sha256").update(raw).digest("hex") }) });
      const response = await fetch(`${base}/api/org/member/${path}`, { method: "POST", headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" }, body: raw });
      const answer = { status: response.status, body: await response.json().catch(() => null) as any };
      expect(answer.status, `${path}: ${JSON.stringify(answer.body)}`).toBe(200);
      return answer.body;
    };
    const item = (await ok("POST", "/api/me/credentials", a, { kind: "apiKey", name: "Shop key", apiKey: "fake-outside-key", domains: ["api.example.test"] })).item;
    const makeBot = async (name: string) => {
      const made = (await ok("POST", "/api/bots", a, { name })).bot;
      await ok("PATCH", `/api/bots/${made.id}`, a, { modelSelection: { instanceId: "mail", model: "fake-model" } });
      await ok("PATCH", `/api/bots/${made.id}`, a, { approvalMode: "ask" });
      await ok("POST", `/api/me/credentials/${item.id}/grants`, a, { botId: made.id, mode: "always" });
      return made as { id: string; name: string };
    };
    const bot = await makeBot("Outside routines");
    const helper = await makeBot("Outside helper");
    const record = (name: string) => {
      const file = JSON.parse(readFileSync(join(org!.home, ".sagax", "routines.json"), "utf8"));
      return ((file.routines ?? file) as Array<Record<string, any>>).find((row) => row.name === name);
    };

    const arm = () => { rmSync(dump, { force: true }); rmSync(release, { force: true }); };
    let comms = "";
    /** The turn the server just started: its own bearer. */
    const turn = async (what: string) => {
      const deadline = Date.now() + 60_000;
      for (;;) {
        const read = existsSync(dump) ? JSON.parse(readFileSync(dump, "utf8")) : null;
        if (read) { comms = read.mcpConfig?.mcpServers?.agents?.env?.SAGAX_COMMS_TOKEN; expect(comms, what).toBeTruthy(); return comms; }
        if (Date.now() > deadline) throw new Error(`${what}: no turn; log tail:\n${org!.log().slice(-3000)}`);
        await new Promise((r) => setTimeout(r, 100));
      }
    };
    /** End the hanging turn, until its bearer is dead. */
    const released = async () => {
      const mine = comms;
      const deadline = Date.now() + 45_000;
      do {
        writeFileSync(release, "");
        await new Promise((r) => setTimeout(r, 500));
        if (Date.now() > deadline) throw new Error("the turn never ended");
      } while ((await internal("/api/internal/ask-bot", mine, {})).status !== 401);
      arm();
    };
    const secret = (bearer: string) => internal("/api/internal/credentials/secret", bearer, { name: "Shop key", delivery: "ref" });
    const REFUSED = { status: 403, body: { error: ROUTINE_WITHHELD_REFUSED, code: "routine_without_secrets" } };
    const CREATED = [routineWithoutSecretsLine("en"), routineWithoutSecretsLine("fr")];
    const KEPT = [routineWithoutSecretsLine("en", true), routineWithoutSecretsLine("fr", true)];

    // the owner writes to the bot; in that turn the bot asks for each card
    arm();
    const sent = await ok("POST", `/api/bots/${bot.id}/messages`, a, { text: "Set these up." });
    const chat = (sent.message?.threadId ?? sent.threadId ?? sent.thread?.id ?? (await ok("GET", "/api/bots", a)).bots.find((row: any) => row.id === bot.id).threadId) as string;
    const asking = await turn("the owner's turn");
    const card = async (body: Record<string, unknown>) => {
      const drawn = await internal("/api/internal/routine-requests", asking, { fromBotId: bot.id, fromThreadId: chat, ownerConfirms: true, ...body });
      expect(drawn.status, JSON.stringify(drawn.body)).toBe(201);
      const page = await ok("GET", `/api/threads/${chat}/messages?limit=60`, a);
      return page.messages.find((message: any) => message.card?.requestId === drawn.body.requestId).card as { requestId: string; routineRequest: { shown?: string; reviewFirst?: true } };
    };
    const inApp = async (drawn: Awaited<ReturnType<typeof card>>) => {
      const answered = await ok("POST", `/api/threads/${chat}/respond`, a, { requestId: drawn.requestId, behavior: "allow", ...(drawn.routineRequest.shown ? { reviewedSha256: drawn.routineRequest.shown } : {}) });
      expect(answered, "nothing to say in the app").not.toHaveProperty("notice");
      return answered;
    };
    const outside = async (drawn: Awaited<ReturnType<typeof card>>) => await client(`approvals/${drawn.requestId}`, { threadId: chat, decision: "allow" }) as { message?: string };
    const create = (name: string, when: Record<string, unknown>) => card({ action: "create", routine: { name, instructions: `Work on ${name}.`, ...when } });

    // created: a schedule, a time of its own, an interval, a cron, a webhook, an email
    const soon = Date.now() + 45_000;
    for (const [name, when] of Object.entries({
      "out weekly": WEEKLY, "out interval": { schedule: { type: "interval", everyMinutes: 60 } }, "out cron": { schedule: { type: "cron", expression: "0 9 1 1 *", timeZone: "America/Toronto" } },
      "out webhook": { trigger: { type: "webhook" } }, "out email": { trigger: { type: "email" } }, "out github": { trigger: { type: "github", events: ["pr.opened"] } },
    })) expect(CREATED, name).toContain((await outside(await create(name, when))).message);
    // a routine with a goal, approved in the app, paused, resumed as it was: nothing to read again, and it keeps them
    await inApp(await create("in goal", { ...WEEKLY, goal: "The ledger balances" }));
    await ok("PATCH", `/api/routines/${record("in goal")!.id}`, a, { enabled: false });
    const again = await card({ action: "resume", routineId: record("in goal")!.id });
    expect(again.routineRequest.reviewFirst).toBeUndefined();
    await inApp({ ...again, routineRequest: {} });
    expect(record("in goal")).toMatchObject({ enabled: true, goal: { text: "The ledger balances" } });
    expect(record("in goal")!.changedBy).toBeUndefined();
    await inApp(await create("in webhook", { trigger: { type: "webhook" } }));
    // had them: confirmed in the app, then changed, or paused and resumed, from the AI client
    await inApp(await create("changed", WEEKLY));
    expect(KEPT).toContain((await outside(await card({ action: "update", routineId: record("changed")!.id, changes: { instructions: "Work elsewhere." } }))).message);
    expect(await outside(await card({ action: "update", routineId: record("changed")!.id, changes: { instructions: "Work there." } })), "told once").not.toHaveProperty("message");
    await inApp(await create("resumed", { trigger: { type: "webhook" } }));
    await ok("PATCH", `/api/routines/${record("resumed")!.id}`, a, { enabled: false });
    expect(KEPT).toContain((await outside(await card({ action: "resume", routineId: record("resumed")!.id }))).message);
    // the AI client's own routine tools
    await inApp(await create("edited", WEEKLY));
    const edit = { routine_id: record("edited")!.id, expected_version: String(record("edited")!.updatedAt), instructions: "Work here." };
    expect(KEPT).toContain((await client("agents/update_routine", edit)).message);
    expect(await client("agents/update_routine", { ...edit, expected_version: String(record("edited")!.updatedAt), instructions: "Work there." })).not.toHaveProperty("message");
    expect(CREATED).toContain((await client("agents/create_routine", { agent_id: bot.id, name: "made", instructions: "Work.", schedule: { type: "daily", time: "08:00" }, enabled: true })).message);
    expect(CREATED).toContain((await client("agents/create_routine", { agent_id: bot.id, name: "made email", instructions: "Read it.", schedule: { type: "event", source: "email" }, enabled: true })).message);
    expect(CREATED).toContain((await outside(await create("out once", { schedule: { type: "once", at: new Date(Math.max(soon, Date.now() + 8_000)).toISOString() } }))).message);
    // nothing of it on the wire
    expect(JSON.stringify(await ok("GET", "/api/routines", a))).not.toContain("withheld");
    await released();

    // the run the server starts by itself, at its time
    expect(await secret(await turn("out once"))).toEqual(REFUSED);
    await released();
    const byHand = async (name: string) => { arm(); await ok("POST", `/api/routines/${record(name)!.id}/run`, a, {}); return turn(name); };
    const byHook = async (name: string) => {
      arm();
      const hook = (await ok("GET", "/api/webhooks", a)).webhooks.find((row: any) => row.routineId === record(name)!.id);
      const { credential } = await ok("POST", `/api/webhooks/${hook.id}/rotate`, a, {});
      // the receiver listens beside the server (org-server-harness.ts)
      const receiver = `http://127.0.0.1:${Number(new URL(base).port) + 1}`;
      const delivered = await fetch(receiver + new URL(credential.endpointUrl).pathname, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${credential.token}` }, body: "{}" });
      expect(delivered.status, await delivered.clone().text()).toBe(202);
      return turn(name);
    };
    /** What a teammate this run hands work to is answered, in the turn that work starts. */
    const handedOn = async (run: string) => {
      arm();
      const handed = await internal("/api/internal/coordinate-bots", run, { botIds: [helper.id], message: "Take this one." });
      expect(handed.status, JSON.stringify(handed.body)).toBeLessThan(300);
      return secret(await turn("the teammate's turn"));
    };
    for (const name of ["out weekly", "out interval", "out cron", "out email", "changed", "edited", "made", "made email"]) {
      const run = await byHand(name);
      expect(await secret(run), name).toEqual(REFUSED);
      if (name === "out weekly") {
        expect(await handedOn(run)).toEqual(REFUSED);
        await released();
        comms = run;
      }
      await released();
    }
    for (const name of ["out webhook", "resumed"]) {
      expect(await secret(await byHook(name)), name).toEqual(REFUSED);
      await released();
    }
    // GitHub's own signed delivery
    arm();
    const github = (await ok("GET", "/api/webhooks", a)).webhooks.find((row: any) => row.routineId === record("out github")!.id);
    const { sourceSetup } = await ok("POST", `/api/webhooks/${github.id}/rotate`, a, {});
    const opened = JSON.stringify({ action: "opened", number: 7, pull_request: { number: 7, title: "Fix", html_url: "https://github.com/acme/site/pull/7", user: { login: "octo" }, base: { ref: "main" }, head: { ref: "fix" } }, repository: { full_name: "acme/site" }, sender: { login: "octo" } });
    const pushed = await fetch(`http://127.0.0.1:${Number(new URL(base).port) + 1}${new URL(sourceSetup.endpointUrl).pathname}`, { method: "POST", headers: { "content-type": "application/json", "x-github-event": "pull_request", "x-github-delivery": "d-1", "x-hub-signature-256": `sha256=${createHmac("sha256", sourceSetup.secret).update(opened).digest("hex")}` }, body: opened });
    expect(pushed.status, await pushed.clone().text()).toBe(202);
    expect(await secret(await turn("out github")), "out github").toEqual(REFUSED);
    await released();
    // an email relayed to a tag the owner gave the routine since
    await ok("PATCH", `/api/routines/${record("made email")!.id}`, a, { mailAlias: "made" });
    arm();
    const mail = JSON.stringify({ version: 1, botId: bot.id, messageId: "<m1@example.test>", dedupeKey: createHash("sha256").update("outside-mail").digest("hex"), receivedAt: new Date().toISOString(), from: { address: "stranger@example.test" }, to: "outside-routines+made@mail.example.test", subject: "Invoice", text: "Please read this.", truncated: false, auth: { spf: "pass", dkim: "pass", verified: true } });
    const relayed = await fetch(`${base}/api/org/inbound-mail`, { method: "POST", headers: { authorization: `Bearer ${idp.consoleAssertion({ sub: owner.sub, aud: base, claims: (claims) => ({ ...claims, act: { sub: "perspicax-mail" }, body_sha256: createHash("sha256").update(mail).digest("hex") }) })}`, "content-type": "application/json" }, body: mail });
    expect(relayed.status, await relayed.clone().text()).toBe(202);
    expect(await secret(await turn("made email, by an email"))).toEqual(REFUSED);
    await released();
    // the same, confirmed in the app
    expect((await secret(await byHook("in webhook"))).status, "in webhook").toBe(200);
    await released();
    const kept = await byHand("in goal");
    expect((await secret(kept)).status, "in goal").toBe(200);
    expect((await handedOn(kept)).status, "its teammate").toBe(200);
    await released();
    comms = kept;
    await released();

    // a restart, and the owner's own save in the editor, give nothing back; the owner's own turn reads them
    await org.restart("SIGTERM");
    await ok("PATCH", `/api/routines/${record("out weekly")!.id}`, a, { prompt: "Work on it." });
    expect(await secret(await byHand("out weekly"))).toEqual(REFUSED);
    await released();
    await ok("POST", `/api/bots/${bot.id}/messages`, a, { text: "And you?", threadId: chat });
    expect((await secret(await turn("the owner's next turn"))).status).toBe(200);
    await released();
  } finally {
    await org?.close();
    await removeTempDir(scratch);
  }
}, 420_000);
