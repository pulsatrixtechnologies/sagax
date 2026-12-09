import { useState } from "react";
import { createRoot } from "react-dom/client";
import { GoalRunCard } from "../components/GoalRunCard";
import { loadLocale } from "../lib/i18n";
import { applySkin } from "../lib/skins";
import type { Message } from "../state/store";
import "../styles.css";

const query = new URLSearchParams(location.search);
applySkin(query.get("skin") === "daylight" ? "daylight" : "graphite");
await loadLocale("en");

const goal: Message = {
  id: "goal-card", role: "bot", kind: "goal.run", at: 1,
  text: "Goal in progress: Reconcile October payments",
  goalRun: {
    runId: "sample-goal", goal: "Reconcile October payments", status: "working",
    coordinatorBotId: "ledger", coordinatorName: "Ledger agent",
    turnCount: 3, maxTurns: 13, detail: "Statements for October are available.",
    startedAt: Date.UTC(2026, 9, 16, 9, 42),
    steps: [
      { id: "plan", label: "Plan the reconciliation", status: "completed", by: "Ledger agent", durationMs: 1_500 },
      { id: "find", label: "Find October payments", status: "completed", by: "Records agent", durationMs: 2_000, planned: true },
      { id: "sync", label: "Check payments against the ledger", status: "running", by: "Ledger agent", planned: true },
      { id: "draft", label: "Draft follow-up notes", status: "upcoming", planned: true },
      { id: "summary", label: "Write the close summary", status: "upcoming", planned: true },
    ],
  },
};

function Gallery() {
  const [stopped, setStopped] = useState(false);
  const run = goal.goalRun!;
  const message: Message = stopped
    ? { ...goal, goalRun: {
      ...run,
      status: "stopped",
      finishedAt: run.startedAt + 8_000,
      steps: run.steps?.map((step) => step.status === "running" ? { ...step, status: "stopped" } : step),
    } }
    : goal;
  return (
    <div className="min-h-screen bg-app px-4 py-8 text-ink">
      <div className="mx-auto max-w-[622px]">
        <GoalRunCard message={message} onStop={() => setStopped(true)} />
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Gallery />);
