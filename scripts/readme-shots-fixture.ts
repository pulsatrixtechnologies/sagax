// The README screenshots' fixture: the verification server (fake engines,
// a disposable home, never ~/.sagax) seeded with a small team of invented
// bots, a conversation that uses tools and waits on an approval, a group,
// and routines; then the full app on a Vite dev server whose /api reaches
// only that fixture. Every name, message and file in it is made up.
// Each screen is lived-in (D-20261220-139): the routines have the runs of
// their last seven days, Memory holds records of every kind, one bot has its
// instructions, rules, documents and skills, each bot a week of usage, and
// three apps and the Claude account's connectors are connected.
// Prints {appUrl, ...} as JSON and serves until killed.
//
// Shots: scripts/capture/readme-shots.mjs drives a 1440x900 window at 2x in
// the README's appearance (Studio, dark, tool calls off; README_SETUP there).
// The scene of the next turn can be rewritten while the fixture runs: write
// {reply, tools, mode, env} to the printed `scenePath` and send a message
// (the capture script does that for its animated captures). The printed
// `phone` is a paired phone session on the same server (endpoint, bearer,
// environment), so the iPhone and iPad captures show this same fixture.
//
//   node --experimental-strip-types scripts/readme-shots-fixture.ts
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createServer } from "vite";

