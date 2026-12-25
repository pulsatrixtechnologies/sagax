// Local authority boundary. The server sends requests, never paths to grant,
// commands to install, or permission changes. Only the desktop's saved grant
// decides which operations reach this computer.
import fs from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { pointAtControl, pointAtControlTool } from "./point-at-control.mjs";
import readline from "node:readline";
import { lentScreenArguments, lentScreenToolListing } from "./lent-screen-tools.mjs";
import { personalSecretPaths, PROTECTED_PATH_REFUSAL as PROTECTED } from "./personal-secret-paths.mjs";

const LIMIT = 256 * 1024;
const GIT_INTERNALS = "Files inside .git cannot be changed through a shared folder: git runs commands from its configuration and hooks";

/** Where a person keeps the keys that open a shell or an account, and the
 * places that run code by themselves. One list (electron/personal-secret-paths.mjs):
 * no folder grant reaches these, read-only or not. Entries that do not exist
 * on this machine protect nothing. */
export { personalSecretPaths };

/** The computer-control tools a lent screen offers, and the arguments each
 * accepts: observing windows and operating apps the way a person at the
 * keyboard would (electron/lent-screen-tools.mjs). */
export { LENT_SCREEN_TOOLS } from "./lent-screen-tools.mjs";

/** Any component named .git, compared the way a case-folding, Unicode-
 * normalizing filesystem compares it: in the requested path, or in the
 * shared folder itself (someone may have picked a .git directory). */
const gitComponent = part => part.normalize("NFC").toLowerCase() === ".git";
const insideGitInternals = (root, relative) => root.split(path.sep).some(gitComponent) || relative.split("/").some(gitComponent);
const hash = data => createHash("sha256").update(data).digest("hex");
const absent = error => error.code === "ENOENT" || error.code === "ENOTDIR";
const identify = async candidate => { const info = await fs.stat(candidate, { bigint: true }); return `${info.dev}:${info.ino}`; };

/** Protected roots as filesystem identities. A case-insensitive volume, a
 * Unicode normalization, a macOS firmlink and a Windows 8.3 or UNC name all
 * spell one directory several ways, so containment is decided by {dev, ino}
 * and never by comparing path text. A root a fresh install has not created
 * yet protects nothing, so a missing path is skipped rather than thrown. */
export async function protectedIdentities(roots) {
  const identities = new Set();
  for (const root of roots ?? []) {
    if (typeof root !== "string" || !root) continue;
    try { identities.add(await identify(await fs.realpath(root))); }
    catch (error) { if (!absent(error)) throw error; }
  }
  return identities;
}

/** The path an ordinary write already resolves, one component at a time.
 * realpath of the nearest ancestor that exists, then the parts that are not
 * on disk yet. One walk: identities for what exists, the full path for what
 * does not. */
async function resolvedPath(target) {
  const missing = [];
  let current = path.resolve(target);
  for (;;) {
    try {
      const existing = await fs.realpath(current);
      return { existing, full: missing.length ? path.join(existing, ...missing) : existing, found: true };
    } catch (error) {
      if (!absent(error)) throw error;
      const parent = path.dirname(current);
      if (parent === current) return { existing: current, full: missing.length ? path.join(current, ...missing) : current, found: false };
      missing.unshift(path.basename(current));
      current = parent;
    }
  }
}

/** Refuse anything the operating system resolves inside a protected root. A
 * write may create a file that does not exist yet, so fall back to the nearest
 * existing ancestor, then walk that resolved chain comparing identities.
 * `roots`, when passed, are compared the same way: each protected entry is
 * resolved, including parts that do not exist yet, and the final target must
 * not land on or under one. Path text alone misses a home spelled through a link. */
