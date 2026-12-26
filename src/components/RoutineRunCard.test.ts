import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { RoutineRunCardData } from "../../shared/routine-run";
import type { Message } from "@/state/store";
import { hasRoutineExecutionTask, RoutineRunCard } from "./RoutineRunCard";
import { setLocale } from "@/lib/i18n";
import { formatTime } from "@/state/store";
import { dayLabel } from "@/lib/transcript-derivations";

function message(
  status: RoutineRunCardData["status"],
  patch: Partial<RoutineRunCardData> = {},
): Message {
  return {
    id: "routine-run-card",
    role: "bot",
    kind: "routine.run",
    at: 1,
    text: "Morning brief routine update",
    routineRun: {
      runId: "run-1",
      routineId: "routine-1",
      routineName: "Morning brief",
      status,
      executionThreadId: "execution-thread",
      ...patch,
    },
  };
}

const draw = (props: Parameters<typeof RoutineRunCard>[0]) => renderToStaticMarkup(createElement(RoutineRunCard, props));
/** The text a person reads in the card or row, tags removed. */
const words = (markup: string) => markup.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'");

// A real-shaped long report: headings, two tables, a list, and the closing
// line the run contract asks for.
const LONG_REPORT = `Here is this evening's dispatch pass.

## Board state

| Board | Open | Unassigned | Over SLA |
|---|---|---|---|
| Service desk | 41 | 3 | 2 |
| Projects | 18 | 0 | 0 |

${"Three tickets waited on a client answer for more than five days; I sent the follow-up note on each one. ".repeat(20)}

## Left alone

- #4790: the client asked to wait until Monday.
- #4801: the parts order is in transit.

3 tickets reassigned, 2 over SLA; nothing else needs a decision tonight.`;

