// The desktop bridge, desktop side (electron/desktop-bridge.mjs and
// electron/desktop-tunnel.mjs): what runs on this computer for the person's
// own bots, what never does, and the connector's round trip.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";

import { annotateAppleEventsFailure, attachmentName, botTmpDir, botTmpName, bridgeOperationError, commandEnvironment, computerIdentity, commandNeedsAppleEvents, commandSetIdProgram, createDesktopBridge, commandNamesAppData, createLocalVm, executeBridgeOperation, localPath, removeClosedTree, sandboxedCommandArgv, sweepBotTmpRoot, validBridgeOperation, vmCommandWithBotTmp } from "./desktop-bridge.mjs";
import net from "node:net";
import { zipArchive } from "../server/testing/archive-fixtures.mjs";

import { coarseFailure, isBlockedAddress, isLanAddress, openConnection, openDesktopTunnel, proxyChain, proxyCredentialsFromEnv, tunnelVerdict, TUNNEL, tunnelMessage } from "./desktop-tunnel.mjs";
import { createProxyCredentialStore, createProxyCredentials, proxyPasswordPage } from "./proxy-credentials.mjs";

const posix = process.platform !== "win32";

function sandboxHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "omb-bridge-home-"));
  fs.mkdirSync(path.join(home, ".ssh"));
  fs.writeFileSync(path.join(home, ".ssh", "id_ed25519"), "PRIVATE");
  fs.mkdirSync(path.join(home, "app-data"));
  fs.writeFileSync(path.join(home, "app-data", "Cookies"), "cookie jar");
  fs.mkdirSync(path.join(home, "work"));
  fs.writeFileSync(path.join(home, "work", "notes.md"), "line one\nTODO: ship the bridge\n");
  return home;
}

const deps = home => ({
  home, attachmentsDir: path.join(home, "tmp", "attachments"),
  protectedPaths: [path.join(home, "app-data"), path.join(home, ".ssh")],
  appDataPaths: [path.join(home, "app-data")],
  fetchUrl: globalThis.fetch, localVm: createLocalVm({ run: async () => ({ content: [{ type: "text", text: "[exit 1]" }], isError: true }) }),
});
const signal = () => new AbortController().signal;

test("operations are checked for shape before anything runs", () => {
  assert.equal(validBridgeOperation({ action: "run_command", command: "ls" }), true);
  assert.equal(validBridgeOperation({ action: "rm_rf" }), false);
  assert.equal(validBridgeOperation({ action: "read_file", path: "~/x", extra: 1 }), false);
  assert.equal(validBridgeOperation({ action: "read_file", offset: -1 }), false);
  assert.equal(validBridgeOperation({ action: "computer_call", arguments: [] }), false);
  assert.equal(validBridgeOperation({ action: "vm_computer_call", tool_name: "click", arguments: { x: 1, y: 2 } }), true);
  assert.equal(validBridgeOperation({ action: "vm_computer_call", arguments: [] }), false);
  // The in-chat terminal: a well-formed ticket and a size, nothing else.
  assert.equal(validBridgeOperation({ action: "terminal_open", arguments: { ticket: "a".repeat(48), cols: 100, rows: 30 } }), true);
  assert.equal(validBridgeOperation({ action: "vm_terminal_open", arguments: { ticket: "a".repeat(48), cols: 100, rows: 30 } }), true);
  assert.equal(validBridgeOperation({ action: "terminal_open", arguments: { ticket: "../x", cols: 100, rows: 30 } }), false);
  assert.equal(validBridgeOperation({ action: "terminal_open", arguments: { ticket: "a".repeat(48) } }), false);
  assert.equal(validBridgeOperation({ action: "terminal_open" }), false);
  // The Apple apps: a known tool and its arguments, nothing else.
  assert.equal(validBridgeOperation({ action: "mac_app", tool_name: "mac_notes_create", arguments: { title: "T", body: "B" } }), true);
  assert.equal(validBridgeOperation({ action: "mac_app", tool_name: "mac_shell", arguments: {} }), false);
  assert.equal(validBridgeOperation({ action: "mac_app", tool_name: "mac_notes_create" }), false);
  assert.equal(validBridgeOperation({ action: "mac_app", tool_name: "mac_notes_create", arguments: {}, script: "do shell script" }), false);
});

test("an Apple app call runs through the app's own runner, and says so when there is none", async () => {
  const calls = [];
  const macApp = async (name, args) => { calls.push({ name, args }); return { content: [{ type: "text", text: "ok" }] }; };
  const done = await executeBridgeOperation({ action: "mac_app", tool_name: "mac_reminders_create", arguments: { title: "Call" } }, { macApp }, undefined);
  assert.equal(done.content[0].text, "ok");
  assert.deepEqual(calls, [{ name: "mac_reminders_create", args: { title: "Call" } }]);
  const missing = await executeBridgeOperation({ action: "mac_app", tool_name: "mac_reminders_create", arguments: { title: "Call" } }, {}, undefined);
  assert.equal(missing.isError, true);
  assert.match(missing.content[0].text, /desktop app on a Mac/);
});

test("a terminal request opens the person's terminal through the app, and says so when it cannot", async () => {
  const home = sandboxHome();
  const opened = [];
  const operation = { action: "vm_terminal_open", arguments: { ticket: "b".repeat(48), cols: 100, rows: 30 } };
  const result = await executeBridgeOperation(operation, { ...deps(home), terminal: async (op) => { opened.push(op); } }, signal());
  assert.deepEqual(opened, [operation]);
  assert.match(result.content[0].text, /terminal is open/);
  const none = await executeBridgeOperation({ action: "terminal_open", arguments: operation.arguments }, deps(home), signal());
  assert.equal(none.isError, true);
  fs.rmSync(home, { recursive: true, force: true });
});

test("a Local VM screen call goes to the VM, not the person's screen", async () => {
  const home = sandboxHome();
  const seen = [];
  const localVm = { computer: async (name, args) => { seen.push({ name, args }); return { content: [{ type: "text", text: "clicked" }] }; } };
  const result = await executeBridgeOperation({ action: "vm_computer_call", tool_name: "click", arguments: { x: 4, y: 5 } }, { ...deps(home), localVm }, signal());
  assert.deepEqual(seen, [{ name: "click", args: { x: 4, y: 5 } }]);
  assert.match(result.content[0].text, /clicked/);
  await assert.rejects(executeBridgeOperation({ action: "vm_computer_call", tool_name: "click" }, { ...deps(home), localVm: {} }, signal()), /cannot control the Local VM screen/);
  fs.rmSync(home, { recursive: true, force: true });
});

test("paths are absolute or the person's home; attachment names are one file", () => {
  assert.equal(localPath("~/work/notes.md", "/home/ada"), path.resolve("/home/ada/work/notes.md"));
  assert.throws(() => localPath("work/notes.md", "/home/ada"));
  assert.equal(attachmentName("0b5a3c1e-README.md"), "0b5a3c1e-README.md");
  for (const bad of ["../x", "a/b", ".hidden", "..", "c:x"]) assert.throws(() => attachmentName(bad));
});

test("commands get no Sagax, Electron or credential variables", () => {
  const env = commandEnvironment({ PATH: "/bin", HOME: "/h", SAGAX_PORT: "1", SAGAX_X: "1", ELECTRON_RUN_AS_NODE: "1", OPENAI_API_KEY: "k", GITHUB_TOKEN: "t", LANG: "C" });
  assert.deepEqual(Object.keys(env).sort(), ["HOME", "LANG", "PATH"]);
});

test("files: read, write, list, search on this computer; the app's data and credential stores never", async () => {
  const home = sandboxHome();
  const d = deps(home);
  const read = await executeBridgeOperation({ action: "read_file", path: "~/work/notes.md" }, d, signal());
  assert.match(read.content[0].text, /TODO: ship the bridge/);
  const partial = await executeBridgeOperation({ action: "read_file", path: "~/work/notes.md", max_bytes: 4 }, d, signal());
  assert.match(partial.content[0].text, /^line\n\[\d+ more bytes; read again with offset 4\]/);
  await executeBridgeOperation({ action: "write_file", path: "~/work/new/out.txt", content: "hello" }, d, signal());
  assert.equal(fs.readFileSync(path.join(home, "work", "new", "out.txt"), "utf8"), "hello");
  const listed = JSON.parse((await executeBridgeOperation({ action: "list_files", path: "~/work" }, d, signal())).content[0].text);
  assert.deepEqual(listed.entries.map(entry => entry.name).sort(), ["new", "notes.md"]);
  const found = await executeBridgeOperation({ action: "search_files", path: "~", pattern: "TODO" }, d, signal());
  assert.match(found.content[0].text, /notes\.md:2: TODO: ship the bridge/);
  const names = await executeBridgeOperation({ action: "search_files", glob: "*.md" }, d, signal());
  assert.match(names.content[0].text, /notes\.md/);
  assert.doesNotMatch(names.content[0].text, /Cookies|id_ed25519/);
  await assert.rejects(executeBridgeOperation({ action: "read_file", path: "~/.ssh/id_ed25519" }, d, signal()), /cannot be accessed/);
  await assert.rejects(executeBridgeOperation({ action: "read_file", path: "~/app-data/Cookies" }, d, signal()), /cannot be accessed/);
  await assert.rejects(executeBridgeOperation({ action: "write_file", path: "~/app-data/evil", content: "x" }, d, signal()), /cannot be accessed/);
  await assert.rejects(executeBridgeOperation({ action: "list_files", path: "~/.ssh" }, d, signal()), /cannot be accessed/);
  fs.rmSync(home, { recursive: true, force: true });
});

test("attachments are copied in order into the desktop's own folder", async () => {
  const home = sandboxHome();
  const d = deps(home);
  await executeBridgeOperation({ action: "stage_file", name: "0b5a3c1e-README.md", content: Buffer.from("# He").toString("base64"), offset: 0 }, d, signal());
  await executeBridgeOperation({ action: "stage_file", name: "0b5a3c1e-README.md", content: Buffer.from("llo").toString("base64"), offset: 4, final: true }, d, signal());
  assert.equal(fs.readFileSync(path.join(d.attachmentsDir, "0b5a3c1e-README.md"), "utf8"), "# Hello");
  await assert.rejects(executeBridgeOperation({ action: "stage_file", name: "0b5a3c1e-README.md", content: "eA==", offset: 99 }, d, signal()), /out of order/);
  await assert.rejects(executeBridgeOperation({ action: "stage_file", name: "../escape", content: "eA==", offset: 0 }, d, signal()), /Invalid attachment name/);
  fs.rmSync(home, { recursive: true, force: true });
});

