// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { BotEditorStore, initialState } from "@/state/store";
import { BotProjectDialog } from "./BotProjects";
import { TeamSettingsDialog } from "./TeamSettingsDialog";

it.each(["folder", "team"])("leaves Escape to the input method in the %s dialog", (kind) => {
  const root = createRoot(document.createElement("div"));
  const onClose = vi.fn();
  const children = kind === "folder"
    ? createElement(BotProjectDialog, { bot: { id: "a", name: "Ada", threadId: "t" }, onClose })
    : createElement(TeamSettingsDialog, { team: "", onClose });
  try {
    flushSync(() => root.render(createElement(BotEditorStore, {
      value: { state: initialState, dispatch: vi.fn() } as never, children,
    })));
    const dialog = document.querySelector('[role="dialog"]')!;
    const escape = (isComposing: boolean) =>
      dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, isComposing }));
    escape(true);
    expect(onClose).not.toHaveBeenCalled();
    escape(false);
    expect(onClose).toHaveBeenCalledOnce();
  } finally {
    root.unmount();
  }
});
