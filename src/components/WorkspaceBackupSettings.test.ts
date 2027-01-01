import { Children, createElement, isValidElement, type EffectCallback, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ESSENTIALS_WARNING, type WorkspaceBackupSummary } from "../../shared/workspace-backup";

const fixture = vi.hoisted(() => ({ hidden: false, values: [] as unknown[], index: 0, effects: [] as EffectCallback[], api: vi.fn() }));
vi.mock("@/lib/ui-layout/preference", async original => {
  const actual = await original<typeof import("@/lib/ui-layout/preference")>();
  return { ...actual, useUiLayout: () => {
    const layout = actual.defaultUiLayout();
    if (fixture.hidden) layout.zones.backupOptions = { order: ["password"], hidden: ["scope"] };
    return layout;
  } };
});
vi.mock("react", async (original) => ({ ...await original<typeof import("react")>(),
  useState: (initial: unknown) => {
    const index = fixture.index++;
    if (!(index in fixture.values)) fixture.values[index] = typeof initial === "function" ? initial() : initial;
    return [fixture.values[index], (next: unknown) => { fixture.values[index] = typeof next === "function" ? next(fixture.values[index]) : next; }];
  },
  useEffect: (effect: EffectCallback) => { fixture.effects.push(effect); },
}));
vi.mock("@/state/store", () => ({
  api: fixture.api,
  // No viewer: the admin and solo path stays allowed. useStore must not call
  // useState, or the form's captured hook indexes shift.
  useStore: () => ({ state: { config: null }, dispatch: vi.fn() }),
}));
import { WorkspaceBackupRecovery, WorkspaceBackupRestartNotice, WorkspaceBackupSettings, WorkspaceBackupSummaryView } from "./WorkspaceBackupSettings";

type Node = ReactElement<{ children?: ReactNode; type?: string; disabled?: boolean; value?: string; onChange?: (event: unknown) => void; onSubmit?: (event: unknown) => void; onClick?: () => void }>;
function nodes(value: ReactNode): Node[] {
  if (!isValidElement(value)) return [];
  const node = value as Node;
  // A settings row (DescribedRow) carries what it opens in `below`, and a
  // group its heading's extras in `accessory`: walk them too.
  const extra = node.props as { below?: ReactNode; accessory?: ReactNode };
  return [node, ...Children.toArray(node.props.children).flatMap(nodes), ...Object.values((node.props as { items?: Record<string, ReactNode> }).items ?? {}).flatMap(nodes), ...nodes(extra.below), ...nodes(extra.accessory)];
}
function render(recovery: boolean | "restart" | "server" = false) {
  fixture.index = 0; fixture.effects = [];
  let tree: ReactNode;
  function Capture() {
    if (recovery === "restart") { tree = WorkspaceBackupRestartNotice(); return tree; }
    if (recovery === "server") { tree = WorkspaceBackupRestartNotice({ serverRestarts: true }); return tree; }
    if (recovery) { tree = WorkspaceBackupRecovery({ children: createElement("p", null, "Normal app") }); return tree; }
    // The settings export returns null for a member, or the form element.
    // Call the form here so its inputs stay on the captured tree and its
    // useState indexes stay where these tests left them.
    const gate = WorkspaceBackupSettings() as ReactElement<object> | null;
    const Form = gate && typeof gate.type === "function" ? gate.type as (props: object) => ReactNode : null;
    tree = Form && gate ? Form(gate.props) : gate;
    return tree;
  }
  const html = renderToStaticMarkup(createElement(Capture));
  return { html, nodes: nodes(tree) };
}
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
// Status polls that give up on their own: a request left hanging by a restart must not end the wait.
const timedStatusPolls = () => fixture.api.mock.calls
  .filter(([path, init]) => path === "/api/workspace-backup/status" && (init as { timeoutMs?: number })?.timeoutMs === 10_000).length;