import { waitForExit } from "../server/testing/cleanup.ts";
import { startFakeHttpMcp } from "../server/testing/fake-http-mcp-server.ts";
import { launchVerificationServer, verificationServerArgs, verificationServerEnvironment } from "./control-omb.ts";
import { fixtureApi, parkUntilSignal } from "./testing/preview-fixture.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
// The connectors of the Claude account the fake engine stands for (`claude mcp list`).
process.env.FAKE_CLAUDE_MCP_LIST ??= ["Gmail", "Google Calendar", "Google Drive"].map((name) => `claude.ai ${name}: https://example.invalid/mcp - \u2713 Connected`).join("\n");
const fixture = await launchVerificationServer({ ...process.env, FAKE_CLAUDE_EXIT_AFTER_TURN: "1" }, undefined, undefined, undefined, undefined, undefined, ["codex"]);
const { url, dataDir } = fixture.info;
const api = fixtureApi(url, { headers: { origin: url } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// One wrapper CLI that reads the scene for the next turn from a file: each
// turn is a fresh process (FAKE_CLAUDE_EXIT_AFTER_TURN), so each turn plays
// the scene written just before it.
const scenePath = join(dataDir, "scene.json");
const wrapper = join(dataDir, "scene-claude.mjs");
writeFileSync(wrapper, [
  "#!/usr/bin/env node",
  'import { readFileSync } from "node:fs";',
  `const scene = JSON.parse(readFileSync(${JSON.stringify(scenePath)}, "utf8"));`,
  "process.env.FAKE_CLAUDE_REPLIES = JSON.stringify([scene.reply ?? 'Done.']);",
  "process.env.FAKE_CLAUDE_TOOL_CALLS = JSON.stringify(scene.tools ?? []);",
  "if (scene.mode) process.env.FAKE_CLAUDE_MODE = scene.mode;",
  "if (scene.env) Object.assign(process.env, scene.env);",
  `await import(${JSON.stringify(pathToFileURL(join(root, "server/testing/fake-claude-cli.ts")).href)});`,
].join("\n"), { mode: 0o700 });
writeFileSync(scenePath, JSON.stringify({ reply: "Hi! Ready when you are." }));
await api("PATCH", "/api/instances/claude", { cli: wrapper, displayName: "Claude Code" }).catch((e) => console.error("[fixture] instance", String(e)));
await api("PATCH", "/api/config", { features: { showToolCalls: false }, language: "en", profile: { name: "Alex Morgan", email: "alex@example.com" } }).catch((e) => console.error("[fixture] config", String(e)));

const BOTS = [
  { key: "atlas", name: "Atlas", title: "Team lead", color: "blue", look: { character: "owl" }, pinned: true },
  { key: "pixel", name: "Pixel", title: "Frontend engineer", color: "red", look: { character: "owl" } },
  { key: "scout", name: "Scout", title: "QA and release", color: "orange", look: { character: "shape", shape: "hexagon" } },
  { key: "quill", name: "Quill", title: "Docs writer", color: "teal", look: { character: "owl" } },
  { key: "ledger", name: "Ledger", title: "Finance analyst", color: "purple", look: { character: "shape", shape: "squircle" } },
  { key: "nova", name: "Nova", title: "Research", color: "green", look: { character: "shape", shape: "cloud" } },
] as const;

const before = (await api("GET", "/api/bots?messages=0")).bots ?? [];
const ids: Record<string, { id: string; threadId: string }> = {};
for (const spec of BOTS) {
  const created = (await api("POST", "/api/bots", { name: spec.name, title: spec.title })).bot;
  ids[spec.key] = { id: created.id, threadId: created.threadId };
  await api("PATCH", `/api/bots/${created.id}`, { color: spec.color, mascotLook: spec.look, ...("pinned" in spec ? { pinned: true } : {}) }).catch((e) => console.error("[fixture] patch", spec.name, String(e)));
}
for (const extra of before) await api("DELETE", `/api/bots/${extra.id}`).catch(() => {});

// Routines, each with the runs of its last seven days. A run cannot be made
// in the past through the API, and the server reads routines.json when it
// starts only: so the server stops, one run is written for every scheduled
// time already passed (one of them failed, then passed again the next night),
// and it starts again on the same folder and port.
const routine = (botKey: string, name: string, prompt: string, schedule: unknown) =>
  api("POST", "/api/routines", { name, prompt, botId: ids[botKey]!.id, runOn: "maus", schedule, durationMinutes: 30 }).catch((e) => console.error("[fixture] routine", name, String(e)));
await routine("atlas", "Morning briefing", "Summarize what moved overnight and what blocks today.", { type: "daily", time: "09:30", weekdays: [1, 2, 3, 4, 5] });
await routine("pixel", "Dependency updates", "Update dependencies and open one pull request.", { type: "daily", time: "13:00", weekdays: [2] });
await routine("scout", "Release checklist", "Walk the release checklist and flag anything missing.", { type: "daily", time: "15:00", weekdays: [4] });
await routine("ledger", "Invoice reminders", "List unpaid invoices and draft reminders.", { type: "daily", time: "11:00", weekdays: [1] });
await routine("nova", "Competitor watch", "Summarize what competitors shipped this week.", { type: "daily", time: "14:00", weekdays: [3] });
await routine("quill", "Changelog draft", "Draft the changelog from merged pull requests.", { type: "daily", time: "11:30", weekdays: [5] });
await routine("ledger", "Weekly spend report", "Report cloud and tool spend for the week.", { type: "daily", time: "16:00", weekdays: [5] });
await routine("scout", "Nightly test pass", "Run the full test pass on main and post the result.", { type: "daily", time: "02:00", weekdays: [0, 1, 2, 3, 4, 5, 6] });
await routine("quill", "Docs link check", "Check every link in the docs and fix the broken ones.", { type: "daily", time: "10:00", weekdays: [1, 3] });
await routine("nova", "Industry digest", "Read the week's news on AI agents and write a short digest.", { type: "daily", time: "09:00", weekdays: [4] });

const RUN_RESULTS: Record<string, string[]> = {
  "Morning briefing": ["Overnight: the pricing page was merged and the signup fix is in review. Nothing blocks today.", "Two things moved: the release notes draft is ready and the preview build is green. One review waits on you."],
  "Dependency updates": ["Updated 14 packages in one pull request. The tests pass; two major versions are left for a separate change."],
  "Release checklist": ["Checklist walked: 11 of 12 items are done. Missing: the changelog entry for the new pricing page."],
  "Invoice reminders": ["Three invoices are unpaid, for $4,820 in all. A short reminder is drafted for each one."],
  "Competitor watch": ["Three launches this week: a new pricing tier, a mobile app refresh and a public roadmap. Summary is in the Library."],
  "Changelog draft": ["Drafted the changelog from 9 merged pull requests: 3 features, 5 fixes and 1 docs change."],
  "Weekly spend report": ["Spend this week is $512, down 4% from last week. Staging is still the largest line."],
  "Nightly test pass": ["Test pass finished: 118 passed, 0 failed. Lighthouse is 97 on mobile.", "Test pass finished: 117 passed, 0 failed, 1 skipped. Build time is 4 min 12 s.", "Test pass finished: 118 passed, 0 failed. No flaky test this run."],
  "Docs link check": ["Checked 214 links: 2 were broken and are fixed, both in the install guide.", "Checked 214 links: all of them answer."],
  "Industry digest": ["This week's digest is ready: five stories on AI agents, each with a two line summary."],
};
let server: ChildProcess | undefined;
{
  const DAY = 86_400_000;
  const now = Date.now();
  const stored = ((await api("GET", "/api/routines")).routines ?? []) as Array<{ id: string; name: string; prompt: string; botId: string; schedule: { time: string; weekdays: number[] } }>;
  const runs: Array<Record<string, unknown>> = [];
  for (const item of stored) {
    const [hour, minute] = item.schedule.time.split(":").map(Number);
    const results = RUN_RESULTS[item.name] ?? ["Done."];
    for (let back = 7; back >= 0; back--) {
      const day = new Date(now - back * DAY);
      const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute).getTime();
      if (!item.schedule.weekdays.includes(new Date(at).getDay()) || at > now - 10 * 60_000 || at < now - 7 * DAY) continue;
      // the nightly pass failed once, four nights ago
      const failed = item.name === "Nightly test pass" && back === 4;
      const startedAt = at + 2_000;
      const finishedAt = startedAt + 45_000 + ((back * 37 + item.name.length * 11) % 140) * 1_000;
      runs.push({
        id: randomUUID(), routineId: item.id, routineName: item.name, botId: item.botId, target: "bot", runOn: "maus", prompt: item.prompt,
        durationMinutes: 30, attachments: [], scheduledFor: at, createdAt: at, startedAt, finishedAt, manual: false, triggerSource: "schedule", seenAt: finishedAt,
        ...(failed ? { status: "failed", error: "The preview build did not start in time." } : { status: "completed", output: results[back % results.length] }),
      });
    }
  }
  await waitForExit(fixture.child, { signal: "SIGTERM" });
  const path = join(dataDir, "routines.json");
  const file = JSON.parse(readFileSync(path, "utf8"));
  file.runs = [...(file.runs ?? []), ...runs];
  writeFileSync(path, JSON.stringify(file), { mode: 0o600 });
  // the person's name, where the app reads it for "Top users" (read when the server starts)
  const principalsPath = join(dataDir, "principals.json");
  const principals = JSON.parse(readFileSync(principalsPath, "utf8"));
  for (const principal of principals.principals ?? []) if (principal.local && principal.kind === "human") principal.name = "Alex Morgan";
  writeFileSync(principalsPath, JSON.stringify(principals), { mode: 0o600 });
  const env = verificationServerEnvironment({ ...process.env, FAKE_CLAUDE_EXIT_AFTER_TURN: "1" }, dataDir, Number(new URL(url).port));
  const log = openSync(fixture.info.logPath, "a", 0o600);
  server = spawn(process.execPath, verificationServerArgs(env), { cwd: root, env, stdio: ["ignore", log, log] });
  closeSync(log);
  for (let i = 0; ; i++) {
    try { if ((await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(1_000) })).ok) break; } catch { /* not up yet */ }
    if (i > 240 || server.exitCode !== null) throw new Error(`the fixture's server did not start again; see ${fixture.info.logPath}`);
    await sleep(500);
  }
}
/** Stops the server that holds the fixture now, then removes its folder. */
const closeFixture = async () => { await waitForExit(server, { signal: "SIGTERM" }); await fixture.close(); };

