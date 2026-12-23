// Shell and file tools name one of the person's computers and run there.
// The computer this turn works on stays idle, and so does anyone else's.
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

import { shellFileDesktopId, turnComputersOf } from "../computer/device-choice.ts";
import { DESKTOP_DEVICE_OFFLINE, DesktopBridges, type DesktopBridgeOperation, type DesktopBridgeRegistration } from "./desktop-bridge.ts";
import { handleDesktopBridgeMcp } from "./desktop-bridge-tools.ts";

const ADA = "pr_11111111-1111-4111-8111-111111111111";
const BOB = "pr_22222222-2222-4222-8222-222222222222";
const secret = "c".repeat(64);
const registration = (name: string, platform: DesktopBridgeRegistration["platform"] = "darwin"): DesktopBridgeRegistration => ({
  id: randomUUID(), name, platform, attachmentsDir: "/var/folders/x/T/Sagax/attachments",
  capabilities: { shell: true, files: true, fetch: true, browser: true, computer: false, localVm: true },
});

function setup() {
  let at = 1_000_000;
  const bridges = new DesktopBridges((session) => (session.startsWith("ada") ? ADA : session.startsWith("bob") ? BOB : null), () => at);
  const mac = registration("Work MacBook");
  const mini = registration("Mac mini");
  bridges.register(mac, "ada-1", secret);
  at += 10;
  bridges.register(mini, "ada-2", secret);
  bridges.register(registration("Bob PC", "win32"), "bob-1", secret);
  const namedDesktop = (name: string) => shellFileDesktopId(
    turnComputersOf(bridges.devices(ADA)),
    (key) => bridges.deviceIdFor(ADA, key),
    name,
  );
  return { bridges, mac, mini, namedDesktop };
}

type ToolAnswer = { content: Array<{ type: string; text?: string }>; isError?: boolean };

