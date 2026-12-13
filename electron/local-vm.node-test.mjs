// The Local VM on this computer in server mode (electron/local-vm.mjs), with
// a fake container CLI: which runtime is found, the stale container a test
// once left on a developer's Mac, its repair, and the server recipe check.
import assert from "node:assert/strict";
import test from "node:test";

import { botDeskStaysAwake, createLocalVm, detectRuntime, judgeContainer, productFromEndpoint, publishedHostPort, runtimeError, startRuntimeArgv, validLocalVmSpec } from "./local-vm.mjs";

const HOME = "/Users/ada";
const DATA = `${HOME}/.openmausbot`;
const WORKSPACE = `${DATA}/vm-home`;
const STALE = "/private/var/folders/5f/x/T/omb-org-mcp-Em133z/.openmausbot/vm-home";
const IMAGE = "localhost/openmausbot/cua-local-vm:driver-0.20.0-v5";
const BASE = `docker.io/trycua/xfce-cua@sha256:${"a".repeat(64)}`;
const ok = stdout => ({ code: 0, stdout, stderr: "" });
const no = stderr => ({ code: 1, stdout: "", stderr });

function spec() {
  const run = runtime => ["run", "-d", "--name", "openmausbot-computer", ...(runtime === "podman" ? ["--userns", "keep-id:uid=1000,gid=1000"] : []),
    "--label", "com.openmausbot.local-vm=1", "--label", "com.openmausbot.workspace-path=__SAGAX_WORKSPACE__",
    "--cap-drop", "ALL", "--cap-add", "SETUID", "--mount", "type=bind,source=__SAGAX_WORKSPACE__,target=/home/cua/workspace",
    "-e", "VNC_PW=__SAGAX_VNC_PW__", "-p", "127.0.0.1:6080:6901", IMAGE];
  return { version: 1, container: "openmausbot-computer", image: IMAGE, baseImage: BASE, imageLabels: { "com.openmausbot.local-vm": "1", "com.openmausbot.cua-driver": "0.20.0" }, dockerfile: `FROM ${BASE}\nUSER root\n`, run: { docker: run("docker"), podman: run("podman") } };
}

function container({ source = WORKSPACE, label = WORKSPACE, running = false, labels = {} } = {}) {
  return { Name: "/openmausbot-computer", State: { Running: running, Status: running ? "running" : "exited" }, Config: { Image: IMAGE, Labels: { "com.openmausbot.local-vm": "1", ...(label ? { "com.openmausbot.workspace-path": label } : {}), ...labels } }, Mounts: [{ Type: "bind", Source: source, Destination: "/home/cua/workspace" }] };
}

/** A fake Docker Desktop with one container, recording every call. */
function fakeDocker({ existing, imageReady = true, daemonUp = true } = {}) {
  const calls = [];
  let current = existing;
  const exec = async argv => {
    calls.push(argv.join(" "));
    const [, verb, ...rest] = argv;
    if (verb === "version") return ok("27.3.1\n");
    if (verb === "info") return daemonUp ? ok("Docker Desktop\n") : no("Cannot connect to the Docker daemon");
    if (verb === "context") return ok(`unix://${HOME}/.docker/run/docker.sock\n`);
    if (verb === "ps") return ok(current ? `openmausbot-computer\t${current.State.Running ? "running" : "exited"}\n` : "");
    if (verb === "inspect") return current && rest[0] === "openmausbot-computer" ? ok(JSON.stringify([current])) : no("No such object");
    if (verb === "image") return imageReady ? ok(JSON.stringify([{ Config: { Labels: spec().imageLabels } }])) : no("No such image");
    if (verb === "rm") { current = undefined; return ok(""); }
    if (verb === "run") {
      const mount = rest[rest.indexOf("--mount") + 1];
      const source = /source=([^,]+)/.exec(mount)[1];
      current = container({ source, label: source });
      return ok("abc\n");
    }
    if (verb === "start") { current.State.Running = true; return ok(""); }
    return ok("");
  };
  return { exec, calls, get current() { return current; } };
}

const exists = extra => file => [WORKSPACE, `${HOME}/.docker/run/docker.sock`, "/Applications/Docker.app", ...extra].includes(file);
const settle = async vm => { for (let i = 0; i < 50; i++) { const status = JSON.parse((await vm.status()).content[0].text); if (status.setup?.state !== "running") return status; await new Promise(r => setTimeout(r, 5)); } throw new Error("setup never finished"); };

