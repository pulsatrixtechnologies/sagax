// A finished computer or browser session leaves one row with its last frame
// (#9883), through the real poller table, hash gate and final capture.
import { describe, expect, it } from "vitest";
import { askedForView } from "../../shared/requested-views.ts";
import { screenFrameHash } from "../computer/screen-frame-gate.ts";
import { createFinalScreenFrame } from "../index-leaves/finalScreenFrame.ts";
import { createScreenPollers } from "../index-leaves/screenPollers.ts";
import { createStartScreenPoller } from "../index-leaves/startScreenPoller.ts";
import { createScreenFrameSource } from "../computer/screen-frame-source.ts";
import { handleTurnCompleted } from "./turn-completed.ts";

const bot = { id: "bot-1", name: "Ada", modelSelection: { instanceId: "claude-1", model: "opus" } };

function thread() {
  const rows: Record<string, any>[] = [];
  let nextId = 0;
  const noop: any = new Proxy(function () {}, {
    get: (_t, prop) => (prop === "then" || prop === Symbol.iterator ? undefined : noop),
    apply: () => undefined,
  });
  const rowStore: Record<string, unknown> = {
    messagesFor: () => rows,
    activePath: () => rows,
    insertMessageAfter: (_thread: string, _anchor: string | undefined, message: Record<string, unknown>) => {
      rows.push({ id: `m${(nextId += 1)}`, at: Date.now(), ...message });
    },
    removeMessage: (_thread: string, id: string) => {
      rows.splice(rows.findIndex((row) => row.id === id), 1);
      return true;
    },
    taskByThread: () => ({ threadId: "t1" }),
    bot: () => bot,
  };
  const store = new Proxy(rowStore, { get: (target, prop) => (typeof prop === "string" && prop in target ? target[prop] : noop) });
  let asked = "Open the site and check the form.";
  const overrides: Record<string, unknown> = {
    store,
    screenFrameHash,
    askedForView,
    latestPersonText: () => asked,
    turnResourceOwners: new Map([["t1", { threadId: "t1", generation: 1 }]]),
    bookTurnUsage: () => undefined,
    scheduleTurnDigest: () => Promise.resolve(),
    turnDuration: () => ({}),
    limitFailoverConfig: () => undefined,
    SCREEN_SETTLE_TIMEOUT_MS: 1_000,
    SCREEN_POLL_MS: 60_000,
    SCREEN_MIN_GAP_MS: 0,
    createScreenFrameSource,
    turnResources: { owns: () => true },
    turnComputerResources: new Map(),
    teamComputerTurns: new Map(),
    computerControlRevision: new Map(),
    botComputerControlSnapshot: () => ({ held: false }),
    currentBrowserSession: () => "session-1",
    botForThread: () => bot,
    broadcast: () => undefined,
  };
  const host: any = new Proxy({}, { get: (_t, prop) => (typeof prop === "string" && prop in overrides ? overrides[prop] : noop) });
  const pollers = createScreenPollers(() => host);
  Object.assign(overrides, {
    screenPollers: pollers.screenPollers,
    settledScreenHashes: pollers.settledScreenHashes,
    shownScreenHash: pollers.shownScreenHash,
    finalScreenFrame: createFinalScreenFrame(() => host),
    stopScreenPoller: pollers.stopScreenPoller,
  });

  /** One finished turn whose last frame is `png`. */
  async function finish(png: string, { touched = true, text = "Open the site and check the form." } = {}) {
    asked = text;
    const entry: any = { botId: bot.id, timer: null, touched, surface: "computer", last: null };
    entry.capture = async () => { entry.last = { png, mime: "image/png" }; };
    pollers.screenPollers.set("t1", entry);
    handleTurnCompleted(
      { type: "turn.completed", threadId: "t1", turnId: "turn-1", ok: true },
      { bot, speaker: undefined, pushMessage: () => {}, completedTurnId: "turn-1" },
      host,
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  /** One turn as the server runs it: its own poller over the page `png`,
   * which the turn then acts on (`clicks`) or not. */
  const startScreenPoller = createStartScreenPoller(() => host);
  const owners = overrides.turnResourceOwners as Map<string, { threadId: string; generation: number }>;
  let generation = 1;
  async function turn(png: string, { clicks, text = "Open the site and check the form." }: { clicks: boolean; text?: string }) {
    asked = text;
    owners.set("t1", { threadId: "t1", generation: (generation += 1) });
    startScreenPoller(bot.id, "t1", { browser: async () => ({ png, format: "png" }) });
    if (clicks) pollers.screenPollers.get("t1").touched = true;
    handleTurnCompleted(
      { type: "turn.completed", threadId: "t1", turnId: `turn-${generation}`, ok: true },
      { bot, speaker: undefined, pushMessage: () => {}, completedTurnId: `turn-${generation}` },
      host,
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  const stop = () => pollers.stopScreenPoller(bot.id);
  return { rows, finish, turn, stop };
}

describe("the final capture of a finished session", () => {
  it("leaves one row the person did not have to ask for", async () => {
    const { rows, finish } = thread();
    await finish("Zmlyc3Q=");
    expect(rows).toEqual([expect.objectContaining({ role: "bot", kind: "screen", finalCapture: true, png: "Zmlyc3Q=" })]);
    expect(rows[0]).not.toHaveProperty("requested");
  });

  it("keeps a screenshot the person asked for as the one row, drawn whole", async () => {
    const { rows, finish } = thread();
    await finish("Zmlyc3Q=", { text: "Take a screenshot when you are done." });
    expect(rows).toEqual([expect.objectContaining({ kind: "screen", requested: true })]);
    expect(rows[0]).not.toHaveProperty("finalCapture");
  });

  it("never repeats a frame the conversation already shows", async () => {
    const { rows, finish } = thread();
    await finish("Zmlyc3Q=");
    await finish("Zmlyc3Q=");
    expect(rows).toHaveLength(1);
    await finish("c2Vjb25k");
    expect(rows.map((row) => row.png)).toEqual(["Zmlyc3Q=", "c2Vjb25k"]);
  });

  it("keeps both original rows when a session returns to an earlier screen", async () => {
    const { rows, finish } = thread();
    await finish("Zmlyc3Q=");
    await finish("c2Vjb25k");
    const originals = [...rows];
    await finish("Zmlyc3Q=");
    expect(rows).toEqual(originals);
  });

  it("does not count an older hidden screen as a visible screenshot", async () => {
    const { rows, finish } = thread();
    rows.push({ id: "legacy", kind: "screen", png: "Zmlyc3Q=" });
    await finish("c2Vjb25k");
    await finish("Zmlyc3Q=", { text: "Take a screenshot when you are done." });
    expect(rows.at(-1)).toMatchObject({ requested: true, png: "Zmlyc3Q=" });
  });

  it("replaces only the matching earlier row when asked after another screen", async () => {
    const { rows, finish } = thread();
    await finish("Zmlyc3Q=");
    await finish("c2Vjb25k");
    await finish("Zmlyc3Q=", { text: "Take a screenshot when you are done." });
    expect(rows).toEqual([
      expect.objectContaining({ finalCapture: true, png: "c2Vjb25k" }),
      expect.objectContaining({ requested: true, png: "Zmlyc3Q=" }),
    ]);
  });

  it("draws an asked screenshot of the screen a row already shows, in the row's place", async () => {
    const { rows, finish } = thread();
    await finish("Zmlyc3Q=");
    await finish("Zmlyc3Q=", { text: "Take a screenshot when you are done." });
    expect(rows).toEqual([expect.objectContaining({ kind: "screen", requested: true, png: "Zmlyc3Q=" })]);
  });

  it("leaves a row for a session that follows a reply that used no screen", async () => {
    const { rows, turn, stop } = thread();
    await turn("aG9tZQ==", { clicks: false });
    await turn("Zmlyc3Q=", { clicks: true });
    stop();
    expect(rows).toEqual([expect.objectContaining({ kind: "screen", finalCapture: true, png: "Zmlyc3Q=" })]);
  });

  it("draws a screenshot asked for right after a reply that used no screen", async () => {
    const { rows, turn, stop } = thread();
    await turn("aG9tZQ==", { clicks: false });
    await turn("Zmlyc3Q=", { clicks: true, text: "Take a screenshot when you are done." });
    stop();
    expect(rows).toEqual([expect.objectContaining({ kind: "screen", requested: true, png: "Zmlyc3Q=" })]);
  });

  it("adds nothing when the turn never acted on a screen", async () => {
    const { rows, finish } = thread();
    await finish("Zmlyc3Q=", { touched: false });
    expect(rows).toEqual([]);
  });
});
