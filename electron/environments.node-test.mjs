import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const env = require("./environments.cjs");

test("origins are bare http(s) origins, nothing else", () => {
  assert.equal(env.normalizeOrigin("https://mini.tail1234.ts.net/pair#code=x"), "https://mini.tail1234.ts.net");
  assert.equal(env.normalizeOrigin("http://192.168.1.20:8799"), "http://192.168.1.20:8799");
  assert.equal(env.normalizeOrigin("HTTPS://Mini.Example:443/"), "https://mini.example");
  for (const bad of ["ftp://x", "mini.example", "https://user:pw@host", "", 42, null]) assert.equal(env.normalizeOrigin(bad), null, String(bad));
});

test("a pairing link keeps its code in the hash; a code anywhere else is refused", () => {
  assert.deepEqual(env.parsePairingLink("https://mini.example/pair#code=ABCD-EFGH-JKLM"), {
    origin: "https://mini.example",
    code: "ABCD-EFGH-JKLM",
    url: "https://mini.example/pair#code=ABCD-EFGH-JKLM",
  });
  assert.deepEqual(env.parsePairingLink("  https://mini.example  "), { origin: "https://mini.example", code: null, url: "https://mini.example" });
  assert.equal(env.parsePairingLink("https://mini.example/?code=ABCD"), null);
  assert.equal(env.parsePairingLink("not a link"), null);
});

test("self-hosted pairing supports custom HTTPS and Cloudflare names without Tailscale", () => {
  for (const origin of ["https://bots.example.com", "https://example.trycloudflare.com", "https://c-example.openmausbot.com"]) {
    const link = `${origin}/pair#code=ABCD-EFGH-JKLM`;
    assert.deepEqual(env.parsePairingLink(link), {
      origin, code: "ABCD-EFGH-JKLM", url: link,
    });
    const saved = env.withEnvironment({ environments: [], activeId: "local" }, { origin, name: "My server" }, () => "fixture");
    assert.equal(saved.environments[0].origin, origin);
    assert.ok(!env.serializeEnvironments(saved).includes("ABCD"), "pairing codes must not enter saved server records");
  }
});

test("persisted state parses defensively and never resurrects Local as a remote", () => {
  const parsed = env.parseEnvironments(
    JSON.stringify({
      environments: [
        { id: "a1", name: "  Cab   mini ", origin: "https://mini.example/" },
        { id: "local", name: "sneaky", origin: "https://evil.example" },
        { id: "dup", name: "again", origin: "https://mini.example" },
        { id: "b2", origin: "http://10.0.0.5:8799" },
        { id: "bad id!", origin: "https://x.example" },
        { id: "c3", origin: "ftp://nope" },
      ],
      activeId: "b2",
    }),
  );
  assert.deepEqual(parsed, {
    environments: [
      { id: "a1", kind: "remote", name: "Cab mini", origin: "https://mini.example" },
      { id: "b2", kind: "remote", name: "10.0.0.5:8799", origin: "http://10.0.0.5:8799" },
    ],
    activeId: "b2",
  });
  assert.deepEqual(env.parseEnvironments("{not json"), { environments: [], activeId: "local" });
  assert.deepEqual(env.parseEnvironments({ environments: [], activeId: "ghost" }), { environments: [], activeId: "local" });
  assert.deepEqual(env.parseEnvironments(env.serializeEnvironments(parsed)), parsed);
});

test("adding the same server twice updates the name instead of duplicating; forgetting the active one falls back to Local", () => {
  let ids = 0;
  const makeId = () => `id${++ids}`;
  let state = { environments: [], activeId: "local" };
  state = env.withEnvironment(state, { origin: "https://mini.example/pair#code=X", name: "" }, makeId);
  state = env.withEnvironment(state, { origin: "https://mini.example", name: "Cab mini" }, makeId);
  state = env.withEnvironment(state, { origin: "nonsense" }, makeId);
  assert.deepEqual(state.environments, [{ id: "id1", kind: "remote", name: "Cab mini", origin: "https://mini.example" }]);
  state = env.withActive(state, "id1");
  assert.equal(env.activeEnvironment(state)?.origin, "https://mini.example");
  assert.equal(env.withActive(state, "nope"), state);
  assert.deepEqual([...env.allowedOrigins(state, "http://127.0.0.1:8799")], ["http://127.0.0.1:8799", "https://mini.example"]);
  state = env.withoutEnvironment(state, "id1");
  assert.deepEqual(state, { environments: [], activeId: "local" });
  assert.equal(env.activeEnvironment(state), null);
});