describe("RoutineRunCard (#3581): a result is the chat's compact card, its report behind Details", () => {
  it("keeps the missed count without offering a missing destination", () => {
    const markup = draw({ message: message("missed", { missedCount: 3 }) });
    expect(words(markup)).toContain("Missed: 3");
    expect(markup).not.toContain("Change where it runs");
    expect(draw({ message: message("completed") })).not.toContain("routineNotice");
  });

  it("a finished run with a 3,000 character report is an AskCard with at most two lines and no report bubble", () => {
    expect(LONG_REPORT.length).toBeGreaterThan(2_000);
    const markup = draw({ message: message("completed", { summary: LONG_REPORT }), onOpen: vi.fn() });
    // #4234: no card surface: the reference's line, the words under it
    expect(markup).not.toContain("data-ask-card");
    expect(markup).not.toContain("rounded-3xl");
    expect(markup).toContain('data-routine-run-form="card"');
    expect(markup).not.toContain("data-routine-run-bubble");
    expect(markup).not.toContain("<table");
    expect(markup).not.toContain("Board state");
    // the brief: the closing line, two lines at most
    // #4787: the outcome is one line on the row, not a paragraph under the chip
    expect(markup).toMatch(/data-routine-run-brief[^>]*class="[^"]*line-clamp-1[^"]*"[^>]*>3 tickets reassigned, 2 over SLA; nothing else needs a decision tonight.</);
    expect(markup).toMatch(/data-routine-run-name[^>]*>Morning brief</);
    // a finished result without problems has no state word
    expect(markup).not.toContain("data-routine-run-status");
    // #4234: the routine's chip (glyph and name) is the run's Details
    expect(markup).toMatch(/<button[^>]*data-routine-run-open[^>]*title="Details"[^>]*>.*data-routine-run-name[^>]*>Morning brief</);
    // the chip keeps its name; the glyph's state word is its description
    expect(markup).toContain('aria-label="View run for Morning brief"');
    const describedBy = /<button[^>]*data-routine-run-open[^>]*aria-describedby="([^"]+)"/.exec(markup)?.[1];
    expect(describedBy).toBeTruthy();
    expect(markup).toContain(`id="${describedBy}" role="img" aria-label="Done"`);
    expect(markup).toContain('aria-label="Morning brief routine run: Done"');
  });

  it("a card stored without a brief shows the brief the server would have written", () => {
    const stored = draw({ message: message("completed", { summary: LONG_REPORT }) });
    const written = draw({ message: message("completed", { summary: LONG_REPORT, brief: "3 tickets reassigned, 2 over SLA; nothing else needs a decision tonight." }) });
    expect(stored).toBe(written);
  });

  it("Details opens the run", () => {
    const onOpen = vi.fn();
    const markup = draw({ message: message("completed", { summary: "All green." }), onOpen });
    expect(markup).toMatch(/<button[^>]*data-routine-run-open/);
    expect(draw({ message: message("completed", { summary: "All green." }) })).not.toContain("data-routine-run-open");
  });

  it("no terminal font and no pill in the card or the row", () => {
    for (const status of ["completed", "running", "queued", "failed", "nothing_to_report", "blocked"] as const) {
      const markup = draw({ message: message(status, { summary: "All green.", startedAt: 1 }), onOpen: vi.fn(), onStop: vi.fn() });
      expect(markup, status).not.toContain("font-mono");
      expect(markup, status).not.toContain("rounded-full border");
    }
  });

  it("a folded result is the one quiet line: glyph, name, brief, time, the name opening Details", () => {
    const markup = draw({ message: message("completed", { summary: LONG_REPORT }), folded: true, onOpen: vi.fn() });
    expect(markup).toContain('data-routine-run-form="row"');
    expect(markup).not.toContain("data-routine-run-brief");
    expect(words(markup)).toMatch(/Morning brief\s*·\s*3 tickets reassigned, 2 over SLA; nothing else needs a decision tonight\.\s*·/);
    expect(markup).toMatch(/data-routine-run-open[^>]*>.*Morning brief/);
  });

  // #4161 changed this on purpose: a result with problems is the problem row
  it("a result with problems is the problem row: the state in its glyph, the count of a lasting problem under the words", () => {
    const markup = draw({
      message: message("completed", { summary: "The mailbox refused the sign-in, so 4 messages were not sorted. Sign in again from Connect apps.", problems: "sign-in refused",
        repeat: { firstRunId: "run-0", count: 4, since: Date.UTC(2026, 10, 9, 19), lastAt: Date.UTC(2026, 10, 11, 13) } }),
      onOpen: vi.fn(),
    });
    expect(markup).toContain('data-routine-run-form="problem"');
    // the state is the glyph's colour and its accessible name, never a word on a line
    expect(markup).toMatch(/role="img" aria-label="Completed with problems"[^>]*data-routine-run-status="completed"[^>]*class="[^"]*text-warning/);
    expect(words(markup)).not.toContain("Completed with problems");
    expect(markup).toContain("4 runs in a row");
    expect(markup).toContain("Sign in again from Connect apps.");
    // the problem lines themselves stay in the run window (2026-11-03)
    expect(markup).not.toContain("sign-in refused");
    expect(markup).toContain("text-warning");
  });

  // #3695: the one summary card of a routine that repeats more than once a day
  it("a repeating routine's summary card counts its runs with problems, a failed or blocked run's in the same card, then says works again", () => {
    const since = Date.UTC(2026, 10, 11, 17, 22);
    const repeat = { firstRunId: "run-0", count: 3, since, lastAt: since + 600_000, streak: true as const };
    const card = draw({ message: message("completed", { brief: "The merge queue is stuck on a failed check. Rerun it.", problems: "queue stuck", repeat }), onOpen: vi.fn() });
    expect(card).toContain('data-routine-run-form="problem"');
    expect(words(card)).toContain("3 runs with problems since");
    expect(words(card)).not.toContain("Same problem");
    expect(card).toContain("Rerun it.");
    // a failed or blocked third run: the same problem row, the failure words
    // in its brief, the count and since when under them (#4161: the state is
    // the glyph, red for a failure, no "Failed" word on a line)
    const failed = draw({ message: message("failed", { error: "The engine stopped answering\nThe service timed out", repeat: { ...repeat, count: 5 } }), onOpen: vi.fn() });
    expect(failed).toContain('data-routine-run-form="problem"');
    expect(failed).toMatch(/data-routine-run-brief[^>]*>The engine stopped answering\s*The service timed out</);
    expect(failed).toMatch(/aria-label="Failed"[^>]*data-routine-run-status="failed"[^>]*class="[^"]*text-danger/);
    expect(words(failed)).not.toContain("Failed");
    expect(words(failed)).toContain("5 runs with problems since");
    const blocked = draw({ message: message("blocked", { error: "Signed out", repeat }), onOpen: vi.fn() });
    expect(blocked).toContain('data-routine-run-form="problem"');
    expect(blocked).toMatch(/data-routine-run-brief[^>]*>Signed out</);
    expect(words(blocked)).toContain("3 runs with problems since");
    // #4161: a single failure is the same problem row
    expect(draw({ message: message("failed", { error: "The engine stopped answering" }), onOpen: vi.fn() })).toContain('data-routine-run-form="problem"');
    const again = draw({ message: message("completed", { brief: "The merge queue is stuck on a failed check. Rerun it.", recovered: { afterRuns: 4, since } }), onOpen: vi.fn() });
    expect(again).toContain("data-routine-run-recovered");
    expect(words(again)).toContain("Works again");
    expect(again).not.toContain("data-routine-run-repeat");
  });

  // #3910: a run the person started in the middle of that streak posts its
  // own card, in the summary's words, and stays an ordinary card
  it("a run the person started during a repeating routine's streak reads the streak's words", () => {
    const since = Date.UTC(2026, 10, 11, 17, 22);
    const repeat = { firstRunId: "run-0", count: 4, since, lastAt: since + 900_000, anyProblem: true as const };
    const own = draw({ message: message("completed", { brief: "The queue is still stuck.", problems: "queue stuck", repeat }), onOpen: vi.fn() });
    expect(words(own)).toContain("4 runs with problems since");
    expect(words(own)).not.toContain("Same problem");
    expect(words(own)).not.toContain("in a row");
  });

  it("works again: said once, in the card's state line", () => {
    const markup = draw({ message: message("nothing_to_report", { recovered: { afterRuns: 7, since: Date.UTC(2026, 10, 9) } }), onOpen: vi.fn() });
    expect(markup).toContain('data-routine-run-form="card"');
    expect(markup).toContain("data-routine-run-recovered");
  });

  it("a blocked run is the problem row that says why in one line", () => {
    const html = draw({
      message: message("blocked", { error: "{", handedTo: [{ botId: "bot-b", threadId: "teammate-thread", name: "Bot B", status: "running" }] }),
      onOpen: () => {}, onOpenThread: () => {},
    });
    expect(html).toContain('data-routine-run-form="problem"');
    expect(html).toContain("Blocked: waiting for Bot B");
    expect(html).not.toMatch(/>\{</);
    expect(html).toContain('data-run-teammate-thread="teammate-thread"');
  });

  it("a team goal waiting on the person keeps its words and its Review label", () => {
    const markup = draw({ message: message("waiting", { goalStatus: "needs-input", summary: "Which region should I use?" }), onOpen: vi.fn() });
    expect(markup).toContain('aria-label="Needs your input"');
    expect(markup).toContain('aria-label="Needs your input: Review for Morning brief"');
    const blocked = draw({ message: message("completed", { goalStatus: "blocked", summary: "The team needs a missing credential." }), onOpen: vi.fn() });
    expect(blocked).toContain("Blocked");
    expect(blocked).not.toContain(">Completed<");
    expect(blocked).toContain("The team needs a missing credential.");
  });

  it("answered items for the person stay on the card", () => {
    const markup = draw({
      message: { ...message("completed", { summary: "Two invoices wait for you." }), attention: { kind: "human", items: [{ text: "Approve sheet 100203" }], botId: "b", botName: "Bot B", threadId: "t", sourceMessageId: "m", handledAt: 5 } } as Message,
    });
    expect(markup).toContain('data-routine-run-form="card"');
    expect(markup).toContain("data-routine-run-attention");
    expect(markup).toContain("Approve sheet 100203");
  });

  it("a pass with nothing for the person is one quiet row", () => {
    const markup = draw({ message: message("nothing_to_report"), onOpen: vi.fn() });
    expect(markup).toContain('data-routine-run-form="row"');
    expect(words(markup)).toMatch(/Morning brief\s*·\s*Nothing to report/);
    expect(markup).toContain('aria-label="Morning brief routine run: Nothing to report"');
  });

  it("a running run is one live row: spinner, Running, how long, Details and Stop", () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2026, 10, 4, 21, 0));
    try {
      const markup = draw({ message: message("running", { startedAt: Date.UTC(2026, 10, 4, 20, 58) }), onOpen: vi.fn(), onStop: vi.fn() });
      expect(markup).toContain('data-routine-run-form="row"');
      expect(markup).toContain("data-coding-spinner");
      expect(markup).toMatch(/data-routine-run-status[^>]*>Running</);
      expect(markup).toContain("thinking-shimmer");
      expect(markup).toContain("2 min");
      expect(markup).toContain("data-run-stop");
      const done = draw({ message: message("completed", { startedAt: Date.UTC(2026, 10, 4, 20, 58), summary: "All good." }), onStop: vi.fn() });
      expect(done).not.toContain("data-run-stop");
      expect(done).not.toContain("data-routine-run-elapsed");
    } finally {
      vi.useRealTimers();
    }
  });

  it("dates the result by when it posted; the trigger time is in the tooltip (2026-11-06)", () => {
    const triggered = Date.UTC(2026, 10, 7, 0, 28);
    const posted = Date.UTC(2026, 10, 7, 0, 35);
    const html = draw({ message: { ...message("completed", { scheduledFor: triggered, summary: "All green." }), at: posted } });
    expect(html).toContain(`dateTime="${new Date(posted).toISOString()}"`);
    expect(html).toMatch(/<time[^>]*title="[^"]+"/);
    const same = draw({ message: { ...message("completed", { scheduledFor: posted - 5_000, summary: "All green." }), at: posted } });
    expect(same).not.toMatch(/<time[^>]*title=/);
  });

  // #3581: as the chat's own stamps, a result of today shows its time only;
  // another day's result shows the day before the time.
  it("shows the time alone today and the day before it otherwise", () => {
    const today = new Date();
    today.setHours(1, 30, 0, 0);
    const timeOf = (at: number) => draw({ message: { ...message("completed", { summary: "All 12 backups completed tonight." }), at }, onOpen: vi.fn() }).match(/<time[^>]*>([^<]*)<\/time>/)![1];
    expect(timeOf(today.getTime())).toBe(formatTime(today.getTime()));
    const before = today.getTime() - 3 * 86_400_000;
    expect(timeOf(before)).toBe(`${dayLabel(before)} ${formatTime(before)}`);
    expect(timeOf(before)).not.toBe(formatTime(before));
  });

  it("labels a queued run held behind a busy target as deferred, and says why", () => {
    const markup = draw({ message: message("queued", { deferredAt: Date.UTC(2026, 8, 14, 12), attention: "Waits for the previous run of this routine to finish" }) });
    expect(markup).toContain("Deferred: target busy");
    expect(markup).toContain("Waits for the previous run of this routine to finish");
    expect(draw({ message: message("queued") })).toContain("Queued");
  });

  it("a failure in the banner: one row with its reason, and Resume when it paused the routine (2026-10-26)", () => {
    const verbose = `Provider failed ${"trace-line ".repeat(100)}`;
    const failed = draw({ message: message("failed", { error: verbose }), onOpen: vi.fn() });
    expect(failed).toContain('data-routine-run-form="problem"');
    expect(failed).toContain("Provider failed");
    expect(failed).not.toContain(verbose);
    const paused = message("failed", { error: "engine unavailable", autoPausedAfter: 5 });
    const withResume = draw({ message: paused, onResume: () => {} });
    expect(withResume).toContain('data-routine-auto-paused="5"');
    expect(withResume).toContain("Paused after 5 failures in a row");
    expect(withResume).toContain("data-routine-resume");
    expect(draw({ message: paused })).not.toContain("data-routine-resume");
    expect(draw({ message: message("failed", { error: "x" }), onResume: () => {} })).not.toContain("data-routine-resume");
  });

  it("never draws two separators in a row, whatever parts are present", () => {
    for (const props of [
      { message: message("running", { startedAt: Date.now() - 4 * 60_000 }), onOpen: vi.fn(), onStop: vi.fn() },
      { message: message("running"), onStop: vi.fn() },
      { message: message("queued") },
      { message: message("completed", { summary: "All done." }), folded: true },
      { message: { ...message("nothing_to_report"), routineRun: { ...message("nothing_to_report").routineRun!, routineName: "" } } },
    ]) {
      const text = words(draw(props));
      expect(text).not.toMatch(/·\s*·/);
      expect(text.trim()).not.toMatch(/^·|·$/);
    }
  });

  it("a JSON report reads as its summary field, the structure behind Details", () => {
    const summary = '{\n  "summary": "Bank watch updated",\n  "todo": ["Approve sheet 100203"]\n}';
    const html = draw({ message: message("completed", { summary }) });
    expect(html).toMatch(/data-routine-run-brief[^>]*>Bank watch updated</);
    expect(html).not.toContain("{");
  });

  it("folds the teammates a result asked into the row meta, not an Asked line under it (#4787)", () => {
    const handoff = draw({ message: message("completed", { summary: "Sent.", handedTo: [{ botId: "bot-b", threadId: "bot-b-work", name: "Bot B", status: "running" }] }) });
    expect(handoff).toContain("data-routine-run-meta");
    expect(handoff).toContain("Asking");
    expect(handoff).toContain("Bot B");
    expect(handoff).not.toContain('data-testid="delegation-line"');
    expect(handoff).not.toContain("data-run-teammate-thread");
    const quiet = draw({ message: message("running", { handedTo: [{ botId: "bot-b", threadId: "bot-b-work", name: "Bot B", status: "completed" }] }), onOpen: () => {}, onOpenThread: () => {} });
    expect(quiet).toContain('data-run-teammate-thread="bot-b-work"');
    expect(quiet.match(/data-routine-run-card/g)).toHaveLength(1);
  });

  it("keeps several teammates in that same meta, not a centered line under the card (#4787)", () => {
    const handedTo = ["Bot B", "Bot C", "Bot D", "Bot E", "Bot F"].map((name, index) => ({ botId: `bot-${index}`, threadId: `work-${index}`, name, status: "completed" as const }));
    const html = draw({ message: message("completed", { summary: "Reviewed.", handedTo }) });
    expect(html).not.toContain('data-testid="delegation-line"');
    expect(html).toContain("Asked Bot B, Bot C, Bot D, Bot E, Bot F");
    const meta = /data-routine-run-meta[^>]*class="([^"]*)"/.exec(html)?.[1] ?? "";
    expect(meta).toContain("truncate");
    expect(html.indexOf("data-routine-run-meta")).toBeLessThan(html.indexOf("<time"));
  });

  it("keeps a concise text fallback visible for an incomplete or newer payload", () => {
    const legacy: Message = { id: "legacy-run", role: "bot", kind: "routine.run", at: 1, text: "Morning brief completed." };
    expect(draw({ message: legacy })).toContain("Morning brief completed.");
  });

  it("recognizes only an execution thread still present in the owning bot's tasks", () => {
    const tasks = [{ threadId: "source-thread" }, { threadId: "execution-thread" }];
    expect(hasRoutineExecutionTask(tasks, "execution-thread")).toBe(true);
    expect(hasRoutineExecutionTask(tasks, "deleted-thread")).toBe(false);
    expect(hasRoutineExecutionTask(undefined, "execution-thread")).toBe(false);
  });
});

