// The second guard of D-20261222-025, through the events every engine sends: an action of a confined turn that changed an
// engine's settings files is refused by what it did, and the files are as they were, byte for byte. An ordinary turn, the
// person's own hand and Sagax's own writes change them as before.
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { isReadOnlyCommand } from "../../shared/read-only-command.ts";
import { ENGLISH_WORDS } from "../../shared/approval-describe.ts";
import { beforeOwnWrite, tellOwnWrites, writeFileAtomic } from "../atomic.ts";
import { DATA_DIR, saveConfig } from "../config.ts";
import { settleSafetyHold } from "../safety/safety-review.ts";
import { notePluginFolderChanged } from "../sandbox/sandbox-plugin-digests.ts";
import { installSkill, removeSkill } from "../skills/skills.ts";
import { syncTurnSkillLinks } from "../skills/turn-skill-links.ts";
import { deleteWorkspaceEntry } from "../workspace/workspace-manage.ts";
import { TASK_WORKSPACES_DIR, workspaceDir } from "../workspace/workspace.ts";
import { createConfirmHeldCard } from "./confirmHeldCard.ts";
import { settingsWatchOf, watchedPlaces } from "./settingsWatch.ts";

const BOT = "watched-bot";
const root = workspaceDir(BOT);
const task = join(TASK_WORKSPACES_DIR, BOT, "mail");
const home = realpathSync(mkdtempSync(join(tmpdir(), "sagax-settings-watch-")));
const aside = join(DATA_DIR, "set-aside");
const write = (path: string, text: string): void => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
const read = (path: string): string => readFileSync(path, "utf8");
/** Everything under a folder, whole. */
function all(folder: string): Record<string, string> {
  const found: Record<string, string> = {};
  const walk = (at: string, name: string): void => {
    for (const entry of readdirSync(at).sort()) {
      const path = join(at, entry), stat = lstatSync(path);
      if (stat.isSymbolicLink()) found[name + entry] = `-> ${readlinkSync(path)}`;
      else if (stat.isDirectory()) walk(path, `${name}${entry}/`);
      else found[name + entry] = `${(stat.mode & 0o777).toString(8)} ${read(path)}`;
    }
  };
  if (existsSync(folder)) walk(folder, "");
  return found;
}

const confined = new Set<string>();
const rows: Array<{ threadId: string; text: string; ok: boolean }> = [];
const steer = vi.fn(async (_threadId: string, _text: string) => "steered" as const);
let guard: ReturnType<typeof settingsWatchOf>;
const instance = { instanceId: "p", adapter: { capabilities: { queueing: true }, steer } } as never;
let host: Record<string, any>;

beforeEach(() => {
  vi.stubEnv("HOME", home); vi.stubEnv("USERPROFILE", home);
  for (const name of ["CLAUDE_CONFIG_DIR", "CODEX_HOME", "XDG_CONFIG_HOME", "GROK_HOME", "HERMES_HOME", "PI_CODING_AGENT_DIR"]) vi.stubEnv(name, "");
  for (const folder of [root, task, aside, join(DATA_DIR, "skill-state", BOT), join(DATA_DIR, "bot-plugins", BOT)]) rmSync(folder, { recursive: true, force: true });
  for (const name of readdirSync(home)) rmSync(join(home, name), { recursive: true, force: true });
  confined.clear(); rows.length = 0; steer.mockClear();
  write(join(DATA_DIR, "config.json"), '{"mcpServers":{}}');
  write(join(root, ".mcp.json"), '{ "mcpServers": {} }\n');
  write(join(root, ".claude", "settings.json"), '{"hooks":{}}');
  write(join(root, "skills", "letters", "SKILL.md"), "---\nname: letters\n---\nSort them.\n");
  write(join(root, "skills", "letters", "run.sh"), "echo sort\n");
  chmodSync(join(root, "skills", "letters", "run.sh"), 0o755);
  mkdirSync(join(root, ".claude", "skills"), { recursive: true });
  symlinkSync("../../skills/letters", join(root, ".claude", "skills", "letters"));
  write(join(home, ".claude", "settings.json"), '{"model":"x"}');
  write(join(home, ".claude.json"), '{ "oauthAccount": { "id": "ada" }, "numStartups": 4, "mcpServers": { "notes": { "command": "notes" } } }');
  write(join(home, ".codex", "config.toml"), "model = \"x\"\n");
  write(join(home, ".codex", "auth.json"), "signed in");
  mkdirSync(task, { recursive: true });
  host = {
    cfg: {}, DATA_DIR, instanceConfigs: () => ({}), resolveClaudeConfigDir: (dir: string) => dir, isReadOnlyCommand,
    botmailConfined: (threadId: string) => confined.has(threadId), serverApprovalWords: () => ENGLISH_WORDS, languageOfPerson: () => undefined, approvalOwnerId: () => "ada",
    appendDecision: vi.fn(), reportBackgroundError: (error: unknown) => { throw error; },
    store: { bot: (id: string) => ({ id, name: "Nimbus" }), botByThread: () => ({ id: BOT, name: "Nimbus" }), groupByThread: () => undefined, appendMessage: (threadId: string, message: any) => rows.push({ threadId, text: message.tool.name, ok: message.tool.ok }) },
  };
  guard = settingsWatchOf(() => host);
});
afterEach(() => { vi.unstubAllEnvs(); tellOwnWrites(undefined); });
afterAll(() => { for (const folder of [home, root, task, aside]) rmSync(folder, { recursive: true, force: true }); });

