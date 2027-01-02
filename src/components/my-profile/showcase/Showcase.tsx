// The showcase at the top of General (My profile v2, lot 6 [M-20261207-056],
// D-20261207-031). The level card sits inside it. Tiles follow the approved
// mock-up with the app's own card box and pill. Colleagues are a later lot:
// `editable` hides the editor, and this page always edits.
import { useEffect, useState } from "react";
import { AppWindow, Bot, Flame } from "lucide-react";

import { achievementById } from "../../../../shared/achievements-catalog";
import type { AchievementSnapshot } from "../../../../shared/achievements";
import { localized, useAchievements } from "@/lib/achievements";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { api } from "@/state/store";
import { useStoreSelector } from "@/state/store-selector";
import { achievementIcon } from "../../achievements/icons";
import { formatPoints } from "../../achievements/AchievementsPage";
import { PROFILE_CARD_BOX, ProfileCardLink } from "../../profile-card";
import { useProfileInnerBack } from "../ProfileViewFrame";
import { LevelCard } from "../MyProfilePage.tsx-parts/ProfileHead";
import { ShowcaseEditor } from "./ShowcaseEditor";
import { readShowcasePages, showcaseTiles, type ShowcaseBot, type ShowcasePage, type ShowcaseTile } from "./tiles";

export function Showcase({ snapshot, editable = true }: { snapshot: AchievementSnapshot; editable?: boolean }) {
  const live = useAchievements();
  const shown = live.status === "ready" && live.snapshot ? live.snapshot : snapshot;
  const bots = useStoreSelector((state) => state.bots);
  const [editor, setEditor] = useState(false);
  const [pages, setPages] = useState<ShowcasePage[] | null>(null);
  const pageId = shown.card?.showcase?.pageId;
  const needPages = editor || Boolean(pageId);
  useProfileInnerBack(() => {
    if (!editor) return false;
    setEditor(false);
    return true;
  });
  useEffect(() => {
    if (!needPages) return;
    let liveFetch = true;
    api<{ pages?: unknown }>("/api/pages")
      .then((body) => { if (liveFetch) setPages(readShowcasePages(body)); })
      .catch(() => { if (liveFetch) setPages([]); });
    return () => { liveFetch = false; };
  }, [needPages]);
  const unlocked = new Set(shown.items.filter((item) => item.unlockedAt).map((item) => item.id));
  const botRows: ShowcaseBot[] = bots.map((bot) => ({ id: bot.id, name: bot.name, title: bot.title, hidden: bot.hidden }));
  const tiles = showcaseTiles({
    showcase: shown.card?.showcase,
    streak: shown.streak,
    unlocked,
    bots: botRows,
    pages,
    now: Date.now(),
  });
  return (
    <section data-my-profile-showcase="" className="mt-[18px] flex flex-col gap-3.5 rounded-2xl border border-hairline/50 bg-panel p-4">
      <div className="flex items-center justify-between gap-2.5">
        <h3 className="min-w-0 text-[15px] font-semibold leading-5 text-ink">{t("myProfile.showcase.title")}</h3>
        {editable && (
          <ProfileCardLink data-my-profile-showcase-edit="" onClick={() => setEditor(true)}>
            {t("myProfile.showcase.edit")}
          </ProfileCardLink>
        )}
      </div>
      {tiles.length === 0
        ? <p data-my-profile-showcase-empty="" className="text-[13px] leading-[18px] text-ink-secondary">{t("myProfile.showcase.empty")}</p>
        : (
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,150px),1fr))] gap-2.5">
            {tiles.map((tile) => <ShowcaseTileView key={tileKey(tile)} tile={tile} />)}
          </div>
        )}
      <LevelCard snapshot={shown} className="mt-0" />
      {editable && editor && (
        <ShowcaseEditor snapshot={shown} bots={botRows} pages={pages} now={Date.now()} onClose={() => setEditor(false)} />
      )}
    </section>
  );
}

function tileKey(tile: ShowcaseTile): string {
  if (tile.kind === "streak") return "streak";
  return `${tile.kind}:${tile.id}`;
}

function ShowcaseTileView({ tile }: { tile: ShowcaseTile }) {
  const view = tileView(tile);
  const Icon = view.icon;
  return (
    <div data-my-profile-showcase-tile={tile.kind} data-my-profile-showcase-id={view.id} className={cn("flex min-w-0 flex-col items-center gap-1 px-3.5 py-3.5 text-center", PROFILE_CARD_BOX)}>
      <span aria-hidden="true" className={cn("flex size-8 items-center justify-center rounded-lg bg-ink/[0.06] text-ink-secondary", view.iconClass)}>
        <Icon size={16} />
      </span>
      <strong className="max-w-full min-w-0 truncate text-[14px] font-medium leading-5 text-ink" title={view.title}>{view.title}</strong>
      <span className="text-[12px] leading-4 text-ink-secondary">{view.caption}</span>
    </div>
  );
}

function tileView(tile: ShowcaseTile): { id: string; title: string; caption: string; icon: typeof Flame; iconClass?: string } {
  if (tile.kind === "streak") {
    return { id: "streak", title: t(tile.days === 1 ? "myProfile.showcase.streakDay" : "myProfile.showcase.streakDays", { days: tile.days }), caption: t("myProfile.showcase.streak"), icon: Flame, iconClass: "text-warning" };
  }
  if (tile.kind === "bot") {
    const caption = tile.title ? t("myProfile.showcase.botTitle", { title: tile.title }) : t("myProfile.showcase.bot");
    return { id: tile.id, title: tile.name, caption, icon: Bot };
  }
  if (tile.kind === "app") {
    return { id: tile.id, title: tile.title, caption: t("myProfile.showcase.app"), icon: AppWindow };
  }
  const item = achievementById(tile.id);
  const points = item ? formatPoints(item.points) : "";
  return {
    id: tile.id,
    title: item ? localized(item.name) : t("myProfile.showcase.achievement"),
    caption: t("myProfile.showcase.achievementPoints", { points }),
    icon: achievementIcon(item?.icon ?? "Trophy"),
  };
}