test("detection names the runtime it found, even with a bare PATH", async () => {
  const docker = fakeDocker();
  const found = await detectRuntime({ exec: docker.exec, home: HOME, platform: "darwin", env: { PATH: "/usr/bin:/bin" }, exists: exists([]) });
  assert.equal(found.runtime, "docker");
  assert.equal(found.product, "Docker Desktop");
  assert.equal(found.daemonUp, true);
  assert.deepEqual(found.installed, ["Docker Desktop"]);
  // A stopped engine is still "found": the product is installed.
  const stopped = await detectRuntime({ exec: fakeDocker({ daemonUp: false }).exec, home: HOME, platform: "darwin", env: {}, exists: exists([]) });
  assert.equal(stopped.daemonUp, false);
  assert.equal(stopped.product, "Docker Desktop");
  // Nothing at all.
  const none = await detectRuntime({ exec: async () => no("ENOENT"), home: HOME, platform: "darwin", env: {}, exists: () => false });
  assert.deepEqual({ found: none.found, runtime: none.runtime }, { found: false, runtime: null });
});

test("detection matrix: each product from its endpoint", () => {
  assert.equal(productFromEndpoint(`unix://${HOME}/.orbstack/run/docker.sock`), "OrbStack");
  assert.equal(productFromEndpoint(`unix://${HOME}/.colima/default/docker.sock`), "Colima");
  assert.equal(productFromEndpoint(`unix://${HOME}/.rd/docker.sock`), "Rancher Desktop");
  assert.equal(productFromEndpoint(`unix://${HOME}/.docker/run/docker.sock`), "Docker Desktop");
  assert.equal(productFromEndpoint("npipe:////./pipe/docker_engine"), "Docker Desktop");
  assert.equal(productFromEndpoint("unix:///run/user/501/podman/podman.sock"), "Podman");
  assert.equal(productFromEndpoint("unix:///var/run/docker.sock", "OrbStack"), "OrbStack");
  assert.equal(productFromEndpoint("unix:///var/run/docker.sock", "Ubuntu 24.04"), "Docker");
  assert.equal(productFromEndpoint(""), null);
  assert.deepEqual(startRuntimeArgv("OrbStack", { platform: "darwin" }), ["open", "-a", "OrbStack"]);
  assert.deepEqual(startRuntimeArgv("Colima", { platform: "darwin" }), ["colima", "start"]);
});

test("judgeContainer treats Windows and POSIX separators as the same folder", () => {
  const win = "C:\\Users\\ada\\.openmausbot\\vm-home";
  const posix = "C:/Users/ada/.openmausbot/vm-home";
  assert.equal(judgeContainer(container({ source: posix, label: posix }), { workspace: win, platform: "win32", exists: () => true }).stale, null);
  assert.equal(judgeContainer(container({ source: win, label: win }), { workspace: posix, platform: "win32", exists: () => true }).stale, null);
  // GitHub Actions Windows: path.join("/Users/ada/.openmausbot", "vm-home") is
  // "\Users\ada\.openmausbot\vm-home" while Docker inspect stays POSIX.
  assert.equal(judgeContainer(container({ source: WORKSPACE, label: WORKSPACE }), { workspace: WORKSPACE.replaceAll("/", "\\"), platform: "win32", exists: () => true }).stale, null);
});

test("the Local VM workspace is joined with the injected platform's separators, not this host's", () => {
  const win = createLocalVm({ dataDir: "C:\\Users\\ada\\.openmausbot", platform: "win32", exec: async () => no(""), exists: () => false });
  assert.equal(win.workspace, "C:\\Users\\ada\\.openmausbot\\vm-home");
  const darwin = createLocalVm({ dataDir: DATA, platform: "darwin", exec: async () => no(""), exists: () => false });
  assert.equal(darwin.workspace, WORKSPACE);
  const linux = createLocalVm({ dataDir: DATA, platform: "linux", exec: async () => no(""), exists: () => false });
  assert.equal(linux.workspace, WORKSPACE);
});