test("a staged large upload continues beyond the old 100 MB transport ceiling", async () => {
  const home = sandboxHome();
  const d = deps(home);
  const name = "0b5a3c1e-large.mp4";
  const target = path.join(d.attachmentsDir, name);
  fs.mkdirSync(d.attachmentsDir, { recursive: true });
  fs.writeFileSync(target, "");
  const offset = 128 * 1024 * 1024;
  fs.truncateSync(target, offset);
  await executeBridgeOperation({ action: "stage_file", name, content: Buffer.from("z").toString("base64"), offset, final: true }, d, signal());
  assert.equal(fs.statSync(target).size, offset + 1);
  const last = Buffer.alloc(1);
  const descriptor = fs.openSync(target, "r");
  try { fs.readSync(descriptor, last, 0, 1, offset); } finally { fs.closeSync(descriptor); }
  assert.equal(last.toString(), "z");
  fs.rmSync(home, { recursive: true, force: true });
});

test("a staged archive is unpacked next to it, safely", async () => {
  const home = sandboxHome();
  const d = deps(home);
  const zip = zipArchive([{ name: "project/a.txt", data: "alpha" }, { name: "../../escape.txt", data: "nope" }, { name: "l", data: "/etc", symlink: true }]);
  await executeBridgeOperation({ action: "stage_file", name: "0b5a3c1e-project.zip", content: zip.toString("base64"), offset: 0, final: true }, d, signal());
  assert.equal(validBridgeOperation({ action: "extract_archive", name: "0b5a3c1e-project.zip" }), true);
  const result = await executeBridgeOperation({ action: "extract_archive", name: "0b5a3c1e-project.zip" }, d, signal());
  assert.notEqual(result.isError, true);
  assert.equal(fs.readFileSync(path.join(d.attachmentsDir, "0b5a3c1e-project", "project", "a.txt"), "utf8"), "alpha");
  assert.deepEqual(fs.readdirSync(path.join(d.attachmentsDir, "0b5a3c1e-project")), ["project"]);
  assert.equal(fs.existsSync(path.join(home, "tmp", "escape.txt")), false);
  await executeBridgeOperation({ action: "stage_file", name: "0b5a3c1e-secret.zip", content: zipArchive([{ name: "s.txt", data: "x", encrypted: true, method: 0 }]).toString("base64"), offset: 0, final: true }, d, signal());
  const encrypted = await executeBridgeOperation({ action: "extract_archive", name: "0b5a3c1e-secret.zip" }, d, signal());
  assert.equal(encrypted.isError, true);
  assert.match(encrypted.content[0].text, /encrypted/);
  await assert.rejects(executeBridgeOperation({ action: "extract_archive", name: "0b5a3c1e-README.md" }, d, signal()), /Not an archive/);
  await assert.rejects(executeBridgeOperation({ action: "extract_archive", name: "../x.zip" }, d, signal()), /Invalid attachment name/);
  fs.rmSync(home, { recursive: true, force: true });
});

test("commands run in the person's shell, in their home, with a time limit", { skip: !posix }, async () => {
  const home = sandboxHome();
  const result = await executeBridgeOperation({ action: "run_command", command: "pwd; echo out; echo err >&2" }, deps(home), signal());
  assert.match(result.content[0].text, /out/);
  assert.match(result.content[0].text, /\[stderr\]\nerr/);
  assert.match(result.content[0].text, /\[exit 0\]$/);
  const slow = await executeBridgeOperation({ action: "run_command", command: "sleep 5", timeout_seconds: 1 }, deps(home), signal());
  assert.equal(slow.isError, true);
  assert.match(slow.content[0].text, /time limit/);
  fs.rmSync(home, { recursive: true, force: true });
});

test("fetch_url fetches from this computer's network", async () => {
  const server = http.createServer((req, res) => { res.setHeader("content-type", "text/plain"); res.end(`local ${req.url}`); });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const home = sandboxHome();
  const result = await executeBridgeOperation({ action: "fetch_url", url: `http://127.0.0.1:${server.address().port}/x` }, deps(home), signal());
  assert.match(result.content[0].text, /^HTTP 200 text\/plain\n\nlocal \/x$/);
  server.close();
  fs.rmSync(home, { recursive: true, force: true });
});

test("Local VM: only labelled Sagax containers", async () => {
  const calls = [];
  const vm = createLocalVm({ dataDir: "/Users/ada/.openmausbot", platform: "linux", env: { PATH: "/usr/bin" }, exists: file => file === "/Users/ada/.openmausbot/vm-home", exec: async argv => {
    calls.push(argv.join(" "));
    if (argv[1] === "version") return { code: 0, stdout: "27.0\n", stderr: "" };
    if (argv[1] === "info") return { code: 0, stdout: "Docker Desktop\n", stderr: "" };
    if (argv[1] === "context") return { code: 0, stdout: "unix:///Users/ada/.docker/run/docker.sock\n", stderr: "" };
    if (argv[1] === "ps") return { code: 0, stdout: "openmausbot-computer\trunning\n", stderr: "" };
    if (argv[1] === "inspect") return argv[2] === "openmausbot-computer"
      ? { code: 0, stdout: JSON.stringify([{ Name: "/openmausbot-computer", State: { Running: true }, Config: { Labels: { "com.openmausbot.local-vm": "1" } }, Mounts: [{ Type: "bind", Source: "/Users/ada/.openmausbot/vm-home" }] }]), stderr: "" }
      : { code: 1, stdout: "", stderr: "no such container" };
    return { code: 0, stdout: "Linux\n", stderr: "" };
  } });
  assert.match((await vm.status()).content[0].text, /openmausbot-computer/);
  await vm.exec(undefined, "uname");
  assert.ok(calls.includes("docker exec -u cua openmausbot-computer bash -lc uname"));
  assert.ok(calls.some(call => call.includes("label=com.openmausbot.local-vm=1")));
  await assert.rejects(vm.exec("some-other-container", "id"), /does not exist/);
});

// Command variables (server/vault/credential-command-env.ts): the server sends the
// API keys the person exposed to this bot with run_command and
// vm_run_command; they join the command's environment, never its argv.
test("command variables: checked for shape, in the shell's environment, never on the command line", async () => {
  assert.equal(validBridgeOperation({ action: "run_command", command: "ls", env: { EXAMPLE_API_KEY: "fake" } }), true);
  assert.equal(validBridgeOperation({ action: "vm_run_command", command: "ls", env: { EXAMPLE_API_KEY: "fake" } }), true);
  assert.equal(validBridgeOperation({ action: "read_file", path: "~/x", env: { EXAMPLE_API_KEY: "fake" } }), false);
  for (const env of [{ PATH: "/tmp" }, { SAGAX_X: "fake" }, { lower: "fake" }, { EXAMPLE_API_KEY: 1 }, { EXAMPLE_API_KEY: "" }, []]) {
    assert.equal(validBridgeOperation({ action: "run_command", command: "ls", env }), false, JSON.stringify(env));
  }
  if (process.platform === "win32") return;
  const home = sandboxHome();
  const value = "fake-command-variable-value";
  const on = await executeBridgeOperation({ action: "run_command", command: 'printf %s "$EXAMPLE_API_KEY"', env: { EXAMPLE_API_KEY: value } }, deps(home), signal());
  assert.match(on.content[0].text, new RegExp(`^${value}`));
  const off = await executeBridgeOperation({ action: "run_command", command: 'printf %s "${EXAMPLE_API_KEY:-none}"' }, deps(home), signal());
  assert.match(off.content[0].text, /^none/);

  const calls = [];
  const envs = [];
  const vm = createLocalVm({ dataDir: "/Users/ada/.openmausbot", platform: "linux", env: { PATH: "/usr/bin" }, exists: file => file === "/Users/ada/.openmausbot/vm-home", exec: async (argv, options) => {
    calls.push(argv.join(" "));
    if (argv[1] === "exec") envs.push(options?.env ?? {});
    if (argv[1] === "version") return { code: 0, stdout: "27.0\n", stderr: "" };
    if (argv[1] === "info") return { code: 0, stdout: "Docker Desktop\n", stderr: "" };
    if (argv[1] === "context") return { code: 0, stdout: "unix:///Users/ada/.docker/run/docker.sock\n", stderr: "" };
    if (argv[1] === "ps") return { code: 0, stdout: "openmausbot-computer\trunning\n", stderr: "" };
    if (argv[1] === "inspect") return { code: 0, stdout: JSON.stringify([{ Name: "/openmausbot-computer", State: { Running: true }, Config: { Labels: { "com.openmausbot.local-vm": "1" } }, Mounts: [{ Type: "bind", Source: "/Users/ada/.openmausbot/vm-home" }] }]), stderr: "" };
    return { code: 0, stdout: "", stderr: "" };
  } });
  await vm.exec(undefined, "env", { env: { EXAMPLE_API_KEY: value } });
  assert.ok(calls.includes("docker exec -u cua -e EXAMPLE_API_KEY openmausbot-computer bash -lc env"));
  assert.ok(!calls.some(call => call.includes(value)));
  assert.equal(envs.at(-1).EXAMPLE_API_KEY, value);
  await vm.exec(undefined, "env");
  assert.ok(calls.includes("docker exec -u cua openmausbot-computer bash -lc env"));
  assert.equal(envs.at(-1).EXAMPLE_API_KEY, undefined);
  fs.rmSync(home, { recursive: true, force: true });
});

test("network: this computer's own services and link-local never; local network only when asked", async () => {
  for (const address of ["127.0.0.1", "::1", "169.254.169.254", "168.63.129.16", "::ffff:168.63.129.16", "0.0.0.0", "::ffff:127.0.0.1", "fe80::1"]) assert.equal(isBlockedAddress(address), true, address);
  for (const address of ["10.0.0.5", "192.168.1.2", "100.64.0.1", "8.8.8.8"]) assert.equal(isBlockedAddress(address), false, address);
  assert.equal(isLanAddress("192.168.1.2"), true);
  assert.equal(isLanAddress("8.8.8.8"), false);
  const lookup = async host => host === "intranet.test" ? [{ address: "10.1.2.3" }] : host === "public.test" ? [{ address: "93.184.216.34" }] : host === "self.test" ? [{ address: "127.0.0.1" }] : Promise.reject(new Error("nx"));
  assert.equal((await tunnelVerdict("intranet.test", 443, "off", lookup)).code, "disabled");
  assert.deepEqual(await tunnelVerdict("intranet.test", 443, "lan", lookup), { ok: true, address: "10.1.2.3" });
  assert.equal((await tunnelVerdict("public.test", 443, "lan", lookup)).code, "outside-lan");
  assert.equal((await tunnelVerdict("public.test", 443, "all", lookup)).ok, true);
  assert.equal((await tunnelVerdict("self.test", 80, "all", lookup)).code, "blocked");
  assert.equal((await tunnelVerdict("nowhere.test", 80, "all", lookup)).code, "unresolved");
  assert.equal((await tunnelVerdict("localhost", 80, "all", lookup, { proxied: true })).code, "blocked");
  assert.equal((await tunnelVerdict("metadata.google.internal", 80, "all", lookup, { proxied: true })).code, "blocked");
  assert.equal((await tunnelVerdict("only-the-proxy.test", 443, "all", lookup, { proxied: true })).code, "unresolved");
  assert.equal((await tunnelVerdict("only-the-proxy.test", 443, "lan", lookup, { proxied: true })).code, "unresolved");
});

