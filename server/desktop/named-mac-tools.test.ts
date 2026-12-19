// mac_app, the screen and the Apple apps run on the Mac the turn named.
// Travel connected last, so it is the desktop an unnamed call would get.
// Studio is the named computer. A fake bridge only: nothing reaches a Mac.
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";

import { DesktopBridges, type DesktopBridgeOperation, type DesktopBridgeRegistration } from "./desktop-bridge.ts";
import { approvedMacAppDesktopId, callNamedMac, namedMacAppOff, type NamedMacKind } from "./named-mac-tools.ts";
import { handleMessagesMcp, type MessagesMcpDeps } from "../imessage/imessage-mcp.ts";
import { resetImessageSends, type PendingImessage } from "../imessage/imessage-cards.ts";

const ADA = "ada@example.com";
const secret = "d".repeat(64);
const STUDIO_APPS = ["messages", "calendar", "contacts", "reminders", "notes", "photos", "music"];

const registration = (name: string): DesktopBridgeRegistration => ({
  id: randomUUID(),
  name,
  platform: "darwin",
  attachmentsDir: "/var/folders/x/T/Sagax/attachments",
  capabilities: { shell: true, files: true, fetch: true, browser: true, computer: true, localVm: false, macApps: true },
});

function pair() {
  let at = 1_000_000;
  const bridges = new DesktopBridges((session) => (session.startsWith("ada") ? ADA : null), () => at);
  const studio = registration("Studio");
  const travel = registration("Travel");
  bridges.register(studio, "ada-studio", secret);
  bridges.setMacApps(studio.id, "ada-studio", secret, STUDIO_APPS);
  at += 10;
  bridges.register(travel, "ada-travel", secret);
  bridges.setMacApps(travel.id, "ada-travel", secret, ["mail"]);
  return { bridges, studio, travel };
}

afterEach(() => { resetImessageSends(); });

const FAMILIES: Array<{ tool: string }> = [
  { tool: "mac_messages_list_chats" },
  { tool: "mac_calendar_list_calendars" },
  { tool: "mac_contacts_list_groups" },
  { tool: "mac_reminders_list_lists" },
  { tool: "mac_notes_list_folders" },
  { tool: "mac_photos_list_albums" },
  { tool: "mac_music_now_playing" },
];

