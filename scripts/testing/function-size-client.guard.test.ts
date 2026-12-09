// Client function-size ratchet (#1383).
//
// Fails when any non-test function in src/ exceeds MAX_LINES (babel AST
// loc span) unless it is on ALLOWED_OVERSIZED. Was a hard ceiling; the
// tree already exceeds it, so #5431 keeps it a named-debt ratchet like
// the server guard (new oversizers fail, listed leftovers do not).
//
// Pathspec note: `src/**` alone misses top-level files such as src/App.tsx
// on some git pathspec implementations, so list both `src/*` and `src/**`.
// The patterns go through execFileSync, never execSync: under cmd.exe
// (windows-latest) single quotes stay literal, git matched no file, and the
// listing came back empty (#6880).
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { hostTimeout } from "../../server/testing/host-timeout.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const require = createRequire(`${ROOT}/package.json`);
// Resolve via @babel/core so a pnpm version bump cannot break CI with a
// hardcoded .pnpm/@babel+parser@X path, and so a non-hoisted nested parser
// still loads (#5431).
const parser = require(require.resolve("@babel/parser", {
  paths: [dirname(require.resolve("@babel/core/package.json"))],
}));

const MAX_LINES = 400;
const FN_TYPES = new Set([
  "FunctionDeclaration",
  "FunctionExpression",
  "ArrowFunctionExpression",
  "ClassMethod",
  "ObjectMethod",
]);

// Existing oversizers at the #5431 babel fix. New names still fail.
const ALLOWED_OVERSIZED = new Set([
  "src/components/BrowserPanel.tsx::LiveBrowser",
  "src/components/ChatMarkdown.tsx::ChatMarkdownComponent",
  "src/components/ChatView.tsx-parts/MessagesListItem.tsx::MessagesListItem",
  "src/components/Composer.tsx-parts/useComposerCommands.ts::useComposerCommands",
  "src/components/Composer.tsx-parts/useComposerSend.ts::useComposerSend",
  "src/components/ModelMenu.tsx::ModelSearchList",
  "src/components/ModelPanel.tsx::ModelPanel",
  "src/components/PageViewer.tsx::PageSurface",
  "src/components/PluginsPanel.tsx-parts/PluginsPanelView.tsx::PluginsPanelView",
  "src/components/PluginsPanel.tsx-parts/usePluginsPanelActions.tsx::usePluginsPanelActions",
  "src/components/PluginsPanel.tsx-parts/usePluginsPanelState.ts::usePluginsPanelState",
  "src/components/RoutineCalendarPage.tsx-parts/EventEditorRoutineForm.tsx::EventEditorRoutineForm",
  "src/components/Sidebar.tsx::Sidebar",
  "src/components/bot-profile/BotProfilePage.tsx::BotProfilePage",
  "src/components/bot-settings/PermissionsSection.tsx::PermissionsSection",
  "src/components/memory-manager/MemoryNotesList.tsx::MemoryNotesList",
  "src/components/memory-manager/useMemoryManagerActions.ts::useMemoryManagerActions",
  "src/components/team-map/TeamMapOrgChart.tsx::TeamMapOrgChart",
]);

type Oversized = { lines: number; file: string; name: string; line: number };

function listSrcFiles(): string[] {
  const listed = execFileSync(
    "git",
    ["ls-files", "src/*.ts", "src/*.tsx", "src/**/*.ts", "src/**/*.tsx", "business/src/**/*.ts", "business/src/**/*.tsx"],
    { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 28 },
  )
    .split("\n")
    .map((f) => f.trim())
    .filter((f) => f && !/\.test\.|\.spec\.|\.d\.ts$/.test(f));
  return [...new Set(listed)].sort();
}

function functionName(node: { id?: { name?: string }; key?: { name?: string }; _nm?: string }): string {
  return node.id?.name || node.key?.name || node._nm || "(anon)";
}

function oversizedIn(file: string): Oversized[] {
  const source = readFileSync(`${ROOT}/${file}`, "utf8");
  let ast: { program: unknown };
  try {
    ast = parser.parse(source, {
      sourceType: "module",
      plugins: ["typescript", ...(file.endsWith("x") ? ["jsx"] : [])],
      errorRecovery: true,
    });
  } catch {
    return [];
  }
  const found: Oversized[] = [];
  const stack: Array<Record<string, unknown>> = [ast.program as Record<string, unknown>];
  while (stack.length) {
    const n = stack.pop();
    if (!n || typeof n.type !== "string") continue;
    if (FN_TYPES.has(n.type)) {
      const loc = n.loc as { start: { line: number }; end: { line: number } } | undefined;
      if (loc) {
        const lines = loc.end.line - loc.start.line + 1;
        if (lines > MAX_LINES) {
          found.push({
            lines,
            file,
            name: functionName(n as { id?: { name?: string }; key?: { name?: string }; _nm?: string }),
            line: loc.start.line,
          });
        }
      }
    }
    for (const key of Object.keys(n)) {
      if (key === "loc") continue;
      const v = n[key];
      if (Array.isArray(v)) {
        for (const child of v) {
          if (child && typeof (child as { type?: string }).type === "string") {
            if (n.type === "VariableDeclarator") {
              (child as { _nm?: string })._nm = (n.id as { name?: string } | undefined)?.name;
            }
            stack.push(child as Record<string, unknown>);
          }
        }
      } else if (v && typeof (v as { type?: string }).type === "string") {
        if (n.type === "VariableDeclarator" && key === "init") {
          (v as { _nm?: string })._nm = (n.id as { name?: string } | undefined)?.name;
        }
        if ((n.type === "ObjectProperty" || n.type === "ClassProperty") && key === "value") {
          (v as { _nm?: string })._nm = (n.key as { name?: string } | undefined)?.name;
        }
        if (n.type === "CallExpression") {
          (v as { _nm?: string })._nm = (n as { _nm?: string })._nm;
        }
        stack.push(v as Record<string, unknown>);
      }
    }
  }
  return found;
}

describe("src function size (#1383)", () => {
  it(
    `no non-test function in src/ exceeds ${MAX_LINES} lines`,
    { timeout: hostTimeout(120_000) },
    () => {
      const files = listSrcFiles();
      expect(files.some((f) => f === "src/App.tsx"), "guard must include top-level src/App.tsx").toBe(true);
      const oversized: Oversized[] = [];
      for (const file of files) oversized.push(...oversizedIn(file));
      const unexpected = oversized.filter((o) => !ALLOWED_OVERSIZED.has(`${o.file}::${o.name}`));
      unexpected.sort((a, b) => b.lines - a.lines);
      const report = unexpected
        .map((o) => `${o.lines}  ${o.file}:${o.line}  ${o.name}`)
        .join("\n");
      expect(unexpected, report || "none").toEqual([]);
    },
  );
});
