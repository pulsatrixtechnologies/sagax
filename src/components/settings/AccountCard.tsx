// Settings > General > Account: the account card, exactly the reference's
// (#4457, the owner 2026-11-17, reference-wanted-2):
//
//   [avatar]  Name                           [Add account] [Sign out]
//             email [copy]
//   Team  <the organization signed in to>
//
// Nothing else in the card: a 44px avatar, 14px gap, 16px padding, the
// page's plain pill buttons (30px), the rows placed as measured on the
// reference (avatar 22px under the card's edge, Team 65px under its centre). On a solo install with no organization
// the Team row is hidden and the card is one row. The server's address and
// "Managed by your organization" are in the person's name tooltip
// (the address also stays on the Computer page). The name opens the
// Perspicax profile when available ("Edit in Perspicax", in the same tooltip).
//
// On an organization server (Pulsatrix Perspicax) the name and email are
// Perspicax's and read-only; the signed-in person changes their own photo
// from the avatar (OwnAvatarField: crop, then written to Perspicax as them,
// 2026-10-16). On a personal server the operator edits name, email and photo
// here; the action is Add account (the desktop server list) beside Sign out.
// Sign out is the desktop's server mode bridge (src/lib/launch.ts): it asks
// natively, signs out and returns to the launch screen, unchanged. About me
// is not here: the person's bots keep it (sagax_settings account.aboutMe).
import { useRef, useState } from "react";
import { SettingsChoiceBlocks } from "./SettingsChoiceBlocks";
import { Check, Copy, X } from "lucide-react";
import { openExternalLink } from "@/lib/app-links";
import { useCopyFeedback } from "@/lib/copy-text";
import { MENU_FIT_ROW, MENU_ROW, MENU_ROW_DANGER, MENU_SURFACE } from "@/components/menu-look";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { serverModeBridge } from "@/lib/launch";
import { forgetAllQuestionDrafts } from "@/lib/question-drafts";
import { clearAnimatedAvatar } from "@/lib/achievements";
import { usePerspicaxOrg } from "@/lib/perspicax-org";
import { managedProfile } from "@/lib/profile-management";
import { type ConfigStatus } from "@/state/store";
import { useStoreFields, useStoreDispatch } from "@/state/store-selector";
import { InitialsAvatar } from "../Avatar";
import { useDesktopWorkspace } from "../DesktopWorkspaceSwitcher";
import type { ServerModeState } from "../ServerModeSettings";
import { profileInitials, profileLabel } from "../SidebarProfileMenu";
import { OwnAvatarField, OwnAvatarStatusLine, ownPhotoControl, setOwnAvatarNotice, useOwnAvatarNotice } from "./OwnAvatarField";
import { AnchoredPopover, useAnchoredDismissRoot } from "@/components/AnchoredPopover";
import { usePopoverDismiss } from "@/hooks/use-popover-dismiss";

export type LockedServer = Extract<ServerModeState, { active: true }>;

function host(origin: string): string {
  try {
    return new URL(origin).host;
  } catch {
    return origin;
  }
}

/** The tooltip of the person's name: the server's
 * address, then "Managed by your organization" and, with a Perspicax
 * profile link, "Edit in Perspicax". */
export function accountServerDetails(input: { origin?: string | null; managed?: boolean; editable?: boolean }): string {
  const parts: string[] = [];
  if (input.origin) parts.push(t("settings.serverMode.connectedTo", { server: host(input.origin) }));
  if (input.managed) parts.push(t("settings.serverMode.managedShort"));
  if (input.managed && input.editable) parts.push(t("settings.profile.editInPerspicax"));
  return parts.join(" · ");
}