test("a container bound to a deleted temp folder is stale, never started as is", async () => {
  const judged = judgeContainer(container({ source: STALE, label: null }), { workspace: WORKSPACE, platform: "darwin", exists: exists([]) });
  assert.equal(judged.stale, "missing_folder");
  assert.equal(judgeContainer(container({ source: "/host_mnt/Users/ada/.openmausbot/vm-home" }), { workspace: WORKSPACE, platform: "darwin", exists: exists([]) }).stale, null);
  assert.equal(judgeContainer(container({ source: "/Users/bob/vm-home", label: "/Users/bob/vm-home" }), { workspace: WORKSPACE, platform: "darwin", exists: () => true }).stale, "other_folder");
  assert.equal(judgeContainer(container({ labels: { "com.openmausbot.test-run": "t1" } }), { workspace: WORKSPACE, platform: "darwin", exists: exists([]) }).stale, "test_container");
  const foreign = container(); delete foreign.Config.Labels["com.openmausbot.local-vm"];
  assert.equal(judgeContainer(foreign, { workspace: WORKSPACE, platform: "darwin", exists: exists([]) }).stale, "foreign");

  const docker = fakeDocker({ existing: container({ source: STALE, label: null }) });
  const vm = createLocalVm({ exec: docker.exec, dataDir: DATA, home: HOME, platform: "darwin", env: {}, exists: exists([]) });
  await assert.rejects(vm.start(), /another folder.*no longer exists.*Repair/);
  assert.ok(!docker.calls.some(call => call.includes(" start ")));
  const status = JSON.parse((await vm.status()).content[0].text);
  assert.equal(status.vm.stale, "missing_folder");
  assert.equal(status.runtime.product, "Docker Desktop");
});

test("setup repairs the stale container on this app's folder, in steps", async () => {
  const docker = fakeDocker({ existing: container({ source: STALE, label: null }) });
  const made = [];
  const vm = createLocalVm({ exec: docker.exec, dataDir: DATA, home: HOME, platform: "darwin", env: {}, exists: exists([]), mkdir: async dir => { made.push(dir); } });
  const first = JSON.parse((await vm.setup(spec())).content[0].text);
  assert.equal(first.setup.state, "running");
  const status = await settle(vm);
  assert.equal(status.setup.state, "done", JSON.stringify(status.setup));
  assert.deepEqual(status.setup.steps.map(step => [step.id, step.state]), [["runtime", "done"], ["image", "done"], ["container", "done"], ["start", "done"]]);
  assert.ok(docker.calls.includes("docker rm -f openmausbot-computer"));
  const run = docker.calls.find(call => call.startsWith("docker run "));
  assert.match(run, new RegExp(`source=${WORKSPACE},`));
  assert.match(run, new RegExp(`com.openmausbot.workspace-path=${WORKSPACE}`));
  assert.doesNotMatch(run, /__SAGAX_/);
  assert.deepEqual(made, [WORKSPACE]);
  assert.equal(docker.current.State.Running, true);
  // Idempotent: a healthy running VM is left alone.
  const before = docker.calls.length;
  await vm.setup(spec());
  await settle(vm);
  assert.ok(!docker.calls.slice(before).some(call => / (rm|run) /.test(call)));
});

test("the workspace folder follows the VM platform, not this process", async () => {
  const dataDir = "C:\\Users\\ada\\.openmausbot";
  const workspace = `${dataDir}\\vm-home`;
  const docker = fakeDocker();
  const made = [];
  const vm = createLocalVm({
    exec: docker.exec, dataDir, home: "C:\\Users\\ada", platform: "win32", env: {},
    exists: () => false, mkdir: async dir => { made.push(dir); },
    makeTemp: async () => "/tmp/ctx", writeFile: async () => {}, removeDir: async () => {},
  });
  await vm.setup(spec());
  const status = await settle(vm);
  assert.equal(status.setup.state, "done", JSON.stringify(status.setup));
  const run = docker.calls.find(call => call.startsWith("docker run "));
  assert.ok(run.includes(`source=${workspace},`), run);
  assert.ok(run.includes(`com.openmausbot.workspace-path=${workspace}`), run);
  assert.deepEqual(made, [workspace]);
});