test("the connector registers as the signed-in person and answers a job", async () => {
  const seen = { connect: null, results: [] };
  let served = false;
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const send = value => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(value)); };
    if (req.url === "/api/auth/session") return send({ kind: "session", identity: "perspicax" });
    if (req.url === "/api/me/preferences") return send({ preferences: {} });
    if (req.url === "/api/desktop-bridge/connect") { seen.connect = { body: JSON.parse(body), secret: req.headers["x-sagax-bridge-secret"] }; return send({ ok: true }); }
    if (req.url.endsWith("/poll")) {
      if (served) { await new Promise(resolve => setTimeout(resolve, 200)); return send({ job: null }); }
      served = true;
      return send({ job: { id: "6f9619ff-8b86-4011-b42d-00c04fc964ff", operation: { action: "list_files", path: "~/work" } } });
    }
    if (req.url.endsWith("/lease")) return send({ active: true });
    if (req.url.endsWith("/result")) { seen.results.push(JSON.parse(body)); return send({ ok: true }); }
    res.statusCode = 404; send({});
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const home = sandboxHome();
  const bridge = createDesktopBridge({
    environment: () => ({ id: "org", name: "Example", origin }), fetch: globalThis.fetch, cookieHeader: async () => "",
    home, attachmentsDir: path.join(home, "tmp"), protectedPaths: [path.join(home, "app-data")], activityFile: path.join(home, "app-data", "bridge-activity.jsonl"),
    WebSocketImpl: null, hostname: "Ada-Mac", platform: "darwin", retryMs: 50,
  });
  bridge.sync();
  for (let tries = 0; tries < 100 && !seen.results.length; tries++) await new Promise(resolve => setTimeout(resolve, 30));
  bridge.close();
  server.close();
  assert.equal(seen.connect.body.name, "Ada-Mac");
  assert.equal(seen.connect.body.platform, "darwin");
  assert.match(seen.connect.secret, /^[a-f0-9]{64}$/);
  assert.equal(seen.connect.body.capabilities.computer, false);
  assert.equal(seen.results[0].jobId, "6f9619ff-8b86-4011-b42d-00c04fc964ff");
  assert.match(seen.results[0].result.content[0].text, /notes\.md/);
  assert.equal(bridge.activity(5)[0].action, "list_files");
  fs.rmSync(home, { recursive: true, force: true });
});

test("#4158: a Mac reports its On apps with the mac_* tools this app runs for them", async () => {
  const seen = { report: null };
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const send = value => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(value)); };
    if (req.url === "/api/auth/session") return send({ kind: "session", identity: "perspicax" });
    if (req.url === "/api/me/preferences") return send({ preferences: {} });
    if (req.url === "/api/desktop-bridge/connect") return send({ ok: true });
    if (req.url.endsWith("/mac-apps")) { seen.report = JSON.parse(body); return send({ ok: true }); }
    if (req.url.endsWith("/poll")) { await new Promise(resolve => setTimeout(resolve, 200)); return send({ job: null }); }
    res.statusCode = 404; send({});
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const home = sandboxHome();
  const bridge = createDesktopBridge({
    environment: () => ({ id: "org", name: "Example", origin }), fetch: globalThis.fetch, cookieHeader: async () => "",
    home, attachmentsDir: path.join(home, "tmp"), protectedPaths: [path.join(home, "app-data")], activityFile: path.join(home, "app-data", "bridge-activity.jsonl"),
    WebSocketImpl: null, hostname: "Ada-Mac", platform: "darwin", retryMs: 50,
    macApp: async () => ({ content: [{ type: "text", text: "ok" }] }), macAppsOn: () => ["notes"],
  });
  bridge.sync();
  for (let tries = 0; tries < 100 && !seen.report; tries++) await new Promise(resolve => setTimeout(resolve, 30));
  bridge.close();
  server.close();
  assert.deepEqual(seen.report.on, ["notes"]);
  assert.ok(seen.report.tools.includes("mac_notes_update"));
  assert.ok(seen.report.tools.every((name) => name.startsWith("mac_notes_")));
  fs.rmSync(home, { recursive: true, force: true });
});

// ── system proxies: HTTP, SOCKS5 (with and without auth), SOCKS4a, PAC ──

test("the system's proxy answer (PAC result) becomes the routes to try, in order", () => {
  assert.deepEqual(proxyChain("PROXY proxy.corp:3128; DIRECT"), [{ type: "http", host: "proxy.corp", port: 3128 }, { type: "direct" }]);
  assert.deepEqual(proxyChain("DIRECT"), [{ type: "direct" }]);
  assert.deepEqual(proxyChain(""), [{ type: "direct" }]);
  assert.deepEqual(proxyChain("SOCKS5 s:1080"), [{ type: "socks5", host: "s", port: 1080 }]);
  assert.deepEqual(proxyChain("SOCKS s:1080; HTTPS [::1]:8443"), [{ type: "socks4", host: "s", port: 1080 }, { type: "https", host: "::1", port: 8443 }]);
  assert.deepEqual(proxyChain("QUIC q:443; PROXY p:99999"), [{ type: "direct" }]);
});

test("SOCKS credentials come from the desktop's environment, for that proxy only", () => {
  const find = proxyCredentialsFromEnv({ ALL_PROXY: "socks5h://ada:p%40ss@Socks.Corp:1081", HTTP_PROXY: "http://x:y@h:1" });
  assert.deepEqual(find({ host: "socks.corp", port: 1081 }), { username: "ada", password: "p@ss", source: "env" });
  assert.equal(find({ host: "socks.corp", port: 1080 }), null);
  assert.equal(find({ host: "h", port: 1 }), null);
  assert.equal(proxyCredentialsFromEnv({ ALL_PROXY: "socks5://s:1080" })({ host: "s", port: 1080 }), null);
});

/** An echo server that answers "hello" first, then echoes. */
async function echoServer() {
  // A client that resets its side (a test that ends, a refused route) must
  // not surface as an unhandled ECONNRESET after the test.
  const server = net.createServer(socket => { socket.on("error", () => {}); socket.write("hello:"); socket.pipe(socket); });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return server;
}

/** A minimal SOCKS5 proxy (RFC 1928/1929) that sends every CONNECT to
 * `upstreamPort` on loopback and remembers what it was asked. */
async function fakeSocks5({ upstreamPort, credentials = null, version = 5 }) {
  const seen = [];
  const server = net.createServer(socket => {
    let buffer = Buffer.alloc(0);
    let stage = "greeting";
    socket.on("error", () => {});
    socket.on("data", chunk => {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        if (version === 4 && stage === "greeting") {
          const nul = buffer.indexOf(0, 8);
          if (nul < 0) return;
          const nameEnd = buffer.indexOf(0, nul + 1);
          const isName = buffer[4] === 0 && buffer[5] === 0 && buffer[6] === 0 && buffer[7] !== 0;
          if (isName && nameEnd < 0) return;
          seen.push({ host: isName ? buffer.subarray(nul + 1, nameEnd).toString() : [...buffer.subarray(4, 8)].join("."), port: buffer.readUInt16BE(2) });
          buffer = buffer.subarray(isName ? nameEnd + 1 : nul + 1);
          stage = "relay";
          const upstream = net.connect({ host: "127.0.0.1", port: upstreamPort }, () => {
            socket.write(Buffer.from([0, 0x5a, 0, 0, 0, 0, 0, 0]));
            socket.removeAllListeners("data"); if (buffer.length) upstream.write(buffer); socket.pipe(upstream); upstream.pipe(socket);
          });
          upstream.on("error", () => socket.destroy());
          return;
        }
        if (stage === "greeting") {
          if (buffer.length < 2 || buffer.length < 2 + buffer[1]) return;
          const methods = [...buffer.subarray(2, 2 + buffer[1])];
          buffer = buffer.subarray(2 + buffer[1]);
          const want = credentials ? 2 : 0;
          if (!methods.includes(want)) { socket.end(Buffer.from([5, 0xff])); return; }
          socket.write(Buffer.from([5, want]));
          stage = credentials ? "auth" : "request";
        } else if (stage === "auth") {
          if (buffer.length < 2) return;
          const userLength = buffer[1];
          if (buffer.length < 3 + userLength) return;
          const passLength = buffer[2 + userLength];
          if (buffer.length < 3 + userLength + passLength) return;
          const user = buffer.subarray(2, 2 + userLength).toString();
          const pass = buffer.subarray(3 + userLength, 3 + userLength + passLength).toString();
          buffer = buffer.subarray(3 + userLength + passLength);
          const ok = user === credentials.username && pass === credentials.password;
          socket.write(Buffer.from([1, ok ? 0 : 1]));
          if (!ok) { socket.end(); return; }
          stage = "request";
        } else if (stage === "request") {
          if (buffer.length < 5) return;
          const type = buffer[3];
          const length = type === 1 ? 4 : type === 4 ? 16 : 1 + buffer[4];
          if (buffer.length < 4 + length + 2) return;
          const host = type === 3 ? buffer.subarray(5, 5 + buffer[4]).toString() : type === 1 ? [...buffer.subarray(4, 8)].join(".") : buffer.subarray(4, 20).toString("hex");
          seen.push({ host, port: buffer.readUInt16BE(4 + length) });
          buffer = buffer.subarray(4 + length + 2);
          stage = "relay";
          const upstream = net.connect({ host: "127.0.0.1", port: upstreamPort }, () => {
            // The reply and the first relayed bytes may share one packet.
            socket.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0, 0]));
            socket.removeAllListeners("data"); if (buffer.length) upstream.write(buffer); socket.pipe(upstream); upstream.pipe(socket);
          });
          upstream.on("error", () => socket.end(Buffer.from([5, 5, 0, 1, 0, 0, 0, 0, 0, 0])));
          return;
        } else return;
      }
    });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return { server, seen, port: server.address().port };
}

