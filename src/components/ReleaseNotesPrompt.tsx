// Release notes opened from the sidebar announcement or on request.
// About > Release notes, the account menu and the command palette open the
// browser again through requestReleaseNotes, before or after the update.
import { useEffect, useMemo, useRef, useState, type Ref } from "react";
import { appVersion } from "@/lib/app-links";
import { bundledHighlightPages } from "@/lib/bundled-release-highlights";
import { useColorScheme } from "@/lib/color-scheme";
import { bundledNotesFor, bundledNotesSince, bundledReleaseCatalog, bundledVersions } from "@/lib/bundled-release-notes";
import { useDesktopCapabilities } from "@/components/DesktopCapabilities";
import { activeLocale, t } from "@/lib/i18n";
import {
  formatReleaseDate,
  RELEASE_NOTES_SEEN_KEY,
  readPreviousRelease,
  readSeenRelease,
  releaseNotesDate,
  releaseNotesPriorInstall,
  seenReleaseRecord,
  whatsNewDecision,
} from "@/lib/release-notes";
import { releaseNotesOpenMode, requestReleaseNotes, subscribeReleaseNotes, type ReleaseNotesMode } from "@/lib/release-notes-ui";
import { useStoreFields, useStoreDispatch, useStoreSelector } from "@/state/store-selector";

import { ReleaseNotesBody, ReleaseNotesMarkdown, ReleaseVersionHeading } from "./ReleaseNotesMarkdown";
import { ReleaseNotesPagesBody, ReleaseNotesPagesFooter, type WhatsNewPage } from "./ReleaseNotesPages";
import { DialogFrame, DialogLayer, PILL, PillSelect } from "./SettingsPrimitives";
import { cn } from "@/lib/cn";

function readSeen(): string | null {
  try {
    return readSeenRelease(localStorage.getItem(RELEASE_NOTES_SEEN_KEY));
  } catch {
    return null;
  }
}

function readPrevious(): string | null {
  try {
    return readPreviousRelease(localStorage.getItem(RELEASE_NOTES_SEEN_KEY));
  } catch {
    return null;
  }
}

function writeSeen(version: string, previous: string | null): void {
  try {
    localStorage.setItem(RELEASE_NOTES_SEEN_KEY, seenReleaseRecord(version, previous));
  } catch {
    // Private mode can refuse the write. This launch can still show the dialog.
  }
}

/** D-20261208-035: new versions are announced in the sidebar. */
export function useWhatsNewNotice() {
  const scheme = useColorScheme();
  const config = useStoreSelector((state) => state.config);
  const { capabilities, ready } = useDesktopCapabilities();
  const decided = useRef(false);
  const [due, setDue] = useState<{ version: string; previous: string | null } | null>(null);
  useEffect(() => {
    if (decided.current || !config || !ready) return;
    decided.current = true;
    const version = appVersion();
    const seen = readSeen();
    const decision = whatsNewDecision({
      version,
      dev: capabilities.host.packaged !== true,
      seenVersion: seen,
      previouslyInstalled: releaseNotesPriorInstall(config.onboarding),
    });
    if (decision.show) setDue({ version, previous: seen });
    else if (decision.seenVersion && decision.seenVersion !== seen) writeSeen(decision.seenVersion, seen);
  }, [config, ready, capabilities.host.packaged]);
  if (!due) return null;
  const pages = bundledHighlightPages(due.version, activeLocale(), undefined, undefined, scheme);
  const dismiss = () => { writeSeen(due.version, due.previous); setDue(null); };
  const first = pages[0];
  return {
    version: due.version,
    dismiss,
    // The card stays. Closing the pages returns focus to its button, as the
    // mockup keeps the opener. The seen record is written now so the next
    // launch stays quiet.
    open: () => {
      writeSeen(due.version, due.previous);
      requestReleaseNotes(releaseNotesOpenMode(pages.length));
    },
    summary: !first ? undefined : pages.length === 1
      ? t("releaseNotes.highlightSummaryOne", { title: first.title })
      : t("releaseNotes.highlightSummary", { count: pages.length, title: first.title }),
    thumb: first?.imageUrl ?? null,
  };
}

/** The paged What's new window. "All release notes" is the long notes, kept for the detail. */
export function WhatsNewPagesDialog({
  pages,
  version,
  date,
  onClose,
  onAllNotes,
  closeRef,
}: {
  pages: readonly WhatsNewPage[];
  version: string;
  date?: string | null;
  onClose: () => void;
  onAllNotes: () => void;
  closeRef?: Ref<HTMLButtonElement>;
}) {
  const [index, setIndex] = useState(0);
  const ownClose = useRef<HTMLButtonElement>(null);
  const buttonRef = closeRef ?? ownClose;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const node = typeof buttonRef === "function" ? null : buttonRef.current;
    node?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      onCloseRef.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      if (opener?.isConnected && opener !== document.body) opener.focus({ preventScroll: true });
    };
  }, [buttonRef]);
  const language = activeLocale();
  const when = formatReleaseDate(date, language);
  const versionLine = t("releaseNotes.versionHeading", { version });
  return (
    <DialogLayer className="z-[70]" onBackdropMouseDown={onClose}>
      <DialogFrame
        titleId="whats-new-pages-title"
        title={t("releaseNotes.whatsNewTitle")}
        width="lg"
        closeLabel={t("releaseNotes.close")}
        onClose={onClose}
        closeRef={buttonRef}
        frameProps={{ "data-whats-new-pages": "open" }}
        toolbar={(
          <div className="text-[13px] leading-[18px] text-ink-secondary">
            <span>{when ? `${versionLine} · ${when}` : versionLine}</span>
            <span aria-hidden="true"> · </span>
            <button
              type="button"
              className="text-accent underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
              data-whats-new-all=""
              onClick={onAllNotes}
            >
              {t("releaseNotes.allNotes")}
            </button>
          </div>
        )}
        footer={<ReleaseNotesPagesFooter pages={pages} index={index} onIndex={setIndex} onDone={onClose} />}
      >
        <ReleaseNotesPagesBody pages={pages} index={index} />
      </DialogFrame>
    </DialogLayer>
  );
}