const messagesOf = async (threadId: string) => (await api("GET", `/api/threads/${threadId}/messages?limit=200`)).messages as Array<{ role: string; card?: { requestId?: string } }>;
const turn = async (key: string, text: string, scene: Record<string, unknown>, threadId = ids[key]!.threadId) => {
  writeFileSync(scenePath, JSON.stringify(scene));
  const count = (await messagesOf(threadId)).filter((m) => m.role === "bot").length;
  await api("POST", `/api/bots/${ids[key]!.id}/messages`, { threadId, text });
  for (let i = 0; i < 300; i++) {
    await sleep(200);
    const bots = (await messagesOf(threadId)).filter((m) => m.role === "bot").length;
    if (bots > count) { await sleep(800); return; }
  }
  console.error(`[fixture] no reply from ${key}`);
};

await turn("ledger", "How did cloud spend move this month?", { reply: "Cloud spend is **$2,140** this month, up 9% from last month. Most of it is the new staging environment. I can draft a cheaper plan if you want." });
await turn("quill", "Refresh the getting started guide with the new screenshots.", { reply: "Updated: new screenshots, a shorter install section and a fixed link to the FAQ." });
await turn("nova", "Find three recent articles on passkeys for our blog roundup.", { reply: "Here are three solid picks, each with a one line summary. I left the links in the roundup draft." });
await turn("scout", "Run the full test pass on the preview build.", { reply: "Test pass finished: **118 passed, 0 failed**. Lighthouse is 97 on mobile." });
await turn("atlas", "Plan the week for the website launch.", { reply: "Plan is ready: Pixel ships the signup fix today, Scout tests Thursday, release Friday 10 AM." });

