// @vitest-environment happy-dom
// Escape during an IME composition must not close the bulk edit dialog: the
// Escape belongs to the composition, and the choices made so far are lost.
import { act, createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BulkEditBotsDialog } from "./BulkEditBotsDialog";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@/state/store", () => ({
  api: vi.fn(async () => ({})),
  persistBotUpdate: vi.fn(),
  BotEditorStore: class {},
  useStore: () => ({
    state: { bots: [{ id: "bot-1", name: "First" }], config: null, instances: [] },
    dispatch: vi.fn(),
    flushBotPatches: vi.fn(),
  }),
}));
vi.mock("@/lib/perspicax-org", () => ({ usePerspicaxOrg: () => null, useOrgPeople: () => new Map() }));
vi.mock("@/lib/mcp-servers", () => ({ useMcpServers: () => ({ servers: [] }) }));
vi.mock("./bot-settings/ModelSection", () => ({ ModelSection: () => null }));
vi.mock("./bot-settings/SharingSection", () => ({ SharingSection: () => null }));
vi.mock("./computer/WorksOnSetting", () => ({ WorksOnSetting: () => null }));
vi.mock("./bot-settings/AccessSection", () => ({ AccessSection: () => null }));
vi.mock("./bot-settings/VoiceSection", () => ({ VoiceSection: () => null }));
vi.mock("./bot-settings/PermissionsSection", () => ({ PermissionsSection: () => null }));

describe("BulkEditBotsDialog Escape and IME", () => {
  let root: Root;
  let onClose: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    document.body.innerHTML = "";
    onClose = vi.fn();
    root = createRoot(document.body.appendChild(document.createElement("div")));
    flushSync(() => root.render(createElement(BulkEditBotsDialog, { botIds: ["bot-1"], onClose })));
  });

  afterEach(() => {
    act(() => root.unmount());
    document.body.innerHTML = "";
  });

  it("keeps the dialog open when Escape belongs to an IME composition", () => {
    const composing = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, isComposing: true });
    flushSync(() => { window.dispatchEvent(composing); });
    expect(onClose).not.toHaveBeenCalled();

    const keyCode229 = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    Object.defineProperty(keyCode229, "keyCode", { value: 229 });
    flushSync(() => { window.dispatchEvent(keyCode229); });
    expect(onClose).not.toHaveBeenCalled();

    flushSync(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});