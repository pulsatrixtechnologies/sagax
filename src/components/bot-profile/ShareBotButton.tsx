// The profile page's round Share button and its popover, Grok Bot style
// (2026-11-06): "Share this Bot" with Copy link at the right, a field that
// adds people or groups from the organization directory, then "Who has
// access": the owner, and each person or team with its
// level (the last choice removes the access). Same grants and calls as the
// Sharing section (useBotSharing + useGrantEditor, GET/PUT/DELETE
// /api/bots/:id/grants); the server decides who may change what.
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { Building2, Check, Link2, Loader2, Lock, Share2, UserPlus, Users, X } from "lucide-react";

import { AnchoredPopover } from "../AnchoredPopover";
import { PILL, PillSelect, PLAIN_FIELD } from "../SettingsPrimitives";
import { grantEditable, levelLabel, useGrantEditor } from "../bot-settings/GrantEditor";
import { visibilityFromForm } from "../bot-settings/VisibilitySection";
import { useBotSharing } from "../bot-settings/SharingSection";
import { usePopoverDismiss } from "@/hooks/use-popover-dismiss";
import { api, type Bot, type ConfigStatus } from "@/state/store";
import { useStoreFields } from "@/state/store-selector";
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { cn } from "@/lib/cn";
import { CIRCLE_CLOSE_BUTTON, CIRCLE_ICON } from "@/lib/circle-button";
import { copyText } from "@/lib/copy-text";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { copiedBotUrl } from "@/lib/thread-refs";
import { initialsOf } from "@/lib/page-share-plan";
import { personLabel } from "@/lib/human-label";
import { personAvatarSrc } from "@/lib/profile-management";
import { permissionMissingText } from "@/lib/permissions";
import { readableError } from "@/lib/plain-error";
import { usePerspicaxOrg, type GrantLevel, type OrgDirectoryPerson } from "@/lib/perspicax-org";
import { accessModeOf, sharePillKind, type AccessMode } from "@/lib/bot-sharing";
import { markShareTeamIntroSeen, shareTeamIntroSeen } from "@/lib/share-team-intro";
import { canEditBotField } from "@/lib/bot-capabilities";
import { viewerOwnsBot } from "@/lib/primary-bot";
import { viewerActorId } from "@/lib/viewer";

type Containing = { contains(target: unknown): boolean };

/** How long "Copied" stays on the Copy link pill. */
const COPIED_MS = 1500;

/** The last choice of a grant's level select. */
const REMOVE = "remove";

const ROW = "flex min-h-[48px] min-w-0 items-center gap-3 py-1.5";

/** The chat header's pill: raised ground, the circle hairline, the UI motion. */
const SHARE_PILL = "inline-flex h-9 items-center gap-1.5 rounded-full bg-raised py-0 pl-3 pr-3.5 text-[14px] leading-5 text-ink shadow-[inset_0_0_0_1px_var(--circle-ring)] hover:bg-raised-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60";
const SHARE_PILL_MOTION = "transition-colors duration-ui ease-out-quint motion-reduce:transition-none";

const ACCESS_LABEL: Record<AccessMode, LocaleKey> = {
  onlyYou: "botProfile.share.access.onlyYou",
  people: "botProfile.share.access.people",
  everyone: "botProfile.share.access.everyone",
  admins: "botProfile.share.access.admins",
};

const ACCESS_DETAIL: Record<AccessMode, LocaleKey> = {
  onlyYou: "botProfile.share.access.onlyYouDetail",
  people: "botProfile.share.access.peopleDetail",
  everyone: "botProfile.share.access.everyoneDetail",
  admins: "botProfile.share.access.adminsDetail",
};

const ACCESS_ICON = { onlyYou: Lock, people: Users, everyone: Building2, admins: Building2 } as const;

/** The stored list as text (one address per line), however the wire wrote
 * it: { people } today, older copies of a bot may differ. */
