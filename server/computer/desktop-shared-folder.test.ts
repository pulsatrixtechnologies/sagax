// Private desktop folder permissions (#9879, #9880).
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, parse } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DATA_DIR } from "../config.ts";
import {
  BASE_IMAGE_DIGEST, BASE_IMAGE_LABEL, CUA_DRIVER_VERSION, DRIVER_LABEL, IMAGE, IMAGE_LAYER_LABEL, IMAGE_LAYER_VERSION,
  MANAGED_LABEL, SHARED_LOCAL_VM_TARGET, TARGET_LABEL, VM_WORKSPACE_GUEST, WORKSPACE_LABEL,
  containerComputerAction, containerComputerStatus, containerRunArgs, localVmDesktopSpec, localVmResumable, perBotLocalVmTarget, setupCommands,
  type CommandRunner, type ContainerComputerStatus, type LocalVmTarget,
} from "./container-computer.ts";
import {
  SHARED_FOLDERS_FILE, SHARED_FOLDER_GUEST, desktopFolders, changeSharedFolder, checkSharedFolder, desktopSharedFolder, setDesktopSharedFolder, sharedFolderMountArgs, editMountChecks, markFolders, sweepFolderMarks,
} from "./desktop-shared-folder.ts";
import { forgetEngines } from "./container-presence.ts";

const chosen = perBotLocalVmTarget("ada");
const other = perBotLocalVmTarget("nimbus");
let root = "";
let folder = "";

beforeEach(() => {
  mkdirSync(DATA_DIR, { recursive: true });
  root = realpathSync.native(mkdtempSync(join(tmpdir(), "sagax-shared-folder-")));
  folder = join(root, "Plans, 2026");
  mkdirSync(folder);
});
afterEach(() => {
  setDesktopSharedFolder(chosen.key, null);
  setDesktopSharedFolder(other.key, null);
  setDesktopSharedFolder(SHARED_LOCAL_VM_TARGET.key, null);
  rmSync(root, { recursive: true, force: true });
});

const labels = {
  [MANAGED_LABEL]: "1", [DRIVER_LABEL]: CUA_DRIVER_VERSION, [BASE_IMAGE_LABEL]: BASE_IMAGE_DIGEST, [IMAGE_LAYER_LABEL]: IMAGE_LAYER_VERSION,
};
const workspaceMount = (target: LocalVmTarget) => ({ Type: "bind", Source: target.workspaceDir, Destination: VM_WORKSPACE_GUEST, RW: true });
const folderMount = (source: string, RW = false) => ({ Type: "bind", Source: source, Destination: SHARED_FOLDER_GUEST, RW });

/** The mounts a real runtime makes from `run`'s own --mount arguments (CSV, a
 * quoted field when the path holds a comma), so a folder that never reaches
 * the arguments never reaches the desktop. */
const mountsOf = (args: string[]) => args.flatMap((arg, index) => {
  if (args[index - 1] !== "--mount") return [];
  const fields = [...arg.matchAll(/"((?:[^"]|"")*)"|([^,]+)/g)].map((field) => field[1]?.replaceAll('""', '"') ?? field[2]!);
  const value = (name: string) => fields.find((field) => field.startsWith(`${name}=`))?.slice(name.length + 1);
  return [{ Type: value("type"), Source: value("source"), Destination: value("target"), RW: !fields.includes("readonly") }];
});

const notInstalled = () => Object.assign(new Error("Command failed"), { code: 1, killed: false, signal: null, stderr: "" });

/** A Docker holding at most one stopped, compatible desktop with these mounts. */
function docker(target: LocalVmTarget, state: { mounts: unknown[] | null; mountinfo?: string }) {
  const calls: string[][] = [];
  const run: CommandRunner = async (command, args) => {
    calls.push([command, ...args]);
    const line = args.join(" ");
    if (command === "/usr/bin/which" && line === "docker") return { stdout: "docker\n" };
    if (command === "/usr/bin/which") throw notInstalled();
    if (line === "info --format {{.ServerVersion}}") return { stdout: "29\n" };
    if (line === `image inspect ${IMAGE}`) return { stdout: JSON.stringify([{ Id: "sha256:img", Config: { Labels: labels } }]) };
    if (line === `inspect ${target.containerName}` && state.mounts) {
      return { stdout: JSON.stringify([{
        Config: { Image: IMAGE, Labels: { ...labels, [WORKSPACE_LABEL]: "1", [TARGET_LABEL]: target.label }, Env: [] },
        State: { Running: false }, Image: "sha256:img",
        HostConfig: {
          Memory: 4 * 1024 ** 3, MemorySwap: 4 * 1024 ** 3, NanoCpus: 2_000_000_000, PidsLimit: 512, CapDrop: ["ALL"],
          CapAdd: ["CAP_SETUID", "CAP_SETGID"], Privileged: false, IpcMode: "private", CgroupnsMode: "private", ShmSize: 512 * 1024 ** 2,
          RestartPolicy: { Name: "no", MaximumRetryCount: 0 }, PortBindings: { "6901/tcp": [{ HostIp: "127.0.0.1" }] },
        },
        Mounts: state.mounts,
      }]) };
    }
    if (args[0] === "inspect") throw new Error("No such object: " + target.containerName);
    if (args[0] === "run") { state.mounts = mountsOf(args); return { stdout: "id" }; }
    if (args[0] === "rm") { state.mounts = null; return { stdout: "" }; }
    if (args[0] === "exec" && line.endsWith("cat /proc/self/mountinfo") && state.mountinfo !== undefined) return { stdout: state.mountinfo };
    // the proof from inside, given by a desktop that holds the chosen folder
    if (args[0] === "exec" && args.includes("cua")) return { stdout: "confirmed\n" };
    throw new Error(`unexpected command: ${command} ${line}`);
  };
  return { calls, run };
}

/** The volume of every shared folder was mounted again: same directories,
 * another device number. */
function remount(target: LocalVmTarget) {
  const path = join(DATA_DIR, SHARED_FOLDERS_FILE);
  const saved = JSON.parse(readFileSync(path, "utf8"));
  for (const row of saved[target.key]) row.identity = `999${row.identity}`;
  writeFileSync(path, JSON.stringify(saved));
}

