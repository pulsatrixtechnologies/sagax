import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { personalSecretRelative } from "./personal-secret-paths.mjs";
import { defaultDataDir } from "./legacy-names.mjs";
import { startsProgram } from "./starts-program.mjs";

export function revealDownloadWhenDone(item, reveal) {
  item.once("done", (_event, state) => {
    if (state === "completed") reveal(item.getSavePath());
  });
}

function normalizeSourcePath(rawPath) {
  if (typeof rawPath !== "string" || !rawPath.trim()) {
    throw new Error("A file path is required");
  }

  if (/^file:\/\//i.test(rawPath)) {
    try {
      return fileURLToPath(rawPath);
    } catch {
      throw new Error("That file path is invalid");
    }
  }

  if (!path.isAbsolute(rawPath)) throw new Error("That file path is invalid");
  return rawPath;
}

async function canonicalPath(target, fsp, message) {
  try {
    return await fsp.realpath(target);
  } catch {
    throw new Error(message);
  }
}

function assertInside(root, target) {
  if (target !== root && !target.startsWith(root + path.sep)) {
    throw new Error("Only files created by your bots can be saved");
  }
}

function assertRegularFile(stats) {
  if (!stats.isFile()) throw new Error("That path is not a file");
}

function isSameFile(left, right) {
  return left.dev === right.dev && left.ino === right.ino;
}

// Paths come from model-rendered markdown, so they are untrusted. Resolve the
// root and target before checking containment, then retain the target identity
// for the open step below.
async function resolveSource(rawPath, { home, fsp, platform }) {
  const target = normalizeSourcePath(rawPath);
  const root = await canonicalPath(
    defaultDataDir({ home, migrate: false }),
    fsp,
    "Only files created by your bots can be saved",
  );
  const filePath = await canonicalPath(target, fsp, "That file no longer exists");
  assertInside(root, filePath);

  const stats = await fsp.stat(filePath, { bigint: true });
  assertRegularFile(stats);
  if (platform === "win32") {
    const pathAfterStat = await canonicalPath(filePath, fsp, "That file no longer exists");
    assertInside(root, pathAfterStat);
  }
  return { filePath, stats };
}

// Kept as a narrow validation seam for callers and tests that only need the
// canonical path. The save flow uses withSavableFile so it cannot forget to
// close the stable source handle.
export async function resolveSavablePath(rawPath, { home, fsp = fs.promises, platform = process.platform } = {}) {
  return (await resolveSource(rawPath, { home, fsp, platform })).filePath;
}

async function openSavableFile(rawPath, { home, fsp, platform }) {
  const source = await resolveSource(rawPath, { home, fsp, platform });
  return openCheckedSource(source, fsp, platform);
}

async function openCheckedSource(source, fsp, platform) {
  const noFollow = platform === "win32" ? 0 : fs.constants.O_NOFOLLOW ?? 0;
  const handle = await fsp.open(source.filePath, fs.constants.O_RDONLY | noFollow);
  try {
    const openedStats = await handle.stat({ bigint: true });
    assertRegularFile(openedStats);
    if (!isSameFile(source.stats, openedStats)) {
      throw new Error("That file changed while it was being opened");
    }
    return { handle, filePath: source.filePath, stats: openedStats };
  } catch (error) {
    await handle.close();
    throw error;
  }
}

// The callback owns the save operation while this module owns the source
// handle. This keeps validation, stable copying, and cleanup at one seam.
export async function withSavableFile(
  rawPath,
  { home, fsp = fs.promises, platform = process.platform } = {},
  operation,
) {
  const { handle, filePath, stats } = await openSavableFile(rawPath, { home, fsp, platform });
  return withOpenSource({ handle, filePath, stats }, fsp, operation);
}

async function withOpenSource({ handle, filePath, stats }, fsp, operation) {
  try {
    return await operation({
      filePath,
      defaultName: path.basename(filePath),
      copyTo: async (destination) => {
        // Compare the open files before truncating, including hard-link aliases.
        const { O_WRONLY, O_CREAT, O_NONBLOCK } = fs.constants;
        const target = await fsp.open(destination, O_WRONLY | O_CREAT | O_NONBLOCK);
        try {
          const targetStats = await target.stat({ bigint: true });
          assertRegularFile(targetStats);
          if (isSameFile(stats, targetStats)) return;
          await target.truncate(0);
          await pipeline(
            handle.createReadStream({ autoClose: false, start: 0 }),
            target.createWriteStream(),
          );
        } finally {
          await target.close();
        }
      },
    });
  } finally {
    await handle.close();
  }
}

