import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Children, createElement, type ChangeEvent, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { AppState, Bot, InstanceInfo } from "@/state/store";
import { modelSwitchNeedsAsk } from "../../shared/approval-mode";
import { resolveCopilotModels } from "../../server/drivers/acp/copilot";

const fixture = vi.hoisted(() => {
  vi.stubGlobal("window", {});
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
  return {
    instances: [] as InstanceInfo[],
    modelVariantSessions: {} as AppState["modelVariantSessions"],
    dispatch: vi.fn(),
  };
});
vi.mock("./MenuMotion", () => ({ useMenuMotion: () => ({ shown: true, closing: false, className: "", exitProps: {} }) }));
vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => false, setAdvancedMode: () => {} }));
vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => true }));
vi.mock("@/state/store", async (original) => ({
  ...await original<typeof import("@/state/store")>(),
  useStore: () => ({
    state: { instances: fixture.instances, bots: [], modelVariantSessions: fixture.modelVariantSessions },
    dispatch: fixture.dispatch,
    refreshInstances: vi.fn(() => Promise.resolve()),
    refreshModels: vi.fn(() => Promise.resolve()),
  }),
}));
// The menu opens on the provider of the model in use; the models of every
// provider are in its "All models" list (#4329). Static markup cannot click
// that row, so these cases read the long list, as ModelPicker.simple does.
// #6748: a bot picker opens the mode menu, so asking the panel for the long
// list opens Custom (its providers beside the menu); ModelPicker.simple covers
// that shape, the flat segment list its cases in ModelPanel.test. The mock
// opens Custom on the provider of the model in use, as the app does when the
// bot holds one model.
vi.mock("./ModelPanel", async (original) => {
  const real = await original<typeof import("./ModelPanel")>();
  return { ...real, ModelPanel: function ModelPanel(props: import("./ModelPanel").ModelPanelProps) {
    const provider = props.sections.find((section) => section.label && section.rows.some((row) => row.current && row.kind === "model"));
    return real.ModelPanel({ ...props, view: "all", ...(props.modes && provider ? { openCustomOn: provider.key } : {}) });
  } };
});
const { ModelPicker, ModelVariantRow, modelSelectionForPick } = await import("./ModelPicker");

let home: string;
let discovered: InstanceInfo["models"];
beforeAll(async () => {
  home = await mkdtemp(join(tmpdir(), "sagax-copilot-picker-ui-"));
  discovered = await resolveCopilotModels({
    HOME: home, USERPROFILE: home, PATH: dirname(process.execPath),
    FAKE_ACP_MODELS: "auto,claude-haiku-4.5,gpt-5.6-luna",
    FAKE_ACP_VARIANTS: JSON.stringify({
      "gpt-5.6-luna": {
        id: "reasoning_effort", currentValue: "medium",
        options: [{ value: "low", name: "low" }, { value: "high", name: "high" }],
      },
    }),
  }, { cli: fileURLToPath(new URL("../../server/testing/fake-acp-cli.ts", import.meta.url)) });
});
afterAll(async () => {
  vi.unstubAllGlobals();
  if (home) await rm(home, { recursive: true, force: true });
});
beforeEach(() => {
  fixture.dispatch.mockClear();
  fixture.modelVariantSessions = {};
});

const copilot = (): InstanceInfo => ({
  instanceId: "githubCopilot", displayName: "GitHub Copilot", driverKind: "copilotAgent", access: "subscription",
  snapshot: { state: "available", authenticated: true }, capabilities: { modelVariants: true }, models: discovered,
});
const claude = (): InstanceInfo => ({
  instanceId: "claude", displayName: "Claude", driverKind: "claudeAgent", access: "subscription",
  snapshot: { state: "available", authenticated: true },
  models: { default: "claude-sonnet-5", options: [{ id: "claude-sonnet-5", label: "Sonnet" }] },
});
const bot = (instanceId: string, model: string): Bot => ({
  id: "bot-hopper", threadId: "thread-hopper", name: "Hopper", title: "", description: "", notifications: true,
  color: "green", unread: false, messages: [], modelSelection: { instanceId, model },
});

it("lists the models Copilot advertised in the picker", () => {
  // #3117: with more than one provider the long list names both, Copilot
  // among them, and Copilot's advertised models are in that same list.
  fixture.instances = [claude(), copilot()];
  const selected = bot("githubCopilot", "auto");
  const providers = renderToStaticMarkup(createElement(ModelPicker, { bot: selected, threadId: selected.threadId }));
  expect(providers).toContain("GitHub Copilot");
  expect(providers).toContain("Claude");
  // Copilot alone opens the mode menu with Custom open on its models, the
  // ones it advertised (#6748: one menu on every bot picker, D-20261125-012).
  fixture.instances = [copilot()];
  const markup = renderToStaticMarkup(createElement(ModelPicker, { bot: selected, threadId: selected.threadId }));
  expect(markup).toContain('data-mode-row="all"');
  expect(markup).toContain('data-mode-panel="models"');
  expect(markup).toContain('data-model-option="claude-haiku-4.5"');
  expect(markup).toContain('data-model-option="gpt-5.6-luna"');
});

it("offers the picked Copilot model's own effort levels", () => {
  fixture.instances = [copilot()];
  const selected = bot("githubCopilot", "gpt-5.6-luna");
  const row = ModelVariantRow({ bot: selected, threadId: selected.threadId, updateBotDefault: true, compact: true })!;
  const label = Children.toArray(row.props.children)[0] as ReactElement<{ children: ReactNode }>;
  const select = Children.toArray(label.props.children).at(-1) as ReactElement<{
    value: string; onChange: (event: ChangeEvent<HTMLSelectElement>) => void;
  }>;
  // Catalog order: low (0), high (1).
  select.props.onChange({ target: { value: "1" } } as ChangeEvent<HTMLSelectElement>);
  expect(fixture.dispatch).toHaveBeenCalledExactlyOnceWith({
    type: "setModel", botId: selected.id, threadId: selected.threadId, updateBotDefault: true,
    selection: { instanceId: "githubCopilot", model: "gpt-5.6-luna", variant: "high" },
  });
});

it("moves between Claude and Copilot without an approval reset for Ask and Auto", () => {
  fixture.instances = [claude(), copilot()];
  const toCopilot = modelSelectionForPick(bot("claude", "claude-sonnet-5").modelSelection, copilot(), "claude-haiku-4.5");
  expect(toCopilot).toEqual({ instanceId: "githubCopilot", model: "claude-haiku-4.5" });
  expect(modelSelectionForPick(toCopilot, claude(), "claude-sonnet-5")).toEqual({ instanceId: "claude", model: "claude-sonnet-5" });
  for (const mode of ["ask", "auto"] as const) {
    expect(modelSwitchNeedsAsk(mode, "claudeAgent", "copilotAgent")).toBe(false);
    expect(modelSwitchNeedsAsk(mode, "copilotAgent", "customAcp")).toBe(false);
    expect(modelSwitchNeedsAsk(mode, "customAcp", "claudeAgent")).toBe(false);
    expect(modelSwitchNeedsAsk(mode, "copilotAgent", "claudeAgent")).toBe(false);
  }
  // Full access runs on every engine (omb #2808 / PRO-RÈGLE), including bare ACP
  // Copilot: switching engines keeps Full without an Ask reset.
  expect(modelSwitchNeedsAsk("full", "claudeAgent", "copilotAgent")).toBe(false);
});