function storedAddresses(visibility: Bot["visibility"]): string {
  const list: unknown[] = visibility && typeof visibility === "object" && Array.isArray((visibility as { people?: unknown[] }).people)
    ? (visibility as { people: unknown[] }).people
    : [];
  return list.filter((entry): entry is string => typeof entry === "string").join("\n");
}

/** "Only you" is the private state. It is not a value the server stores, so
 * it stays selectable only while the bot is still private. */
function accessChoices(current: AccessMode): AccessMode[] {
  const all: AccessMode[] = ["onlyYou", "people", "everyone", "admins"];
  return current === "onlyYou" ? all : all.filter((mode) => mode !== "onlyYou");
}

/** The pill's wrapper, the popover, and any list a select inside the popover
 * opened (portalled to <body>, named by its trigger's aria-controls) all
 * count as inside: a press there leaves the popover open. */
function useShareDismissRoot(trigger: RefObject<HTMLElement | null>, popover: RefObject<HTMLElement | null>): RefObject<Containing | null> {
  return useMemo(
    () => ({
      get current(): Containing {
        return {
          contains: (target: unknown) => {
            if (trigger.current?.contains(target as Node) || popover.current?.contains(target as Node)) return true;
            const closest = (target as Partial<Element> | null)?.closest;
            if (typeof closest !== "function") return false;
            const list = closest.call(target, "[data-anchored-popover][id]");
            const id = list?.getAttribute("id");
            if (!id || !popover.current) return false;
            return [...popover.current.querySelectorAll("[aria-controls]")].some((node) => node.getAttribute("aria-controls") === id);
          },
        };
      },
    }) as RefObject<Containing | null>,
    [trigger, popover],
  );
}

function Avatar({ name, url, team }: { name: string; url?: string | undefined; team?: boolean }) {
  if (url) return <img src={url} alt="" className="size-8 shrink-0 rounded-full object-cover" />;
  return (
    <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-full bg-control text-[12px] text-ink-secondary">
      {team ? <Users size={14} /> : initialsOf(name)}
    </span>
  );
}

/** A person's second line: login, and the address when it says more. */
function personDetail(person: Pick<OrgDirectoryPerson, "login" | "email"> | undefined): string {
  if (!person) return "";
  const email = person.email && person.email !== person.login ? person.email : "";
  return [person.login, email].filter(Boolean).join(" · ");
}

function teamDetail(count: number): string {
  return `${t("botSettings.sharing.teams")} · ${t("botSettings.sharing.teamMembers", { count })}`;
}

function Row({ avatar, title, detail, children, ...data }: {
  avatar: ReactNode;
  title: ReactNode;
  detail?: string;
  children?: ReactNode;
  [marker: `data-${string}`]: string | boolean | undefined;
}) {
  return (
    <li className={ROW} {...data}>
      {avatar}
      <div className="min-w-0 flex-1">
        <div className="truncate text-[14px] leading-5 text-ink">{title}</div>
        {detail && <div className="truncate text-[12px] leading-4 text-ink-secondary">{detail}</div>}
      </div>
      {children !== undefined && <div className="flex shrink-0 items-center gap-1.5">{children}</div>}
    </li>
  );
}

function ShareTitle({ bot, titleId }: { bot: Bot; titleId: string }) {
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (copiedTimer.current) clearTimeout(copiedTimer.current); }, []);
  const copy = () => {
    void copyText(copiedBotUrl(bot.id)).then((result) => {
      if (result !== "copied") return;
      setCopied(true);
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(false), COPIED_MS);
    });
  };
  return (
    <div className="flex min-w-0 items-center gap-3">
      <h2 id={titleId} className="min-w-0 flex-1 truncate text-[15px] font-medium leading-5 text-ink">{t("botProfile.share.title")}</h2>
      <button type="button" onClick={copy} data-bot-share-copy className={cn(PILL, "shrink-0 gap-1.5")}>
        {copied ? <Check size={14} aria-hidden="true" className="text-success" /> : <Link2 size={14} aria-hidden="true" />}
        {copied ? t("botProfile.share.copied") : t("botProfile.share.copyLink")}
      </button>
    </div>
  );
}