// #4234 (the owner, 2026-11-13: "c'est laid"): what a routine's row carries
// in the chat, drawn as the reference draws a routine there (a system event
// line), never the rounded card taller than its content.
describe("RoutineRunCard (#4234): the reference's line, the result under it, the run's widget in place", () => {
  const DRAFTS = "I drafted 3 replies for tonight's messages.\n\nUncheck one or hit Skip tonight and that account stays quiet.";

  it("a run with a widget: its words stand alone, the widget is drawn under the row, usable there", () => {
    const widget = createElement("form", { "data-test-widget": "drafts" }, createElement("input", { type: "checkbox", name: "draft-1" }));
    const markup = draw({ message: message("completed", { summary: DRAFTS, widgetId: "widget-1" }), onOpen: vi.fn(), widget });
    expect(markup).toContain('data-routine-run-form="card"');
    expect(markup).toMatch(/data-routine-run-brief[^>]*>I drafted 3 replies for tonight&#x27;s messages\.</);
    // the sentence that only points at the form is never the row's words
    expect(words(markup)).not.toContain("Uncheck one or hit Skip");
    expect(markup).toMatch(/data-routine-run-widget[^>]*><form data-test-widget="drafts"><input type="checkbox" name="draft-1"\/><\/form>/);
    // the widget comes last, after the line and the words
    expect(markup.indexOf("data-routine-run-line")).toBeLessThan(markup.indexOf("data-routine-run-brief"));
    expect(markup.indexOf("data-routine-run-brief")).toBeLessThan(markup.indexOf("data-routine-run-widget"));
  });

  it("a run whose words only point at its widget has the line and the widget, no stray sentence", () => {
    const widget = createElement("form", { "data-test-widget": "drafts" });
    const markup = draw({ message: message("completed", { summary: "Uncheck it or hit Skip tonight and the account stays quiet.", widgetId: "widget-1" }), onOpen: vi.fn(), widget });
    expect(markup).toContain('data-routine-run-form="card"');
    expect(markup).not.toContain("data-routine-run-brief");
    expect(words(markup)).not.toContain("Uncheck");
    expect(markup).toContain("data-routine-run-widget");
  });

  it("a result is one row: glyph in a square, name, one-line outcome, time at the right, chevron (#4787)", () => {
    const markup = draw({ message: message("completed", { summary: "All 12 backups completed tonight." }), onOpen: vi.fn() });
    expect(markup).toMatch(/data-routine-run-line[^>]*class="[^"]*min-h-6[^"]*text-\[12px\] leading-4/);
    expect(markup).toMatch(/data-routine-run-glyph=""[^>]*class="[^"]*size-6[^"]*rounded-md[^"]*bg-inset/);
    expect(markup).toContain("lucide-clock");
    expect(markup).toMatch(/data-routine-run-brief[^>]*class="[^"]*line-clamp-1[^"]*"[^>]*>All 12 backups completed tonight.</);
    expect(markup).not.toMatch(/data-routine-run-brief[^>]*class="[^"]*ps-\[18px\]/);
    expect(markup.match(/data-routine-run-open/g)).toHaveLength(1);
    expect(markup).not.toContain("data-routine-run-details");
    expect(markup).not.toContain("data-ask-card");
    const row = markup.slice(markup.indexOf("data-routine-run-first-line"), markup.indexOf("</button>"));
    expect(row.indexOf("data-routine-run-name")).toBeLessThan(row.indexOf("data-routine-run-brief"));
    expect(row.indexOf("data-routine-run-brief")).toBeLessThan(row.indexOf("<time"));
    expect(row).toMatch(/<time[^>]*class="[^"]*ms-auto|class="[^"]*ms-auto[^"]*"[^>]*>[^<]*<time|ms-auto/);
  });

  it("a run with a question for the person: its items stay under the row, with its words", () => {
    const markup = draw({
      message: { ...message("completed", { summary: "One invoice waits for your answer." }), attention: { kind: "human", items: [{ text: "Send invoice 100203 now?" }], botId: "b", botName: "Bot B", threadId: "t", sourceMessageId: "m" } } as Message,
      onOpen: vi.fn(),
    });
    // #4161: what waits on the person is the problem row
    expect(markup).toContain('data-routine-run-form="problem"');
    expect(markup).toMatch(/data-routine-run-brief[^>]*>One invoice waits for your answer\.</);
    // unanswered, the question is drawn once, in the pinned zone (#4204):
    // the run says it in one quiet line, never its items again
    expect(markup).toMatch(/data-routine-run-attention="pinned"[^>]*><div[^>]*>Bot B needs you</);
    expect(markup).not.toContain("Send invoice 100203 now?");
    expect(markup).not.toContain("data-attention-items");
    expect(markup.indexOf("data-routine-run-brief")).toBeLessThan(markup.indexOf("data-routine-run-attention"));
    expect(markup).toContain("lucide-triangle-alert");
  });

  it("an answered question keeps its items under the run, the record of what was asked", () => {
    const markup = draw({
      message: { ...message("completed", { summary: "One invoice waits for your answer." }), attention: { kind: "human", items: [{ text: "Send invoice 100203 now?" }], botId: "b", botName: "Bot B", threadId: "t", sourceMessageId: "m", handledAt: 5 } } as Message,
    });
    expect(markup).toContain('data-routine-run-attention="answered"');
    expect(markup).toContain("Send invoice 100203 now?");
  });

  it("a narrow line cuts the status words before the routine's name (review: \"Backup che...\")", () => {
    const markup = draw({ message: message("waiting", { routineName: "Nightly backup verification for every site", attention: "Waits for your answer" }), onOpen: vi.fn(), onStop: vi.fn() });
    const name = markup.match(/<span[^>]*data-routine-run-name[^>]*class="([^"]*)"/)?.[1] ?? "";
    // the name never shrinks (the status words are cut first); only a name
    // longer than the line less its other parts at their smallest is cut,
    // and a live run keeps room for Stop as well
    expect(name.split(" ")).toContain("shrink-0");
    expect(name.split(" ")).not.toContain("shrink");
    expect(name).toContain("max-w-[calc(100cqw-12rem)]");
    expect(markup).toMatch(/data-routine-run-line[^>]*class="[^"]*@container\/run-line/);
    expect(markup).toMatch(/data-routine-run-status="true"[^>]*class="min-w-8 truncate/);
  });
});

