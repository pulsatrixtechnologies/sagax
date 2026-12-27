import { describe, expect, it } from "vitest";
import type { RequestAuth } from "../auth/request-auth.ts";
import { perBotLocalVmTarget, SHARED_LOCAL_VM_TARGET } from "../computer/container-computer.ts";
import { localVmMemberView, perBotLocalVmScreenAllows } from "./desktop-viewer-targets.ts";

const member = { kind: "session", scopes: ["client"] } as unknown as RequestAuth;
const admin = { kind: "session", scopes: ["admin", "client"] } as unknown as RequestAuth;
const bots = [{ id: "ada" }, { id: "other" }];
const owns = (auth: RequestAuth, bot: { id: string }) => auth === member && bot.id === "ada";

describe("per-bot Local VM screen", () => {
  it("lets the owner open it in per-bot mode and keeps shared seats for an administrator", () => {
    const allows = perBotLocalVmScreenAllows(perBotLocalVmTarget("ada"), () => "per-bot", bots, owns);
    expect(allows?.(member)).toBe(true);
    expect(allows?.(admin)).toBe(true);
    expect(allows?.({ kind: "session", scopes: ["client"] } as unknown as RequestAuth)).toBe(false);
    expect(perBotLocalVmScreenAllows(perBotLocalVmTarget("ada"), () => "shared", bots, owns)?.(member)).toBe(false);
    expect(perBotLocalVmScreenAllows(SHARED_LOCAL_VM_TARGET, () => "per-bot", bots, owns)).toBeUndefined();
  });

  it("hides host paths and setup commands from a member", () => {
    const full = {
      ready: true,
      viewer_url: "/desktop-viewer#target=local/bot-abc",
      workspace_path: "/var/bot/home",
      workspace_guest_path: "/home/desktop",
      shared_folder_retry: { folder: "/var/bot/home/plans", change: "remove" },
      viewer_port: 6080,
      container_name: "vm-ada",
      commands: { run: "podman run /var/bot/home" },
      problem: "chown /var/bot/home",
    };
    expect(localVmMemberView(full, member)).toEqual({
      ready: true,
      viewer_url: "/desktop-viewer#target=local/bot-abc",
      problem: "The Local VM is not ready",
    });
    expect(localVmMemberView(full, admin)).toBe(full);
  });
});
