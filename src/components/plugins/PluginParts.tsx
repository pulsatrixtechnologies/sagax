// Small pieces the three Plugins views share: the icon, the status word and
// the page header with its back arrow.
import { useState, type ReactNode } from "react";
import { BookOpen, Boxes, Check, ChevronLeft, Plug, Puzzle, type LucideIcon } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { WHOP_KEY, type PluginItem, type PluginStatus } from "@/lib/plugins-model";
import { productIconSrc } from "../../../shared/product-icons.ts";
import { pluginIconSrc } from "../../../shared/plugin-icon.ts";
import type { Crumb } from "../Breadcrumb";
import { OutsideImage } from "../OutsideImage";
import { WhopIcon } from "../WhopIcon";
import { builtinGlyph } from "@/lib/builtin-icons";
import { usePluginsAsPage } from "./plugins-page";
import { SETTINGS_CARD_SURFACE } from "../SettingsPrimitives";

/** A connectable app's catalog card, as the Connect apps views read it. */
export interface ToolkitCard {
  slug: string;
  label: string;
  blurb: string;
  logo: string | null;
  noAuth?: boolean;
  domain: string | null;
  categories?: string[];
}

/** A toolkit's mark: official logo, else the site's own mark (#10462), else monogram. */
export function ServiceIcon({ card, className = "size-11", glyph, anyAddress = false }: { /** a logo whose address a registry or a marketplace chose */ anyAddress?: boolean; card: Pick<ToolkitCard, "logo" | "domain" | "label">; className?: string; /** what a built-in item shows when its site mark is missing or cannot load */ glyph?: LucideIcon }) {
  // 0 = official logo, 1 = favicon by domain, 2 = monogram
  const [stage, setStage] = useState(card.logo ? 0 : card.domain ? 1 : 2);
  if (stage === 0 && card.logo) {
    const Picture = anyAddress ? OutsideImage : "img";
    return (
      <Picture
        src={productIconSrc(card.logo)}
        alt=""
        loading="lazy"
        className={cn("rounded-xl object-contain", className)}
        onError={() => setStage(1)}
      />
    );
  }
  if (stage === 1 && card.domain) {
    // the Sagax server's own copy of the site's mark (#10462): same origin,
    // so the page itself draws it, and no icon service learns which plugins
    // are on screen. A mark that cannot be had falls to the monogram below.
    return (
      <img
        src={pluginIconSrc(card.domain)}
        alt=""
        loading="lazy"
        data-plugin-site-icon={card.domain}
        className={cn("rounded-xl object-contain", className)}
        onError={() => setStage(2)}
      />
    );
  }
  return glyph ? <GlyphTile glyph={glyph} className={className} /> : <NeutralTile className={className} />;
}

/** An image the console serves by its https address: crisp at any size, and
 * the one neutral tile when it cannot load. */
