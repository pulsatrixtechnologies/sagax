// My profile's Analytics tab (My profile v2, lot 13 [M-20261207-034]): the person's own figures over a range of 7,
// 30 or 90 days, like a bot page's Analytics tab, in the order of the approved mock-up: the tiles, then the
// per-day activity, then the bots. What shows is src/lib/my-analytics.ts; the range switch and the per-day chart
// are the bot page's own pieces (BotAnalyticsSection), so nothing is drawn twice.
//
// Three sources, the person's own only: GET /api/me/usage (their turns and nothing else), the routine runs the app
// holds (the Routines page's own success rule) and the achievements snapshot (the streak). "Tasks finished" from the
// mock-up has no source and is not drawn. A tile whose figure has no real value is not drawn.
import { useEffect, useMemo, useState } from "react";
import { Bot, Clock, Flame, MessagesSquare, Repeat2 } from "lucide-react";

import { t } from "@/lib/i18n";
import { myAnalytics, myAnalyticsRange, MY_ANALYTICS_DAYS, type MyAnalyticsDays, type MyUsageAnswer } from "@/lib/my-analytics";
import { useStoreSelector } from "@/state/store-selector";
import { api } from "@/state/store";
import type { LocaleKey } from "@/locales";
import type { AchievementSnapshot } from "../../../../shared/achievements";
import { RollingNumber } from "@/components/RollingNumber";
import { cn } from "@/lib/cn";
import { usageLocale } from "@/lib/usage-personal";
import { SEGMENTS, segment } from "../../bot-settings/BotAnalyticsSection";
import { PageBody } from "../../content-page";
import { CardRow, ProfileCard, PROFILE_CARD_BOX } from "../../profile-card";
import { PILL } from "../../SettingsPrimitives";

/** The range labels of a bot page's switch, for the same three ranges. */
const RANGE_LABEL: Record<MyAnalyticsDays, LocaleKey> = {
  7: "botProfile.analytics.range7",
  30: "botProfile.analytics.range30",
  90: "botProfile.analytics.range90",
};

/** A count as the reader writes it (Quebec French for French, as the app's own counters). */
function formatCount(value: number): string {
  return new Intl.NumberFormat(usageLocale()).format(value);
}

/** Hours as the app's own "hours saved" writes them: one decimal, then " h". */
function formatHours(value: number): string {
  return `${new Intl.NumberFormat(usageLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(value)} h`;
}

/** "Nov 6", "6 nov." : a day of the chart, in the reader's own format. The key is already the server's calendar
 * day, so it is drawn in UTC, as the bot page's chart does. */
function dayLabel(key: string): string {
  const [year, month, day] = key.split("-").map(Number);
  if (!year || !month || !day) return key;
  try {
    return new Intl.DateTimeFormat(usageLocale(), { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(year, month - 1, day)));
  } catch {
    return key;
  }
}

/** One tile of the figures row: the figure, then what it counts, under it. */
function Tile({ icon, value, label, testId }: { icon: React.ReactNode; value: string; label: string; testId: string }) {
  return (
    <div data-my-analytics-tile={testId} className={cn("flex min-w-0 flex-col gap-1 px-4 py-3", PROFILE_CARD_BOX)}>
      <span aria-hidden="true" className="flex size-8 items-center justify-center rounded-lg bg-ink/[0.06] text-ink-secondary [&>svg]:size-4">{icon}</span>
      <span className="tabular-nums text-[22px] font-semibold leading-7 text-ink"><RollingNumber value={value} /></span>
      <span className="text-[13px] leading-[18px] text-ink-secondary">{label}</span>
    </div>
  );
}