test("hosted workspace input accepts addresses and keeps valid codes only in the fragment", () => {
  for (const address of ["bots.company.com", " https://bots.company.com/ ", "https://bots.company.com:8443"]) {
    const parsed = env.parseHostedWorkspaceLink(address);
    assert.ok(parsed);
    assert.equal(parsed.code, null);
    assert.equal(parsed.url, parsed.origin);
  }
  const parsed = env.parseHostedWorkspaceLink("https://bots.company.com/pair#code=ABCD%2DEFGH%2DJKLM");
  assert.equal(parsed.code, "ABCD-EFGH-JKLM");
  assert.ok(parsed.url.includes("#code="));
  assert.ok(!parsed.origin.includes("ABCD"));
  assert.ok(env.parseHostedWorkspaceLink("http://127.0.0.1:19999"));
  for (const bad of ["", null, "ABCD-EFGH-JKLM", "https:example.com", "http://cloud.example.com", "https://a.example/other", "https://a.example/?code=SECRET", "https://a.example/pair#code=%", "https://a.example/pair#code=", "https://a.example/pair#code=%20", "https://user:password@a.example", "https://a.example\\@b.example", "javascript:alert(1)"]) {
    assert.equal(env.parseHostedWorkspaceLink(bad), null, String(bad));
  }
  assert.equal(env.parsePairingLink("https://a.example/pair#code=%"), null);
});

// Upstream 4763: a server the person runs at home or on a tailnet usually has no
// certificate, so the connect form takes plain http there, and an address typed
// without a scheme on such a network is read as http. The open internet stays
// https only. Neutral names only: this repository is public.
test("hosted workspace input takes plain http on a private network, https elsewhere", () => {
  const origins = {
    "http://192.168.1.20:8799": "http://192.168.1.20:8799",
    "http://nas:8799": "http://nas:8799",
    "http://box.tail0abc.ts.net:8799": "http://box.tail0abc.ts.net:8799",
    "http://100.64.5.6:8799": "http://100.64.5.6:8799",
    "http://[fd00::12]:8799": "http://[fd00::12]:8799",
    "192.168.1.20:8799": "http://192.168.1.20:8799",
    "10.0.0.5": "http://10.0.0.5",
    "nas.local:8799": "http://nas.local:8799",
    "nas:8799": "http://nas:8799",
    "localhost:8799": "http://localhost:8799",
    "box.tail0abc.ts.net": "https://box.tail0abc.ts.net",
    "https://192.168.1.20:8443": "https://192.168.1.20:8443",
    "bots.company.com": "https://bots.company.com",
  };
  for (const [address, origin] of Object.entries(origins)) {
    assert.equal(env.parseHostedWorkspaceLink(address)?.origin, origin, address);
  }
  const paired = env.parseHostedWorkspaceLink("http://192.168.1.20:8799/pair#code=ABCD-EFGH-JKLM");
  assert.equal(paired?.url, "http://192.168.1.20:8799/pair#code=ABCD-EFGH-JKLM");
  for (const bad of ["http://cloud.example.com", "http://203.0.113.9:8799", "http://8.8.8.8", "nas", "ABCD-EFGH-JKLM", "ABCDEFGHJKLM"]) {
    assert.equal(env.parseHostedWorkspaceLink(bad), null, bad);
  }
});