export function RemoteImage({ src, kind = "connector", className }: { src: string; kind?: NeutralKind; className?: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <NeutralTile kind={kind} className={className} />;
  return <img src={productIconSrc(src)} alt="" loading="lazy" data-remote-image="" onError={() => setFailed(true)} className={cn("shrink-0 object-contain", className)} />;
}

/** An item with no mark at all (#4503: no letter tiles): ONE neutral tile, the app's quiet surface with a
 * grey generic glyph, identical for every item of a kind. */
export type NeutralKind = "connector" | "skill" | "plugin" | "vendor";
const NEUTRAL_GLYPH: Record<NeutralKind, LucideIcon> = { connector: Plug, skill: BookOpen, plugin: Puzzle, vendor: Boxes };
export function NeutralTile({ kind = "connector", className = "size-10" }: { kind?: NeutralKind; className?: string }) {
  const Glyph = NEUTRAL_GLYPH[kind];
  return (
    <div data-neutral-tile={kind} aria-hidden="true" className={cn("flex shrink-0 items-center justify-center rounded-[10px] bg-raised text-ink-secondary", className)}>
      <Glyph size={18} strokeWidth={1.75} aria-hidden="true" />
    </div>
  );
}

/** A shipped glyph on the quiet tile (a built-in item with no site mark). */
export function GlyphTile({ glyph: Glyph, className = "size-10" }: { glyph: LucideIcon; className?: string }) {
  return (
    <div data-glyph-tile="" className={cn("flex shrink-0 items-center justify-center rounded-xl bg-raised text-ink-secondary", className)}>
      <Glyph size={20} strokeWidth={1.75} aria-hidden="true" />
    </div>
  );
}

export function PluginIcon({ item, className = "size-10" }: { item: Pick<PluginItem, "kind" | "name" | "logo" | "domain"> & { key?: string }; className?: string }) {
  if (item.key === WHOP_KEY) {
    return <WhopIcon className={className} />;
  }
  const glyph = builtinGlyph(item);
  if (item.kind === "skill") {
    return glyph ? <GlyphTile glyph={glyph} className={className} /> : (
      <div className={cn("flex shrink-0 items-center justify-center rounded-xl bg-raised text-ink-secondary", className)}>
        <BookOpen size={18} aria-hidden="true" />
      </div>
    );
  }
  // a plugin with a real mark (its declared icon, its site, the app it is
  // named for: pluginMark) shows it as an app does; the puzzle is the last resort
  if (item.kind === "plugin" && !item.logo && !item.domain) {
    if (glyph) return <GlyphTile glyph={glyph} className={className} />;
    return (
      <div className={cn("flex shrink-0 items-center justify-center rounded-xl bg-accent/15 text-accent-text", className)}>
        <Puzzle size={18} aria-hidden="true" />
      </div>
    );
  }
  if (item.kind === "mcp" && !item.domain && !item.logo) {
    // a shipped glyph when the app has one for it, else the one neutral tile (never the same generic glyph on every server)
    return glyph ? <GlyphTile glyph={glyph} className={className} /> : <NeutralTile className={className} />;
  }
  return <ServiceIcon anyAddress key={item.logo ?? item.domain ?? ""} card={{ logo: item.logo ?? null, domain: item.domain ?? null, label: item.name }} glyph={glyph} className={cn("shrink-0", className)} />;
}

const STATUS_KEY: Record<PluginStatus, LocaleKey> = {
  connected: "connectApps.status.connected",
  needs_auth: "connectApps.status.needsAuth",
  pending: "connectApps.status.pending",
  off: "connectApps.status.off",
  available: "connectApps.status.available",
};

/** "✓ Installed" at a row's right, in the reference's "Connected" shape
 * (#4097, measured): a 12px green check, then 12px words in the tertiary ink,
 * 5px apart. Installed rows pass "Connected" with their own status. */
export function ConnectedMark({ label, status = "installed" }: { label?: string; status?: string } = {}) {
  return (
    // [M-20261211-003] the reference's quiet "✓ Connected" tag
    <span className="inline-flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-md bg-ink/[0.05] px-2 text-[13px] leading-5 text-ink-secondary" data-plugin-status={status} data-connected-tag="quiet">
      <Check size={12} strokeWidth={2.25} aria-hidden="true" />
      {label ?? t("connectApps.status.installed")}
    </span>
  );
}

export function PluginStatusLabel({ status, className }: { status: PluginStatus; className?: string }) {
  // connected: the reference's "Connected" shape, the one way every row says it (#4097)
  if (status === "connected") return <ConnectedMark status="connected" label={t(STATUS_KEY.connected)} />;
  return (
    <span
      data-plugin-status={status}
      className={cn(
        "shrink-0 text-[12px] font-medium",
        status === "needs_auth" || status === "pending" ? "text-warning" : "text-ink-secondary",
        className,
      )}
    >
      {t(STATUS_KEY[status])}
    </span>
  );
}

/** The top bar of a page opened in the Plugins window (#2104, Grok Bot's
 * Connect Apps): the back chevron on the left, room for the window's X on the
 * right, a hairline under it. A page that draws its own name (`named`: a
 * plugin, a bundle, a skill, a connector) shows no title here: the bar is a
 * back link that names where the person came from ("< Skills"), so the name is
 * read once, in the page's header. Any other page keeps its name centred. The
 * pages above stay on the button's tooltip (progressive disclosure). */
export function PluginPageHeader({ title, trail, onBack, named = false, stuckTitle }: {
  title: string;
  /** the view it came from, then the pages above this one (absent: Connect apps) */
  trail?: readonly Crumb[];
  onBack: () => void;
  /** the page draws its own name: the bar is only the back link, naming the view it came from */
  named?: boolean;
  /** [M-20261211-003] a page that draws its own big header: the bar is the
   * reference's round back chevron (where it leads in its name and tooltip);
   * once that header scrolled away (a string), its name comes back small and
   * centred over a hairline. */
  stuckTitle?: string | null;
}) {
  const drawerInset = usePluginsAsPage() && "max-drawer:pl-13";
  const crumbs = trail ?? [{ label: t("connectApps.title"), onSelect: onBack }];
  const from = crumbs[crumbs.length - 1]?.label;
  if (stuckTitle !== undefined) {
    return (
      <div className={cn("relative flex h-[52px] shrink-0 items-center border-b px-3 pr-14 transition-colors motion-reduce:transition-none", drawerInset, stuckTitle ? "border-hairline-weak" : "border-transparent")} data-plugins-page-bar data-breadcrumb="" data-plugins-page-stuck={stuckTitle ? "" : undefined}>
        <button
          type="button"
          onClick={onBack}
          aria-label={from ? t("connectApps.backTo", { name: from }) : t("breadcrumb.back")}
          title={crumbs.map((crumb) => crumb.label).join(" / ")}
          className="flex size-8 shrink-0 items-center justify-center rounded-full text-ink hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong"
          data-breadcrumb-back=""
          data-plugins-back=""
        >
          <ChevronLeft size={20} aria-hidden="true" />
        </button>
        {stuckTitle && <h3 className="pointer-events-none absolute inset-x-14 truncate text-center text-[15px] font-normal leading-5 text-ink" data-plugins-page-title aria-hidden="true">{stuckTitle}</h3>}
      </div>
    );
  }
  return (
    // The row's centre line is the window close button's (CATEGORY_MODAL.close: top 10px, 32px tall, centre 26px):
    // a named bar sits its 32px link 10px down (pt-2.5), a titled bar is 52px tall and centres. A named bar's
    // link glyph starts on the page's own left edge (px-4, sm:px-[34px], as the header below); the hover pill leans left of it.
    <div className={cn("relative flex shrink-0 pr-14", named ? "items-start px-4 pb-1 pt-2.5 sm:px-[34px]" : "h-[52px] items-center px-3", drawerInset)} data-plugins-page-bar data-breadcrumb="">
      <button
        type="button"
        onClick={onBack}
        aria-label={from ? t("connectApps.backTo", { name: from }) : t("breadcrumb.back")}
        title={crumbs.map((crumb) => crumb.label).join(" / ")}
        className={cn("flex h-8 shrink-0 items-center gap-1 rounded-full text-ink hover:bg-hover", named && from ? "-ml-3.5 min-w-0 max-w-[60%] pl-1.5 pr-3 text-[13px] leading-5" : "w-8 justify-center", drawerInset && named && "max-drawer:ml-0")}
        data-breadcrumb-back=""
        data-plugins-back=""
      >
        <ChevronLeft size={20} aria-hidden="true" className="shrink-0" />
        {named && from && <span className="truncate" data-plugins-back-label="">{from}</span>}
      </button>
      {!named && <h3 className="pointer-events-none absolute inset-x-14 truncate text-center text-[14px] font-normal leading-5 text-ink" data-plugins-page-title>{title}</h3>}
    </div>
  );
}

/** One card of a page (#2104): a gray label over a card with a subtle
 * border on the window's own background. The label sits on the card's own left
 * edge, which is the page's (the header, the tabs and the cards share one
 * edge); a section's actions sit at the label's right. */
export function PluginCard({ title, children, action }: { title?: ReactNode; children: ReactNode; action?: ReactNode }) {
  return (
    <section>
      {(title || action) && (
        <div className="mb-2 flex min-h-[26px] flex-wrap items-center justify-between gap-x-3 gap-y-2">
          {title && <h3 className="min-w-0 text-[13px] font-normal leading-5 text-ink-secondary">{title}</h3>}
          {action && <div className="ml-auto flex flex-wrap items-center gap-2">{action}</div>}
        </div>
      )}
      {/* [M-20261211-003] the Settings window's card (M-20261211-002: one card for both windows): its
          surface and hairline tokens, its large corner */}
      <div className={cn(SETTINGS_CARD_SURFACE, "rounded-[var(--settings-card-radius)] px-4")} data-plugin-card="">{children}</div>
    </section>
  );
}
