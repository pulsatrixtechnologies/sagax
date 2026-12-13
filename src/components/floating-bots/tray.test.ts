import { describe, expect, it } from "vitest";
import type { BotActivityItem } from "@/lib/bot-activity";
import { buildTray, TRAY_MAX } from "./tray";

const item = (patch: Partial<BotActivityItem>): BotActivityItem => ({
  id: "thread:t1",
  kind: "session",
  botId: "ada",
  title: "Export report",
  status: "running",
  startedAt: 0,
  updatedAt: 0,
  threadId: "t1",
  parallel: true,
  canStop: true,
  ...patch,
});
const title = (tool: string) => `Needs you: ${tool}`;

describe("buildTray", () => {
  it("approvals first, then running work; ids are opaque, targets stay in the brain", () => {
    const { tray, targets } = buildTray({
      botId: "ada",
      list: { items: [item({}), item({ id: "thread:t2", threadId: "t2", status: "finished" })], subagents: [] },
      approvals: [{ threadId: "t9", requestId: "req-1", tool: "click", detail: "Click Export in Excel" }],
      loading: false,
      now: 65_000,
      title,
    });
    expect(tray.items.map((row) => [row.id, row.kind, row.title])).toEqual([["a0", "approval", "Needs you: click"], ["r0", "running", "Export report"]]);
    expect(tray.items[0]).toMatchObject({ detail: "Click Export in Excel", canStop: true, canOpen: true });
    expect(tray.items[1]).toMatchObject({ canStop: true, canOpen: true });
    expect(JSON.stringify(tray)).not.toContain("req-1");
    expect(JSON.stringify(tray)).not.toContain("t9");
    expect(targets.get("a0")).toEqual({ kind: "approval", botId: "ada", threadId: "t9", requestId: "req-1" });
    expect(targets.get("r0")).toEqual({ kind: "running", botId: "ada", threadId: "t1", canStop: true });
  });

  it("only running work: finished entries and a conversation's own turn stay out", () => {
    const { tray } = buildTray({
      botId: "ada",
      list: { items: [item({ status: "failed" }), item({ id: "thread:own", threadId: "own", parallel: false })], subagents: [] },
      approvals: [],
      loading: false,
      now: 0,
      title,
    });
    expect(tray.items).toEqual([]);
  });

  it("work the viewer may not stop or open has no Stop and no link", () => {
    const { tray } = buildTray({ botId: "ada", list: { items: [item({ canStop: false, threadId: undefined })], subagents: [] }, approvals: [], loading: false, now: 0, title });
    expect(tray.items[0]).toMatchObject({ canStop: false, canOpen: false });
  });

  it("loading only while there is nothing to show yet; at most TRAY_MAX rows", () => {
    expect(buildTray({ botId: "ada", list: null, approvals: [], loading: true, now: 0, title }).tray.loading).toBe(true);
    const many = Array.from({ length: TRAY_MAX + 3 }, (_, index) => ({ threadId: `t${index}`, requestId: `r${index}`, tool: "click", detail: "" }));
    const { tray } = buildTray({ botId: "ada", list: null, approvals: many, loading: true, now: 0, title });
    expect(tray.items).toHaveLength(TRAY_MAX);
    expect(tray.loading).toBe(false);
  });

  it("folds a strict repeat and leaves a reverse move and a rewording as their own rows (D-20261212-104)", () => {
    // Reason: a rewording used to fold into the newer row. That also folded
    // a move under its reverse. Only a strict repeat shares a row. The
    // folded card stays open. Allow still answers the visible card.
    // The rows now carry the card's message: the shared rule reads the
    // question off it, as on every other list. A row without a message is
    // never grouped.
    // Reason (seventh review of #7536): the repeat was written in capitals
    // with spaces around. Text is compared as it is written now (an id
    // "Ab" is not "ab"), so the repeat is the same sentence, and the copy
    // in capitals is a row of its own at the end.
    const row = (requestId: string, at: number, sentence: string, toolInput: unknown) => ({
      threadId: "t", requestId, tool: "files", detail: sentence.trim(),
      message: { id: `m-${requestId}`, at, card: { title: sentence, subtitle: "", options: ["Allow", "Deny"], requestId, tool: "files", toolInput: JSON.stringify(toolInput) } },
    });
    const approvals = [
      row("old", 1, "Move files from Alpha to Beta?", { from: "Alpha", to: "Beta" }),
      row("new", 2, "Move files from Alpha to Beta?", { from: "Alpha", to: "Beta" }),
      row("back", 3, "Move files from Beta to Alpha?", { from: "Beta", to: "Alpha" }),
      row("reword", 4, "Please move the files from Alpha to Beta now?", { from: "Alpha", to: "Beta" }),
      row("same-words", 5, "Move files from Alpha to Beta?", { from: "Beta", to: "Alpha" }),
      row("capitals", 6, "  MOVE FILES FROM ALPHA TO BETA?  ", { from: "Alpha", to: "Beta" }),
    ];
    const { tray, targets } = buildTray({ botId: "ada", list: null, approvals, loading: false, now: 0, title });
    expect(tray.items.map((item) => item.id)).toEqual(["a0", "a1", "a2", "a3", "a4"]);
    expect(targets.get("a4")).toMatchObject({ requestId: "capitals" });
    expect(targets.get("a0")).toMatchObject({ requestId: "new" });
    expect(tray.items[0]?.detail).toContain("1 similar question");
    expect(targets.get("a1")).toMatchObject({ requestId: "back" });
    expect(tray.items[1]?.detail).toBe("Move files from Beta to Alpha?");
    expect(targets.get("a2")).toMatchObject({ requestId: "reword" });
    expect(targets.get("a3")).toMatchObject({ requestId: "same-words" });
    // two rows that say the same and carry no message stay two rows
    const bare = [{ threadId: "t", requestId: "one", tool: "files", detail: "Move files" }, { threadId: "t", requestId: "two", tool: "files", detail: "Move files" }];
    expect(buildTray({ botId: "ada", list: null, approvals: bare, loading: false, now: 0, title }).tray.items).toHaveLength(2);
  });

  it("never cuts the count of folded cards off a long detail", () => {
    // The eighth review of #7536: the count was joined to the detail and
    // the whole line was cut, so a long detail lost it.
    const long = `Move ${"the quarterly archive ".repeat(12)}to Beta?`;
    const row = (requestId: string, at: number) => ({
      threadId: "t", requestId, tool: "files", detail: long,
      message: { id: `m-${requestId}`, at, card: { title: long, subtitle: "", options: ["Allow", "Deny"], requestId, tool: "files" } },
    });
    const { tray } = buildTray({ botId: "ada", list: null, approvals: [row("old", 1), row("new", 2), row("newest", 3)], loading: false, now: 0, title });
    expect(tray.items).toHaveLength(1);
    expect(tray.items[0]?.detail.endsWith("… · 2 similar questions")).toBe(true);
    expect(tray.items[0]?.detail.length).toBeLessThanOrEqual(140);
  });

  it("long texts are cut", () => {
    const { tray } = buildTray({ botId: "ada", list: null, approvals: [{ threadId: "t", requestId: "r", tool: "x".repeat(200), detail: "y ".repeat(200) }], loading: false, now: 0, title });
    expect(tray.items[0].title.length).toBeLessThanOrEqual(80);
    expect(tray.items[0].detail.length).toBeLessThanOrEqual(140);
  });
});
