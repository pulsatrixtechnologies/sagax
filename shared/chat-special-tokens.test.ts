import { describe, expect, it } from "vitest";
import { CHAT_STOP_SEQUENCES, ChatSpecialTokenStream, stripChatSpecialTokens } from "./chat-special-tokens.ts";

const streamed = (...deltas: string[]) => {
  const stream = new ChatSpecialTokenStream();
  return deltas.map((delta) => stream.feed(delta)).join("") + stream.finish();
};

/** The markers the wire cannot carry (#5932: at most four go as `stop`). */
const TEXT_STOPS = CHAT_STOP_SEQUENCES.slice(4);
const stopped = (...deltas: string[]) => {
  const stream = new ChatSpecialTokenStream(TEXT_STOPS);
  const shown = deltas.map((delta) => stream.feed(delta)).join("") + stream.finish();
  return { shown, stopped: stream.stopped };
};

describe("stripChatSpecialTokens", () => {
  it.each(["<|eos|>", "<|endoftext|>", "<|im_end|>", "<|eot_id|>", "<|end|>", "</s>", "<eos>", "<|end_of_text|>", "<end_of_turn>", " <|eos|>\n<|im_end|> "])(
    "makes a reply of only %j empty", (token) => expect(stripChatSpecialTokens(token)).toBe(""));

  it("drops tokens at the start and end", () => {
    expect(stripChatSpecialTokens("<|im_start|>assistant\nHello.<|im_end|>")).toBe("Hello.");
    expect(stripChatSpecialTokens("<s> Hi there </s>")).toBe("Hi there");
    expect(stripChatSpecialTokens("Done.<|END_OF_TURN_TOKEN|>")).toBe("Done.");
  });

  it("keeps a token quoted mid-sentence and ordinary markup", () => {
    expect(stripChatSpecialTokens("The <|eos|> token ends a turn.")).toBe("The <|eos|> token ends a turn.");
    expect(stripChatSpecialTokens("a <b> tag and x < y")).toBe("a <b> tag and x < y");
    expect(stripChatSpecialTokens("  untouched  ")).toBe("  untouched  ");
  });

  it("leaves a token inside a code block as written", () => {
    const block = "Le jeton de fin :\n```\n<|eos|>\n```";
    expect(stripChatSpecialTokens(block)).toBe(block);
    expect(stripChatSpecialTokens("```text\nfin <|im_end|>\n```<|eos|>")).toBe("```text\nfin <|im_end|>\n```");
  });
});

describe("ChatSpecialTokenStream", () => {
  it("never shows a token split across deltas", () => {
    expect(streamed("Bonjour.", "<|", "eo", "s|>")).toBe("Bonjour.");
    expect(streamed("Bonjour.", "</", "s>")).toBe("Bonjour.");
  });

  it("shows nothing for a reply that is only a token", () => {
    expect(streamed("<|eos|>")).toBe("");
    expect(streamed("<|e", "os|>", "\n")).toBe("");
  });

  // Losing a whitespace-only delta turns indented XML into a follow-up trailer.
  it("preserves split indentation before literal markup", () => {
    expect(streamed("  ", "  <", "next>")).toBe("    <next>");
    expect(streamed("  ", "<|eos|>")).toBe("");
  });

  it("drops a leading role header", () => {
    expect(streamed("<|im_start|>", "assist", "ant\nHi.", "<|im_end|>")).toBe("Hi.");
  });

  it("lets a quoted token through once the sentence goes on", () => {
    expect(streamed("The ", "<|eos|>", " token.")).toBe("The <|eos|> token.");
    expect(streamed("x <", " y")).toBe("x < y");
    expect(streamed("x <")).toBe("x <");
  });
});

describe("stop markers the wire cannot carry (#5932)", () => {
  it("keeps <|end|> and <|im_start|> off the four the wire carries", () => {
    expect(CHAT_STOP_SEQUENCES.slice(0, 4)).toEqual(["<|eos|>", "<|im_end|>", "<|eot_id|>", "<|endoftext|>"]);
    expect(TEXT_STOPS).toEqual(["<|end|>", "<|im_start|>"]);
  });

  it("ends a streamed reply at the marker, even split across deltas, and shows nothing after it", () => {
    expect(stopped("Pong.", "<|en", "d|>", "<|user|>\nAnd now?")).toEqual({ shown: "Pong.", stopped: true });
    expect(stopped("Pong.\n<|im_start|>user\nNext question")).toEqual({ shown: "Pong.", stopped: true });
    expect(stopped("Pong. ", "<|im_start|>", "user")).toEqual({ shown: "Pong. ", stopped: true });
  });

  it("never takes the leading role header for the end of the reply", () => {
    expect(stopped("<|im_start|>", "assistant\nPong.", "<|im_start|>user\nmore")).toEqual({ shown: "Pong.", stopped: true });
    expect(stopped("<|im_start|>assistant\nPong.")).toEqual({ shown: "Pong.", stopped: false });
  });

  it("leaves a reply without the markers, and the markers the wire carries, as before", () => {
    expect(stopped("The ", "<|eos|>", " token.")).toEqual({ shown: "The <|eos|> token.", stopped: false });
    expect(stopped("a <|", "endless|> ride")).toEqual({ shown: "a <|endless|> ride", stopped: false });
  });

  it("cuts a whole reply at the first marker", () => {
    expect(stripChatSpecialTokens("Pong.<|end|>\n<|user|>\nAnd now?", TEXT_STOPS)).toBe("Pong.");
    expect(stripChatSpecialTokens("<|im_start|>assistant\nPong. <|im_start|>user\nmore", TEXT_STOPS)).toBe("Pong.");
    expect(stripChatSpecialTokens("<|end|>", TEXT_STOPS)).toBe("");
    expect(stripChatSpecialTokens("The <|eos|> token.", TEXT_STOPS)).toBe("The <|eos|> token.");
  });
});
