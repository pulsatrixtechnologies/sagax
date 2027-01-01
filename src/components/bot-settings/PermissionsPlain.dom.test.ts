// @vitest-environment happy-dom
// The bot's profile page (#2313), Model & tools > Permissions under the plain
// surface: the approval level is the page's segmented control, the applied
// level line is a subtitle with a plain pill, the rules list sits in its own
// labelled card, the recipients are filled chips over a filled field, and the
// extra teams fold has no rule above it. Nothing is bordered, underlined or a
// primary pill; every label and control is still there.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { legacyRuleId } from "../../../server/routes/owner-approvals";
import { mcpAllowKey } from "../../../shared/approval-describe";
import { myChromeAllowKey } from "../../../server/browser/my-chrome/pilot";
import type { Bot } from "@/state/store";
import { PERSON_AVATAR_EVENT } from "@/lib/person-avatars";
import { loadPerspicaxOrg } from "@/lib/perspicax-org";
import { setLocale } from "@/lib/i18n";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fixture = vi.hoisted(() => ({ api: vi.fn(), dispatch: vi.fn() }));
vi.mock("@/state/store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/state/store")>();
  return {
    ...actual,
    api: (...args: unknown[]) => fixture.api(...args),
    useStore: () => ({ state: { ...actual.initialState, bots: [] }, dispatch: fixture.dispatch }),
  };
});
vi.mock("@/lib/org-approval-policy", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/org-approval-policy")>(),
  useOrgApprovalPolicy: () => ({ alwaysAllow: true }),
}));
vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => false, setAdvancedMode: () => {} }));

const { SettingsSurfaceProvider } = await import("../SettingsPrimitives");
const { ApprovalModeSelector } = await import("../ApprovalModeSelector");
const { AppliedLevelNote } = await import("./AppliedLevelNote");
const { AllowedRecipientsRow } = await import("./AllowedRecipientsRow");
const { OwnerPermissionsCard } = await import("./OwnerPermissionsCard");
const { ManagedTeamsSettings } = await import("./ManagedTeamsSettings");

