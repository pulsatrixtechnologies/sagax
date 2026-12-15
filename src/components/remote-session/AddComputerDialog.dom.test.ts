// @vitest-environment happy-dom
// "+ Add computer" (#2723): a modal, OS then mode then the exact command;
// assisted mode hands the work to the main bot.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocale, t } from "@/lib/i18n";
import type { UnattendedHostRow } from "../../../shared/remote-unattended-host";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const calls = vi.hoisted(() => ({ issued: [] as unknown[], dispatched: [] as unknown[], bots: [] as unknown[], code: null as Record<string, unknown> | null }));
const fakeStore = () => ({
  state: { bots: [{ id: "b-helper", name: "Helper", hidden: false }, { id: "b-chief", name: "Ember", chiefOfStaff: true, hidden: false }], config: {} },
  dispatch: (action: unknown) => { calls.dispatched.push(action); },
});
vi.mock("@/state/store", () => ({ useStore: fakeStore, useStoreOptional: fakeStore }));
// [M-20261215-018] The stub is Perspicax's own answer shape: install_commands
// per system, null where the server holds no build for it.
const STUB = {
  code: "K7QM", enrollUrl: "https://px.example/tc/K7QM/enroll", org: "Acme", scope: "view-only", expiresAt: null,
  installCommands: { macos: "curl -fsSL 'https://px.example/tc/K7QM/sh' | sudo sh", linux: "curl -fsSL 'https://px.example/tc/K7QM/sh' | sudo sh", windows: "irm 'https://px.example/tc/K7QM/win' | iex" },
} as const;
vi.mock("./remote-hosts-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./remote-hosts-client")>()),
  createHostInstallCode: async (options: unknown) => {
    calls.issued.push(options);
    return calls.code ? (calls.code as unknown as typeof STUB) : STUB;
  },
  setRemoteHostBots: async (hostId: string, botIds: string[] | null) => { calls.bots.push([hostId, botIds]); return { bots: botIds }; },
}));
const { AddComputerDialog } = await import("./AddComputerDialog");

let root: Root;
let el: HTMLDivElement;
const onClose = vi.fn();
beforeEach(() => {
  setLocale("en"); calls.issued.length = 0; calls.dispatched.length = 0; calls.bots.length = 0; calls.code = null; onClose.mockReset();
  el = document.createElement("div"); document.body.append(el); root = createRoot(el);
});
afterEach(() => { act(() => root.unmount()); el.remove(); });
type Props = Parameters<typeof AddComputerDialog>[0];
const render = async (props: Partial<Props> = {}) => { await act(async () => { root.render(createElement(AddComputerDialog, { onClose, ...props })); }); };
const mount = () => render();
const click = async (selector: string) => { await act(async () => { document.querySelector<HTMLElement>(selector)!.click(); }); };

