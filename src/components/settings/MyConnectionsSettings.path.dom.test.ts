// @vitest-environment happy-dom
// Where a personal MCP server runs (#9928): one place in the form chooses the
// public address, this computer, an enrolled computer or the private network,
// and the row says the path with a plain status.
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";
import type { MyConnections, PersonalServer } from "@/lib/my-connections";
import type { RemoteHostCard } from "../remote-session/remote-hosts-client";
import { usePersonalMcp } from "../plugins/PersonalServers";
import { PersonalServerForm } from "./MyConnectionsSettings";

const calls = vi.hoisted(() => ({ add: vi.fn(async (_body: unknown) => ({})), update: vi.fn(async (_name: string, _body: unknown) => ({})) }));
vi.mock("@/lib/my-connections", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/my-connections")>()),
  addPersonalServer: calls.add,
  updatePersonalServer: calls.update,
}));

const STUDIO = `h_${"a".repeat(32)}`;
const LAPTOP = `h_${"b".repeat(32)}`;
const computer = (hostId: string, hostname: string, online: boolean, extra = {}) => ({ hostId, hostname, online, state: "enrolled", ...extra }) as unknown as RemoteHostCard;
const computers = [computer(STUDIO, "Studio-Server", true), computer(LAPTOP, "Laptop", false), computer(`h_${"c".repeat(32)}`, "Bo's desk", true, { shared: true })];
const data: MyConnections = { github: { state: "none", deviceFlow: true }, servers: [], sandbox: true };
const server = (extra = {}) => ({ name: "stock", kind: "remote", type: "http", url: "http://127.0.0.1:3000/mcp", domain: "127.0.0.1", auth: "none", authState: "ready", enabled: true, tailnet: false, ownComputer: false, ...extra }) as unknown as PersonalServer;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.clearAllMocks();
  setLocale("en");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => { flushSync(() => root.unmount()); host.remove(); });

const form = (extra = {}) => flushSync(() => root.render(createElement(PersonalServerForm, { data, computers, onDone: async () => {}, onCancel: () => {}, ...extra })));
const button = (label: string) => [...document.querySelectorAll<HTMLElement>("button")].find((one) => one.getAttribute("aria-label")?.startsWith(label) || one.textContent?.trim() === label)!;
const choices = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')];
const choose = (menu: string, choice: string) => {
  flushSync(() => button(menu).click());
  flushSync(() => choices().find((one) => one.textContent?.trim() === choice)!.click());
};
const type = (label: string, value: string) => {
  const input = host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  flushSync(() => input.dispatchEvent(new Event("input", { bubbles: true })));
};
const path = () => host.querySelector("[data-personal-server-path]")!.getAttribute("data-personal-server-path");

describe("where a personal server runs", () => {
  it("reads the path from the address until the person chooses", () => {
    form();
    expect(path()).toBe("public");
    type("Address", "http://127.0.0.1:3000/mcp");
    expect(path()).toBe("computer");
    type("Address", "http://192.168.1.20:3000/mcp");
    expect(path()).toBe("network");
    choose("Where it runs", "Enrolled computer");
    type("Address", "http://127.0.0.1:3000/mcp");
    expect(path()).toBe("enrolled");
  });

  it("offers only the computers the person enrolled, by name and state, and sends the one chosen", async () => {
    form();
    choose("Where it runs", "Enrolled computer");
    flushSync(() => button("Choose a computer").click());
    expect(choices().map((one) => one.textContent?.trim())).toEqual(["Studio-Server (online)", "Laptop (offline)"]);
    flushSync(() => choices()[0]!.click());
    expect(host.textContent).not.toContain(STUDIO);
    type("Address", "http://127.0.0.1:3000/mcp");
    flushSync(() => host.querySelector("form")?.requestSubmit() ?? button("Add").click());
    await vi.waitFor(() => expect(calls.add).toHaveBeenCalled());
    expect(calls.add.mock.calls[0]![0]).toMatchObject({ url: "http://127.0.0.1:3000/mcp", auth: "none", via: { path: "enrolled", hostId: STUDIO } });
  });

  it("says when no computer is enrolled yet", () => {
    form({ computers: [] });
    choose("Where it runs", "Enrolled computer");
    expect(host.textContent).toContain("You have no computer enrolled for remote access yet");
  });

  it("the row names the computer and why it is not reached", () => {
    const Rows = () => createElement("ul", null, usePersonalMcp(true, { ...data, servers: [
      server({ via: { path: "enrolled", hostId: STUDIO }, computer: "Studio-Server", pathState: "enrolled_off" }),
      server({ name: "nas", url: "http://192.168.1.20:3000/mcp", domain: "192.168.1.20", via: { path: "network" } }),
    ] }).rows.map((row) => createElement("li", { key: row.key }, row.node)));
    flushSync(() => root.render(createElement(Rows)));
    expect(host.textContent).toContain("on Studio-Server, enrolled computer");
    expect(host.textContent).toContain("which is not answering right now: turn that computer on");
    expect(host.textContent).toContain("on your private network");
    expect(host.textContent).not.toContain(STUDIO);
  });
});