// #10599: the waiting reason is the server's English line ("Waiting for your
// approval"); the whole row reads in the app's language.
describe("RoutineRunCard row state line (#10599)", () => {
  it("a waiting row's server reason reads in the app's language, never left in English", () => {
    try {
      setLocale("fr");
      const fr = words(draw({ message: message("waiting", { routineName: "Mail", attention: "Waiting for your approval" }), folded: true, onOpen: vi.fn() }));
      expect(fr).not.toContain("Waiting for your approval");
      expect(fr).toMatch(/En attente : En attente de ton autorisation/);
      setLocale("en");
      const en = words(draw({ message: message("waiting", { routineName: "Mail", attention: "Waiting for your approval" }), folded: true, onOpen: vi.fn() }));
      expect(en).toMatch(/Waiting: Waiting for your approval/);
    } finally {
      setLocale("en");
    }
  });
});

// #3581 (review): the row's "state: why" line is a locale key, so French
// reads "En attente : ..." with its space before the colon.
describe("RoutineRunCard row state line", () => {
  it("is written by the locale, never glued in code", () => {
    try {
      setLocale("fr");
      const waiting = words(draw({ message: message("waiting", { attention: "Attend ta réponse" }), folded: true, onOpen: vi.fn() }));
      expect(waiting).toMatch(/\S : Attend ta réponse/);
      const failed = words(draw({ message: message("failed", { error: "Le jeton a expiré." }), folded: true, onOpen: vi.fn() }));
      expect(failed).toMatch(/\S : Le jeton a expiré/);
      setLocale("en");
      expect(words(draw({ message: message("failed", { error: "The token expired." }), folded: true, onOpen: vi.fn() }))).toMatch(/\S: The token expired/);
    } finally {
      setLocale("en");
    }
  });
});