// Pixel: a real task with tools, then a push that waits for the owner.
await api("PATCH", `/api/bots/${ids.pixel!.id}/tasks/${ids.pixel!.threadId}`, { approvalMode: "ask" }).catch((e) => console.error("[fixture] approval mode", String(e)));
await turn("pixel", "The signup button overlaps the footer on small screens. Can you fix it?", {
  tools: [
    { name: "Grep", input: { pattern: "SignupButton", path: "src" }, output: "src/components/SignupForm.tsx:42", ok: true },
    { name: "Read", input: { file_path: "src/components/SignupForm.tsx" }, output: "export function SignupForm() { ... }", ok: true },
    { name: "Edit", input: { file_path: "src/components/SignupForm.tsx", old_string: "position: fixed", new_string: "position: sticky" }, output: "Edited 1 line", ok: true },
    { name: "Bash", input: { command: "pnpm test signup" }, output: "12 passed", ok: true },
  ],
  reply: [
    "Fixed. The button was `position: fixed` inside a scrolling form, so on screens under 400 px it sat on top of the footer.",
    "",
    "- **Change:** `SignupForm.tsx` now uses a sticky footer bar, so the button stays visible without covering anything.",
    "- **Tests:** the 12 signup tests pass, and I added one for a 360 px wide screen.",
    "- **Preview:** the branch `fix/signup-mobile` is ready to push.",
    "",
    "Want me to push it and open the pull request?",
  ].join("\n"),
});
writeFileSync(scenePath, JSON.stringify({ mode: "hang" }));
const dump = join(dataDir, "fake-claude-dump.json");
rmSync(dump, { force: true });
await api("POST", `/api/bots/${ids.pixel!.id}/messages`, { threadId: ids.pixel!.threadId, text: "Yes, push it and open the PR." });
for (let i = 0; i < 150 && !existsSync(dump); i++) await sleep(200);
let socket: ReturnType<typeof connect> | undefined;
try {
  const socketPath = JSON.parse(readFileSync(dump, "utf8")).mcpConfig.mcpServers.ogb.args.at(-1) as string;
  socket = connect(socketPath);
  await new Promise<void>((resolve, reject) => { socket!.once("connect", resolve); socket!.once("error", reject); });
  socket.write(JSON.stringify({ t: "ask", id: "readme-push", tool: "Bash", input: { command: "git push origin fix/signup-mobile && gh pr create --fill" } }) + "\n");
} catch (error) { console.error("[fixture] approval", String(error)); }

