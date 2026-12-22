// The earned notification: the same pill (a trophy badge in its tier's color,
// the kicker and the name in the middle, the points on the right, and what it
// unlocked with a small preview), centred at three quarters of the window.
// One at a time from the queue (src/lib/achievement-toasts.ts), never while
// the person types, still under reduced motion. Several unlocks that arrive
// together show as one banner (their count, their names, their points added
// up), with one animation and one sound (M-20261208-039), with the fanfare when the
// person's sound switch, this computer's mute and the audio gate all allow
// it. With the app in the background (and the setting on) the OS shows a
// notification instead. One banner, one sound.
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { Trophy, X } from "lucide-react";
import { ACHIEVEMENTS } from "../../../shared/achievements-catalog";
import { rarityForPoints } from "../../../shared/achievements";
import { achievementToasts, toastShowMs } from "@/lib/achievement-toasts";
import { achievementsState, displayReward, flushAchievementEvents, loadAchievements, localized, reportAchievement, saveAchievementSettings } from "@/lib/achievements";
import { grokAccountLinked, setGrokAccountLinked } from "@/lib/grok-account";
import { useMyEngines } from "@/lib/perspicax-org";
import { readRetroUnlocked } from "@/lib/retro98";
import { type AchievementsCategory } from "@/state/store";
import { useStoreFields, useStoreDispatch } from "@/state/store-selector";
import { notificationSoundsEnabled } from "@/lib/notification-preferences";
import { t } from "@/lib/i18n";
import { achievementIcon } from "./icons";
import "./achievements.css";
import { webAudioAllowed } from "@/lib/audio-gate";
import { playUnlockFanfare } from "./unlock-fanfare";

const RewardPreview = lazy(() => import("./RewardPreview"));

function isEditable(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
}

function inBackground(): boolean {
  return typeof document !== "undefined" && (document.hidden || !document.hasFocus());
}

function nativeNotification(id: string, group: readonly string[] = [id]): boolean {
  if (group.length > 1) return nativeGroupNotification(group);
  const item = ACHIEVEMENTS.find((candidate) => candidate.id === id);
  const settings = achievementsState().snapshot?.settings;
  if (!item || !settings?.native || typeof Notification === "undefined" || Notification.permission !== "granted") return false;
  const reward = item.rewards[0];
  const line = reward ? displayReward(reward, achievementsState().unlocks, { revealing: true }) : null;
  try {
    new Notification(t("achievements.toast.title", { points: item.points }), {
      body: [localized(item.name), line ?? ""].filter(Boolean).join("\n"),
      tag: `sagax-achievement:${id}`,
      ...(notificationSoundsEnabled() ? {} : { silent: true }),
    });
    return true;
  } catch {
    return false;
  }
}

function groupItems(group: readonly string[]) {
  return group.map((id) => ACHIEVEMENTS.find((candidate) => candidate.id === id)).filter((item) => item !== undefined);
}

function nativeGroupNotification(group: readonly string[]): boolean {
  const items = groupItems(group);
  const settings = achievementsState().snapshot?.settings;
  if (!items.length || !settings?.native || typeof Notification === "undefined" || Notification.permission !== "granted") return false;
  try {
    new Notification(t("achievements.toast.group.title", { count: items.length, points: items.reduce((sum, item) => sum + item.points, 0) }), {
      body: items.map((item) => localized(item.name)).join("\n"),
      tag: `sagax-achievement-group:${items[0].id}`,
      ...(notificationSoundsEnabled() ? {} : { silent: true }),
    });
    return true;
  } catch {
    return false;
  }
}

/** The page open a toast asks for: that achievement, on its own category. */
export function achievementToastOpen(id: string): { type: "showAchievements"; category: AchievementsCategory; achievementId: string } | null {
  const item = ACHIEVEMENTS.find((candidate) => candidate.id === id);
  if (!item) return null;
  return { type: "showAchievements", category: item.category, achievementId: item.id };
}