test("setup keeps a real folder it was bound to and prepares a missing image", async () => {
  const other = "/Users/ada/old-data/vm-home";
  const docker = fakeDocker({ existing: container({ source: other, label: other }), imageReady: false });
  const vm = createLocalVm({ exec: docker.exec, dataDir: DATA, home: HOME, platform: "darwin", env: {}, exists: file => file === other || exists([])(file), mkdir: async () => {}, makeTemp: async () => "/tmp/ctx", writeFile: async () => {}, removeDir: async () => {} });
  await vm.setup(spec());
  const status = await settle(vm);
  assert.equal(status.setup.state, "done");
  assert.equal(status.setup.previousFolder, other);
  assert.ok(docker.calls.includes(`docker pull ${BASE}`));
  assert.ok(docker.calls.includes(`docker build -t ${IMAGE} /tmp/ctx`));
});

test("setup never touches a container Sagax did not create", async () => {
  const foreign = container(); delete foreign.Config.Labels["com.openmausbot.local-vm"];
  const docker = fakeDocker({ existing: foreign });
  const vm = createLocalVm({ exec: docker.exec, dataDir: DATA, home: HOME, platform: "darwin", env: {}, exists: exists([]) });
  await vm.setup(spec());
  const status = await settle(vm);
  assert.equal(status.setup.state, "error");
  assert.equal(status.setup.code, "foreign_container");
  assert.ok(!docker.calls.some(call => / (rm|run) /.test(call)));
});

// Docker Desktop 4.94 (CLI 29.8) when 127.0.0.1:6080 is taken: `run -d`
// creates the container, fails to start it, and ends with the --help line.
const PORT_TAKEN = "docker: Error response from daemon: failed to set up container networking: driver failed programming external connectivity on endpoint openmausbot-computer (39dade10): Bind for 127.0.0.1:6080 failed: port is already allocated\n\nRun 'docker run --help' for more information\n";

/** A Docker where another container publishes 127.0.0.1:6080 until stopped. */
function portHeldDocker({ holder = "openmausbot-test-tlkf-306809-computer", managed = "1", testRun = "tlkf-306809" } = {}) {
  const docker = fakeDocker({ existing: { ...container(), State: { Running: false, Status: "created" } } });
  let held = true;
  const exec = async argv => {
    const [, verb, ...rest] = argv;
    if (verb === "ps" && rest.includes("publish=6080")) { docker.calls.push(argv.join(" ")); return ok(held ? `${holder}\t${managed}\t${testRun}\n` : ""); }
    if (verb === "stop" && rest[0] === holder) { docker.calls.push(argv.join(" ")); held = false; return ok(`${holder}\n`); }
    if (verb === "run" && held) { docker.calls.push(argv.join(" ")); return { code: 125, stdout: "abc\n", stderr: PORT_TAKEN }; }
    return docker.exec(argv);
  };
  return { ...docker, exec, calls: docker.calls };
}

test("a container error keeps its cause, not docker's --help trailer", () => {
  assert.equal(runtimeError(PORT_TAKEN).includes("port is already allocated"), true);
  assert.doesNotMatch(runtimeError(PORT_TAKEN), /--help|^docker:/);
  assert.equal(runtimeError("Error: short-name resolution enforced\n"), "short-name resolution enforced");
  assert.equal(runtimeError(""), "unknown error");
  assert.equal(publishedHostPort(spec().run.docker), "6080");
  assert.equal(publishedHostPort(["run", "-p", "127.0.0.1::6901", IMAGE]), null);
});

test("Repair frees the viewer port from a leftover test VM (stopped, never removed), then creates the VM", async () => {
  const docker = portHeldDocker();
  const vm = createLocalVm({ exec: docker.exec, dataDir: DATA, home: HOME, platform: "darwin", env: {}, exists: exists([]), mkdir: async () => {} });
  await vm.setup(spec());
  const status = await settle(vm);
  assert.equal(status.setup.state, "done", JSON.stringify(status.setup));
  assert.ok(docker.calls.includes("docker stop openmausbot-test-tlkf-306809-computer"));
  assert.ok(!docker.calls.some(call => / rm .*test-tlkf/.test(call)));
  assert.ok(docker.calls.findIndex(call => call.startsWith("docker stop ")) < docker.calls.findIndex(call => call.startsWith("docker run ")));
});