/** Once per person, and only while an organization is connected. */
function TeamIntro({ viewerName, botName, onClose }: { viewerName: string; botName: string; onClose: () => void }) {
  return (
    <div data-bot-share-intro="" className="relative flex flex-col gap-2 rounded-2xl bg-raised p-3 pe-10">
      <button
        type="button"
        onClick={onClose}
        aria-label={t("common.close")}
        data-bot-share-intro-close=""
        className="absolute end-2 top-2 flex size-7 items-center justify-center rounded-full text-ink-secondary hover:bg-raised-hover motion-reduce:transition-none"
      >
        <X size={14} aria-hidden="true" />
      </button>
      <div className="flex items-center gap-1.5">
        <Avatar name={viewerName} />
        <Avatar name={botName} />
      </div>
      <div className="text-[14px] font-medium leading-5 text-ink">{t("botProfile.share.introTitle")}</div>
      <p className="text-[13px] leading-[18px] text-ink-secondary">{t("botProfile.share.introBody")}</p>
    </div>
  );
}

/** Who has access, on one row. Everyone and admins save at once. A people
 * list is saved only when it names someone: an empty list would become
 * admins on the server. "Only you" is not sent. */
function AccessModeRow({ bot, editable, search }: {
  bot: Bot;
  editable: boolean;
  search?: RefObject<HTMLInputElement | null>;
}) {
  const mode = accessModeOf(bot);
  const storedPeople = storedAddresses(bot.visibility);
  // An email audience includes server admins. Directory grants alone do not.
  const accessDetail = (option: AccessMode) => option === "people" && (bot.visibility || (!search && mode !== "people"))
    ? t("botSettings.visibility.people")
    : t(ACCESS_DETAIL[option]);
  const [editing, setEditing] = useState(false);
  const [people, setPeople] = useState(storedPeople);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setPeople(storedPeople);
    setEditing(false);
    setError(null);
  }, [bot.id, mode, storedPeople]);
  const Icon = ACCESS_ICON[mode];
  // Grants add access. Narrowing an organization audience requires a
  // visibility list, even when the directory is available.
  const showPeople = editable && (editing || (mode === "people" && (!search || !!storedPeople)));
  const save = async (next: Exclude<AccessMode, "onlyYou">) => {
    const value = visibilityFromForm(next, people);
    if (!value.ok) {
      setError(t("botSettings.visibility.needPeople"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api(`/api/bots/${bot.id}`, { method: "PATCH", body: JSON.stringify({ visibility: value.visibility }) });
      setEditing(false);
    } catch (cause) {
      setError(readableError(cause));
      setPeople(storedPeople);
      setEditing(false);
    } finally {
      setBusy(false);
    }
  };
  const choose = (next: AccessMode) => {
    setError(null);
    setEditing(false);
    if (next === "people") {
      if (!bot.visibility && search?.current) search.current.focus();
      else setEditing(true);
    } else if (next !== "onlyYou" && next !== mode) void save(next);
  };
  return (
    <li className={ROW} data-bot-share-access-mode={mode}>
      <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-full bg-control text-ink-secondary">
        <Icon size={14} />
      </span>
      <div className="min-w-0 flex-1">
        {editable ? (
          <PillSelect<AccessMode>
            value={mode}
            disabled={busy}
            ariaLabel={t("botProfile.share.whoHasAccess")}
            onChange={choose}
            leading={<Icon size={14} aria-hidden="true" />}
            options={accessChoices(mode).map((option) => ({
              value: option,
              label: t(ACCESS_LABEL[option]),
              hint: accessDetail(option),
            }))}
          />
        ) : (
          <div className="truncate text-[14px] leading-5 text-ink">{t(ACCESS_LABEL[mode])}</div>
        )}
        <div className="truncate text-[12px] leading-4 text-ink-secondary">{accessDetail(mode)}</div>
        {showPeople && (
          <>
            <textarea
              value={people}
              disabled={busy}
              onChange={(event) => { setPeople(event.target.value); setError(null); }}
              rows={3}
              placeholder={t("botSettings.visibility.peoplePlaceholder")}
              aria-label={t("botSettings.visibility.peopleLabel")}
              data-bot-share-people=""
              className={cn(PLAIN_FIELD, "mt-2")}
            />
            <button type="button" className={PILL} disabled={busy || people === storedPeople} onClick={() => void save("people")}>
              {t("botSettings.visibility.save")}
            </button>
          </>
        )}
        {error && <p role="alert" className="text-[12px] text-danger">{error}</p>}
      </div>
    </li>
  );
}

function SharePanel({ bot, directory, rows, administer, isOwner, mayShare, titleId, visibility }: ReturnType<typeof useBotSharing> & { bot: Bot; titleId: string; visibility: boolean }) {
  const state = useStoreFields("config");
  const org = usePerspicaxOrg();
  const { grants, administer: rights, levels, query, setQuery, busy, error, candidates, canAdd, put, remove } = useGrantEditor({
    botId: bot.id,
    ...(bot.ownerUserId ? { ownerId: bot.ownerUserId } : {}),
    initialGrants: rows,
    initialAdminister: administer,
    directory,
  });
  const [picked, setPicked] = useState<Record<string, GrantLevel>>({});
  const [introGone, setIntroGone] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => { searchRef.current?.focus(); }, []);

  const people = useMemo(() => new Map((directory?.people ?? []).map((person) => [person.principalId.toLowerCase(), person])), [directory]);
  const teams = useMemo(() => new Map((directory?.teams ?? []).map((team) => [team.id, team])), [directory]);
  const ownerId = bot.ownerUserId?.toLowerCase();
  const owner = ownerId ? people.get(ownerId) : undefined;
  const viewer = state.config?.viewer;
  const profile = state.config?.profile;
  const ownerName = owner?.name || (isOwner || !ownerId ? personLabel(viewer?.name, profile?.name) : personLabel(undefined, ownerId));
  const ownerDetail = owner ? personDetail(owner) : isOwner || !ownerId ? (viewer?.email || profile?.email || "") : "";
  const ownerAvatar = personAvatarSrc(owner?.avatarUrl) ?? (isOwner || !ownerId ? personAvatarSrc(profile?.avatarUrl) : undefined);
  const shown = grants.filter((grant) => grant.target.toLowerCase() !== `user:${ownerId ?? ""}`);
  const searchable = Boolean(rights) && canAdd && !(directory !== null && directory.people.length === 0 && !(directory.teams ?? []).length);
  const orgConnected = org !== null;
  const showSearch = orgConnected && searchable;
  const showIntro = orgConnected && !introGone && !shareTeamIntroSeen();

  const detailOf = (target: string, kind: "user" | "team"): string => {
    const id = target.slice(target.indexOf(":") + 1);
    if (kind === "team") {
      const team = teams.get(id);
      return team ? teamDetail(team.members.length) : t("botSettings.sharing.teams");
    }
    return personDetail(people.get(id.toLowerCase()));
  };

  return (
    <div className="flex flex-col gap-3">
      <ShareTitle bot={bot} titleId={titleId} />
      {showIntro && (
        <TeamIntro
          viewerName={ownerName}
          botName={bot.name}
          onClose={() => { markShareTeamIntroSeen(); setIntroGone(true); }}
        />
      )}

      {showSearch ? (
        <div className="flex flex-col gap-1">
          <input
            ref={searchRef}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("botProfile.share.addPeople")}
            title={t("botSettings.sharing.search")}
            aria-label={t("botSettings.sharing.searchPeopleTeams")}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            maxLength={200}
            data-bot-share-search
            className={PLAIN_FIELD}
          />
          {rights && !rights.any && <p className="px-1 text-[12px] leading-4 text-ink-secondary">{t("botSettings.sharing.manager")}</p>}
          {query.trim() && candidates.length === 0 && <p className="px-1 py-1 text-[12px] leading-4 text-ink-secondary" data-bot-share-no-results>{t("botSettings.sharing.noMatch")}</p>}
          {candidates.length > 0 && (
            <ul className="flex flex-col" data-bot-share-results aria-label={t("botSettings.sharing.searchPeopleTeams")}>
              {candidates.map((candidate) => {
                const level = picked[candidate.target] ?? "use";
                const detail = candidate.kind === "team"
                  ? teamDetail(candidate.count ?? 0)
                  : personDetail({ login: candidate.detail ?? "", ...(candidate.email ? { email: candidate.email } : {}) });
                return (
                  <Row
                    key={candidate.target}
                    data-bot-share-candidate={candidate.target}
                    avatar={<Avatar name={candidate.label} team={candidate.kind === "team"} url={personAvatarSrc(candidate.avatarUrl)} />}
                    title={candidate.label}
                    detail={detail}
                  >
                    <PillSelect<GrantLevel>
                      value={level}
                      ariaLabel={`${t("botSettings.sharing.level")} · ${candidate.label}`}
                      disabled={busy !== null}
                      onChange={(next) => setPicked((current) => ({ ...current, [candidate.target]: next }))}
                      options={levels.map((option) => ({ value: option, label: levelLabel(option) }))}
                    />
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void put(candidate.target, level)}
                      data-bot-share-add
                      className={cn(PILL, "shrink-0 gap-1")}
                    >
                      {busy === candidate.target ? <Loader2 size={12} aria-hidden="true" className="animate-spin motion-reduce:animate-none" /> : <UserPlus size={12} aria-hidden="true" />}
                      {t("botSettings.sharing.add")}
                    </button>
                  </Row>
                );
              })}
            </ul>
          )}
        </div>
      ) : orgConnected ? (
        <p className="px-1 text-[12px] leading-4 text-ink-secondary" data-bot-share-status>
          {t(!rights ? "botSettings.sharing.ownerOnly" : !canAdd ? "botSettings.sharing.noAnchor" : "botSettings.sharing.noDirectory")}
        </p>
      ) : null}

      <div className="flex flex-col gap-1">
        <div className="px-1 text-[13px] font-normal leading-[18px] text-ink-secondary">{t("botProfile.share.whoHasAccess")}</div>
        <ul className="flex flex-col" aria-label={t("botProfile.share.whoHasAccess")} data-bot-share-access>
          <AccessModeRow bot={{ ...bot, grants }} editable={visibility} {...(showSearch ? { search: searchRef } : {})} />
          <Row
            {...(ownerId ? { "data-grant": `user:${ownerId}` } : {})}
            data-bot-share-owner
            avatar={<Avatar name={ownerName} url={ownerAvatar} />}
            title={isOwner ? <>{ownerName} <span className="text-ink-secondary">{t("botProfile.share.you")}</span></> : ownerName}
            {...(ownerDetail ? { detail: ownerDetail } : {})}
          >
            <span className="px-2.5 text-[13px] text-ink-secondary">{t("botProfile.share.owner")}</span>
          </Row>
          {shown.map((grant) => {
            const editable = grantEditable(grant, rights);
            const detail = detailOf(grant.target, grant.kind);
            return (
              <Row
                key={grant.target}
                data-grant={grant.target}
                avatar={<Avatar name={grant.label} team={grant.kind === "team"} url={grant.kind === "user" ? personAvatarSrc(people.get(grant.target.slice(5).toLowerCase())?.avatarUrl) : undefined} />}
                title={grant.label}
                {...(detail || grant.disabled ? { detail: [grant.disabled ? t("botSettings.sharing.disabled") : "", detail].filter(Boolean).join(" · ") } : {})}
              >
                {busy === grant.target && <Loader2 size={12} aria-hidden="true" className="animate-spin text-ink-secondary motion-reduce:animate-none" />}
                {editable ? (
                  <PillSelect<GrantLevel | typeof REMOVE>
                    value={grant.level}
                    ariaLabel={`${t("botSettings.sharing.level")} · ${grant.label}`}
                    disabled={busy !== null}
                    onChange={(next) => void (next === REMOVE ? remove(grant.target) : put(grant.target, next))}
                    options={[
                      ...levels.map((option) => ({ value: option, label: levelLabel(option) })),
                      { value: REMOVE, label: t("botProfile.share.remove") },
                    ]}
                  />
                ) : (
                  <span className="px-2.5 text-[13px] text-ink-secondary">{levelLabel(grant.level)}</span>
                )}
              </Row>
            );
          })}
        </ul>
        {shown.length === 0 && <p className="px-1 text-[12px] leading-4 text-ink-secondary">{t("botSettings.sharing.empty")}</p>}
      </div>

      <p className="px-1 text-[12px] leading-4 text-ink-secondary">{t("botSettings.sharing.notice")}</p>
      {isOwner && !mayShare && <p role="note" data-sharing-permission className="px-1 text-[12px] leading-4 text-ink-secondary">{permissionMissingText("sharing.grants")}</p>}
      {error && <p role="alert" className="px-1 text-[12px] text-danger">{error}</p>}
    </div>
  );
}

