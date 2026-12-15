import fr from "../../src/locales/fr.json" with { type: "json" };
import { voiceCallInstruction } from "./voice-call-prompt.ts";
import { describe, expect, it } from "vitest";
import { createSpeechFence, settleReplies, streamText } from "../../src/lib/voice-mode/speech-fence.ts";
import { createAgentCard, type AgentCardStore } from "../widgets/chat-widgets.ts";
import type { Message, StoreChange } from "../store.ts";
import { realtimeWork } from "./realtime-call-host.ts";

const lamp = { type: "Product", title: "Nimbus lamp", price: 25, currency: "CAD", inStock: true, url: "https://shop.example.com/a" };
const mini = { ...lamp, title: "Nimbus lamp Mini", price: 19, currency: "USD", inStock: false, url: "https://shop.example.com/b" };
const answer = "Nimbus lamp, 25 CAD, In stock. Nimbus lamp Mini, 19 USD, Out of stock.";
function fixture() {
  const rows: Message[] = [];
  const store: AgentCardStore = {
    messagesFor: () => rows, groupByThread: () => undefined, patchMessage: () => null,
    appendMessage: (_, data) => {
      const row = { ...data, id: String(rows.length), at: Date.now() };
      rows.push(row);
      return row;
    },
  };
  const user = () => store.appendMessage("home", { role: "user", kind: "text", via: "call", text: "Find lamps" });
  user();
  const post = (children: Array<Omit<typeof lamp, "inStock"> & { inStock?: boolean }> = [lamp, mini]) => createAgentCard({
    store, bot: { id: "bot", name: "Scout", color: "blue" }, threadId: "home",
    input: { tool: "show_widget", text: "RAW WIDGET", widget: { type: "Card", children: [{ type: "Carousel", children }] } },
  });
  return { rows, post, user };
}

describe("shopping on a call", () => {
  it("stores each linked product once per request, including overlapping replays", () => {
    const { post, rows, user } = fixture();
    post([lamp]);
    post();
    post([mini, lamp]);
    const products = () => rows.flatMap(row => row.widget?.root.children?.[0]?.children ?? []);
    expect(products().map(node => node.url)).toEqual([lamp.url, mini.url]);
    for (const node of products()) {
      expect(node.children?.at(-1)?.onClickAction).toEqual({ type: "open_url", payload: { url: node.url } });
    }
    expect(products()[1]?.children?.[0]?.disabled).toBe(true);
    expect(rows.slice(1).map(row => row.requestMessageId)).toEqual(["0", "0"]);
    user();
    post();
    expect(products()).toHaveLength(4);
  });

  it("speaks just the matching product facts locally and ignores a late result", () => {
    const { post, rows, user } = fixture();
    post();
    const reply = rows[1]!;
    expect(settleReplies(createSpeechFence(), rows, [reply.id]).speak).toEqual([{ id: reply.id, text: answer }]);
    const next = user();
    expect(settleReplies(createSpeechFence(), [next, reply], [reply.id]).speak).toEqual([]);
  });

  it("does not announce an older call's cards when switching conversations", () => {
    const { post, rows } = fixture();
    rows[0]!.voiceCall = { callId: "previous-call" };
    post();
    expect(settleReplies(createSpeechFence(), rows, ["1"], fr, "current-call").speak).toEqual([]);
  });

  it("uses the original thread and turn for realtime even after a switch and replay", async () => {
    const { post, rows } = fixture();
    post();
    let emit!: (event: StoreChange) => void;
    const work = realtimeWork({
      threadId: "home", onChange: listener => { emit = listener; return () => {}; },
      send: async () => ({ messageId: "0" }), busy: () => false, answer: async () => false,
      timeoutMs: 500, now: () => 0,
    });
    const result = work("Find lamps", new AbortController().signal);
    const card = rows[1]!;
    for (const [threadId, requestMessageId] of [["away","0"], ["home","other"], ["home","0"], ["home","0"]] as const) {
      const own = threadId === "home" && requestMessageId === "0";
      const widget = own ? card.widget : { v: 1 as const, root: { type: "Product", id: "x", title: "Unrelated" } };
      emit({ type: "message", threadId, message: { ...card, id: own ? card.id : "other", requestMessageId, widget } });
    }
    emit({ type: "message", threadId: "home", message: { id: "end", at: 1, role: "bot", kind: "text", text: "RAW WIDGET", turnTerminal: true } });
    // Changed with the reland of the phone call lot (#7932, #8013): a result
    // that is not a card now also names the line of the person the turn
    // answered (`request`, here the request line "0"), on purpose, so a phone
    // line can be told that request is over (realtime-call-host.ts). The
    // spoken text is unchanged.
    await expect(result).resolves.toEqual({ kind: "answer", text: answer, request: "0" });
  });

  it("never streams or repeats the widget as a spoken answer", () => {
    const { post, rows } = fixture();
    post();
    const raw = JSON.stringify(rows[1]!.widget!.root);
    expect(streamText(createSpeechFence(), raw).text).toBeNull();
    const end: Message = { id: "end", at: 1, role: "bot", kind: "text", requestMessageId: "0", text: raw, turnTerminal: true };
    expect(settleReplies(createSpeechFence(), [...rows, end], ["1", "end"]).speak).toEqual([{ id: "1", text: answer }]);
  });

  it("matches a queued request by its send receipt and speaks a card-only result on idle", async () => {
    const { post, rows } = fixture();
    post();
    let emit!: (event: StoreChange) => void;
    const work = realtimeWork({
      threadId: "home", onChange: listener => { emit = listener; return () => {}; },
      send: async () => ({ queued: true, sendId: "queued" }), busy: () => false, answer: async () => false,
      timeoutMs: 500, idleGraceMs: 5, now: () => 0, language: () => "fr",
    });
    const result = work("Montre les lampes", new AbortController().signal);
    const send = (message: Message) => emit({ type: "message", threadId: "home", message });
    send({ id: "previous", at: 1, role: "bot", kind: "text", text: "Earlier answer", turnTerminal: true });
    send({ ...rows[0]!, sendId: "queued" });
    send(rows[1]!);
    emit({ type: "bot", botId: "bot" });
    // `request`: the queued line its send receipt matched ("0"); see the note above (#8013).
    await expect(result).resolves.toEqual({ kind: "answer", text: "Nimbus lamp, 25 CAD, En stock. Nimbus lamp Mini, 19 USD, En rupture de stock.", request: "0" });
  });

  it("asks for real product cards during the call", () => {
    expect(voiceCallInstruction("Ada", { callId: "session1" })).toContain("show_widget");
  });

  it("uses French stock labels and leaves unknown stock unsaid", () => {
    const { post, rows } = fixture();
    post([mini, { ...lamp, inStock: undefined }]);
    expect(settleReplies(createSpeechFence(), rows, ["1"], fr).speak[0]?.text)
      .toBe("Nimbus lamp, 25 CAD. Nimbus lamp Mini, 19 USD, En rupture de stock.");
  });

  it("leaves an empty search without offers", () => {
    const { post, rows } = fixture();
    expect(post([]).ok).toBe(false);
    expect(rows).toHaveLength(1);
    expect(settleReplies(createSpeechFence(), rows, ["0"]).speak).toEqual([]);
  });
});