export function AccountCard({ lockedServer }: { lockedServer: LockedServer | null }) {
  const state = useStoreFields("config");
  const viewer = state.config?.viewer;
  const managed = managedProfile(viewer);
  const photo = ownPhotoControl(viewer);
  const operator = photo?.kind === "server";
  const [signOutFailed, setSignOutFailed] = useState(false);
  const photoStatus = useOwnAvatarNotice();
  // 2026-10-16: on an organization server the signed-in person changes their
  // own photo here; it is written to Perspicax as them (OwnAvatarField).
  const ownPhotoPrincipal = photo?.kind === "perspicax" ? photo.principalId : null;
  const workspace = useDesktopWorkspace();
  const organizationName = usePerspicaxOrg()?.org.name?.trim() || lockedServer?.orgName?.trim();

  const action = lockedServer || workspace.available
    ? (
      <>
        {workspace.available && <AddAccountButton workspace={workspace} />}
        {lockedServer && <SignOutButton onFailed={setSignOutFailed} />}
      </>
    )
    : null;
  const editUrl = managed?.url || null;
  const serverHost = lockedServer?.origin ? host(lockedServer.origin) : undefined;
  const details = accountServerDetails({ origin: lockedServer?.origin, managed: Boolean(managed), editable: Boolean(editUrl) });

  return (
    <div
      role="group"
      aria-label={t("settings.profile.title")}
      data-settings-card="general.account"
      className="@container"
    >
      {operator
        ? <OperatorIdentity action={action} details={details} serverHost={serverHost} />
        : (
          <ReadOnlyIdentity
            name={managed?.name || viewer?.name || ""}
            email={managed?.email || viewer?.email || ""}
            details={details}
            serverHost={serverHost}
            editUrl={editUrl}
            avatarUrl={managed?.avatarUrl}
            action={action}
            avatar={ownPhotoPrincipal ? (
              <OwnAvatarField
                principalId={ownPhotoPrincipal}
                avatarUrl={managed?.avatarUrl}
                initials={profileInitials({ name: managed?.name || viewer?.name || "", email: managed?.email || viewer?.email || "" })}
                onStatus={setOwnAvatarNotice}
              />
            ) : undefined}
          />
        )}
      {/* M-20261208-044: the current organization has its own line below the identity. */}
      {organizationName && (
        <div className="flex items-baseline gap-2 px-4 pb-3 pt-1 text-[13px] leading-[18px]" data-account-team="">
          <span className="text-ink-secondary">{t("settings.account.team")}</span>
          <span title={organizationName} className="min-w-0 truncate font-medium text-ink">{organizationName}</span>
        </div>
      )}
      <div className="px-4"><OwnAvatarStatusLine status={photoStatus} /></div>
      {signOutFailed && <p role="alert" className="px-4 pb-3 text-[12px] text-danger">{t("settings.serverMode.signOutFailed")}</p>}
      {workspace.error && <p role="alert" className="px-4 pb-3 text-[12px] text-danger">{workspace.error}</p>}
    </div>
  );
}

/** The email with its copy button. */
const EMAIL_ROW = "flex min-w-0 touch:min-h-11 items-center gap-1";

function EmailLine({ email }: { email: string }) {
  const { state, copy } = useCopyFeedback(email);
  if (!email) return null;
  return (
    <div className={EMAIL_ROW}>
      <SettingsChoiceBlocks zoneId="accountEmail" items={{
        email: <span className="truncate text-[13px] leading-[18px] text-ink-secondary">{email}</span>,
        copy: <CopyEmailButton state={state} copy={copy} />,
      }} />
    </div>
  );
}

function OperatorCopyEmail({ email }: { email: string }) {
  return <CopyEmailButton {...useCopyFeedback(email)} />;
}

