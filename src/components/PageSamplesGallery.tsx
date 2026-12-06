// The samples of the published apps gallery (#6381, #6419): one card per
// sample, with a live thumbnail (the sample itself, drawn through the same
// preview wrapper and sandboxed frame as a version of the person's own
// page), the "Sample" mark, Open and Use as a start. Open shows the sample
// full size without copying anything; Use as a start writes one copy into
// the person's own pages as a draft, which they edit and publish like any
// page. Nothing is published from here.
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Loader2 } from "lucide-react";

import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { api } from "@/state/store";
import type { PageAppSampleCard } from "@/lib/page-app-samples";
import { capabilityLine } from "@/lib/page-capabilities-line";
import { encodeSkinTokens } from "@/lib/page-theme";
import type { PublishedPageSummary } from "../../shared/published-pages";
import { pageErrorText, previewSrc } from "./page-controls";
import { PageFrame } from "./PageViewer";
import { DialogFrame, DialogLayer, PILL, SettingsGroup, SettingsTextRow } from "./SettingsPrimitives";
import { useWidgetTheme } from "./WidgetFrame";

/** The catalog keys of each sample's card. A sample the catalog does not
 * know reads in the words it ships with. */
const WORDS: Record<string, { title: LocaleKey; summary: LocaleKey }> = {
  "sample-service-desk": { title: "pages.sample.serviceDesk.title", summary: "pages.sample.serviceDesk.summary" },
  "sample-accounting": { title: "pages.sample.accounting.title", summary: "pages.sample.accounting.summary" },
  "sample-law-25": { title: "pages.sample.law25.title", summary: "pages.sample.law25.summary" },
  "sample-people": { title: "pages.sample.people.title", summary: "pages.sample.people.summary" },
  "sample-devices": { title: "pages.sample.devices.title", summary: "pages.sample.devices.summary" },
};

/** A sample's card in the reader's language. Pure. */
export function sampleWords(sample: Pick<PageAppSampleCard, "id" | "title" | "summary">): { title: string; summary: string } {
  const keys = WORDS[sample.id];
  return keys ? { title: t(keys.title), summary: t(keys.summary) } : { title: sample.title, summary: sample.summary };
}

/** One sample, full size, over the app: the same preview frame, live. */
function SampleWindow({ sample, src, theme, busy, onStart, onClose }: {
  sample: PageAppSampleCard;
  src: string;
  theme: "light" | "dark";
  busy: boolean;
  onStart(): void;
  onClose(): void;
}) {
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const words = sampleWords(sample);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <DialogLayer onBackdropMouseDown={onClose}>
      <DialogFrame
        titleId={titleId}
        title={words.title}
        subtitle={t("pages.apps.sampleData")}
        closeLabel={t("pages.apps.closeSample")}
        onClose={onClose}
        closeRef={closeRef}
        frameProps={{ "data-page-sample-window": sample.id }}
        className="h-[calc(100dvh-48px)] max-w-[1400px]"
        footerDivider
        footer={(
          <button type="button" data-page-sample-start disabled={busy} onClick={onStart} className={PILL}>
            {busy ? <Loader2 size={12} className="animate-spin" /> : t("pages.apps.useAsStart")}
          </button>
        )}
      >
        <PageFrame src={src} title={words.title} theme={theme} className="min-h-0 w-full flex-1 rounded-lg border border-hairline/40" />
      </DialogFrame>
    </DialogLayer>
  );
}