export function AchievementToast({ id, leaving, onDismiss, onOpen }: { id: string; leaving: boolean; onDismiss: () => void; onOpen?: () => void }) {
  const item = ACHIEVEMENTS.find((candidate) => candidate.id === id);
  if (!item) return null;
  const tier = rarityForPoints(item.points);
  const Icon = achievementIcon(item.icon);
  const reward = item.rewards[0];
  const line = reward ? displayReward(reward, achievementsState().unlocks, { revealing: true }) : null;
  return (
    <div className="achievement-toast" data-tier={tier} data-leaving={leaving ? "" : undefined} data-achievement-toast={id} role="status" aria-live="polite">
      <button type="button" className="achievement-toast-open cursor-pointer" data-achievement-open={id} title={t("achievements.toast.open")} onClick={onOpen}>
        <span className="achievement-toast-badge" aria-hidden="true">
          <Icon size={20} strokeWidth={2.2} />
        </span>
        <span className="achievement-toast-text">
          <span className="achievement-toast-kicker">
            <Trophy size={11} aria-hidden="true" />
            {t("achievements.toast.kicker")}
          </span>
          <span className="achievement-toast-name">{localized(item.name)}</span>
          {line && <span className="achievement-toast-reward">{line}</span>}
        </span>
        <span className="achievement-toast-points">+{item.points}</span>
        {line && reward && (reward.kind === "skin" || reward.kind === "character") && (
          <span className="achievement-toast-preview" aria-hidden="true">
            <Suspense fallback={null}>
              <RewardPreview reward={reward} size={34} />
            </Suspense>
          </span>
        )}
      </button>
      <button type="button" className="achievement-toast-close" aria-label={t("achievements.toast.dismiss")} onClick={onDismiss}>
        <X size={12} />
      </button>
    </div>
  );
}

/** How many names the grouped banner spells out before « and N more ». */
const GROUP_NAMES = 3;

/** Several unlocks earned together, as one pill: their count, their names, their points added up. */
export function AchievementGroupToast({ ids, leaving, onDismiss, onOpen }: { ids: readonly string[]; leaving: boolean; onDismiss: () => void; onOpen?: () => void }) {
  const items = groupItems(ids);
  if (!items.length) return null;
  // the banner wears the color of the rarest one
  const top = items.reduce((best, item) => (item.points > best.points ? item : best), items[0]);
  const names = items.slice(0, GROUP_NAMES).map((item) => localized(item.name)).join(", ");
  const more = items.length - GROUP_NAMES;
  const points = items.reduce((sum, item) => sum + item.points, 0);
  return (
    <div className="achievement-toast" data-tier={rarityForPoints(top.points)} data-group={items.length} data-leaving={leaving ? "" : undefined} data-achievement-toast={ids.join(" ")} role="status" aria-live="polite">
      <button type="button" className="achievement-toast-open cursor-pointer" data-achievement-open={top.id} title={t("achievements.toast.group.open")} onClick={onOpen}>
        <span className="achievement-toast-badge" aria-hidden="true">
          <Trophy size={20} strokeWidth={2.2} />
        </span>
        <span className="achievement-toast-text">
          <span className="achievement-toast-kicker">
            <Trophy size={11} aria-hidden="true" />
            {t("achievements.toast.group.kicker", { count: items.length })}
          </span>
          <span className="achievement-toast-name">{names}</span>
          {more > 0 && <span className="achievement-toast-reward">{t("achievements.toast.group.more", { count: more })}</span>}
        </span>
        <span className="achievement-toast-points">+{points}</span>
      </button>
      <button type="button" className="achievement-toast-close" aria-label={t("achievements.toast.dismiss")} onClick={onDismiss}>
        <X size={12} />
      </button>
    </div>
  );
}

/**
 * Once per person signed in here: read their trophies, count the day, keep
 * their time zone for streaks, and credit Trombi to whoever already found
 * its command before achievements existed.
 */
function useAchievementsBoot(person: string): void {
  useEffect(() => {
    let live = true;
    void loadAchievements().then(() => {
      if (!live) return;
      const snapshot = achievementsState().snapshot;
      if (!snapshot) return;
      const offset = -new Date().getTimezoneOffset();
      if (snapshot.settings.tzOffset !== offset) void saveAchievementSettings({ tzOffset: offset });
      reportAchievement("app.opened");
      if (readRetroUnlocked() && !snapshot.rewards.includes("character:trombi")) reportAchievement("trombi.summoned");
      void flushAchievementEvents();
    });
    return () => {
      live = false;
    };
  }, [person]);
}