function CopyEmailButton({ state, copy }: ReturnType<typeof useCopyFeedback>) {
  return (
    <button
      type="button"
      onClick={copy}
      aria-label={state === "failed" ? t("common.copyFailed") : state === "copied" ? t("settings.account.emailCopied") : t("settings.account.copyEmail")}
      title={t("settings.account.copyEmail")}
      className="flex size-6 shrink-0 touch:relative touch:after:absolute touch:after:size-11 touch:after:-inset-y-2.5 touch:after:-right-4 touch:[[data-ui-movable=copy]:first-child>&]:after:-left-4 items-center justify-center rounded-md text-ink-secondary hover:bg-hover hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
    >
      {state === "copied" ? <Check size={13} className="text-success" aria-hidden="true" /> : state === "failed" ? <X size={13} className="text-danger" aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
    </button>
  );
}

// M-20261208-044: keep the identity readable when the account actions need their own line.
const ACCOUNT_IDENTITY = "grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3.5 gap-y-2 px-4 py-[15px] text-left @min-[30rem]:flex";
const ACCOUNT_ACTIONS = "col-span-2 flex flex-wrap items-center justify-end gap-2 @min-[30rem]:ml-auto @min-[30rem]:shrink-0";

function ReadOnlyIdentity({ name, email, avatarUrl, avatar, action, details, serverHost, editUrl }: {
  name: string;
  /** The tooltip of the name: the server's address, "Managed by your organization", "Edit in Perspicax". */
  details: string;
  serverHost?: string;
  /** The person's profile in Perspicax: the name opens it. */
  editUrl: string | null;
  email: string;
  avatarUrl?: string;
  /** Replaces the picture (the person's own photo button). */
  avatar?: React.ReactNode;
  action: React.ReactNode;
}) {
  return (
    <div className={ACCOUNT_IDENTITY} data-testid="account-identity">
      {avatar ?? (avatarUrl ? (
        <img src={avatarUrl} alt="" width={44} height={44} className="size-11 shrink-0 rounded-full object-cover" />
      ) : (
        <InitialsAvatar initials={profileInitials({ name, email })} size={44} />
      ))}
      <div className="min-w-0 flex-1">
        {editUrl
          ? (
            <button
              type="button"
              title={details || undefined}
              data-account-server={serverHost}
              onClick={() => void openExternalLink(editUrl)}
              className="block max-w-full truncate rounded-sm text-left text-[13px] font-medium leading-[18px] text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
            >
              {profileLabel({ name, email })}
            </button>
          )
          : <div title={details || undefined} data-account-server={serverHost} className="truncate text-[13px] font-medium leading-[18px] text-ink">{profileLabel({ name, email })}</div>}
        <EmailLine email={email} />
      </div>
      {action && <div className={ACCOUNT_ACTIONS} data-account-action="">{action}</div>}
    </div>
  );
}

/** The reference card's pills, measured on it: 32px tall, 14px text, 12px
 * sides (the page's other pills stay 30px and 13px). */
const ACCOUNT_PILL = "h-8 px-3 text-[14px]";

/** Sign out of the organization server: the desktop asks for confirmation,
 * signs out and leaves this page. */
function SignOutButton({ onFailed }: { onFailed: (failed: boolean) => void }) {
  const [busy, setBusy] = useState(false);
  const leave = () => {
    const bridge = serverModeBridge(window.ogb);
    if (!bridge || busy) return;
    setBusy(true);
    onFailed(false);
    forgetAllQuestionDrafts();
    void bridge.leave().catch(() => onFailed(true)).finally(() => setBusy(false));
  };
  return (
    <button type="button" onClick={leave} disabled={busy} className={`ui-button ${ACCOUNT_PILL}`}>
      {t("settings.serverMode.signOut")}
    </button>
  );
}

/** "Add account": the desktop's own server list (native menu), where another
 * account or server is added or chosen. */
function AddAccountButton({ workspace }: { workspace: ReturnType<typeof useDesktopWorkspace> }) {
  return (
    <button
      type="button"
      aria-haspopup="menu"
      aria-expanded={workspace.open}
      onClick={workspace.openMenu}
      className={`ui-button ${ACCOUNT_PILL}`}
    >
      {t("settings.account.addAccount")}
    </button>
  );
}

function profilePhoto(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error(t("settings.profile.photoReadError")));
    reader.onload = () => {
      const image = new Image();
      image.onerror = () => reject(new Error(t("settings.profile.photoReadError")));
      image.onload = () => {
        const size = 256;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          reject(new Error(t("settings.profile.photoReadError")));
          return;
        }
        const scale = Math.max(size / image.width, size / image.height);
        const width = image.width * scale;
        const height = image.height * scale;
        ctx.drawImage(image, (size - width) / 2, (size - height) / 2, width, height);
        resolve(canvas.toDataURL("image/jpeg", 0.85));
      };
      image.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

/** The operator of a personal server: name, email and photo are this
 * server's own, saved as they are typed (PUT /api/config). */
function OperatorIdentity({ action, details, serverHost }: { action: React.ReactNode; details: string; serverHost?: string }) {
  const state = useStoreFields("config");
  const dispatch = useStoreDispatch();
  const fileRef = useRef<HTMLInputElement>(null);
  // A profile update from another window must not replace a field still being edited.
  const [draftName, setName] = useState<string>();
  const [draftEmail, setEmail] = useState<string>();
  const name = draftName ?? state.config?.profile?.name ?? "";
  const email = draftEmail ?? state.config?.profile?.email ?? "";
  const avatarUrl = state.config?.profile?.avatarUrl ?? "";
  const [menuOpen, setMenuOpen] = useState(false);
  const avatarRootRef = useRef<HTMLDivElement>(null);
  const avatarButtonRef = useRef<HTMLButtonElement>(null);
  const avatarMenuRef = useRef<HTMLElement | null>(null);
  usePopoverDismiss(menuOpen, useAnchoredDismissRoot(avatarRootRef, avatarMenuRef), () => setMenuOpen(false));

  const save = (next: { avatarUrl?: string } = {}) => {
    if (draftName === undefined && draftEmail === undefined && next.avatarUrl === undefined) return;
    const profile = {
      ...(draftName !== undefined && { name: name.trim() }),
      ...(draftEmail !== undefined && { email: email.trim().toLowerCase() }),
      ...next,
    };
    if (next.avatarUrl !== undefined) setOwnAvatarNotice({ kind: "busy" });
    void fetch("/api/config", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ profile }),
    })
      .then((r) => { if (!r.ok) throw new Error(t("settings.profile.photoSaveError")); return r.json(); })
      .then((config: ConfigStatus) => {
        if (!config.profile) throw new Error(t("settings.profile.photoSaveError"));
        if (next.avatarUrl === "") clearAnimatedAvatar();
        dispatch({ type: "profileSaved", profile: config.profile });
        setName((current) => current === draftName ? undefined : current);
        setEmail((current) => current === draftEmail ? undefined : current);
        setOwnAvatarNotice({ kind: "idle" });
      })
      .catch(() => setOwnAvatarNotice({ kind: "error", text: t("settings.profile.photoSaveError") }));
  };

  const choosePhoto = (file: File | undefined) => {
    if (!file) return;
    void profilePhoto(file).then(
      (url) => save({ avatarUrl: url }),
      () => setOwnAvatarNotice({ kind: "error", text: t("settings.profile.photoReadError") }),
    );
  };

  return (
    <div className={ACCOUNT_IDENTITY} data-testid="account-identity">
      <div ref={avatarRootRef} className="relative shrink-0">
        <button
          ref={avatarButtonRef}
          type="button"
          aria-label={t("settings.profile.changeAvatar")}
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((open) => !open)}
          className="flex size-11 items-center justify-center overflow-hidden rounded-full"
        >
          {avatarUrl ? <img src={avatarUrl} alt="" className="size-full object-cover" /> : <InitialsAvatar initials={profileInitials({ name, email })} size={44} />}
        </button>
        {menuOpen && (
          <AnchoredPopover anchorRef={avatarButtonRef} popoverRef={avatarMenuRef} role="menu" aria-label={t("settings.profile.changeAvatar")} gap={8} className={cn(MENU_SURFACE, MENU_FIT_ROW)}>
            <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); fileRef.current?.click(); }} className={MENU_ROW}>{t("settings.profile.uploadPhoto")}</button>
            {avatarUrl && <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); save({ avatarUrl: "" }); }} className={MENU_ROW_DANGER}>{t("settings.profile.removePhoto")}</button>}
          </AnchoredPopover>
        )}
        <input ref={fileRef} type="file" accept="image/*" className="hidden" aria-label={t("settings.profile.uploadAvatar")} onChange={(event) => { choosePhoto(event.target.files?.[0]); event.target.value = ""; }} />
      </div>
      <div className="min-w-0 flex-1" onKeyDown={(event) => {
        // Escape closes Settings before the browser can send the field's blur.
        if (event.key === "Escape" && !event.nativeEvent.isComposing && event.target instanceof HTMLInputElement) event.target.blur();
      }}>
        <input aria-label={t("settings.profile.name")} title={details || undefined} data-account-server={serverHost} value={name} onChange={(e) => setName(e.target.value)} onBlur={() => save()} placeholder={t("settings.profile.name")} className="w-full bg-transparent text-[13px] font-medium leading-[18px] text-ink placeholder:text-ink-secondary focus:outline-none" />
        <div className={EMAIL_ROW}>
          <SettingsChoiceBlocks zoneId="accountEmail" items={{
            email: <input type="email" aria-label={t("phone.signIn.email")} title={email || undefined} value={email} onChange={(e) => setEmail(e.target.value)} onBlur={() => save()} placeholder={t("settings.profile.emailPlaceholder")} className="min-w-[12ch] max-w-full touch:h-11 text-ellipsis bg-transparent text-[13px] leading-[18px] text-ink-secondary [field-sizing:content] placeholder:text-ink-secondary focus:outline-none" />,
            copy: email.trim() ? <OperatorCopyEmail email={email.trim()} /> : null,
          }} />
        </div>
      </div>
      {action && <div className={ACCOUNT_ACTIONS} data-account-action="">{action}</div>}
    </div>
  );
}