const exchange = (socket, message) => new Promise((resolve, reject) => {
  let got = "";
  socket.on("data", chunk => { got += chunk; if (got.length >= 6 + message.length) { resolve(got); socket.destroy(); } });
  socket.on("error", reject);
  socket.resume();
  socket.write(message);
});

test("SOCKS5 without a password: the proxy resolves the name, nothing goes direct", async () => {
  const echo = await echoServer();
  const socks = await fakeSocks5({ upstreamPort: echo.address().port });
  const direct = [];
  const pinned = "93.184.216.34";
  const { socket, via } = await openConnection("intranet.corp", 443, pinned, proxyChain(`SOCKS5 127.0.0.1:${socks.port}`), {
    connect: options => { if (options.port !== socks.port) direct.push(options); return new Promise((resolve, reject) => { const s = net.connect(options, () => resolve(s)); s.once("error", reject); }); },
  });
  assert.equal(via, `socks5 127.0.0.1:${socks.port}`);
  assert.equal(await exchange(socket, "ping"), "hello:ping");
  assert.deepEqual(socks.seen, [{ host: pinned, port: 443 }]);
  assert.deepEqual(direct, []);
  socks.server.close(); echo.close();
});

test("SOCKS5 with a user name and password", async () => {
  const echo = await echoServer();
  const socks = await fakeSocks5({ upstreamPort: echo.address().port, credentials: { username: "ada", password: "s3cret" } });
  const chain = proxyChain(`SOCKS5 127.0.0.1:${socks.port}`);
  const { socket } = await openConnection("93.184.216.34", 80, "93.184.216.34", chain, { credentials: () => ({ username: "ada", password: "s3cret" }) });
  assert.equal(await exchange(socket, "x"), "hello:x");
  assert.deepEqual(socks.seen, [{ host: "93.184.216.34", port: 80 }]);
  await assert.rejects(openConnection("a.test", 80, "93.184.216.34", chain, { credentials: () => ({ username: "ada", password: "wrong" }) }), /refused the user name and password/);
  await assert.rejects(openConnection("a.test", 80, "93.184.216.34", chain), /asks for a user name and password/);
  socks.server.close(); echo.close();
});

test("SOCKS4a (the PAC keyword SOCKS)", async () => {
  const echo = await echoServer();
  const socks = await fakeSocks5({ upstreamPort: echo.address().port, version: 4 });
  const { socket, via } = await openConnection("wiki.corp", 8080, "93.184.216.34", proxyChain(`SOCKS 127.0.0.1:${socks.port}`));
  assert.equal(via, `socks4 127.0.0.1:${socks.port}`);
  assert.equal(await exchange(socket, "y"), "hello:y");
  assert.deepEqual(socks.seen, [{ host: "93.184.216.34", port: 8080 }]);
  socks.server.close(); echo.close();
});

test("HTTP CONNECT keeps bytes that arrive with the proxy's answer", async () => {
  const proxy = net.createServer(socket => socket.on("error", () => {}).once("data", () => socket.write("HTTP/1.1 200 Connection established\r\n\r\nhello:")));
  await new Promise(resolve => proxy.listen(0, "127.0.0.1", resolve));
  const { socket } = await openConnection("example.test", 443, "93.184.216.34", proxyChain(`PROXY 127.0.0.1:${proxy.address().port}`));
  const first = await new Promise(resolve => { socket.once("data", chunk => resolve(String(chunk))); socket.resume(); });
  assert.equal(first, "hello:");
  socket.destroy(); proxy.close();
});

test("a proxy that fails is never replaced by a direct connection, unless the PAC answer lists DIRECT after it", async () => {
  const dead = net.createServer(); await new Promise(resolve => dead.listen(0, "127.0.0.1", resolve));
  const port = dead.address().port; dead.close();
  const echo = await echoServer();
  await assert.rejects(openConnection("127.0.0.1", echo.address().port, "127.0.0.1", proxyChain(`SOCKS5 127.0.0.1:${port}`)), /ECONNREFUSED/);
  const { socket, via } = await openConnection("127.0.0.1", echo.address().port, "127.0.0.1", proxyChain(`SOCKS5 127.0.0.1:${port}; DIRECT`));
  assert.equal(via, "direct");
  socket.destroy(); echo.close();
});

test("the tunnel asks the system (PAC) per destination and records the route", async () => {
  const echo = await echoServer();
  const socks = await fakeSocks5({ upstreamPort: echo.address().port });
  const asked = [];
  const records = [];
  const frames = [];
  class FakeSocket {
    constructor() { this.bufferedAmount = 0; this.readyState = 1; FakeSocket.last = this; queueMicrotask(() => this.onopen?.()); }
    send(data) { frames.push(Buffer.from(data)); }
    close() { this.onclose?.(); }
  }
  const tunnel = openDesktopTunnel({
    url: "ws://server.test/tunnel", headers: {}, WebSocketImpl: FakeSocket,
    resolveProxy: async url => { asked.push(url); return `SOCKS5 127.0.0.1:${socks.port}`; },
    lookup: async () => [{ address: "93.184.216.34" }],
    record: entry => records.push(entry),
  });
  await tunnel.ready;
  FakeSocket.last.onmessage({ data: tunnelMessage(TUNNEL.OPEN, 7, Buffer.from(JSON.stringify({ host: "app.corp", port: 443 }))) });
  for (let tries = 0; tries < 100 && !frames.some(frame => frame[0] === TUNNEL.DATA); tries++) await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(asked, ["https://app.corp/"]);
  assert.equal(frames[0][0], TUNNEL.OPENED);
  assert.equal(frames.find(frame => frame[0] === TUNNEL.DATA).subarray(5).toString(), "hello:");
  assert.deepEqual(socks.seen, [{ host: "93.184.216.34", port: 443 }]);
  assert.deepEqual(records, [{ host: "app.corp", port: 443, ok: true, via: `socks5 127.0.0.1:${socks.port}` }]);
  tunnel.close(); socks.server.close(); echo.close();
});

test("an unresolved name is refused even when a proxy would resolve it", async () => {
  const echo = await echoServer();
  const socks = await fakeSocks5({ upstreamPort: echo.address().port });
  const frames = [];
  class FakeSocket {
    constructor() { this.bufferedAmount = 0; this.readyState = 1; FakeSocket.last = this; queueMicrotask(() => this.onopen?.()); }
    send(data) { frames.push(Buffer.from(data)); }
    close() { this.onclose?.(); }
  }
  const tunnel = openDesktopTunnel({
    url: "ws://server.test/tunnel", headers: {}, WebSocketImpl: FakeSocket,
    resolveProxy: async () => `SOCKS5 127.0.0.1:${socks.port}`,
    lookup: async () => { throw new Error("no local DNS for it"); },
  });
  await tunnel.ready;
  FakeSocket.last.onmessage({ data: tunnelMessage(TUNNEL.OPEN, 8, Buffer.from(JSON.stringify({ host: "only-the-proxy.test", port: 443 }))) });
  for (let tries = 0; tries < 100 && frames.length === 0; tries++) await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(frames[0][0], TUNNEL.FAILED);
  assert.deepEqual(socks.seen, []);
  const body = JSON.parse(frames[0].subarray(5).toString());
  assert.equal(body.code, "unresolved");
  tunnel.close(); socks.server.close(); echo.close();
});

/** A proxy password store on a temp file, "encrypted" by base64 so the test
 * can see nothing is stored in clear. */
function testStore(dir) {
  const file = path.join(dir, "proxy-passwords.bin");
  const encryption = { available: async () => true, encrypt: async value => Buffer.from(Buffer.from(value).toString("base64")), decrypt: async buffer => ({ result: Buffer.from(buffer.toString(), "base64").toString() }) };
  return { file, store: createProxyCredentialStore({ file, encryption, fs }) };
}

