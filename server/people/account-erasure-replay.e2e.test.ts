// An account deletion that stops at any step finishes at a later try, and
// leaves what a deletion in one go leaves.
//
// On a real organization server, three members each have a bot with a
// conversation and a stored file, a conversation and a private conversation
// on the bot of a member who stays, with their folders, and something in
// every place of the inventory. One is deleted in one go. The deletion of the
// second is stopped by an exception at every step in turn (the test seam of
// server/people/account-erasure-stops.ts): each time the provider pushes
// again, and that try is stopped one step further. The deletion of the third
// is stopped by a kill of the server at one step after the other: each time a
// start goes on with it. At the end every file, folder and database row that
// still names something of a member is compared with what is left of the
// first one, and what the member who stays has is compared before and after.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

import type { FakeOidcUser } from "../testing/fake-oidc-provider.ts";
import { startOrgServer, type Auth, type OrgServer } from "../testing/org-server-harness.ts";
import { ERASURE_REPLAY_DONE, ERASURE_STOPS_FILE } from "./account-erasure-stops.ts";
import { PERSON_SEEDS, type Probe } from "../testing/person-data-seed.ts";
import { savedRoster } from "../testing/saved-roster.ts";

const FAKE_CLAUDE = join(dirname(dirname(fileURLToPath(import.meta.url))), "testing", "fake-claude-cli.ts");

/** The steps of a deletion, in the order it reaches them: stopped by an exception at each in turn. */
const THROWN = [
  "kept", "receipts", "bot-deleted", "conversation-deleted", "roster", "staged-files", "engines", "confidential", "thread-files", "work-folders",
  "teammate-work", "data", "environment", "keys", "settings", "sign-in", "sessions",
  // in the inventory: a place kept under their bots, one kept under their conversations, their own folder
  "place:routines", "place:turn-files", "place:bot-leftovers", "place:principal-folder",
  "places", "erased",
];
/** Stopped by a kill of the server at each in turn. */
const KILLED = ["kept", "conversation-deleted", "thread-files", "place:routines", "erased"];
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const user = (index: number, role = "employee"): FakeOidcUser => ({ sub: `01J9REPLAY${String(index).padStart(16, "0")}`, name: `Person${String(index).padStart(3, "0")}`, preferred_username: `replay${String(index).padStart(3, "0")}`, role, teams: [] });

interface Member {
  /** How their deletion goes: "one go", "exceptions", "kills", or "stays". */
  how: string;
  user: FakeOidcUser; auth: Auth; id: string;
  /** A word only their texts hold. */
  word: string;
  botId: string; threadId: string;
  /** Their conversations on the bot of the member who stays: an ordinary one and a private one. */
  sharedThreadId: string; privateThreadId: string;
  uploads: string[];
  probes: Map<string, Probe>;
}

/** Audit and incident trails, kept on purpose (KEPT_PLACES): they name whoever a failed request was for. */
const TRAILS = [/^server-log\//, /^logs\//, /^problems\//, /^decisions/, /^admin-activity/, /audit/];
/** One file for everyone, written again by each turn: nobody's own. */
const SHARED = "shared-engine-keys";

function filesUnder(dir: string, root = dir): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return [`${relative(root, path).split(sep).join("/")}/`, ...filesUnder(path, root)];
    return entry.isFile() ? [relative(root, path).split(sep).join("/")] : [];
  });
}

/** The rows of each table, as text. */
function tableRows(path: string): Array<[string, string]> {
  const database = new DatabaseSync(path, { readOnly: true });
  try {
    const tables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND sql NOT LIKE 'CREATE VIRTUAL%'").all() as Array<{ name: string }>;
    return tables.flatMap(({ name }) => {
      const rows = database.prepare(`SELECT * FROM "${name}"`);
      rows.setReadBigInts(true);
      return (rows.all() as Array<Record<string, unknown>>).map((row): [string, string] => [name, Object.values(row).map((value) => (value instanceof Uint8Array ? Buffer.from(value).toString("utf8") : String(value))).join(" | ")]);
    });
  } finally {
    database.close();
  }
}

let server: OrgServer | undefined;
afterAll(async () => { await server?.close(); });

