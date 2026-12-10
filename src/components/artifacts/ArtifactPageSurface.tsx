import { useEffect, useState, type ReactNode } from "react";
import { AppWindow, Columns2, Ellipsis, History, LoaderCircle, Pin, PinOff, RefreshCw } from "lucide-react";

import { openArtifact } from "@/lib/artifact-events";
import { fetchArtifactVersions, refreshArtifact, restoreArtifactVersion, setArtifactFlags, useArtifact, useArtifactWatch } from "@/lib/artifacts";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { EmbeddedLibraryPage } from "../EmbeddedLibraryPage";
import { PAGE_ROUND_BUTTON } from "../PageHeader";
import { MenuItem, PopoverMenu } from "../bot-settings/FilesSection";
import { ArtifactFrame, openArtifactFullscreen } from "./ArtifactFrame";
import { ArtifactStatusLine } from "./ArtifactsSection";
import { openArtifactInOwnWindow } from "./artifact-windows";

export function ArtifactPageSurface({ botId, artifactId, title, onClose, footer, scrollEndInset }: {
  botId: string;
  artifactId: string;
  title: string;
  onClose(): void;
  footer?: ReactNode;
  scrollEndInset?: number;
}) {
  const { artifact, error, gone, reload } = useArtifact(botId, artifactId);
  useArtifactWatch(artifactId);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [versions, setVersions] = useState<number[]>([]);
  const [showVersions, setShowVersions] = useState(false);
  const shownTitle = artifact?.title ?? title;
  const rev = artifact?.rev;

  useEffect(() => {
    if (rev === undefined) return;
    let active = true;
    void fetchArtifactVersions(botId, artifactId).then((result) => {
      if (active) setVersions(result);
    }).catch(() => {
      if (active) setActionError(t("artifacts.error"));
    });
    return () => { active = false; };
  }, [artifactId, botId, rev]);

  const run = async (action: () => Promise<unknown>, errorLabel: LocaleKey = "artifacts.error") => {
    setBusy(true);
    setActionError("");
    try {
      await action();
      reload();
    } catch {
      setActionError(t(errorLabel));
    } finally {
      setBusy(false);
    }
  };

  const artifactButton = artifact && !gone ? (
    <>
      <button type="button" data-page-pin-bar="" className={cn(PAGE_ROUND_BUTTON, "window-no-drag")}
        aria-label={t(artifact.favorite ? "botPanel.library.unpin" : "botPanel.library.pin")}
        title={t(artifact.favorite ? "botPanel.library.unpin" : "botPanel.library.pin")}
        aria-pressed={artifact.favorite} disabled={busy}
        onClick={() => void run(() => setArtifactFlags(botId, artifactId, { favorite: !artifact.favorite }))}>
        {artifact.favorite ? <PinOff size={17} /> : <Pin size={17} />}
      </button>
      <PopoverMenu label={t("pages.more")} menuLabel={t("pages.more")} icon={<Ellipsis size={17} />}
        buttonClass={cn(PAGE_ROUND_BUTTON, "window-no-drag")} data-page-more="">
        {(close) => (
          <>
            <MenuItem icon={<History size={14} />} label={t("pages.versions", { count: String(versions.length || 1) })} disabled={versions.length === 0} onClick={() => {
              close();
              setShowVersions((open) => !open);
            }} />
            {artifact.source && <MenuItem icon={<RefreshCw size={14} />} label={t("artifacts.refreshNow")} disabled={busy}
              onClick={() => { close(); void run(() => refreshArtifact(botId, artifactId)); }} />}
            <MenuItem icon={<Columns2 size={14} />} label={t("artifacts.openBeside")} onClick={() => {
              close();
              // Return to the originating conversation before opening the dock.
              onClose();
              openArtifact({ botId, artifactId, title: shownTitle });
            }} />
            <MenuItem icon={<AppWindow size={14} />} label={t("artifacts.openWindow")} onClick={() => {
              close();
              void openArtifactInOwnWindow({
                id: artifactId, botId, title: shownTitle,
                ...(artifact.bounds ? { bounds: artifact.bounds } : {}),
              }).then((opened) => { if (opened) onClose(); });
            }} />
          </>
        )}
      </PopoverMenu>
    </>
  ) : null;

  return (
    <EmbeddedLibraryPage title={shownTitle} onClose={onClose} footer={footer} actions={artifactButton} className="[container-type:size]" endInset={scrollEndInset}
      loading={!artifact || gone} onEnlarge={artifact && !gone ? () => openArtifactFullscreen(artifact) : undefined}>
      {artifact && !gone ? (
        <>
          <div className="shrink-0 px-3 pb-2 pt-2">
            <ArtifactStatusLine artifact={{ ...artifact, ...(artifact.data ? { dataAt: artifact.data.at } : {}) }} />
            {actionError && <p role="alert" className="text-[12px] text-danger">{actionError}</p>}
            {showVersions && (
              <ul className="flex max-h-36 flex-wrap gap-2 overflow-auto pt-2">
                {versions.map((version) => (
                  <li key={version}>
                    <button type="button" className="ui-button" title={version === rev ? undefined : t("botPanel.history.restoreVersion")}
                      aria-label={version === rev ? undefined : `${t("botPanel.history.restoreVersion")} (${t("artifacts.chatCard.version", { n: String(version) })})`} disabled={busy || version === rev}
                      onClick={() => void run(() => restoreArtifactVersion(botId, artifactId, version), "artifacts.chatCard.restoreFailed")}>
                      {t("artifacts.chatCard.version", { n: String(version) })}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="relative flex min-h-0 flex-1 px-3 pb-3">
            <ArtifactFrame artifact={artifact} fill bare className="overflow-hidden rounded-lg border border-hairline/40" />
          </div>
        </>
      ) : error || gone ? (
        <p role="alert" className="p-3 text-[12.5px] text-danger">{t("artifacts.error")}</p>
      ) : (
        <span role="status" className="flex items-center gap-2 p-3 text-[12.5px] text-ink-secondary">
          <LoaderCircle size={15} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> {t("artifacts.loading")}
        </span>
      )}
    </EmbeddedLibraryPage>
  );
}