// A bot can link a file outside its conversation's workspace, which the server
// refuses to serve. The person may still ask the file manager to point at it.
// The path comes from model-written markdown, so it is untrusted: only an
// absolute local path that exists reaches `reveal`, and nothing here opens,
// reads or runs it. Network shares and URLs are refused; merely looking up a
// share can hand this computer's sign-in to whoever runs that server.
// A bot says "~/Desktop/x.html": expand the tilde against this user's home so
// the chat link opens the same file the bot wrote. Anything not absolute after
// that (a URL, a UNC share, a relative name) is refused.
function localTarget(rawPath, pathApi, home) {
  const local = (value) => !/^[\\/]{2}/.test(value) && pathApi.isAbsolute(value);
  if (typeof rawPath !== "string" || rawPath.includes("\0") || /^[a-z][a-z\d+.-]+:/i.test(rawPath)) return null;
  let value = rawPath;
  if (home && (value === "~" || value.startsWith("~/") || value.startsWith("~\\"))) value = pathApi.join(home, value.slice(1));
  if (!local(value)) return null;
  const target = pathApi.normalize(value);
  return local(target) ? target : null;
}

// A cited path can be outside the bot data directory. Only the native
// chooser can supply the destination. No bytes or resolved paths go to chat.
export async function citedFileCopy(rawPath, { home, choose }) {
  const target = localTarget(rawPath, path, home);
  if (!target) return "missing";
  const fsp = fs.promises;
  let opened = false;
  try {
    const [filePath, root] = await Promise.all([fsp.realpath(target), fsp.realpath(home)]);
    const relative = path.relative(root, filePath);
    const parts = filePath.split(path.sep);
    if (personalSecretRelative(relative) || parts.some((part, index) =>
      part.startsWith(".") && !(part === ".sagax" && ["workspaces", "task-workspaces", "parallel-worktrees"].includes(parts[index + 1]))
    )) return "missing";
    if (/^\/(proc|dev|sys)\//.test(filePath) || /^(?:credentials?|secrets?|tokens?|id_(?:rsa|ed25519|ecdsa|dsa))(?:\.|$)|\.(?:pem|key|p8|p12|pfx|kdbx|keychain)$/i.test(path.basename(filePath))) return "missing";
    const stats = await fsp.lstat(filePath, { bigint: true });
    if (!stats.isFile()) return "missing";
    if (!choose) return "available";
    const source = await openCheckedSource({ filePath, stats }, fsp, process.platform);
    opened = true;
    return await withOpenSource(source, fsp, async ({ copyTo }) => {
      const destination = await choose(filePath);
      if (!destination) return "cancelled";
      await copyTo(destination);
      return "saved";
    });
  } catch (error) {
    return !opened && error.code === "ENOENT" ? "missing" : "failed";
  }
}

const PACKAGE_DIRECTORY = /\.(app|bundle|framework|plugin|kext|xpc|appex|prefPane|saver|rtfd|pages|numbers|key|xcodeproj|xcworkspace)[\\/]*$/i;

export async function revealInFolder(rawPath, { reveal, openDirectory, fsp = fs.promises, pathApi = path, home, platform = process.platform }) {
  const target = localTarget(rawPath, pathApi, home);
  if (!target) return "invalid";
  let stats;
  try {
    stats = await fsp.stat(target);
  } catch {
    return "missing";
  }
  if (!stats.isFile() && !stats.isDirectory()) return "invalid";
  // A package (an .app, a bundle) is a directory to the disk and one item to
  // the Finder: opening it would launch the app, so it is shown in its parent
  // like a file, and so is a link that leads to one.
  if (stats.isDirectory() && openDirectory && !PACKAGE_DIRECTORY.test(target)
    && !await startsProgram(target, stats, { fsp, pathApi, platform }).catch(() => true)) {
    const error = await openDirectory(target);
    return error ? "failed" : "shown";
  }
  reveal(target);
  return "shown";
}

// Click on a file name in a bot message: open it with the default app.
// `open` is shell.openPath, which resolves to "" on success or an error text,
// and which starts whatever it is given: a program, a script or a shortcut
// (starts-program.mjs) is shown in its folder instead ("program"), unless the
// person chose to open them from here (`programs`).
export async function openLocalFile(rawPath, { open, reveal, programs = false, fsp = fs.promises, pathApi = path, home, platform = process.platform }) {
  const target = localTarget(rawPath, pathApi, home);
  if (!target) return "invalid";
  let stats;
  try {
    stats = await fsp.stat(target);
  } catch {
    return "missing";
  }
  if (!stats.isFile() && !stats.isDirectory()) return "invalid";
  if (!programs && await startsProgram(target, stats, { fsp, pathApi, platform }).catch(() => true)) {
    reveal?.(target);
    return "program";
  }
  const error = await open(target);
  return error ? "failed" : "opened";
}

// Which of these paths are files on this computer, for the chat to decide
// whether a file name becomes a link. Returns the expanded absolute path for
// each one that exists, null otherwise. Bounded so a message cannot stat
// thousands of paths.
export async function localFilesExist(rawPaths, { fsp = fs.promises, pathApi = path, home } = {}) {
  if (!Array.isArray(rawPaths)) return [];
  return Promise.all(rawPaths.slice(0, 200).map(async (rawPath) => {
    const target = localTarget(rawPath, pathApi, home);
    if (!target) return null;
    try {
      const stats = await fsp.stat(target);
      return stats.isFile() || stats.isDirectory() ? target : null;
    } catch {
      return null;
    }
  }));
}

// The name the save dialog opens on: "report.docx", or "report (2).docx" when
// that already exists, so accepting the default never quietly replaces an
// earlier download. Only a suggestion — the user can type over it, and the
// dialog's own overwrite confirmation covers the final choice. Bounded so a
// directory full of collisions cannot spin forever.
export async function defaultSaveName(dir, sourcePath, { fsp = fs.promises } = {}) {
  const ext = path.extname(sourcePath);
  const stem = path.basename(sourcePath, ext);
  for (let n = 1; n < 1000; n += 1) {
    const candidate = path.join(dir, n === 1 ? `${stem}${ext}` : `${stem} (${n})${ext}`);
    try {
      await fsp.access(candidate);
    } catch {
      return candidate;
    }
  }
  return path.join(dir, `${stem}${ext}`);
}

export function collisionFreeDownloadPath(dir, sourcePath, { existsSync = fs.existsSync } = {}) {
  const fileName = path.basename(sourcePath);
  const ext = path.extname(fileName);
  const stem = path.basename(fileName, ext);
  for (let n = 0; ; n += 1) {
    const candidate = path.join(dir, n === 0 ? fileName : `${stem} (${n})${ext}`);
    if (!existsSync(candidate)) return candidate;
  }
}

/** Write a file only its owner can read (a report the person saves): never
 * through a symbolic link on POSIX. */
export function writePrivateFile(filePath, text, { platform = process.platform } = {}) {
  if (platform === "win32") {
    fs.writeFileSync(filePath, text, { mode: 0o600 });
    return;
  }
  const flags = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | fs.constants.O_NOFOLLOW;
  const handle = fs.openSync(filePath, flags, 0o600);
  try {
    fs.fchmodSync(handle, 0o600);
    fs.writeFileSync(handle, text, "utf8");
  } finally {
    fs.closeSync(handle);
  }
}

export function registerChatFileIpc({
  ipcMain, desktopUiOnly, localOnly, BrowserWindow, dialog, app, shell, home, isRemote, opensPrograms = () => false,
}) {
  ipcMain.handle("desktop:cited-copy", desktopUiOnly("desktop:cited-copy", async (event, rawPath, save) => {
    if (isRemote()) return "failed";
    return citedFileCopy(rawPath, {
      home,
      choose: save === true ? async (source) => {
        const parent = BrowserWindow.fromWebContents(event.sender);
        const choice = await dialog.showSaveDialog(parent ?? undefined, {
          title: source,
          message: source,
          defaultPath: await defaultSaveName(app.getPath("downloads"), source),
          properties: ["createDirectory", "showOverwriteConfirmation"],
        });
        return choice.canceled ? null : choice.filePath;
      } : undefined,
    });
  }));

  // A file name in a bot message, clicked: open it with this computer's default
  // app. Only the local page can open a file.
  ipcMain.handle("desktop:open-file", localOnly("desktop:open-file", async (_event, rawPath) => {
    if (isRemote()) throw new Error("That file is on the computer this app is connected to");
    return openLocalFile(rawPath, {
      open: (target) => shell.openPath(target),
      reveal: (target) => shell.showItemInFolder(target),
      programs: opensPrograms(),
      home,
    });
  }));

  // Which file names a bot message mentions exist on this computer, so the chat
  // links only real files.
  ipcMain.handle("desktop:files-exist", localOnly("desktop:files-exist", async (_event, rawPaths) => {
    if (isRemote()) return [];
    return localFilesExist(rawPaths, { home });
  }));
}