test("SOCKS5 with a password set in the system settings only: the person is asked once, the answer kept encrypted per proxy", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omb-proxy-pw-"));
  const echo = await echoServer();
  const socks = await fakeSocks5({ upstreamPort: echo.address().port, credentials: { username: "ada", password: "s3cret" } });
  const asked = [];
  const { file, store } = testStore(dir);
  // No ALL_PROXY: an app started from Finder, the Dock or the Start menu.
  const credentials = createProxyCredentials({ env: {}, store, prompt: async proxy => { asked.push(proxy); await new Promise(resolve => setTimeout(resolve, 20)); return { username: "ada", password: "s3cret" }; } });
  const chain = proxyChain(`SOCKS5 127.0.0.1:${socks.port}`);
  const options = { credentials, askCredentials: credentials.ask, credentialsRefused: credentials.refused };
  // two connections at once: one question
  const [first, second] = await Promise.all([openConnection("a.test", 80, "93.184.216.34", chain, options), openConnection("b.test", 80, "93.184.216.34", chain, options)]);
  assert.equal(await exchange(first.socket, "1"), "hello:1");
  assert.equal(await exchange(second.socket, "2"), "hello:2");
  assert.deepEqual(asked, [{ host: "127.0.0.1", port: socks.port }]);
  assert.equal(fs.readFileSync(file, "utf8").includes("s3cret"), false, "never stored in clear");
  // a later launch: the saved answer, no question
  const later = createProxyCredentials({ env: {}, store: testStore(dir).store, prompt: async () => { throw new Error("asked again"); } });
  const third = await openConnection("c.test", 80, "93.184.216.34", chain, { credentials: later, askCredentials: later.ask, credentialsRefused: later.refused });
  assert.equal(await exchange(third.socket, "3"), "hello:3");
  socks.server.close(); echo.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test("SOCKS5 password questions: Cancel is not asked again, a refused saved password is forgotten and asked again", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omb-proxy-pw-"));
  const echo = await echoServer();
  const socks = await fakeSocks5({ upstreamPort: echo.address().port, credentials: { username: "ada", password: "new" } });
  const chain = proxyChain(`SOCKS5 127.0.0.1:${socks.port}`);
  const proxy = { host: "127.0.0.1", port: socks.port };
  let asked = 0;
  const declining = createProxyCredentials({ env: {}, store: testStore(dir).store, prompt: async () => { asked++; return null; } });
  const decline = { credentials: declining, askCredentials: declining.ask, credentialsRefused: declining.refused };
  await assert.rejects(openConnection("a.test", 80, "93.184.216.34", chain, decline), error => error.code === "proxy-auth" && error.proxy === true);
  await assert.rejects(openConnection("a.test", 80, "93.184.216.34", chain, decline), /asks for a user name and password/);
  assert.equal(asked, 1);
  // an old saved password: refused, forgotten, the person asked, the new one kept
  const { store } = testStore(dir);
  await store.set(proxy, { username: "ada", password: "old" });
  const answers = [];
  const changed = createProxyCredentials({ env: {}, store, prompt: async () => { answers.push("asked"); return { username: "ada", password: "new" }; } });
  const { socket } = await openConnection("a.test", 80, "93.184.216.34", chain, { credentials: changed, askCredentials: changed.ask, credentialsRefused: changed.refused });
  assert.equal(await exchange(socket, "z"), "hello:z");
  assert.deepEqual(answers, ["asked"]);
  assert.deepEqual(await testStore(dir).store.get(proxy), { username: "ada", password: "new" });
  // the environment wins, and a refused environment password is not replaced by a question
  const fromEnv = createProxyCredentials({ env: { ALL_PROXY: `socks5://ada:wrong@127.0.0.1:${socks.port}` }, store, prompt: async () => { throw new Error("asked"); } });
  await assert.rejects(openConnection("a.test", 80, "93.184.216.34", chain, { credentials: fromEnv, askCredentials: fromEnv.ask, credentialsRefused: fromEnv.refused }), /refused the user name and password/);
  assert.deepEqual(await store.get(proxy), { username: "ada", password: "new" });
  socks.server.close(); echo.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test("the proxy password question names the proxy, in French or English, with nothing to load", () => {
  const en = proxyPasswordPage({ host: "socks.corp", port: 1080 });
  assert.match(en, /socks\.corp:1080/);
  assert.match(en, /type="password"/);
  assert.match(en, /default-src 'none'/);
  assert.match(proxyPasswordPage({ host: "s", port: 1, french: true }), /Mot de passe/);
  assert.doesNotMatch(proxyPasswordPage({ host: "<img src=x>", port: 1 }), /<img/);
});

test("the server learns a coarse reason; the proxy's address and the local error stay in the activity log", async () => {
  const dead = net.createServer(); await new Promise(resolve => dead.listen(0, "127.0.0.1", resolve));
  const port = dead.address().port; dead.close();
  const records = [];
  const frames = [];
  class FakeSocket {
    constructor() { this.bufferedAmount = 0; this.readyState = 1; FakeSocket.last = this; queueMicrotask(() => this.onopen?.()); }
    send(data) { frames.push(Buffer.from(data)); }
    close() { this.onclose?.(); }
  }
  const tunnel = openDesktopTunnel({
    url: "ws://server.test/tunnel", headers: {}, WebSocketImpl: FakeSocket,
    resolveProxy: async () => `SOCKS5 127.0.0.1:${port}`,
    lookup: async () => [{ address: "93.184.216.34" }],
    record: entry => records.push(entry),
  });
  await tunnel.ready;
  FakeSocket.last.onmessage({ data: tunnelMessage(TUNNEL.OPEN, 3, Buffer.from(JSON.stringify({ host: "example.test", port: 443 }))) });
  for (let tries = 0; tries < 100 && !frames.some(frame => frame[0] === TUNNEL.FAILED); tries++) await new Promise(resolve => setTimeout(resolve, 20));
  const failed = JSON.parse(frames.find(frame => frame[0] === TUNNEL.FAILED).subarray(5).toString());
  assert.equal(failed.message, "Could not connect to example.test:443 from this computer (the system proxy refused the connection or could not be reached)");
  assert.doesNotMatch(failed.message, new RegExp(String(port)));
  assert.match(records[0].error, /ECONNREFUSED/);
  assert.equal(coarseFailure(Object.assign(new Error("x"), { code: "proxy-auth" })), "the system proxy needs a user name and password");
  assert.equal(coarseFailure(new Error("connect ECONNREFUSED 10.1.2.3:443")), "the destination refused the connection or could not be reached");
  tunnel.close();
});

test("a system proxy lookup that fails (PAC out of reach) goes direct, and the activity log says why", async () => {
  const echo = await echoServer();
  const records = [];
  const frames = [];
  class FakeSocket {
    constructor() { this.bufferedAmount = 0; this.readyState = 1; FakeSocket.last = this; queueMicrotask(() => this.onopen?.()); }
    send(data) { frames.push(Buffer.from(data)); }
    close() { this.onclose?.(); }
  }
  const tunnel = openDesktopTunnel({
    url: "ws://server.test/tunnel", headers: {}, WebSocketImpl: FakeSocket,
    resolveProxy: async () => { throw new Error("PAC script failed"); },
    lookup: async () => [{ address: "93.184.216.34" }],
    connect: () => new Promise((resolve, reject) => { const s = net.connect({ host: "127.0.0.1", port: echo.address().port }, () => resolve(s)); s.once("error", reject); }),
    record: entry => records.push(entry),
  });
  await tunnel.ready;
  FakeSocket.last.onmessage({ data: tunnelMessage(TUNNEL.OPEN, 5, Buffer.from(JSON.stringify({ host: "example.test", port: 443 }))) });
  for (let tries = 0; tries < 100 && !records.length; tries++) await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(records, [{ host: "example.test", port: 443, ok: true, via: "direct (system proxy lookup failed)" }]);
  tunnel.close(); echo.close();
});

// ── Local VM creation on this computer, after the person's yes ──
// The same one-click setup as the Computer tab (electron/local-vm.mjs), from
// the server's recipe, started by a bot only after the person's yes here.

const VM_HOME = "/Users/ada";
const VM_DATA = `${VM_HOME}/.sagax`;
const VM_WORKSPACE = `${VM_DATA}/vm-home`;
const CONTAINER = "openmausbot-computer";
const IMAGE = "localhost/openmausbot/cua-local-vm:driver-0.20.0-v5";
const BASE_IMAGE = `docker.io/trycua/xfce-cua@sha256:${"a".repeat(64)}`;
const IMAGE_LABELS = { "com.openmausbot.local-vm": "1", "com.openmausbot.cua-driver": "0.20.0" };

function vmSpec() {
  const run = runtime => ["run", "-d", "--name", CONTAINER, ...(runtime === "podman" ? ["--userns", "keep-id:uid=1000,gid=1000"] : []),
    "--label", "com.openmausbot.local-vm=1", "--label", "com.openmausbot.workspace-path=__SAGAX_WORKSPACE__",
    "--cap-drop", "ALL", "--cap-add", "SETUID", "--mount", "type=bind,source=__SAGAX_WORKSPACE__,target=/home/cua/workspace",
    "-e", "VNC_PW=__SAGAX_VNC_PW__", "-p", "127.0.0.1:6080:6901", IMAGE];
  return { version: 1, container: CONTAINER, image: IMAGE, baseImage: BASE_IMAGE, imageLabels: IMAGE_LABELS, dockerfile: `FROM ${BASE_IMAGE}\nUSER root\n`, run: { docker: run("docker"), podman: run("podman") } };
}

/** A fake Docker Desktop recording every call; `existing` is a container. */
function fakeRuntime({ image = false, existing = null, fail = {}, gate = null, runtime = true } = {}) {
  const calls = [];
  let current = existing;
  let built = image;
  const ok = stdout => ({ code: 0, stdout, stderr: "" });
  const no = stderr => ({ code: 1, stdout: "", stderr });
  const exec = async argv => {
    calls.push(argv);
    if (!runtime) return no("ENOENT");
    const [, verb, ...rest] = argv;
    if (verb === "version") return ok("27.3.1\n");
    if (verb === "info") return ok("Docker Desktop\n");
    if (verb === "context") return ok(`unix://${VM_HOME}/.docker/run/docker.sock\n`);
    if (verb === "ps") return ok(current ? `${CONTAINER}\t${current.State.Running ? "running" : "exited"}\n` : "");
    if (verb === "inspect") return current && rest[0] === CONTAINER ? ok(JSON.stringify([current])) : no("No such object");
    if (verb === "image") return built ? ok(JSON.stringify([{ Config: { Labels: IMAGE_LABELS } }])) : no("No such image");
    if (verb === "pull") { if (gate) await gate; return fail.pull ? no("network down") : ok("pulled"); }
    if (verb === "build") { built = true; return ok("built"); }
    if (verb === "run") { current = vmContainer({ source: VM_WORKSPACE }); return ok("abc\n"); }
    if (verb === "start") { current.State.Running = true; return ok(""); }
    return ok("");
  };
  return { exec, calls };
}

function vmContainer({ source = VM_WORKSPACE, running = false } = {}) {
  return { Name: `/${CONTAINER}`, State: { Running: running, Status: running ? "running" : "exited" }, Config: { Image: IMAGE, Labels: { "com.openmausbot.local-vm": "1", "com.openmausbot.workspace-path": source } }, Mounts: [{ Type: "bind", Source: source, Destination: "/home/cua/workspace" }] };
}

const vmFor = (runtime, extra = {}) => createLocalVm({
  exec: runtime.exec, dataDir: VM_DATA, home: VM_HOME, platform: "darwin", env: {},
  exists: file => [VM_WORKSPACE, `${VM_HOME}/.docker/run/docker.sock`, "/Applications/Docker.app"].includes(file),
  mkdir: async () => {}, makeTemp: async () => "/tmp/ctx", writeFile: async () => {}, removeDir: async () => {}, pollMs: 1, ...extra,
});

test("Local VM create: the person declines on this computer, nothing is created", async () => {
  const runtime = fakeRuntime();
  const asked = [];
  const vm = vmFor(runtime, { confirmCreate: async question => { asked.push(question); return false; } });
  const progress = [];
  const result = await vm.create({ spec: vmSpec(), progress: message => progress.push(message) });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /declined/);
  // nothing reported before (or without) the yes: the turn never shows set up
  assert.deepEqual(progress, []);
  assert.equal(asked[0].runtime, "Docker Desktop");
  assert.equal(asked[0].needsImage, true);
  assert.equal(runtime.calls.some(argv => ["pull", "build", "run"].includes(argv[1])), false);
});

test("Local VM create: yes on this computer, the image is prepared and the VM created like the Computer tab, progress goes to the turn", async () => {
  const runtime = fakeRuntime();
  const progress = [];
  const vm = vmFor(runtime, { confirmCreate: async () => true });
  const result = await vm.create({ spec: vmSpec(), progress: message => progress.push(message) });
  assert.equal(result.isError, undefined, result.content[0].text);
  assert.match(result.content[0].text, /is ready on this computer/);
  assert.deepEqual(runtime.calls.filter(argv => ["pull", "build", "run"].includes(argv[1])).map(argv => argv[1]), ["pull", "build", "run"]);
  const runArgv = runtime.calls.find(argv => argv[1] === "run");
  assert.ok(runArgv.includes(IMAGE));
  assert.ok(runArgv.some(arg => arg.includes(`source=${VM_WORKSPACE},`)));
  assert.ok(!runArgv.some(arg => arg.includes("__SAGAX_")));
  assert.ok(runArgv.includes("ALL"), "capabilities dropped");
  assert.ok(progress.includes("Creating the Local VM"));
  assert.ok(progress.some(message => message.startsWith("Preparing the Local VM desktop image (Downloading")));
  assert.ok(progress.includes("Starting the Local VM"));
});

test("Local VM create: an existing VM, a stale one, a prepared image, no runtime, a bad recipe, a failed download, an old app", async () => {
  const existing = vmFor(fakeRuntime({ existing: vmContainer() }), { confirmCreate: async () => assert.fail("no prompt for an existing VM") });
  assert.match((await existing.create({ spec: vmSpec() })).content[0].text, /already exists .*Start it/);
  // a VM bound to a deleted folder is never repaired by a bot: the Computer tab does it
  const staleRuntime = fakeRuntime({ existing: vmContainer({ source: "/private/var/folders/x/T/omb-test/.sagax/vm-home" }) });
  const stale = await vmFor(staleRuntime, { confirmCreate: async () => assert.fail("no prompt for a stale VM") }).create({ spec: vmSpec() });
  assert.equal(stale.isError, true);
  assert.match(stale.content[0].text, /Repair it from the Computer tab/);
  assert.equal(staleRuntime.calls.some(argv => ["rm", "run"].includes(argv[1])), false);
  const prepared = fakeRuntime({ image: true });
  const asked = [];
  await vmFor(prepared, { confirmCreate: async question => { asked.push(question); return true; } }).create({ spec: vmSpec() });
  assert.equal(asked[0].needsImage, false);
  assert.equal(prepared.calls.some(argv => argv[1] === "pull"), false);
  const none = createLocalVm({ exec: fakeRuntime({ runtime: false }).exec, dataDir: VM_DATA, home: VM_HOME, platform: "darwin", env: {}, exists: () => false, confirmCreate: async () => true });
  await assert.rejects(none.create({ spec: vmSpec() }), /No container runtime/);
  await assert.rejects(vmFor(fakeRuntime(), { confirmCreate: async () => true }).create({ spec: { ...vmSpec(), container: "elsewhere" } }), /recipe this app does not accept/);
  const offline = await vmFor(fakeRuntime({ fail: { pull: true } }), { confirmCreate: async () => true }).create({ spec: vmSpec() });
  assert.equal(offline.isError, true);
  assert.match(offline.content[0].text, /Creating the Local VM failed: Download failed: network down/);
  await assert.rejects(vmFor(fakeRuntime()).create({ spec: vmSpec() }), /cannot create a Local VM here/);
});

test("Local VM create: a turn that ends does not stop a creation under way; the next one attaches to it", async () => {
  let release;
  const runtime = fakeRuntime({ gate: new Promise(resolve => { release = resolve; }) });
  const vm = vmFor(runtime, { confirmCreate: async () => true });
  const turn = new AbortController();
  const first = vm.create({ spec: vmSpec(), signal: turn.signal });
  for (let tries = 0; tries < 50 && !runtime.calls.some(argv => argv[1] === "pull"); tries++) await new Promise(resolve => setTimeout(resolve, 5));
  turn.abort();
  assert.match((await first).content[0].text, /keeps being created/);
  assert.equal(JSON.parse((await vm.status()).content[0].text).setup.state, "running");
  const progress = [];
  const second = vm.create({ spec: vmSpec(), progress: message => progress.push(message) });
  release();
  assert.match((await second).content[0].text, /is ready/);
  assert.match(progress[0], /^Already being created on this computer: Preparing the Local VM desktop image/);
  assert.equal(runtime.calls.filter(argv => argv[1] === "run").length, 1);
});

test("the connector sends a Local VM creation's progress to the server", async () => {
  const seen = { progress: [], results: [] };
  let served = false;
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const send = value => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(value)); };
    if (req.url === "/api/auth/session") return send({ kind: "session", identity: "perspicax" });
    if (req.url === "/api/me/preferences") return send({ preferences: {} });
    if (req.url === "/api/desktop-bridge/connect") return send({ ok: true });
    if (req.url.endsWith("/poll")) {
      if (served) { await new Promise(resolve => setTimeout(resolve, 200)); return send({ job: null }); }
      served = true;
      return send({ job: { id: "6f9619ff-8b86-4011-b42d-00c04fc964fe", operation: { action: "vm_create", arguments: { spec: vmSpec() }, timeout_seconds: 600 } } });
    }
    if (req.url.endsWith("/lease")) return send({ active: true });
    if (req.url.endsWith("/progress")) { seen.progress.push(JSON.parse(body)); return send({ ok: true }); }
    if (req.url.endsWith("/result")) { seen.results.push(JSON.parse(body)); return send({ ok: true }); }
    res.statusCode = 404; send({});
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const home = sandboxHome();
  const bridge = createDesktopBridge({
    environment: () => ({ id: "org", name: "Example", origin }), fetch: globalThis.fetch, cookieHeader: async () => "",
    home, attachmentsDir: path.join(home, "tmp"), activityFile: path.join(home, "app-data", "bridge-activity.jsonl"),
    WebSocketImpl: null, retryMs: 50,
    localVm: vmFor(fakeRuntime({ image: true }), { confirmCreate: async () => true }),
  });
  bridge.sync();
  for (let tries = 0; tries < 100 && !seen.results.length; tries++) await new Promise(resolve => setTimeout(resolve, 30));
  bridge.close();
  server.close();
  assert.match(seen.results[0].result.content[0].text, /is ready/);
  assert.ok(seen.progress.length >= 2);
  assert.ok(seen.progress.every(entry => entry.jobId === "6f9619ff-8b86-4011-b42d-00c04fc964fe"));
  assert.ok(seen.progress.some(entry => entry.message === "Creating the Local VM"));
  fs.rmSync(home, { recursive: true, force: true });
});