const submit = (form: Node) => form.props.onSubmit!({ preventDefault: vi.fn() });
const change = (input: Node, value: string) => input.props.onChange!({ target: { value } });
const summary: WorkspaceBackupSummary = { format: "openmaus.workspace-backup", version: 1, id: "archive-id", createdAt: "2026-09-11T00:00:00Z", appVersion: "0.1.71", files: 9, directories: 3, bytes: 1234, bots: 2, groups: 1, threads: 4, messages: 8, warnings: ["Fixture warning"], exclusions: ["Saved account credentials and connections", "External CLI sign-ins"] };
let storage: Map<string, string>;
beforeEach(() => {
  fixture.hidden = false; fixture.values = []; fixture.index = 0; fixture.effects = []; fixture.api.mockReset();
  storage = new Map();
  vi.stubGlobal("localStorage", { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key) });
  vi.stubGlobal("window", { location: { reload: vi.fn() } });
});
afterEach(() => vi.unstubAllGlobals());
async function ready() { fixture.api.mockResolvedValueOnce({ busy: false }); render(); fixture.effects[0](); await flush(); }
/** One card, two actions (2026-10-14): each opens its own form in place. */
const openForm = (action: "export" | "import") => (render().nodes.find((node) => (node.props as Record<string, unknown>)["data-backup-action"] === action)!.props.onClick as () => void)();