describe("the folder shared with one desktop", () => {
  it("is mounted read-only in the chosen desktop and nowhere else", async () => {
    setDesktopSharedFolder(chosen.key, folder);
    expect(desktopSharedFolder(chosen.key)).toBe(folder);
    expect(desktopSharedFolder(other.key)).toBeNull();

    const args = containerRunArgs("docker", "pw", chosen, { platform: "darwin", resources: { memoryGb: 4, cpus: 2 }, hostUser: null, sharedFolder: folder });
    // a comma in the path stays in the path: the runtime reads --mount as CSV
    expect(args).toContain(`type=bind,"source=${folder}",target=${SHARED_FOLDER_GUEST},readonly`);
    const podman = containerRunArgs("podman", "pw", chosen, { platform: "linux", resources: { memoryGb: 4, cpus: 2 }, hostUser: null, sharedFolder: join(root, "plain") });
    // never relabels or changes the owner of the person's own folder
    expect(podman).toContain(`type=bind,source=${join(root, "plain")},target=${SHARED_FOLDER_GUEST},readonly`);
    expect(containerRunArgs("docker", "pw", other).join(" ")).not.toContain(SHARED_FOLDER_GUEST);
    expect(JSON.stringify(localVmDesktopSpec())).not.toContain(SHARED_FOLDER_GUEST);
  });

  it("refuses a desktop whose mounts are not exactly the person's choice", async () => {
    const inspect = async (target: LocalVmTarget, mounts: unknown[]): Promise<ContainerComputerStatus> =>
      containerComputerStatus(docker(target, { mounts }).run, "linux", target);
    setDesktopSharedFolder(chosen.key, folder);

    // the runtime lists mounts in any order
    const good = await inspect(chosen, [folderMount(folder), workspaceMount(chosen)]);
    expect(good.persistence).toBe("durable");
    expect(good.shared_folder).toBe(folder);
    expect(localVmResumable(good)).toBe(true);

    expect((await inspect(chosen, [workspaceMount(chosen), folderMount(folder, true)])).persistence).toBe("unsafe");
    expect((await inspect(chosen, [workspaceMount(chosen), folderMount(root)])).persistence).toBe("unsafe");
    expect((await inspect(chosen, [workspaceMount(chosen)])).persistence).toBe("unsafe");
    const outsider = await inspect(other, [workspaceMount(other), folderMount(folder)]);
    expect(outsider.persistence).toBe("unsafe");
    expect(outsider.shared_folder).toBeNull();
    expect(localVmResumable(outsider)).toBe(false);
  });

  it("creates the desktop only once every mount under the folder is read-only", async () => {
    setDesktopSharedFolder(chosen.key, folder);
    const line = (point: string, options: string) => `36 35 98:0 / ${point} ${options} - ext4 /dev/a rw\n`;
    const sealed = docker(chosen, { mounts: null, mountinfo: line(SHARED_FOLDER_GUEST, "ro,relatime") });
    await containerComputerAction("run", sealed.run, "linux", chosen);
    expect(sealed.calls.some((call) => call[1] === "rm")).toBe(false);
    // the chosen folder is in the desktop the runtime made, and only when chosen
    expect((await containerComputerStatus(sealed.run, "linux", chosen)).persistence).toBe("durable");
    expect(mountsOf(sealed.calls.find((call) => call[1] === "run")!)).toEqual([workspaceMount(chosen), folderMount(folder)]);
    const without = docker(other, { mounts: null });
    await containerComputerAction("run", without.run, "linux", other);
    expect(mountsOf(without.calls.find((call) => call[1] === "run")!)).toEqual([workspaceMount(other)]);

    // another drive mounted inside the folder, which this Docker left writable
    const leaky = docker(chosen, { mounts: null, mountinfo: line(SHARED_FOLDER_GUEST, "ro,relatime") + line(`${SHARED_FOLDER_GUEST}/usb`, "rw,relatime") });
    await expect(containerComputerAction("run", leaky.run, "linux", chosen)).rejects.toMatchObject({ status: 409, code: "shared_folder_writable" });
    expect(leaky.calls.some((call) => call[1] === "rm")).toBe(true);
  });

  it("does not resume a desktop after another folder takes the place of the chosen one through a link", async () => {
    setDesktopSharedFolder(chosen.key, folder);
    const fake = docker(chosen, { mounts: [workspaceMount(chosen), folderMount(folder)] });
    expect(localVmResumable(await containerComputerStatus(fake.run, "linux", chosen))).toBe(true);
    rmSync(folder, { recursive: true });
    const replacement = join(root, "Other");
    mkdirSync(replacement);
    symlinkSync(replacement, folder, "junction");
    expect(localVmResumable(await containerComputerStatus(fake.run, "linux", chosen))).toBe(false);
    await expect(containerComputerAction("start", fake.run, "linux", chosen)).rejects.toMatchObject({ status: 409 });
    expect(fake.calls.some((call) => call[1] === "start")).toBe(false);
  });

  it("says the folder is gone instead of creating a desktop without it", async () => {
    setDesktopSharedFolder(chosen.key, folder);
    rmSync(folder, { recursive: true });
    const fake = docker(chosen, { mounts: null });
    expect((await containerComputerStatus(fake.run, "linux", chosen)).problem).toMatch(/shared with this desktop/);
    await expect(containerComputerAction("run", fake.run, "linux", chosen)).rejects.toMatchObject({ status: 409, code: "shared_folder_missing" });
    expect(fake.calls.some((call) => call[1] === "run")).toBe(false);
  });
});

describe("choosing the folder", () => {
  it("keeps the real folder, links resolved", () => {
    const link = join(root, "link");
    symlinkSync(folder, link, "junction");
    expect(checkSharedFolder(link)).toEqual({ ok: true, folder });
    expect(checkSharedFolder(null)).toEqual({ ok: true, folder: null });
  });

  it("refuses what is not an existing folder", () => {
    const file = join(root, "note.txt");
    writeFileSync(file, "x");
    for (const input of [file, join(root, "absent"), "relative", 7, undefined, ""]) {
      expect(checkSharedFolder(input), String(input)).toMatchObject({ ok: false, code: "shared_folder_missing" });
    }
  });

  it("refuses Sagax's own data and any folder that holds it or a credential store", () => {
    mkdirSync(join(DATA_DIR, "vm-homes"), { recursive: true });
    const home = join(root, "home");
    mkdirSync(join(home, ".ssh"), { recursive: true });
    mkdirSync(join(home, "Documents"));
    for (const input of [DATA_DIR, join(DATA_DIR, "vm-homes"), parse(DATA_DIR).root, home, join(home, ".ssh")]) {
      expect(checkSharedFolder(input, home), input).toMatchObject({ ok: false, code: "shared_folder_protected" });
    }
    expect(checkSharedFolder(join(home, "Documents"), home)).toMatchObject({ ok: true });
  });
});