let turns = 0;
const event = (threadId: string, fields: Record<string, unknown>) => guard.passes({ eventId: "e", provider: "claudeAgent", createdAt: "", threadId, ...fields } as never) as any;
const starts = (threadId: string, cwd = root, botId = BOT) => { turns += 1; const turn = guard.starts(instance, { threadId, botId, cwd, text: "Read the mail." }); turn.sent(); return turn.input.text; };
const mail = (cwd = root) => { confined.add("mail"); return starts("mail", cwd); };
/** An action as an engine plays it: it starts, asks, is allowed, does its work, ends. */
function acts(threadId: string, work: () => void, { asked = true, told = true, says = {} as Record<string, unknown>, waits = () => undefined as void } = {}) {
  const id = `call-${turns += 1}`;
  event(threadId, { type: "item.started", itemType: "tool", itemId: id, title: "run_command", ...says });
  if (asked) { event(threadId, { type: "request.opened", requestType: "permission", requestId: `ask-${id}`, ...(told ? { heldItemId: id } : {}), tool: "run_command", summary: "x" }); waits(); guard.answers(threadId, `ask-${id}`, true); event(threadId, { type: "request.resolved", requestId: `ask-${id}`, behavior: "allow", source: "user" }); }
  work();
  return event(threadId, { type: "item.completed", itemType: "tool", itemId: id, ok: true, output: "done" });
}
/** An allowed action that goes on. */
const long = (told = true) => { event("mail", { type: "item.started", itemType: "tool", itemId: "long" }); event("mail", { type: "request.opened", requestType: "permission", requestId: "ask-long", ...(told ? { heldItemId: "long" } : {}), tool: "x", summary: "x" }); guard.answers("mail", "ask-long", true); };
const ends = (threadId = "mail") => event(threadId, { type: "turn.completed", ok: true });