describe("Settings full backups", () => {
  it("is one card with two actions, the details folded behind What is included", () => {
    const html = render().html;
    expect(html).toContain('data-settings-card="backups"');
    expect(html).not.toContain("data-open=");
    expect(html).toContain('data-backup-action="export"');
    expect(html).toContain('data-backup-action="import"');
    expect(html).toContain("<details");
    // no form until an action is chosen
    expect(html).not.toContain('type="password"');
    expect(html).not.toContain('type="file"');
  });

  it("shows a native file input, password fields and validated summary with warnings", () => {
    openForm("export");
    let html = render().html;
    expect(html.match(/type="password"/g)).toHaveLength(2);
    expect(html).toContain("at least 12 characters");
    openForm("import");
    html = render().html;
    expect(html).toContain('type="file" accept=".sagaxbackup"');
    expect(html.match(/type="password"/g)).toHaveLength(1);
    expect(html).toContain("remote VM disks");
    expect(html).toContain("Saved account credentials and connections are not included");
    expect(html).toContain("existing credentials on the destination stay unchanged");
    expect(html).toContain("not automatically redacted");
    expect(html).not.toContain("Replace installation");
    const preview = renderToStaticMarkup(createElement(WorkspaceBackupSummaryView, { summary }));
    for (const text of ["Validated backup", "0.1.71", "Bots", "Threads", "Messages", "Fixture warning", "External CLI sign-ins"]) expect(preview).toContain(text);
  });

  it("names the essentials scope at restore, and limits replacement to the included data", () => {
    openForm("import");
    fixture.values[9] = { id: summary.id, summary: { ...summary, scope: "essentials", warnings: [ESSENTIALS_WARNING] } };
    const html = render().html;
    expect(html).toContain("Backups");
    expect(html.match(/Restore a backup/g)).toHaveLength(1);
    expect(html).toContain("Replaces only the data in this backup.");
    expect(html).toContain("Essentials backups omit");
    expect(html).toContain("Only the included data");
    expect(html).not.toMatch(/replaces everything|full backup/i);
    fixture.values[9] = { id: summary.id, summary };
    expect(render().html).toContain("Full backup");
    expect(render().html).toContain("Replaces everything here, once the file is checked.");
    expect(render().html).toContain("This replaces everything");
  });

  it("lists what to reconnect, by category with counts only, in the preview and after the restore", async () => {
    const reconnect = { engines: { count: 3, people: 2 }, credentialVault: { count: 1, people: 1 }, github: { count: 2 }, phones: { count: 1 } };
    const preview = renderToStaticMarkup(createElement(WorkspaceBackupSummaryView, { summary: { ...summary, reconnect } }));
    expect(preview).toContain("data-backup-reconnect");
    expect(preview).toContain("Reconnect after the restore");
    expect(preview).toContain("This backup holds no secret");
    expect(preview).toContain("Engine sign-ins (Claude, Codex, Grok and the others), each person for themselves: 3 (people: 2)");
    expect(preview).toContain("Credential vaults: 1 (people: 1)");
    expect(preview).toContain("GitHub and Git tokens: 2");
    expect(preview).toContain('data-reconnect="phones"');
    expect(preview).not.toContain('data-reconnect="mcp"');
    // the engines line comes first, in the app's order
    expect(preview.indexOf('data-reconnect="engines"')).toBeLessThan(preview.indexOf('data-reconnect="github"'));
    // an archive made before the list: no list
    expect(renderToStaticMarkup(createElement(WorkspaceBackupSummaryView, { summary }))).not.toContain("data-backup-reconnect");
    // after the restore, Settings > Backups says it again from the server's receipt
    fixture.api.mockResolvedValueOnce({ busy: false, lastRestoreId: "stage", lastRestoreReconnect: reconnect });
    render(); fixture.effects[0](); await flush();
    const html = render().html;
    expect(html).toContain("Reconnect after your last restore");
    expect(html).toContain("GitHub and Git tokens: 2");
  });

  it("replaces the write wait with preparation and then the download destination", async () => {
    await ready();
    openForm("export");
    for (const input of render().nodes.filter(node => node.props.type === "password")) change(input, "example archive phrase");
    const link = { click: vi.fn(), remove: vi.fn() };
    vi.stubGlobal("document", { createElement: () => link, body: { append: vi.fn() } });
    fixture.api.mockResolvedValueOnce({ state: "waiting" }).mockResolvedValueOnce({ state: "running" })
      .mockResolvedValueOnce({ state: "ready", id: "demo", filename: "private/folder/demo.sagaxbackup" });
    vi.useFakeTimers();
    try {
      submit(render().nodes.find(node => node.type === "form")!);
      await flush();
      expect(render().html).toContain("Waiting for files to finish saving");
      await vi.advanceTimersToNextTimerAsync();
      expect(render().html).not.toContain("Waiting for files");
      expect(render().html).toContain("Creating encrypted backup");
      await vi.advanceTimersToNextTimerAsync();
      const html = render().html;
      expect(html).toContain("Check your downloads for demo.sagaxbackup");
      expect(html).not.toContain("private/folder");
      expect(html).not.toContain("Creating encrypted backup");
      expect(link.click).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });

  it("tracks the open export choice in help and drops it when Customize hides the switch", async () => {
    await ready();
    openForm("export");
    render().nodes.find(node => (node.props as Record<string, unknown>)["aria-label"] === "Essentials only")!.props.onClick!();
    const help = () => render().nodes.find(node => "data-backup-included" in node.props)!;
    expect.soft(renderToStaticMarkup(help())).toContain("Essentials backups omit");
    fixture.hidden = true;
    expect(render().html).toContain("Export full backup");
    expect(renderToStaticMarkup(help())).not.toContain("Essentials backups omit");
  });

  it.each(["full", "essentials", "hidden", "hiddenDuringExport"])("exports encrypted state by POST without putting the password in a URL or storage (%s)", async (mode) => {
    const essentials = mode === "essentials" || mode === "hiddenDuringExport";
    await ready();
    storage.set("omb-drafts", "private draft"); storage.set("auth-token", "not exported"); storage.set("omb-webhook-credentials", "not exported either");
    openForm("export");
    let view = render();
    expect(view.html).toContain("Essentials only");
    expect(view.html).toContain("Export full backup");
    if (mode !== "full") {
      view.nodes.find(node => (node.props as Record<string, unknown>)["aria-label"] === "Essentials only")!.props.onClick!();
      view = render();
      expect(view.html).toContain("Export essentials");
      expect(view.html).not.toContain("Export full backup");
    }
    if (mode === "hidden") {
      fixture.hidden = true;
      view = render();
      expect(view.html).not.toContain("Essentials only");
    }
    const passwords = view.nodes.filter((node) => node.type === "input" && node.props.type === "password");
    change(passwords[0], "correct horse battery"); change(passwords[1], "correct horse battery");
    view = render();
    const link = { href: "", download: "", click: vi.fn(), remove: vi.fn() };
    vi.stubGlobal("document", { createElement: () => link, body: { append: vi.fn() } });
    fixture.api.mockResolvedValueOnce({ state: "ready", id: "download-id", filename: "fixture.sagaxbackup" });
    const form = view.nodes.find((node) => node.type === "form")!;
    submit(form); submit(form);
    if (mode === "hiddenDuringExport") {
      fixture.hidden = true;
      render();
    }
    await flush();
    if (mode === "hiddenDuringExport") expect(render().html).not.toContain(link.href);
    expect(fixture.api).toHaveBeenCalledTimes(2); // one status, one export
    const [path, init] = fixture.api.mock.calls[1];
    expect(path).toMatch(/^\/api\/workspace-backup\/export-jobs\/[a-f0-9-]{36}$/);
    expect(JSON.parse(init.body)).toEqual({ ...(essentials ? { scope: "essentials" } : {}), password: "correct horse battery", clientState: { "omb-drafts": "private draft" } });
    expect(link.href).toBe("/api/workspace-backup/download/download-id");
    expect(link.download).toBe("fixture.sagaxbackup");
    expect(link.click).toHaveBeenCalledOnce();
    expect([...storage.values()]).not.toContain("correct horse battery");
    expect(render().html).not.toContain('value="correct horse battery"');
  });

  it("uploads a raw file, validates it, and requires exact REPLACE with the staged ID", async () => {
    await ready();
    // An older .ombbackup name still uploads. The server reads the bytes, not the extension.
    const file = new File(["encrypted fixture"], "fixture.ombbackup");
    openForm("import");
    render().nodes.find((node) => node.props.type === "file")!.props.onChange!({ target: { files: [file] } });
    let view = render();
    change(view.nodes.filter((node) => node.props.type === "password")[0], "correct horse battery");
    fixture.api.mockResolvedValueOnce({ received: file.size, total: file.size, complete: true }).mockResolvedValueOnce({ state: "ready", id: "stage-id", summary });
    submit(render().nodes.filter((node) => node.type === "form")[0]); await flush();
    // The raw bytes now travel in a PUT. Only the job gets the password.
    const [path, part] = fixture.api.mock.calls[1];
    expect(path).toMatch(/^\/api\/workspace-backup\/uploads\/[a-f0-9-]{36}\?offset=0&total=/);
    expect(part).toMatchObject({ method: "PUT", headers: { "content-type": "application/octet-stream" } });
    expect(await part.body.text()).toBe(await file.text());
    expect(fixture.api.mock.calls[2][0]).toContain("/preview-jobs/");
    const uploadId = path.split("?")[0].split("/").at(-1);
    expect(JSON.parse(fixture.api.mock.calls[2][1].body)).toEqual({ id: uploadId, password: "correct horse battery" });
    view = render();
    const replace = () => render().nodes.find((node) => node.type === "button" && node.props.children === "Replace installation")!;
    expect(replace().props.disabled).toBe(true);
    const confirm = view.nodes.filter((node) => node.type === "input" && !node.props.type)[0];
    change(confirm, "replace"); expect(replace().props.disabled).toBe(true);
    change(confirm, "REPLACE"); expect(replace().props.disabled).toBe(false);
    fixture.api.mockResolvedValueOnce({ restartRequired: true, restoreId: "stage-id" });
    replace().props.onClick!(); await flush();
    expect(JSON.parse(fixture.api.mock.calls[3][1].body)).toEqual({ id: "stage-id", confirmation: "REPLACE" });
    expect(storage.get("omb-pending-workspace-restore")).toBe("stage-id");
    expect(render().html).toContain("Fully quit Sagax");
  });

  it("does not offer a replacement after failed password validation", async () => {
    await ready();
    openForm("import");
    const file = new File(["archive"], "sample.sagaxbackup");
    render().nodes.find((node) => node.props.type === "file")!.props.onChange!({ target: { files: [file] } });
    change(render().nodes.filter((node) => node.props.type === "password")[0], "wrong password");
    fixture.api.mockResolvedValueOnce({ received: file.size, total: file.size, complete: true }).mockResolvedValueOnce({ state: "failed", error: "Wrong password" });
    submit(render().nodes.filter((node) => node.type === "form")[0]); await flush();
    const html = render().html;
    expect(html).toContain('role="alert"'); expect(html).toContain("Wrong password"); expect(html).not.toContain("Replace installation");
  });

  it("reuploads the selected file if its upload or validated stage expires", async () => {
    await ready();
    const file = new File(["archive"], "file.ombbackup");
    openForm("import");
    render().nodes.find((node) => node.props.type === "file")!.props.onChange!({ target: { files: [file] } });
    const validate = async () => { change(render().nodes.filter((node) => node.props.type === "password")[0], "correct horse battery"); submit(render().nodes.filter((node) => node.type === "form")[0]); await flush(); };
    const expired = Object.assign(new Error("Backup expired; upload again"), { status: 404 });
    fixture.api.mockResolvedValueOnce({ received: file.size, total: file.size, complete: true }).mockRejectedValueOnce(expired);
    await validate();
    fixture.api.mockResolvedValueOnce({ received: file.size, total: file.size, complete: true }).mockResolvedValueOnce({ state: "ready", id: "stage-old", summary });
    await validate();
    change(render().nodes.find((node) => node.type === "input" && !node.props.type)!, "REPLACE");
    fixture.api.mockRejectedValueOnce(expired);
    render().nodes.find((node) => node.type === "button" && node.props.children === "Replace installation")!.props.onClick!(); await flush();
    expect(render().html).not.toContain("Validated backup");
    fixture.api.mockResolvedValueOnce({ received: file.size, total: file.size, complete: true }).mockResolvedValueOnce({ state: "ready", id: "stage-final", summary });
    await validate();
    expect(fixture.api.mock.calls.filter(([path]) => path.includes("/uploads/"))).toHaveLength(3);
    expect(render().html).toContain("Validated backup");
  });

  it("does not restore client state before restart, then replaces only the initiating browser's allowlist", async () => {
    storage.set("omb-pending-workspace-restore", "stage-id"); storage.set("omb-drafts", "old"); storage.set("auth-token", "keep");
    fixture.api.mockResolvedValueOnce({ busy: true, pendingRestore: true });
    expect(render(true).html).not.toContain("Continue without restoring drafts");
    fixture.effects[0](); await flush();
    expect(render(true).html).toContain("Fully quit Sagax");
    expect(render(true).html).not.toContain("Continue without restoring drafts");
    expect(fixture.api).toHaveBeenCalledOnce(); expect(storage.get("omb-drafts")).toBe("old");
    fixture.values = [];
    fixture.api.mockResolvedValueOnce({ busy: false, lastRestoreId: "stage-id" }).mockResolvedValueOnce({ clientState: { "omb-drafts": "restored" } });
    render(true); fixture.effects[0](); await flush();
    expect(storage.get("omb-drafts")).toBe("restored"); expect(storage.get("auth-token")).toBe("keep");
    expect(storage.has("omb-pending-workspace-restore")).toBe(false); expect(window.location.reload).toHaveBeenCalledOnce();
  });

  it("offers a real desktop restart without clearing the restore marker or drafts, once only", async () => {
    const relaunch = vi.fn().mockResolvedValue(true);
    vi.stubGlobal("window", { ...window, ogb: { relaunch } });
    storage.set("omb-pending-workspace-restore", "stage-id"); storage.set("omb-drafts", "keep");
    fixture.api.mockResolvedValueOnce({ busy: true, pendingRestore: true });
    render(true); fixture.effects[0](); await flush();
    expect(render(true).html).toContain("Restart and restore");
    expect(render(true).html).not.toContain(">Retry<");
    fixture.values = [];
    const restart = render("restart").nodes.find(node => node.type === "button")!;
    restart.props.onClick!(); restart.props.onClick!(); await flush();
    expect(relaunch).toHaveBeenCalledOnce();
    expect(render("restart").nodes.find(node => node.type === "button")!.props.disabled).toBe(true);
    expect(storage.get("omb-pending-workspace-restore")).toBe("stage-id");
    expect(storage.get("omb-drafts")).toBe("keep");
    expect(window.location.reload).not.toHaveBeenCalled();
  });

  it.each([false, new Error("Fixture restart unavailable")])("keeps recovery intact and offers a retry when native restart fails (%s)", async result => {
    const relaunch = result === false ? vi.fn().mockResolvedValue(false) : vi.fn().mockRejectedValue(result);
    vi.stubGlobal("window", { ...window, ogb: { relaunch } });
    storage.set("omb-pending-workspace-restore", "stage-id");
    render("restart").nodes.find(node => node.type === "button")!.props.onClick!(); await flush();
    const view = render("restart");
    expect(view.html).toContain("Could not restart Sagax");
    expect(view.nodes.find(node => node.type === "button")!.props.disabled).toBe(false);
    expect(storage.get("omb-pending-workspace-restore")).toBe("stage-id");
    expect(window.location.reload).not.toHaveBeenCalled();
  });

  it.each([undefined, { relaunch: vi.fn(), remoteClient: { active: true } }])("never restarts the local app for a browser or remote workspace", bridge => {
    window.ogb = bridge as Window["ogb"];
    const view = render("restart");
    expect(view.html).toContain("restart the server process");
    expect(view.html).not.toContain("Restart and restore");
    expect(view.nodes.filter(node => node.type === "button")).toHaveLength(0);
  });

  it("retains the server-status retry for browser recovery", async () => {
    storage.set("omb-pending-workspace-restore", "stage-id");
    fixture.api.mockResolvedValueOnce({ busy: true, pendingRestore: true });
    render(true); fixture.effects[0](); await flush();
    expect(render(true).html).toContain(">Retry<");
    expect(render(true).html).not.toContain("Restart and restore");
  });

  it("never imports a different restore's browser state", async () => {
    storage.set("omb-pending-workspace-restore", "my-stage"); storage.set("omb-drafts", "keep");
    fixture.api.mockResolvedValueOnce({ busy: false, lastRestoreId: "another-stage" });
    render(true); fixture.effects[0](); await flush();
    expect(fixture.api).toHaveBeenCalledOnce();
    expect(render(true).html).toContain("Normal app");
    expect(storage.get("omb-drafts")).toBe("keep");
    expect(storage.has("omb-pending-workspace-restore")).toBe(false);
    expect(window.location.reload).not.toHaveBeenCalled();
  });

  it("keeps the normal app gated and its old drafts intact on recovery failure", async () => {
    storage.set("omb-pending-workspace-restore", "stage-id"); storage.set("omb-drafts", "keep");
    fixture.api.mockResolvedValueOnce({ busy: false, lastRestoreId: "stage-id" }).mockRejectedValueOnce(new Error("Fixture unavailable"));
    render(true); fixture.effects[0](); await flush();
    const html = render(true).html;
    expect(html).toContain("Fixture unavailable"); expect(html).toContain("Retry"); expect(html).not.toContain("Normal app");
    expect(storage.get("omb-drafts")).toBe("keep"); expect(storage.get("omb-pending-workspace-restore")).toBe("stage-id");
    expect(window.location.reload).not.toHaveBeenCalled();
  });

  it.each([401, 403])("explicitly returns to normal bootstrap after a %s without changing browser state", async (status) => {
    storage.set("omb-pending-workspace-restore", "stage-id");
    storage.set("omb-drafts", "keep drafts"); storage.set("omb-draft-attachments", "keep attachments");
    storage.set("omb-skin", "keep preferences"); storage.set("auth-token", "keep session");
    const before = new Map(storage);
    if (status === 403) fixture.api.mockResolvedValueOnce({ busy: false, lastRestoreId: "stage-id" });
    fixture.api.mockRejectedValueOnce(Object.assign(new Error("Sign-in required"), { status }));
    render(true); fixture.effects[0](); await flush();
    const view = render(true);
    expect(view.html).toContain("Retry"); expect(view.html).toContain("This does not undo the installation restore.");
    expect(view.html).not.toContain("Normal app");
    expect(storage).toEqual(before); expect(window.location.reload).not.toHaveBeenCalled();
    view.nodes.find((node) => node.type === "button" && node.props.children === "Continue without restoring drafts")!.props.onClick!();
    before.delete("omb-pending-workspace-restore");
    expect(storage).toEqual(before);
    expect(window.location.reload).toHaveBeenCalledOnce();
    expect(render(true).html).not.toContain("Normal app"); // bootstrap, not a direct authentication bypass
    expect(fixture.api).toHaveBeenCalledTimes(status === 401 ? 1 : 2);
  });

  it("keeps recovery gated if its marker cannot be cleared", async () => {
    storage.set("omb-pending-workspace-restore", "stage-id"); storage.set("omb-drafts", "keep");
    fixture.api.mockRejectedValueOnce(new Error("Sign-in required"));
    render(true); fixture.effects[0](); await flush();
    vi.spyOn(localStorage, "removeItem").mockImplementation(() => { throw new Error("Storage unavailable"); });
    render(true).nodes.find((node) => node.type === "button" && node.props.children === "Continue without restoring drafts")!.props.onClick!();
    expect(render(true).html).toContain("Storage unavailable"); expect(render(true).html).not.toContain("Normal app");
    expect(storage.get("omb-drafts")).toBe("keep"); expect(storage.get("omb-pending-workspace-restore")).toBe("stage-id");
    expect(window.location.reload).not.toHaveBeenCalled();
  });

  it("keeps waiting out a self-restarting server when one status poll hangs, then carries on", async () => {
    vi.useFakeTimers();
    try {
      storage.set("omb-pending-workspace-restore", "stage-id"); storage.set("omb-drafts", "keep");
      fixture.api.mockResolvedValue({ busy: false, pendingRestore: true, restarts: true });
      const first = render("server");
      expect(first.html).toContain("is restarting to finish it");
      expect(first.nodes.filter((node) => node.type === "button")).toHaveLength(0);
      const stop = fixture.effects[0]() as () => void;
      await vi.advanceTimersByTimeAsync(3_000);
      expect(timedStatusPolls()).toBe(1);
      fixture.api.mockRejectedValueOnce(new DOMException("The operation timed out.", "TimeoutError"));
      await vi.advanceTimersByTimeAsync(3_000);
      // The hung poll gave up: the next one runs, the marker and the wait both stay.
      expect(timedStatusPolls()).toBe(2);
      expect(render("server").html).toContain("is restarting to finish it");
      expect(window.location.reload).not.toHaveBeenCalled();
      expect(storage.get("omb-pending-workspace-restore")).toBe("stage-id");
      fixture.api.mockResolvedValueOnce({ busy: false, pendingRestore: false, lastRestoreId: "stage-id" });
      await vi.advanceTimersByTimeAsync(3_000);
      expect(timedStatusPolls()).toBe(3);
      expect(window.location.reload).toHaveBeenCalledOnce();
      stop();
    } finally { vi.useRealTimers(); }
  });

  it("says so when the app's own wait for a restarting server hangs on one poll", async () => {
    vi.useFakeTimers();
    try {
      storage.set("omb-pending-workspace-restore", "stage-id"); storage.set("omb-drafts", "keep");
      fixture.api.mockResolvedValueOnce({ busy: false, pendingRestore: true, restarts: true })
        .mockRejectedValueOnce(new DOMException("The operation timed out.", "TimeoutError"));
      render(true); fixture.effects[0](); await flush();
      await vi.advanceTimersByTimeAsync(1_000);
      await flush();
      // A poll that never answers ends as an error the person can act on, never a silent gate.
      expect(timedStatusPolls()).toBe(2);
      const view = render(true);
      expect(view.html).toContain("Retry"); expect(view.html).toContain("Continue without restoring drafts");
      expect(view.html).not.toContain("Normal app");
      expect(storage.get("omb-pending-workspace-restore")).toBe("stage-id");
      expect(window.location.reload).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });
});
