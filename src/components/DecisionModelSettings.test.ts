import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConfigStatus } from "@/state/store";
import { DecisionModelSettings, deciderFailureText } from "./DecisionModelSettings";
import { DescribedRow, PillSelect, Switch, type PillOption } from "./SettingsPrimitives";

const fixture = vi.hoisted(() => ({
  values: [] as unknown[], index: 0,
  config: null as ConfigStatus | null,
  api: vi.fn(), dispatch: vi.fn(),
}));
vi.mock("react", async (original) => ({
  ...await original<typeof import("react")>(),
  useState: (initial: unknown) => {
    const index = fixture.index++;
    if (!(index in fixture.values)) fixture.values[index] = initial;
    return [fixture.values[index], (next: unknown) => { fixture.values[index] = next; }];
  },
}));
vi.mock("@/state/store", () => ({
  api: fixture.api,
  useStore: () => ({ state: { config: fixture.config }, dispatch: fixture.dispatch }),
}));

const KEY = "tsk_ui_secret_key_value";
type Node = ReactElement<Record<string, unknown> & { children?: ReactNode }>;
function nodes(value: ReactNode): Node[] {
  return Children.toArray(value).flatMap((child) => {
    if (!isValidElement(child)) return [];
    const node = child as Node;
    // 0.5.6: a settings row holds its key field in `below` and its state in
    // `description`, not in its children.
    return [node, ...nodes(node.props.children), ...nodes(node.props.below as ReactNode), ...nodes(node.props.description as ReactNode)];
  });
}
function render() {
  let tree: ReactNode = null;
  function Capture() { fixture.index = 0; tree = DecisionModelSettings(); return tree; }
  const html = renderToStaticMarkup(createElement(Capture));
  const all = nodes(tree);
  const byTestId = (id: string) => all.filter((node) => node.props["data-testid"] === id);
  return {
    html,
    rows: all,
    switches: all.filter((node) => node.type === Switch),
    master: byTestId("decider-master")[0]!,
    job: byTestId("decider-job-roomRouting")[0]!,
    taskClassJob: byTestId("decider-job-taskClass")[0]!,
    taskClassJobs: byTestId("decider-job-taskClass"),
    save: byTestId("decider-save")[0]!,
    test: byTestId("decider-test")[0]!,
    input: all.find((node) => node.type === "input")!,
    inputs: all.filter((node) => node.type === "input"),
    saves: byTestId("decider-save"),
    tests: byTestId("decider-test"),
    source: all.find((node) => node.type === PillSelect) as Node | undefined,
  };
}
const click = (node: Node) => (node.props.onClick as () => void)();
const type = (node: Node, value: string) => (node.props.onChange as (event: { target: { value: string } }) => void)({ target: { value } });
const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
const status = (decider: NonNullable<ConfigStatus["decider"]>) => ({ decider } as ConfigStatus);

beforeEach(() => {
  fixture.values = [];
  fixture.config = status({ provider: "jev", configured: false, enabled: false, jobs: { roomRouting: true } });
  fixture.api.mockReset();
  fixture.dispatch.mockReset().mockImplementation(({ config }: { config: ConfigStatus }) => { fixture.config = config; });
  vi.stubGlobal("window", {});
});

