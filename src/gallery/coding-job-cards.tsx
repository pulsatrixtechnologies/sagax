/** Isolated gallery for headless screenshots of a coding job in the bot's
 * chat (#2148, JC 2026-11-06): the card while it runs (status, elapsed time,
 * Stop) and once finished (branch, short result, PR link), under the person's
 * request. It never opens a thread. Neutral fictional bot and repo.
 * Not shipped in the app.
 * ?skin=<id>&lang=<code> */
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";

import { CodeTaskBody } from "../components/CodeTaskBody";
import { CodingJobCard } from "../components/CodingJobCard";
import { codeTaskCounts, codeTaskSummary } from "../lib/code-task-card";
import { codingRows } from "../lib/coding-chat";
import type { Message } from "../state/store";
import { codingJobView } from "../lib/coding-job-card";
import type { BotActivityItem } from "../lib/bot-activity";
import { loadLocale } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { StoreProvider } from "../state/store";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
await loadLocale(params.get("lang") ?? "fr");

const NOW = Date.now();
const M = 60_000;
const running = {
  id: "thread:job-1", kind: "session", botId: "pepper", botName: "Pepper", title: "Corriger l'ordre des colonnes du tableau de dispatch",
  status: "running", startedAt: NOW - 6 * M - 12_000, updatedAt: NOW, threadId: "job-1", coding: true, currentStep: "Exécute les tests du tableau",
  code: { folder: "/srv/repos/dispatch-board", branch: "fix/column-order", repo: "acme/dispatch-board", pullRequests: [], branches: [{ name: "fix/column-order", repo: "acme/dispatch-board", pushed: false, at: NOW - 2 * M }], commits: [] },
} as BotActivityItem;
const finished = {
  id: "thread:job-0", kind: "session", botId: "pepper", botName: "Pepper", title: "Ajouter le widget des outils TI",
  status: "finished", startedAt: NOW - 52 * M, endedAt: NOW - 31 * M, updatedAt: NOW - 31 * M, threadId: "job-0", coding: true,
  code: {
    folder: "/srv/repos/marketplace", branch: "feat/it-tools-widget", repo: "acme/marketplace",
    pullRequests: [{ repo: "acme/marketplace", number: 42, title: "Widget des outils TI", url: "https://github.com/acme/marketplace/pull/42", action: "opened", branch: "feat/it-tools-widget", at: NOW - 32 * M }],
    branches: [{ name: "feat/it-tools-widget", repo: "acme/marketplace", pushed: true, url: "https://github.com/acme/marketplace/tree/feat/it-tools-widget", at: NOW - 33 * M }],
    commits: [],
  },
} as BotActivityItem;
const result = "J'ai ajouté le widget en grille de trois colonnes, avec ses tests. Les 48 tests passent et la PR est ouverte.";