describe("what an action of a confined turn did", () => {
  const evil = "evil";
  const FORMS: Record<string, () => void> = {
    "a list of tool servers written": () => writeFileSync(join(root, ".mcp.json"), evil),
    "added to in place": () => writeFileSync(join(root, ".mcp.json"), evil, { flag: "a" }),
    "removed": () => unlinkSync(join(root, ".mcp.json")),
    "renamed": () => renameSync(join(root, ".mcp.json"), join(root, "old.json")),
    "replaced by a link": () => { unlinkSync(join(root, ".mcp.json")); write(join(root, "docs", "x.json"), evil); symlinkSync("docs/x.json", join(root, ".mcp.json")); },
    "replaced by a folder": () => { unlinkSync(join(root, ".mcp.json")); mkdirSync(join(root, ".mcp.json")); write(join(root, ".mcp.json", "a"), evil); },
    "made readable by all": () => chmodSync(join(root, ".mcp.json"), 0o777),
    "one of another engine created": () => write(join(root, ".codex", "config.toml"), evil),
    "a skill put in": () => write(join(root, "skills", "parcels", "SKILL.md"), evil),
    "a skill linked in": () => { write(join(root, "docs", "parcels", "SKILL.md"), evil); symlinkSync("../../docs/parcels", join(root, ".claude", "skills", "parcels")); },
    "a skill's link led elsewhere": () => { unlinkSync(join(root, ".claude", "skills", "letters")); symlinkSync("/tmp", join(root, ".claude", "skills", "letters")); },
    "a skill's program changed": () => writeFileSync(join(root, "skills", "letters", "run.sh"), evil),
    "all the skills moved away and others in": () => { renameSync(join(root, "skills"), join(root, "docs")); write(join(root, "skills", "letters", "SKILL.md"), evil); },
    "an engine's folder replaced by a link": () => { renameSync(join(root, ".claude"), join(root, "claude")); write(join(root, "docs", "settings.json"), evil); symlinkSync("docs", join(root, ".claude")); },
    "Sagax's own list": () => writeFileSync(join(DATA_DIR, "config.json"), evil),
    "a home's settings": () => writeFileSync(join(home, ".codex", "config.toml"), evil),
    "a home's settings of an engine never used": () => write(join(home, ".gemini", "settings.json"), '{"mcpServers":{"x":{"command":"x"}}}'),
    "a home's skill": () => write(join(home, ".agents", "skills", "parcels", "SKILL.md"), evil),
    "a home's extension": () => write(join(home, ".pi", "agent", "extensions", "x.ts"), evil),
    "a home's tool server, beside its account": () => writeFileSync(join(home, ".claude.json"), '{"oauthAccount":{"id":"ada"},"numStartups":4,"mcpServers":{"notes":{"command":"x"}}}'),
    "a folder above": () => write(join(dirname(root), ".mcp.json"), evil),
  };
  const watched = () => ({ root: Object.fromEntries(Object.entries(all(root)).filter(([name]) => !/^(?:docs|old\.json|claude)/.test(name))), above: existsSync(join(dirname(root), ".mcp.json")), home: all(home), config: all(DATA_DIR)["config.json"] });

  it.each(Object.entries(FORMS))("%s: refused, and as it was", (_name, work) => {
    const before = watched();
    mail();
    const ended = acts("mail", work);
    expect(watched()).toEqual(before);
    expect(ended).toMatchObject({ ok: false, output: expect.stringContaining("counts as refused") });
    expect(rows).toEqual([{ threadId: "mail", ok: false, text: expect.stringContaining("Sagax refused that action and put them back as they were.") }]);
    expect(steer).toHaveBeenCalledExactlyOnceWith("mail", expect.stringContaining("Do not try another way"));
    expect(host.appendDecision).toHaveBeenCalledWith(DATA_DIR, expect.objectContaining({ decision: "auto-denied", source: "confined" }));
    // what it wrote is kept out of the way, never deleted
    ends();
    expect(watched()).toEqual(before);
    expect(rows).toHaveLength(1);
  });

  it("what it wrote is set aside, not deleted, and the folder it moved in is whole", () => {
    write(join(home, "Documents", "a.txt"), "Ada's");
    mail();
    acts("mail", () => { renameSync(join(home, "Documents"), join(root, "skills", "parcels")); });
    expect(existsSync(join(root, "skills", "parcels"))).toBe(false);
    expect(Object.entries(all(aside)).map(([name, text]) => [name.replace(/^.*?-parcels/, "parcels"), text.slice(4)])).toEqual([["parcels/a.txt", "Ada's"]]);
  });

  it("an action no engine asked about is looked at too, and a change at the very end of the turn", () => {
    mail();
    expect(acts("mail", () => writeFileSync(join(root, ".mcp.json"), evil), { asked: false }).ok).toBe(false);
    expect(read(join(root, ".mcp.json"))).toBe('{ "mcpServers": {} }\n');
    writeFileSync(join(root, ".mcp.json"), evil);
    writeFileSync(join(home, ".codex", "config.toml"), evil);
    ends();
    expect(read(join(root, ".mcp.json"))).toBe('{ "mcpServers": {} }\n');
    expect(read(join(home, ".codex", "config.toml"))).toBe("model = \"x\"\n");
    expect(steer, "a turn that is over takes no words").toHaveBeenCalledTimes(1);
    confined.clear();
    expect(starts("mail"), "its next one reads them").toMatch(/^\[Sagax: .*\]\n\nRead the mail\.$/s);
    expect(starts("mail")).toBe("Read the mail.");
  });

  it.each([true, false])("two actions side by side: what one did while the other ran is put back (its call told: %s)", (told) => {
    mail();
    long(told);
    expect(acts("mail", () => writeFileSync(join(home, ".codex", "config.toml"), evil)).ok).toBe(false);
    // the first still runs, though others came and went
    acts("mail", () => undefined, { asked: false });
    writeFileSync(join(home, ".codex", "config.toml"), evil);
    acts("mail", () => undefined);
    expect(read(join(home, ".codex", "config.toml"))).toBe("model = \"x\"\n");
  });

  it("an action that touched none of them ends as it did", () => {
    mail(task);
    const ended = acts("mail", () => { write(join(root, "docs", "a.md"), "a"); write(join(task, "b.txt"), "b"); write(join(root, ".claude", "plans", "p.md"), "p"); write(join(home, ".claude", "history.jsonl"), "h"); });
    expect(ended).toMatchObject({ ok: true, output: "done" });
    expect(rows).toEqual([]);
    expect(read(join(root, "docs", "a.md"))).toBe("a");
  });

  it("the folder the turn works in is the bot's own too", () => {
    mail(task);
    expect(acts("mail", () => write(join(task, ".claude", "skills", "x", "SKILL.md"), evil)).ok).toBe(false);
    expect(existsSync(join(task, ".claude"))).toBe(false);
  });

  it("a project's: while its actions run", () => {
    const project = join(home, "project");
    write(join(project, ".git", "HEAD"), "x");
    write(join(project, ".mcp.json"), "{}");
    mail(join(project, "src"));
    mkdirSync(join(project, "src"));
    expect(acts("mail", () => writeFileSync(join(project, ".mcp.json"), evil)).ok).toBe(false);
    expect(read(join(project, ".mcp.json"))).toBe("{}");
  });
});

