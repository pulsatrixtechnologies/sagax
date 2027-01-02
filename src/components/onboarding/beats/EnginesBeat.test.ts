import { Children, createElement, isValidElement, type EffectCallback, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ManagedDesktopBridge } from "../../../../electron/managed-desktop.mjs";
import { loadLocale, setLocale } from "@/lib/i18n";
import type { InstanceInfo } from "@/state/store";

const fixture = vi.hoisted(() => ({ values: [] as unknown[], index: 0, effects: [] as EffectCallback[] }));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => {
    const index = fixture.index++;
    if (!(index in fixture.values)) fixture.values[index] = typeof initial === "function" ? initial() : initial;
    return [fixture.values[index], (next: unknown) => {
      fixture.values[index] = typeof next === "function" ? next(fixture.values[index]) : next;
    }];
  },
  useRef: (initial: unknown) => {
    const index = fixture.index++;
    if (!(index in fixture.values)) fixture.values[index] = { current: initial };
    return fixture.values[index];
  },
  useEffect: (effect: EffectCallback) => {
    fixture.effects.push(effect);
  },
}));
const store = vi.hoisted(() => ({ instances: [] as unknown[], dispatch: vi.fn(), api: vi.fn() }));
vi.mock("@/state/store", () => ({ api: store.api, useStore: () => ({ state: { instances: store.instances }, dispatch: store.dispatch }) }));
const readiness = vi.hoisted(() => ({ value: { organization: false, state: "ready", working: [], connectable: [], adminNames: [] } as Record<string, unknown> }));
vi.mock("@/lib/org-engine-readiness", () => ({ usePersonEngineReadiness: () => readiness.value, markOrgEngineSetupSeen: () => {} }));
vi.mock("@/components/OrgEngineSetup", () => ({ OrgEngineSetupBody: () => null }));
import { EnginesBeat } from "./EnginesBeat";

type Node = ReactElement<{ children?: ReactNode; onClick?: () => void; "data-server-row"?: string }>;
function nodes(value: ReactNode): Node[] {
  if (!isValidElement(value)) return Children.toArray(value as ReactNode).flatMap((child) => (isValidElement(child) ? nodes(child) : []));
  const node = value as Node;
  return [node, ...Children.toArray(node.props.children).flatMap(nodes)];
}

const personal = (instanceId: string, ready: boolean): InstanceInfo => ({
  instanceId, driverKind: "claudeAgent", displayName: instanceId, install: { docsUrl: "https://example.test" },
  snapshot: { state: ready ? "available" : "unavailable", authenticated: ready },
  models: { default: "m", options: [] },
});
const company = (ready: boolean): InstanceInfo => ({
  instanceId: "company.fixture.anthropic", driverKind: "claudeAgent", displayName: "Company · Fixture · Claude", readOnly: true,
  managed: { organizationId: "fixture-org", organizationName: "Fixture" },
  snapshot: { state: ready ? "available" : "unavailable", authenticated: ready },
  models: { default: "m", options: [] },
});
const bridge = { onState: vi.fn(), state: vi.fn() } as unknown as ManagedDesktopBridge;
const props = { onNext: vi.fn(), onSkip: vi.fn(), setMascot: vi.fn(), bump: vi.fn() };

function render(extra: { hosted?: boolean; onOpenServer?: () => void } = {}) {
  fixture.index = 0;
  fixture.effects = [];
  let tree: ReactNode = null;
  function Capture() {
    tree = EnginesBeat({ ...props, ...extra });
    return tree;
  }
  const html = renderToStaticMarkup(createElement(Capture));
  const all = nodes(tree);
  const row = all.find((node) => node.props["data-server-row"] !== undefined);
  return { html, row, connect: row ? nodes(row).find((node) => node.type === "button") : undefined };
}

