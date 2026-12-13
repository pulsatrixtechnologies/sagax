import { afterEach, expect, it, vi } from "vitest";
import { createHarnessClient } from "./agents-client.ts";

afterEach(() => vi.unstubAllGlobals());
const client = createHarnessClient("https://demo.invalid", "");

it.each(["", "{", "null", "[]", "true", '"text"'])("rejects malformed success %j but preserves refusal status", async text => {
  vi.stubGlobal("fetch", async () => new Response(text));
  await expect(client.api("/action")).rejects.toThrow("HTTP 200");
  vi.stubGlobal("fetch", async () => new Response(text, { status: 409 }));
  await expect(client.apiResponse("/action")).resolves.toEqual({ ok: false, status: 409, body: {} });
});

it("preserves structured responses", async () => {
  vi.stubGlobal("fetch", async () => Response.json({ saved: true }));
  await expect(client.api("/action")).resolves.toEqual({ saved: true });
  vi.stubGlobal("fetch", async () => Response.json({ error: "busy" }, { status: 409 }));
  await expect(client.api("/action")).rejects.toThrow("busy");
});