describe("AddComputerDialog", () => {
  it("asks for the OS first, with no device list and no drag", async () => {
    await mount();
    expect(document.querySelector('[data-add-computer="os"]')).not.toBeNull();
    expect([...document.querySelectorAll("[data-add-computer-os]")].map((b) => b.getAttribute("data-add-computer-os"))).toEqual(["macos", "windows", "linux"]);
    expect(document.querySelector("[data-my-devices]")).toBeNull();
    expect(document.body.textContent?.toLowerCase()).not.toContain("drag");
  });

  it("gives the exact Windows command after the unattended step", async () => {
    await mount();
    await click('[data-add-computer-os="windows"]');
    await click("[data-add-computer-next]");
    expect(document.querySelector('[data-add-computer="mode"]')).not.toBeNull();
    await act(async () => {
      const input = document.querySelector<HTMLInputElement>("[data-add-computer-consent]")!;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, "CW-12");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click("[data-add-computer-generate]");
    expect(calls.issued).toEqual([{ scope: "full-control", consentRef: "CW-12" }]);
    expect(document.querySelector('[data-add-computer="done"]')).not.toBeNull();
    const text = document.body.textContent ?? "";
    // [M-20261215-018] The server's line, whole: the PowerShell irm line,
    // never a bare sagax-remote-access.exe install line rebuilt by the client.
    expect(text).toContain("irm 'https://px.example/tc/K7QM/win' | iex");
    expect(text).not.toContain("sudo mac");
    expect(text).not.toContain("sagax-remote-access.exe install");
    expect(text).toContain("PowerShell");
  });

  // [M-20261215-018] Each OS shows the server's own line for it, and with no
  // install link in the answer there is no link: /assist is a session page,
  // never linked for an install code, and the machine enroll address is never
  // turned into a page.
  it("shows the server's line for each system and shows no link without one", async () => {
    for (const [os, line] of [["macos", STUB.installCommands.macos], ["linux", STUB.installCommands.linux], ["windows", STUB.installCommands.windows]] as const) {
      await mount();
      await click(`[data-add-computer-os="${os}"]`);
      await click("[data-add-computer-next]");
      await click("[data-add-computer-generate]");
      const shown = document.querySelector('code[data-unattended-value="command"]')?.textContent;
      expect(shown).toBe(line);
      expect(document.body.textContent).not.toContain("sagax-remote-access.exe install");
      expect(document.querySelector("[data-add-computer-open-link]")).toBeNull();
      await click("[data-add-computer-back]");
      await click("[data-add-computer-back]");
    }
  });

  // [M-20261215-018] A link is shown only as the server sent it, whole:
  // never built from the enroll address (the origin is never written twice),
  // and an address Sagax does not recognise gets no link at all.
  it("links only a recognized install page, never a doubled origin", async () => {
    const stub = (enrollUrl: string, page: string | null) => {
      calls.code = { ...STUB, enrollUrl, installPageUrl: page };
    };
    const toDone = async () => {
      await click('[data-add-computer-os="macos"]');
      await click("[data-add-computer-next]");
      await click("[data-add-computer-generate]");
    };
    const href = () => document.querySelector<HTMLElement>("[data-add-computer-open-link]")?.getAttribute("href");
    // A recognized install page, sent whole, is linked as is.
    await stub("https://px.example/tc/K7QM/enroll", "https://px.example/install/K7QM");
    await mount(); await toDone();
    expect(href()).toBe("https://px.example/install/K7QM");
    // No link named, the enroll address is never turned into one: no link.
    await click("[data-add-computer-back]"); await click("[data-add-computer-back]");
    await stub("https://px.example/tc/K7QM/enroll", null);
    await mount(); await toDone();
    expect(document.querySelector("[data-add-computer-open-link]")).toBeNull();
    // The enroll address is also not relinked when the server repeats it.
    await click("[data-add-computer-back]"); await click("[data-add-computer-back]");
    await stub("https://px.example/tc/K7QM/enroll", "https://px.example/tc/K7QM/enroll");
    await mount(); await toDone();
    expect(document.querySelector("[data-add-computer-open-link]")).toBeNull();
  });

  // A system the server holds no build for names no command, and the dialog
  // never falls back to a line of its own.
  it("says the server has no line for a system it cannot install, and never rebuilds one", async () => {
    vi.spyOn(await import("./remote-hosts-client"), "createHostInstallCode").mockResolvedValue({
      ...STUB, installCommands: { macos: STUB.installCommands.macos, linux: STUB.installCommands.linux, windows: null },
    } as unknown as Awaited<ReturnType<typeof import("./remote-hosts-client").createHostInstallCode>>);
    await mount();
    await click('[data-add-computer-os="windows"]');
    await click("[data-add-computer-next]");
    await click("[data-add-computer-generate]");
    const text = document.body.textContent ?? "";
    expect(text).toContain("no install line for Windows");
    expect(text).not.toContain("irm ");
    expect(document.querySelector('code[data-unattended-value="command"]')).toBeNull();
    expect(text).not.toContain("sagax-remote-access.exe install");
  });

  it("hands assisted mode to the main bot", async () => {
    await mount();
    await click('[data-add-computer-os="linux"]');
    await click("[data-add-computer-next]");
    await click('[data-add-computer-mode="assisted"]');
    expect(document.querySelector("[data-add-computer-ask]")?.textContent).toBe("Ask Ember");
    await click("[data-add-computer-ask]");
    expect(calls.dispatched[0]).toMatchObject({ type: "send", botId: "b-chief" });
    expect((calls.dispatched[0] as { text: string }).text).toContain("Linux");
    expect(calls.dispatched[1]).toEqual({ type: "select", id: "b-chief" });
    expect(onClose).toHaveBeenCalled();
    expect(calls.issued).toHaveLength(0);
  });

  // #2956: a real stepper, the command on one line, Copy inside the block.
  it("shows three steps and never cuts the command in the middle of a word", async () => {
    const written: string[] = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { written.push(text); } } });
    await mount();
    const steps = () => [...document.querySelectorAll("[data-add-computer-step]")].map((li) => li.getAttribute("data-step-state"));
    expect(document.querySelector("[data-add-computer-steps]")).not.toBeNull();
    expect(steps()).toEqual(["current", "todo", "todo"]);
    await click('[data-add-computer-os="macos"]');
    await click("[data-add-computer-next]");
    expect(steps()).toEqual(["done", "current", "todo"]);
    await click("[data-add-computer-generate]");
    expect(steps()).toEqual(["done", "done", "current"]);

    const command = document.querySelector<HTMLElement>('code[data-unattended-value="command"]')!;
    // [M-20261215-018] The value is the server's own line now, not a stub
    // line rebuilt by the client; the scroll/Copy assertions stay as written.
    expect(command.textContent).toBe(STUB.installCommands.macos);
    expect(command.className).toContain("whitespace-nowrap");
    expect(command.className).toContain("overflow-x-auto");
    expect(command.className).not.toContain("break-all");
    expect(command.className).not.toContain("break-words");
    // the Copy button lives inside the same block as its value
    const block = command.closest("[data-copy-block]")!;
    const copy = block.querySelector<HTMLButtonElement>('[data-unattended-copy="command"]')!;
    expect(copy).not.toBeNull();
    await click('[data-unattended-copy="command"]');
    expect(written).toEqual([STUB.installCommands.macos]);
    expect(copy.getAttribute("title")).toBe(t("addComputer.copied"));
    await click('[data-unattended-copy="code"]');
    expect(written).toEqual([STUB.installCommands.macos, "K7QM"]);
    expect(document.querySelector('code[data-unattended-value="code"]')?.textContent).toBe("K7QM");
    expect(document.querySelector("[data-add-computer-done]")).not.toBeNull();
  });

  // #2957: the bots allowed on the new computer, chosen before the code is made.
  it("waits for the computer, then says Connected and applies the bots chosen", async () => {
    const onIssued = vi.fn();
    await render({ hosts: [], onIssued });
    await click('[data-add-computer-os="linux"]');
    await click("[data-add-computer-next]");
    expect(document.querySelector("[data-add-computer-bots]")?.getAttribute("data-add-computer-bots")).toBe("all");
    // #3134: "All bots" hides the list; unchecking it opens it with every bot picked.
    expect(document.querySelector("[data-host-bot]")).toBeNull();
    await click("[data-host-bots-all]");
    expect([...document.querySelectorAll<HTMLInputElement>("[data-host-bot]")].map((input) => [input.getAttribute("data-host-bot"), input.checked])).toEqual([["b-helper", true], ["b-chief", true]]);
    await click('[data-host-bot="b-chief"]');
    expect(document.querySelector("[data-add-computer-bots]")?.getAttribute("data-add-computer-bots")).toBe("b-helper");
    // The stepper stays under the title and the footer under a hairline, out of the scrolling body.
    const body = document.querySelector("[data-dialog-body]")!;
    expect(body.querySelector("[data-add-computer-steps]")).toBeNull();
    expect(document.querySelector("[data-add-computer-steps]")).not.toBeNull();
    expect(document.querySelector("[data-dialog-footer]")?.className).toContain("border-t");
    await click("[data-add-computer-generate]");
    expect(onIssued).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-add-computer-state="waiting"]')).not.toBeNull();
    expect(document.querySelector('[data-add-computer-state="connected"]')).toBeNull();
    expect(document.body.textContent).toContain("1 bot");

    const fresh: UnattendedHostRow = {
      hostId: `h_${"ab".repeat(16)}`, hostname: "MBP-JULIE", org: "Acme", scope: "view-only", installedBy: null,
      enrolledAt: "2026-11-08T18:00:00.000Z", expiresAt: "2027-11-08T18:00:00.000Z", lastSeenAt: null, revokedAt: null, state: "enrolled", os: "linux",
    };
    await render({ hosts: [fresh], onIssued });
    expect(document.querySelector('[data-add-computer-state="connected"]')).not.toBeNull();
    expect(document.querySelector("[data-add-computer-connected]")).not.toBeNull();
    expect(document.body.textContent).toContain("MBP-JULIE");
    expect(calls.bots).toEqual([[fresh.hostId, ["b-helper"]]]);
  });

  // Each list read is one short Perspicax MCP session (remote_support_hosts):
  // the wait asks every 5 s while the window is visible, never while it is
  // hidden, and once at once when it shows again.
  it("asks for the list only while the window is visible, and at once when it shows again", async () => {
    let visibility: DocumentVisibilityState = "visible";
    const show = async (next: DocumentVisibilityState) => {
      visibility = next;
      await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    };
    const wait = async (ms: number) => { await act(async () => { vi.advanceTimersByTime(ms); }); };
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
    vi.useFakeTimers();
    try {
      const onIssued = vi.fn();
      await render({ hosts: [], onIssued });
      await click('[data-add-computer-os="linux"]');
      await click("[data-add-computer-next]");
      await click("[data-add-computer-generate]");
      expect(document.querySelector('[data-add-computer-state="waiting"]')).not.toBeNull();
      expect(onIssued).toHaveBeenCalledTimes(1);
      await wait(5_000);
      expect(onIssued).toHaveBeenCalledTimes(2);
      await show("hidden");
      await wait(60_000);
      expect(onIssued).toHaveBeenCalledTimes(2);
      await show("visible");
      expect(onIssued).toHaveBeenCalledTimes(3);
      await wait(5_000);
      expect(onIssued).toHaveBeenCalledTimes(4);
    } finally {
      vi.useRealTimers();
      delete (document as { visibilityState?: unknown }).visibilityState;
    }
  });
});