// A group.
const group = await api("POST", "/api/groups", { name: "Launch room", memberIds: [ids.atlas!.id, ids.pixel!.id, ids.scout!.id] }).catch((e) => { console.error("[fixture] group", String(e)); return null; });
// The group's two exchanges: a mention makes that bot answer.
const groupId = group?.group?.id ?? group?.id;
const groupThread = group?.group?.threadId ?? group?.threadId;
const groupTurn = async (text: string, reply: string) => {
  writeFileSync(scenePath, JSON.stringify({ reply, tools: [] }));
  const count = (await messagesOf(groupThread)).filter((m) => m.role === "bot").length;
  await api("POST", `/api/groups/${groupId}/messages`, { text, threadId: groupThread });
  for (let i = 0; i < 300 && (await messagesOf(groupThread)).filter((m) => m.role === "bot").length <= count; i++) await sleep(300);
  await sleep(1500);
};
if (groupId && groupThread) {
  await groupTurn("@Atlas where are we on the 2.0 website launch for Friday?", "Here is the status:\n\n- **Pricing page**: done and reviewed.\n- **Signup flow**: Pixel fixed the mobile layout bug, the push is waiting for approval.\n- **Release notes**: Scout drafts them once the build is green.\n\nOne open question: do we keep the old blog URLs, or redirect them?");
  await groupTurn("Redirect them. @Scout run the full test pass on the preview and tell us if anything blocks Friday.", "Test pass finished: **118 passed, 0 failed**. Lighthouse is 97 on mobile. Nothing blocks Friday. I will post the release notes draft here in a few minutes.");
}
// What the bots remember: records of every kind, each fact with the place it
// was read (a conversation, a bot's notes, the Library), on days counted back
// from today.
{
  const dayAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  let marks = 0;
  type Fact = [daysAgo: number, from: "chat" | "notes" | "library", text: string];
  const SOURCES = { chat: "sagax-chat", notes: "sagax-notes", library: "sagax-library" } as const;
  const record = async (kind: string, title: string, description: string, facts: Fact[], head: Record<string, string> = {}) => {
    const lines = facts.map(([days, from, text]) => ({ mark: `rd${String(++marks).padStart(3, "0")}`, days, from, text }));
    const text = [
      "---", `kind: ${kind}`, `title: ${title}`, `description: ${description}`, ...Object.entries(head).map(([key, value]) => `${key}: ${value}`), "---",
      "## Facts", ...lines.map((line) => `- ${dayAgo(line.days)} · from ${line.from} · ${line.text} · ^${line.mark}`),
      "", "## Sources", ...lines.map((line) => `^${line.mark} · source ${SOURCES[line.from]} · item readme-${line.mark} · read ${dayAgo(Math.max(0, line.days - 1))} · sure 0.9 · "${line.text}"`),
      "",
    ].join("\n");
    await api("POST", "/api/me/memory-records/record", { kind, title, text }).catch((e) => console.error("[fixture] memory", title, String(e)));
  };
  await record("company", "Acme Print Shop", "Prints the launch posters and the stickers", [[9, "chat", "Delivers the launch posters two days before the release"], [5, "notes", "Needs the final artwork as a PDF"]]);
  await record("company", "Example Hosting", "Hosts the website and the preview builds", [[12, "notes", "The staging environment is the largest line of the cloud bill"], [3, "chat", "Preview builds stay online for seven days"]]);
  await record("company", "Demo Design Studio", "Designed the new signup flow", [[14, "chat", "Delivered the signup mockups for small screens"], [6, "library", "Owns the icon set used on the pricing page"]]);
  await record("person", "Jordan Lee", "Designer, signup flow", [[10, "chat", "Reviews every change to the signup form"], [4, "notes", "Prefers a short written summary over a call"]]);
  await record("person", "Sam Rivera", "Support lead", [[8, "chat", "Collects the questions people ask most after a release"], [2, "notes", "Reads the release notes before they go out"]]);
  await record("person", "Taylor Kim", "Finance", [[11, "chat", "Approves the cloud budget each month"], [5, "notes", "Wants the weekly spend report on Friday afternoon"]]);
  await record("person", "Robin Chen", "Marketing", [[7, "chat", "Writes the launch announcement"], [1, "notes", "Needs the changelog draft by Thursday"]]);
  await record("project", "Website 2.0 launch", "New pricing page, signup flow and blog redirects", [[13, "chat", "Release is planned for Friday at 10 AM"], [3, "notes", "The signup fix and the release notes are the last two items"], [1, "chat", "The full test pass is green on the preview build"]]);
  await record("project", "Signup redesign", "A faster signup on small screens", [[14, "chat", "The signup button overlapped the footer under 400 px"], [2, "notes", "The signup form now uses a sticky footer bar"]]);
  await record("project", "Docs refresh", "Getting started guide and FAQ", [[9, "notes", "New screenshots and a shorter install section"], [4, "library", "The FAQ opens with the three most asked questions"]]);
  await record("decision", "Redirect the old blog URLs", "The old addresses keep working", [[2, "chat", "Old blog links redirect to the new ones instead of being kept"]]);
  await record("decision", "Release on Friday at 10 AM", "One release window a week", [[13, "chat", "Releases go out on Friday morning, after the nightly test pass"]]);
  await record("decision", "Keep the signup form to three fields", "Name, email and password only", [[10, "chat", "The signup form asks for three fields; the rest comes after the first sign-in"]]);
  await record("decision", "The pricing page ships with the launch", "No separate release", [[8, "chat", "The pricing page goes live with the 2.0 website, not before"]]);
  await record("decision", "A red test pass blocks the release", "No exception on release day", [[6, "notes", "A failed nightly test pass stops the Friday release until it is green"]]);
  await record("promise", "Send the launch recap to the team", "After the Friday release", [[1, "chat", "Atlas sends a recap of the launch the same afternoon"]], { owes: "Atlas", to: "Alex Morgan", due: dayAgo(-4), state: "open" });
  await record("promise", "Review the signup copy", "Before the release notes go out", [[2, "chat", "Alex reviews the signup page copy before Thursday"]], { owes: "Alex Morgan", to: "Jordan Lee", due: dayAgo(-2), state: "open" });
  await record("document", "Launch checklist", "The twelve items of a release", [[6, "library", "Covers tests, release notes, redirects and the announcement"]]);
  await record("document", "Signup copy v3", "The text of the signup page", [[5, "library", "Third version of the signup copy, shortened for small screens"]]);
  await record("document", "Pricing FAQ", "Answers on plans and billing", [[7, "library", "Nine questions on plans, invoices and refunds"]]);
  await api("PUT", "/api/me/memory-records/record", { id: "people/me", text: ["---", "kind: me", "title: Alex Morgan", "---", "## Facts", `- ${dayAgo(20)} · from you · Leads the 2.0 website launch · ^me01`, `- ${dayAgo(20)} · from you · Prefers short summaries with the decision first · ^me02`, ""].join("\n") }).catch((e) => console.error("[fixture] memory me", String(e)));
}

