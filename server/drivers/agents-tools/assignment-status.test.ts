// A settled hand-off used to keep only its first 2,000 characters, so the
// conclusion never reached the later cap that saves the rest for tool_result_read.
import { describe, expect, it, vi } from "vitest";
import { ToolResults } from "../../tools/tool-results.ts";
import type { ToolCallContext } from "../agents-call-types.ts";
import { callCoreTool } from "./core.ts";
import { capResult } from "./shared.ts";

async function readStatus(id: string, client: unknown) {
  const context = { botId: "bot", threadId: "t1", client } as unknown as ToolCallContext;
  const answer = await callCoreTool("assignment_status", { id }, context);
  if (!answer) throw new Error("assignment_status returned nothing");
  return { answer, context };
}

describe("assignment_status", () => {
  it("returns a long settled result whole, so the cap that follows can save the rest for tool_result_read", async () => {
    const result = `${"a".repeat(2_500)} the end`;
    const apiResponse = vi.fn(async () => ({ ok: true, status: 200, body: { assignment: { status: "completed", result } } }));
    const { answer } = await readStatus("asg-3", { apiResponse });
    expect(answer.isError).toBeFalsy();
    expect(answer.text).toContain(`Result: ${result}`);
    expect(answer.text).not.toContain("(first part)");
  });

  it("saves a result too long to show, and its end reads back", async () => {
    const result = `${"x".repeat(30_000)} END-OF-RESULT`;
    const cache = new ToolResults();
    const owner = { botId: "bot", threadId: "t1" };
    const apiResponse = vi.fn(async () => ({ ok: true, status: 200, body: { assignment: { status: "completed", result } } }));
    const api = vi.fn(async (_path: string, options?: { body?: string }) => {
      const body = JSON.parse(String(options?.body)) as { text: string; truncated: boolean };
      return cache.save(owner, body.text, body.truncated);
    });
    const { answer, context } = await readStatus("asg-8", { apiResponse, api });
    const preview = await capResult(answer.text, context);
    expect(preview).not.toContain("END-OF-RESULT");
    const saved = /tool_result_read with id "(r-[0-9a-f-]{36})" and offset (\d+)/.exec(preview);
    expect(saved).not.toBeNull();
    let rest = "";
    for (let offset = Number(saved![2]), pages = 0; pages < 5; pages++) {
      const page = cache.read(owner, saved![1]!, offset);
      expect(page).not.toBeNull();
      rest += page!.text;
      if (page!.nextOffset >= page!.length) break;
      offset = page!.nextOffset;
    }
    expect(rest).toContain("END-OF-RESULT");
  });
});