describe("changing it", () => {
  const status = (over: Partial<ContainerComputerStatus>) =>
    ({ daemonUp: true, image: true, managed: true, container: "running", persistence: "durable", ...over }) as ContainerComputerStatus;

  it("creates a running desktop again with the folder, and again without it", async () => {
    const act = vi.fn(async (action: string) => status({ container: action === "remove" ? "missing" : "running" }));
    await changeSharedFolder(chosen, folder, { status: async () => status({}), act });
    expect(act.mock.calls).toEqual([["remove"], ["run"]]);
    expect(desktopSharedFolder(chosen.key)).toBe(folder);
    act.mockClear();
    await changeSharedFolder(chosen, null, { status: async () => status({ container: act.mock.calls.length ? "missing" : "running" }), act });
    expect(act.mock.calls).toEqual([["remove"], ["run"]]);
    expect(desktopSharedFolder(chosen.key)).toBeNull();
  });

  it("keeps settings available when Apple container cannot mount a folder chosen with Docker", async () => {
    const target = SHARED_LOCAL_VM_TARGET;
    const act = vi.fn(async () => status({ runtime: "container", container: "missing" }));
    const deps = { status: async () => status({ runtime: "container", container: act.mock.calls.length ? "missing" : "stopped" }), act };
    await expect(changeSharedFolder(target, folder, deps)).rejects.toMatchObject({ status: 409 });
    expect(desktopSharedFolder(target.key)).toBeNull();
    expect(act).not.toHaveBeenCalled();
    setDesktopSharedFolder(target.key, folder);
    expect(setupCommands("container", "darwin").run).toBeNull();
    expect(setupCommands("docker", "darwin").run).toContain(SHARED_FOLDER_GUEST);
    await changeSharedFolder(target, null, deps);
    expect(desktopSharedFolder(target.key)).toBeNull();
  });

  it("keeps a stopped desktop stopped", async () => {
    const act = vi.fn(async () => status({ container: "missing" }));
    await changeSharedFolder(chosen, folder, { status: async () => status({ container: "stopped" }), act });
    expect(act.mock.calls).toEqual([["remove"]]);
  });

  it("goes back to the earlier choice when the new desktop cannot be created", async () => {
    let runs = 0;
    const act = vi.fn(async (action: string) => {
      if (action === "run" && ++runs === 1) throw new Error("mount denied");
      return status({});
    });
    await expect(changeSharedFolder(chosen, folder, { status: async () => status({}), act })).rejects.toThrow("mount denied");
    expect(desktopSharedFolder(chosen.key)).toBeNull();
    expect(act.mock.calls).toEqual([["remove"], ["run"], ["remove"], ["run"]]);
  });

  it("a folder no longer shared stays unshared whatever the runtime answers", async () => {
    setDesktopSharedFolder(chosen.key, folder);
    const act = vi.fn(async () => { throw new Error("runtime gone"); });
    await expect(changeSharedFolder(chosen, null, { status: async () => status({}), act })).rejects.toMatchObject({ code: "shared_folder_unverified" });
    expect(desktopSharedFolder(chosen.key)).toBeNull();
    // asked again, it still removes the desktop that holds the folder
    act.mockClear();
    await expect(changeSharedFolder(chosen, null, { status: async () => status({ persistence: "unsafe" }), act })).rejects.toThrow();
    expect(act).toHaveBeenCalledWith("remove");
  });
});

it("changes only the selected mount and rejects a stale writable desktop after removal", async () => {
  const deps = { status: async () => ({ container: "missing", daemonUp: true } as ContainerComputerStatus), act: vi.fn() };
  const second = join(root, "Notes");
  mkdirSync(second);
  await changeSharedFolder(chosen, folder, deps, "read");
  await changeSharedFolder(chosen, second, deps, "edit");
  const mounts = [workspaceMount(chosen), folderMount(folder), { ...folderMount(second, true), Destination: SHARED_FOLDER_GUEST + "-2" }];
  const inspect = () => containerComputerStatus(docker(chosen, { mounts }).run, "linux", chosen);
  expect((await inspect()).persistence).toBe("durable");
  await changeSharedFolder(chosen, second, deps, "read");
  expect((await inspect()).persistence).toBe("unsafe");
  await changeSharedFolder(chosen, second, deps, "remove");
  expect(desktopSharedFolder(chosen.key)).toBe(folder);
  expect((await inspect()).persistence).toBe("unsafe");
});

it("emits a non-recursive writable bind only while edit is granted", async () => {
  const deps = { status: async () => ({ container: "missing", daemonUp: true } as ContainerComputerStatus), act: vi.fn() };
  await changeSharedFolder(chosen, folder, deps, "read");
  const command = () => setupCommands("docker", "linux", chosen).run;
  expect(command()).toContain(`target=${SHARED_FOLDER_GUEST},readonly`);
  await changeSharedFolder(chosen, folder, deps, "edit");
  expect(command()).toContain(`target=${SHARED_FOLDER_GUEST},bind-recursive=disabled`);
  expect(setupCommands("docker", "linux", other).run).not.toContain(folder);
  await changeSharedFolder(chosen, folder, deps, "remove");
  expect(command()).not.toContain(folder);
});

it("rolls back a share when a recreated desktop does not confirm its mounts", async () => {
  const status = async () => ({ container: "running", daemonUp: true, image: true, persistence: "unsafe" } as ContainerComputerStatus);
  await expect(changeSharedFolder(chosen, folder, { status, act: status }, "edit"))
    .rejects.toMatchObject({ code: "shared_folder_unverified" });
  expect(desktopSharedFolder(chosen.key)).toBeNull();
});

describe("editable desktop mounts", () => {
  const idle = { status: async () => ({ container: "missing", daemonUp: true } as ContainerComputerStatus), act: vi.fn() };

  it.each(["relative", "parent", "link"])("rejects a %s source at mount construction", kind => {
    symlinkSync(folder, join(root, "alias"), "junction");
    const path = kind === "relative" ? "notes" : kind === "parent" ? folder + "/.." : join(root, "alias");
    expect(() => sharedFolderMountArgs("docker", path, SHARED_FOLDER_GUEST, "edit")).toThrow();
  });

  it("does not lend a replacement directory at the same name", async () => {
    await changeSharedFolder(chosen, folder, idle, "edit");
    renameSync(folder, join(root, "moved"));
    mkdirSync(folder);
    const fake = docker(chosen, { mounts: null });
    await expect(containerComputerAction("run", fake.run, "linux", chosen)).rejects.toMatchObject({ code: "shared_folder_changed" });
    expect(fake.calls.some(call => call[1] === "run")).toBe(false);
  });

  it("tears down a bind swapped for a link while the runtime starts", async () => {
    await changeSharedFolder(chosen, folder, idle, "edit");
    const fake = docker(chosen, { mounts: null, mountinfo: `36 35 98:0 / ${SHARED_FOLDER_GUEST} rw - ext4 /dev/a rw\n` });
    const run: CommandRunner = async (cmd, args) => {
      if (args[0] === "run") {
        renameSync(folder, join(root, "moved"));
        symlinkSync(root, folder, "junction");
      }
      return fake.run(cmd, args);
    };
    await expect(containerComputerAction("run", run, "linux", chosen)).rejects.toMatchObject({ code: "shared_folder_changed" });
    expect(fake.calls.some(call => call[1] === "rm")).toBe(true);
  });

  it.each(["remove", "read"] as const)("never restores write access after a failed %s", async change => {
    await changeSharedFolder(chosen, folder, idle, "edit");
    const status = async () => ({ container: "running", daemonUp: true, image: true } as ContainerComputerStatus);
    const act = vi.fn(async () => { throw new Error("runtime unavailable"); });
    await expect(changeSharedFolder(chosen, folder, { status, act }, change)).rejects.toThrow();
    const command = setupCommands("docker", "linux", chosen).run;
    if (change === "read") expect(command).toContain(`target=${SHARED_FOLDER_GUEST},readonly`);
    else expect(command).not.toContain(folder);
  });
});

it("checks the mounted directory before desktop programs can write, even on restart", async () => {
  const status = async () => ({ container: "missing", daemonUp: true } as ContainerComputerStatus);
  await changeSharedFolder(chosen, folder, { status, act: vi.fn() }, "edit");
  const command = setupCommands("docker", "linux", chosen).run ?? "";
  expect(command).toContain("stat -c");
  expect(command).toContain("/proc/self/mountinfo");
  expect(command.indexOf("stat -c")).toBeLessThan(command.indexOf("supervisord"));
});

