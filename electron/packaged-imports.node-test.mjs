// Guard: every relative import reachable from the desktop entry points must
// exist on disk, be covered by electron-builder.yml `files:` (and not excluded),
// and never end in `.ts`. Catches the 0.8.177 start crash (#5557 import of
// ../shared/paired-workspace-access.ts, which is outside electron/**) and the
// #6455 start crash (electron/agent-sessions/ was also an extraResources source,
// and electron-builder leaves every extraResources source out of app.asar).
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const ELECTRON_DIR = join(ROOT, "electron");
const BUILDER_YML = join(ROOT, "electron-builder.yml");

/** Desktop process entry points that electron-builder ships and starts. */
const ENTRY_POINTS = [
  "electron/main.mjs",
  "electron/preload.cjs",
  "electron/artifact-window-preload.cjs",
  "electron/floating-bot-preload.cjs",
  "electron/retro-assistant-preload.cjs",
  "electron/machine-worker.mjs",
];

// Static and dynamic relative imports with a fixed string specifier.
const IMPORT_RE =
  /(?:(?:import|export)\s+(?:[^'"\n;]+?\s+from\s+)?|import\s*\(\s*|require\s*\(\s*)["'](\.[^"']+)["']/g;

const RESOLVE_SUFFIXES = ["", ".mjs", ".cjs", ".js", ".json", "/index.mjs", "/index.cjs", "/index.js"];

/** Turn an electron-builder glob (with ** / *) into a RegExp over posix paths. */
function globToRegExp(glob) {
  let pattern = "";
  for (let i = 0; i < glob.length; i += 1) {
    const ch = glob[i];
    if (ch === "*" && glob[i + 1] === "*") {
      if (glob[i + 2] === "/") {
        pattern += "(?:.*/)?";
        i += 2;
      } else {
        pattern += ".*";
        i += 1;
      }
    } else if (ch === "*") {
      pattern += "[^/]*";
    } else if (ch === "?") {
      pattern += "[^/]";
    } else if (".+^${}()|[]\\".includes(ch)) {
      pattern += `\\${ch}`;
    } else {
      pattern += ch;
    }
  }
  return new RegExp(`^${pattern}$`);
}

/** Parse `files:` from electron-builder.yml into include/exclude matchers. */
function loadFilesGlobs() {
  const doc = parseYaml(readFileSync(BUILDER_YML, "utf8"));
  const entries = Array.isArray(doc?.files) ? doc.files : [];
  const includes = [];
  const excludes = [];
  for (const entry of entries) {
    if (typeof entry !== "string") continue;
    if (entry.startsWith("!")) excludes.push(globToRegExp(entry.slice(1).replace(/\\/g, "/")));
    else includes.push(globToRegExp(entry.replace(/\\/g, "/")));
  }
  return { includes, excludes };
}

/** Whether a repo-relative path is shipped by the `files:` globs. */
function isPackaged(repoPath, { includes, excludes }) {
  const posix = repoPath.split(sep).join("/");
  if (!includes.some((re) => re.test(posix))) return false;
  if (excludes.some((re) => re.test(posix))) return false;
  return true;
}

/**
 * Every `extraResources` / `extraFiles` source, for all platforms.
 * electron-builder removes each of them from the app files (app-builder-lib
 * platformPackager: the extra matchers become the app copy's excludePatterns),
 * so a path listed there is absent from app.asar even when `files:` names it.
 */
function loadExtraSources() {
  const doc = parseYaml(readFileSync(BUILDER_YML, "utf8"));
  const sources = [];
  for (const scope of [doc, doc?.mac, doc?.win, doc?.linux]) {
    for (const key of ["extraResources", "extraFiles"]) {
      for (const entry of Array.isArray(scope?.[key]) ? scope[key] : []) {
        const from = (typeof entry === "string" ? entry : entry?.from)?.replace(/\\/g, "/").replace(/\/+$/, "");
        if (!from) continue;
        const filter = typeof entry === "string" || entry.filter == null ? [] : [entry.filter].flat();
        // A negated filter keeps nothing in app.asar: stay on the strict side.
        sources.push({ from, filter: filter.filter((glob) => !glob.startsWith("!")).map(globToRegExp) });
      }
    }
  }
  return sources;
}

/** The extra source that takes a repo-relative path out of app.asar, if any. */
function extraSourceOf(repoPath, sources) {
  const posix = repoPath.split(sep).join("/");
  return sources.find(({ from, filter }) => {
    if (posix === from) return true;
    if (!posix.startsWith(`${from}/`)) return false;
    const inside = posix.slice(from.length + 1);
    return filter.length === 0 || filter.some((re) => re.test(inside));
  })?.from;
}

/** Parse `asarUnpack:` from electron-builder.yml into matchers. */
function loadAsarUnpack() {
  const doc = parseYaml(readFileSync(BUILDER_YML, "utf8"));
  return [doc?.asarUnpack ?? []].flat().map((glob) => globToRegExp(String(glob)));
}

/** Resolve a relative specifier the way Node ESM does for this tree. */
function resolveImport(fromFile, specifier) {
  const base = resolve(dirname(join(ROOT, fromFile)), specifier);
  for (const suffix of RESOLVE_SUFFIXES) {
    const candidate = base + suffix;
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      return relative(ROOT, candidate).split(sep).join("/");
    }
  }
  return relative(ROOT, base).split(sep).join("/");
}

/** Walk relative imports from the entry points. Returns { files, imports }. */
function walkImports(entries = ENTRY_POINTS) {
  const queue = [...entries];
  const seen = new Set();
  const files = new Set();
  /** @type {{ from: string, specifier: string, resolved: string }[]} */
  const imports = [];

  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const abs = join(ROOT, file);
    if (!existsSync(abs) || !statSync(abs).isFile()) continue;
    files.add(file);
    let text;
    try {
      text = readFileSync(abs, "utf8");
    } catch {
      continue;
    }
    for (const match of text.matchAll(IMPORT_RE)) {
      const specifier = match[1];
      const resolved = resolveImport(file, specifier);
      imports.push({ from: file, specifier, resolved });
      if (!seen.has(resolved) && resolved.startsWith("electron/")) queue.push(resolved);
      else if (!seen.has(resolved)) queue.push(resolved);
    }
  }
  return { files, imports };
}

test("desktop entry points exist", () => {
  for (const entry of ENTRY_POINTS) {
    assert.ok(existsSync(join(ROOT, entry)), `missing entry point ${entry}`);
  }
});

test("every relative import from desktop entries exists, is packaged, and is not .ts", () => {
  const globs = loadFilesGlobs();
  assert.ok(globs.includes.length > 0, "electron-builder.yml files: has no include globs");

  const { imports } = walkImports();
  assert.ok(imports.length > 0, "expected at least one relative import from the entry points");

  const extraSources = loadExtraSources();
  const missing = [];
  const unpackaged = [];
  const extracted = [];
  const typescript = [];

  for (const { from, specifier, resolved } of imports) {
    if (specifier.endsWith(".ts") || resolved.endsWith(".ts")) {
      typescript.push(`${from} -> ${specifier}`);
    }
    const abs = join(ROOT, resolved);
    if (!existsSync(abs) || !statSync(abs).isFile()) {
      missing.push(`${from} -> ${specifier} (resolved ${resolved})`);
      continue;
    }
    if (!isPackaged(resolved, globs)) {
      unpackaged.push(`${from} -> ${specifier} (resolved ${resolved})`);
    }
    const extra = extraSourceOf(resolved, extraSources);
    if (extra) extracted.push(`${from} -> ${specifier} (resolved ${resolved}, extra source ${extra})`);
  }

  assert.equal(
    typescript.length,
    0,
    `runtime imports must not end in .ts (breaks the packaged app):\n  ${typescript.join("\n  ")}`,
  );
  assert.equal(
    missing.length,
    0,
    `relative imports resolve to missing files:\n  ${missing.join("\n  ")}`,
  );
  assert.equal(
    unpackaged.length,
    0,
    `relative imports resolve outside electron-builder.yml files: globs:\n  ${unpackaged.join("\n  ")}`,
  );
  assert.equal(
    extracted.length,
    0,
    `relative imports resolve to an extraResources/extraFiles source, which electron-builder leaves out of app.asar (use asarUnpack for a file that must also exist on disk):\n  ${extracted.join("\n  ")}`,
  );
});

// The coding session hooks run outside the app: an engine's hook starts
// hook-cli.mjs, and the Windows uninstaller starts uninstall-cli.mjs, both on
// the app's own executable as plain Node. They need real files on disk, so the
// folder is unpacked from app.asar, and it must hold everything those scripts
// import.
test("the coding session scripts are unpacked from app.asar with everything they import", () => {
  const unpack = loadAsarUnpack();
  const unpacked = (repoPath) => unpack.some((re) => re.test(repoPath));
  const globs = loadFilesGlobs();
  const extraSources = loadExtraSources();
  const dir = "electron/agent-sessions";
  const scripts = readdirSync(join(ROOT, dir)).filter((name) => name.endsWith(".mjs") && !name.includes(".test."))
    .map((name) => `${dir}/${name}`);
  assert.ok(scripts.includes(`${dir}/hook-cli.mjs`) && scripts.includes(`${dir}/uninstall-cli.mjs`));

  const { files } = walkImports(scripts);
  const problems = [...files].filter((file) => !unpacked(file) || !isPackaged(file, globs) || extraSourceOf(file, extraSources));
  assert.deepEqual(problems, [], "needed on disk beside the coding session scripts, but not unpacked from app.asar");

  // Both callers name the unpacked folder.
  const controller = readFileSync(join(ROOT, dir, "controller.mjs"), "utf8");
  assert.match(controller, /join\(process\.resourcesPath, "app\.asar\.unpacked", "electron", "agent-sessions", "hook-cli\.mjs"\)/);
  const installer = readFileSync(join(ROOT, "build", "installer.nsh"), "utf8");
  assert.match(installer, /\$INSTDIR\\resources\\app\.asar\.unpacked\\electron\\agent-sessions\\uninstall-cli\.mjs/);
});

test("electron/paired-workspace-access.mjs is the packaged copy (no shared/ .ts twin for runtime)", () => {
  assert.ok(existsSync(join(ELECTRON_DIR, "paired-workspace-access.mjs")));
  assert.equal(
    existsSync(join(ROOT, "shared", "paired-workspace-access.ts")),
    false,
    "shared/paired-workspace-access.ts must not remain: the desktop package does not ship shared/",
  );
});

// File existence alone missed a renamed stop export (#6833). Node links the
// whole graph before evaluating it. Stop at the native Electron boundary so
// this test never runs desktop startup or needs a display.
test("main links every named import before desktop startup", async () => {
  const { registerHooks } = await import("node:module");
  const boundary = "desktop link complete";
  const stub = `export let app, autoUpdater, BrowserWindow, Notification, Tray,
    WebContentsView, clipboard, desktopCapturer, dialog, globalShortcut, ipcMain,
    Menu, nativeImage, net, powerMonitor, powerSaveBlocker, safeStorage, screen,
    session, shell, systemPreferences, utilityProcess;
    throw new Error("${boundary}");`;
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (name === "electron") return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(stub) };
      return next(name, context);
    },
  });
  try {
    await assert.rejects(import("./main.mjs"), { message: boundary });
  } finally {
    hooks.deregister();
  }
});
