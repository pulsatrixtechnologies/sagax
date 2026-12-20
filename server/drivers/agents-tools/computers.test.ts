// host_computer exec answers for the bot (#3393): only a real run reads as
// "exit code N"; an answer without an exit code is an error saying the
// command did not run, and the label always names a host.
import { describe, expect, it } from "vitest";

import { callComputersTool, hostExecResult, remoteStatsLine } from "./computers.ts";
import type { ToolCallContext } from "../agents-call-types.ts";

function contextAnswering(body: Record<string, unknown>, status = 200): ToolCallContext {
  const apiResponse = async () => ({ ok: status < 400, status, body });
  return { client: { api: async () => body, apiResponse } } as unknown as ToolCallContext;
}

describe("host_computer exec answer", () => {
  it("a real run names the host and its OS", () => {
    const out = hostExecResult(JSON.stringify({ where: "Studio-Server", os: "Linux", exitCode: 0, timedOut: false, stdout: "ok\n", stderr: "" }), "Studio-Server", false);
    expect(out.isError).toBeUndefined();
    expect(out.text.split("\n")[0]).toBe("Studio-Server (Linux): exit code 0");
  });

  it("an answer without an exit code is an error, never exit code 0", async () => {
    for (const text of ["{}", "0", "[]"]) {
      const out = await callComputersTool("host_computer", { action: "exec", command: "uname -a", host: "Studio-Server" }, contextAnswering({ text }));
      expect(out?.isError).toBe(true);
      expect(out?.text).toMatch(/^The command did not run on Studio-Server: /);
      expect(out?.text).not.toMatch(/exit code 0|\(no output\)|\(\)/);
    }
  });

  it("an empty answer is an error naming the host asked for", async () => {
    const out = await callComputersTool("host_computer", { action: "exec", command: "ls", host: "Studio-Server" }, contextAnswering({}));
    expect(out?.isError).toBe(true);
    expect(out?.text).toMatch(/^The command did not run on Studio-Server: /);
  });

  it("a refusal sentence stays the bot's reason", async () => {
    const out = await callComputersTool("host_computer", { action: "exec", command: "ls", host: "Studio-Server" }, contextAnswering({ text: "Studio-Server is offline. It works again once it is back online.", isError: true }));
    expect(out).toEqual({ text: "Studio-Server is offline. It works again once it is back online.", isError: true });
  });

  it("a run without a host name in the answer is labelled with the host asked for", () => {
    const out = hostExecResult(JSON.stringify({ exitCode: 2, timedOut: false, stdout: "", stderr: "no such file" }), "Studio-Server", false);
    expect(out.isError).toBe(true);
    expect(out.text.split("\n")[0]).toBe("Studio-Server: exit code 2");
  });
});

describe("copy_between_computers refusal", () => {
  it("keeps the report of what was copied and what was not", async () => {
    const body = {
      error: "Writing b.txt on the computer was refused",
      copied: [{ path: "a.txt", bytes: 1, sha256: "ab" }],
      pending: ["b.txt"],
    };
    const context = { ...contextAnswering(body, 409), sharedComputers: true } as ToolCallContext;
    const out = await callComputersTool("copy_between_computers", {
      from: { computer_id: "a", folder_id: "b", path: "a.txt" },
      to: { computer_id: "c", folder_id: "d", path: "b.txt" },
    }, context);
    expect(out?.isError).toBe(true);
    expect(out?.text).toContain("a.txt");
    expect(out?.text).toContain("b.txt");
  });
});

describe("publish answer screen statistics line", () => {
  it("says the six numbers once the screen streamed, and nothing before", () => {
    expect(remoteStatsLine(undefined)).toBe("");
    expect(remoteStatsLine({ frames: 0, bytes: 0, fps: 0, drops: 0, consents: 0, durationMs: 0 })).toBe("");
    const line = remoteStatsLine({ frames: 720, bytes: 73400320, fps: 6, drops: 3, consents: 1, durationMs: 120_000 });
    expect(line).toContain("720 frames sent");
    expect(line).toContain("70 MB over 120 s");
    expect(line).toContain("6 fps");
    expect(line).toContain("3 dropped frames");
    expect(line).toContain("1 consents");
  });
});