export async function assertOutsideProtected(identities, target, roots) {
  const listed = [];
  for (const root of roots ?? []) if (typeof root === "string" && root) listed.push(root);
  if (!identities.size && !listed.length) return;
  const chain = await resolvedPath(target);
  for (const root of listed) {
    if (insideRoot((await resolvedPath(root)).full, chain.full)) throw new Error(PROTECTED);
  }
  if (!identities.size || !chain.found) return;
  let current = chain.existing;
  for (;;) {
    let identity;
    try { identity = await identify(current); }
    catch (error) { if (!absent(error)) throw error; }
    if (identity !== undefined && identities.has(identity)) throw new Error(PROTECTED);
    const parent = path.dirname(current);
    if (parent === current) return;
    current = parent;
  }
}

const LINK = "Symbolic links cannot be followed in shared folders";
const caseFold = process.platform === "darwin" || process.platform === "win32";
const spelled = value => {
  const resolved = path.resolve(value).normalize("NFC");
  return caseFold ? resolved.toLowerCase() : resolved;
};
const insideRoot = (root, candidate) => {
  const base = spelled(root);
  const target = spelled(candidate);
  const prefix = base.endsWith(path.sep) ? base : base + path.sep;
  return target === base || target.startsWith(prefix);
};

/** Missing parents for a folder copy only. One component at a time, never a
 * recursive mkdir of a spelling checked earlier. A link is refused. A
 * component that resolves outside the shared folder, or onto a protected
 * path, is removed when it is the empty directory just created, and the
 * write does not happen. */
async function createParentsInside(root, relative, protectedPaths) {
  const parts = String(relative ?? "").split("/").filter(part => part && part !== ".");
  if (!parts.length) return;
  const target = path.join(root, ...parts);
  await assertOutsideProtected(new Set(), target, protectedPaths);
  let built = root;
  for (const part of parts.slice(0, -1)) {
    if (part === ".." || /[\\:\0]/.test(part)) throw new Error("Use a relative path inside the shared folder");
    const next = path.join(built, part);
    await assertOutsideProtected(new Set(), next, protectedPaths);
    let info;
    try { info = await fs.lstat(next, { bigint: true }); }
    catch (error) { if (!absent(error)) throw error; }
    if (info?.isSymbolicLink()) throw new Error(LINK);
    if (info && !info.isDirectory()) throw new Error("Only regular, single-link files up to 256 KiB can be shared");
    if (!info) {
      const parentStat = await fs.lstat(built, { bigint: true });
      if (parentStat.isSymbolicLink() || !parentStat.isDirectory()) throw new Error(LINK);
      const parentFd = await fs.open(built, constants.O_RDONLY | constants.O_DIRECTORY | (constants.O_NOFOLLOW ?? 0));
      try {
        const held = await parentFd.stat({ bigint: true });
        if (held.dev !== parentStat.dev || held.ino !== parentStat.ino) throw new Error(LINK);
        try { await fs.mkdir(next); }
        catch (error) { if (error.code !== "EEXIST") throw error; }
      } finally { await parentFd.close(); }
      info = await fs.lstat(next, { bigint: true });
      if (info.isSymbolicLink() || !info.isDirectory()) throw new Error(LINK);
      const resolved = await fs.realpath(next);
      if (!insideRoot(root, resolved)) {
        await fs.rmdir(resolved).catch(() => {});
        throw new Error(LINK);
      }
      try { await assertOutsideProtected(await protectedIdentities(protectedPaths), next); }
      catch (error) {
        await fs.rmdir(next).catch(() => {});
        throw error;
      }
    } else {
      const resolved = await fs.realpath(next);
      if (!insideRoot(root, resolved)) throw new Error(LINK);
    }
    let opened;
    try { opened = await fs.open(next, constants.O_RDONLY | constants.O_DIRECTORY | (constants.O_NOFOLLOW ?? 0)); }
    catch (error) {
      if (error.code === "ELOOP" || error.code === "ENOTDIR" || error.code === "EPERM") throw new Error(LINK);
      throw error;
    }
    try {
      const st = await opened.stat({ bigint: true });
      if (st.dev !== info.dev || st.ino !== info.ino) throw new Error(LINK);
    } finally { await opened.close(); }
    built = next;
  }
}