export function ReleaseNotesPrompt() {
  const state = useStoreFields("appSettingsOpen");
  const dispatch = useStoreDispatch();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<ReleaseNotesMode>("current");
  const [picked, setPicked] = useState(appVersion());
  const [since, setSince] = useState(false);
  const scheme = useColorScheme();
  const catalog = useMemo(() => bundledReleaseCatalog(), []);
  const running = appVersion();
  const languageNow = activeLocale();
  const highlightPages = useMemo(
    () => bundledHighlightPages(running, languageNow, catalog, undefined, scheme),
    [running, languageNow, catalog, scheme],
  );
  const openWith = (next: ReleaseNotesMode) => {
    setMode(next);
    setPicked(appVersion());
    setSince(false);
    setOpen(true);
    if (state.appSettingsOpen) dispatch({ type: "toggleAppSettings", open: false });
  };
  const openWithRef = useRef(openWith);
  openWithRef.current = openWith;
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => subscribeReleaseNotes((next) => openWithRef.current(next)), []);

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // The version menu's open list closes first (it handles its Escape
      // after this capture listener).
      if (event.target instanceof Element && event.target.closest('[role="listbox"]')) return;
      event.preventDefault();
      setOpen(false);
    };
    // Capture so this dialog, painted above the update prompt, takes Escape first.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, mode]);

  if (!open) return null;

  const version = running;
  const language = languageNow;
  if (mode === "highlights" && highlightPages.length > 0) {
    return (
      <WhatsNewPagesDialog
        pages={highlightPages}
        version={version}
        date={releaseNotesDate(catalog[version])}
        onClose={() => setOpen(false)}
        onAllNotes={() => setMode("browse")}
        closeRef={closeRef}
      />
    );
  }
  const browse = mode === "browse";
  const shown = browse ? picked : version;
  const notes = bundledNotesFor(shown, language, catalog);
  const safe = notes?.trim() ?? "";
  const versions = bundledVersions(catalog);
  // Always offer the running version, even when this build has no file for it.
  if (browse && !versions.includes(version)) versions.unshift(version);
  const previous = readPrevious();
  const sinceEntries = previous ? bundledNotesSince(previous, version, catalog) : [];
  // After an update that went over several releases (0.8.6 straight to
  // 0.8.9), "What's new" shows every version since the one installed before,
  // not the newest alone.
  const cumulative = !browse && sinceEntries.length > 1;
  const close = () => setOpen(false);

  // Drawn like Settings: title and close, version menu and "since my last
  // version" as pills, then the version's title and date and its sections
  // under grey headings. Centred window over the app (JC, 2026-11-02).
  return (
    <DialogLayer className="z-[70]" onBackdropMouseDown={close}>
      <DialogFrame
        titleId="release-notes-title"
        title={browse ? t("releaseNotes.browseTitle") : t("releaseNotes.whatsNewTitle")}
        width="xl"
        wide
        closeLabel={t("releaseNotes.close")}
        onClose={close}
        closeRef={closeRef}
        frameProps={{ "data-release-notes": mode === "highlights" ? "current" : mode }}
        toolbar={browse ? (
          // The menu sits at the right, as in Settings' rows, so its list
          // opens inside the window.
          <div className="flex w-full min-w-0 flex-wrap items-center justify-between gap-2">
            {sinceEntries.length > 0 ? (
              <button
                type="button"
                aria-pressed={since}
                onClick={() => setSince((on) => !on)}
                className={cn(PILL, since && "bg-selected")}
              >
                {t("releaseNotes.sinceLast", { version: previous ?? "" })}
              </button>
            ) : <span />}
            <PillSelect
              ariaLabel={t("releaseNotes.versionPicker")}
              value={picked}
              options={versions.map((entry) => ({
                value: entry,
                label: entry === version ? t("releaseNotes.currentTag", { version: entry }) : entry,
              }))}
              onChange={(next) => {
                setPicked(next);
                setSince(false);
              }}
            />
          </div>
        ) : undefined}
      >
        {(browse && since) || cumulative ? (
          <ReleaseNotesBody notes={sinceEntries} language={language} headings />
        ) : (
          <div className="flex flex-col gap-3">
            <ReleaseVersionHeading version={shown} date={releaseNotesDate(catalog[shown])} language={language} />
            {safe ? (
              <div>
                <ReleaseNotesMarkdown source={safe} />
              </div>
            ) : (
              <p className="px-1 text-[13px] leading-relaxed text-ink-secondary">
                {t("releaseNotes.whatsNewEmpty", { version: shown })}
              </p>
            )}
          </div>
        )}
      </DialogFrame>
    </DialogLayer>
  );
}
