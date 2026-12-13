import { describe, expect, it, vi } from "vitest";
import { availableTools, catalogProfileFromEnv } from "../agents-catalog.ts";
import { DEF_MEMORY_RECORD, DEF_MEMORY_RECORD_ADD } from "./core-memory-tools.ts";
import { callMemoryRecordTool } from "./record-tool-call.ts";

describe("memory_record tools", () => {
  it("offers them when memory is on, and not when it is off or the runtime is external", () => {
    const names = (env: Record<string, string>) => availableTools(catalogProfileFromEnv(env)).map((tool) => tool.name);
    const on = names({ SAGAX_BOT_ID: "bot-golden", SAGAX_CHIEF_OF_STAFF: "1", SAGAX_MEMORY_ENABLED: "1" });
    expect(on).toEqual(expect.arrayContaining(["memory_record", "memory_record_add"]));
    const off = names({ SAGAX_BOT_ID: "bot-golden", SAGAX_CHIEF_OF_STAFF: "1", SAGAX_MEMORY_ENABLED: "0" });
    expect(off).not.toContain("memory_record");
    expect(off).not.toContain("memory_record_add");
    const external = names({ SAGAX_BOT_ID: "bot-golden", SAGAX_EXTERNAL_RUNTIME: "1", SAGAX_MEMORY_ENABLED: "1" });
    expect(external).not.toContain("memory_record");
    expect(external).not.toContain("memory_record_add");
  });

  it("reads and adds through the record routes, and the model cannot name its own notes", () => {
    expect(DEF_MEMORY_RECORD.name).toBe("memory_record");
    expect(DEF_MEMORY_RECORD_ADD.name).toBe("memory_record_add");
    expect(DEF_MEMORY_RECORD.description).not.toMatch(/append/i);
    const apiResponse = vi.fn(async (path: string) => ({ ok: true, status: 200, body: path.endsWith("/add")
      ? { ok: true, title: "Ada Example", mark: "ab12" }
      : { ok: true, title: "Ada Example", kind: "person", facts: [{ date: "2026-12-02", text: "Approves purchases", source: "email" }] } }));
    return Promise.all([
      callMemoryRecordTool("memory_record", { id: "people/ada-example" }, { botId: "bot-1", threadId: "t-1", apiResponse }).then((read) => {
        expect(apiResponse).toHaveBeenCalledWith("/api/internal/memory/record", expect.objectContaining({ method: "POST" }));
        expect(read.text).toContain("Approves purchases");
        expect(read.isError).toBeUndefined();
      }),
      callMemoryRecordTool("memory_record_add", { id: "people/ada-example", text: "Orders by phone" }, { botId: "bot-1", threadId: "t-1", apiResponse }).then((added) => {
        expect(apiResponse).toHaveBeenCalledWith("/api/internal/memory/record/add", expect.objectContaining({ method: "POST" }));
        expect(added.text).toContain("Ada Example");
      }),
      callMemoryRecordTool("memory_record", {}, { botId: "bot-1", threadId: "t-1", apiResponse }).then((missing) => {
        expect(missing.isError).toBe(true);
      }),
    ]);
  });
});