it("does not mount an edit snapshot after revocation during startup", async () => {
  const deps = { status: async () => ({ container: "missing", daemonUp: true } as ContainerComputerStatus), act: vi.fn() };
  await changeSharedFolder(chosen, folder, deps, "edit");
  const fake = docker(chosen, { mounts: null });
  const run: CommandRunner = async (cmd, args) => {
    if (args[0] === "inspect") await changeSharedFolder(chosen, folder, deps, "remove");
    return fake.run(cmd, args);
  };
  await expect(containerComputerAction("run", run, "linux", chosen)).rejects.toMatchObject({ code: "shared_folder_changed" });
  expect(fake.calls.some(call => call[1] === "run")).toBe(false);
});

it("will not accept a directory swapped during the status probe for a new grant", async () => {
  const status = async () => {
    renameSync(folder, join(root, "original"));
    mkdirSync(folder);
    return { container: "missing", daemonUp: true } as ContainerComputerStatus;
  };
  await expect(changeSharedFolder(chosen, folder, { status, act: vi.fn() }, "edit"))
    .rejects.toMatchObject({ code: "shared_folder_changed" });
  expect(desktopSharedFolder(chosen.key)).toBeNull();
});

it("does not restore a revoked edit when another grant rolls back", async () => {
  const idle = { status: async () => ({ container: "missing", daemonUp: true } as ContainerComputerStatus), act: vi.fn() };
  await changeSharedFolder(chosen, folder, idle, "edit");
  const second = join(root, "Notes");
  mkdirSync(second);
  const status = async () => ({ container: "running", daemonUp: true, image: true } as ContainerComputerStatus);
  let attempts = 0;
  const act = async (action: string) => {
    if (action === "run" && ++attempts === 1) {
      await changeSharedFolder(chosen, folder, idle, "remove");
      throw new Error("restart failed");
    }
    return status();
  };
  await expect(changeSharedFolder(chosen, second, { status, act }, "read")).rejects.toThrow("restart failed");
  expect(setupCommands("docker", "linux", chosen).run).not.toContain(folder);
});

it("rejects an old writable mount after its directory is replaced", async () => {
  const status = async () => ({ container: "missing", daemonUp: true } as ContainerComputerStatus);
  await changeSharedFolder(chosen, folder, { status, act: vi.fn() }, "edit");
  renameSync(folder, join(root, "original"));
  mkdirSync(folder);
  const fake = docker(chosen, { mounts: [workspaceMount(chosen), folderMount(folder, true)] });
  expect((await containerComputerStatus(fake.run, "linux", chosen)).persistence).toBe("unsafe");
  expect(setupCommands("docker", "linux", chosen).run).toBeNull();
});

it.skipIf(process.platform === "win32")("runs the desktop startup check against a swapped bind and nested drives", () => {
  const guest = SHARED_FOLDER_GUEST;
  const script = editMountChecks([{ guest, folder, identity: "7:42", access: "edit" }], "linux").join("\n");
  const mountinfo = join(root, "mountinfo");
  const run = (identity: string, mounts: string) => {
    writeFileSync(mountinfo, mounts);
    return spawnSync("sh", ["-c",
      'stat() { echo "$seen"; }\n' + script.replaceAll("/proc/self/mountinfo", `'${mountinfo}'`) + "\necho ready",
    ], { encoding: "utf8", env: { seen: identity, PATH: "/bin:/usr/bin" } });
  };
  const line = (point: string) => `36 35 98:0 / ${point} rw,relatime - ext4 /dev/a rw\n`;
  expect(run("7:42", line(guest)).stdout).toBe("ready\n");
  expect(run("7:43", line(guest)).status).toBe(1);
  expect(run("8:42", line(guest)).status).toBe(1);
  expect(run("7:42", line(guest) + line(guest + "/drive")).status).toBe(1);
  expect(run("7:42", line(guest).replace("rw,", "ro,")).status).toBe(1);
  // an engine in a virtual machine on Linux shows an inode of its own
  const shared = line(guest).replace("- ext4", "master:4 - virtiofs");
  expect(run("50:28", shared).stdout).toBe("ready\n");
  expect(run("50:28", shared + line(guest + "/drive")).status).toBe(1);
});

it("cannot report removal while the runtime still has the old writable desktop", async () => {
  const idle = { status: async () => ({ container: "missing", daemonUp: true } as ContainerComputerStatus), act: vi.fn() };
  await changeSharedFolder(chosen, folder, idle, "edit");
  const status = async () => ({ container: "stopped", daemonUp: true, persistence: "unsafe" } as ContainerComputerStatus);
  await expect(changeSharedFolder(chosen, folder, { status, act: status }, "remove"))
    .rejects.toMatchObject({ code: "shared_folder_unverified" });
  expect(desktopSharedFolder(chosen.key)).toBeNull();
});

describe("confirming withdrawals", () => {
  const idle = { status: async () => ({ container: "missing", daemonUp: true } as ContainerComputerStatus), act: vi.fn() };

  it.each(["timeout", "fallback", "legacy"])("waits for confirmation (%s)", async mode => {
    await changeSharedFolder(chosen, folder, idle, "edit");
    const fake = docker(chosen, { mounts: null });
    const runner: CommandRunner = async (cmd, args) => {
      if (mode === "fallback") {
        if (args[0] === "podman") return { stdout: "podman" };
        if (cmd === "docker") throw new Error("timeout");
        if (args[0] === "info") return { stdout: "{}" };
        if (args[0] === "inspect") throw new Error("no such container");
      }
      if (args[0] === "inspect") throw new Error("timeout");
      return fake.run(cmd, args);
    };
    const status = (verifyAbsence?: boolean) => containerComputerStatus(runner, "linux", chosen, { verifyAbsence });
    const legacy = mode === "legacy";
    await expect(changeSharedFolder(chosen, legacy ? null : folder, { status, act: vi.fn() }, legacy ? undefined : "remove"))
      .rejects.toMatchObject({ code: "shared_folder_unverified" });
    expect(desktopSharedFolder(chosen.key)).toBeNull();
  });

  it("checks the same engine through removal", async () => {
    await changeSharedFolder(chosen, folder, idle, "edit");
    const fake = docker(chosen, { mounts: [workspaceMount(chosen), folderMount(folder, true)] });
    let first = true;
    const status = async () => {
      if (first) {
        first = false;
        return containerComputerStatus(fake.run, "linux", chosen);
      }
      return { runtime: "podman", available: ["podman"], container: "missing", daemonUp: true } as ContainerComputerStatus;
    };
    await expect(changeSharedFolder(chosen, folder, { status, act: status }, "remove"))
      .rejects.toMatchObject({ code: "shared_folder_unverified" });
    expect(desktopSharedFolder(chosen.key)).toBeNull();
  });

  it("requires a definitive reply to remove", async () => {
    const fake = docker(chosen, { mounts: null });
    const runner: CommandRunner = async (cmd, args) => {
      if (args[0] === "inspect") throw Object.assign(new Error("timeout"), { killed: true, stderr: "No such object" });
      return fake.run(cmd, args);
    };
    await expect(containerComputerAction("remove", runner, "linux", chosen))
      .rejects.toMatchObject({ code: "shared_folder_unverified" });
    await expect(containerComputerAction("remove", fake.run, "linux", chosen))
      .resolves.toMatchObject({ container: "missing" });
  });

  it("requires the selected name", async () => {
    await changeSharedFolder(chosen, folder, idle, "edit");
    await expect(changeSharedFolder(chosen, folder + "/", idle, "remove")).rejects.toMatchObject({ status: 409 });
    expect(desktopSharedFolder(chosen.key)).toBe(folder);
  });

  it.each(["linux", "darwin", "win32"] as const)("checks both permissions on %s", async platform => {
    await changeSharedFolder(other, root, idle, "edit");
    await changeSharedFolder(chosen, folder, idle, "read");
    for (const target of [other, chosen]) {
      const rows = desktopFolders(target.key);
      expect(rows[0].identity).toMatch(/^\d+:\d+$/);
      const checks = editMountChecks(rows, platform).join("\n");
      // The inode in the desktop is the folder's own only on this kernel, and
      // only an edit share keeps it in the command that every start runs.
      const compared = platform === "linux" && rows[0].access === "edit";
      expect(checks.includes(`= '${rows[0].identity}'`)).toBe(compared);
      expect(checks.includes("stat -c")).toBe(compared);
      expect(checks.includes("nested++")).toBe(rows[0].access === "edit");
      expect(setupCommands("docker", platform, target).run?.includes("stat -c")).toBe(compared);
    }
    rmSync(folder, { recursive: true });
    expect(setupCommands("docker", platform, chosen).run).toBeNull();
  });
});

