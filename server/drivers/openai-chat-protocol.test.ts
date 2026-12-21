import { describe, expect, it } from "vitest";

import { ChatReasoningDetails, ChatToolCalls, MAX_REASONING_DETAIL_CHARS } from "./openai-chat-protocol.ts";

const completeCall = {
  id: "call_echo",
  type: "function",
  function: { name: "echo", arguments: "{}" },
};

describe("streamed chat tool calls", () => {
  it.each([true, false])("preserves a signed ID verbatim (streaming %s)", streaming => {
    const calls = new ChatToolCalls();
    const call = { ...completeCall, id: "call_echo__thought__" + "x".repeat(8192) };
    calls.add([{ index: 0, ...call }], streaming);
    expect(calls.finish("tool_calls", false)).toEqual([call]);
  });

  it("treats explicit null continuation fields as absent", () => {
    const calls = new ChatToolCalls();
    calls.add([{ index: 0, ...completeCall, function: { ...completeCall.function, arguments: "" } }], true);
    calls.add([{ index: 0, id: null, type: null, function: { name: null, arguments: null } }], true);
    calls.add([{ index: 0, id: null, function: { name: null, arguments: "{}" } }], true);

    expect(calls.finish("tool_calls", false)).toEqual([completeCall]);
  });

  // upstream #4952
  it("treats an empty-string id or type on a continuation chunk as absent", () => {
    const calls = new ChatToolCalls();
    calls.add([{ index: 0, ...completeCall, function: { ...completeCall.function, arguments: "" } }], true);
    calls.add([{ index: 0, id: "", type: "function", function: { arguments: "{" } }], true);
    calls.add([{ index: 0, id: "", type: "", function: { name: "", arguments: "}" } }], true);

    expect(calls.finish("tool_calls", false)).toEqual([completeCall]);
  });

  it("still rejects a streamed call that never gets an id, and an id that changes", () => {
    const noId = new ChatToolCalls();
    noId.add([{ index: 0, id: "", type: "function", function: { name: "echo", arguments: "{}" } }], true);
    expect(() => noId.finish("tool_calls", false)).toThrow(/incomplete or duplicate/);

    const changed = new ChatToolCalls();
    changed.add([{ index: 0, ...completeCall }], true);
    expect(() => changed.add([{ index: 0, id: "call_other" }], true)).toThrow(/changed or omitted/);
  });

  it("still rejects an empty id in a whole, non-streamed reply", () => {
    const calls = new ChatToolCalls();
    expect(() => calls.add([{ ...completeCall, id: "" }], false)).toThrow(/changed or omitted/);
  });

  it("still rejects incomplete calls after null-only deltas", () => {
    const calls = new ChatToolCalls();
    calls.add([{ index: 0, id: null, type: null, function: { name: null, arguments: null } }], true);

    expect(() => calls.finish("tool_calls", false)).toThrow(/incomplete or duplicate/);
  });

  it.each([
    { index: 0, type: "computer" },
    { index: 0, function: null },
    { index: 0, function: [] },
    { index: 0, function: { name: 1 } },
    { index: 0, function: { arguments: 1 } },
  ])("rejects unsupported or malformed continuation fields", (delta) => {
    const calls = new ChatToolCalls();
    expect(() => calls.add([delta], true)).toThrow();
  });

  it.each([
    { id: "call_large_name", name: "n".repeat(65), arguments: "{}" },
    { id: "call_large_args", name: "echo", arguments: "x".repeat(256_001) },
  ])("preserves tool-call size limits", ({ id, name, arguments: args }) => {
    const calls = new ChatToolCalls();
    expect(() => calls.add([{ index: 0, id, function: { name, arguments: args } }], true)).toThrow(/size limit/);
  });
});

describe("tool calls per reply", () => {
  it("accepts 32 calls in one reply and refuses a 33rd", () => {
    const calls = new ChatToolCalls();
    calls.add(Array.from({ length: 32 }, (_, index) => ({ index, ...completeCall, id: `call_${index}` })), true);
    expect(calls.finish("tool_calls", false)).toHaveLength(32);
    expect(() => new ChatToolCalls().add([{ index: 32, ...completeCall }], true)).toThrow(/invalid tool-call index/);
  });
});

describe("complete chat tool calls", () => {
  it.each([
    { ...completeCall, id: null },
    { ...completeCall, type: null },
    { ...completeCall, function: null },
    { ...completeCall, function: { ...completeCall.function, name: null } },
    { ...completeCall, function: { ...completeCall.function, arguments: null } },
  ])("rejects null required fields in non-streaming responses", (call) => {
    const calls = new ChatToolCalls();
    expect(() => calls.add([call], false)).toThrow();
  });
});

describe("streamed tool calls without an index (Gemini's OpenAI-compatible endpoint)", () => {
  const whole = (id: string, name: string, args = "{}") => ({ id, type: "function", function: { name, arguments: args } });

  it("keeps two whole calls sent in one chunk", () => {
    const calls = new ChatToolCalls();
    calls.add([whole("function-call-1", "open_url", '{"url":"https://example.com"}'), whole("function-call-2", "open_url", '{"url":"https://example.org"}')], true);
    expect(calls.finish("tool_calls", false).map((call) => [call.id, call.function.arguments]))
      .toEqual([["function-call-1", '{"url":"https://example.com"}'], ["function-call-2", '{"url":"https://example.org"}']]);
  });

  it("keeps whole calls sent in separate chunks in order, and joins a later part with the same id", () => {
    const calls = new ChatToolCalls();
    calls.add([whole("a", "first", '{"x"')], true);
    calls.add([whole("b", "second")], true);
    calls.add([{ id: "a", function: { arguments: ":1}" } }], true);
    expect(calls.finish("stop", false).map((call) => [call.function.name, call.function.arguments])).toEqual([["first", '{"x":1}'], ["second", "{}"]]);
  });

  it("never puts an id-keyed call into a slot an indexed call holds", () => {
    const calls = new ChatToolCalls();
    calls.add([{ index: 0, ...whole("x", "zero") }, { index: 2, ...whole("y", "two") }], true);
    calls.add([whole("z", "next")], true);
    expect(calls.finish("tool_calls", false).map((call) => call.id)).toEqual(["x", "y", "z"]);
  });

  it("still rejects a part with neither an index nor an id, and more calls than one reply may carry", () => {
    expect(() => new ChatToolCalls().add([{ function: { name: "f", arguments: "{}" } }], true)).toThrow(/invalid tool-call index/);
    const calls = new ChatToolCalls();
    calls.add(Array.from({ length: 32 }, (_, n) => whole(`call_${n}`, "f")), true);
    expect(() => calls.add([whole("call_32", "f")], true)).toThrow(/invalid tool-call index/);
  });
});