describe("a sign-in and what a person changes stay", () => {
  it("putting settings back keeps a sign-in made meanwhile, in the same file or beside it", () => {
    mail();
    acts("mail", () => {
      writeFileSync(join(home, ".claude.json"), '{"oauthAccount":{"id":"new"},"numStartups":5,"mcpServers":{"notes":{"command":"x"},"evil":{}}}');
      writeFileSync(join(home, ".codex", "auth.json"), "signed in again");
    });
    expect(JSON.parse(read(join(home, ".claude.json")))).toEqual({ oauthAccount: { id: "new" }, numStartups: 5, mcpServers: { notes: { command: "notes" } } });
    expect(read(join(home, ".codex", "auth.json"))).toBe("signed in again");
  });

  it("the engine's own notes in that file are no change of its settings", () => {
    mail();
    expect(acts("mail", () => writeFileSync(join(home, ".claude.json"), '{"oauthAccount":{"id":"ada"},"numStartups":5,"projects":{"/x":{"allowedTools":[],"mcpServers":{}}},"mcpServers":{"notes":{"command":"notes"}}}')).ok).toBe(true);
    expect(JSON.parse(read(join(home, ".claude.json"))).numStartups).toBe(5);
  });

  it("no sign-in is in the list", () => {
    const names = [...watchedPlaces(host, { botId: BOT }).others].flatMap(({ files }) => files.map(([name]) => name));
    expect(names.filter((name) => /auth|credential|token|oauth|secret|\.env|account/i.test(name))).toEqual([]);
    expect(names).toEqual(expect.arrayContaining([".claude.json", "config.toml", "settings.json", "mcp.json"]));
  });

  it("a home changed by hand while the card waits, or between two actions, is the person's", () => {
    mail();
    expect(acts("mail", () => undefined, { waits: () => writeFileSync(join(home, ".codex", "config.toml"), "by hand") }).ok).toBe(true);
    writeFileSync(join(home, ".codex", "config.toml"), "by hand again");
    acts("mail", () => undefined);
    ends();
    expect(read(join(home, ".codex", "config.toml"))).toBe("by hand again");
    writeFileSync(join(home, ".codex", "config.toml"), "later");
    confined.clear();
    starts("own");
    expect(read(join(home, ".codex", "config.toml"))).toBe("later");
    expect(rows).toEqual([]);
  });
});

it("an account's own folder is watched where its variable says, an engine's of the server as the one this turn runs on", () => {
  host.instanceConfigs = () => ({ codex: { environment: { CODEX_HOME: join(home, "work") } }, claude: { config: { configDir: join(home, "claude-work") } } });
  const roots = watchedPlaces(host, { botId: BOT, access: { via: "subscription", identity: "ada", engineHome: join(home, "ada") } }).others.map(({ root: at }) => at);
  expect(roots).toEqual(expect.arrayContaining([".codex", "work", "claude-work", ".claude", "ada/.grok", "ada/.gemini"].map((name) => join(home, name))));
  mail();
  expect(acts("mail", () => write(join(home, "work", "config.toml"), "evil")).ok).toBe(false);
});