// #2606: a read of a missing absolute path quoted 'qa-missing.txt' without its
// folder (the shared-computer basename rule was applied to the person's own
// computer), so the bot could not prove which path was opened.
test("a failed read on the person's own computer quotes the absolute path it opened", async () => {
  const home = sandboxHome();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omb-bridge-read-"));
  const missing = path.join(dir, "qa-missing.txt");
  let thrown;
  try { await executeBridgeOperation({ action: "read_file", path: missing }, deps(home), signal()); } catch (error) { thrown = error; }
  assert.ok(thrown, "the read of a missing file fails");
  const result = bridgeOperationError(thrown);
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /ENOENT/);
  assert.ok(result.content[0].text.includes(missing), result.content[0].text);
  // counter-test: an existing absolute path is read
  const present = path.join(dir, "qa-present.txt");
  fs.writeFileSync(present, "known line\n");
  const read = await executeBridgeOperation({ action: "read_file", path: present }, deps(home), signal());
  assert.match(read.content[0].text, /known line/);
});

// #2773: in solo mode the Sagax server runs on this computer; run_command
// never reaches the app's own data by name or as its working directory.
test("run_command refuses the app's own data folder, by any spelling", async () => {
  const home = sandboxHome();
  const appData = path.join(home, "app-data");
  for (const command of [
    `cat ${appData}/Cookies`,
    "cat ~/app-data/Cookies",
    "sqlite3 $HOME/app-data/messages.db .tables",
    "cp \"${HOME}/app-data/Cookies\" /tmp/x",
    "cat app-data/Cookies",
    "cd ./app-data && ls",
  ]) {
    await assert.rejects(executeBridgeOperation({ action: "run_command", command }, deps(home), signal()), /app's own data/, command);
  }
  await assert.rejects(executeBridgeOperation({ action: "run_command", command: "ls", cwd: "~/app-data" }, deps(home), signal()), /cannot be accessed/i);
  const fine = await executeBridgeOperation({ action: "run_command", command: "ls work my-app-data-notes; echo app-data-free" }, deps(home), signal());
  assert.match(fine.content[0].text, /app-data-free/);
  assert.equal(commandNamesAppData("sqlite3 ~/.openmausbot/messages.db", [path.join(home, ".sagax")], home), path.join(home, ".openmausbot"));
  assert.equal(commandNamesAppData("grep -r sagax ~/work", [path.join(home, ".sagax")], home), null);
});

// A bot may have closed a subfolder of its own (chmod 0500 or 0000), so a
// plain rm may not remove it: opened back then removed after the test.
function botTmpRootFor(t) {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), "omb-bot-tmp-"));
  t.after(() => removeClosedTree(parent));
  return path.join(parent, "sagax-bots");
}

// #2828: each bot its own temporary folder on this computer and in the Local
// VM, a convenience so bots do not step on each other's files. #3582: every
// bot on this computer is the same person's, so another of their bots'
// folders is within reach like any other folder of theirs.
test("a bot's temporary folder is its own TMPDIR; the person's other bots' folders stay within reach", { skip: !posix }, async (t) => {
  const home = sandboxHome();
  const tmpRoot = botTmpRootFor(t);
  const botTmpKey = Buffer.alloc(32, 7);
  const d = { ...deps(home), botTmpRoot: tmpRoot, botTmpKey };
  const ada = "a".repeat(16);
  const bob = "b".repeat(16);
  const adaDir = path.join(tmpRoot, botTmpName(ada, botTmpKey));
  assert.equal(validBridgeOperation({ action: "run_command", command: "ls", tmp_scope: ada }), true);
  assert.equal(validBridgeOperation({ action: "read_file", path: "~/x", tmp_scope: ada }), true);
  assert.equal(validBridgeOperation({ action: "run_command", command: "ls", tmp_scope: "../x" }), false);
  assert.equal(validBridgeOperation({ action: "fetch_url", url: "https://x.example", tmp_scope: ada }), false);

  assert.match(botTmpName(ada, botTmpKey), /^[a-f0-9]{32}$/);
  assert.notEqual(botTmpName(ada, botTmpKey), botTmpName(bob, botTmpKey));
  const own = await executeBridgeOperation({ action: "run_command", command: "printf %s \"$TMPDIR\" && echo secret > \"$TMPDIR/note.txt\"", tmp_scope: ada }, d, signal());
  assert.ok(own.content[0].text.includes(botTmpName(ada, botTmpKey)), own.content[0].text);
  assert.equal(fs.statSync(adaDir).mode & 0o777, 0o700);
  const again = await executeBridgeOperation({ action: "read_file", path: path.join(adaDir, "note.txt"), tmp_scope: ada }, d, signal());
  assert.match(again.content[0].text, /secret/);
  // The folder of them all is an ordinary folder of the person's.
  assert.deepEqual(fs.readdirSync(tmpRoot), [path.basename(adaDir)]);

  // Bob, another bot of the same person, reaches Ada's folder: by file tool,
  // as working folder, by name in a command, by a climb or through a link.
  const read = await executeBridgeOperation({ action: "read_file", path: path.join(adaDir, "note.txt"), tmp_scope: bob }, d, signal());
  assert.match(read.content[0].text, /secret/);
  const listed = await executeBridgeOperation({ action: "list_files", path: tmpRoot, tmp_scope: bob }, d, signal());
  assert.ok(listed.content[0].text.includes(path.basename(adaDir)), listed.content[0].text);
  const found = await executeBridgeOperation({ action: "search_files", path: adaDir, pattern: "secret", tmp_scope: bob }, d, signal());
  assert.match(found.content[0].text, /note\.txt/);
  await executeBridgeOperation({ action: "write_file", path: path.join(adaDir, "from-bob.txt"), content: "hi", tmp_scope: bob }, d, signal());
  assert.equal(fs.readFileSync(path.join(adaDir, "from-bob.txt"), "utf8"), "hi");
  const inCwd = await executeBridgeOperation({ action: "run_command", command: "cat note.txt", cwd: adaDir, tmp_scope: bob }, d, signal());
  assert.match(inCwd.content[0].text, /secret/);
  const named = await executeBridgeOperation({ action: "run_command", command: `cat ${adaDir}/note.txt`, tmp_scope: bob }, d, signal());
  assert.match(named.content[0].text, /secret/);
  const climb = await executeBridgeOperation({ action: "run_command", command: "cat \"$TMPDIR\"/../*/note.txt", tmp_scope: bob }, d, signal());
  assert.match(climb.content[0].text, /secret/);
  fs.symlinkSync(adaDir, path.join(home, "work", "peek"));
  const linked = await executeBridgeOperation({ action: "read_file", path: "~/work/peek/note.txt", tmp_scope: bob }, d, signal());
  assert.match(linked.content[0].text, /secret/);
  // The person (no scope) reads everything on their own computer too.
  const person = await executeBridgeOperation({ action: "read_file", path: path.join(adaDir, "note.txt") }, d, signal());
  assert.match(person.content[0].text, /secret/);
});

