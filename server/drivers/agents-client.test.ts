// The agents proxy's token (server/drivers/agents-client.ts): a call's warm
// engine process outlives a turn, so its proxy reads the current turn's
// token from the file the harness rewrites each turn.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { AGENT_TOOL_CALL_HEADER, AGENT_TOOL_HEADER } from "../../shared/agent-tool-headers.ts";
import { clientForTool, commsToken, type HarnessClient } from "./agents-client.ts";

describe("the comms token", () => {
  it("is the launch token without a token file", () => {
    expect(commsToken({ SAGAX_COMMS_TOKEN: "launch" })()).toBe("launch");
  });

  it("is read fresh from the token file on every request, the launch token as a fallback", () => {
    const file = join(mkdtempSync(join(tmpdir(), "omb-comms-")), "t.token");
    const token = commsToken({ SAGAX_COMMS_TOKEN: "launch", SAGAX_COMMS_TOKEN_FILE: file });
    expect(token()).toBe("launch");
    writeFileSync(file, "turn-two\n");
    expect(token()).toBe("turn-two");
    writeFileSync(file, "turn-three");
    expect(token()).toBe("turn-three");
  });
});

describe("the client for one call of a tool", () => {
  it("names the tool and one id of the call on every request, and keeps what the request already carried", async () => {
    const seen: Array<{ path: string; headers: Record<string, string>; method?: string }> = [];
    const note = (path: string, init?: RequestInit) => { seen.push({ path, headers: Object.fromEntries(new Headers(init?.headers)), ...(init?.method ? { method: init.method } : {}) }); };
    const base: HarnessClient = {
      api: async (path, init) => { note(path, init); return {}; },
      apiResponse: async (path, init) => { note(path, init); return { ok: true, status: 200, body: {} }; },
    };
    const first = clientForTool(base, "delegate_bot");
    await first.api("/api/internal/peers");
    await first.apiResponse("/api/internal/delegate", { method: "POST", headers: { "content-type": "application/json" } });
    expect(seen.map((request) => request.headers[AGENT_TOOL_HEADER])).toEqual(["delegate_bot", "delegate_bot"]);
    // a tool that reaches several routes is one operation: the same id on each
    const ids = seen.map((request) => request.headers[AGENT_TOOL_CALL_HEADER]);
    expect(ids[0]).toBeTruthy();
    expect(ids[1]).toBe(ids[0]);
    expect(seen[1]).toMatchObject({ method: "POST", headers: { "content-type": "application/json" } });
    // another call of the same tool is another operation
    await clientForTool(base, "delegate_bot").api("/api/internal/peers");
    expect(seen[2]!.headers[AGENT_TOOL_CALL_HEADER]).not.toBe(ids[0]);
  });
});