test("a port held by a container Sagax did not create is named, never stopped", async () => {
  const docker = portHeldDocker({ holder: "my-novnc", managed: "", testRun: "" });
  const vm = createLocalVm({ exec: docker.exec, dataDir: DATA, home: HOME, platform: "darwin", env: {}, exists: exists([]), mkdir: async () => {} });
  await vm.setup(spec());
  const status = await settle(vm);
  assert.equal(status.setup.state, "error");
  assert.equal(status.setup.code, "port_in_use");
  assert.match(status.setup.error, /Port 6080 .* my-novnc/);
  assert.ok(!docker.calls.some(call => / (stop|run) /.test(call)));
});

test("setup without any runtime says so (the UI then offers an install)", async () => {
  const vm = createLocalVm({ exec: async () => no("ENOENT"), dataDir: DATA, home: HOME, platform: "darwin", env: {}, exists: () => false });
  await vm.setup(spec());
  const status = await settle(vm);
  assert.equal(status.setup.code, "no_runtime");
});

test("the server's recipe is checked before anything runs from it", () => {
  assert.equal(validLocalVmSpec(spec()), true);
  const tamper = change => { const value = spec(); change(value); return validLocalVmSpec(value); };
  assert.equal(tamper(value => value.run.docker.splice(1, 0, "--privileged")), false);
  assert.equal(tamper(value => value.run.docker.splice(1, 0, "-v", "/:/host")), false);
  assert.equal(tamper(value => { value.run.docker[value.run.docker.indexOf("-p") + 1] = "0.0.0.0:6080:6901"; }), false);
  assert.equal(tamper(value => value.run.docker.splice(1, 0, "--network", "host")), false);
  assert.equal(tamper(value => { value.run.docker[value.run.docker.indexOf("--name") + 1] = "other"; }), false);
  assert.equal(tamper(value => { value.image = "docker.io/evil/image:1"; }), false);
  assert.equal(tamper(value => value.run.podman.splice(1, 0, "-e", "LD_PRELOAD=/x")), false);
  assert.equal(tamper(value => value.run.docker.splice(1, 0, "--cap-add", "SYS_ADMIN")), false);
});

test("install asks the person first and only opens the vendor's page", async () => {
  const opened = [];
  const refuse = createLocalVm({ exec: async () => no(""), confirm: async () => false, openExternal: async url => opened.push(url), exists: () => false });
  await assert.rejects(refuse.install("orbstack-download"), /cancelled/);
  assert.deepEqual(opened, []);
  const accept = createLocalVm({ exec: async () => no(""), confirm: async () => true, openExternal: async url => opened.push(url), exists: () => false });
  await accept.install("orbstack-download");
  assert.deepEqual(opened, ["https://orbstack.dev/download"]);
  await assert.rejects(accept.install("rm -rf"), /Unknown/);
  await assert.rejects(accept.install("orbstack-brew"), /Homebrew is not installed/);
});

test("pause, resume and stop act on the person's VM only", async () => {
  const docker = fakeDocker({ existing: container({ running: true }) });
  const vm = createLocalVm({ exec: docker.exec, dataDir: DATA, home: HOME, platform: "darwin", env: {}, exists: exists([]) });
  await vm.power("pause");
  assert.ok(docker.calls.includes("docker pause openmausbot-computer"));
  await vm.power("stop");
  assert.ok(docker.calls.includes("docker stop openmausbot-computer"));
});

/** A fake clock: timers fire only when the test moves time forward. */
function fakeClock() {
  let time = 0; let seq = 0;
  const timers = new Map();
  const setTimer = (fn, ms) => { const id = ++seq; timers.set(id, { at: time + ms, fn }); return id; };
  const clearTimer = id => { timers.delete(id); };
  const advance = async ms => {
    const end = time + ms;
    for (;;) {
      const next = [...timers.entries()].sort((a, b) => a[1].at - b[1].at).find(([, timer]) => timer.at <= end);
      if (!next) break;
      timers.delete(next[0]);
      time = next[1].at;
      next[1].fn();
      for (let i = 0; i < 20; i++) await Promise.resolve();
      await new Promise(resolve => setImmediate(resolve));
    }
    time = end;
  };
  return { now: () => time, setTimer, clearTimer, advance };
}