test("a refused address says what is wrong with it", () => {
  const problem = (input) => env.readHostedWorkspaceLink(input).problem ?? "";
  assert.match(problem(""), /Enter the server's address/);
  assert.match(problem("ABCD-EFGH-JKLM"), /pairing code alone/);
  assert.match(problem("http://cloud.example.com"), /http:\/\/ works only on your own network.*Use https:\/\//);
  assert.match(problem("https://a.example/?code=SECRET"), /after #, not in the URL query/);
  assert.match(problem("https://a.example/?x=1"), /has a query/);
  assert.match(problem("https://a.example/other"), /has a path after the server's name/);
  assert.match(problem("https://user:password@a.example"), /user name and password/);
  assert.match(problem("https://a.example/pair#code=%20"), /not a pairing code/);
  assert.match(problem("https://a.example/#section"), /after # is not a pairing code/);
  assert.match(problem("nas"), /Add the port \(like :8799\)/);
  assert.match(problem("ftp://a.example"), /must start with https:\/\//);
  assert.match(problem("https://a.example\\@b.example"), /space or a backslash/);
  assert.equal(env.readHostedWorkspaceLink("https://bots.company.com").problem, undefined);
});

// A one-label name with a trailing dot ("nas.") is absolute: public DNS answers
// it, the local search list never fills it in, so it is the open internet.
test("a one-label name with a trailing dot is not a private network name", () => {
  for (const bad of ["http://ai.:8799", "http://nas.:8799", "http://nas."]) {
    assert.equal(env.parseHostedWorkspaceLink(bad), null, bad);
  }
  assert.equal(env.parseHostedWorkspaceLink("ai.:8799")?.origin, "https://ai.:8799");
  assert.equal(env.parseHostedWorkspaceLink("https://ai.")?.origin, "https://ai.");
});

// An address typed without a scheme with an explicit :443 asks for https: it
// must not become plain http on port 80.
test("an address without a scheme on port 443 stays https on 443", () => {
  for (const [address, origin] of Object.entries({
    "192.168.1.20:443": "https://192.168.1.20",
    "nas.local:443": "https://nas.local",
    "nas:443": "https://nas",
    "192.168.1.20:443/pair#code=ABCD-EFGH-JKLM": "https://192.168.1.20",
  })) {
    assert.equal(env.parseHostedWorkspaceLink(address)?.origin, origin, address);
  }
  assert.equal(env.parseHostedWorkspaceLink("http://192.168.1.20:443")?.origin, "http://192.168.1.20:443");
  assert.equal(env.parseHostedWorkspaceLink("192.168.1.20:80")?.origin, "http://192.168.1.20");
  assert.equal(env.parseHostedWorkspaceLink("nas:80")?.origin, "http://nas");
});

// The form shows its sentence in a dialog, and Add Server from Copied Pairing
// Link reads the clipboard: a copied password read as a name or a path must not
// come back on screen.
test("a refusal never repeats what was typed or pasted", () => {
  for (const input of ["s3cretPassw0rd", "http://s3cretPassw0rd.example.com", "https://a.example/s3cretPassw0rd", "http://203.0.113.9:8799/s3cretPassw0rd"]) {
    const { problem } = env.readHostedWorkspaceLink(input);
    assert.ok(problem, input);
    assert.doesNotMatch(problem, /s3cretPassw0rd|203\.0\.113\.9/i, input);
  }
});

test("workspace shell exposes only current identity and rejects subframes and unrelated windows", () => {
  const state = { environments: [{ id: "cloud", name: "Acme", origin: "https://acme.example" }], activeId: "cloud" };
  assert.deepEqual(env.workspaceSummary(state), { local: false, name: "Acme", origin: "https://acme.example" });
  assert.deepEqual(env.workspaceSummary({ ...state, activeId: "local" }), { local: true, name: "This computer" });
  const local = "http://127.0.0.1:18799";
  const contents = { mainFrame: { url: "https://acme.example/" } };
  const event = { sender: contents, senderFrame: contents.mainFrame };
  assert.equal(env.workspaceSenderAllowed(event, contents, state, local), true);
  assert.equal(env.workspaceSenderAllowed({ ...event, sender: {} }, contents, state, local), false);
  assert.equal(env.workspaceSenderAllowed({ ...event, senderFrame: { url: "https://acme.example/frame" } }, contents, state, local), false);
  contents.mainFrame.url = "https://untrusted.example";
  assert.equal(env.workspaceSenderAllowed(event, contents, state, local), false);
  contents.mainFrame.url = local;
  assert.equal(env.workspaceSenderAllowed(event, contents, state, local), false);
  assert.equal(env.workspaceSenderAllowed(event, contents, { ...state, activeId: "local" }, local), true);
});

test("renderer links and redirects cannot switch onto the local or another saved workspace", () => {
  const local = "http://127.0.0.1:18799";
  const state = { environments: [
    { id: "cloud", name: "Acme", origin: "https://acme.example" },
    { id: "other", name: "Other", origin: "https://other.example" },
  ], activeId: "cloud" };
  assert.equal(env.workspaceNavigationAllowed("https://acme.example/pair#code=ABCD-EFGH-JKLM", state, local), true);
  for (const url of [local, "https://other.example", "https://unknown.example", "javascript:void(0)"]) {
    assert.equal(env.workspaceNavigationAllowed(url, state, local), false);
  }
  const switched = env.withActive(state, "local");
  assert.equal(env.workspaceNavigationAllowed(`${local}/?desktop-settings=workspaces`, switched, local), true);
  assert.equal(env.workspaceNavigationAllowed("https://acme.example", switched, local), false);
});

test("native workspace choices use saved IDs and connect opens settings without changing state", () => {
  const state = { environments: [{ id: "cloud", name: "Acme", origin: "https://acme.example" }], activeId: "cloud" };
  const calls = [];
  const items = env.workspaceMenuTemplate(state, { onSwitch: (id) => calls.push(["switch", id]), onConnect: () => calls.push(["settings"]), onForget: (id) => calls.push(["forget", id]) });
  assert.equal(items.find((item) => item.id === "workspace-cloud").checked, true);
  // The menu id stays "workspace-connect"; the label uses the product word.
  assert.equal(items.find((item) => item.id === "workspace-connect").label, "Connect to a server…");
  items.find((item) => item.id === "workspace-local").click();
  items.find((item) => item.id === "workspace-connect").click();
  items.find((item) => item.id === "workspace-forget").click();
  assert.deepEqual(calls, [["switch", "local"], ["settings"], ["forget", "cloud"]]);
  assert.equal(state.activeId, "cloud");
});

test("native window identity distinguishes hosted HTML, companion data, and the local workspace", () => {
  const state = { environments: [{ id: "old", name: "Old team", origin: "https://old.example" }], activeId: "old" };
  assert.equal(env.workspaceWindowTitle(state), "Sagax — Hosted: Old team (old.example)");
  assert.equal(env.workspaceWindowTitle(state, { serverName: "Office", endpoint: "https://c-office.openmausbot.com" }), "Sagax — Connected to: Office (c-office.openmausbot.com)");
  assert.equal(env.workspaceWindowTitle(env.withActive(state, "local")), "Sagax");
});

test("server mode opens on one organization server: Personal beside it, no other server", () => {
  let state = { environments: [], activeId: "local" };
  state = env.withEnvironment(state, { origin: "https://hosted.example" }, () => "h1");
  state = env.withEnvironment(state, { origin: "https://org.example", org: true }, () => "o1");
  // only an organization server can be the server-mode server
  assert.equal(env.withServerMode(state, "h1"), state);
  assert.equal(env.withServerMode(state, "ghost"), state);
  state = env.withServerMode(state, "o1");
  assert.equal(state.activeId, "o1");
  assert.equal(env.serverModeEnvironment(state).origin, "https://org.example");
  assert.equal(env.bundledOrigin(state), "https://org.example");
  // every saved organization server keeps its page drawn from the bundle, not a plain saved server
  assert.deepEqual(env.bundledOrigins(state), ["https://org.example"]);
  // no other saved server while it is on; Personal is a switch away and is remembered
  assert.equal(env.withActive(state, "h1"), state);
  const personal = env.withActive(state, "local");
  assert.equal(personal.activeId, "local");
  assert.equal(personal.serverModeId, "o1");
  assert.equal(personal.personal, true);
  assert.equal(env.withActive(personal, "o1").activeId, "o1");
  assert.equal(env.withActive(personal, "o1").serverModeId, "o1");
  // the native chooser lists this computer, that server and the way out only
  const calls = [];
  const items = env.workspaceMenuTemplate(state, { onSwitch: (id) => calls.push(["switch", id]), onConnect: () => calls.push(["connect"]), onForget: () => calls.push(["forget"]), onLeaveServerMode: () => calls.push(["leave"]) });
  assert.deepEqual(items.filter((item) => item.id).map((item) => item.id), ["workspace-local", "workspace-o1", "workspace-leave-server-mode"]);
  assert.equal(items.find((item) => item.id === "workspace-o1").checked, true);
  assert.ok(!JSON.stringify(items).includes("Connect"));
  items.find((item) => item.id === "workspace-local").click();
  items.find((item) => item.id === "workspace-o1").click();
  items.find((item) => item.id === "workspace-leave-server-mode").click();
  assert.deepEqual(calls, [["switch", "local"], ["switch", "o1"], ["leave"]]);
  assert.deepEqual(env.workspaceSummary(state), { local: false, name: "org.example", origin: "https://org.example", serverMode: true });
  // it survives a restart, and only on an organization server
  const reread = env.parseEnvironments(env.serializeEnvironments(state));
  assert.equal(reread.serverModeId, "o1");
  assert.equal(reread.activeId, "o1");
  // Personal opened: the app opens there again, still in server mode
  const rereadPersonal = env.parseEnvironments(env.serializeEnvironments(personal));
  assert.deepEqual([rereadPersonal.activeId, rereadPersonal.serverModeId, rereadPersonal.personal], ["local", "o1", true]);
  // leaving server mode forgets that Personal was opened beside it
  assert.equal(env.withoutServerMode(personal).personal, undefined);
  const tampered = JSON.parse(env.serializeEnvironments(state));
  tampered.serverModeId = "h1";
  tampered.activeId = "local";
  assert.deepEqual(env.parseEnvironments(tampered).serverModeId, undefined);
  assert.equal(env.parseEnvironments(tampered).activeId, "local");
  // leaving forgets that server and shows Local again; other saved servers stay
  const left = env.withoutServerMode(state);
  assert.equal(left.serverModeId, undefined);
  assert.equal(left.activeId, "local");
  assert.deepEqual(left.environments.map((entry) => entry.id), ["h1"]);
  assert.equal(env.bundledOrigin(left), null);
});

test("only an organization server is drawn with this app's own bundle", () => {
  let state = env.withEnvironment({ environments: [], activeId: "local" }, { origin: "https://hosted.example" }, () => "h1");
  state = env.withActive(state, "h1");
  assert.equal(env.bundledOrigin(state), null, "a hosted workspace keeps its own page");
  // org is sticky once a probe said so; a plain re-add never takes it back
  state = env.withEnvironment(state, { origin: "https://hosted.example", org: true }, () => "x");
  state = env.withEnvironment(state, { origin: "https://hosted.example" }, () => "y");
  assert.equal(env.bundledOrigin(state), "https://hosted.example");
  assert.equal(env.bundledOrigin({ ...state, activeId: "local" }), null);
});

test("a save from before organization servers were marked is upgraded: org flag, then server mode if Server was chosen", () => {
  let legacy = env.withEnvironment({ environments: [], activeId: "local" }, { origin: "https://org.example" }, () => "o1");
  legacy = env.withEnvironment(legacy, { origin: "https://hosted.example" }, () => "h1");
  legacy = env.withActive(legacy, "o1");
  // the old save: the server's own page, no bundle, no server mode
  assert.equal(env.bundledOrigin(legacy), null);
  const orgOrigins = new Set(["https://org.example"]);
  const marked = env.withOrganizationUpgrade(legacy, { orgOrigins, serverModeChosen: false });
  assert.equal(env.bundledOrigin(marked), "https://org.example");
  assert.equal(marked.serverModeId, undefined);
  assert.equal(marked.environments.find((entry) => entry.id === "h1").org, undefined, "a server the probe did not confirm stays as it was");
  const locked = env.withOrganizationUpgrade(legacy, { orgOrigins, serverModeChosen: true });
  assert.equal(env.serverModeEnvironment(locked).id, "o1");
  // nothing to do: the same state, so main saves and reloads nothing
  assert.equal(env.withOrganizationUpgrade(locked, { orgOrigins, serverModeChosen: true }), locked);
  assert.equal(env.withOrganizationUpgrade(legacy, { orgOrigins: new Set(), serverModeChosen: true }), legacy);
  // Server chosen, but the active server is not an organization server: no lock
  const hostedActive = env.withActive(legacy, "h1");
  assert.equal(env.withOrganizationUpgrade(hostedActive, { orgOrigins, serverModeChosen: true }).serverModeId, undefined);
});

test("a version 1 file parses as all-remote with kind stamped and activeId preserved, and serializes back as version 2", () => {
  const v1 = JSON.stringify({
    version: 1,
    environments: [{ id: "a1", name: "Cab mini", origin: "https://mini.example" }],
    activeId: "a1",
  });
  const parsed = env.parseEnvironments(v1);
  assert.deepEqual(parsed, {
    environments: [{ id: "a1", kind: "remote", name: "Cab mini", origin: "https://mini.example" }],
    activeId: "a1",
  });
  assert.equal(JSON.parse(env.serializeEnvironments(parsed)).version, 2);
  assert.deepEqual(env.parseEnvironments(env.serializeEnvironments(parsed)), parsed);
});

test("version 2 keeps locals with an absolute dataDir and drops relative, dir-less and unknown-version ones", () => {
  const parsed = env.parseEnvironments(JSON.stringify({
    version: 2,
    environments: [
      { id: "l1", kind: "local", name: "APRS Chat", dataDir: "/Users/me/.openmausbot-aprs" },
      { id: "l2", kind: "local", name: "relative", dataDir: "bots/relative" },
      { id: "l3", kind: "local", name: "no dir at all" },
      { id: "r1", kind: "remote", name: "Office", origin: "https://box.example" },
      { id: "l4", kind: "local", name: "same dir again", dataDir: "/Users/me/.openmausbot-aprs" },
    ],
    activeId: "l1",
  }));
  assert.deepEqual(parsed, {
    environments: [
      { id: "l1", kind: "local", name: "APRS Chat", dataDir: "/Users/me/.openmausbot-aprs" },
      { id: "r1", kind: "remote", name: "Office", origin: "https://box.example" },
    ],
    activeId: "l1",
  });
  const future = { version: 3, environments: [{ id: "a1", kind: "remote", name: "x", origin: "https://x.example" }], activeId: "a1" };
  assert.deepEqual(env.parseEnvironments(future), { environments: [], activeId: "local" });
});

test("withLocalEnvironment registers absolute, non-default, non-nested directories only", () => {
  const DEFAULT = "/Users/me/.openmausbot";
  const added = env.withLocalEnvironment({ environments: [], activeId: "local" }, { name: "APRS Chat", dataDir: "/Users/me/.openmausbot-aprs" }, () => "id1", DEFAULT);
  assert.equal(added.ok, true);
  assert.deepEqual(added.state.environments, [{ id: "id1", kind: "local", name: "APRS Chat", dataDir: "/Users/me/.openmausbot-aprs" }]);
  assert.equal(added.state.activeId, "local");
  const error = (name, dataDir) => env.withLocalEnvironment(added.state, { name, dataDir }, () => "unused", DEFAULT).error;
  assert.equal(error("APRS", "bots/relative"), "path");
  assert.equal(error("   ", "/Users/me/.openmausbot-x"), "name");
  assert.equal(error("x".repeat(61), "/Users/me/.openmausbot-x"), "name");
  assert.equal(error("Same as default", DEFAULT), "nested");
  assert.equal(error("Inside default", `${DEFAULT}/nested`), "nested");
  assert.equal(error("Same as entry", "/Users/me/.openmausbot-aprs"), "duplicate");
  assert.equal(error("Same entry with a slash", "/Users/me/.openmausbot-aprs/"), "duplicate");
  assert.equal(error("Inside the entry", "/Users/me/.openmausbot-aprs/sub"), "nested");
  assert.equal(error("Almost a sibling", "/Users/me/.openmausbot-aprsx"), undefined);
});

test("activeLocalDataDir reports only an active local environment's directory", () => {
  const DEFAULT = "/Users/me/.openmausbot";
  const state = {
    environments: [
      { id: "l1", kind: "local", name: "APRS", dataDir: "/Users/me/.openmausbot-aprs" },
      { id: "r1", kind: "remote", name: "Office", origin: "https://box.example" },
    ],
    activeId: "l1",
  };
  assert.equal(env.activeLocalDataDir(state, DEFAULT), "/Users/me/.openmausbot-aprs");
  assert.equal(env.activeLocalDataDir({ ...state, activeId: "local" }, DEFAULT), null);
  assert.equal(env.activeLocalDataDir({ ...state, activeId: "r1" }, DEFAULT), null);
});

test("startupEnvironmentDir boots on the active local dir and falls back to the default", () => {
  const DEFAULT = "/Users/me/.openmausbot";
  const state = {
    environments: [
      { id: "l1", kind: "local", name: "APRS", dataDir: "/Users/me/.openmausbot-aprs" },
      { id: "r1", kind: "remote", name: "Office", origin: "https://box.example" },
    ],
    activeId: "l1",
  };
  assert.equal(env.startupEnvironmentDir(state, DEFAULT), "/Users/me/.openmausbot-aprs");
  assert.equal(env.startupEnvironmentDir({ ...state, activeId: "r1" }, DEFAULT), DEFAULT);
  assert.equal(env.startupEnvironmentDir({ environments: [], activeId: "local" }, DEFAULT), DEFAULT);
});

test("bootEnvironmentDir refuses to boot onto a missing named env dir — the default dir instead, flagged", () => {
  const DEFAULT = "/Users/me/.openmausbot";
  const gone = { environments: [{ id: "l1", kind: "local", name: "APRS", dataDir: "/Volumes/gone/.openmausbot-aprs", missing: true }], activeId: "l1" };
  assert.deepEqual(env.bootEnvironmentDir(gone, DEFAULT), { dataDir: DEFAULT, fellBack: true, missingDir: "/Volumes/gone/.openmausbot-aprs" });
  const present = { environments: [{ ...gone.environments[0], missing: false }], activeId: "l1" };
  assert.deepEqual(env.bootEnvironmentDir(present, DEFAULT), { dataDir: "/Volumes/gone/.openmausbot-aprs", fellBack: false, missingDir: null });
  // The default dir is never a fallback: a first boot is allowed to create it.
  assert.deepEqual(env.bootEnvironmentDir({ environments: [], activeId: "local" }, DEFAULT), { dataDir: DEFAULT, fellBack: false, missingDir: null });
  const remote = { environments: [{ id: "r1", kind: "remote", name: "Office", origin: "https://box.example", missing: false }], activeId: "r1" };
  assert.deepEqual(env.bootEnvironmentDir(remote, DEFAULT), { dataDir: DEFAULT, fellBack: false, missingDir: null });
});

test("data dirs are absolute in POSIX, drive-letter and UNC shape; relative and drive-relative are refused", () => {
  const kept = (dataDir) => env.parseEnvironments(JSON.stringify({
    version: 2,
    environments: [{ id: "l1", kind: "local", name: "n", dataDir }],
    activeId: "local",
  })).environments.length;
  for (const good of ["/Users/me/.openmausbot-aprs", "C:\\Users\\me\\.openmausbot-aprs", "D:/envs/aprs", "\\\\nas\\share\\.openmausbot-x"]) {
    assert.equal(kept(good), 1, good);
  }
  for (const bad of ["bots/relative", "C:bots", "~/.openmausbot-x", "\\single\\backslash", "./x", ""]) {
    assert.equal(kept(bad), 0, bad);
  }
});

test("withLocalEnvironment rejects a candidate that contains a registered local dir, accepts siblings", () => {
  const DEFAULT = "/Users/me/.openmausbot";
  const added = env.withLocalEnvironment({ environments: [], activeId: "local" }, { name: "APRS", dataDir: "/Users/me/bots/aprs" }, () => "id1", DEFAULT);
  assert.equal(added.ok, true);
  const error = (dataDir) => env.withLocalEnvironment(added.state, { name: "x", dataDir }, () => "unused", DEFAULT).error;
  assert.equal(error("/Users/me/bots"), "nested");
  assert.equal(error("/Users/me"), "nested");
  assert.equal(error("/"), "nested");
  // Siblings share a parent but neither contains the other.
  assert.equal(error("/Users/me/bots/other"), undefined);
  assert.equal(error("/Users/me/botsx"), undefined);
  const sibling = env.withLocalEnvironment(added.state, { name: "Other", dataDir: "/Users/me/bots/other" }, () => "id2", DEFAULT);
  assert.equal(sibling.ok, true);
});

test("a named local environment is this computer with its path, and gets its own menu row", () => {
  const localEntry = { id: "l1", kind: "local", name: "APRS Chat", dataDir: "/Users/me/.openmausbot-aprs" };
  const state = { environments: [localEntry, { id: "r1", kind: "remote", name: "Office", origin: "https://box.example" }], activeId: "l1" };
  assert.deepEqual(env.workspaceSummary(state), { local: true, name: "APRS Chat", localPath: "/Users/me/.openmausbot-aprs", missing: false });
  assert.deepEqual(env.workspaceSummary({ ...state, environments: [{ ...localEntry, missing: true }, ...state.environments.slice(1)] }),
    { local: true, name: "APRS Chat", localPath: "/Users/me/.openmausbot-aprs", missing: true });
  assert.deepEqual(env.workspaceSummary({ ...state, activeId: "local" }), { local: true, name: "This computer" });
  assert.deepEqual(env.workspaceSummary({ ...state, activeId: "r1" }), { local: false, name: "Office", origin: "https://box.example" });
  const calls = [];
  const items = env.workspaceMenuTemplate(state, { onSwitch: (id) => calls.push(id), onConnect: () => {}, onForget: () => {} });
  assert.equal(items[0].id, "workspace-local");
  const row = items.find((item) => item.id === "workspace-l1");
  assert.equal(row.label, "APRS Chat");
  assert.equal(row.type, "radio");
  assert.equal(row.checked, true);
  assert.equal(items.find((item) => item.id === "workspace-r1").checked, false);
  row.click();
  assert.deepEqual(calls, ["l1"]);
});


test("withLocalEnvironment compares Windows-shaped paths by separators and case", () => {
  const winDefault = "C:\\Users\\me\\.openmausbot";
  const state = env.withLocalEnvironment({ environments: [], activeId: "local" }, { name: "Site", dataDir: "C:\\Bots\\Site" }, () => "site", winDefault);
  assert.equal(state.ok, true);
  const again = (name, dataDir) => env.withLocalEnvironment(state.state, { name, dataDir }, () => "x", winDefault).error;
  // Same folder written differently (separator style, drive case, trailing slash).
  assert.equal(again("Copy", "c:/bots/site/"), "duplicate");
  // A child of an environment — written with either separator.
  assert.equal(again("Child", "C:\\Bots\\Site\\sub"), "nested");
  assert.equal(again("Child2", "C:/BOTS/SITE/sub"), "nested");
  // A folder inside the default dir, with mixed separators.
  assert.equal(again("Inside default", "c:\\users\\me\\.openmausbot\\envs\\x"), "nested");
  // UNC containment.
  const unc = env.withLocalEnvironment({ environments: [], activeId: "local" }, { name: "Share", dataDir: "\\\\NAS\\omb" }, () => "share", "\\\\nas\\other");
  assert.equal(unc.ok, true);
  assert.equal(env.withLocalEnvironment(unc.state, { name: "Under", dataDir: "\\\\NAS\\omb\\deep" }, () => "x", "\\\\NAS\\elsewhere").error, "nested");
});

test("parseEnvironments dedups local dirs on the same normalized key", () => {
  const parse = (entries) => env.parseEnvironments(JSON.stringify({ version: 2, environments: entries, activeId: "local" })).environments;
  // Trailing slash is the same folder.
  assert.deepEqual(parse([
    { id: "l1", kind: "local", name: "A", dataDir: "/Users/me/.openmausbot-aprs" },
    { id: "l2", kind: "local", name: "B", dataDir: "/Users/me/.openmausbot-aprs/" },
  ]).map((entry) => entry.id), ["l1"]);
  // Windows separator style and drive case are the same folder.
  assert.deepEqual(parse([
    { id: "l1", kind: "local", name: "A", dataDir: "C:\\Bots\\Site" },
    { id: "l2", kind: "local", name: "B", dataDir: "c:/bots/site" },
  ]).map((entry) => entry.id), ["l1"]);
  // Distinct siblings survive.
  assert.equal(parse([
    { id: "l1", kind: "local", name: "A", dataDir: "/Users/me/.openmausbot-a" },
    { id: "l2", kind: "local", name: "B", dataDir: "/Users/me/.openmausbot-b" },
  ]).length, 2);
});

test("a server's own name and announced organization name persist, and an empty one clears", () => {
  let state = env.withEnvironment({ environments: [], activeId: "local" }, { origin: "https://bot.example.com", org: true }, () => "srv");
  state = env.withServerName(state, "srv", { orgName: "  Acme  Inc ", label: "Bureau" });
  let reloaded = env.parseEnvironments(env.serializeEnvironments(state));
  assert.equal(reloaded.environments[0].label, "Bureau");
  assert.equal(reloaded.environments[0].orgName, "Acme Inc");
  assert.equal(reloaded.environments[0].name, "bot.example.com", "the host stays as the fallback");
  state = env.withServerName(state, "srv", { label: "  " });
  reloaded = env.parseEnvironments(env.serializeEnvironments(state));
  assert.equal(reloaded.environments[0].label, undefined);
  assert.equal(reloaded.environments[0].orgName, "Acme Inc");
  // this computer and unknown ids are not renamed
  assert.equal(env.withServerName(state, "local", { label: "X" }), state);
  assert.equal(env.withServerName(state, "nope", { label: "X" }), state);
});

// ── the typed-in address, looked up while it is typed ──────────────────

function descriptorFetch(descriptor, { firstStatus } = {}) {
  // a server that answers Sagax must say its release: the bare descriptor
  // the tests below care about is the label, the release is filled in
  if (descriptor && typeof descriptor === "object" && descriptor.release === undefined && descriptor.version === undefined) {
    descriptor = { ...descriptor, release: "0.4.3" };
  }
  const urls = [];
  const fetch = async (url) => {
    urls.push(url);
    if (firstStatus && urls.length === 1) return { ok: false, status: firstStatus };
    return { ok: true, status: 200, json: async () => descriptor };
  };
  return { fetch, urls };
}

test("a typed address that is not a server yet reads as one lookup state", async () => {
  const asked = descriptorFetch({});
  const fetch = asked.fetch;
  assert.deepEqual(await env.lookupServerAtAddress("  ", { fetch }), { state: "empty" });
  const refused = await env.lookupServerAtAddress("http://bots.example.com", { fetch });
  assert.equal(refused.state, "invalid");
  assert.equal(refused.key, "httpPublic");
  assert.match(refused.problem, /^http:\/\/ works only on your own network/);
  assert.equal((await env.lookupServerAtAddress("ABCD-EFGH-IJKL", { fetch })).key, "codeOnly");
  assert.equal((await env.lookupServerAtAddress("two words here!", { fetch })).key, "whitespace");
  assert.equal((await env.lookupServerAtAddress("https://bots.example.com", { fetch })).state, "found");
  // a refused address is never asked of a server; the https one was, once
  await env.lookupServerAtAddress("http://bots.example.com", { fetch });
  assert.equal(asked.urls.length, 1);
  assert.equal(asked.urls[0], "https://bots.example.com/.well-known/sagax/environment");
});

test("each typed-address refusal the lookup line localizes carries one stable code", async () => {
  // the component reads these codes through a map of literal locale keys, so
  // a renamed code would silently fall back to the English sentence
  const { fetch } = descriptorFetch({});
  assert.equal((await env.lookupServerAtAddress("  ", { fetch })).state, "empty"); // nothing typed: no line, no code shown
  assert.equal((await env.lookupServerAtAddress("two words here!", { fetch })).key, "whitespace");
  assert.equal((await env.lookupServerAtAddress("ABCD-EFGH-IJKL", { fetch })).key, "codeOnly");
  assert.equal((await env.lookupServerAtAddress("http://[", { fetch })).key, "notAnAddress");
  assert.equal((await env.lookupServerAtAddress("my server", { fetch })).key, "whitespace");
});

test("a found server reads as its name and release from the well-known descriptor", async () => {
  const { fetch, urls } = descriptorFetch({ label: "Nimbus", release: "0.4.3", version: "2026-10-08" });
  assert.deepEqual(await env.lookupServerAtAddress("https://nimbus.example.com", { fetch }), { state: "found", name: "Nimbus", version: "0.4.3" });
  assert.deepEqual(urls, ["https://nimbus.example.com/.well-known/sagax/environment"]);
  // a server that predates the descriptor answers it only on the legacy path
  const legacy = descriptorFetch({ label: "Atlas", release: "0.4.1" }, { firstStatus: 404 });
  assert.deepEqual(await env.lookupServerAtAddress("atlas.example.test/pair#code=ABCD-EFGH-JKLM", { fetch: legacy.fetch }), { state: "found", name: "Atlas", version: "0.4.1" });
  assert.equal(legacy.urls[1], "https://atlas.example.test/.well-known/openmausbot/environment");
  // no name is fine (the form's name field keeps its placeholder); no
  // version means it does not answer Sagax at all
  assert.deepEqual(await env.lookupServerAtAddress("https://nimbus.example.com", { fetch: descriptorFetch({ label: "", release: "0.4.3" }).fetch }), { state: "found", name: "", version: "0.4.3" });
});

test("nobody answering Sagax reads as not found, and a broken answer never throws", async () => {
  assert.deepEqual(await env.lookupServerAtAddress("https://nobody.example.com", { fetch: async () => ({ ok: false, status: 404 }) }), { state: "notFound" });
  assert.deepEqual(await env.lookupServerAtAddress("https://nobody.example.com", { fetch: async () => { throw new Error("ECONNREFUSED"); } }), { state: "notFound" });
  assert.deepEqual(await env.lookupServerAtAddress("https://nobody.example.com", { fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }) }), { state: "notFound" });
  // a JSON body that is not an object, and a server with no release
  assert.deepEqual(await env.lookupServerAtAddress("https://nobody.example.com", { fetch: async () => ({ ok: true, status: 200, json: async () => "plain" }) }), { state: "notFound" });
  assert.deepEqual(await env.lookupServerAtAddress("https://nobody.example.com", { fetch: async () => ({ ok: true, status: 200, json: async () => ({ label: "x" }) }) }), { state: "notFound" });
});
