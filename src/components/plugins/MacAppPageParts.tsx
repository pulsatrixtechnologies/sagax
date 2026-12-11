// A Mac app's page in the reference's look ([M-20261211-003]): the big tile,
// the name, "On this Mac · Works while it's online" with a laptop glyph, what
// it does; then the Access card ("This Mac": Connect, or the green Connected
// with Disconnect), the Tools card (what this Mac lets the bots do now) and
// Sagax's own Permissions card (each macOS permission, its state and the
// button that grants it, the test), each with its grey note under it.
import type { ReactNode } from "react";
import { Laptop, Loader2 } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { MacAppSetupId } from "../../../shared/mac-apps-setup.ts";
import { APP_TILE_LARGE, CardNote, ConnectedPill } from "./CatalogParts";
import { MacAppTile, macAppName } from "./MacAppsView";
import { PluginCard } from "./PluginParts";
import { pluginActionClass } from "./plugins-style";

/** The page's head: the tile, the name, where it runs, then what it does. */
export function MacAppHead({ app, intro, label }: { app: MacAppSetupId; intro: string; /** "Notes on this Mac": the head's name for a screen reader */ label: string }) {
  return (
    <header className="space-y-4" aria-label={label} data-mac-app-head={app}>
      <div className="flex items-center gap-3">
        <MacAppTile app={app} className={APP_TILE_LARGE} />
        <div className="min-w-0 pl-0.5">
          <h2 className="truncate text-[18px] font-normal leading-7 tracking-[-0.005em] text-ink" data-plugins-detail-name="">{macAppName(app)}</h2>
          <p className="flex items-center gap-1.5 text-[14px] leading-5 text-ink-secondary" data-mac-app-where="">
            <Laptop size={15} aria-hidden="true" />
            <span>{t("connectApps.mac.onThisMac")}</span>
            <span aria-hidden="true">·</span>
            <span>{t("connectApps.mac.worksOnline")}</span>
          </p>
        </div>
      </div>
      <p className="text-[15px] leading-[22px] text-ink-secondary" data-mac-app-intro="">{intro}</p>
    </header>
  );
}

/** A labelled card of the page, its grey note under it. */
export function MacCard({ title, note, children, attrs }: { title: string; note?: ReactNode; children: ReactNode; attrs?: Record<`data-${string}`, string> }) {
  return (
    <div {...attrs}>
      <PluginCard title={title}>{children}</PluginCard>
      {note && <CardNote>{note}</CardNote>}
    </div>
  );
}

/** One row of a card: its words (and a grey line), its control at the right. */
export function MacRow({ label, sub, children, attrs, title }: { label: string; sub?: ReactNode; children?: ReactNode; attrs?: Record<`data-${string}`, string>; title?: string }) {
  return (
    <div className="flex min-h-[52px] items-center gap-3 py-2" title={title} {...attrs}>
      <div className="min-w-0 flex-1">
        <p className="text-[14px] leading-5 text-ink">{label}</p>
        {sub && <div className="mt-0.5 text-[13px] leading-[18px] text-ink-secondary">{sub}</div>}
      </div>
      {children && <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">{children}</div>}
    </div>
  );
}

/** The Access card's row: "This Mac", then Connect, or Connected and Disconnect. */
export function MacAccessRow({ enabled, busy, onChange, help, actionLabel, attrs }: {
  enabled: boolean;
  busy: boolean;
  onChange: (next: boolean) => void;
  help?: string;
  /** what turning it on does, in the app's words ("Allow Sagax to use Notes"): the button's name and tooltip */
  actionLabel?: string;
  attrs?: Record<`data-${string}`, string>;
}) {
  return (
    <MacRow label={t("connectApps.mac.section")} sub={help} attrs={attrs}>
      {enabled && <ConnectedPill />}
      <button type="button" data-mac-app-access={enabled ? "disconnect" : "connect"} aria-pressed={enabled} disabled={busy}
        aria-label={enabled ? t("connectApps.mac.disconnect") : actionLabel} title={enabled ? t("connectApps.mac.disconnect") : actionLabel} onClick={() => onChange(!enabled)} className={pluginActionClass()}>
        {busy ? <Loader2 size={13} className="animate-spin" aria-hidden="true" /> : null}
        {enabled ? t("connectApps.mac.disconnect") : t("connectApps.connect")}
      </button>
    </MacRow>
  );
}

/** A quiet pill of a row (Open settings, Ask for access, Run test). */
export function macPill(primary = false): string {
  return cn(pluginActionClass(), "h-8", primary && "bg-ink text-app hover:bg-ink/90");
}