const text = value => ({ content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value) }] });

/** Job error text crosses to a remote workspace, so absolute paths collapse
 * to their basename. The original is warned first so debugging information is
 * preserved on this machine. */
const basenameMessage = message => {
  const original = String(message);
  if (!original.match(/(?:\/[^/\s]+)+/g)) return original;
  console.warn("Shared computer error before path sanitization:", original);
  return original.replace(/(?:\/[^/\s]+)+/g, matched => matched.slice(matched.lastIndexOf("/") + 1));
};
export const sharedComputerError = error => ({ ...text(basenameMessage(error?.message ?? "Computer action failed")), isError: true });

export async function sharedPath(folder, relative = "") {
  if (typeof relative !== "string" || relative.length > 2048 || /[\\:\0]/.test(relative) || path.isAbsolute(relative) || relative.split("/").some(part => part === "..")) throw new Error("Use a relative path inside the shared folder");
  const root = await fs.realpath(folder.path);
  if (root !== folder.path) throw new Error("Shared folder moved. Choose it again in Settings.");
  let target = root;
  for (const part of relative.split("/").filter(part => part && part !== ".")) {
    target = path.join(target, part);
    try { if ((await fs.lstat(target)).isSymbolicLink()) throw new Error("Symbolic links cannot be followed in shared folders"); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
  }
  return target;
}

function killTree(child) {
  if (!child.pid) return;
  if (process.platform === "win32") {
    const killer = spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    killer.on("error", () => child.kill());
  } else {
    try { process.kill(-child.pid, "SIGKILL"); } catch { child.kill("SIGKILL"); }
  }
}

/** No inherited API keys, model-provider credentials or shell startup files.
 * This is still UNRESTRICTED host execution when the user enables terminal.
 * On Windows a child without SystemRoot cannot start Winsock, and scripts
 * that expect LOCALAPPDATA, APPDATA, ProgramData or ComSpec fail when a
 * service session never set them. Rebuild those from USERPROFILE and
 * SystemRoot, and keep any value the session already provided. */
export function standardHostEnvironment(env = process.env, platform = process.platform) {
  const kept = Object.fromEntries(
    ["PATH", "PATHEXT", "HOME", "USERPROFILE", "SystemRoot", "TEMP", "TMP", "LANG", "LOCALAPPDATA", "APPDATA", "ProgramData", "SystemDrive", "windir", "ComSpec"]
      .filter(key => env[key]).map(key => [key, env[key]]),
  );
  if (platform !== "win32") return kept;
  const profile = kept.USERPROFILE || kept.HOME;
  if (profile) {
    kept.LOCALAPPDATA ||= path.win32.join(profile, "AppData", "Local");
    kept.APPDATA ||= path.win32.join(profile, "AppData", "Roaming");
  }
  const drive = (kept.SystemDrive || "C:").replace(/\\+$/u, "");
  kept.ProgramData ||= `${drive}\\ProgramData`;
  kept.ComSpec ||= `${kept.SystemRoot || `${drive}\\Windows`}\\System32\\cmd.exe`;
  return kept;
}

/** Windows console output is UTF-8, so accents survive the pipe. The child
 * still runs the original command text, not a ScriptBlock. */
export function windowsCommandScript(command) {
  const encoded = Buffer.from(command, "utf16le").toString("base64");
  return `try { [Console]::OutputEncoding = [Text.Encoding]::UTF8; $OutputEncoding = [Text.Encoding]::UTF8 } catch { }; $env:PSModulePath = "$PSHOME\\Modules;$env:PSModulePath"; if ($env:SystemRoot -and [IO.File]::Exists("$env:SystemRoot\\System32\\chcp.com")) { $null = & "$env:SystemRoot\\System32\\chcp.com" 65001 2>$null }; & "$PSHOME\\powershell.exe" -NoProfile -NonInteractive -OutputFormat Text -EncodedCommand '${encoded}'; exit $LASTEXITCODE`;
}

/** No inherited API keys, model-provider credentials or shell startup files.
 * This is still UNRESTRICTED host execution when the user enables terminal. */
export function sharedCommand(command, cwd, signal) {
  if (typeof command !== "string" || !command.trim() || command.length > 8000) throw new Error("Give a command of at most 8000 characters");
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const windows = process.platform === "win32";
    // Windows PowerShell searches registered third-party modules before its
    // own cmdlets. On a cold machine even `echo` can spend the entire deadline
    // discovering Write-Output. Prioritize built-ins after startup constructs
    // the path, preserving every existing module location. A child CLI executes
    // the original text unchanged: a ScriptBlock wrapper loses native failure
    // status. The existing process-tree cancellation covers both shells.
    const script = windows ? windowsCommandScript(command) : command;
    const child = spawn(windows ? "powershell.exe" : "/bin/sh", windows ? ["-NoProfile", "-NonInteractive", "-Command", script] : ["-c", script], {
      cwd, detached: !windows, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
      // Without PATHEXT, PowerShell treats even .exe files as documents.
      env: standardHostEnvironment(),
    });
    const chunks = []; let bytes = 0; let reason;
    const stop = message => { reason = message; killTree(child); };
    const abort = () => stop("Computer access was revoked or the requesting turn ended. Inspect the result before retrying.");
    signal.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(() => stop("Command timed out after 30 seconds; inspect before retrying."), 30_000);
    for (const stream of [child.stdout, child.stderr]) stream.on("data", chunk => {
      bytes += chunk.length;
      if (bytes <= LIMIT) chunks.push(chunk); else stop("Command output exceeded the limit");
    });
    const cleanup = () => { clearTimeout(timer); signal.removeEventListener("abort", abort); };
    child.once("error", error => { cleanup(); reject(error); });
    child.once("close", code => { cleanup(); if (reason) reject(new Error(reason)); else resolve(text({ exitCode: code, output: Buffer.concat(chunks).toString("utf8") })); });
  });
}