/** No organization directory: the title, Copy link, and the access row.
 * The people field stays hidden. */
function VisibilityOnly({ bot, titleId, editable }: { bot: Bot; titleId: string; editable: boolean }) {
  return (
    <div className="flex flex-col gap-3">
      <ShareTitle bot={bot} titleId={titleId} />
      <div className="flex flex-col gap-1">
        <div className="px-1 text-[13px] font-normal leading-[18px] text-ink-secondary">{t("botProfile.share.whoHasAccess")}</div>
        <ul className="flex flex-col" aria-label={t("botProfile.share.whoHasAccess")} data-bot-share-access>
          <AccessModeRow bot={bot} editable={editable} />
        </ul>
      </div>
    </div>
  );
}

/** Loads the directory and the grants only while the popover is open. */
function SharePopoverBody({ bot, titleId, grants, visibility }: { bot: Bot; titleId: string; grants: boolean; visibility: boolean }) {
  return (
    <div className="flex flex-col gap-4">
      {grants ? <GrantsPanel bot={bot} titleId={titleId} visibility={visibility} /> : <VisibilityOnly bot={bot} titleId={titleId} editable={visibility} />}
    </div>
  );
}

function GrantsPanel({ bot, titleId, visibility }: { bot: Bot; titleId: string; visibility: boolean }) {
  const sharing = useBotSharing(bot);
  // Rebuilt once the directory answers, so the rows carry its labels.
  return <SharePanel key={`${bot.id}:${sharing.directory ? "directory" : "loading"}`} {...sharing} bot={bot} titleId={titleId} visibility={visibility} />;
}