/** The per-day activity chart: the bot page's own bars, one per day, labelled with the same day format. */
function ActivityChart({ series, metric }: { series: Array<{ day: string; messages: number }>; metric: string }) {
  const top = Math.max(0, ...series.map((point) => point.messages));
  const count = series.length;
  const picks = count === 0 ? [] : count === 1 ? [0] : count === 2 ? [0, 1] : [0, Math.floor((count - 1) / 2), count - 1];
  const labels = picks.map((index) => ({ key: series[index]!.day, label: dayLabel(series[index]!.day) }));
  return (
    <div data-my-analytics-chart="" className="flex flex-col gap-1.5 px-4 py-3">
      <div role="img" aria-label={t("botProfile.analytics.perDay", { metric })} className="flex h-24 w-full items-end gap-[3px] border-b border-hairline text-accent">
        {series.map((point) => (
          <div key={point.day} title={`${dayLabel(point.day)} · ${formatCount(point.messages)}`} className="flex h-full min-w-0 flex-1 items-end justify-center">
            <div className="w-full max-w-[40px] rounded-t-[4px] bg-current" style={{ height: top > 0 ? `${Math.max(point.messages > 0 ? 3 : 0, (point.messages / top) * 100)}%` : "0%" }} />
          </div>
        ))}
      </div>
      <div aria-hidden="true" className="flex h-4 justify-between text-[11px] leading-4 text-ink-tertiary">
        {labels.map(({ key, label }) => <span key={key} className="whitespace-nowrap tabular-nums">{label}</span>)}
      </div>
    </div>
  );
}

interface Loaded { attempt: number; data: MyUsageAnswer | null; error: string | null }