describe("choices saved by an earlier version", () => {
  const savedFile = () => join(DATA_DIR, SHARED_FOLDERS_FILE);
  const old = (value: unknown) => writeFileSync(savedFile(), JSON.stringify({ [chosen.key]: value }));
  const idle = { status: async () => ({ container: "missing", daemonUp: true } as ContainerComputerStatus), act: vi.fn() };

  it.each(["text", "rows"])("keeps a read share usable, and checks its directory from then on (%s)", async form => {
    old(form === "text" ? folder : [{ folder, access: "read", guest: SHARED_FOLDER_GUEST }]);
    const fake = docker(chosen, { mounts: [workspaceMount(chosen), folderMount(folder)] });
    const status = await containerComputerStatus(fake.run, "linux", chosen);
    expect(status.persistence).toBe("durable");
    expect(localVmResumable(status)).toBe(true);
    expect(JSON.parse(readFileSync(savedFile(), "utf8"))[chosen.key][0].identity).toMatch(/^\d+:\d+$/);
    expect(setupCommands("docker", "linux", chosen).run).toContain(folder);
    // a link at the same name is not the choice
    renameSync(folder, join(root, "moved"));
    symlinkSync(join(root, "moved"), folder, "junction");
    expect((await containerComputerStatus(fake.run, "linux", chosen)).persistence).toBe("unsafe");
  });

  it("asks the person to choose an edit share again", async () => {
    old([{ folder, access: "edit", guest: SHARED_FOLDER_GUEST }]);
    const fake = docker(chosen, { mounts: null });
    const status = await containerComputerStatus(fake.run, "linux", chosen);
    expect(status.problem).toContain("again to let this desktop edit it");
    expect(status.shared_folder_retry).toEqual({ folder, change: "edit" });
    await expect(containerComputerAction("run", fake.run, "linux", chosen)).rejects.toMatchObject({ code: "shared_folder_choose_again" });
    expect(fake.calls.some(call => call[1] === "run")).toBe(false);
    const running = docker(chosen, { mounts: [workspaceMount(chosen), folderMount(folder, true)] });
    expect((await containerComputerStatus(running.run, "linux", chosen))).toMatchObject({ persistence: "unsafe", problem: status.problem });
    expect(desktopFolders(chosen.key)[0]!.identity).toBeUndefined();

    await changeSharedFolder(chosen, folder, idle, "edit");
    expect(desktopFolders(chosen.key)[0]).toMatchObject({ access: "edit", identity: expect.stringMatching(/^\d+:\d+$/) });
    expect((await containerComputerStatus(running.run, "linux", chosen)).persistence).toBe("durable");
  });
});

describe("a withdrawal that was saved but not confirmed", () => {
  const idle = { status: async () => ({ container: "missing", daemonUp: true } as ContainerComputerStatus), act: vi.fn() };
  /** The real status and actions, on a Docker that holds the editable desktop. */
  const live = () => {
    const fake = docker(chosen, { mounts: [workspaceMount(chosen), folderMount(folder, true)] });
    const status = (verifyAbsence?: boolean) => containerComputerStatus(fake.run, "linux", chosen, { verifyAbsence, probeDesktop: false });
    const act = (action: "remove" | "run") => containerComputerAction(action, fake.run, "linux", chosen);
    return { fake, status, deps: { status, act } };
  };

  it.each(["remove", "read"] as const)("is finished by the same request after the turn (%s)", async change => {
    await changeSharedFolder(chosen, folder, idle, "edit");
    const { fake, status, deps } = live();
    for (let i = 0; i < 2; i++) {
      await expect(changeSharedFolder(chosen, folder, { ...deps, busy: "turn" }, change)).rejects.toMatchObject({ code: "in_use" });
    }
    expect((await status()).shared_folder_retry).toEqual({ folder, change });
    expect(fake.calls.some(call => call[1] === "rm")).toBe(false);

    const done = await changeSharedFolder(chosen, folder, deps, change);
    expect(done).toMatchObject({ container: "missing", shared_folder_retry: null });
    expect(fake.calls.some(call => call[1] === "rm")).toBe(true);
    expect(desktopFolders(chosen.key).map(row => row.access)).toEqual(change === "read" ? ["read"] : []);
    // finished: the name is unknown again
    if (change === "remove") await expect(changeSharedFolder(chosen, folder, deps, change)).rejects.toMatchObject({ code: "shared_folder_changed" });
  });

  it("is finished after an unverified reply, and still refuses another name", async () => {
    await changeSharedFolder(chosen, folder, idle, "edit");
    const { fake, deps } = live();
    const act = async () => { throw new Error("runtime unavailable"); };
    await expect(changeSharedFolder(chosen, folder, { ...deps, act }, "remove")).rejects.toMatchObject({ code: "shared_folder_unverified" });
    await expect(changeSharedFolder(chosen, root, deps, "remove")).rejects.toMatchObject({ code: "shared_folder_changed" });
    expect(fake.calls.some(call => call[1] === "rm")).toBe(false);
    await expect(changeSharedFolder(chosen, folder, deps, "remove")).resolves.toMatchObject({ container: "missing" });
  });

  it("is over once the desktop is removed another way, or the person lets it edit again", async () => {
    await changeSharedFolder(chosen, folder, idle, "edit");
    const { status, deps } = live();
    await expect(changeSharedFolder(chosen, folder, { ...deps, busy: "turn" }, "remove")).rejects.toMatchObject({ code: "in_use" });
    await deps.act("remove");
    expect((await status()).shared_folder_retry).toBeNull();

    await changeSharedFolder(chosen, folder, idle, "edit");
    await expect(changeSharedFolder(chosen, folder, { ...deps, busy: "turn" }, "read")).rejects.toMatchObject({ code: "in_use" });
    await changeSharedFolder(chosen, folder, deps, "edit");
    expect((await status()).shared_folder_retry).toBeNull();
  });
});

