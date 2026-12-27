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
import { parsePersonalMcpInput } from "../../../server/people/person-connections";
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

  it("keeps a mapped loopback address on this computer when chosen explicitly", async () => {
    form();
    const url = "http://[::ffff:127.0.0.1]:3000/mcp";
    type("Address", url);
    expect(path()).toBe("computer");
    choose("Where it runs", "This computer");
    flushSync(() => button("Add").click());
    await vi.waitFor(() => expect(calls.add).toHaveBeenCalled());
    expect(calls.add.mock.calls[0]![0]).toMatchObject({ url, auth: "none" });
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

  const save = () => flushSync(() => button("Save").click());

  it("an Edit saved unchanged keeps the sign-in of a server on this computer", async () => {
    form({ editing: server({ auth: "github", authState: "connected", ownComputer: true }) });
    expect(path()).toBe("computer");
    expect(button("Sign-in").textContent).toBe("My GitHub account");
    save();
    await vi.waitFor(() => expect(calls.update).toHaveBeenCalled());
    expect(calls.update.mock.calls[0]).toEqual(["stock", { name: "stock", url: "http://127.0.0.1:3000/mcp", auth: "github" }]);
  });

  it("never replaces a saved sign-in when the path changes: the person changes it", () => {
    form({ editing: server({ url: "https://mcp.acme.example/mcp", auth: "oauth", authState: "connected" }) });
    choose("Where it runs", "Enrolled computer");
    expect(button("Sign-in").textContent).toBe("OAuth (sign in)");
    choose("Sign-in", "Token");
    expect(button("Sign-in").textContent).toBe("Token");
  });

  it("says when the address is not one of the chosen place, and saves nothing", async () => {
    for (const [choice, address, saved] of [["This computer", "https://mcp.example.com/mcp", false], ["Public address", "http://127.0.0.1:3000/mcp", false], ["This computer", "https://desk.example.ts.net/mcp", false], ["Public address", "https://desk.example.ts.net/mcp", true]] as const) {
      vi.clearAllMocks();
      flushSync(() => root.render(null));
      form();
      type("Address", address);
      choose("Where it runs", choice);
      flushSync(() => button("Add").click());
      if (saved) { await vi.waitFor(() => expect(calls.add).toHaveBeenCalled()); continue; }
      expect(host.querySelector('[role="alert"]')?.textContent).toContain("does not match");
      expect(calls.add).not.toHaveBeenCalled();
    }
  });

  it("says when the address is not one of the enrolled computer, a Tailscale one included, and stays open", async () => {
    const onDone = vi.fn(async () => {});
    // the server's own rule answers the form (parsePersonalMcpInput)
    calls.update.mockImplementationOnce(async (_name, body) => {
      try { parsePersonalMcpInput(body); } catch (error) { throw Object.assign(new Error("refused"), { body: { code: (error as { code: string }).code } }); }
      return {};
    });
    form({ editing: server({ via: { path: "enrolled", hostId: STUDIO } }), onDone });
    type("Address", "http://desk.example.ts.net:3000/mcp");
    save();
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')?.textContent).toBe("Use the address the server has on that computer, like http://127.0.0.1:3000/mcp."));
    expect(path()).toBe("enrolled");
    expect(onDone).not.toHaveBeenCalled();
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
    expect(host.textContent).toContain("Its computer is not answering: turn it on.");
    expect(host.textContent).toContain("on your private network");
    expect(host.textContent).not.toContain(STUDIO);
  });
});
