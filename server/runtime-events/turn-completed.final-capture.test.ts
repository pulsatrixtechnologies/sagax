// A finished computer or browser session leaves one row with its last frame
// (#9883), through the real poller table, hash gate and final capture.
import { describe, expect, it } from "vitest";
import { askedForView } from "../../shared/requested-views.ts";
import { screenFrameHash } from "../computer/screen-frame-gate.ts";
import { createFinalScreenFrame } from "../index-leaves/finalScreenFrame.ts";
import { createScreenPollers } from "../index-leaves/screenPollers.ts";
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
  };
  const host: any = new Proxy({}, { get: (_t, prop) => (typeof prop === "string" && prop in overrides ? overrides[prop] : noop) });
  const pollers = createScreenPollers(() => host);
  Object.assign(overrides, {
    screenPollers: pollers.screenPollers,
    settledScreenHashes: pollers.settledScreenHashes,
    shownScreenHash: pollers.shownScreenHash,
    finalScreenFrame: createFinalScreenFrame(() => host),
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
  return { rows, finish };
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

  it("draws an asked screenshot of the screen a row already shows, in the row's place", async () => {
    const { rows, finish } = thread();
    await finish("Zmlyc3Q=");
    await finish("Zmlyc3Q=", { text: "Take a screenshot when you are done." });
    expect(rows).toEqual([expect.objectContaining({ kind: "screen", requested: true, png: "Zmlyc3Q=" })]);
  });

  it("adds nothing when the turn never acted on a screen", async () => {
    const { rows, finish } = thread();
    await finish("Zmlyc3Q=", { touched: false });
    expect(rows).toEqual([]);
  });
});