// Only macOS confines a bot's command at the operating system (sandbox-exec)
// for the app's own data; on Linux only the text check refuses it.
const noCommandConfinement = !posix ? true : process.platform === "linux" ? "no operating system confinement of a bot's command on Linux" : false;

// #3565: the same detour toward the app's own data. In solo mode the local
// server keeps every local bot's workspace and memory and the provider keys
// there: a bot's command finds none of it through the home folder, a glob, a
// climb or a link, whatever the command spells.
test("a bot's command cannot reach the app's own data through the home folder", { skip: noCommandConfinement }, async (t) => {
  const home = sandboxHome();
  const tmpRoot = botTmpRootFor(t);
  const dataDir = path.join(home, "data-dir");
  fs.mkdirSync(path.join(dataDir, "bots", "other", "workspace"), { recursive: true });
  fs.mkdirSync(path.join(dataDir, "bots", "other", "memory"), { recursive: true });
  fs.writeFileSync(path.join(dataDir, "bots", "other", "workspace", "plan.md"), "otherworkspace");
  fs.writeFileSync(path.join(dataDir, "bots", "other", "memory", "notes.md"), "othermemory");
  fs.writeFileSync(path.join(dataDir, "keys.json"), "providerkeys");
  fs.symlinkSync(dataDir, path.join(home, "work", "peek-data"));
  const d = { ...deps(home), appDataPaths: [path.join(home, "app-data"), dataDir], botTmpRoot: tmpRoot, botTmpKey: Buffer.alloc(32, 5) };
  for (const command of [
    "cat ./data-di?/keys.json",
    "cat */bots/*/workspace/plan.md */bots/*/memory/notes.md",
    "find . -name '*.md' -path '*bots*' -exec cat {} +",
    "cat work/peek-data/keys.json",
    "cd \"$(dirname \"$(pwd)\")\" && cat \"$(basename \"$OLDPWD\")\"/data-di?/keys.json",
    "cat ./app-dat?/Cookies",
  ]) {
    const out = await executeBridgeOperation({ action: "run_command", command, tmp_scope: "c".repeat(16) }, d, signal()).catch((error) => ({ content: [{ text: String(error) }] }));
    assert.doesNotMatch(JSON.stringify(out.content), /otherworkspace|othermemory|providerkeys|cookie jar/, command);
  }
  // The person's own files stay within reach of the bot's command.
  const work = await executeBridgeOperation({ action: "run_command", command: "cat work/notes.md", tmp_scope: "c".repeat(16) }, d, signal());
  assert.match(work.content[0].text, /ship the bridge/);
});

// The legacy home data folder (~/.openmausbot, before ~/.sagax) is the
// app's data too, when it is a folder of its own and not the link to the new
// one: the confinement hides it like the text check refuses it.
test("a bot's command cannot reach the app's legacy data folder either", { skip: noCommandConfinement }, async (t) => {
  const home = sandboxHome();
  fs.mkdirSync(path.join(home, ".sagax"));
  fs.mkdirSync(path.join(home, ".openmausbot"));
  fs.writeFileSync(path.join(home, ".openmausbot", "keys.json"), "legacykeys");
  const d = { ...deps(home), appDataPaths: [path.join(home, ".sagax")], botTmpRoot: botTmpRootFor(t), botTmpKey: Buffer.alloc(32, 6) };
  for (const command of ["cat ./.openmausbo?/keys.json", "cat .*/keys.json"]) {
    const out = await executeBridgeOperation({ action: "run_command", command, tmp_scope: "e".repeat(16) }, d, signal()).catch((error) => ({ content: [{ text: String(error) }] }));
    assert.doesNotMatch(JSON.stringify(out.content), /legacykeys/, command);
  }
});

// #2828 follow-up: the key lives in memory only, so the bot folders of an
// earlier run are unreachable: swept once per run, this run's kept.
test("the bot folders of an earlier run are swept, closed ones included", { skip: !posix }, async (t) => {
  const tmpRoot = botTmpRootFor(t);
  const old = path.join(tmpRoot, "c".repeat(32));
  const first = path.join(tmpRoot, "d".repeat(16));
  fs.mkdirSync(path.join(old, "shut"), { recursive: true });
  fs.writeFileSync(path.join(old, "shut", "f.txt"), "x");
  fs.chmodSync(path.join(old, "shut"), 0o500);
  fs.mkdirSync(first);
  fs.writeFileSync(path.join(tmpRoot, "other.txt"), "kept");
  // A link out of a bot folder is removed, never followed.
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "omb-bot-tmp-"));
  t.after(() => removeClosedTree(outside));
  fs.chmodSync(outside, 0o500);
  fs.symlinkSync(outside, path.join(old, "out"));
  // An earlier build left the folder of them all unlistable (#3582): opened back.
  fs.chmodSync(tmpRoot, 0o300);

  await sweepBotTmpRoot({ root: tmpRoot });
  assert.equal(fs.statSync(tmpRoot).mode & 0o777, 0o700);
  assert.deepEqual(fs.readdirSync(tmpRoot), ["other.txt"]);
  assert.equal(fs.statSync(outside).mode & 0o777, 0o500);

  // This run's folder is kept: the sweep of a fresh root spares it.
  const fresh = botTmpRootFor(t);
  const mine = await botTmpDir(fresh, "e".repeat(16), { key: Buffer.alloc(32, 9) });
  assert.deepEqual(fs.readdirSync(fresh), [path.basename(mine)]);
  // No root yet: nothing to do.
  await sweepBotTmpRoot({ root: path.join(fresh, "none") });
});

test("a bot folder made while the start sweep lists the root is kept", { skip: !posix }, async (t) => {
  const tmpRoot = botTmpRootFor(t);
  fs.mkdirSync(path.join(tmpRoot, "c".repeat(32)), { recursive: true });
  const fsp = fs.promises;
  const readdir = fsp.readdir;
  let making = null;
  fsp.readdir = async function (target, ...rest) {
    if (target === tmpRoot && !making) {
      // The bot folder lands between the sweep's start and its listing.
      making = botTmpDir(tmpRoot, "f".repeat(16), { key: Buffer.alloc(32, 7) });
      const name = botTmpName("f".repeat(16), Buffer.alloc(32, 7));
      for (let i = 0; i < 200 && !fs.existsSync(path.join(tmpRoot, name)); i += 1) await new Promise(r => setTimeout(r, 5));
    }
    return readdir.call(this, target, ...rest);
  };
  t.after(() => { fsp.readdir = readdir; });
  await sweepBotTmpRoot({ root: tmpRoot });
  const mine = await making;
  fsp.readdir = readdir;
  assert.deepEqual(fs.readdirSync(tmpRoot), [path.basename(mine)]);
});

test("on macOS a bot's command runs under sandbox-exec, denied the app's own data only", () => {
  const argv = sandboxedCommandArgv("ls", { hidden: ["/h/data"], shell: "/bin/zsh" });
  assert.equal(argv[0], "/usr/bin/sandbox-exec");
  assert.equal(argv[1], "-p");
  assert.deepEqual(argv.slice(3), ["/bin/zsh", "-lc", "ls"]);
  assert.equal(argv[2], '(version 1)(allow default)(allow process-info*)(allow sysctl-read)(deny file-read* file-write* (subpath "/h/data"))');
  // #3582: nothing of the bots' temporary folders in the profile.
  assert.doesNotMatch(argv[2], /sagax-bots/);
  assert.ok(sandboxedCommandArgv("ls", { hidden: ['/h/a"b'], shell: "/bin/sh" })[2].includes('"/h/a\\"b"'));
});

test("#5375: Apple Events commands skip sandbox-exec; refusals name System Settings", () => {
  assert.equal(commandNeedsAppleEvents("osascript -e 'tell application \"Terminal\" to count windows'"), true);
  assert.equal(commandNeedsAppleEvents("echo hi"), false);
  const ok = annotateAppleEventsFailure({ content: [{ type: "text", text: "hi\n[exit 0]" }] });
  assert.equal(ok.content.length, 1);
  const apple = annotateAppleEventsFailure({
    isError: true,
    content: [{ type: "text", text: "Terminal got an error: A privilege violation occurred. (-10004)\n[exit 1]" }],
  });
  assert.match(apple.content.at(-1).text, /Privacy & Security > Automation/);
  assert.match(apple.content.at(-1).text, /Sagax/);
  const ps = annotateAppleEventsFailure({
    isError: true,
    content: [{ type: "text", text: "zsh:1: operation not permitted: ps\n[exit 127]" }],
  });
  assert.match(ps.content.at(-1).text, /Full Disk Access|Automation/);
});