beforeEach(() => {
  fixture.values = [];
  store.dispatch.mockReset();
  store.instances = [personal("claude", false), personal("codex", false)];
  vi.stubGlobal("window", {});
  setLocale("en");
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const desktop = { environments: { state: vi.fn() }, orgJoin: { probe: vi.fn(), join: vi.fn() }, remoteClient: { active: false } };

describe("server sign-in in the engines beat", () => {
  it.each([1, 2])("labels each ready provider in the singular in French (%i available)", async (count) => {
    await loadLocale("fr");
    store.instances = [...Array.from({ length: count }, (_, i) => personal("provider" + i, true)), personal("other", false)];
    const { html } = render();
    expect(html).toContain(`Disponibles (${count})`);
    expect(html.match(/>Prêt</g)).toHaveLength(count);
  });

  it("is absent without the desktop bridge, and the counts are unchanged", () => {
    const { html, row } = render();
    expect(row).toBeUndefined();
    expect(html).toContain("0 ready");
    expect(html).toContain("2 to set up");
    expect(html).not.toContain("Everything is ready");
  });

  it("is absent on a remote client and on a hosted workspace", () => {
    vi.stubGlobal("window", { ogb: { ...desktop, remoteClient: { active: true } } });
    expect(render().row).toBeUndefined();
    vi.stubGlobal("window", { ogb: desktop });
    expect(render({ hosted: true }).row).toBeUndefined();
  });

  it("no longer offers the inherited Admin sign-in", () => {
    vi.stubGlobal("window", { ogb: { ...desktop, organization: bridge } });
    const html = render().html;
    expect(html).not.toContain("Other Admin address");
    expect(html).not.toContain("admin.openmausbot.com");
    expect(bridge.state).not.toHaveBeenCalled();
  });

  it("points people who use Sagax at work to server mode", () => {
    vi.stubGlobal("window", { ogb: desktop });
    const resume = vi.fn();
    const { html, connect } = render({ onOpenServer: resume });
    expect(html).toContain("Using Sagax at work?");
    expect(html).toContain("2 to set up");
    connect!.props.onClick!();
    expect(resume).toHaveBeenCalledOnce();
    // without the welcome gate, the row opens the launch screen itself
    render().connect!.props.onClick!();
    expect(store.dispatch).toHaveBeenCalledWith({ type: "toggleLaunch", open: true, mode: "server" });
  });

  it("reads everything as ready when a signed-in Company engine is all there is", () => {
    vi.stubGlobal("window", { ogb: { organization: bridge } });
    store.instances = [personal("claude", false), personal("codex", false), company(true)];
    const html = render().html;
    expect(html).toContain("Everything is ready");
    expect(html).not.toContain("to set up");
    // personal engines stay listed, below, as optional
    expect(html).toContain("The model providers below are your own, and optional.");
    expect(html).toContain("claude");
    expect(html).toContain("codex");
    // the guide reacts as it does when everything personal is ready
    store.api.mockResolvedValue({ instances: store.instances });
    props.setMascot.mockClear();
    for (const effect of fixture.effects) effect();
    expect(props.setMascot).toHaveBeenLastCalledWith("proud");
  });

  it("does not count a Company engine that cannot run yet", () => {
    vi.stubGlobal("window", { ogb: { organization: bridge } });
    store.instances = [personal("claude", false), company(false)];
    const html = render().html;
    expect(html).toContain("1 to set up");
    expect(html).not.toContain("Everything is ready");
  });
});

describe("the engines beat on an organization server (2026-10-18)", () => {
  afterEach(() => {
    readiness.value = { organization: false, state: "ready", working: [], connectable: [], adminNames: [] };
  });

  it("nothing answers the person: the organization's step, never this computer's engines", () => {
    readiness.value = { organization: true, state: "connect", working: [], connectable: [], adminNames: [] };
    store.instances = [personal("claude", false)];
    // the step (mocked to draw nothing) replaces the local list entirely
    expect(render().html).toBe("");
  });

  it("an engine answers: the beat is as before", () => {
    readiness.value = { organization: true, state: "ready", working: [], connectable: [], adminNames: [] };
    store.instances = [personal("claude", true)];
    expect(render().html).toContain("claude");
  });
});