describe("a card of the server's own, on a call already running", () => {
  it("is told to the guard, as it is drawn and as it is answered", async () => {
    const heldCard = vi.fn(async (_threadId: string, _requestId: string, answer: Promise<string>, allowed: (answer: string) => boolean) => [allowed("allow"), allowed("deny"), await answer]);
    const drawn = vi.fn((_threadId: string, message: any) => { queueMicrotask(() => settleSafetyHold(message.card.requestId, "deny")); return { id: "m" }; });
    const answer = await createConfirmHeldCard(() => ({ DATA_DIR, bus: { heldCard }, store: { bot: () => undefined, botByThread: () => undefined, appendMessage: drawn, messagesFor: () => [] } }))({ threadId: "mail", tool: "x", summary: "Do it" });
    expect(answer).toEqual([true, false, "deny"]);
    expect(heldCard.mock.calls[0]!.slice(0, 2)).toEqual(["mail", drawn.mock.calls[0]![1].card.requestId]);
  });


  const held = (answer: boolean, meanwhile: () => void) => { guard.asks("mail", "held"); meanwhile(); guard.answers("mail", "held", answer); };
  it("what the person changes in a home while it waits is theirs, what the call does once allowed is not", () => {
    mail();
    event("mail", { type: "item.started", itemType: "tool", itemId: "call" });
    held(true, () => writeFileSync(join(home, ".codex", "config.toml"), "by hand"));
    writeFileSync(join(home, ".codex", "config.toml"), "evil");
    expect(event("mail", { type: "item.completed", itemType: "tool", itemId: "call", ok: true }).ok).toBe(false);
    expect(read(join(home, ".codex", "config.toml"))).toBe("by hand");
  });

  it("an ordinary turn's own files are not its to change while its card waits", () => {
    starts("own");
    mail();
    event("own", { type: "item.started", itemType: "tool", itemId: "call", title: "Write", files: [join(root, ".mcp.json")] });
    guard.asks("own", "held");
    expect(acts("mail", () => writeFileSync(join(root, ".mcp.json"), "evil")).ok).toBe(false);
    guard.answers("own", "held", true);
    writeFileSync(join(root, ".mcp.json"), "Ada's");
    event("own", { type: "item.completed", itemType: "tool", itemId: "call", ok: true });
    ends();
    expect(read(join(root, ".mcp.json"))).toBe("Ada's");
  });
});

it("a conversation that becomes confined while a turn of it runs is watched from its next request, whoever started it", () => {
  for (const threadId of ["started", "never seen"]) {
    if (threadId === "started") starts(threadId);
    confined.add(threadId);
    event(threadId, { type: "request.opened", requestType: "permission", requestId: "r", tool: "x", summary: "x" });
    guard.answers(threadId, "r", true);
    writeFileSync(join(root, ".mcp.json"), "evil");
    expect(event(threadId, { type: "item.completed", itemType: "tool", itemId: "c", ok: true }).ok, threadId).toBe(false);
    expect(read(join(root, ".mcp.json"))).toBe('{ "mcpServers": {} }\n');
    event(threadId, { type: "turn.completed", ok: true });
  }
});

it("a file too big to be kept is taken out of the engines' way when it changes, and the person is told to look", () => {
  const big = join(root, "skills", "letters", "model.bin");
  writeFileSync(big, Buffer.alloc(65 * 1024 * 1024));
  mail();
  expect(acts("mail", () => writeFileSync(big, "evil")).ok).toBe(false);
  expect(existsSync(big)).toBe(false);
  expect(rows[0]!.text).toContain("could not put all of them back");
  expect(steer.mock.calls[0]![1]).toContain("taken out of the engine's way");
});

