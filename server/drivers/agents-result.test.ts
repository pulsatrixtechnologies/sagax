import { expect, it, vi } from "vitest";
import { boundedAgentResult } from "./agents-result.ts";
import { TOOL_RESULT_MAX_CHARS } from "../tools/tool-results.ts";

const id = "r-37a58e8d-4411-4a9c-bc1a-00c4278201db";

it("leaves small results unchanged without cache I/O", async () => {
  const save = vi.fn();
  expect(await boundedAgentResult("original result", save)).toBe("original result");
  expect(save).not.toHaveBeenCalled();
});

it("returns a bounded preview and an exact next offset without breaking emoji", async () => {
  const save = vi.fn().mockResolvedValue({ id });
  const text = `${"x".repeat(15_999)}🌱${"y".repeat(15_000)}`;
  const reply = await boundedAgentResult(text, save);
  expect(reply.length).toBeLessThan(17_000);
  expect(Buffer.from(reply).toString()).toBe(reply);
  expect(reply).toContain(`id "${id}" and offset 15999`);
  expect(save).toHaveBeenCalledExactlyOnceWith(text, false);
});

it("redacts before both preview and retention, and admits when the tail is omitted", async () => {
  const save = vi.fn().mockResolvedValue({ id });
  const secret = `ghp_${"x".repeat(30)}`;
  const reply = await boundedAgentResult(`${secret}\n${"x".repeat(TOOL_RESULT_MAX_CHARS * 2)}`, save);
  expect(reply).not.toContain(secret);
  expect(reply).toContain("remaining tail was omitted");
  expect(save.mock.calls[0]![0]).not.toContain(secret);
  expect(save.mock.calls[0]![0].length).toBeLessThanOrEqual(TOOL_RESULT_MAX_CHARS);
  expect(save.mock.calls[0]![1]).toBe(true);
});

it("offers the query route for a whole JSON result, offset for the rest (#5657)", async () => {
  const roster = JSON.stringify({ bots: Array.from({ length: 300 }, (_, i) => ({ id: `bot-${i}`, title: "t".repeat(120) })) });
  expect(roster.length).toBeGreaterThan(24_000);
  const reply = await boundedAgentResult(roster, vi.fn().mockResolvedValue({ id }));
  expect(reply).toContain("JMESPath");
  expect(reply).toContain(`tool_result_read with id "${id}" and a JMESPath query`);
  expect(reply).toContain(`offset ${16_000} pages its raw text`);
  expect(reply).toContain("stays available for this conversation");
  expect(reply).not.toContain("expire after one hour");
  // Plain text is still only pageable, and says so in the same words as before.
  const shell = await boundedAgentResult(`${"total 4\n"}${"x".repeat(30_000)}`, vi.fn().mockResolvedValue({ id }));
  expect(shell).not.toContain("JMESPath");
  expect(shell).toContain(`id "${id}" and offset 16000`);
  // A document cut at the storage limit is not JSON any more: no query promised.
  const cut = await boundedAgentResult(`[{"a":"${"y".repeat(TOOL_RESULT_MAX_CHARS * 3)}"}]`, vi.fn().mockResolvedValue({ id }));
  expect(cut).toContain("remaining tail was omitted");
  expect(cut).not.toContain("JMESPath");
});

it.each([null, {}, { id: "bad" }])("does not advertise a missing cache handle: %j", async saved => {
  expect(await boundedAgentResult("x".repeat(30_000), async () => saved)).toContain("could not be saved");
});

it("does not repeat the operation or claim failure when storing its output fails", async () => {
  const save = vi.fn().mockRejectedValue(new Error("offline"));
  const reply = await boundedAgentResult("x".repeat(30_000), save);
  expect(save).toHaveBeenCalledTimes(1);
  expect(reply).toContain("The original operation was not retried");
  expect(reply).not.toContain(id);
});
