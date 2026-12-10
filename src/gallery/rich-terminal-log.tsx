/** Gallery of the command log of a coding agent (lot 4b of the rich answers):
 * the read-only card (finished commands counted, the running one apart, this
 * job's allowed commands with their removal) over the command rows with their
 * details (folder, duration, exit code, decision, output extract, diff).
 * Synthetic data only; a removal changes the sample state only.
 * ?skin=<id>&lang=en|fr&state=running|finished|empty */
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { CommandLogCard } from "../components/coding/CommandLogCard";
import { ToolLine } from "../components/coding/ToolLine";
import { codingRows } from "../lib/coding-chat";
import { loadLocale } from "../lib/i18n";
import { applySkin, SKIN_IDS, type SkinId } from "../lib/skins";
import type { Message } from "../state/store";
import type { CommandAllowRule } from "../../shared/command-allowlist";
import "../styles.css";

const params = new URLSearchParams(location.search);
const lang = params.get("lang") === "fr" ? "fr" : "en";
const skin = params.get("skin") as SkinId | null;
applySkin(skin && (SKIN_IDS as readonly string[]).includes(skin) ? skin : "graphite");
await loadLocale(lang);
document.documentElement.lang = lang;
const state = params.get("state") === "running" ? "running" : params.get("state") === "empty" ? "empty" : "finished";

const ROOT = "/workspace/library-app";
const at = Date.UTC(2026, 11, 9, 15, 0);
const call = (id: string, command: string, tool: Record<string, unknown> = {}): Message => ({
  id, role: "bot", kind: "activity", text: "", at,
  tool: { name: "Bash", input: JSON.stringify({ command, cwd: `${ROOT}/web` }), ...tool },
} as Message);
const diff = [
  "diff --git a/src/loans/due.ts b/src/loans/due.ts", "--- a/src/loans/due.ts", "+++ b/src/loans/due.ts", "@@ -3,3 +3,4 @@",
  " export function due(loan: Loan) {", "-  return loan.start + 14;", "+  const days = loan.renewed ? 21 : 14;", "+  return loan.start + days;", " }", "",
].join("\n");

const finished: Message[] = [
  call("c1", "pnpm lint", { ok: true, output: JSON.stringify({ output: "No problems found", exitCode: 0 }), durationMs: 2_400, autoApproval: { source: "command-allowlist" } }),
  call("c2", "pnpm vitest run src/loans", { ok: false, output: "FAIL src/loans/due.test.ts\n Tests  1 failed | 11 passed (12)", durationMs: 4_200, autoApproval: { source: "allow-rule", rule: "run the project tests" } }),
  call("c3", "git diff", { ok: true, output: diff, durationMs: 180, autoApproval: { source: "full-access" } }),
  call("c4", "rm -rf build", { ok: false, output: "Refused", ruleNotice: { id: "r1", when: "deleting files", behavior: "deny", botId: null, outcome: "denied" } }),
  call("c5", "ls src", { ok: true, output: "loans\nmembers" }),
];
const messages = state === "empty" ? [] : state === "running" ? [...finished.slice(0, 2), call("c6", "pnpm build")] : finished;
const initial: CommandAllowRule[] = state === "empty" ? [] : [
  { id: "1", command: "pnpm lint", cwd: ROOT, providerInstanceId: "demo" },
  { id: "2", command: "pnpm vitest run src/loans", cwd: ROOT, providerInstanceId: "demo" },
];

function Demo() {
  const [rules, setRules] = useState(initial);
  const [removing, setRemoving] = useState<string | null>(null);
  const rows = codingRows(messages, ROOT);
  return (
    <main data-gallery-state={state} className="flex min-h-screen w-[560px] flex-col gap-2 bg-app p-5 text-ink">
      <CommandLogCard
        rows={rows}
        live={state === "running"}
        rules={rules}
        removing={removing}
        onRemove={(rule) => { setRemoving(rule.id); setTimeout(() => { setRules((list) => list.filter((item) => item.id !== rule.id)); setRemoving(null); }, 300); }}
      />
      {rows.map((row) => row.kind === "line" ? null : <ToolLine key={row.id} row={row} live={state === "running"} />)}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><Demo /></StrictMode>);
