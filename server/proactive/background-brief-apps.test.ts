// #6093: the background brief's own stdio reads (the probe behind
// listBriefApps, and the read call behind readBriefTool) run through the
// shared frame reader. A frame carrying U+2028 or U+2029, or cut across
// chunks, stays whole there as everywhere else.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { listBriefApps, readBriefTool } from "./background-brief-apps.ts";
import { removeTempDir } from "../testing/cleanup.ts";

const LS = " ";
const PS = " ";
const fakeServer = fileURLToPath(new URL("../testing/fake-mcp-server.ts", import.meta.url));
const server = (env: Record<string, string> = {}) => ({ command: process.execPath, args: ["--experimental-strip-types", fakeServer], env });

describe("background brief app reads", () => {
  it("lists a command whose tools/list answer carries both separators as one frame", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sagax-brief-apps-"));
    try {
      writeFileSync(join(dir, "tools.json"), JSON.stringify([{
        name: `read${LS}sep`,
        description: `first${LS}second${PS}third`,
        inputSchema: { type: "object", properties: {} },
      }]));
      const apps = await listBriefApps({ notes: server({ FAKE_MCP_TOOLS_FILE: join(dir, "tools.json") }) }, {}, AbortSignal.timeout(4_000));
      expect(apps).toHaveLength(1);
      expect(apps[0]!.name).toBe("notes");
      expect(apps[0]!.tools).toEqual([`read${LS}sep`]);
    } finally { await removeTempDir(dir); }
  });

  it("reads one tool whose answer carries both separators as one frame", async () => {
    const text = `first${LS}second${PS}third`;
    // A tools/list description never reaches tools/call. Put the separators
    // in the actual reply so a split frame fails this assertion.
    const result = await readBriefTool(server({ FAKE_MCP_CALL_TEXT: text }), "read_notes", AbortSignal.timeout(4_000));
    expect(result).toBe(text);
  });
});
