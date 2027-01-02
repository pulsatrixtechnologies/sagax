import { createContext, useMemo, useContext, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { cacheDesktopCapabilities, initialDesktopCapabilities, loadDesktopCapabilities } from "@/lib/desktop";
import { PanelLeft } from "lucide-react";
import { t } from "@/lib/i18n";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { ariaKeyShortcuts } from "@/lib/keyboard-shortcuts";
import { toggleSidebarCollapsed, useSidebarDensity, useSidebarViewport } from "@/lib/sidebar-preferences";
import { useUiLayout } from "@/lib/ui-layout/preference";
import { sidebarHeadOrder } from "@/lib/ui-layout/sidebar-order";
import { useRetroSkin } from "./RetroChromeHost";
import { UiMovable } from "./ui-customize/UiMovable";
import { useUiCustomize } from "./ui-customize/UiCustomizeMode";

type DesktopState = {
  sidebarInStrip?: boolean;
  capabilities: DesktopCapabilities;
  ready: boolean;
};

const DesktopContext = createContext<DesktopState>({
  capabilities: initialDesktopCapabilities(),
  ready: typeof window === "undefined" || !window.ogb,
});

export function DesktopCapabilitiesProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<DesktopState>(() => ({
    capabilities: initialDesktopCapabilities(),
    ready: typeof window === "undefined" || !window.ogb,
  }));

  useEffect(() => {
    let alive = true;
    let eventRevision = 0;
    const unsubscribe = window.ogb?.onCapabilitiesChanged?.((capabilities) => {
      eventRevision += 1;
      if (alive) setState({ capabilities: cacheDesktopCapabilities(capabilities), ready: true });
    });
    const initialRevision = eventRevision;
    void loadDesktopCapabilities().then((capabilities) => {
      if (alive && eventRevision === initialRevision) {
        setState({ capabilities, ready: true });
      }
    });
    return () => {
      alive = false;
      unsubscribe?.();
    };
  }, []);

  return <DesktopContext.Provider value={state}>{children}</DesktopContext.Provider>;
}

const StripContext = createContext(false);

export function useDesktopStrip() {
  return useContext(StripContext);
}

// Keep the same focus target when the list folds. The drag region is a
// earlier sibling so the button and its Customize controls win hit testing.
function MacSidebarButton() {
  const expanded = useSidebarDensity() !== "icons";
  const { left } = useInterfaceLayout();
  const customize = useUiCustomize();
  const layout = useUiLayout();
  const order = sidebarHeadOrder((customize.active ? customize.draft : layout).zones.sidebar);
  const slot = order.indexOf("collapse");
  if (slot < 0) return null;
  // Keep clear of Search even at the minimum sidebar width. When folded,
  // the 88px bot rail ends just before the toggle, history follows it.
  const offset = expanded ? slot * 16 : left === "bots" ? 16 : 0;
  const label = t(expanded ? "sidebar.collapse" : "sidebar.expand");
  return (
    <div className="window-no-drag absolute left-20 top-[9px] z-30 flex items-center pr-2" style={{ marginLeft: offset }}>
      <UiMovable zoneId="sidebar" id="collapse" label={t("ui.customize.item.collapse")} list={order} inertContent>
        <button type="button" data-mac-sidebar="" aria-expanded={expanded} aria-keyshortcuts={ariaKeyShortcuts("toggle-sidebar")} aria-label={label} title={label}
          className="flex size-7 items-center justify-center rounded-md text-ink-secondary hover:bg-raised hover:text-ink focus-visible:-outline-offset-2!"
          onClick={() => toggleSidebarCollapsed()}>
          <PanelLeft size={18} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </UiMovable>
    </div>
  );
}

/** Only Windows has a separate caption. Mac children still own their drag
 * regions and the space around the inset window buttons. */
export function DesktopStrip({ children }: { children: ReactNode }) {
  const desktop = useDesktopCapabilities();
  const chrome = desktop.capabilities.windowChrome;
  const retro = useRetroSkin();
  const viewport = useSidebarViewport();
  const layout = useInterfaceLayout();
  // In Customize, let the expanded bot list render all three movable
  // controls in its ordered flex row, including their grips and hide buttons.
  const density = useSidebarDensity();
  const customize = useUiCustomize();
  const inlineToggle = customize.active && layout.left === "bots" && density !== "icons";
  const sidebarInStrip = !inlineToggle && chrome === "mac-inset" && !retro && viewport === "wide";
  const content = useMemo<DesktopState>(() => ({
    ...desktop, sidebarInStrip,
    capabilities: chrome === "win-caption" ? { ...desktop.capabilities, windowChrome: "native" } : desktop.capabilities,
  }), [desktop, sidebarInStrip, chrome]);
  if (chrome !== "win-caption" && chrome !== "mac-inset") return children;
  return (
    <StripContext value>
      {chrome === "win-caption" ? (
        <div data-desktop-strip={chrome} className="flex h-[28px] shrink-0 bg-panel shadow-[inset_0_-1px_var(--color-hairline)]">
          <div {...captionChrome(chrome).dragProps} className="mr-[132px] min-w-12 flex-1" />
        </div>
      ) : (
        <div data-desktop-strip={chrome} {...captionChrome(chrome).dragProps}
          className="pointer-events-none absolute left-0 top-0 h-11 w-20" />
      )}
      <DesktopContext value={content}>{children}</DesktopContext>
      {/* Blink subtracts no-drag regions in DOM order, after the headers. */}
      {sidebarInStrip && <MacSidebarButton />}
    </StripContext>
  );
}