export function ShareBotButton({ bot, open, onOpenChange, style, className, grants = true, visibility = false, variant = "icon", anchor }: {
  bot: Bot;
  /** The people and groups (an organization server); false where only the access row is offered. */
  grants?: boolean;
  /** This viewer may set who can see the bot. */
  visibility?: boolean;
  /** Round icon on the profile. Pill in the chat header, right of the bot pill. */
  variant?: "icon" | "pill";
  /** Opened from elsewhere (a menu's row, lot D3b): no button of its own, the window under this element. */
  anchor?: RefObject<HTMLElement | null>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  style?: CSSProperties;
  className?: string;
}) {
  const ownAnchor = useRef<HTMLButtonElement>(null);
  const anchorRef = anchor ?? ownAnchor;
  const popoverRef = useRef<HTMLDivElement>(null);
  const popoverId = useId();
  const titleId = useId();
  const dismissRoot = useShareDismissRoot(anchorRef, popoverRef);
  usePopoverDismiss(open, dismissRoot, () => onOpenChange(false));
  // beside the crumb (Claude) it answers a press as the controls next to it (#11804)
  const pressed = useInterfaceLayout().top === "breadcrumb";
  const kind = sharePillKind(bot);
  const { label: pillLabel, Icon: PillIcon } = chatShareState(bot);

  return (
    <>
      {anchor ? null : <button
        ref={ownAnchor}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        onClick={() => onOpenChange(!open)}
        style={style}
        {...(variant === "pill"
          ? {
              "data-chat-share-pill": "",
              "data-share-pill": kind,
              "aria-label": t("chat.header.sharePill", { state: pillLabel }),
              title: pillLabel,
              className: cn(SHARE_PILL, pressed ? "ui-press" : SHARE_PILL_MOTION, open && "bg-raised-hover", className),
            }
          : {
              "data-bot-profile-share": "",
              "aria-label": t("botProfile.share"),
              title: t("botProfile.share"),
              className: cn(CIRCLE_CLOSE_BUTTON, className),
            })}
      >
        {variant === "pill"
          ? <><PillIcon size={14} aria-hidden="true" /><span data-share-pill-label="">{pillLabel}</span></>
          : <Share2 {...CIRCLE_ICON} aria-hidden="true" />}
      </button>}
      {open && (
        <AnchoredPopover
          anchorRef={anchorRef}
          popoverRef={popoverRef}
          align="end"
          gap={6}
          id={popoverId}
          role="dialog"
          aria-labelledby={titleId}
          data-bot-share-popover
          className="w-[420px] max-w-[calc(100vw-32px)] overflow-y-auto rounded-2xl border-[0.5px] border-border popover-surface bg-elevated p-4 text-ink shadow-xl"
        >
          <SharePopoverBody bot={bot} titleId={titleId} grants={grants} visibility={visibility} />
        </AnchoredPopover>
      )}
    </>
  );
}

