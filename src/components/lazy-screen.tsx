import { useEffect, useState, type ComponentType, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { saveDraftsForReload } from "@/lib/drafts";
import { t } from "@/lib/i18n";

// Deliberately not React.lazy + Suspense. lazy() suspends on every first
// render, even when the chunk is already here, and React holds the commit
// after a fallback for up to 300 ms, so each first open would lag. It also
// rethrows a failed import on every render, and nothing above these screens
// catches errors, so one missing chunk would blank the whole app.
//
// A chunk that cannot be fetched (the server restarting, or a browser tab
// whose server was updated since it loaded) usually stays failed for the
// life of the page: Chromium, and so Electron, keeps the failed import in
// its module map and rejects every later import() of it without asking the
// network again. Only a mounted screen should reload, never a speculative
// prefetch. Without a durable retry marker the fallback avoids a reload loop.
const retryKey = "sagax.screenReloadAt";

function recoverScreen(error: unknown) {
  if (!(error instanceof Error) ||
    !/failed to fetch dynamically imported module|importing a module script failed|error loading dynamically imported module|unable to preload CSS/i.test(error.message)) return;
  try {
    const now = Date.now();
    const previous = Number(sessionStorage.getItem(retryKey));
    if (previous > 0 && now >= previous && now - previous < 60_000) return;
    if (!saveDraftsForReload()) return;
    sessionStorage.setItem(retryKey, String(now));
    if (sessionStorage.getItem(retryKey) === String(now)) window.location.reload();
  } catch {
    // Storage or navigation denied. The existing reload button stays usable.
  }
}

export type LazyScreen<P> = ((props: P) => ReactNode) & {
  preload: () => Promise<ComponentType<P>>;
};

// NonNullable: NewBotDialog takes its props as an optional parameter.
export function lazyScreen<Props>(
  name: string,
  load: () => Promise<(props: Props) => ReactNode>,
): LazyScreen<NonNullable<Props>> {
  type P = NonNullable<Props>;
  let ready: ComponentType<P> | undefined;
  let loading: Promise<ComponentType<P>> | undefined;
  // A failed load is forgotten, so the next open asks once more: a browser
  // that does not keep failed imports fetches it again.
  const preload = () => (loading ??= load().then(
    (component) => (ready = component as ComponentType<P>),
    (error: unknown) => {
      loading = undefined;
      console.warn(`[lazy-screens] ${name} could not be loaded; reloading the window fetches it again.`, error);
      throw error;
    },
  ));
  function Screen(props: P) {
    // Fetched already: render it in this same commit, as an ordinary import would.
    const [Loaded, setLoaded] = useState(() => ready);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
      if (Loaded) return;
      let live = true;
      // Opened before its chunk arrived: nothing until it does. If it cannot
      // be loaded, say so and leave the rest of the app alone.
      void preload().then(
        (component) => { if (live) setLoaded(() => component); },
        (error: unknown) => {
          if (!live) return;
          setFailed(true);
          recoverScreen(error);
        },
      );
      return () => {
        live = false;
      };
    }, [Loaded]);
    if (Loaded) return <Loaded {...props} />;
    return failed ? <ScreenUnavailable /> : null;
  }
  return Object.assign(Screen, { preload });
}

/** Stands in for a screen whose chunk could not be loaded. Only a fresh page
 * load recovers. Keep the manual action after a failed retry. These screens
 * mount in flex rows, inside dialogs and in the main pane. */
function ScreenUnavailable() {
  return createPortal(
    <div
      role="alert"
      data-screen-unavailable
      className="fixed bottom-4 left-1/2 z-[100] flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3 rounded-xl border border-danger/30 bg-card px-3.5 py-2.5 text-[13px] text-danger shadow-xl"
    >
      <span>{t("screenLoad.failed")}</span>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="shrink-0 rounded-md px-1.5 py-0.5 font-medium text-accent hover:bg-raised"
      >
        {t("screenLoad.reload")}
      </button>
    </div>,
    document.body,
  );
}