/** The samples group of the pages screen. */
export function SamplesGroup({ onCopied }: { onCopied(page: PublishedPageSummary): void }) {
  const [samples, setSamples] = useState<PageAppSampleCard[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [copies, setCopies] = useState<Record<string, number>>({});
  const [open, setOpen] = useState<string | null>(null);
  const hostRef = useRef<HTMLUListElement>(null);
  const look = useWidgetTheme(hostRef);
  const theme = look.scheme;
  const skin = useMemo(() => encodeSkinTokens(look.tokens), [look]);
  useEffect(() => {
    let live = true;
    api<{ samples: PageAppSampleCard[] }>("/api/pages/samples")
      .then((answer) => { if (live) setSamples(answer.samples); })
      .catch((cause) => { if (live) { setSamples([]); setError(pageErrorText(cause)); } });
    return () => { live = false; };
  }, []);
  const start = async (sample: PageAppSampleCard) => {
    setBusy(sample.id);
    setError("");
    setDone("");
    try {
      const answer = await api<{ page: PublishedPageSummary }>(`/api/pages/samples/${encodeURIComponent(sample.id)}/copy`, { method: "POST", body: "{}" });
      setCopies((current) => ({ ...current, [sample.id]: (current[sample.id] ?? 0) + 1 }));
      setDone(t("pages.apps.copied"));
      setOpen(null);
      onCopied(answer.page);
    } catch (cause) {
      setError(pageErrorText(cause));
    } finally {
      setBusy(null);
    }
  };
  const srcOf = (sample: PageAppSampleCard) => previewSrc(sample.previewPath ?? "", { bare: true, theme, skin });
  const opened = samples?.find((sample) => sample.id === open) ?? null;
  const openedSrc = opened ? srcOf(opened) : null;
  return (
    <SettingsGroup title={t("pages.apps.samples")} groupId="pages.apps.samples">
      <SettingsTextRow>{t("pages.apps.samplesHint")}</SettingsTextRow>
      {samples === null && <div className="px-3.5 py-2.5"><Loader2 size={14} className="animate-spin text-ink-secondary" /></div>}
      {samples?.length === 0 && !error && <SettingsTextRow>{t("pages.apps.samplesNone")}</SettingsTextRow>}
      <ul ref={hostRef} data-page-samples className={samples && samples.length > 0 ? "grid grid-cols-1 gap-3 px-3.5 pb-3.5 pt-1 sm:grid-cols-2" : "hidden"}>
        {(samples ?? []).map((sample) => {
          const caps = capabilityLine(sample.capabilities);
          const count = copies[sample.id] ?? 0;
          const src = srcOf(sample);
          const words = sampleWords(sample);
          return (
            <li key={sample.id} data-page-sample={sample.id} className="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-hairline/50 bg-card shadow-sm transition-shadow hover:shadow-md">
              <div data-page-thumb aria-hidden="true" className="relative aspect-[16/10] overflow-hidden bg-app">
                {src ? (
                  <PageFrame src={src} theme={theme} thumbnail className="pointer-events-none absolute left-0 top-0 h-[400%] w-[400%] origin-top-left scale-[0.25]" />
                ) : (
                  <div data-page-thumb-unavailable className="flex h-full items-center justify-center text-[12px] text-ink-tertiary">{t("pages.previewUnavailableShort")}</div>
                )}
                <span data-page-sample-mark className="absolute bottom-2.5 left-2.5 rounded-full border border-hairline/60 bg-card/90 px-2 py-0.5 text-[11px] font-medium text-ink-secondary backdrop-blur">{t("pages.apps.sample")}</span>
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-1.5 px-3 pb-3 pt-2.5">
                <span className="truncate text-[13.5px] font-medium text-ink">{words.title}</span>
                <p className="line-clamp-3 text-[12px] leading-[17px] text-ink-secondary">{words.summary}</p>
                <p className="text-[11.5px] text-ink-tertiary">{t("pages.apps.sampleData")}</p>
                {caps && <p data-page-sample-caps className="text-[11.5px] text-ink-tertiary">{caps}</p>}
                {count > 0 && <p className="text-[11.5px] text-ink-tertiary">{t("pages.apps.copies", { count: String(count) })}</p>}
                <div className="mt-auto flex flex-wrap items-center gap-2 pt-1.5">
                  <button type="button" data-page-sample-open disabled={!src} onClick={() => setOpen(sample.id)} aria-label={t("pages.apps.openSample", { title: words.title })} className={PILL}>
                    {t("pages.apps.open")}
                  </button>
                  <button type="button" data-page-sample-copy disabled={busy !== null} onClick={() => void start(sample)} aria-label={t("pages.apps.useAsStartOf", { title: words.title })} className={PILL}>
                    {busy === sample.id ? <Loader2 size={12} className="animate-spin" /> : t("pages.apps.useAsStart")}
                  </button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      {done && <SettingsTextRow tone="success" live>{done}</SettingsTextRow>}
      {error && <SettingsTextRow tone="danger">{error}</SettingsTextRow>}
      {opened && openedSrc && (
        <SampleWindow sample={opened} src={openedSrc} theme={theme} busy={busy === opened.id} onStart={() => void start(opened)} onClose={() => setOpen(null)} />
      )}
    </SettingsGroup>
  );
}