// #4161 (the owner, 2026-11-13: "This should look nicer. It looks very bad."):
// a routine's problem row was a wide block with "Failed" alone on a line and
// "Details" apart at the line's end. One compact row, the same for every kind.
describe("RoutineRunCard problem row (#4161)", () => {
  const since = Date.UTC(2026, 10, 11, 17, 22);
  const streak = { firstRunId: "run-0", count: 3, since, lastAt: since + 600_000, streak: true as const };
  const kinds: Array<[string, Message]> = [
    ["one failure", message("failed", { error: "The engine is signed out." })],
    ["a streak's summary that failed", message("failed", { error: "The engine is signed out.", repeat: streak, autoPausedAfter: 3 })],
    ["a streak's summary with problems", message("completed", { brief: "The backup host is off.", problems: "host off", repeat: streak })],
    ["a result that needs the person", { ...message("completed", { brief: "Two invoices wait for you." }), attention: { kind: "human", items: [{ text: "Approve invoice 1042" }], botId: "b", botName: "Bot B", threadId: "t", sourceMessageId: "m" } } as Message],
  ];

  it.each(kinds)("%s: one compact row the whole of which opens the run, with a chevron", (_kind, shown) => {
    const markup = draw({ message: shown, onOpen: vi.fn(), onResume: vi.fn() });
    expect(markup).toContain('data-routine-run-form="problem"');
    // the row itself is the one way to the details: one button, with a
    // chevron, no Details word and no second entry
    expect(markup.match(/data-routine-run-open/g)).toHaveLength(1);
    expect(markup).toMatch(/<button[^>]*data-routine-run-open[^>]*data-routine-problem-row/);
    expect(markup).not.toContain("data-routine-run-details");
    expect(words(markup)).not.toContain("Details");
    const row = markup.slice(markup.indexOf("data-routine-problem-row"), markup.indexOf("</button>"));
    expect(row).toContain("lucide-chevron-right");
    // the name, the time and the sentence are all inside the row
    expect(row).toMatch(/data-routine-run-name[^>]*>Morning brief</);
    expect(row).toMatch(/<time /);
    expect(row).toContain("data-routine-run-brief");
    // the state once: the glyph's colour and accessible name, no word alone
    const state = /role="img" aria-label="([^"]+)"/.exec(row)?.[1] ?? "";
    expect(state).not.toBe("");
    expect(words(markup)).not.toContain(state);
    // the row is as wide as its words, never the whole column
    expect(row).toMatch(/class="[^"]*w-max/);
  });

  it("red for a failure, orange for problems and for what waits on the person: the routine rows' tokens", () => {
    const tone = (shown: Message) => /role="img"[^>]*class="([^"]*)"/.exec(draw({ message: shown, onOpen: vi.fn() }))?.[1] ?? "";
    expect(tone(kinds[0][1])).toContain("text-danger");
    expect(tone(kinds[0][1])).not.toContain("text-warning");
    expect(tone(kinds[1][1])).toContain("text-danger");
    expect(tone(kinds[2][1])).toContain("text-warning");
    expect(tone(kinds[3][1])).toContain("text-warning");
    // a folded failure keeps its row, its glyph red as well
    expect(draw({ message: kinds[0][1], folded: true, onOpen: vi.fn() })).toMatch(/lucide-triangle-alert[^"]*text-danger|text-danger[^"]*lucide/);
  });

  it("a streak that paused its routine keeps its sentence, its count, the pause and Resume beside the row", () => {
    const markup = draw({ message: kinds[1][1], onOpen: vi.fn(), onResume: vi.fn() });
    expect(words(markup)).toContain("The engine is signed out.");
    expect(words(markup)).toContain("3 runs with problems since");
    expect(markup).toContain('data-routine-auto-paused="3"');
    // Resume is its own button, never inside the row's button
    const row = markup.slice(markup.indexOf("data-routine-problem-row"), markup.indexOf("</button>"));
    expect(row).not.toContain("data-routine-resume");
    expect(markup).toContain("data-routine-resume");
  });

  it("without a way to open the run, the row is the same look and no button", () => {
    const markup = draw({ message: kinds[0][1] });
    expect(markup).toContain("data-routine-problem-row");
    expect(markup).not.toContain("<button");
    expect(markup).not.toContain("lucide-chevron-right");
  });
});