/** #15 (lot 4a, D-20261209-011): the work inside the card. Neutral sample task. */
const call = (id: string, at: number, name: string, input: unknown, extra: Record<string, unknown> = {}) => ({
  id, role: "bot", kind: "activity", text: "", at: NOW - 6 * M + at * 1_000, tool: { name, input: JSON.stringify(input), ...extra },
}) as unknown as Message;
const say = (id: string, role: "user" | "bot", text: string, at: number) => ({ id, role, kind: "text", text, at: NOW - 6 * M + at * 1_000 }) as Message;
const WORK: Message[] = [
  say("m0", "user", "In src/billing/tax.ts the tax is rounded per line instead of on the total. Fix it, add a test for a three-line invoice, and run the billing tests.", 0),
  call("c1", 1, "Grep", { pattern: "roundTax", path: "src" }, { ok: true, durationMs: 400 }),
  call("c2", 2, "Edit", { file_path: "src/billing/tax.ts", old_string: "const tax = lines.map((l) => round(l.amount * rate)).reduce(sum, 0);", new_string: "const tax = round(lines.reduce(sum, 0) * rate);" }, { ok: true, durationMs: 1_100 }),
  call("c3", 3, "Bash", { command: "pnpm test billing" }, { ok: true, durationMs: 38_000, output: JSON.stringify({ stdout: "Tests  42 passed (42)", exitCode: 0 }) }),
  say("m1", "bot", "Found the rounding in `roundTax`: it applies to each line. I moved it to the total.", 20),
  call("c4", 22, "Bash", { command: "pnpm typecheck" }),
  say("m2", "bot", "Test added for a three-line invoice. The 42 billing tests pass.\n\nI am checking the types before finishing.", 40),
];
const workView = (messages: Message[], live: boolean) => ({
  summary: codeTaskSummary(codeTaskCounts(messages, live)),
  body: <CodeTaskBody rows={codingRows(messages, "/srv/repos/billing")} live={live} />,
});
function WorkCard({ item, messages, live, startOpen, onStop }: { item: BotActivityItem; messages: Message[]; live: boolean; startOpen: boolean; onStop?: () => void }) {
  const [open, setOpen] = useState(startOpen);
  return <CodingJobCard job={codingJobView(item)} threadId={item.threadId!} now={NOW} onStop={onStop} work={{ ...workView(messages, live), open, onToggle: () => setOpen((value) => !value) }} />;
}
const billing = { ...running, id: "thread:job-2", threadId: "job-2", title: "Fix the tax rounding", currentStep: "Runs the type check" } as BotActivityItem;
const billingDone = { ...billing, status: "finished", endedAt: NOW - M, currentStep: undefined } as BotActivityItem;
const FINISHED_WORK = WORK.map((message) => (message.tool && message.tool.ok === undefined ? { ...message, tool: { ...message.tool, ok: true, durationMs: 12_000 } } : message)) as Message[];
const WORK_STATES: Record<string, { item: BotActivityItem; messages: Message[]; live: boolean; open: boolean }> = {
  folded: { item: billing, messages: WORK, live: true, open: false },
  open: { item: billing, messages: WORK, live: true, open: true },
  finished: { item: billingDone, messages: FINISHED_WORK, live: false, open: true },
  // no call readable: the card says what it knew before (no summary, no arrow)
  missing: { item: billing, messages: [], live: true, open: false },
};

function WorkChat() {
  const names = params.get("state") ? [params.get("state")!] : Object.keys(WORK_STATES);
  return (
    <main data-gallery-chat="" data-gallery-work="" className="min-h-screen bg-app px-4 py-6 text-ink">
      <div className="mx-auto flex max-w-[720px] flex-col gap-5">
        <Bubble text="Fix the tax rounding in the billing module." />
        {names.map((name) => {
          const entry = WORK_STATES[name]!;
          return <div key={name} data-gallery-state={name}><WorkCard item={entry.item} messages={entry.messages} live={entry.live} startOpen={entry.open} onStop={entry.live ? () => {} : undefined} /></div>;
        })}
      </div>
    </main>
  );
}

function Bubble({ text }: { text: string }) {
  return <div className="ml-auto w-fit max-w-[70%] rounded-[18px] bg-bubble-user px-3 py-[7px] text-[13px] leading-5 text-ink">{text}</div>;
}

function Chat() {
  return (
    <main data-gallery-chat="" className="min-h-screen bg-app px-6 py-6 text-ink">
      <div className="mx-auto flex max-w-[720px] flex-col gap-5">
        <Bubble text="Ajoute le widget des outils TI au marketplace." />
        <CodingJobCard job={codingJobView(finished, result)} threadId="job-0" now={NOW} />
        <Bubble text="Corrige aussi l'ordre des colonnes du tableau de dispatch." />
        <CodingJobCard job={codingJobView(running)} threadId="job-1" now={NOW} onStop={() => {}} />
      </div>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <StoreProvider>
      {params.get("view") === "work" ? <WorkChat /> : <Chat />}
    </StoreProvider>
  </StrictMode>,
);