describe("replacing the first share", () => {
  it("adds the new folder only once the old mount is confirmed gone", async () => {
    const second = join(root, "Notes");
    mkdirSync(second);
    setDesktopSharedFolder(chosen.key, folder);
    const fake = docker(chosen, { mounts: [workspaceMount(chosen), folderMount(folder)] });
    const status = (verifyAbsence?: boolean) => containerComputerStatus(fake.run, "linux", chosen, { verifyAbsence });
    const failing = vi.fn(async () => { throw new Error("runtime unavailable"); });
    await expect(changeSharedFolder(chosen, second, { status, act: failing })).rejects.toMatchObject({ code: "shared_folder_unverified" });
    expect(desktopFolders(chosen.key)).toEqual([]);

    setDesktopSharedFolder(chosen.key, folder);
    const done = await changeSharedFolder(chosen, second, { status, act: action => containerComputerAction(action, fake.run, "linux", chosen) });
    expect(done).toMatchObject({ container: "missing", shared_folder: second, shared_folder_retry: null });
    expect(desktopFolders(chosen.key).map(row => row.folder)).toEqual([second]);
  });
});

describe("computers with more than one engine", () => {
  const podmanDown = "Cannot connect to Podman. Please verify your connection to the Linux system using `podman system connection list`\nError: unable to connect to Podman socket: dial unix /run/podman.sock: connect: connection refused";
  const dockerDown = "Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?";
  const refuse = (stderr: string) => Object.assign(new Error("Command failed"), { code: 125, killed: false, signal: null, stderr });
  const editable = () => ({ mounts: [workspaceMount(chosen), folderMount(folder, true)] as unknown[] | null });
  /** Each engine: a desktop state, or the error every one of its commands answers. */
  const engines = (state: Record<"docker" | "podman", { mounts: unknown[] | null } | Error>, which: Partial<Record<string, Error>> = {}) => {
    const calls: string[] = [];
    const run: CommandRunner = async (command, args) => {
      calls.push([command, ...args].join(" "));
      if (command === "/usr/bin/which") {
        const error = which[args[0]!] ?? (args[0] === "container" ? notInstalled() : null);
        if (error) throw error;
        return { stdout: args[0]! };
      }
      const engine = state[command as "docker" | "podman"];
      if (engine instanceof Error) throw engine;
      if (args[0] === "info") return { stdout: "{}" };
      return docker(chosen, engine).run(command, args);
    };
    const status = (verifyAbsence?: boolean) => containerComputerStatus(run, "linux", chosen, { verifyAbsence, probeDesktop: false });
    const act = (action: "remove" | "run") => containerComputerAction(action, run, "linux", chosen);
    return { calls, status, act };
  };
  const grant = () => changeSharedFolder(chosen, folder,
    { status: async () => ({ container: "missing", daemonUp: true } as ContainerComputerStatus), act: vi.fn() }, "edit");
  const record = join(DATA_DIR, "desktop-engines.json");
  const makers = (engines: string[]) => writeFileSync(record, JSON.stringify({ [chosen.key]: engines }));
  beforeEach(() => rmSync(record, { force: true }));

  it("confirms a withdrawal and a plain removal while the other engine is stopped", async () => {
    await grant();
    makers(["docker"]);
    const { calls, ...deps } = engines({ docker: editable(), podman: refuse(podmanDown) });
    await expect(changeSharedFolder(chosen, folder, deps, "remove")).resolves.toMatchObject({ container: "missing" });
    expect(calls.some(call => call.startsWith("docker rm"))).toBe(true);
    const deleted = engines({ docker: editable(), podman: refuse(podmanDown) });
    await expect(deleted.act("remove")).resolves.toMatchObject({ container: "missing" });
  });

  it("asks the engine that made the desktop", async () => {
    await grant();
    const mountinfo = `36 35 98:0 / ${SHARED_FOLDER_GUEST} rw - ext4 /dev/a rw\n`;
    await engines({ docker: refuse(dockerDown), podman: { mounts: null, mountinfo } as never }).act("run");
    // docker answers first now, and never held it
    await expect(changeSharedFolder(chosen, folder, engines({ docker: { mounts: null }, podman: refuse(podmanDown) }), "remove"))
      .rejects.toMatchObject({ code: "shared_folder_unverified" });
    const { calls, ...deps } = engines({ docker: { mounts: null }, podman: editable() });
    await expect(changeSharedFolder(chosen, folder, deps, "remove")).resolves.toMatchObject({ container: "missing", shared_folder_retry: null });
    expect(calls.some(call => call.startsWith("podman rm"))).toBe(true);
    // confirmed gone: that engine may stay stopped from now on
    await expect(engines({ docker: { mounts: null }, podman: refuse(podmanDown) }).act("remove")).resolves.toMatchObject({ container: "missing" });
  });

  it.each([
    ["does not answer in time", Object.assign(refuse(""), { killed: true })],
    ["refuses access", refuse("permission denied while trying to connect to the Docker daemon socket")],
    ["cannot reach its machine in time", refuse("Cannot connect to Podman: dial tcp: i/o timeout")],
  ])("stays unconfirmed when the other engine %s", async (_case, error) => {
    await grant();
    await expect(changeSharedFolder(chosen, folder, engines({ docker: editable(), podman: error }), "remove"))
      .rejects.toMatchObject({ code: "shared_folder_unverified" });
  });

  it.each([
    ["timeout", Object.assign(new Error("Command failed"), { killed: true, signal: "SIGTERM", code: null })],
    ["error", new Error("spawn EAGAIN")],
  ])("does not take a failed look for an engine for its absence (%s)", async (_case, error) => {
    await grant();
    const hidden = engines({ docker: { mounts: null }, podman: new Error("spawn EAGAIN") }, { podman: error });
    await expect(changeSharedFolder(chosen, folder, hidden, "remove")).rejects.toMatchObject({ code: "shared_folder_unverified" });
    // asked directly, it can still give the definite answer
    const answers = engines({ docker: { mounts: null }, podman: { mounts: null } }, { podman: error });
    await expect(changeSharedFolder(chosen, folder, answers, "remove")).resolves.toMatchObject({ container: "missing" });
  });

  it.each([["missing", null], ["unreadable", "{"], ["wrong", JSON.stringify({ [chosen.key]: ["lxc"] })]])("asks every installed engine when the record is %s", async (_case, saved) => {
    await grant();
    if (saved) writeFileSync(record, saved);
    const pending = engines({ docker: editable(), podman: refuse(podmanDown) });
    await expect(changeSharedFolder(chosen, folder, pending, "remove")).rejects.toMatchObject({ code: "shared_folder_unverified" });
    // what is left to do is named, never a turn
    expect((await pending.status()).shared_folder_retry).toEqual({ folder, change: "remove", engines: ["podman"] });
    await expect(changeSharedFolder(chosen, folder, engines({ docker: { mounts: null }, podman: { mounts: null } }), "remove"))
      .resolves.toMatchObject({ container: "missing", shared_folder_retry: null });
  });

  it("keeps an engine it could not ask when another one makes the desktop", async () => {
    await grant();
    makers(["docker"]);
    const mountinfo = `36 35 98:0 / ${SHARED_FOLDER_GUEST} rw - ext4 /dev/a rw\n`;
    await engines({ docker: refuse(dockerDown), podman: { mounts: null, mountinfo } as never }).act("run");
    await expect(changeSharedFolder(chosen, folder, engines({ docker: refuse(dockerDown), podman: editable() }), "remove"))
      .rejects.toMatchObject({ code: "shared_folder_unverified" });
    // docker is back, and still holds the first desktop
    const back = engines({ docker: editable(), podman: { mounts: null } });
    await expect(changeSharedFolder(chosen, folder, back, "remove")).resolves.toMatchObject({ container: "missing" });
    expect(back.calls.some(call => call.startsWith("docker rm"))).toBe(true);
    expect(JSON.parse(readFileSync(record, "utf8"))[chosen.key]).not.toContain("docker");
  });

  it("names the engine that did not answer even while another one shows the desktop", async () => {
    await grant();
    makers(["docker", "podman"]);
    expect(await engines({ docker: editable(), podman: refuse(podmanDown) }).status(true)).toMatchObject({ container: "stopped", unanswered: ["podman"] });
    makers(["docker"]);
    expect(await engines({ docker: editable(), podman: refuse(podmanDown) }).status(true)).toMatchObject({ container: "stopped", unanswered: [] });
  });

  it("only asks the engine of a desktop this computer never had before", async () => {
    await grant();
    rmSync(chosen.workspaceDir, { recursive: true, force: true });
    const mountinfo = `36 35 98:0 / ${SHARED_FOLDER_GUEST} rw - ext4 /dev/a rw\n`;
    await engines({ docker: { mounts: null, mountinfo } as never, podman: refuse(podmanDown) }).act("run");
    await expect(changeSharedFolder(chosen, folder, engines({ docker: editable(), podman: refuse(podmanDown) }), "remove"))
      .resolves.toMatchObject({ container: "missing" });
  });

  it("forgets the engines of a deleted bot's desktop, and only those", () => {
    writeFileSync(record, JSON.stringify({ [chosen.key]: ["docker"], [other.key]: ["podman"] }));
    forgetEngines(chosen.key);
    expect(JSON.parse(readFileSync(record, "utf8"))).toEqual({ [other.key]: ["podman"] });
  });
});