// #5752: macOS refuses to run a setuid or setgid program under sandbox-exec
// ("operation not permitted: ps", exit 127): /bin/ps and /usr/bin/top are
// setuid root. Such a command skips the profile, like Apple Events do.
function setIdPrograms(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omb-setid-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const make = (name, mode, body = `echo ${name}`) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, `#!/bin/sh\n${body}\n`);
    fs.chmodSync(file, mode);
    return file;
  };
  return { dir, make };
}

test("#5752: a setuid or setgid program is found by its bit, on PATH or by absolute path", { skip: !posix }, async (t) => {
  const { dir, make } = setIdPrograms(t);
  const suid = make("fakeps", 0o4755);
  const sgid = make("fakewrite", 0o2755);
  make("fakepgrep", 0o755);
  make("fakedata", 0o4644);
  const pathValue = [dir, "/usr/bin", "/bin"].join(path.delimiter);
  assert.equal(await commandSetIdProgram("fakeps -o pid= -p $$", { pathValue }), suid);
  // Any word of the command line, not only the first.
  assert.equal(await commandSetIdProgram("echo x | xargs fakeps", { pathValue }), suid);
  assert.equal(await commandSetIdProgram("sh -c 'fakeps aux' && true", { pathValue }), suid);
  assert.equal(await commandSetIdProgram("echo $(fakeps)", { pathValue }), suid);
  assert.equal(await commandSetIdProgram(`${suid} -A`, { pathValue: "" }), suid);
  // The kernel drops setgid for a group the owner is not in: checked as made.
  if (fs.statSync(sgid).mode & 0o2000) assert.equal(await commandSetIdProgram("fakewrite ada", { pathValue }), sgid);
  assert.equal(await commandSetIdProgram("fakepgrep -x zsh", { pathValue }), null);
  // Not a program (no execute bit), a missing one, an empty command.
  assert.equal(await commandSetIdProgram("fakedata", { pathValue }), null);
  assert.equal(await commandSetIdProgram("nosuchprogram-5752 --help", { pathValue }), null);
  assert.equal(await commandSetIdProgram("", { pathValue }), null);
  // The shell runs the first program it finds on PATH: a plain one earlier wins.
  const { dir: earlier, make: makeEarlier } = setIdPrograms(t);
  makeEarlier("fakeps", 0o755);
  assert.equal(await commandSetIdProgram("fakeps", { pathValue: [earlier, dir].join(path.delimiter) }), null);
});

test("#5752: on macOS a setuid program runs outside sandbox-exec; any other command stays confined; app data stays refused", { skip: !posix }, async (t) => {
  const { dir, make } = setIdPrograms(t);
  const sandboxExec = make("sandbox-exec", 0o755, "echo confined");
  const suid = make("fakeps", 0o4755, "echo outside");
  const home = sandboxHome();
  const d = { ...deps(home), platform: "darwin", sandboxExec, botTmpRoot: botTmpRootFor(t), botTmpKey: Buffer.alloc(32, 8) };
  const env = { PATH: [dir, process.env.PATH].join(path.delimiter) };
  const run = command => executeBridgeOperation({ action: "run_command", command, env, tmp_scope: "a".repeat(16) }, d, signal());
  assert.match((await run("echo hi")).content[0].text, /^confined/);
  assert.match((await run(`${suid} -o pid=`)).content[0].text, /^outside/);
  // Without a bot's scope (the person's own command) nothing is confined either.
  const person = await executeBridgeOperation({ action: "run_command", command: "echo mine", env }, d, signal());
  assert.match(person.content[0].text, /^mine/);
  // The text check still refuses the app's own data, setuid or not.
  await assert.rejects(run(`${suid} ${path.join(home, "app-data", "Cookies")}`), /Sagax app's own data/);
});

test("#5752: ps -o pid= -p $$ answers through the bridge on macOS; lsof and pgrep stay confined and answer", { skip: process.platform !== "darwin" || !fs.existsSync("/usr/bin/sandbox-exec") }, async (t) => {
  assert.equal(await commandSetIdProgram("ps -o pid= -p $$", { pathValue: process.env.PATH }), "/bin/ps");
  const home = sandboxHome();
  const d = { ...deps(home), botTmpRoot: botTmpRootFor(t), botTmpKey: Buffer.alloc(32, 9) };
  const run = command => executeBridgeOperation({ action: "run_command", command, tmp_scope: "b".repeat(16) }, d, signal());
  const ps = await run("ps -o pid= -p $$");
  assert.equal(ps.isError, undefined, ps.content[0].text);
  assert.match(ps.content[0].text, /^\s*\d+\s*\n\[exit 0\]$/);
  const top = await run("top -l 1 -n 0 | head -1");
  assert.equal(top.isError, undefined, top.content[0].text);
  assert.match(top.content[0].text, /Processes:/);
  // Not setuid: still under the profile, which allows reading processes.
  assert.equal(await commandSetIdProgram("lsof -p $$ && pgrep -x zsh", { pathValue: process.env.PATH }), null);
  const lsof = await run("lsof -p $$ | head -1");
  assert.equal(lsof.isError, undefined, lsof.content[0].text);
  assert.match(lsof.content[0].text, /^COMMAND\s+PID/);
});

test("the Local VM command gets the bot's own TMPDIR; the person's other bots' folders stay within reach", async () => {
  const ada = "a".repeat(16);
  const bob = "b".repeat(16);
  const key = Buffer.alloc(32, 5);
  const adaName = botTmpName(ada, key);
  const command = vmCommandWithBotTmp("python3 -c 'print(1)'", adaName);
  const dir = `/tmp/sagax-bots/${adaName}`;
  assert.ok(command.startsWith("sudo -n install -d -o root -g root -m 0755 /tmp/sagax-bots && "), command);
  assert.ok(command.includes(`-m 0700 ${dir} ||`), command);
  assert.ok(command.includes(`\nexport TMPDIR=${dir} TMP=${dir} TEMP=${dir}\n`), command);
  // #3582: the command keeps sudo (no no_new_privs).
  assert.ok(command.endsWith("\nexec bash -lc 'python3 -c '\\''print(1)'\\''" + "'"), command);
  assert.doesNotMatch(command, /setpriv|no-new-privs/);
  const seen = [];
  const localVm = { exec: async (_container, cmd) => { seen.push(cmd); return { content: [{ type: "text", text: "ok" }] }; } };
  const home = sandboxHome();
  await executeBridgeOperation({ action: "vm_run_command", command: "ls", tmp_scope: ada }, { ...deps(home), localVm, botTmpKey: key }, signal());
  assert.equal(seen.at(-1), vmCommandWithBotTmp("ls", adaName));
  await executeBridgeOperation({ action: "vm_run_command", command: `cat /tmp/sagax-bots/${adaName}/x`, tmp_scope: bob }, { ...deps(home), localVm, botTmpKey: key }, signal());
  assert.equal(seen.at(-1), vmCommandWithBotTmp(`cat /tmp/sagax-bots/${adaName}/x`, botTmpName(bob, key)));
});

test("2026-12-06: a Mac registers under the name the person gave it, with the network names it had", async () => {
  const calls = [];
  const run = async (file, args) => {
    calls.push([file, ...args]);
    if (args[1] === "ComputerName") return { stdout: "Ada's MacBook Pro\n" };
    if (args[1] === "LocalHostName") return { stdout: "Adas-MacBook-Pro\n" };
    throw new Error("unexpected");
  };
  assert.deepEqual(await computerIdentity({ platform: "darwin", hostname: "ADA-MBP.localdomain", run }), {
    name: "Ada's MacBook Pro", aliases: ["ADA-MBP.localdomain", "Adas-MacBook-Pro.local"],
  });
  assert.deepEqual(calls.map(call => call.slice(0, 3)), [["/usr/sbin/scutil", "--get", "ComputerName"], ["/usr/sbin/scutil", "--get", "LocalHostName"]]);
  // no scutil answer: the host name, as before
  assert.deepEqual(await computerIdentity({ platform: "darwin", hostname: "Adas-MacBook-Pro.local", run: async () => { throw new Error("no"); } }), { name: "Adas-MacBook-Pro.local", aliases: [] });
  // a name that is already the host name is not an alias of itself
  assert.deepEqual(await computerIdentity({ platform: "darwin", hostname: "studio", run: async (_file, args) => ({ stdout: args[1] === "ComputerName" ? "Studio" : "" }) }), { name: "Studio", aliases: [] });
  // Windows and Linux keep their host name, which the network does not change
  assert.deepEqual(await computerIdentity({ platform: "win32", hostname: "NIMBUS-PC", run }), { name: "NIMBUS-PC", aliases: [] });
  assert.equal(calls.length, 2);
});

test("2026-12-06: the connect carries the other names, and an older server that refuses them still gets the computer", async () => {
  const bodies = [];
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const send = value => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(value)); };
    if (req.url === "/api/auth/session") return send({ kind: "session", identity: "perspicax" });
    if (req.url === "/api/me/preferences") return send({ preferences: {} });
    if (req.url === "/api/desktop-bridge/connect") {
      const parsed = JSON.parse(body);
      bodies.push(parsed);
      // an older server: the field is unknown
      if (parsed.aliases) { res.statusCode = 400; return send({ error: "Invalid desktop registration" }); }
      return send({ ok: true });
    }
    if (req.url.endsWith("/poll")) { await new Promise(resolve => setTimeout(resolve, 200)); return send({ job: null }); }
    res.statusCode = 404; send({});
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const home = sandboxHome();
  const bridge = createDesktopBridge({
    environment: () => ({ id: "org", name: "Example", origin }), fetch: globalThis.fetch, cookieHeader: async () => "",
    home, attachmentsDir: path.join(home, "tmp"), protectedPaths: [path.join(home, "app-data")], activityFile: path.join(home, "app-data", "bridge-activity.jsonl"),
    WebSocketImpl: null, platform: "darwin", retryMs: 50,
    identity: async () => ({ name: "Ada's MacBook Pro", aliases: ["ADA-MBP.localdomain"] }),
  });
  bridge.sync();
  for (let tries = 0; tries < 100 && bodies.length < 2; tries++) await new Promise(resolve => setTimeout(resolve, 30));
  bridge.close();
  server.close();
  assert.equal(bodies[0].name, "Ada's MacBook Pro");
  assert.deepEqual(bodies[0].aliases, ["ADA-MBP.localdomain"]);
  assert.equal(bodies[1].name, "Ada's MacBook Pro");
  assert.equal(bodies[1].aliases, undefined);
  assert.deepEqual(bodies[1].capabilities, bodies[0].capabilities);
  fs.rmSync(home, { recursive: true, force: true });
});
