// The samples of the published pages page (#6381, #6419;
// src/components/PublishedPagesPage.tsx draws their cards in its grid, beside
// the person's own pages): what the page reads and does with them. Open shows
// a sample full size without copying anything; Use as a start writes one copy
// into the person's own pages as a draft, which they edit and publish like any
// page. Nothing is published from here.
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Loader2 } from "lucide-react";

import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { api } from "@/state/store";
import type { PageAppSampleCard } from "@/lib/page-app-samples";
import { capabilityLine } from "@/lib/page-capabilities-line";
import type { PublishedPageSummary } from "../../shared/published-pages";
import { pageErrorText } from "./page-controls";
import { refreshPageRead, type CachedPageRead } from "./pages-session";
import { PageFrame } from "./PageViewer";
import { DialogFrame, DialogLayer, PILL } from "./SettingsPrimitives";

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
export function SampleWindow({ sample, src, theme, busy, onStart, onClose }: {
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
  const caps = capabilityLine(sample.capabilities);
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
        subtitle={words.summary}
        closeLabel={t("pages.apps.closeSample")}
        onClose={onClose}
        closeRef={closeRef}
        frameProps={{ "data-page-sample-window": sample.id }}
        className="h-[calc(100dvh-48px)] max-w-[1400px]"
        footerDivider
        footer={(
          <div className="flex w-full flex-wrap items-center justify-end gap-x-3 gap-y-2">
            <p data-page-sample-note className="mr-auto min-w-0 text-[11.5px] text-ink-tertiary">
              {t("pages.apps.sampleData")}
              {caps && <span data-page-sample-caps className="block">{caps}</span>}
            </p>
            <button type="button" data-page-sample-start disabled={busy} onClick={onStart} className={PILL}>
              {busy ? <Loader2 size={12} className="animate-spin" /> : t("pages.apps.useAsStart")}
            </button>
          </div>
        )}
      >
        <PageFrame src={src} title={words.title} theme={theme} className="min-h-0 w-full flex-1 rounded-lg border border-hairline/40" />
      </DialogFrame>
    </DialogLayer>
  );
}

/** The samples and what a person does with them: the list (null while it
 * loads), the one opened full size, and Use as a start, which hands the new
 * page to `onCopied`. */
export function useSamples(cache: CachedPageRead<PageAppSampleCard[]>, onCopied: (page: PublishedPageSummary) => void) {
  const [samples, setSamples] = useState<PageAppSampleCard[] | null>(cache.value ?? null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const copied = useRef(onCopied);
  copied.current = onCopied;
  useEffect(() => {
    let live = true;
    refreshPageRead(cache, () => api<{ samples: PageAppSampleCard[] }>("/api/pages/samples").then((answer) => answer.samples))
      .then((answer) => { if (live) setSamples(answer); })
      .catch((cause) => { if (live) { setSamples(cache.value ?? []); setError(pageErrorText(cause)); } });
    return () => { live = false; };
  }, [cache]);
  const start = useCallback(async (sample: PageAppSampleCard) => {
    setBusy(sample.id);
    setError("");
    setDone("");
    try {
      const answer = await api<{ page: PublishedPageSummary }>(`/api/pages/samples/${encodeURIComponent(sample.id)}/copy`, { method: "POST", body: "{}" });
      setDone(t("pages.apps.copied"));
      setOpen(null);
      copied.current(answer.page);
    } catch (cause) {
      setError(pageErrorText(cause));
    } finally {
      setBusy(null);
    }
  }, []);
  const close = useCallback(() => setOpen(null), []);
  return { samples, busy, error, done, opened: samples?.find((sample) => sample.id === open) ?? null, open: setOpen, close, start };
}