describe.skipIf(process.platform === "win32")("an account deletion that stops at a step", () => {
  it("finishes at the next try and leaves what a deletion in one go leaves", async () => {
    const stays = user(0, "admin");
    const hows = ["one go", "exceptions", "kills"];
    const users = hows.map((_, index) => user(index + 1));
    const org = server = await startOrgServer({
      user: stays, directory: [stays, ...users], prefix: "sagax-erasure-replay-", startMs: 120_000,
      instances: { claude: { driver: "claudeAgent", access: "api", config: { cli: FAKE_CLAUDE, requireApiKey: true, fullAuto: true } } },
      env: { SAGAX_ANTHROPIC_API_KEY: "sk-ant-test-org-key-000000", SAGAX_ORG_NAME: "Example", SAGAX_DISABLE_LIVE_MODEL_LISTS: "1", SAGAX_TEST_SEAMS: "1", SAGAX_TEST_ERASURE_STOPS: "1" },
    });
    const dataDir = join(org.home, ".sagax");
    const stopsFile = join(dataDir, ERASURE_STOPS_FILE);
    writeFileSync(stopsFile, "{}");
    const ok = async (method: string, path: string, auth: Auth, body?: unknown) => {
      const answer = await org.api(method, path, auth, body);
      expect(answer.status, `${method} ${path}: ${JSON.stringify(answer.body)}\n${org.log().slice(-2000)}`).toBeLessThan(300);
      return answer.body;
    };
    const upload = async (auth: Auth, tag: string): Promise<string> => {
      const bytes = Buffer.concat([Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000", "hex"), Buffer.from(tag)]);
      const res = await fetch(`${org.base}/api/attachments`, { method: "POST", headers: { "content-type": "image/png", cookie: auth.cookie }, body: bytes });
      const text = await res.text();
      expect(res.status, text).toBe(201);
      return (JSON.parse(text) as { path: string }).path.split("/").at(-1)!;
    };
    const settle = async (auths: Auth[]) => {
      for (const deadline = Date.now() + 120_000; Date.now() < deadline;) {
        const answers = await Promise.all(auths.map((auth) => org.api("GET", "/api/bots", auth)));
        if (!answers.some((answer) => (answer.body.bots as Array<{ busy?: boolean }> | undefined)?.some((bot) => bot.busy === true))) break;
        await sleep(300);
      }
      await sleep(1500);
    };

    // ── every member through the API ──
    const first = await org.signIn(stays);
    let directory: Array<{ principalId: string; login: string }> = [];
    for (const deadline = Date.now() + 60_000; directory.length < users.length + 1;) {
      directory = (await org.api("GET", "/api/org/directory", first)).body.people ?? [];
      if (Date.now() > deadline) throw new Error(`no directory:\n${org.log().slice(-3000)}`);
      await sleep(300);
    }
    const idOf = (one: FakeOidcUser) => directory.find((row) => row.login === one.preferred_username)!.principalId;
    const make = async (one: FakeOidcUser, how: string, auth: Auth): Promise<Member> => {
      const word = `word${one.preferred_username}`;
      const botId = (await ok("POST", "/api/bots", auth, { name: `Bot ${word}` })).bot.id as string;
      await ok("PATCH", `/api/bots/${botId}`, auth, { modelSelection: { instanceId: "claude", model: "fake-model" } });
      const own = await upload(auth, `own-${word}`);
      await ok("POST", `/api/bots/${botId}/messages`, auth, { text: `hello ${word} /api/attachments/${own}` });
      await ok("POST", "/api/routines", auth, { name: `Digest ${word}`, prompt: `Summarize for ${word}.`, botId, enabled: false, schedule: { type: "daily", time: "09:00", weekdays: [1] }, durationMinutes: 30 });
      await ok("POST", "/api/webhooks", auth, { name: `Hook ${word}`, prompt: `Handle it ${word}`, botId });
      const threadId = (JSON.parse(savedRoster(dataDir)) as Array<{ id: string; threadId: string }>).find((row) => row.id === botId)!.threadId;
      return { how, user: one, auth, id: idOf(one), word, botId, threadId, sharedThreadId: "", privateThreadId: "", uploads: [own], probes: new Map() };
    };
    const stayer = await make(stays, "stays", first);
    const members: Member[] = [];
    for (const [index, one] of users.entries()) {
      const member = await make(one, hows[index]!, await org.signIn(one));
      // on the bot of the member who stays: a conversation with a line and a stored file, and a private one
      await ok("PUT", `/api/bots/${stayer.botId}/grants`, stayer.auth, { target: `user:${member.id}`, level: "use" });
      member.sharedThreadId = (await ok("POST", `/api/bots/${stayer.botId}/tasks`, member.auth, { title: `Shared ${member.word}` })).task.threadId as string;
      const file = await upload(member.auth, `shared-${member.word}`);
      member.uploads.push(file);
      await ok("POST", `/api/bots/${stayer.botId}/messages`, member.auth, { threadId: member.sharedThreadId, text: `on a shared bot ${member.word} /api/attachments/${file}` });
      member.privateThreadId = (await ok("POST", `/api/bots/${stayer.botId}/tasks`, member.auth, { title: `Private ${member.word}`, confidential: true })).task.threadId as string;
      await ok("POST", `/api/bots/${stayer.botId}/messages`, member.auth, { threadId: member.privateThreadId, text: `private on a shared bot ${member.word}` });
      members.push(member);
    }
    const nova = (await ok("POST", "/api/bots", stayer.auth, { name: "Nova" })).bot.id as string;
    // no turn is cut by a stop (a cut turn is started again at a later start)
    await settle([stayer.auth, ...members.map((row) => row.auth)]);
    await org.kill("SIGTERM");

    // ── with the server stopped: every place of the inventory, and the folders of their conversations ──
    const there = (path: string): Probe => () => existsSync(path);
    const put = (path: string, text: string): Probe => {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
      return there(path);
    };
    for (const member of [stayer, ...members]) {
      const context = { dataDir, person: member.id, ownedBotId: member.botId, ownedThreadId: member.threadId, otherBotId: member === stayer ? nova : stayer.botId };
      for (const entry of PERSON_SEEDS) if (entry.place !== SHARED) member.probes.set(entry.place, entry.seed(context));
      if (member === stayer) continue;
      for (const [kind, threadId] of [["shared", member.sharedThreadId], ["private", member.privateThreadId]] as const) {
        member.probes.set(`${kind} conversation folder`, put(join(dataDir, "task-workspaces", stayer.botId, threadId, "notes.txt"), `what the bot wrote for ${member.word}`));
        member.probes.set(`${kind} conversation tool results`, put(join(dataDir, "tool-results", threadId, "result.txt"), `a long result for ${member.word}`));
        member.probes.set(`${kind} conversation handoff`, put(join(dataDir, "handoffs", `cap-${threadId.slice(0, 8)}-turn-1.md`), `# Handoff\n\n- Thread: ${threadId}\n\nwhat ${member.word} asked\n`));
      }
    }
    // The health check can answer before startup scans for unfinished deletions.
    // Otherwise that scan can consume a one-time step between two provider pushes.
    const logStart = org.log().length;
    await org.start();
    for (const deadline = Date.now() + 120_000; !org.log().slice(logStart).includes(ERASURE_REPLAY_DONE);) {
      if (Date.now() > deadline) throw new Error("startup erasure replay did not finish");
      await sleep(100);
    }
    stayer.auth = await org.signIn(stays); // a start ends the sign-ins of this test provider
    const present = (member: Member) => [...member.probes].filter(([, probe]) => probe()).map(([place]) => place).sort();
    for (const member of members) expect([...member.probes.keys()].filter((place) => !present(member).includes(place)), member.how).toEqual([]);

    /** What still names something of a member: paths, files by their content, tables by their rows; their own ids
     * replaced by what they are, so that two members compare. */
    const whatNames = (list: readonly Member[]): Map<Member, string[]> => {
      const found = new Map<Member, Set<string>>(list.map((member) => [member, new Set<string>()]));
      const needles = (member: Member): Array<[string, string]> => [
        [member.id, "<person>"], [member.word, "<word>"], [member.botId, "<bot>"], [member.threadId, "<conversation>"],
        [member.sharedThreadId, "<shared conversation>"], [member.privateThreadId, "<private conversation>"], ...member.uploads.map((name): [string, string] => [name, "<file>"]),
      ].filter(([needle]) => needle.length > 5) as Array<[string, string]>;
      const plain = (member: Member, path: string) => needles(member).reduce((text, [needle, label]) => text.split(needle).join(label), path)
        .split(stayer.botId).join("<bot that stays>")
        .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "<id>").replace(/[0-9a-f]{16,}/g, "<hash>").replace(/\d{10,}/g, "<number>");
      for (const name of filesUnder(dataDir).sort()) {
        if (TRAILS.some((trail) => trail.test(name)) || /\.db-(?:wal|shm)$/.test(name)) continue;
        const path = join(dataDir, name);
        const rows = name.endsWith(".db") ? tableRows(path) : [];
        const text = name.endsWith("/") || name.endsWith(".db") || statSync(path).size > 2_000_000 ? "" : readFileSync(path, "utf8");
        for (const member of list) {
          const theirs = needles(member).map(([needle]) => needle);
          if (theirs.some((needle) => name.includes(needle))) found.get(member)!.add(`path ${plain(member, name)}`);
          if (text && theirs.some((needle) => text.includes(needle))) found.get(member)!.add(`content ${plain(member, name)}`);
          for (const table of new Set(rows.filter(([, row]) => theirs.some((needle) => row.includes(needle))).map(([table]) => table))) found.get(member)!.add(`rows ${name} ${table}`);
        }
      }
      return new Map([...found].map(([member, set]) => [member, [...set].sort()]));
    };
    /** What the member who stays reads through the API, and has on disk. */
    const stayerHas = async () => ({
      bots: ((await ok("GET", "/api/bots", stayer.auth)).bots as Array<{ id: string; name: string }>).map((bot) => bot.name).sort(),
      lines: ((await ok("GET", `/api/threads/${stayer.threadId}/messages`, stayer.auth)).messages as Array<{ text?: string }>).map((message) => message.text ?? ""),
      routines: ((await ok("GET", "/api/routines", stayer.auth)).routines as Array<{ name: string }>).map((routine) => routine.name).sort(),
      places: present(stayer),
    });
    const stayerBefore = await stayerHas();
    expect([stayerBefore.bots.length, stayerBefore.lines.some((line) => line.includes(stayer.word)), stayerBefore.routines.length]).toEqual([2, true, 1]);

    // ── the deletions ──
    const purge = async (member: Member): Promise<number> => {
      const LOGOUT = "http://schemas.openid.net/event/backchannel-logout";
      const PURGED = "https://schemas.openid.net/secevent/risc/event-type/account-purged";
      const token = org.idp.logoutToken({ sub: member.user.sub, claims: (claims) => ({ ...claims, events: { [LOGOUT]: {}, [PURGED]: { subject: { format: "iss_sub", iss: org.idp.issuer, sub: member.user.sub } } } }) });
      const answer = await fetch(`${org.base}/api/auth/oidc/backchannel-logout`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: `logout_token=${encodeURIComponent(token)}` }).catch(() => undefined);
      await answer?.text().catch(() => undefined);
      return answer?.status ?? 0;
    };
    const waits = (member: Member): boolean => {
      const file = join(dataDir, "account-erasures.json");
      return existsSync(file) && member.id in ((JSON.parse(readFileSync(file, "utf8")) as { people: Record<string, unknown> }).people);
    };
    const [oneGo, thrown, killed] = members as [Member, Member, Member];
    const tries: Record<string, unknown> = {};
    tries["one go"] = [await purge(oneGo), waits(oneGo)];

    // stopped by an exception at each step in turn: the try says it did not finish and is kept for the next one,
    // and the provider pushes again after each stop.
    const stopped: unknown[] = [];
    for (const step of THROWN) {
      writeFileSync(stopsFile, JSON.stringify({ [thrown.id]: { at: step, how: "throw" } }));
      stopped.push([step, await purge(thrown), waits(thrown)]);
    }
    writeFileSync(stopsFile, "{}");
    tries.exceptions = [stopped, await purge(thrown), waits(thrown)];

    // the server is killed at each step in turn: no answer the first time, then each start goes on with the
    // deletion and is killed one step further, until a start that is left alone finishes it
    const dead = async () => {
      for (const deadline = Date.now() + 120_000; ;) {
        const answers = await fetch(`${org.base}/api/health`).then((res) => res.ok, () => false);
        if (!answers) break;
        if (Date.now() > deadline) throw new Error(`the server was not stopped at its step:\n${org.log().slice(-3000)}`);
        await sleep(100);
      }
      await org.kill("SIGKILL");
    };
    const cut: unknown[] = [];
    for (const [index, step] of KILLED.entries()) {
      writeFileSync(stopsFile, JSON.stringify({ [killed.id]: { at: step, how: "kill" } }));
      if (index === 0) await purge(killed);
      else await org.start().catch(() => undefined);
      await dead();
      cut.push([step, waits(killed)]);
    }
    writeFileSync(stopsFile, "{}");
    await org.start();
    for (const deadline = Date.now() + 60_000; waits(killed) && Date.now() < deadline;) await sleep(200);
    tries.kills = [cut, waits(killed)];
    // one more start for everyone: the engines' own purge takes a last look at the start that follows a deletion
    await sleep(1500);
    await org.kill("SIGTERM");
    await org.start();
    await sleep(4000);
    writeFileSync(stopsFile, "{}");
    await sleep(1500); // debounced writes
    stayer.auth = await org.signIn(stays); // the starts renewed the sign-in
    const stayerAfter = await stayerHas();
    await org.kill("SIGTERM"); // and the flushes of a shutdown bring nothing back

    expect(tries, org.log().slice(-3000)).toEqual({
      "one go": [200, false],
      exceptions: [THROWN.map((step) => [step, 500, true]), 200, false],
      kills: [KILLED.map((step) => [step, true]), false],
    });
    // nothing of the inventory, of their conversations' folders or of their teammate work is left, whatever the step
    expect(Object.fromEntries(members.map((member) => [member.how, present(member)]).filter(([, left]) => (left as string[]).length))).toEqual({});
    const names = whatNames(members);
    const left = names.get(oneGo)!;
    const differs = Object.fromEntries([thrown, killed].map((member) => {
      const theirs = names.get(member)!;
      return [member.how, { more: theirs.filter((entry) => !left.includes(entry)), less: left.filter((entry) => !theirs.includes(entry)) }] as const;
    }).filter(([, { more, less }]) => more.length || less.length));
    expect(differs).toEqual({});
    expect(existsSync(join(dataDir, "account-erasures.json"))).toBe(false);
    // the member who stays has everything
    expect(stayerAfter).toEqual(stayerBefore);
  }, 600_000);
});
