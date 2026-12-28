import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Lot 8 / docs/design/ux-reference-grokbot-cursor.md principle 5:
// the only allowed window for a decision is ConfirmDialog. Settings, viewers,
// barriers, the palette, shortcut help, floating windows and menus stay.
// New DialogFrame / useModalDialog / window.confirm usages must be listed
// here on purpose, never slipped in.

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Production files that may still import DialogFrame (definition + exceptions
 * and surfaces owned by later lots that have not emptied the frame yet). */
const DIALOG_FRAME_ALLOW = new Set([
  "components/plugins/CopyAppAccess.tsx", // App access picker, option A selected in #9785 for #9786
  "components/SettingsPrimitives.tsx", // definition + Settings chrome
  "components/TermsGate.tsx", // barrier (GARDER)
  "components/ReleaseNotesPrompt.tsx", // What's new / Release notes window (AB exception)
  "components/UpdateBanner.tsx", // Update ready window; errors stay on the card
  "components/remote-session/RemoteFileBrowser.tsx", // remote file catalog window (file-preview family)
  "components/bot-settings/CodeBranchList.tsx", // branch forms; empty with later bot-panel work
  "components/settings/BotModelsSettings.tsx", // BulkModelChoice picker until a popover lands
  "components/BulkEditBotsDialog.tsx", // bulk Edit bots window (restored)
  "components/TeamBotFromThreadDialog.tsx", // team bot from thread window (restored)
  "components/OrgImportDialog.tsx", // org import window (restored)
  "components/memory-manager/MemoryImportDialog.tsx", // Memory > Import window (3733220d4, 2026-11-03)
  "components/remote-session/AddComputerDialog.tsx", // Add computer modal (#2723, enrolled hosts as device rows)
  "components/remote-session/RemoteSessionLogs.tsx", // a session's audit log in a centred modal (Remote sessions page, 2026-11-17)
  "components/remote-session/HostSharingControls.tsx", // per-host sharing window (#3134)
  "components/settings/VaultDialog.tsx", // the Vault's item, import and export windows (#4094)
  "components/PageManageDialog.tsx", // a page's Manage window on the published pages page (owner, M-20261206-024)
  "components/record-window/RecordSheet.tsx", // a record window's note sheet, inside that window, never over the app (owner, M-20261129-033, #5759)
  "components/projects/NewProjectDialog.tsx", // the project new/edit/place window (D-20261216-055, #8367)
  "components/PlacesSidebar.tsx", // the rail's floating library window when the sidebar collapses to icons (#9155)
]);

/** Production files that may call useModalDialog. */
const USE_MODAL_DIALOG_ALLOW = new Set([
  "components/ConversationApproval.tsx", // focus and Escape for the conversation approval detail sheet (D-20261221-158, #9890)
  "components/plugins/CopyAppAccess.tsx", // App access picker, option A selected in #9785 for #9786
  "hooks/use-modal-dialog.ts", // definition
  "components/remote-session/RemoteFileBrowser.tsx", // remote file catalog window
  "components/RoutineCalendarPage.tsx", // EventEditor window path until panel-only
  "components/RoutineCalendarPage.tsx-parts/useEventEditorBody.ts", // the same EventEditor, split out
  "components/remote-session/AddComputerDialog.tsx", // Add computer modal (#2723)
  "components/remote-session/RemoteSessionLogs.tsx", // a session's audit log in a centred modal (Remote sessions page, 2026-11-17)
  "components/remote-session/HostSharingControls.tsx", // per-host sharing window (#3134)
  "components/settings/VaultDialog.tsx", // the Vault's item, import and export windows (#4094)
  "components/bot-profile/BotPageModal.tsx", // the bot page's modals, as the reference app (owner, #4470)
  "components/PageManageDialog.tsx", // a page's Manage window on the published pages page (owner, M-20261206-024)
  "components/routines/ScopedRoutinePanel.tsx", // the docked routine panel, Escape as the bot panel: a panel, no decision in it (#6839)
  "components/projects/NewProjectDialog.tsx", // the project window's Escape and focus, through the shared helper (D-20261216-055, #8367)
  "components/PlacesSidebar.tsx", // the rail's floating library window's Escape and focus, through the shared helper (#9155)
  "components/CommandPalette.tsx", // the split search keeps Tab inside and closes on Escape, through the shared helper (#10096)
]);

/** Files that may mention window.confirm only in comments (or this guard). */
const WINDOW_CONFIRM_ALLOW = new Set([
  "components/ConfirmDialog.tsx", // documents the replacement
  "lib/modal-usage.guard.test.ts",
]);

const WINDOW_CONFIRM = /\bwindow\s*\.\s*confirm\b|\bogb\s*\?\.\s*confirm\b|\bogb\s*\.\s*confirm\b/;
const DIALOG_FRAME_IMPORT = /\bDialogFrame\b/;
const USE_MODAL = /\buseModalDialog\b/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "gallery" || entry.name === "node_modules") return [];
      return sourceFiles(path);
    }
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

function rel(path: string): string {
  return relative(SRC, path).split("\\").join("/");
}

describe("modal usage guard (lot 8)", () => {
  const files = sourceFiles(SRC).map((path) => ({ name: rel(path), text: readFileSync(path, "utf8") }));

  it("bans window.confirm and ogb.confirm outside the documented helpers", () => {
    const hits = files
      .filter((file) => !WINDOW_CONFIRM_ALLOW.has(file.name))
      .filter((file) => WINDOW_CONFIRM.test(file.text))
      // Ignore pure comments that only name the ban.
      .filter((file) => {
        const withoutComments = file.text
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .replace(/(^|[^:])\/\/.*$/gm, "$1");
        return WINDOW_CONFIRM.test(withoutComments);
      })
      .map((file) => file.name);
    expect(hits).toEqual([]);
  });

  it("limits DialogFrame to the allowlist", () => {
    const hits = files
      .filter((file) => DIALOG_FRAME_IMPORT.test(file.text))
      .map((file) => file.name)
      .filter((name) => !DIALOG_FRAME_ALLOW.has(name));
    expect(hits).toEqual([]);
  });

  it("limits useModalDialog to the allowlist", () => {
    const hits = files
      .filter((file) => USE_MODAL.test(file.text))
      .map((file) => file.name)
      .filter((name) => !USE_MODAL_DIALOG_ALLOW.has(name));
    expect(hits).toEqual([]);
  });

  it("keeps ConfirmDialog as an alertdialog", () => {
    const confirm = files.find((file) => file.name === "components/ConfirmDialog.tsx");
    expect(confirm?.text).toMatch(/role="alertdialog"/);
  });
});