describe("a named Mac over a fake bridge", () => {
  it("drives mac_app, the screen and each Apple app to that Mac only", async () => {
    const { bridges, studio, travel } = pair();
    expect(bridges.current(ADA)?.id).toBe(travel.id);
    expect(bridges.macAppsOf(ADA, "studio").apps).toEqual(STUDIO_APPS);
    expect(bridges.macAppsOf(ADA, "studio").apps).not.toContain("mail");
    expect(bridges.macAppsOf(ADA).apps).toContain("mail");
    expect(bridges.macAppsOf(ADA, "Pocket").apps).toEqual([]);

    const calls: Array<{ kind: NamedMacKind; tool: string; action: string }> = [
      { kind: "mac_app", tool: "mac_notes_list_folders", action: "mac_app" },
      { kind: "screen", tool: "computer_list_tools", action: "computer_tools" },
      { kind: "screen", tool: "screenshot", action: "computer_call" },
      ...FAMILIES.map((row) => ({ kind: "macApps" as const, tool: row.tool, action: "mac_app" })),
    ];
    for (const call of calls) {
      const pending = callNamedMac(bridges, { person: ADA, computer: "Studio", kind: call.kind, tool: call.tool, args: {} });
      expect(await bridges.poll(travel.id, "ada-travel", secret, 15)).toBeNull();
      const job = await bridges.poll(studio.id, "ada-studio", secret, 15);
      expect(job?.operation.action).toBe(call.action);
      if (call.action === "mac_app" || call.action === "computer_call") expect(job?.operation.tool_name).toBe(call.tool);
      bridges.complete(studio.id, "ada-studio", secret, job!.id, { content: [{ type: "text", text: "ok" }] });
      await expect(pending).resolves.toEqual({ content: [{ type: "text", text: "ok" }] });
    }

    await expect(callNamedMac(bridges, { person: ADA, computer: "Studio", kind: "macApps", tool: "mac_mail_list_mailboxes", args: {} }))
      .rejects.toMatchObject({ code: "app_off" });
    expect(await bridges.poll(studio.id, "ada-studio", secret, 15)).toBeNull();
    expect(await bridges.poll(travel.id, "ada-travel", secret, 15)).toBeNull();
    expect(bridges.status(ADA).every((desktop) => desktop.busy === false)).toBe(true);
  });

  it("answers that the named Mac is offline and runs nothing on the other", async () => {
    const { bridges, travel } = pair();
    bridges.closeSession("ada-studio");
    await expect(callNamedMac(bridges, { person: ADA, computer: "Studio", kind: "screen", tool: "screenshot", args: {} }))
      .rejects.toMatchObject({ code: "not_connected" });
    await expect(callNamedMac(bridges, { person: ADA, computer: "Pocket", kind: "mac_app", tool: "mac_notes_list_folders", args: {} }))
      .rejects.toMatchObject({ code: "not_connected" });
    expect(await bridges.poll(travel.id, "ada-travel", secret, 15)).toBeNull();
    expect(bridges.status(ADA).find((desktop) => desktop.id === travel.id)?.busy).toBe(false);
  });

  it("lists only the named Mac's apps, and an allowed write stays on that desktop", async () => {
    const { bridges, studio, travel } = pair();
    const ofStudio = bridges.macAppsOf(ADA, "Studio");
    const cards: PendingImessage[] = [];
    const runs: string[] = [];
    const deps: MessagesMcpDeps = {
      host: { platform: "linux", identityKind: "perspicax" },
      useMessages: false,
      dbDir: null,
      botId: "bot",
      threadId: "thread",
      openCard: (pending) => { cards.push(pending); },
      macApps: {
        enabled: (app) => ofStudio.apps.includes(app),
        tools: () => ofStudio.tools,
        run: async (tool) => { runs.push(tool); return { content: [{ type: "text", text: "ran" }] }; },
        unasked: false,
        relay: { person: ADA, computer: "Studio" },
      },
    };
    const listed = await handleMessagesMcp({ method: "tools/list" }, deps) as { result: { tools: { name: string }[] } };
    const names = listed.result.tools.map((tool) => tool.name);
    expect(names).toContain("mac_notes_search");
    expect(names.some((name) => name.startsWith("mac_mail_"))).toBe(false);
    const refused = await handleMessagesMcp({ method: "tools/call", params: { name: "mac_mail_search", arguments: {} } }, deps) as { result: { isError?: boolean; content: { text: string }[] } };
    expect(refused.result.isError).toBe(true);
    expect(refused.result.content[0]!.text).toContain("off");
    expect(runs).toEqual([]);

    const asked = await handleMessagesMcp({ method: "tools/call", params: { name: "mac_messages_send", arguments: { to: "+15145550100", text: "hi" } } }, deps) as { result: { content: { text: string }[] } };
    expect(asked.result.content[0]!.text).toContain("approval card");
    const card = cards[0]!.macApp;
    expect(card.person).toBe(ADA);
    expect(card.computer).toBe("Studio");
    expect(namedMacAppOff(bridges, ADA, "Studio", "mac_mail_list_mailboxes")).toBe(true);
    expect(namedMacAppOff(bridges, ADA, "Studio", card.tool)).toBe(false);
    expect(approvedMacAppDesktopId(bridges, card)).toBe(studio.id);

    const operation = { action: "mac_app", tool_name: card.tool, arguments: card.args } as DesktopBridgeOperation;
    const pending = bridges.request(ADA, operation, () => true, undefined, approvedMacAppDesktopId(bridges, card));
    expect(await bridges.poll(travel.id, "ada-travel", secret, 15)).toBeNull();
    const job = await bridges.poll(studio.id, "ada-studio", secret, 15);
    expect(job?.operation).toMatchObject({ action: "mac_app", tool_name: "mac_messages_send" });
    bridges.complete(studio.id, "ada-studio", secret, job!.id, { content: [{ type: "text", text: "sent" }] });
    await expect(pending).resolves.toEqual({ content: [{ type: "text", text: "sent" }] });
  });
});