/** Whether this viewer may share the bot from its conversation. */
export function chatShareOffered(bot: Bot, config: ConfigStatus | null | undefined): boolean {
  return canEditBotField(config, bot, "visibility") || viewerOwnsBot(bot, viewerActorId(config));
}

/** The pill's words and icon: who sees the bot (Private, Shared, Organization). */
export function chatShareState(bot: Bot): { label: string; Icon: (typeof ACCESS_ICON)[keyof typeof ACCESS_ICON] } {
  const kind = sharePillKind(bot);
  return {
    label: t(kind === "organization" ? "chat.header.organization" : kind === "shared" ? "chat.header.shared" : "chat.header.private"),
    Icon: ACCESS_ICON[kind === "organization" ? "everyone" : kind === "shared" ? "people" : "onlyYou"],
  };
}

/** The chat header's share pill. Same window as the profile's round button.
 * With `anchor`, the window alone, opened by its host (a menu's row). */
export function ChatSharePill({ bot, config, anchor, open: given, onOpenChange }: {
  bot: Bot;
  config: ConfigStatus | null | undefined;
  anchor?: RefObject<HTMLElement | null>;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [own, setOwn] = useState(false);
  const open = given ?? own;
  const setOpen = onOpenChange ?? setOwn;
  if (!chatShareOffered(bot, config)) return null;
  return (
    <ShareBotButton
      bot={bot}
      variant="pill"
      anchor={anchor}
      open={open}
      onOpenChange={setOpen}
      grants={Boolean(config?.viewer?.role)}
      visibility={canEditBotField(config, bot, "visibility")}
    />
  );
}