describe("Gemini thought signatures on tool calls", () => {
  it("keeps each call's thought signature", () => {
    const calls = new ChatToolCalls();
    const extra_content = { google: { thought_signature: "c2ln" } };
    calls.add([{ index: 0, ...completeCall, extra_content }, { index: 1, ...completeCall, id: "call_two" }], true);
    expect(calls.finish("stop", false)).toEqual([{ ...completeCall, extra_content }, { ...completeCall, id: "call_two" }]);
  });

  it("ignores extra content that is not an object", () => {
    const calls = new ChatToolCalls();
    calls.add([{ index: 0, ...completeCall, extra_content: "sig" }], true);
    expect(calls.finish("stop", false)).toEqual([completeCall]);
  });

  it("counts a signature repeated on every chunk once toward the size limit", () => {
    const calls = new ChatToolCalls();
    const extra_content = { google: { thought_signature: "s".repeat(100_000) } };
    calls.add([{ index: 0, ...completeCall, extra_content }], true);
    calls.add([{ index: 0, extra_content }], true);
    calls.add([{ index: 0, extra_content }], true);
    expect(calls.finish("stop", false)).toEqual([{ ...completeCall, extra_content }]);
  });
});

describe("streamed reasoning details", () => {
  const delta = (text: string) => [{ type: "reasoning.text", text, format: "unknown", index: 0 }];

  it("keeps a long streamed reasoning trace whose per-delta blocks pass 256 KB of JSON", () => {
    const details = new ChatReasoningDetails();
    // ~40k characters of reasoning, streamed a few characters at a time as OpenRouter does.
    // upstream #8906: the fragments of one block are put back together, so
    // the trace is kept as the one block a strict service expects.
    for (let i = 0; i < 8_000; i += 1) details.add(delta("think"), true);
    expect(details.blocks).toEqual(delta("think".repeat(8_000)));
    expect(JSON.stringify(details.blocks).length).toBeLessThan(256_000);
  });

  it("keeps the blocks of a whole answer apart, as the service wrote them", () => {
    const details = new ChatReasoningDetails();
    const whole = [...delta("first"), ...delta("second")];
    details.add(whole);
    expect(details.blocks).toEqual(whole);
  });

  it.each(["index", "id", "format"] as const)("does not join streamed blocks whose %s differs", (field) => {
    const details = new ChatReasoningDetails();
    const first = { type: "reasoning.text", text: "first", [field]: field === "index" ? 0 : "first" };
    const second = { type: "reasoning.text", text: "second", [field]: field === "index" ? 1 : "second" };
    details.add([first], true);
    details.add([second], true);
    expect(details.blocks).toEqual([first, second]);
  });

  it("starts a new block after a signature, even when the service repeats the index", () => {
    const details = new ChatReasoningDetails();
    const signed = { ...delta("first")[0], signature: "made-up-signature" };
    details.add([signed], true);
    details.add(delta("second"), true);
    expect(details.blocks).toEqual([signed, ...delta("second")]);
  });

  it("keeps what names a block when a later fragment leaves it out", () => {
    const details = new ChatReasoningDetails();
    details.add([{ type: "reasoning.text", id: "trace", format: "fixture", index: 0, text: null }], true);
    details.add([{ type: "reasoning.text", id: null, format: null, text: "reasoning" }], true);
    details.add([{ type: "reasoning.text", text: null, signature: "made-up-signature" }], true);
    expect(details.blocks).toEqual([
      { type: "reasoning.text", id: "trace", format: "fixture", index: 0, text: "reasoning", signature: "made-up-signature" },
    ]);
  });

  it("joins streamed summary fragments and leaves opaque blocks as they came", () => {
    const details = new ChatReasoningDetails();
    const opaque = { type: "reasoning.encrypted", index: 0, data: "made-up-opaque-a" };
    details.add([{ type: "reasoning.summary", index: 0, summary: "Read " }], true);
    details.add([{ type: "reasoning.summary", index: 0, summary: "the note." }], true);
    details.add([opaque], true);
    details.add([{ ...opaque, data: "made-up-opaque-b" }], true);
    expect(details.blocks).toEqual([
      { type: "reasoning.summary", index: 0, summary: "Read the note." }, opaque, { ...opaque, data: "made-up-opaque-b" },
    ]);
  });

  it("accepts reasoning details just under 4 MB of JSON", () => {
    const details = new ChatReasoningDetails();
    details.add(delta("x".repeat(3_900_000)));
    expect(details.blocks).toHaveLength(1);
  });

  it("still refuses reasoning details past the bound", () => {
    const details = new ChatReasoningDetails();
    expect(() => details.add(delta("x".repeat(MAX_REASONING_DETAIL_CHARS)))).toThrow(/exceeded the size limit/);
  });
});