export function useDesktopCapabilities(): DesktopState {
  return useContext(DesktopContext);
}

/**
 * Whether this window shows macOS's own inset traffic lights (so the
 * sidebar's own head reserves a strip for them), or is running in a plain
 * browser tab (same strip, empty). Shared with Sidebar.tsx's own copy of
 * this check, so a page header that wants to reserve the same strip above
 * it (Pulsatrix Light's navy top band) stays vertically aligned with the
 * sidebar's brand row without duplicating the capability lookup.
 */
export function useMacInsetChrome() {
  const { capabilities } = useDesktopCapabilities();
  return {
    macInset: capabilities.windowChrome === "mac-inset",
    browser: capabilities.host.label === "Browser",
  };
}

/**
 * Shared chrome for windows without a native title bar. On macOS
 * (titleBarStyle hiddenInset, traffic lights over the content) and on
 * frameless Windows (renderer-drawn caption buttons) the top bar of every
 * view is the window's drag handle, as the sidebar head already is. Linux
 * keeps its native title bar, so nothing here applies there.
 *
 * `dragProps` marks a header as a drag region. The data attribute lets
 * styles.css opt every control inside it back out (buttons, inputs, links,
 * menus), so a header only has to mark itself. Double-clicking the empty
 * part of a drag region zooms or minimizes per the macOS setting: Electron
 * does that for hiddenInset windows, no handler needed.
 *
 * The caption corner offsets (controlsShiftStyle, padClass) stay Windows
 * only: the macOS traffic lights sit at the top left, over the sidebar.
 */
export function useCaptionChrome() {
  const { capabilities } = useDesktopCapabilities();
  return captionChrome(capabilities.windowChrome);
}

// SAFETY: Electron's documented -webkit-app-region CSS property is not in
// React's CSSProperties type, but the renderer accepts it as an inline style.
const DRAG_STYLE = { WebkitAppRegion: "drag" } as CSSProperties;
const NO_DRAG_STYLE = { WebkitAppRegion: "no-drag" } as CSSProperties;

export type WindowDragProps = { "data-window-drag"?: ""; style?: CSSProperties };

export function captionChrome(windowChrome: DesktopCapabilities["windowChrome"] | undefined) {
  const windowsCaption = windowChrome === "win-caption";
  const draggable = windowsCaption || windowChrome === "mac-inset";
  const dragProps: WindowDragProps = draggable ? { "data-window-drag": "", style: DRAG_STYLE } : {};
  return {
    windowsCaption,
    draggable,
    dragProps,
    dragStyle: draggable ? DRAG_STYLE : undefined,
    noDragStyle: draggable ? NO_DRAG_STYLE : undefined,
    // A header's right-end control row: drop it 16px below the caption
    // buttons. Margins, not a transform: Blink resolves -webkit-app-region
    // from untransformed layout boxes, so translateY would leave the row's
    // shifted top half inside the header's drag region (dead clicks). The
    // negative bottom margin cancels the height growth, so the rest of the
    // layout does not move. On macOS the row stays where it is and the
    // gaps between its buttons drag (styles.css keeps the buttons clickable).
    controlsShiftStyle: windowsCaption
      ? ({ WebkitAppRegion: "no-drag", marginTop: "16px", marginBottom: "-16px" } as CSSProperties)
      : undefined,
    // Docked right panels: their headers sit flush under the caption corner,
    // so the whole header (not just an icon row) drops 16px via padding.
    // tailwind-merge in cn() lets this override just the pt half of py-*.
    padClass: windowsCaption ? "pt-[28px]" : undefined,
  };
}

/**
 * A view with no header of its own (the empty and loading states) still
 * needs a top bar to move the window by. Put this first inside a `relative`
 * container: it is the window drag handle across the top 52px, the height
 * of the chat header, and paints nothing. `pageWindow`: the strip of a
 * page's own window (PageWindowFrame), which every control drawn after it
 * is cut out of (styles.css), whatever screen the window shows.
 */
export function WindowDragStrip({ pageWindow = false }: { pageWindow?: boolean } = {}) {
  const { dragProps } = useCaptionChrome();
  if (!dragProps.style) return null;
  return <div aria-hidden data-window-drag-strip data-page-window-strip={pageWindow ? "" : undefined} {...dragProps} className="pointer-events-none absolute inset-x-0 top-0 h-[52px]" />;
}
