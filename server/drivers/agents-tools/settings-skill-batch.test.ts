import { Ajv } from "ajv";
import { describe, expect, it } from "vitest";
import type { ToolCallContext } from "../agents-call-types.ts";
import { callSettingsTool, DEF_SKILL_MANAGE } from "./settings.ts";

const skill = (name: string) => `---\nname: ${name}\ndescription: Notes for ${name}.\n---\n\n# ${name}\n`;

describe("skill_manage sends several skills through the tool", () => {
  it("posts both skills in one call and says one card covers them", async () => {
    const items = DEF_SKILL_MANAGE.inputSchema.properties.items as { maxItems?: number; type?: string };
    expect(items?.type).toBe("array");
    expect(items?.maxItems).toBe(10);
    const bodies: Array<Record<string, unknown>> = [];
    const context = {
      botId: "bot-quill",
      threadId: "thread-lumen",
      depth: 0,
      externalRuntime: false,
      coordinating: false,
      sharedComputers: false,
      client: {
        api: async (_path: string, init?: RequestInit) => {
          bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
          return {
            state: "pending",
            card: "batch",
            results: [
              { name: "field-note", outcome: "waiting" },
              { name: "shore-log", outcome: "waiting" },
            ],
          };
        },
        apiResponse: async () => { throw new Error("unused"); },
      },
    } as ToolCallContext;
    const result = await callSettingsTool("skill_manage", {
      // An items-only call must not duplicate its first skill at the root.
      items: [
        { action: "create", skill_md: skill("field-note"), source: "conversation" },
        { action: "create", skill_md: skill("shore-log"), source: "conversation" },
      ],
    }, context);
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toEqual({
      fromBotId: "bot-quill",
      fromThreadId: "thread-lumen",
      items: [
        { action: "create", skill_md: skill("field-note"), source: "conversation" },
        { action: "create", skill_md: skill("shore-log"), source: "conversation" },
      ],
    });
    expect(result?.isError).toBeUndefined();
    expect(result?.text).toContain("One confirmation card covers field-note, shore-log");
  });

  it("refuses an empty list and a list past ten without posting", async () => {
    const context = {
      botId: "bot-quill",
      threadId: "thread-lumen",
      depth: 0,
      externalRuntime: false,
      coordinating: false,
      sharedComputers: false,
      client: {
        api: async () => { throw new Error("should not post"); },
        apiResponse: async () => { throw new Error("unused"); },
      },
    } as ToolCallContext;
    const one = { action: "create", skill_md: skill("field-note"), source: "conversation" };
    const empty = await callSettingsTool("skill_manage", { ...one, items: [] }, context);
    expect(empty?.isError).toBe(true);
    expect(empty?.text).toContain("at least one");
    const tooMany = await callSettingsTool("skill_manage", { ...one, items: Array.from({ length: 11 }, () => one) }, context);
    expect(tooMany?.isError).toBe(true);
    expect(tooMany?.text).toContain("at most 10");
  });
});

it("accepts either complete single fields or items alone in the published schema", () => {
  const valid = new Ajv().compile(DEF_SKILL_MANAGE.inputSchema);
  const one = { action: "create", skill_md: skill("alpha"), source: "conversation" };
  expect(valid(one)).toBe(true);
  expect(valid({ items: [one] })).toBe(true);
  expect(valid({ items: [] })).toBe(false);
  expect(valid({ action: "create" })).toBe(false);
  expect(valid({ items: [{ action: "create" }] })).toBe(false);
});

it.each(["failed", "waiting"])("separates installed from %s", async (outcome) => {
  const items = ["alpha", "beta"].map(name => ({ action: "create", skill_md: skill(name), source: "conversation" }));
  const waiting = outcome === "waiting";
  const context = { client: { api: async () => ({
    state: waiting ? "pending" : "applied", card: waiting ? "single" : "none",
    results: [{ name: "alpha", outcome: "installed" }, { name: "beta", outcome }],
  }) } } as unknown as ToolCallContext;
  const result = await callSettingsTool("skill_manage", { items }, context);
  expect(result?.text).toContain("Applied alpha.");
  expect(result?.text).toContain(waiting ? "One confirmation card covers beta." : "Failed: beta.");
});
