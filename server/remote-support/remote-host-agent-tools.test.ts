import { describe, expect, it } from "vitest";
import { hostCodeCall } from "./remote-host-agent-tools.ts";

describe("remote_support_host_code from a bot (#2714)", () => {
  // [M-20261215-018] The paste lines are Perspicax's: hostCodeCall passes
  // them through whole and never builds a line of its own.
  it("fills org and scope, and answers the server's install lines per OS", async () => {
    const sent: Array<[string, Record<string, unknown>]> = [];
    const out = await hostCodeCall({
      args: {},
      local: { dir: "/tmp/x", technicianName: "Ana Tech", orgName: "Org Name" },
      defaultOrg: "org-1",
      post: async (tool, args) => {
        sent.push([tool, args]);
        return { status: 200, body: { text: JSON.stringify({ code: "ABCD-1234", enroll_url: "https://px.example/tc/ABCD-1234/enroll", org: "org-1", scope: "full-control", expires_at: "2026-11-08T01:00:00Z", install_commands: { unix: "curl -fsSL 'https://px.example/tc/ABCD-1234/sh' | sudo sh", windows: "irm 'https://px.example/tc/ABCD-1234/win' | iex" } }) } };
      },
    });
    expect(sent).toEqual([["remote_support_host_code", { org: "org-1", scope: "full-control" }]]);
    expect(out.isError).toBeUndefined();
    const answer = JSON.parse(out.text);
    expect(answer.code).toBe("ABCD-1234");
    expect(answer.install_commands.macos).toBe("curl -fsSL 'https://px.example/tc/ABCD-1234/sh' | sudo sh");
    expect(answer.install_commands.linux).toBe(answer.install_commands.macos);
    expect(answer.install_commands.windows).toBe("irm 'https://px.example/tc/ABCD-1234/win' | iex");
    expect(answer.next).toContain("remote_support_hosts");
    expect(answer.host_package).toContain("sagax-remote-access#7");
  });

  it("keeps a shell-only scope and reports a refusal as is", async () => {
    const out = await hostCodeCall({
      args: { scope: "shell-only" },
      post: async (_tool, args) => {
        expect(args).toEqual({ org: "Sagax", scope: "shell-only" });
        return { status: 429, body: { error: "rate_limited: 10 codes an hour" } };
      },
    });
    expect(out).toEqual({ text: "rate_limited: 10 codes an hour", isError: true });
  });

  it("answers null for a system the server holds no build for", async () => {
    const out = await hostCodeCall({
      args: {},
      post: async () => ({ status: 200, body: { text: JSON.stringify({ code: "ABCD-1234", org: "org-1", scope: "full-control", install_commands: { unix: null, windows: "irm 'https://px.example/tc/ABCD-1234/win' | iex" } }) } }),
    });
    const answer = JSON.parse(out.text);
    expect(answer.install_commands.macos).toBeNull();
    expect(answer.install_commands.linux).toBeNull();
    expect(answer.install_commands.windows).toBe("irm 'https://px.example/tc/ABCD-1234/win' | iex");
  });
});