const BORDER = /\bborder(-\[|-border|-hairline|-accent)/;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  setLocale("en");
  fixture.api.mockReset();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

async function renderPlain(child: ReactNode) {
  await act(async () => { root.render(createElement(SettingsSurfaceProvider, { surface: "plain", children: child })); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  // HelpTip popovers keep their own outline (a floating surface, not a card).
  for (const popover of host.querySelectorAll(".popover-surface")) popover.remove();
  return host;
}
function expectReferenceLook(node: HTMLElement) {
  for (const element of node.querySelectorAll("*")) {
    const classes = element.getAttribute("class") ?? "";
    expect(classes, element.outerHTML.slice(0, 160)).not.toMatch(BORDER);
    expect(classes).not.toContain("underline");
    expect(classes).not.toContain("ui-button-primary");
  }
}

const bot = (over: Partial<Bot> = {}) => ({ id: "bot-1", name: "Scout", messages: [], ...over } as unknown as Bot);

describe("Permissions on the profile page (plain surface)", () => {
  it("draws the simple approval level as the page's segmented control", async () => {
    const node = await renderPlain(createElement(ApprovalModeSelector, { providerName: "Codex", driverKind: "codex", approvalMode: "ask", onSelect: vi.fn(), wide: true }));
    const group = node.querySelector('[role="group"]');
    expect(group?.getAttribute("class")).toContain("bg-control");
    expect(node.querySelector('[data-approval-choice="ask"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(node.querySelector('[data-approval-choice-hint="ask"]')).not.toBeNull();
    expectReferenceLook(node);
  });

  it("says the applied level as a subtitle with a plain pill", async () => {
    const node = await renderPlain(createElement(AppliedLevelNote, { setting: "full", applied: { mode: "ask", reason: "consent" }, onConfirmFull: vi.fn() }));
    expect(node.querySelector('[data-approval-applied="ask"]')).not.toBeNull();
    expect(node.textContent).toContain("Confirm Full access");
    expectReferenceLook(node);
  });

  it("lists the rules in their own labelled card, with edit and remove", async () => {
    fixture.api.mockResolvedValue({ rules: [
      { id: "r1", botId: "bot-1", tool: "mail_send", scope: {}, behavior: "deny", description: "Never send mail to clients" },
      { id: "r2", botId: null, tool: "files_read", scope: {}, behavior: "allow", description: "Read shared files" },
    ] });
    const node = await renderPlain(createElement(OwnerPermissionsCard, { bot: { id: "bot-1", name: "Scout" }, leading: createElement("div", null, "Approval level") }));
    expect(node.querySelector('[data-settings-group="approvals"]')?.textContent).toContain("Approvals");
    expect(node.querySelector('[data-settings-group="ownerRules"]')?.textContent).toContain("Rules");
    expect(node.querySelector('[data-owner-rules="2"]')).not.toBeNull();
    expect(node.textContent).toContain("Never send mail to clients");
    expect(node.textContent).toContain("Read shared files");
    expect(node.querySelectorAll('[aria-label="Edit rule"], [aria-label="Remove rule"]').length).toBeGreaterThan(0);
    expectReferenceLook(node);
  });

  it("shows the original grant in the active list even when the server strips the MCP prefix", async () => {
    const entries = [mcpAllowKey("mcp__notes__read_notes")!, myChromeAllowKey("payment", "https://example.org")!, "future:clé"];
    fixture.api.mockResolvedValue({ rules: entries.map(key => ({
      id: legacyRuleId("bot-1", key),
      legacy: true, botId: "bot-1", tool: key.replace(/^mcp:/, ""), scope: {}, behavior: "allow", description: "Old label",
    })) });
    const node = await renderPlain(createElement(OwnerPermissionsCard, { bot: bot() }));
    expect(node.textContent).not.toContain("Old label");
    expect(node.textContent).toContain("any inputs");
    expect(node.textContent).toContain("transfers");
    expect(node.textContent).toContain("Unknown permission");
    expect(Array.from(node.querySelectorAll("details code"), el => el.textContent).sort()).toEqual(entries.sort());
    expectReferenceLook(node);
  });

  it("offers removal but no edit for a legacy person grant", async () => {
    const key = "message_person:pr_demo";
    fixture.api.mockResolvedValue({ rules: [{ id: legacyRuleId("bot-1", key), legacy: true,
      botId: "bot-1", tool: key, scope: {}, behavior: "allow", description: "Old label" }] });
    const node = await renderPlain(createElement(OwnerPermissionsCard, { bot: bot() }));
    expect(node.querySelector('[aria-label="Edit rule"]')).toBeNull();
    expect(node.querySelector('[aria-label="Delete rule"]')).not.toBeNull();
  });

  it("keeps names unavailable during loading, failure and empty results, then resolves them", async () => {
    const principalId = "pr_12345678-1234-4567-890a-000000000000";
    const key = "message_person:" + principalId;
    let rejectDirectory!: () => void;
    let directory = new Promise<unknown>((_, reject) => { rejectDirectory = () => reject(new Error("Forbidden")); });
    fixture.api.mockImplementation(async path => {
      if (path === "/api/org") return { org: { identity: { kind: "perspicax" } } };
      if (path === "/api/org/directory") return directory;
      return { rules: [{ id: legacyRuleId("bot-1", key), legacy: true, botId: "bot-1",
        tool: key, scope: {}, behavior: "allow", description: "Old label" }] };
    });
    await loadPerspicaxOrg(true);
    const reload = () => window.dispatchEvent(new Event(PERSON_AVATAR_EVENT));
    const node = await renderPlain(createElement(OwnerPermissionsCard, { bot: bot() }));
    await act(async () => { reload(); });
    expect(node.textContent).toContain("Name unavailable (12345678)");
    await act(async () => { rejectDirectory(); });
    expect(node.textContent).toContain("Name unavailable (12345678)");
    directory = Promise.resolve({ people: [] });
    await act(async () => { reload(); });
    expect(node.textContent).toContain("Name unavailable (12345678)");
    directory = Promise.resolve({ people: [{ principalId, name: "Ada", login: "ada" }] });
    await act(async () => { reload(); });
    expect(node.textContent).toContain("Ada");
    expect(node.textContent).not.toContain("Name unavailable");
  });

  it.each(["Edit", "Unchanged", "Delete"])("uses the displayed grant for %s", async action => {
    const key = mcpAllowKey("mcp__notes__read_notes")!;
    fixture.api.mockResolvedValue({ rules: [{
      id: legacyRuleId("bot-1", key),
      legacy: true, botId: "bot-1", tool: key.slice(4), scope: {}, behavior: "allow", description: "Old label",
    }] });
    const node = await renderPlain(createElement(OwnerPermissionsCard, { bot: bot() }));
    const label = node.querySelector('[data-ui-movable="description"]')!.textContent!;
    await act(async () => node.querySelector<HTMLButtonElement>(`[aria-label="${action === "Delete" ? "Delete" : "Edit"} rule"]`)!.click());
    if (action !== "Delete") {
      const field = node.querySelector("textarea")!;
      expect(field.value).toBe("");
      expect(field.placeholder).toBe(label.replace(/\p{Bidi_Control}/gu, ""));
      if (action === "Edit") {
        await act(async () => {
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, field.value + "ok");
          field.dispatchEvent(new Event("input", { bubbles: true }));
        });
      }
      const save = Array.from(node.querySelectorAll("button")).find(button => button.textContent === "Save")!;
      await act(async () => save.click());
      const patch = fixture.api.mock.calls.find(([, init]) => init?.method === "PATCH");
      if (action === "Unchanged") expect(patch).toBeUndefined();
      else expect(JSON.parse(patch![1].body)).toEqual({ description: "ok", behavior: "allow", botId: "bot-1" });
    } else expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(label);
  });

  it("shows the recipients as filled chips over a filled field", async () => {
    const node = await renderPlain(createElement(AllowedRecipientsRow, { bot: bot({ allowedRecipients: ["ada@example.test"] }) }));
    expect(node.textContent).toContain("ada@example.test");
    expect(node.querySelector("input")?.getAttribute("class")).toContain("bg-inset");
    expectReferenceLook(node);
  });

  it("folds the extra teams with no rule above", async () => {
    const node = await renderPlain(createElement(ManagedTeamsSettings, { name: "Scout", ownTeam: "Ops", teams: ["Ops", "Sales"], allowed: [], onSave: vi.fn() }));
    expect(node.textContent).toContain("Additional teams");
    expectReferenceLook(node);
  });
});