test("an unused Local VM stops (never deleted) after 10 minutes", async () => {
  const docker = fakeDocker({ existing: container({ running: true }) });
  const clock = fakeClock();
  const vm = createLocalVm({ exec: docker.exec, dataDir: DATA, home: HOME, platform: "darwin", env: {}, exists: exists([]), ...clock });
  assert.equal(vm.idleStopMs, 10 * 60_000);
  const stops = () => docker.calls.filter(call => call.endsWith(" stop openmausbot-computer")).length;
  await clock.advance(10 * 60_000 - 1);
  assert.equal(stops(), 0);
  await clock.advance(1);
  assert.equal(stops(), 1);
  assert.ok(!docker.calls.some(call => / rm /.test(` ${call} `)), "idle stop never removes the VM or its folder");
});

test("one bot can keep its desk awake, and another bot still stops after 10 minutes", async () => {
  assert.equal(botDeskStaysAwake(true), true);
  assert.equal(botDeskStaysAwake(false), false);
  assert.equal(botDeskStaysAwake("true"), false);
  assert.equal(botDeskStaysAwake(undefined), false);
  const awakeDocker = fakeDocker({ existing: container({ running: true }) });
  const otherDocker = fakeDocker({ existing: container({ running: true }) });
  const awakeClock = fakeClock();
  const otherClock = fakeClock();
  let keep = true;
  const awake = createLocalVm({
    exec: awakeDocker.exec, dataDir: DATA, home: HOME, platform: "darwin", env: {}, exists: exists([]),
    keepsDeskAwake: () => keep, ...awakeClock,
  });
  createLocalVm({
    exec: otherDocker.exec, dataDir: DATA, home: HOME, platform: "darwin", env: {}, exists: exists([]),
    ...otherClock,
  });
  const stopsOf = (docker) => docker.calls.filter(call => call.endsWith(` stop ${spec().container}`)).length;
  await awakeClock.advance(10 * 60_000);
  await otherClock.advance(10 * 60_000);
  assert.equal(awake.idleStopMs, 10 * 60_000);
  assert.equal(stopsOf(awakeDocker), 0);
  assert.equal(stopsOf(otherDocker), 1);
  keep = false;
  await awakeClock.advance(10 * 60_000);
  assert.equal(stopsOf(awakeDocker), 1);
});

test("bot commands and an open screen view keep the Local VM running", async () => {
  const docker = fakeDocker({ existing: container({ running: true }) });
  const clock = fakeClock();
  const vm = createLocalVm({ exec: docker.exec, dataDir: DATA, home: HOME, platform: "darwin", env: {}, exists: exists([]), ...clock });
  const stops = () => docker.calls.filter(call => call.endsWith(" stop openmausbot-computer")).length;
  await clock.advance(9 * 60_000);
  await vm.exec(undefined, "true");
  await clock.advance(9 * 60_000);
  await vm.screenshot().catch(() => {});
  await clock.advance(9 * 60_000);
  assert.equal(stops(), 0);
  // Status polls are not use: the window runs out from the last real use.
  await vm.status();
  await clock.advance(60_000);
  assert.equal(stops(), 1);
});

test("a bot drives the Local VM screen with a fixed cua-driver call", async () => {
  const docker = fakeDocker({ existing: container({ running: true }) });
  const vm = createLocalVm({ exec: docker.exec, dataDir: DATA, home: HOME, platform: "darwin", env: {}, exists: exists([]) });
  const cua = () => docker.calls.filter(call => call.includes("cua-driver"));
  await assert.rejects(vm.computer("bash", { command: "id" }), /not part of the Local VM screen/);
  await assert.rejects(vm.computer("click", { x: 1, y: 2, debug_image_out: "/tmp/pwn" }), /not allowed/);
  await assert.rejects(vm.computer("get_desktop_state", { screenshot_out_file: "/etc/passwd" }), /not allowed/);
  assert.equal(cua().length, 0, "a refused screen call never reaches the container");
  await vm.computer("click", { x: 12, y: 34, button: "left" });
  assert.equal(cua().length, 1);
  const call = cua()[0];
  assert.match(call, /^docker exec -u cua /);
  assert.match(call, /openmausbot-computer \/usr\/local\/libexec\/openmausbot\/cua-driver call click \{"x":12,"y":34,"button":"left"\} --socket \/run\/user\/1000\/openmausbot-cua\.sock$/);
  assert.doesNotMatch(call, /bash/);
  assert.doesNotMatch(call, /pwn|passwd/);
  await vm.computer("type_text", { text: "hello; rm -rf /" });
  assert.match(cua().at(-1), /call type_text \{"text":"hello; rm -rf \/"\} --socket/);
  assert.ok(cua().every(line => !line.includes("bash")));
  await vm.computer("screenshot", {}).catch(() => {});
  const shot = cua().find(line => line.includes("get_desktop_state"));
  assert.match(shot, /call get_desktop_state \{\} --socket \/run\/user\/1000\/openmausbot-cua\.sock --screenshot-out-file \/tmp\/openmausbot-preview\.png$/);
  const stopped = createLocalVm({ exec: fakeDocker({ existing: container({ running: false }) }).exec, dataDir: DATA, home: HOME, platform: "darwin", env: {}, exists: exists([]) });
  await assert.rejects(stopped.computer("click", { x: 1, y: 1 }), /not running/);
});