describe("DecisionModelSettings", () => {
  it("is Fast decisions: one switch with its state, then a Details fold with the key and what it decides", () => {
    const view = render();
    const order = ["Fast decisions", "A fast decision model that picks things for your bots", "Add a key under Details to turn this on.", "Details<", "Jev API key", "Who answers in rooms"]
      .map((text) => view.html.indexOf(text));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(view.html).toContain('href="https://typesafe.ai"');
    expect(view.html).toContain("data-external-link-pill");
    // no key yet: the fold opens by itself, since the switch needs one
    expect(view.html).toContain('data-settings-card="engines.decisionModel.details" data-open="true"');
    // the switch stays off, and cannot be turned on, while no key is saved
    expect(view.master.props.checked).toBe(false);
    expect(view.master.props.disabled).toBe(true);
    expect(view.html).toContain("Add a key under Details to turn this on.");
  });

  it("lists the coming-soon jobs with no switch", () => {
    const view = render();
    for (const label of ["Browser clicks", "Tool selection", "Where work runs"]) expect(view.html).toContain(label);
    expect(view.html.match(/Coming soon/g)).toHaveLength(3);
    // only the master switch and the jobs it does have switches (#8129)
    expect(view.switches).toHaveLength(view.taskClassJobs.length + 2);
  });

  // #8178: the card said its name twice, once over the card and once as the
  // master row's label. The heading names the card; the row names the switch,
  // which keeps the name for screen readers (the heading is not its label).
  it("#8178: the card reads its name once: the heading above, not the master row's label", () => {
    const view = render();
    const headings = view.html.match(/<h3[^>]*>Fast decisions<\/h3>/g) ?? [];
    expect(headings).toHaveLength(1);
    // the name stays in the heading and in aria labels (the switch, the help
    // tip), so it is counted in the visible text only: tags carry no copy.
    expect(view.html.replace(/<[^>]*>/g, "").match(/Fast decisions/g)).toHaveLength(1);
    const masterRow = view.rows.find((node) => node.type === DescribedRow
      && Children.toArray(node.props.children).some((child) => isValidElement(child) && (child as Node).props["data-testid"] === "decider-master"));
    expect(masterRow).toBeDefined();
    expect(masterRow!.props.label).not.toBe("Fast decisions");
  });

  // #8178: the Coming soon rows drew outside the rules: a wrapper div between
  // them broke the sibling chain the hairlines hang on, and their own row type
  // spaced them wider than the rows next to them. One row primitive, side by
  // side: every child of the jobs block is a row the rules CSS can line up.
  it("#8178: the Coming soon rows are rows of the card, side by side with the job switches", () => {
    const view = render();
    const jobs = view.rows.find((node) => typeof node.props.className === "string" && node.props.className.includes("-mx-3.5 flex flex-col"));
    expect(jobs).toBeDefined();
    const rows = Children.toArray(jobs!.props.children).filter(isValidElement) as Node[];
    for (const row of rows) expect(row.type).toBe(DescribedRow);
    const soon = rows.filter((row) => Children.toArray(row.props.children)
      .some((child) => isValidElement(child) && (child as Node).props["data-testid"] === "decider-coming-soon"));
    expect(soon).toHaveLength(3);
  });

  it("every button shows a pointer cursor", () => {
    const view = render();
    for (const node of [view.save, view.test, view.master, view.job]) expect(String(node.props.className)).toContain("cursor-pointer");
  });

  it("saves the key, shows Connected, and never renders the key back", async () => {
    fixture.api.mockResolvedValueOnce(status({ provider: "jev", configured: true, enabled: true, jobs: { roomRouting: true } }));
    type(render().input, KEY);
    click(render().save);
    await flush();
    expect(fixture.api).toHaveBeenCalledWith("/api/config", { method: "PUT", body: JSON.stringify({ decider: { key: KEY } }) });
    const view = render();
    expect(view.html).toContain("Connected");
    expect(view.html).not.toContain(KEY);
    expect(view.input.props.value).toBe("");
    expect(view.master.props.checked).toBe(true);
  });

  it("the master switch and the job switch patch the config", async () => {
    fixture.config = status({ provider: "jev", configured: true, enabled: true, jobs: { roomRouting: true } });
    fixture.api.mockResolvedValue(fixture.config);
    click(render().master);
    await flush();
    expect(fixture.api).toHaveBeenLastCalledWith("/api/config", { method: "PUT", body: JSON.stringify({ decider: { enabled: false } }) });
    fixture.config = status({ provider: "jev", configured: true, enabled: true, jobs: { roomRouting: true } });
    click(render().job);
    await flush();
    expect(fixture.api).toHaveBeenLastCalledWith("/api/config", { method: "PUT", body: JSON.stringify({ decider: { jobs: { roomRouting: false } } }) });
  });

  it("#8129: Auto mode's requests are a second job, under the room job, with its own switch and its help", async () => {
    fixture.config = status({ provider: "jev", configured: true, enabled: true, jobs: { roomRouting: true, taskClass: true } });
    const view = render();
    const order = ["Who answers in rooms", "Sort Auto mode&#x27;s requests", "Browser clicks"].map((text) => view.html.indexOf(text));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(view.html).toContain("The decision model says what kind of request each one is, instead of a keyword list. When it does not answer in time, the keywords decide as today.");
    expect(view.taskClassJob.props.checked).toBe(true);
    expect(view.taskClassJob.props["aria-label"]).toBe("Sort Auto mode's requests");
    expect(String(view.taskClassJob.props.className)).toContain("cursor-pointer");
    fixture.api.mockResolvedValue(status({ provider: "jev", configured: true, enabled: true, jobs: { roomRouting: true, taskClass: false } }));
    click(view.taskClassJob);
    await flush();
    // its own switch: the room job is not in the patch
    expect(fixture.api).toHaveBeenLastCalledWith("/api/config", { method: "PUT", body: JSON.stringify({ decider: { jobs: { taskClass: false } } }) });
    expect(render().taskClassJob.props.checked).toBe(false);
    expect(render().job.props.checked).toBe(true);
  });

  it("#8129: the new job reads off until switched on, and off with the master switch", () => {
    fixture.config = status({ provider: "jev", configured: true, enabled: true, jobs: { roomRouting: true, taskClass: false } });
    const untouched = render();
    expect(untouched.taskClassJob.props.checked).toBe(false);
    expect(untouched.taskClassJob.props.disabled).toBe(false);
    fixture.api.mockResolvedValue(status({ provider: "jev", configured: true, enabled: true, jobs: { roomRouting: true, taskClass: true } }));
    click(untouched.taskClassJob);
    expect(fixture.api).toHaveBeenLastCalledWith("/api/config", { method: "PUT", body: JSON.stringify({ decider: { jobs: { taskClass: true } } }) });
    fixture.config = status({ provider: "jev", configured: true, enabled: false, jobs: { roomRouting: true, taskClass: true } });
    const off = render();
    expect(off.taskClassJob.props.checked).toBe(false);
    expect(off.taskClassJob.props.disabled).toBe(true);
  });

  it("#8129: no row for the new job when the server does not report it: Cloud Pro's included decisions alone, or an older server", () => {
    fixture.config = status({ provider: "jev", configured: true, included: true, enabled: true, jobs: { roomRouting: true } });
    const included = render();
    expect(included.taskClassJobs).toHaveLength(0);
    expect(included.html).not.toContain("Sort Auto mode");
    expect(included.html).toContain("Who answers in rooms");
    expect(included.switches).toHaveLength(2);
    // a key of the person's own is there: the row is back, with the stored choice
    fixture.config = status({ provider: "jev", configured: true, enabled: true, jobs: { roomRouting: true, taskClass: true } });
    const own = render();
    expect(own.taskClassJobs).toHaveLength(1);
    expect(own.taskClassJob.props.checked).toBe(true);
  });

  it("Test shows the result: how fast on success, a fixed sentence on failure", async () => {
    fixture.config = status({ provider: "jev", configured: true, enabled: true, jobs: { roomRouting: true } });
    fixture.api.mockResolvedValueOnce({ ok: true, latencyMs: 342 });
    click(render().test);
    await flush();
    expect(fixture.api).toHaveBeenCalledWith("/api/decider/test", { method: "POST", body: "{}" });
    expect(render().html).toContain("Jev answered in 342 ms.");

    fixture.api.mockResolvedValueOnce({ ok: false, reason: "rejected", status: 401 });
    type(render().input, "tsk_draft");
    click(render().test);
    await flush();
    expect(fixture.api).toHaveBeenLastCalledWith("/api/decider/test", { method: "POST", body: JSON.stringify({ key: "tsk_draft" }) });
    expect(render().html).toContain("Jev rejected this key. Check it at typesafe.ai.");
  });

  it("shows Cloud Pro's included decisions as included, on, with nothing to clear", () => {
    fixture.config = status({ provider: "jev", configured: true, included: true, enabled: true, jobs: { roomRouting: true } });
    const view = render();
    expect(view.html).toContain("Included with your Cloud plan");
    expect(view.html).not.toContain("Connected");
        expect(view.html).not.toContain("Add a key under Details to turn this on.");
    expect(view.master.props.checked).toBe(true);
    expect(view.master.props.disabled).toBe(false);
    expect(view.job.props.checked).toBe(true);
    // no saved key: nothing to clear or replace, and Save waits for a pasted key
    expect(view.html).not.toContain("Clear");
    expect(view.html).not.toContain("Remove the saved key");
    expect(view.save.props.disabled).toBe(true);
    expect(view.input.props.placeholder).toBe("Paste your TypeSafe API key");
    expect(view.test.props.disabled).toBe(false);
  });

  it("with an own key saved as well, shows Connected and offers Clear, as without Cloud Pro", () => {
    fixture.config = status({ provider: "jev", configured: true, enabled: true, jobs: { roomRouting: true } });
    const view = render();
    expect(view.html).toContain("Connected");
    expect(view.html).not.toContain("Included with your Cloud plan");
    expect(view.html).toContain("Clear");
    expect(view.save.props.disabled).toBe(false);
  });

  it("can be switched off, and a pasted own key is saved to replace it", async () => {
    fixture.config = status({ provider: "jev", configured: true, included: true, enabled: true, jobs: { roomRouting: true } });
    fixture.api.mockResolvedValueOnce(status({ provider: "jev", configured: true, included: true, enabled: false, jobs: { roomRouting: true } }));
    click(render().master);
    await flush();
    expect(fixture.api).toHaveBeenLastCalledWith("/api/config", { method: "PUT", body: JSON.stringify({ decider: { enabled: false } }) });
    expect(render().master.props.checked).toBe(false);
    // an empty Save never clears the included decisions
    click(render().save);
    await flush();
    expect(fixture.api).toHaveBeenCalledTimes(1);
    fixture.api.mockResolvedValueOnce(status({ provider: "jev", configured: true, enabled: true, jobs: { roomRouting: true } }));
    type(render().input, KEY);
    click(render().save);
    await flush();
    expect(fixture.api).toHaveBeenLastCalledWith("/api/config", { method: "PUT", body: JSON.stringify({ decider: { key: KEY } }) });
    expect(render().html).toContain("Connected");
  });

  it("Test checks the included decisions, and says what a refusal from Cloud Pro means", async () => {
    fixture.config = status({ provider: "jev", configured: true, included: true, enabled: true, jobs: { roomRouting: true } });
    fixture.api.mockResolvedValueOnce({ ok: true, latencyMs: 210 });
    click(render().test);
    await flush();
    expect(fixture.api).toHaveBeenLastCalledWith("/api/decider/test", { method: "POST", body: "{}" });
    expect(render().html).toContain("Jev answered in 210 ms.");
    for (const [result, text] of [
      [{ ok: false, reason: "http_error", status: 402 }, "Decisions are included with an active Cloud subscription."],
      [{ ok: false, reason: "rate_limited", status: 429 }, "Your Cloud plan&#x27;s decisions are busy or used up for this month. Try again later."],
      [{ ok: false, reason: "rejected", status: 401 }, "Sagax Cloud did not accept this machine&#x27;s decisions. Try again later."],
    ] as const) {
      fixture.api.mockResolvedValueOnce(result);
      click(render().test);
      await flush();
      expect(render().html).toContain(text);
      expect(render().html).not.toContain("typesafe.ai.");
    }
    // a pasted draft is the person's own key, tested at Jev
    fixture.api.mockResolvedValueOnce({ ok: false, reason: "rejected", status: 401 });
    type(render().input, "tsk_draft");
    click(render().test);
    await flush();
    expect(fixture.api).toHaveBeenLastCalledWith("/api/decider/test", { method: "POST", body: JSON.stringify({ key: "tsk_draft" }) });
    expect(render().html).toContain("Jev rejected this key. Check it at typesafe.ai.");
  });

  it("maps every failure to a fixed sentence", () => {
    expect(deciderFailureText({ reason: "overloaded" })).toBe("Jev is overloaded right now. Try again shortly.");
    expect(deciderFailureText({ reason: "http_error", status: 500 })).toBe("Jev returned an unexpected error (HTTP 500).");
    expect(deciderFailureText({ reason: "something-new" })).toBe("The test did not finish. Try again.");
  });

  // #8129 (D-20261215-039, D-20261215-050): the Source row
  describe("the source of the decisions", () => {
    const OFFICE = { id: "server:office", model: "clef-flash", server: "Office server" };
    const jev = (extra: Partial<NonNullable<ConfigStatus["decider"]>> = {}) =>
      status({ provider: "jev", configured: true, enabled: true, jobs: { roomRouting: true, taskClass: false }, ...extra });
    const local = (extra: Partial<NonNullable<ConfigStatus["decider"]>> = {}) =>
      jev({ provider: "local", sources: [OFFICE], source: { id: OFFICE.id, model: OFFICE.model }, ...extra });
    const options = (node: Node) => node.props.options as Array<PillOption<string>>;
    const choose = (node: Node, value: string) => (node.props.onChange as (value: string) => void)(value);

    it("draws no Source row while no local decision model is announced: the card is as it was", () => {
      fixture.config = jev();
      const before = render();
      expect(before.source).toBeUndefined();
      expect(before.html).not.toContain("Source");
      fixture.config = jev({ sources: [] });
      expect(render().html).toBe(before.html);
    });

    it("offers Jev and each announced model by its announced name, Jev chosen until the person picks", () => {
      fixture.config = jev({ sources: [OFFICE, { id: "computer", model: "clef-mini", server: "" }] });
      const view = render();
      expect(view.html).toContain('data-settings-row="deciderSource"');
      expect(view.html).toContain('data-decider-source="jev"');
      expect(view.source!.props.value).toBe("jev");
      expect(options(view.source!).map(({ label, hint }) => [label, hint])).toEqual([
        ["Jev", "TypeSafe"], ["clef-flash", "Office server"], ["clef-mini", "This computer"],
      ]);
      // on Jev the key, Save, Test and the typesafe.ai link stay where they were, and no note is shown
      expect(view.inputs).toHaveLength(1);
      expect(view.saves).toHaveLength(1);
      expect(view.tests).toHaveLength(1);
      expect(view.html).toContain('href="https://typesafe.ai"');
      expect(view.html).not.toContain("No key needed");
      expect(view.html.indexOf("Source")).toBeLessThan(view.html.indexOf("Jev API key"));
    });

    it("picking a model saves it as the source, and picking Jev goes back to the key", async () => {
      fixture.config = jev({ sources: [OFFICE] });
      fixture.api.mockResolvedValueOnce(local());
      choose(render().source!, "local:0");
      await flush();
      expect(fixture.api).toHaveBeenLastCalledWith("/api/config", { method: "PUT", body: JSON.stringify({ decider: { provider: "local", source: { id: "server:office", model: "clef-flash" } } }) });
      fixture.api.mockResolvedValueOnce(jev({ sources: [OFFICE] }));
      choose(render().source!, "jev");
      await flush();
      expect(fixture.api).toHaveBeenLastCalledWith("/api/config", { method: "PUT", body: JSON.stringify({ decider: { provider: "jev" } }) });
    });

    it("on a local source says who announces it, hides the key, Clear and the link, and puts Test beside the menu", () => {
      fixture.config = local();
      const view = render();
      expect(view.html).toContain('data-decider-source="local"');
      expect(view.source!.props.value).toBe("local:0");
      expect(view.html).toContain("Announced by Office server. No key needed.");
      expect(view.html).toContain("Connected");
      expect(view.inputs).toHaveLength(0);
      expect(view.saves).toHaveLength(0);
      expect(view.html).not.toContain("Jev API key");
      expect(view.html).not.toContain("typesafe.ai");
      expect(view.tests).toHaveLength(1);
      expect(view.test.props.disabled).toBe(false);
      // the switches are untouched: the master, the room job, Auto's sorting off as it starts
      expect(view.master.props.checked).toBe(true);
      expect(view.job.props.checked).toBe(true);
      expect(view.taskClassJob.props.checked).toBe(false);
      expect(view.html.match(/Coming soon/g)).toHaveLength(3);
      // an unnamed server of this computer reads as this computer
      fixture.config = local({ sources: [{ ...OFFICE, id: "computer", server: "" }], source: { id: "computer", model: "clef-flash" } });
      expect(render().html).toContain("Announced by This computer. No key needed.");
    });

    it("Test asks the chosen source and names the model in the verdict, never Jev", async () => {
      fixture.config = local();
      fixture.api.mockResolvedValueOnce({ ok: true, latencyMs: 940 });
      click(render().test);
      await flush();
      expect(fixture.api).toHaveBeenLastCalledWith("/api/decider/test", { method: "POST", body: "{}" });
      expect(render().html).toContain("clef-flash answered in 940 ms.");
      fixture.api.mockResolvedValueOnce({ ok: false, reason: "timeout" });
      click(render().test);
      await flush();
      const failed = render().html;
      expect(failed).toContain("clef-flash did not give an answer Sagax could use. Check that its server is running.");
      expect(failed).not.toContain("Jev did not answer");
    });

    // #8182's review: two servers that announce the same model name are two rows
    it("two servers that announce the same model name are two rows: the chosen one is shown and saved by its server", async () => {
      const A = { id: "computer", model: "clef-flash", server: "Office server", endpoint: "deskab12cdoffice" };
      const B = { id: "computer", model: "clef-flash", server: "Den server", endpoint: "deskab12cdden" };
      fixture.config = local({ sources: [A, B], source: { id: B.id, model: B.model, endpoint: B.endpoint } });
      const view = render();
      expect(options(view.source!).map(({ label, hint }) => [label, hint])).toEqual([["Jev", "TypeSafe"], ["clef-flash", "Office server"], ["clef-flash", "Den server"]]);
      expect(view.source!.props.value).toBe("local:1");
      expect(view.html).toContain("Announced by Den server. No key needed.");
      fixture.api.mockResolvedValueOnce(fixture.config);
      choose(view.source!, "local:1");
      await flush();
      expect(fixture.api).toHaveBeenLastCalledWith("/api/config", { method: "PUT", body: JSON.stringify({ decider: { provider: "local", source: { id: "computer", model: "clef-flash", endpoint: "deskab12cdden" } } }) });
      // the chosen server gone while the other still announces the name: it stays named, as gone
      fixture.config = local({ sources: [A], source: { id: B.id, model: B.model, endpoint: B.endpoint }, configured: false, enabled: false });
      const gone = render();
      expect(gone.source!.props.value).toBe("local:1");
      expect(gone.html).toContain("clef-flash is no longer announced.");
      expect(gone.html).not.toContain("Announced by");
    });

    it("a save the server refuses because the model is not announced reads in the person's language", async () => {
      fixture.config = jev({ sources: [OFFICE] });
      fixture.api.mockRejectedValueOnce(Object.assign(new Error("server words"), { body: { code: "decider_source_gone" } }));
      choose(render().source!, "local:0");
      await flush();
      expect(render().html).toContain("This decision model is not announced right now. Pick another source.");
      expect(render().html).not.toContain("server words");
      const { t } = await import("@/lib/i18n");
      expect(t("decider.source.notAnnounced")).toBe("This decision model is not announced right now. Pick another source.");
      const fr = (await import("@/locales/fr.json")).default as Record<string, string>;
      expect(fr["decider.source.notAnnounced"]).toBe("Ce modèle de décision n'est pas annoncé en ce moment. Choisis une autre source.");
    });

    it("a chosen model that is no longer announced stays named, says so in the card's state, and can be left for Jev", () => {
      fixture.config = local({ sources: [], configured: false, enabled: false });
      const view = render();
      expect(view.source!.props.value).toBe("local:0");
      expect(options(view.source!).map(({ label }) => label)).toEqual(["Jev", "clef-flash"]);
      expect(view.html).toContain("clef-flash is no longer announced. The usual rules decide until it is back.");
      expect(view.html).not.toContain("Announced by");
      expect(view.html).not.toContain("Add a key under Details");
      expect(view.master.props.disabled).toBe(true);
      expect(view.test.props.disabled).toBe(true);
      expect(view.inputs).toHaveLength(0);
    });
  });
});
