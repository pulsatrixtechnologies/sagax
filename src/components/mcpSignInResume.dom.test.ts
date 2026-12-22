// @vitest-environment happy-dom
// The settings' Test on a server whose sign-in was left half-way: the card
// offers to resume it, and the test runs again once the sign-in lands.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { mcpDetail } from "./PluginsPanel.tsx-parts/detailBuilders";
import { useMcpServers, type McpServers } from "./useMcpServers";
import { SIGN_IN_POLL_MS } from "./mcpServersModel";

const requests: string[] = [];
let pending = false;
let status = { auth: "required", pending: true };
let signedIn = false;
/** When set, the next test answers only once this resolves, with what it saw when it was asked. */
let holdTest: Promise<void> | null = null;
const listing = () => ({
  servers: [{ name: "notes", type: "http", url: "https://mcp.example.test/mcp", headerKeys: [], enabled: true,
    auth: signedIn ? "connected" : "required", ...(pending ? { authPending: true } : {}) }],
});
vi.mock("@/state/store", () => ({
  api: async (path: string) => {
    requests.push(path);
    if (path.endsWith("/test")) {
      const answer = signedIn ? { ok: true, tools: [{ name: "read_notes" }] } : { ok: false, auth: "required", error: "This server needs you to sign in.", ...(pending ? { signInPending: true } : {}) };
      const held = holdTest;
      holdTest = null;
      await held;
      return answer;
    }
    if (path.endsWith("/oauth/start")) return { authorizationUrl: "https://auth.example.test/authorize", redirectUri: "http://127.0.0.1/cb" };
    if (path.includes("/oauth/status")) return status;
    return listing();
  },
  useStore: () => ({ state: {}, dispatch: () => {} }),
}));

let root: Root;
let mcp: McpServers;
function Probe() {
  mcp = useMcpServers();
  return null;
}
const button = () => (mcpDetail({ id: "notes", kind: "mcp", source: "custom" } as never, { mcp, mcpAccountDraft: null, setMcpAccountDraft: () => {}, openGithub: () => {} } as never)
  .accountAction as { props: { label: string; busy: boolean; disabled: boolean } }).props;

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  requests.length = 0;
  pending = false;
  signedIn = false;
  holdTest = null;
  status = { auth: "required", pending: true };
  (window as unknown as { ogb: unknown }).ogb = { openExternal: async () => {} };
  root = createRoot(document.createElement("div"));
  await act(async () => { root.render(createElement(Probe)); });
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Test on a server with an unfinished sign-in", () => {
  it("offers to resume it, resumes it, and runs the test again", async () => {
    await act(async () => { await mcp.signIn(mcp.servers![0]!); });
    expect(button()).toMatchObject({ label: "Sign in", busy: true });

    pending = true;
    await act(async () => { await mcp.test(mcp.servers![0]!); });
    expect(button()).toMatchObject({ label: "Resume sign-in", busy: false, disabled: false });

    await act(async () => { await mcp.signIn(mcp.servers![0]!); });
    signedIn = true;
    pending = false;
    status = { auth: "connected", pending: false };
    await act(async () => { await vi.advanceTimersByTimeAsync(SIGN_IN_POLL_MS); });
    expect(requests.filter((path) => path.endsWith("/test"))).toHaveLength(2);
    expect(mcp.probe.notes).toMatchObject({ ok: true, tools: [{ name: "read_notes" }] });
  });

  it("follows a sign-in this panel did not start (reopened), and runs the test again once it lands", async () => {
    // reloaded: the list says one is waiting, and nothing here is watching it
    pending = true;
    await act(async () => { await mcp.load(); });
    expect(button()).toMatchObject({ label: "Resume sign-in", busy: false });
    await act(async () => { await mcp.test(mcp.servers![0]!); });

    signedIn = true;
    pending = false;
    status = { auth: "connected", pending: false };
    await act(async () => { await vi.advanceTimersByTimeAsync(SIGN_IN_POLL_MS); });
    expect(requests.filter((path) => path.endsWith("/test"))).toHaveLength(2);
    expect(requests).toContain("/api/mcp/servers/notes/oauth/status?account=default");
    expect(mcp.probe.notes).toMatchObject({ ok: true });
    expect(mcp.waiting.notes).toBeUndefined();
    expect(button().label).not.toMatch(/sign in|sign-in/i);
  });

  it("runs a test again when the sign-in landed before its answer came back", async () => {
    await act(async () => { await mcp.signIn(mcp.servers![0]!); });
    let release!: () => void;
    holdTest = new Promise((resolve) => { release = resolve; });
    let testing!: Promise<void>;
    await act(async () => { testing = mcp.test(mcp.servers![0]!); });
    signedIn = true;
    status = { auth: "connected", pending: false };
    await act(async () => { await vi.advanceTimersByTimeAsync(SIGN_IN_POLL_MS); });
    await act(async () => { release(); await testing; });
    expect(requests.filter((path) => path.endsWith("/test"))).toHaveLength(2);
    expect(mcp.probe.notes).toMatchObject({ ok: true });
    expect(mcp.busy).toBeNull();
  });

  it("says the sign-in was not completed when the waiting one expires", async () => {
    await act(async () => { await mcp.signIn(mcp.servers![0]!); });
    status = { auth: "required", pending: false };
    await act(async () => { await vi.advanceTimersByTimeAsync(SIGN_IN_POLL_MS); });
    expect(mcp.oauthError.notes).toEqual({ key: "mcp.oauth.timedOut" });
  });

  it("says nothing when the server no longer asks for a sign-in", async () => {
    await act(async () => { await mcp.signIn(mcp.servers![0]!); });
    status = { auth: "none", pending: false };
    await act(async () => { await vi.advanceTimersByTimeAsync(SIGN_IN_POLL_MS); });
    expect(mcp.oauthError.notes).toBeUndefined();
  });
});