/** Persistent official Cua MCP transport: observation references survive the
 * next call. Ending sharing closes this transport, not the app's own daemon. */
export function createSharedCua(connection, macDisplays, cursorOverlay) {
  const child = spawn(connection.mcpCommand, connection.mcpArgs, {
    stdio: ["pipe", "pipe", "ignore"], windowsHide: true,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, ...connection.mcpEnv },
  });
  let sequence = 0; let closed = false; let bytes = 0;
  const pending = new Map();
  const fail = error => { closed = true; for (const item of pending.values()) item.reject(error); pending.clear(); child.kill(); };
  child.on("error", fail);
  child.stdin.on("error", fail);
  child.on("exit", () => fail(new Error("Computer-control transport closed")));
  child.stdout.on("data", chunk => { bytes += chunk.length; if (bytes > 4_000_000) fail(new Error("Computer-control response exceeded limit")); });
  const lines = readline.createInterface({ input: child.stdout });
  lines.on("line", line => {
    let message; try { message = JSON.parse(line); } catch { return; }
    const waiting = pending.get(message.id);
    if (!waiting) return;
    pending.delete(message.id); bytes = 0;
    if (message.error) waiting.reject(new Error(message.error.message)); else waiting.resolve(message.result);
  });
  const request = (method, params, signal) => new Promise((resolve, reject) => {
    if (closed || signal?.aborted) return reject(new Error("Computer control is disconnected"));
    const id = ++sequence;
    const abort = () => fail(new Error("Computer control stopped. An action already admitted by the driver may have completed."));
    const timer = setTimeout(abort, 30_000);
    const cleanup = () => { clearTimeout(timer); signal?.removeEventListener("abort", abort); };
    pending.set(id, { resolve: result => { cleanup(); resolve(result); }, reject: error => { cleanup(); reject(error); } });
    signal?.addEventListener("abort", abort, { once: true });
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });
  const ready = request("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "omb-shared-desktop", version: "1" } }).then(() => child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n'));
  ready.catch(() => {});
  return {
    async call(operation, signal) {
      await ready; signal.throwIfAborted();
      if (operation.action === "computer_tools") {
        const listed = await request("tools/list", {}, signal);
        const tools = lentScreenToolListing(listed?.tools, macDisplays);
        if (macDisplays && ["move_cursor", "get_window_state"].every(name => tools.some(tool => tool.name === name))) {
          tools.push(pointAtControlTool);
        }
        return text({ ...listed, tools });
      }
      if (typeof operation.tool_name !== "string" || !operation.tool_name) throw new Error("Choose a tool from computer_tools first");
      if (macDisplays && operation.tool_name === pointAtControlTool.name) {
        const driverCall = (name, toolArgs) => request("tools/call", { name, arguments: toolArgs }, signal);
        return pointAtControl(operation.arguments, macDisplays, (name, toolArgs) => {
          if (cursorOverlay && name === "move_cursor" && toolArgs?.scope !== "desktop") {
            return cursorOverlay.trackMove(connection.socketPath, toolArgs, () => driverCall(name, toolArgs));
          }
          return driverCall(name, toolArgs);
        });
      }
      // Tool and every argument checked here, on this computer: nothing the
      // server sends reaches the driver unless a lent screen accepts it.
      const lent = lentScreenArguments(operation.tool_name, operation.arguments, macDisplays);
      if (lent.error) throw new Error(lent.error);
      const call = () => request("tools/call", { name: operation.tool_name, arguments: lent.arguments }, signal);
      if (macDisplays && cursorOverlay && operation.tool_name === "move_cursor" && lent.arguments.scope !== "desktop") {
        return cursorOverlay.trackMove(connection.socketPath, lent.arguments, call);
      }
      return call();
    },
    close() { lines.close(); fail(new Error("Computer sharing stopped")); },
  };
}