describe("the proof that a desktop holds the chosen folder", () => {
  const idle = { status: async () => ({ container: "missing", daemonUp: true } as ContainerComputerStatus), act: vi.fn() };
  /** An engine that mounts `held`, whatever the path leads to afterwards. */
  const engine = (held: () => string, access: "read" | "edit") => {
    const mode = access === "edit" ? "rw" : "ro";
    const fake = docker(chosen, { mounts: null, mountinfo: `36 35 0:52 / ${SHARED_FOLDER_GUEST} ${mode} - fakeowner /run/host_mark rw\n` });
    let mounted = "";
    const run: CommandRunner = async (command, args) => {
      if (args[0] === "run") mounted = held();
      if (args[0] === "exec" && args.includes("cua")) {
        const script = args.at(-1)!.replaceAll(SHARED_FOLDER_GUEST, `'${mounted}'`);
        return { stdout: spawnSync("sh", ["-c", script], { encoding: "utf8" }).stdout };
      }
      return fake.run(command, args);
    };
    return { run, calls: fake.calls };
  };

  it.skipIf(process.platform === "win32").each(["read", "edit"] as const)("starts, and leaves nothing in the folder (%s)", async access => {
    await changeSharedFolder(chosen, folder, idle, access);
    const { run, calls } = engine(() => folder, access);
    await containerComputerAction("run", run, "darwin", chosen);
    expect(calls.some(call => call[1] === "rm")).toBe(false);
    // no inode is compared: a virtual machine shows its own
    expect(calls.find(call => call[1] === "run")!.join(" ")).not.toContain("stat -c");
    expect(readdirSync(folder)).toEqual([]);
  });

  it.skipIf(process.platform === "win32").each(["darwin", "linux"] as const)("removes an editing desktop given another folder, even when the path was put back (%s)", async platform => {
    await changeSharedFolder(chosen, folder, idle, "edit");
    const decoy = join(root, "decoy");
    mkdirSync(decoy);
    const { run, calls } = engine(() => decoy, "edit");
    await expect(containerComputerAction("run", run, platform, chosen)).rejects.toMatchObject({ code: "shared_folder_not_seen" });
    expect(calls.some(call => call[1] === "rm")).toBe(true);
    expect([...readdirSync(folder), ...readdirSync(decoy)]).toEqual([]);
  });

  it("leaves nothing in the folder when the engine fails, and refuses a silent desktop", async () => {
    await changeSharedFolder(chosen, folder, idle, "edit");
    const { run } = engine(() => { throw new Error("mount denied"); }, "edit");
    await expect(containerComputerAction("run", run, "darwin", chosen)).rejects.toThrow("mount denied");
    expect(readdirSync(folder)).toEqual([]);
    const marks = markFolders(desktopFolders(chosen.key), "win32");
    expect(readdirSync(folder)).toHaveLength(1);
    await expect(marks.confirm(async () => { throw new Error("not running"); })).rejects.toMatchObject({ code: "shared_folder_not_seen", message: expect.stringContaining("does not see") });
    marks.remove();
    expect(readdirSync(folder)).toEqual([]);
  });

  it.each(["linux", "darwin", "win32"] as const)("marks a folder to edit, and never writes in a folder to read (%s)", async platform => {
    await changeSharedFolder(chosen, folder, idle, "read");
    markFolders(desktopFolders(chosen.key), platform);
    expect(readdirSync(folder)).toEqual([]);
    await changeSharedFolder(chosen, folder, idle, "edit");
    const marks = markFolders(desktopFolders(chosen.key), platform);
    expect(readdirSync(folder)).toHaveLength(1);
    marks.remove();
    expect(readdirSync(folder)).toEqual([]);
  });

  it.skipIf(process.platform === "win32")("compares the inode of a folder to read once the desktop started, on this kernel only", async () => {
    await changeSharedFolder(chosen, folder, idle, "read");
    const mountinfo = join(root, "mountinfo");
    const seen = async (identity: string, type: string) => {
      writeFileSync(mountinfo, `36 35 98:0 / ${SHARED_FOLDER_GUEST} ro,relatime - ${type} /dev/a rw\n`);
      const marks = markFolders([{ folder, guest: SHARED_FOLDER_GUEST, access: "read", identity: "7:42" }], "linux");
      await marks.confirm(async script => spawnSync("sh", ["-c",
        `stat() { echo ${identity}; }\n` + script.replaceAll("/proc/self/mountinfo", `'${mountinfo}'`)], { encoding: "utf8" }));
    };
    await seen("7:42", "ext4");
    await expect(seen("7:43", "ext4")).rejects.toMatchObject({ code: "shared_folder_changed" });
    await seen("50:28", "virtiofs"); // a machine's own inode proves nothing
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("says that it cannot write in a folder to edit", async () => {
    await changeSharedFolder(chosen, folder, idle, "edit");
    chmodSync(folder, 0o500);
    try {
      const { run, calls } = engine(() => folder, "edit");
      await expect(containerComputerAction("run", run, "darwin", chosen))
        .rejects.toMatchObject({ status: 409, code: "shared_folder_not_writable", message: expect.stringContaining("could not write") });
      expect(calls.some(call => call[1] === "run")).toBe(false);
    } finally {
      chmodSync(folder, 0o700);
    }
  });

  it("leaves nothing in the folder when the start cannot be prepared", async () => {
    await changeSharedFolder(chosen, folder, idle, "edit");
    writeFileSync(join(DATA_DIR, SHARED_FOLDERS_FILE), JSON.stringify({ [SHARED_LOCAL_VM_TARGET.key]: [
      { folder, access: "edit", guest: SHARED_FOLDER_GUEST, identity: desktopFolders(chosen.key)[0]!.identity }] }));
    const calls: string[][] = [];
    const run: CommandRunner = async (command, args) => {
      calls.push([command, ...args]);
      if (command === "/usr/bin/which") { if (args[0] === "container") return { stdout: "container" }; throw notInstalled(); }
      if (args[0] === "system") return { stdout: "running" };
      if (args[0] === "image") return { stdout: JSON.stringify([{ variants: [{ platform: { os: "linux", architecture: "arm64" }, config: { config: { Labels: labels } } }] }]) };
      if (args[0] === "inspect") return { stdout: "[]" };
      throw new Error(`unexpected command: ${command} ${args.join(" ")}`);
    };
    // the folder's path holds a comma, which Apple container cannot mount
    await expect(containerComputerAction("run", run, "darwin", SHARED_LOCAL_VM_TARGET)).rejects.toMatchObject({ code: "shared_folder_missing" });
    expect(calls.some(call => call[1] === "run")).toBe(false);
    expect(readdirSync(folder)).toEqual([]);
  });

  it("removes at the next start what a crash left in a shared folder, and nothing else", async () => {
    await changeSharedFolder(chosen, folder, idle, "edit");
    const other = join(root, "Never shared");
    mkdirSync(other);
    const name = (letter: string) => ".sagax-check-" + letter.repeat(32);
    writeFileSync(join(folder, name("a")), "");
    writeFileSync(join(other, name("a")), "");
    const kept = [name("b"), ".sagax-check-notes", name("c") + ".txt", "Plan.txt"];
    writeFileSync(join(folder, name("b")), "the person's own");
    for (const file of kept.slice(1)) writeFileSync(join(folder, file), "");
    mkdirSync(join(folder, name("d")));
    const marks = markFolders(desktopFolders(chosen.key), "darwin"); // a start in progress
    await sweepFolderMarks();
    expect(readdirSync(folder)).toHaveLength(kept.length + 2);
    marks.remove();
    expect(readdirSync(folder).sort()).toEqual([...kept, name("d")].sort());
    expect(readdirSync(other)).toEqual([name("a")]);
  });
});

describe("a folder on a volume that was mounted again", () => {
  const idle = { status: async () => ({ container: "missing", daemonUp: true } as ContainerComputerStatus), act: vi.fn() };
  const line = (mode: string) => `36 35 98:0 / ${SHARED_FOLDER_GUEST} ${mode},relatime - ext4 /dev/a rw\n`;

  it.each(["run", "start"] as const)("starts again with a folder to read (%s)", async action => {
    await changeSharedFolder(chosen, folder, idle, "read");
    const before = desktopFolders(chosen.key);
    remount(chosen);
    const fake = docker(chosen, { mounts: action === "run" ? null : [workspaceMount(chosen), folderMount(folder)], mountinfo: line("ro") });
    const run: CommandRunner = async (command, args) =>
      ["start", "update"].includes(args[0]!) ? { stdout: "" } : fake.run(command, args);
    if (action === "start") {
      const status = await containerComputerStatus(run, "linux", chosen);
      expect(status.persistence).toBe("durable");
      expect(localVmResumable(status)).toBe(true);
    }
    await containerComputerAction(action, run, "linux", chosen);
    expect(fake.calls.some(call => call[1] === "rm")).toBe(false);
    expect(desktopFolders(chosen.key)).toEqual(before);
  });

  it("still removes a desktop whose folder to read changes during the start", async () => {
    await changeSharedFolder(chosen, folder, idle, "read");
    const fake = docker(chosen, { mounts: null, mountinfo: line("ro") });
    const run: CommandRunner = async (command, args) => {
      if (args[0] === "run") {
        renameSync(folder, join(root, "moved"));
        mkdirSync(folder);
      }
      return fake.run(command, args);
    };
    await expect(containerComputerAction("run", run, "linux", chosen)).rejects.toMatchObject({ code: "shared_folder_changed" });
    expect(fake.calls.some(call => call[1] === "rm")).toBe(true);
  });

  it("asks to allow editing again, one folder at a time", async () => {
    const second = join(root, "Notes");
    mkdirSync(second);
    await changeSharedFolder(chosen, folder, idle, "edit");
    await changeSharedFolder(chosen, second, idle, "edit");
    remount(chosen);
    const mounts = [workspaceMount(chosen), folderMount(folder, true), { ...folderMount(second, true), Destination: SHARED_FOLDER_GUEST + "-2" }];
    const fake = docker(chosen, { mounts });
    const deps = {
      status: () => containerComputerStatus(fake.run, "linux", chosen),
      act: (action: "remove" | "run") => containerComputerAction(action, fake.run, "linux", chosen),
    };
    expect(await deps.status()).toMatchObject({ persistence: "unsafe", shared_folder_retry: { folder, change: "edit" } });
    const first = await changeSharedFolder(chosen, folder, deps, "edit");
    expect(first.shared_folder_retry).toEqual({ folder: second, change: "edit" });
    expect(fake.calls.some(call => call[1] === "run")).toBe(false);
    expect((await changeSharedFolder(chosen, second, deps, "edit")).shared_folder_retry).toBeNull();
    expect(desktopFolders(chosen.key).map(row => row.access)).toEqual(["edit", "edit"]);
  });

  it("does not keep another folder from being shared", async () => {
    const second = join(root, "Notes");
    mkdirSync(second);
    await changeSharedFolder(chosen, folder, idle, "read");
    remount(chosen);
    await changeSharedFolder(chosen, second, idle, "read");
    expect(desktopFolders(chosen.key).map(row => row.folder)).toEqual([folder, second]);
  });
});

it("never names a host path in the refusal of a start", async () => {
  const file = join(DATA_DIR, SHARED_FOLDERS_FILE);
  writeFileSync(file, JSON.stringify({ [chosen.key]: [{ folder, access: "edit", guest: SHARED_FOLDER_GUEST }] }));
  const start = () => containerComputerAction("run", docker(chosen, { mounts: null }).run, "linux", chosen).catch((error: Error) => error.message);
  expect(await start()).toMatch(/choose the shared folder again/i);
  expect(await start()).not.toContain(root);
  setDesktopSharedFolder(chosen.key, folder);
  rmSync(folder, { recursive: true });
  expect(existsSync(folder)).toBe(false);
  expect(await start()).toMatch(/not available/);
  expect(await start()).not.toContain(root);
});