// #4275: the way to open a run's details was a chevron right after the time
// on a problem row and a "Details" word with a chevron at the line's far end
// on the other rows; a running row cut its state to "En ..." at a narrow
// width. One form on every row, and a state word whole or absent.
describe("RoutineRunCard: one way to a run's details on every row (#4275)", () => {
  const kinds: Array<[string, Parameters<typeof RoutineRunCard>[0]]> = [
    ["a failure (problem row)", { message: message("failed", { error: "The engine is signed out." }) }],
    ["a result that waits on the person (problem row)", { message: { ...message("completed", { brief: "Two invoices wait for you." }), attention: { kind: "human", items: [{ text: "Approve invoice 1042" }], botId: "b", botName: "Bot B", threadId: "t", sourceMessageId: "m" } } as Message }],
    ["a result (card)", { message: message("completed", { summary: "All 12 backups completed tonight." }) }],
    ["a folded result (row)", { message: message("completed", { summary: "All 12 backups completed tonight." }), folded: true }],
    ["a run waiting on someone (row)", { message: message("waiting", { attention: "Waits for your answer" }), onStop: vi.fn() }],
    ["a queued run (row)", { message: message("queued"), onStop: vi.fn() }],
    ["a running run (row)", { message: message("running", { startedAt: 1 }), onStop: vi.fn() }],
    ["a pass with nothing to report (row)", { message: message("nothing_to_report") }],
  ];
  /** The run's opener, from its tag to its closing tag. */
  const opener = (markup: string) => {
    const start = markup.search(/<button[^>]*data-routine-run-open/);
    return start < 0 ? "" : markup.slice(start, markup.indexOf("</button>", start));
  };
  /** The opener's first line: the glyph, the name, the words, the time, the chevron. */
  const firstLine = (markup: string) => {
    const open = opener(markup);
    const start = open.indexOf("data-routine-run-first-line");
    if (start < 0) return "";
    // #4787: a result keeps its outcome on this line, so the line runs
    // through the chevron. Other rows still stop before the sentence under them.
    if (open.indexOf("data-routine-run-glyph") > start) return open.slice(start);
    const brief = open.indexOf("data-routine-run-brief");
    return open.slice(start, brief < 0 ? undefined : brief);
  };
  const classes = (markup: string) => /<button[^>]*data-routine-run-open[^>]*class="([^"]*)"/.exec(markup)?.[1] ?? "";

  it.each(kinds)("%s: the same chip opens the run, its chevron right after the time, no Details word", (_kind, props) => {
    const markup = draw({ ...props, onOpen: vi.fn() });
    expect(markup.match(/data-routine-run-open/g)).toHaveLength(1);
    expect(markup).not.toContain("data-routine-run-details");
    expect(words(markup)).not.toMatch(/\bDetails\b/);
    // the same touch target on every row: the problem row's own chip
    expect(classes(markup)).not.toBe("");
    expect(classes(markup)).toBe(classes(draw({ ...kinds[0][1], onOpen: vi.fn() })));
    // the first line ends with the chevron, after the time or how long it
    // runs (a run waiting or queued has neither: its words keep that room)
    const line = firstLine(markup);
    expect(line).toContain("lucide-chevron-right");
    const when = Math.max(line.lastIndexOf("<time"), line.lastIndexOf("data-routine-run-elapsed"), line.lastIndexOf("data-routine-run-status"));
    expect(when).toBeGreaterThan(-1);
    expect(line.lastIndexOf("lucide-chevron-right")).toBeGreaterThan(when);
    expect(line.slice(line.lastIndexOf("lucide-chevron-right"))).not.toMatch(/<span[^>]*>[^<\s]/);
    // the ear hears the row's state, as the eye sees it in the glyph: in the
    // chip's name (the problem row) or as its description (the glyph itself)
    const label = /<button[^>]*data-routine-run-open[^>]*aria-label="([^"]+)"/.exec(markup)?.[1] ?? "";
    const glyphLabel = /<span[^>]*role="img" aria-label="([^"]+)"/.exec(line)?.[1] ?? "";
    expect(glyphLabel).not.toBe("");
    const describedBy = /<button[^>]*data-routine-run-open[^>]*aria-describedby="([^"]+)"/.exec(markup)?.[1];
    const glyphId = /<span id="([^"]+)" role="img"/.exec(line)?.[1];
    expect(label.startsWith(`${glyphLabel}: `) || (Boolean(glyphId) && describedBy === glyphId)).toBe(true);
    // Stop and Resume are never inside the chip
    expect(opener(markup)).not.toContain("data-run-stop");
  });

  it.each(kinds)("%s: without a way to open the run, no button and no chevron", (_kind, props) => {
    const markup = draw(props);
    expect(markup).not.toContain("data-routine-run-open");
    expect(markup).not.toContain("lucide-chevron-right");
  });

  it.each(["en", "fr"] as const)("a running row (%s): the spinner says running, the word is whole or absent, never a stub; how long and Stop stay", (lang) => {
    try {
      setLocale(lang);
      vi.useFakeTimers();
      vi.setSystemTime(Date.UTC(2026, 10, 4, 21, 0));
      const markup = draw({ message: message("running", { routineName: "Nightly backup verification for every site", startedAt: Date.UTC(2026, 10, 4, 20, 49) }), onOpen: vi.fn(), onStop: vi.fn() });
      const running = lang === "fr" ? "En cours" : "Running";
      // the spinner names the state, for the eye (its tooltip) and the ear
      const glyph = /<span[^>]*role="img" aria-label="([^"]+)" title="([^"]+)"[^>]*>(.*?)<\/span>/.exec(firstLine(markup));
      expect(glyph?.[1]).toBe(running);
      expect(glyph?.[2]).toBe(running);
      expect(glyph?.[3]).toContain("data-coding-spinner");
      // the word: never cut with an ellipsis; shown whole on a line with
      // room for it (30rem), the name then leaving it that room, absent on a
      // narrower one
      const box = /<span[^>]*data-routine-run-word[^>]*class="([^"]*)"/.exec(markup)?.[1].split(" ") ?? [];
      expect(box).toEqual(expect.arrayContaining(["hidden", "shrink-0", "whitespace-nowrap", "@min-[30rem]/run-line:flex"]));
      expect(box).not.toContain("truncate");
      const name = /<span[^>]*data-routine-run-name[^>]*class="([^"]*)"/.exec(markup)?.[1].split(" ") ?? [];
      expect(name).toContain("@min-[30rem]/run-line:max-w-[calc(100cqw-17rem)]");
      const status = /<span[^>]*data-routine-run-status[^>]*class="([^"]*)"[^>]*>([^<]*)</.exec(markup);
      expect(status?.[2]).toBe(running);
      const word = status?.[1].split(" ") ?? [];
      expect(word).not.toContain("truncate");
      expect(word).toContain("whitespace-nowrap");
      expect(word).toContain("shrink-0");
      expect(markup).toContain("11 min");
      expect(markup).toContain("data-run-stop");
    } finally {
      vi.useRealTimers();
      setLocale("en");
    }
  });

  // #4275 review: a waiting or queued row given a time at a narrow width
  // left its state words a label and an ellipsis ("En attente : …"); a live
  // run has no time, so its words keep the room the time would take
  it.each(["en", "fr"] as const)("a waiting or queued row (%s): no time on the line, its words keep that room, whole in the tooltip", (lang) => {
    try {
      setLocale(lang);
      for (const status of ["waiting", "queued"] as const) {
        const markup = draw({ message: message(status, { routineName: "Supplier follow-up", attention: status === "waiting" ? "Waits for your answer" : undefined }), onOpen: vi.fn(), onStop: vi.fn() });
        const line = firstLine(markup);
        expect(line).not.toContain("<time");
        expect(line).not.toContain("data-routine-run-elapsed");
        const said = /<span[^>]*data-routine-run-status[^>]*>([^<]*)</.exec(line)?.[1] ?? "";
        expect(said).not.toBe("");
        if (status === "waiting") expect(said).toContain("Waits for your answer");
        // the whole line in its tooltip, the words whole
        const tooltip = /<div[^>]*data-routine-run-line[^>]*title="([^"]*)"/.exec(markup)?.[1] ?? "";
        expect(tooltip).toContain(said);
        expect(markup).toContain("data-run-stop");
      }
    } finally {
      setLocale("en");
    }
  });
});

it("keeps a shortened fallback detail on a grapheme boundary", () => {
  for (const emoji of ["🚀", "👩‍💻"]) {
    const prefix = "a".repeat(emoji.length === 2 ? 278 : 277);
    const text = prefix + emoji + " done";
    expect(words(draw({ message: { ...message("running"), routineRun: undefined, text } }))).toBe(prefix + "…");
  }
});