export function AchievementToaster() {
  const state = useStoreFields("config", "instances");
  const dispatch = useStoreDispatch();
  const engines = useMyEngines();
  const person = state.config?.viewer?.principalId ?? state.config?.profile?.email ?? "";
  useAchievementsBoot(person);
  const grokLinked = grokAccountLinked({
    xaiConfigured: state.config?.xai?.configured === true,
    instances: state.instances,
    engines,
  });
  useEffect(() => {
    setGrokAccountLinked(grokLinked);
    if (!grokLinked || achievementsState().status === "unavailable") return;
    if (achievementsState().snapshot?.rewards.includes("character:shape")) return;
    reportAchievement("grok.linked");
  }, [grokLinked, person]);
  const queue = useSyncExternalStore(achievementToasts.subscribe.bind(achievementToasts), () => achievementToasts.snapshot());
  const lastTyped = useRef(0);
  const toasterRef = useRef<HTMLDivElement>(null);
  const [leaving, setLeaving] = useState(false);

  // the keyboard's last keystroke in a field: a toast waits for quiet
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (isEditable(event.target)) lastTyped.current = Date.now();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // advance when ready; poll gently while a toast waits on typing
  useEffect(() => {
    if (queue.current !== null || queue.queue.length === 0) return;
    const tryNext = () => {
      if (!achievementToasts.ready(Date.now(), lastTyped.current)) return false;
      const next = achievementToasts.advance();
      if (next && inBackground() && nativeNotification(next, achievementToasts.snapshot().group)) {
        // the OS showed it; the in-app pill still greets the person on return
      } else if (next) {
        playUnlockFanfare({
          personSound: achievementsState().snapshot?.settings?.sound,
          computerSound: notificationSoundsEnabled(),
          audioAllowed: webAudioAllowed(),
        });
      }
      return true;
    };
    if (tryNext()) return;
    const timer = setInterval(() => {
      if (tryNext()) clearInterval(timer);
    }, 400);
    return () => clearInterval(timer);
  }, [queue]);

  // a banner stays a few seconds (a little longer when it stands for several), then slides out
  useEffect(() => {
    if (queue.current === null) return;
    setLeaving(false);
    const stay = toastShowMs(achievementToasts.snapshot().group.length);
    const out = setTimeout(() => setLeaving(true), stay);
    const gone = setTimeout(() => achievementToasts.dismiss(), stay + 320);
    return () => {
      clearTimeout(out);
      clearTimeout(gone);
    };
  }, [queue.current]);

  // #10013: the banner is drawn over the modal windows (z-index 90 over the
  // Settings' 50), so wherever it sits it covers the page's controls. Over an
  // open Settings window it lifts into the backdrop above that window, clear
  // of every row and button; over a conversation the variable stays unset and
  // the banner keeps its three-quarters place.
  useLayoutEffect(() => {
    const style = document.documentElement.style;
    const modal = document.querySelector<HTMLElement>("[data-settings-window]");
    const banner = toasterRef.current;
    if (!modal || !banner) { style.removeProperty("--achievement-toast-top"); return; }
    const modalTop = modal.getBoundingClientRect().top;
    const half = banner.getBoundingClientRect().height / 2;
    style.setProperty("--achievement-toast-top", `${Math.round(Math.max(half + 6, modalTop / 2))}px`);
  }, [queue.current]);

  if (queue.current === null) return null;
  return (
    <div ref={toasterRef} className="achievement-toaster" data-achievement-toaster="">
      {queue.group.length > 1 ? (
        <AchievementGroupToast key={queue.current} ids={queue.group} leaving={leaving} onDismiss={() => achievementToasts.dismiss()} onOpen={() => {
          // the journal, on the rarest of the group
          const items = groupItems(queue.group);
          const top = items.reduce((best, item) => (item.points > best.points ? item : best), items[0]);
          const action = top ? achievementToastOpen(top.id) : null;
          if (action) dispatch(action);
          achievementToasts.dismiss();
        }} />
      ) : (
        <AchievementToast key={queue.current} id={queue.current} leaving={leaving} onDismiss={() => achievementToasts.dismiss()} onOpen={() => {
          const action = achievementToastOpen(queue.current ?? "");
          if (action) dispatch(action);
          achievementToasts.dismiss();
        }} />
      )}
    </div>
  );
}