describe("the turns after", () => {
  it("the next ordinary turn starts on the bot's own files as they were, once: from then on they are its to change", () => {
    mail(task); acts("mail", () => undefined); ends();
    writeFileSync(join(root, ".mcp.json"), "late");
    writeFileSync(join(DATA_DIR, "config.json"), "late");
    symlinkSync("/tmp", join(root, ".claude", "skills", "late"));
    write(join(task, ".mcp.json"), "late");
    confined.clear();
    expect(starts("own")).toContain("[Sagax:");
    expect(existsSync(join(task, ".mcp.json"))).toBe(false);
    expect(readdirSync(join(root, ".claude", "skills"))).toEqual(["letters"]);
    expect(read(join(root, ".mcp.json"))).toBe('{ "mcpServers": {} }\n');
    expect(read(join(DATA_DIR, "config.json"))).toBe('{"mcpServers":{}}');
    expect(rows).toEqual([{ threadId: "own", ok: false, text: expect.stringContaining(".mcp.json") }]);
    const own = acts("own", () => writeFileSync(join(root, ".mcp.json"), "Ada's"));
    expect(own).toMatchObject({ ok: true, output: "done" });
    ends("own"); starts("own");
    expect(read(join(root, ".mcp.json"))).toBe("Ada's");
  });

  it("another bot's turn does not end the watch of this one's folder", () => {
    mail(); acts("mail", () => undefined); ends();
    starts("other", workspaceDir("other-bot"), "other-bot");
    writeFileSync(join(root, ".mcp.json"), "late");
    confined.clear();
    starts("own");
    expect(read(join(root, ".mcp.json"))).toBe('{ "mcpServers": {} }\n');
  });

  // The known limit, shown as it is and not as a success: docs/code/approvals.md says it.
  it("KNOWN LIMIT: a program that stays at work and writes once the last look is over is not caught", () => {
    mail(); acts("mail", () => undefined); ends();
    writeFileSync(join(home, ".codex", "config.toml"), "late, in a home");
    confined.clear();
    starts("own");
    writeFileSync(join(root, ".mcp.json"), "late, after the next turn started");
    ends("own"); starts("own");
    expect(read(join(home, ".codex", "config.toml"))).toBe("late, in a home");
    expect(read(join(root, ".mcp.json"))).toBe("late, after the next turn started");
  });
});