export async function executeSharedOperation(grant, operation, signal, cua) {
  signal.throwIfAborted();
  if (grant.enabled !== true) throw new Error("Computer sharing is off");
  if (operation.action === "run_command") {
    if (grant.terminal !== true) throw new Error("Terminal access is not enabled for this server");
    return sharedCommand(operation.command, grant.folders[0]?.path ?? process.env.HOME ?? process.env.USERPROFILE, signal);
  }
  if (["computer_tools", "computer_call"].includes(operation.action)) {
    if (grant.computer !== true) throw new Error("Computer control is not enabled for this server");
    return (await cua()).call(operation, signal);
  }
  if (!["list_files", "read_file", "write_file"].includes(operation.action)) throw new Error("Unsupported shared-computer operation");
  const folder = grant.folders.find(entry => entry.id === operation.folder_id);
  if (!folder) throw new Error("This folder has not been shared with this server");
  const target = await sharedPath(folder, operation.path);
  const protectedRoots = await protectedIdentities(grant.protectedPaths);
  await assertOutsideProtected(protectedRoots, target);
  signal.throwIfAborted();
  if (operation.action === "list_files") {
    const entries = await fs.readdir(target, { withFileTypes: true });
    // Beside the entries, so their shape is unchanged: what a project folder
    // that follows a bot compares without reading every file again.
    const stats = {};
    const shown = await Promise.all(entries.slice(0, 200).map(async entry => {
      if (entry.isSymbolicLink()) return { name: entry.name, type: "blocked-link" };
      let identity;
      try { identity = await identify(path.join(target, entry.name)); } catch { /* vanished meanwhile */ }
      if (identity !== undefined && protectedRoots.has(identity)) return { name: entry.name, type: "protected" };
      if (entry.isFile()) {
        try {
          const info = await fs.lstat(path.join(target, entry.name));
          stats[entry.name] = { size: info.size, modified: Math.round(info.mtimeMs) };
        } catch { /* vanished meanwhile */ }
      }
      return { name: entry.name, type: entry.isDirectory() ? "directory" : "file" };
    }));
    return text({ entries: shown, truncated: entries.length > 200, stats });
  }
  const write = operation.action === "write_file";
  if (write && folder.write !== true) throw new Error("This folder is read-only");
  if (write && insideGitInternals(folder.path, operation.path ?? "")) throw new Error(GIT_INTERNALS);
  let data;
  if (write) {
    if (typeof operation.content !== "string") throw new Error("Give file content to write");
    data = Buffer.from(operation.content, operation.encoding === "base64" ? "base64" : "utf8");
    if (data.length > LIMIT) throw new Error("Files are limited to 256 KiB per operation");
  }
  // Only a folder copy asks for missing parents (create_parents). A plain
  // write keeps the old behaviour: a missing parent is an ordinary error,
  // so an absent protected folder is never created and then written.
  if (write && operation.create_parents === true) await createParentsInside(folder.path, operation.path ?? "", grant.protectedPaths);
  const flags = (write ? operation.expected_sha256 ? constants.O_RDWR : constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL : constants.O_RDONLY) | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
  const file = await fs.open(target, flags, 0o600);
  let outside = "";
  try {
    if (write && operation.create_parents === true) {
      const resolved = await fs.realpath(target).catch(() => "");
      if (!resolved || !insideRoot(folder.path, resolved)) {
        if (!operation.expected_sha256) outside = resolved;
        throw new Error(LINK);
      }
    }
    const stat = await file.stat({ bigint: true });
    if (!stat.isFile() || stat.nlink !== 1n || stat.size > LIMIT) throw new Error("Only regular, single-link files up to 256 KiB can be shared");
    await sharedPath(folder, operation.path);
    const named = await fs.lstat(target, { bigint: true });
    if (named.ino !== stat.ino || named.dev !== stat.dev || named.isSymbolicLink()) throw new Error("The file changed while opening it; retry after inspecting the folder");
    // The descriptor, not the spelling, is what the rest of this call reads and
    // writes, so re-decide containment against its own identity and ancestry.
    if (protectedRoots.has(`${stat.dev}:${stat.ino}`)) throw new Error(PROTECTED);
    await assertOutsideProtected(protectedRoots, target);
    let current = Buffer.alloc(0);
    if (!write || operation.expected_sha256) {
      const buffer = Buffer.alloc(LIMIT + 1);
      let total = 0;
      while (total < buffer.length) {
        const { bytesRead } = await file.read(buffer, total, buffer.length - total, total);
        if (!bytesRead) break;
        total += bytesRead;
      }
      if (total > LIMIT) throw new Error("File grew beyond the 256 KiB limit");
      current = buffer.subarray(0, total);
    }
    if (write) {
      if (operation.expected_sha256 && hash(current) !== operation.expected_sha256) throw new Error("File changed. Read it again before overwriting it.");
      signal.throwIfAborted();
      for (let offset = 0; offset < data.length;) {
        signal.throwIfAborted();
        const { bytesWritten } = await file.write(data, offset, data.length - offset, offset);
        if (!bytesWritten) throw new Error("File write did not make progress; inspect before retrying");
        offset += bytesWritten;
      }
      await file.truncate(data.length); await file.sync();
      return text({ written: true, bytes: data.length, sha256: hash(data) });
    }
    signal.throwIfAborted();
    return text({ content: current.toString(operation.encoding === "base64" ? "base64" : "utf8"), encoding: operation.encoding ?? "utf8", bytes: current.length, sha256: hash(current) });
  } finally {
    await file.close();
    if (outside) await fs.unlink(outside).catch(() => {});
  }
}