// A bot's page (Quill): who it is, its rules, two documents and two skills.
{
  const quill = ids.quill!.id;
  const put = (method: string, path: string, body: unknown) => api(method, `/api/bots/${quill}${path}`, body).catch((e) => console.error("[fixture] quill", path, String(e)));
  await put("PATCH", "/profile", { soul: [
    "# Quill",
    "",
    "You are Quill, the team's docs writer. You keep the guides, the FAQ and the changelog clear and current.",
    "",
    "## Voice",
    "",
    "- Plain words, short sentences, the answer first.",
    "- One idea per paragraph; steps as a numbered list.",
    "- Friendly, never chatty. No exclamation marks.",
    "",
    "## How you work",
    "",
    "- Read the merged pull requests before writing a changelog.",
    "- Show a draft and wait for a yes before publishing a page.",
    "- When a screenshot is out of date, say so and offer a new one.",
    "",
  ].join("\n") });
  await put("PUT", "/rules/sets/rules/text", { text: ["- Never publish a page without a yes from Alex.", "- Every guide opens with what the reader will be able to do.", "- Link to the FAQ instead of repeating it.", ""].join("\n") });
  await put("PUT", "/workspace/file", { path: "docs/style-guide.md", text: "# Style guide\n\nSentence case for titles. Second person. Present tense.\n" });
  await put("PUT", "/workspace/file", { path: "docs/glossary.md", text: "# Glossary\n\n- **Preview build**: the version tested before a release.\n- **Changelog**: what changed, for the people who use the product.\n" });
  const skill = (name: string, description: string, body: string) => put("POST", "/skill-template", { name, description, source: "template", enabled: true, text: `---\nname: ${name}\ndescription: ${description}\n---\n${body}\n` });
  await skill("changelog-draft", "Draft the changelog from the merged pull requests of the week.", "1. List the merged pull requests.\n2. Group them: features, fixes, docs.\n3. Write one line each, for the people who use the product.");
  await skill("link-check", "Check every link of the docs and fix the broken ones.", "1. Collect the links of every page.\n2. Open each one.\n3. Fix what is broken and list what changed.");
}

