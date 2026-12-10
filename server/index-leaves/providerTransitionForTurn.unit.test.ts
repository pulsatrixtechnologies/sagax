// Unit tests for the providerTransitionForTurn leaf (#1388). The leaf is a
// pure move from server/index.ts: it asks the host which provider a turn would
// run on, and when that provider's computer settings are mid-change it hands
// back the message that tells a person the turn will wait, or null when the
// turn can go through. This file builds the host from scratch (three vi.fn /
// real Set dependencies), calls the leaf, and checks what it returned and
// which dependency it called with which arguments. It tests nothing else.
import { describe, expect, it, vi } from "vitest";

import { createProviderTransitionForTurn } from "./providerTransitionForTurn.ts";

const BOX = "box";
const VPS = "vps";
const BOX_MESSAGE = "Boat account settings are being updated — wait for them to finish";
const VPS_MESSAGE = "VPS connection settings are being updated — wait for them to finish";

function hostWith(provider: string | null | undefined, transitioning: Set<string>) {
  const turnProvider = vi.fn(() => provider);
  const providerTransitionMessage = vi.fn((p: string) => (p === BOX ? BOX_MESSAGE : VPS_MESSAGE));
  const host = {
    turnProvider,
    computerProviderConfigTransitions: transitioning,
    providerTransitionMessage,
  };
  const transition = createProviderTransitionForTurn(() => host);
  return { transition, turnProvider, providerTransitionMessage, host };
}

describe("providerTransitionForTurn (#1388)", () => {
  it("returns the transition message when the turn's provider is mid-change", () => {
    const { transition, providerTransitionMessage } = hostWith(BOX, new Set([BOX]));
    expect(transition({ id: "bot-ada" })).toBe(BOX_MESSAGE);
    expect(providerTransitionMessage).toHaveBeenCalledExactlyOnceWith(BOX);
  });

  it("returns the VPS transition message for a VPS provider mid-change", () => {
    const { transition, providerTransitionMessage } = hostWith(VPS, new Set([VPS]));
    expect(transition({ id: "bot-ada" })).toBe(VPS_MESSAGE);
    expect(providerTransitionMessage).toHaveBeenCalledExactlyOnceWith(VPS);
  });

  it("returns null and never builds a message when the provider is not mid-change", () => {
    const { transition, providerTransitionMessage } = hostWith(BOX, new Set([VPS]));
    expect(transition({ id: "bot-ada" })).toBeNull();
    expect(providerTransitionMessage).not.toHaveBeenCalled();
  });

  it("returns null when the provider set is empty", () => {
    const { transition, providerTransitionMessage } = hostWith(BOX, new Set<string>());
    expect(transition({ id: "bot-ada" })).toBeNull();
    expect(providerTransitionMessage).not.toHaveBeenCalled();
  });

  it("returns null and never asks for a message when the turn has no provider", () => {
    const { transition, providerTransitionMessage } = hostWith(null, new Set([BOX]));
    expect(transition({ id: "bot-ada" })).toBeNull();
    expect(providerTransitionMessage).not.toHaveBeenCalled();
  });

  it("returns null and never asks for a message when the turn provider is undefined", () => {
    const { transition, providerTransitionMessage } = hostWith(undefined, new Set([BOX, VPS]));
    expect(transition({ id: "bot-ada" })).toBeNull();
    expect(providerTransitionMessage).not.toHaveBeenCalled();
  });

  it("asks the turn provider with exactly the bot, runOn and threadId it was given", () => {
    const { transition, turnProvider } = hostWith(BOX, new Set([BOX]));
    const bot = { id: "bot-ada", name: "Ada" };
    transition(bot, "cloud", "t-thread");
    expect(turnProvider).toHaveBeenCalledExactlyOnceWith(bot, "cloud", "t-thread");
  });

  it("passes runOn and threadId through as undefined when they are not given", () => {
    const { transition, turnProvider } = hostWith(null, new Set([BOX]));
    const bot = { id: "bot-ada" };
    transition(bot);
    expect(turnProvider).toHaveBeenCalledExactlyOnceWith(bot, undefined, undefined);
  });
});