// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { loadLocale } from "@/lib/i18n";
import { mascotIdeas, ideaKey } from "../../shared/mascot-proposal";
import { MascotProposalCard } from "./MascotProposalCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it.each(["fr", "en"])("waits for explicit confirmation in %s", async (lang) => {
  await loadLocale(lang);
  const host = document.createElement("div");
  const root = createRoot(host);
  const ideas = mascotIdeas({});
  const onAnswer = vi.fn(async () => {});
  try {
    await act(async () => root.render(createElement(MascotProposalCard, { proposal: { botId: "b1", ideas }, onAnswer })));
    const options = host.querySelectorAll<HTMLButtonElement>("button[aria-pressed]");
    expect(options).toHaveLength(3);
    await act(async () => options[1]!.click());
    expect(options[1]!.getAttribute("aria-pressed")).toBe("true");
    expect(onAnswer).not.toHaveBeenCalled();
    const take = [...host.querySelectorAll("button")].find((button) => button.textContent === (lang === "fr" ? "Prendre celle-ci" : "Take this one"));
    await act(async () => take!.click());
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith(ideaKey(ideas[1]!));
  } finally {
    act(() => root.unmount());
  }
});