export function AnalyticsTab({ snapshot }: { snapshot: AchievementSnapshot | null }) {
  const [days, setDays] = useState<MyAnalyticsDays>(30);
  const [attempt, setAttempt] = useState(0);
  // One answer per range: switching back shows the last one while the new request runs, a first visit shows "..." until it lands.
  const [answers, setAnswers] = useState<Partial<Record<MyAnalyticsDays, Loaded>>>({});
  const runs = useStoreSelector((state) => state.routineRuns);
  const bots = useStoreSelector((state) => state.bots);

  useEffect(() => {
    let live = true;
    const range = myAnalyticsRange(days);
    const query = `from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}&groupBy=day`;
    api<MyUsageAnswer>(`/api/me/usage?${query}`).then(
      (data) => { if (live) setAnswers((all) => ({ ...all, [days]: { attempt, data, error: null } })); },
      (failure: unknown) => {
        if (!live) return;
        const message = failure instanceof Error ? failure.message : String(failure);
        setAnswers((all) => ({ ...all, [days]: { attempt, data: all[days]?.data ?? null, error: message } }));
      },
    );
    return () => { live = false; };
  }, [days, attempt]);

  const answer = answers[days];
  const retrying = Boolean(answer?.error) && answer!.attempt !== attempt;
  const loading = !answer || retrying;

  const analytics = useMemo(() => myAnalytics({
    days,
    usage: answer?.data ?? null,
    runs,
    streak: snapshot?.streak ?? null,
  }), [answer, days, runs, snapshot]);

  // The bot's name for a row whose id the directory could not name: the ledger's label, else the id.
  const botName = (botId: string, fallback: string) => bots.find((bot) => bot.id === botId)?.name || fallback;
  const messagesLabel = t("botProfile.analytics.messages");
  const hourLabel = t("myProfile.analytics.hoursWorked");
  const streakLabel = t("achievements.streak", { days: analytics.streak ?? 0 });

  const tiles: Array<{ icon: React.ReactNode; value: string; label: string; testId: string }> = [];
  if (analytics.messages !== null) tiles.push({ icon: <MessagesSquare />, value: formatCount(analytics.messages), label: t("myProfile.analytics.messagesIn", { days }), testId: "messages" });
  if (analytics.hours !== null) tiles.push({ icon: <Clock />, value: formatHours(analytics.hours), label: hourLabel, testId: "hours" });
  if (analytics.runs.rate !== null) tiles.push({ icon: <Repeat2 />, value: `${analytics.runs.rate} %`, label: t("myProfile.analytics.routinesSucceededOf", { succeeded: analytics.runs.succeeded, total: analytics.runs.total }), testId: "routines" });
  if (analytics.streak !== null) tiles.push({ icon: <Flame />, value: formatCount(analytics.streak), label: streakLabel, testId: "streak" });

  // The empty state is a real answer with nothing in it: the server replied, and the person has no turn, no bot and
  // no settled run. A read that failed is an error, never an empty state, and a card of zeros is never drawn.
  const empty = !loading && !answer?.error && analytics.messages !== null && analytics.messages === 0 && analytics.bots.length === 0 && analytics.runs.total === 0;

  return (
    <PageBody data-my-profile-sections="">
      <div data-my-profile-section="analytics" className="flex min-w-0 flex-col gap-3" data-my-analytics="" aria-busy={loading || undefined}>
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-3 px-1">
          <div role="group" aria-label={t("botProfile.analytics.rangeAria")} data-my-analytics-range-switch="" className={SEGMENTS}>
            {MY_ANALYTICS_DAYS.map((option) => (
              <button
                key={option}
                type="button"
                data-my-analytics-days={option}
                aria-pressed={option === days}
                onClick={() => setDays(option)}
                className={segment(option === days)}
              >
                {t(RANGE_LABEL[option])}
              </button>
            ))}
          </div>
        </div>

        {answer?.error && !retrying && (
          <div role="note" data-my-analytics-error="" className="flex min-w-0 flex-wrap items-center gap-3 px-1 text-[13px] leading-[18px] text-ink-secondary">
            <span className="min-w-0 flex-1">{t("botProfile.analytics.error", { message: answer.error })}</span>
            <button type="button" className={PILL} onClick={() => setAttempt((value) => value + 1)}>{t("botProfile.retry")}</button>
          </div>
        )}

        {empty ? (
          <div data-my-analytics-empty="" className={cn("px-4 py-6 text-center text-[13px] leading-[18px] text-ink-secondary", PROFILE_CARD_BOX)}>
            {t("myProfile.analytics.empty")}
          </div>
        ) : (
          <>
            {tiles.length > 0 && (
              <div data-my-analytics-tiles="" className="grid gap-2.5 [grid-template-columns:repeat(auto-fit,minmax(min(100%,170px),1fr))]">
                {tiles.map((tile) => <Tile key={tile.testId} {...tile} />)}
              </div>
            )}

            <ProfileCard title={t("myProfile.analytics.activity", { days })} groupId="my-profile.analytics.activity">
              {loading
                ? <div data-my-analytics-pending="" className="flex min-h-[44px] items-center px-4 py-2 text-[13px] leading-[18px] text-ink-secondary">{"..."}</div>
                : <ActivityChart series={analytics.series} metric={messagesLabel} />}
            </ProfileCard>

            <ProfileCard title={t("myProfile.analytics.byBot")} groupId="my-profile.analytics.byBot"
              // what the figures are, said once under the heading, so no row repeats it
              accessory={analytics.hours !== null ? <span data-my-analytics-hours-note="" className="shrink-0 text-[13px] leading-[18px] text-ink-secondary">{t("myProfile.analytics.botHoursNote")}</span> : undefined}>
              {analytics.bots.length === 0 && !loading ? (
                <div data-my-analytics-no-bots="" className="flex min-h-[44px] items-center px-4 py-2 text-[13px] leading-[18px] text-ink-secondary">{t("myProfile.analytics.noBots")}</div>
              ) : analytics.bots.map((bot) => (
                <CardRow
                  key={bot.botId}
                  rowId={bot.botId}
                  icon={<Bot />}
                  label={botName(bot.botId, bot.name)}
                  state={[
                    t("myProfile.analytics.botFigures", { messages: formatCount(bot.turns), percent: bot.percent }),
                    // the hours are that bot's own; the heading above says what they are
                    bot.hours !== null ? formatHours(bot.hours) : "",
                  ].filter(Boolean).join(" · ")}
                />
              ))}
            </ProfileCard>
          </>
        )}
      </div>
    </PageBody>
  );
}