describe("shell and file tools on a named computer", () => {
  it("lists computer on shell, file and screen tools", async () => {
    const listed = await handleDesktopBridgeMcp("tools/list", {}, async () => null) as {
      tools: Array<{ name: string; inputSchema: { properties: Record<string, unknown> } }>;
    };
    for (const name of ["run_command", "read_file", "write_file", "list_files", "search_files", "computer_use", "computer_list_tools"]) {
      expect(listed.tools.find((tool) => tool.name === name)?.inputSchema.properties.computer).toBeTruthy();
    }
    for (const name of ["fetch_url", "browse", "local_vm"]) {
      expect(listed.tools.find((tool) => tool.name === name)?.inputSchema.properties.computer).toBeUndefined();
    }
  });

  it("runs a command and reads a file on the named computer while the turn works on the other", async () => {
    const { bridges, mac, mini, namedDesktop } = setup();
    // The mini connected last, so an unnamed call would land there. The turn works on the MacBook.
    expect(bridges.current(ADA)?.id).toBe(mini.id);
    const routed: Array<string | undefined> = [];
    const request = async (operation: DesktopBridgeOperation, desktopId?: string) => {
      routed.push(desktopId);
      const id = desktopId ?? bridges.deviceIdFor(ADA, "work macbook");
      return bridges.request(ADA, operation, () => true, undefined, id);
    };
    const calls: Array<[string, Record<string, unknown>, Record<string, unknown>]> = [
      ["run_command", { command: "hostname", computer: "Mac mini" }, { action: "run_command", command: "hostname", timeout_seconds: 120 }],
      ["read_file", { path: "~/notes.txt", computer: "mac mini" }, { action: "read_file", path: "~/notes.txt", encoding: "utf8" }],
      ["write_file", { path: "~/notes.txt", content: "from the mini", computer: "Mac mini" }, { action: "write_file", path: "~/notes.txt", content: "from the mini", encoding: "utf8" }],
      ["list_files", { path: "~/Desktop", computer: "Mac mini" }, { action: "list_files", path: "~/Desktop" }],
      ["search_files", { path: "~", pattern: "hello", computer: "Mac mini" }, { action: "search_files", path: "~", pattern: "hello" }],
    ];
    for (const [name, args, operation] of calls) {
      const pending = handleDesktopBridgeMcp("tools/call", { name, arguments: args }, request, { namedDesktop });
      expect(await bridges.poll(mac.id, "ada-1", secret, 10)).toBeNull();
      const job = await bridges.poll(mini.id, "ada-2", secret, 10);
      expect(job?.operation).toMatchObject(operation);
      expect(job?.operation).not.toHaveProperty("computer");
      bridges.complete(mini.id, "ada-2", secret, job!.id, { content: [{ type: "text", text: "mini" }] });
      await expect(pending).resolves.toMatchObject({ content: [{ type: "text", text: "mini" }] });
    }
    expect(routed.every((id) => id === mini.id)).toBe(true);
    expect(routed).toHaveLength(calls.length);
  });

  it("keeps an unnamed call on the computer the turn works on", async () => {
    const { bridges, mac, mini, namedDesktop } = setup();
    const routed: Array<string | undefined> = [];
    const request = async (operation: DesktopBridgeOperation, desktopId?: string) => {
      routed.push(desktopId);
      const id = desktopId ?? bridges.deviceIdFor(ADA, "work macbook");
      return bridges.request(ADA, operation, () => true, undefined, id);
    };
    const pending = handleDesktopBridgeMcp("tools/call", { name: "run_command", arguments: { command: "hostname" } }, request, { namedDesktop });
    expect(await bridges.poll(mini.id, "ada-2", secret, 10)).toBeNull();
    const job = await bridges.poll(mac.id, "ada-1", secret, 10);
    expect(job?.operation).toMatchObject({ action: "run_command", command: "hostname" });
    bridges.complete(mac.id, "ada-1", secret, job!.id, { content: [{ type: "text", text: "macbook" }] });
    await expect(pending).resolves.toMatchObject({ content: [{ type: "text", text: "macbook" }] });
    expect(routed).toEqual([undefined]);
  });

  it("sends nothing when the name is unknown, closed, or someone else's", async () => {
    const { bridges, mac, mini, namedDesktop } = setup();
    bridges.setAccess(ADA, "Mac mini", "never");
    const routed: string[] = [];
    const request = async (_operation: DesktopBridgeOperation, desktopId?: string) => {
      routed.push(desktopId ?? "turn");
      return { content: [{ type: "text", text: "ran" }] };
    };
    for (const computer of ["Nimbus", "Mac mini", "Bob PC", ""]) {
      const answer = await handleDesktopBridgeMcp("tools/call", {
        name: "run_command",
        arguments: { command: "hostname", ...(computer ? { computer } : { computer: "" }) },
      }, request, { namedDesktop }) as ToolAnswer;
      expect(answer.isError).toBe(true);
    }
    expect(routed).toEqual([]);
    expect(await bridges.poll(mac.id, "ada-1", secret, 10)).toBeNull();
    expect(await bridges.poll(mini.id, "ada-2", secret, 10)).toBeNull();
  });

  it("does not fall through to the turn's computer when naming is unwired", async () => {
    const routed: string[] = [];
    const request = async () => {
      routed.push("called");
      return { content: [{ type: "text", text: "ran" }] };
    };
    const answer = await handleDesktopBridgeMcp("tools/call", {
      name: "read_file",
      arguments: { path: "~/notes.txt", computer: "Mac mini" },
    }, request) as ToolAnswer;
    expect(answer.isError).toBe(true);
    expect(routed).toEqual([]);
  });

  it("names an offline computer and runs nothing on the one that is awake", async () => {
    const { bridges, mac, namedDesktop } = setup();
    bridges.closeSession("ada-2");
    const routed: Array<string | undefined> = [];
    const request = async (operation: DesktopBridgeOperation, desktopId?: string) => {
      routed.push(desktopId);
      return bridges.request(ADA, operation, () => true, undefined, desktopId);
    };
    const answer = await handleDesktopBridgeMcp("tools/call", {
      name: "run_command",
      arguments: { command: "hostname", computer: "Mac mini" },
    }, request, { namedDesktop }) as ToolAnswer;
    expect(routed).toEqual([DESKTOP_DEVICE_OFFLINE]);
    expect(answer.isError).toBe(true);
    expect(answer.content[0]?.text).toMatch(/not connected/);
    expect(await bridges.poll(mac.id, "ada-1", secret, 10)).toBeNull();
    expect(bridges.status(ADA).find((device) => device.name === "Work MacBook")?.busy).toBe(false);
  });

  it("retries an older desktop on the same named computer", async () => {
    const ids: Array<string | undefined> = [];
    const request = async (_operation: DesktopBridgeOperation, desktopId?: string) => {
      ids.push(desktopId);
      if (ids.length === 1) return { content: [{ type: "text", text: "Invalid request" }], isError: true };
      return { content: [{ type: "text", text: "ran" }] };
    };
    const answer = await handleDesktopBridgeMcp("tools/call", {
      name: "run_command",
      arguments: { command: "hostname", computer: "Mac mini" },
    }, request, {
      namedDesktop: () => "desk-mini",
      commandVariables: () => ({ EXAMPLE_TOKEN: "value" }),
    }) as ToolAnswer;
    expect(ids).toEqual(["desk-mini", "desk-mini"]);
    expect(answer.isError).toBeUndefined();
    expect(answer.content.some((part) => part.text === "ran")).toBe(true);
  });
});