// The work of the last days, for each bot's Analytics: the usage ledger holds
// one line per turn, read on every request. Past days cannot be made by
// sending messages, so their lines are written in the shape the server writes.
{
  const DAY = 86_400_000;
  const now = Date.now();
  mkdirSync(join(dataDir, "usage"), { recursive: true });
  BOTS.forEach((spec, order) => {
    for (let back = 6; back >= 1; back--) {
      const turns = 3 + ((back * 5 + order * 3) % 6);
      for (let n = 0; n < turns; n++) {
        const at = new Date(now - back * DAY - n * 47 * 60_000);
        const input = 5_200 + ((back * 911 + n * 353 + order * 127) % 6_400);
        const output = 420 + ((back * 173 + n * 97 + order * 61) % 1_300);
        const costUsd = Math.round((input * 3 + output * 15) / 10_000) / 100;
        appendFileSync(join(dataDir, "usage", `${at.toISOString().slice(0, 7)}.jsonl`), `${JSON.stringify({
          botId: ids[spec.key]!.id, botName: spec.name, threadId: ids[spec.key]!.threadId, instanceId: "claude", driverKind: "claudeAgent", model: "claude-sonnet-5",
          models: [{ model: "claude-sonnet-5", inputTokens: input, outputTokens: output, cachedInputTokens: 0, costUsd }], input, output, cachedInput: 0, costUsd,
          durationMs: (4 + ((back * 7 + n * 3 + order) % 11)) * 60_000, trigger: { kind: "owner" }, costSource: "reported", at: at.toISOString(),
        })}\n`, { mode: 0o600 });
      }
    }
  });
}

// Connected apps: three of the catalog's apps answer as MCP servers (a
// stand-in server of this process), beside the Claude account's connectors.
const apps = await startFakeHttpMcp();
for (const name of ["notion", "figma", "sentry"]) {
  await api("POST", "/api/mcp/servers", { name, type: "http", url: apps.url }).catch((e) => console.error("[fixture] app", name, String(e)));
  await api("PATCH", `/api/mcp/servers/${name}`, { enabled: true }).catch((e) => console.error("[fixture] app on", name, String(e)));
}

await api("PATCH", "/api/config", { onboarding: { completedAt: new Date().toISOString(), version: 999, reelSeen: true } }).catch((e) => console.error("[fixture] onboarding", String(e)));

// The phone apps' captures pair with this same server, the way a phone pairs
// with a computer: a code, then a bearer for that phone.
const phone = await (async () => {
  try {
    const opened = await api("POST", "/api/auth/pairing", { label: "readme-phone", scopes: ["admin", "client"] });
    const paired = await api("POST", "/api/auth/pair", { code: opened.code, label: "Readme phone" });
    return { endpoint: url, token: paired.token as string, environmentId: (paired.environment?.environmentId ?? null) as string | null };
  } catch (error) { console.error("[fixture] phone pairing", String(error)); return null; }
})();

const port = Number(new URL(url).port);
const ui = await createServer({
  root,
  logLevel: "warn",
  // its own dependency cache: node_modules/.vite is shared by every checkout
  // that links the same node_modules, and another dev server re-optimizing it
  // leaves this page blank ("Outdated Optimize Dep")
  cacheDir: join(dataDir, "vite-cache"),
  // SAGAX_README_UI_PORT pins the UI to one port (an agent's 5176-5206 range); unset, any free port
  server: { host: "127.0.0.1", port: Number(process.env.SAGAX_README_UI_PORT) || 0, strictPort: Boolean(process.env.SAGAX_README_UI_PORT), proxy: {
    "/api": { ws: true, target: url },
    "/.well-known/openmausbot/environment": { target: url },
  } },
});
try { await ui.listen(); } catch (error) {
  // a taken UI port: stop the server too, or it outlives this process
  socket?.destroy();
  await closeFixture();
  await apps.close();
  throw error;
}
console.log(JSON.stringify({ appUrl: ui.resolvedUrls?.local[0], url, port, serverPid: server?.pid ?? fixture.info.pid, dataDir, scenePath, ids, groupId: group?.group?.id ?? group?.id ?? null, phone }));
await parkUntilSignal();
socket?.destroy();
await ui.close();
// the server first: nothing may outlive this process
await closeFixture();
await apps.close();
