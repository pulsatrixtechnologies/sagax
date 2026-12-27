// @vitest-environment happy-dom
// Connecting a Teams channel from the bot page: it is on without Save, Enter
// connects, and the focus stays in the window.
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fr from "@/locales/fr.json";
import { reachMeFrom, type ReachMeView } from "@/lib/reach-me";
import { BotReachMeCard, type ReachMeActions } from "./BotReachMe";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ADDRESS = "https://prod-1.westus.logic.azure.com/workflows/a?sig=FAKE";
const view = (channels: string[], connected: boolean): ReachMeView => reachMeFrom({ saved: true, settings: { channels, hours: { always: true } }, channels: { teamschannel: { ready: connected, connected } } })!;
let refuse = false;
const connect = vi.fn();

function Page() {
  const [state, setState] = useState(() => view(["push"], false));
  const actions: ReachMeActions = {
    onSave: async () => ({ ok: true }),
    onTelegramConnect: async () => ({ ok: true }),
    onTelegramDisconnect: async () => {},
    onTeamsChannelConnect: async (address) => {
      connect(address);
      if (refuse) return { ok: false, error: "no", code: "rejected" };
      // what the route answers: connected, and the channel saved as on
      setState(view(["push", "teamschannel"], true));
      return { ok: true };
    },
    onTeamsChannelDisconnect: async () => { setState(view(["push", "teamschannel"], false)); },
  };
  return createElement(BotReachMeCard, { view: state, actions });
}

let root: Root;
let host: HTMLDivElement;
const find = <T extends Element>(selector: string) => host.querySelector(selector) as T;
const toggle = () => act(async () => find<HTMLButtonElement>('[data-reach-channel="teamschannel"] [role="switch"]').click());
const field = () => find<HTMLInputElement>('[data-reach-channel="teamschannel"] input');
async function enterAddress() {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), ADDRESS);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
  field().focus();
  await act(async () => { field().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
}

beforeEach(async () => {
  refuse = false;
  connect.mockClear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(createElement(Page)));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

describe("Reach me > Teams channel", () => {
  it("Enter connects, and nothing is left to save", async () => {
    await toggle();
    expect(find("[data-reach-save]")).not.toBeNull();
    await enterAddress();
    expect(connect).toHaveBeenCalledWith(ADDRESS);
    expect(find("[data-reach-save]")).toBeNull();
    expect(find('[data-reach-channel="teamschannel"] [role="switch"]').getAttribute("aria-checked")).toBe("true");
  });
  it("another change not yet saved still asks for Save", async () => {
    await toggle();
    await act(async () => find<HTMLButtonElement>('[data-reach-channel="teams"] [role="switch"]').click());
    await enterAddress();
    expect(find("[data-reach-save]")).not.toBeNull();
  });
  it("focus goes to Disconnect once connected, and back to the field once disconnected", async () => {
    await toggle();
    await enterAddress();
    const disconnect = find<HTMLButtonElement>("[data-reach-teams-channel-disconnect]");
    expect(document.activeElement).toBe(disconnect);
    await act(async () => disconnect.click());
    expect(document.activeElement).toBe(field());
  });
  it("a refused address keeps the focus on the field", async () => {
    refuse = true;
    await toggle();
    await enterAddress();
    expect(find('[role="alert"]')).not.toBeNull();
    expect(document.activeElement).toBe(field());
  });
  it("French keeps the guillemets with the words they quote", () => {
    expect(fr["botPanel.reachMe.teamschannel.steps"]).not.toMatch(/« | »/);
  });
});