test("driving the Local VM screen counts as use", async () => {
  const docker = fakeDocker({ existing: container({ running: true }) });
  const clock = fakeClock();
  const vm = createLocalVm({ exec: docker.exec, dataDir: DATA, home: HOME, platform: "darwin", env: {}, exists: exists([]), ...clock });
  const stops = () => docker.calls.filter(call => call.endsWith(" stop openmausbot-computer")).length;
  await vm.computer("move_cursor", { x: 1, y: 1 });
  await clock.advance(10 * 60_000 - 1);
  assert.equal(stops(), 0);
  await clock.advance(1);
  assert.equal(stops(), 1);
});

test("a command still running defers the idle stop", async () => {
  const docker = fakeDocker({ existing: container({ running: true }) });
  let finish;
  const exec = async (argv, options) => argv[1] === "exec" ? new Promise(resolve => { finish = () => resolve(ok("")); }) : docker.exec(argv, options);
  const clock = fakeClock();
  const vm = createLocalVm({ exec, dataDir: DATA, home: HOME, platform: "darwin", env: {}, exists: exists([]), ...clock });
  const stops = () => docker.calls.filter(call => call.endsWith(" stop openmausbot-computer")).length;
  const running = vm.exec(undefined, "sleep 1200");
  await clock.advance(25 * 60_000);
  assert.equal(stops(), 0);
  finish();
  await running;
  await clock.advance(10 * 60_000);
  assert.equal(stops(), 1);
});

test("the in-chat terminal runs docker exec -it as the desktop user, and holds the VM until it closes", async () => {
  const docker = fakeDocker({ existing: container({ running: true }) });
  const clock = fakeClock();
  const vm = createLocalVm({ exec: docker.exec, dataDir: DATA, home: HOME, platform: "darwin", env: {}, exists: exists([]), ...clock });
  const stops = () => docker.calls.filter(call => call.endsWith(" stop openmausbot-computer")).length;
  const terminal = await vm.terminalCommand();
  assert.deepEqual(terminal.argv.slice(1), ["exec", "-it", "-u", "cua", "-w", "/home/cua/workspace", "-e", "HOME=/home/cua", "-e", "TERM=xterm-256color", "openmausbot-computer", "bash", "-l"]);
  await clock.advance(30 * 60_000);
  assert.equal(stops(), 0, "an open terminal is use");
  terminal.release();
  terminal.release();
  await clock.advance(10 * 60_000);
  assert.equal(stops(), 1);
  const stopped = createLocalVm({ exec: fakeDocker({ existing: container({ running: false }) }).exec, dataDir: DATA, home: HOME, platform: "darwin", env: {}, exists: exists([]) });
  await assert.rejects(stopped.terminalCommand(), /not running/);
  const windows = createLocalVm({ exec: fakeDocker({ existing: container({ running: true }) }).exec, dataDir: "C:\\Users\\ada\\.openmausbot", home: "C:\\Users\\ada", platform: "win32", env: {}, exists: () => true });
  const plain = await windows.terminalCommand().catch(() => null);
  if (plain) assert.deepEqual(plain.argv.slice(1, 3), ["exec", "-i"]);
});