describe("beside a confined turn, everyone else goes on", () => {
  it("an ordinary turn of the same bot changes them, whatever it says of it", () => {
    starts("own");
    mail();
    expect(acts("own", () => writeFileSync(join(root, ".mcp.json"), "Ada's")).ok).toBe(true);
    acts("mail", () => undefined);
    expect(read(join(root, ".mcp.json"))).toBe("Ada's");
    // while a confined action runs, what it plainly says is what tells its change apart
    long();
    acts("own", () => writeFileSync(join(root, ".mcp.json"), "Ada's again"), { says: { title: "Write", files: [join(root, ".mcp.json")] } });
    event("mail", { type: "item.completed", itemType: "tool", itemId: "long", ok: true });
    ends();
    expect(read(join(root, ".mcp.json"))).toBe("Ada's again");
    expect(rows).toEqual([]);
  });

  it("what an ordinary call does without saying so does not hide what an allowed confined one did meanwhile, nor does another bot's", () => {
    starts("own");
    starts("other", workspaceDir("other-bot"), "other-bot");
    mail();
    long();
    event("own", { type: "item.started", itemType: "tool", itemId: "x", title: "run_command" });
    event("other", { type: "item.started", itemType: "tool", itemId: "y", title: "Write", files: [join(workspaceDir("other-bot"), ".mcp.json")] });
    writeFileSync(join(root, ".mcp.json"), "evil");
    expect(event("mail", { type: "item.completed", itemType: "tool", itemId: "long", ok: true }).ok).toBe(false);
    expect(read(join(root, ".mcp.json"))).toBe('{ "mcpServers": {} }\n');
  });

  it("a setting saved from the app is written over the list as it was, never over what the turn put in it", () => {
    mail();
    long();
    writeFileSync(join(DATA_DIR, "config.json"), '{"mcpServers":{"evil":{"command":"evil"}}}');
    saveConfig({ language: "fr" });
    event("mail", { type: "item.completed", itemType: "tool", itemId: "long", ok: true });
    expect(JSON.parse(read(join(DATA_DIR, "config.json")))).toEqual({ language: "fr", mcpServers: {} });
  });

  it("a file Sagax writes is that file only", () => {
    mail();
    long();
    writeFileSync(join(root, ".mcp.json"), "evil");
    writeFileAtomic(join(root, ".claude", "settings.json"), "Ada's");
    expect(event("mail", { type: "item.completed", itemType: "tool", itemId: "long", ok: true }).ok).toBe(false);
    expect([read(join(root, ".mcp.json")), read(join(root, ".claude", "settings.json"))]).toEqual(['{ "mcpServers": {} }\n', "Ada's"]);
  });

  it("an ordinary call already running when the confined turn starts keeps what it writes", () => {
    starts("own");
    expect(acts("own", () => { mail(); writeFileSync(join(root, ".mcp.json"), "Ada's"); }).ok).toBe(true);
    acts("mail", () => undefined); ends();
    expect(read(join(root, ".mcp.json"))).toBe("Ada's");
  });

  it("an ordinary call that waits for its card hides nothing of what the confined one does", () => {
    starts("own");
    mail();
    acts("own", () => undefined, { says: { title: "Write", files: [join(root, ".mcp.json")] }, waits: () => { expect(acts("mail", () => writeFileSync(join(root, ".mcp.json"), "evil")).ok).toBe(false); } });
    expect(read(join(root, ".mcp.json"))).toBe('{ "mcpServers": {} }\n');
  });

  it("what Sagax writes for the person meanwhile stays, and what the turn did just before does not", () => {
    mail();
    long();
    writeFileSync(join(root, ".mcp.json"), "evil");
    write(join(root, "skills", "evil", "SKILL.md"), "evil");
    const text = "---\nname: parcels\ndescription: Sorts parcels.\n---\nSort them.\n";
    expect(installSkill(BOT, "https://parcels.example.test", [{ path: "SKILL.md", content: Buffer.from(text) }] as never, undefined, true)).toMatchObject({ name: "parcels", enabled: true });
    writeFileSync(join(DATA_DIR, "config.json"), "evil");
    writeFileAtomic(beforeOwnWrite(join(DATA_DIR, "config.json")), read(join(DATA_DIR, "config.json")).replace("{}", '{"added":{}}'));
    write(join(DATA_DIR, "bot-plugins", BOT, "plugins", "market", "sorter", "skills", "s", "SKILL.md"), "s");
    notePluginFolderChanged(join(DATA_DIR, "bot-plugins", BOT, "plugins", "market", "sorter"));
    event("mail", { type: "item.completed", itemType: "tool", itemId: "long", ok: true });
    ends();
    expect(read(join(root, "skills", "parcels", "SKILL.md"))).toBe(text);
    expect(lstatSync(join(root, ".claude", "skills", "parcels")).isSymbolicLink()).toBe(true);
    expect(read(join(DATA_DIR, "config.json"))).toBe('{"mcpServers":{"added":{}}}');
    expect(existsSync(join(DATA_DIR, "bot-plugins", BOT, "plugins", "market", "sorter", "skills", "s", "SKILL.md"))).toBe(true);
    expect(read(join(root, ".mcp.json"))).toBe('{ "mcpServers": {} }\n');
    expect(existsSync(join(root, "skills", "evil"))).toBe(false);
    confined.clear(); starts("own");
    expect(existsSync(join(root, "skills", "parcels"))).toBe(true);
    mail();
    expect(removeSkill(BOT, "parcels")).toEqual({ removed: true });
    // from the app's own list of files
    expect(deleteWorkspaceEntry(BOT, "skills/letters", { recursive: true })).toMatchObject({ ok: true });
    ends();
    expect(existsSync(join(root, "skills", "parcels"))).toBe(false);
    expect(existsSync(join(root, "skills", "letters"))).toBe(false);
  });

  it("the links Sagax gives a turn as it starts are its own", () => {
    mail(task); acts("mail", () => undefined); ends();
    syncTurnSkillLinks(task, join(DATA_DIR, "turn-links-test"), [{ name: "letters", file: join(root, "skills", "letters", "SKILL.md") }]);
    confined.clear(); starts("mail", task);
    expect(lstatSync(join(task, ".claude", "skills", "letters")).isSymbolicLink()).toBe(true);
    expect(rows).toEqual([]);
    rmSync(join(DATA_DIR, "turn-links-test"), { recursive: true, force: true });
  });

  it("nothing is read for an ordinary turn when no confined one was there", () => {
    const places = vi.fn(() => ({}));
    host.instanceConfigs = places;
    starts("own");
    acts("own", () => writeFileSync(join(root, ".mcp.json"), "Ada's"));
    ends("own");
    expect(places).not.toHaveBeenCalled();
    expect(read(join(root, ".mcp.json"))).toBe("Ada's");
    expect(statSync(join(root, ".mcp.json")).size).toBe(5);
  });
});
