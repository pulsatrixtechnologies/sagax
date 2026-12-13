// My profile's photo (My profile v2, lot 8 [M-20261207-056]): a click opens one
// menu for every person on their own profile. Upload an image, upload an
// animated avatar, or go back to initials. The crop is the account row's
// (OwnAvatarField). The mascot is a later lot and is not offered here.
import { useRef, useState } from "react";
import { Camera } from "lucide-react";
import { AnchoredPopover, useAnchoredDismissRoot } from "@/components/AnchoredPopover";
import { MENU_FIT_ROW, MENU_ROW, MENU_SURFACE } from "@/components/menu-look";
import { usePopoverDismiss } from "@/hooks/use-popover-dismiss";
import { avatarFileProblemText } from "@/components/appearance/AvatarSources";
import { saveProfileCard, useAchievements } from "@/lib/achievements";
import { CROP_ACCEPT } from "@/lib/avatar-crop";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import {
  announcePersonAvatar,
  animatedAvatarFile,
  animatedAvatarUploadFile,
  OwnAvatarError,
  removeOwnAvatar,
  saveOperatorAvatar,
  stillAvatarFile,
  withViewerAvatar,
} from "@/lib/person-avatars";
import { useStoreFields, useStoreDispatch } from "@/state/store-selector";
import { ConfirmDialog } from "../../ConfirmDialog";
import { PersonAvatar } from "../../MessageAuthor";
import { beginOwnAvatarCrop, ownAvatarErrorText, ownPhotoControl, setOwnAvatarNotice, type OwnAvatarStatus } from "../../settings/OwnAvatarField";
import { useProfilePerson } from "../useProfilePerson";

const PHOTO = 88;
const ANIMATED_ACCEPT = "image/gif,image/webp,image/png,image/apng";

/** The photo on the profile head, and the menu that changes it. */
export function ProfileAvatar() {
  const person = useProfilePerson();
  const state = useStoreFields("config");
  const dispatch = useStoreDispatch();
  const { snapshot, status } = useAchievements();
  const cardReady = status === "ready" && snapshot !== null;
  const animatedUrl = cardReady ? snapshot.card?.avatar?.animatedUrl : undefined;
  const animate = snapshot?.card?.avatar?.animate !== false;
  const viewer = state.config?.viewer;
  const control = ownPhotoControl(viewer);
  const still = control?.kind === "server" ? "profile" : "perspicax";
  const principalId = control?.kind === "perspicax" ? control.principalId : viewer?.principalId?.trim() ?? "";
  const hasPhoto = Boolean(person.avatarUrl || animatedUrl);

  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLElement | null>(null);
  const stillRef = useRef<HTMLInputElement>(null);
  const animatedRef = useRef<HTMLInputElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  usePopoverDismiss(menuOpen, useAnchoredDismissRoot(rootRef, menuRef), () => setMenuOpen(false));

  const note = (next: OwnAvatarStatus) => setOwnAvatarNotice(next);
  const fail = (error: unknown) => note({ kind: "error", text: ownAvatarErrorText(error) });

  const chooseStill = (file: File | undefined) => {
    if (!file) return;
    setMenuOpen(false);
    if (!stillAvatarFile(file)) {
      note({ kind: "error", text: t("myProfile.avatar.type") });
      return;
    }
    note({ kind: "idle" });
    beginOwnAvatarCrop({ file, principalId, still, returnTo: "profile", dispatch });
  };

  const chooseAnimated = (file: File | undefined) => {
    if (!file || !cardReady) return;
    setMenuOpen(false);
    const prepared = animatedAvatarUploadFile(file);
    const problem = avatarFileProblemText(prepared);
    if (!animatedAvatarFile(prepared) || problem) {
      note({ kind: "error", text: problem ?? t("myProfile.avatar.animatedType") });
      return;
    }
    note({ kind: "idle" });
    beginOwnAvatarCrop({ file: prepared, principalId, still, returnTo: "profile", animated: prepared, dispatch });
  };

  const revert = () => {
    setConfirm(false);
    note({ kind: "busy" });
    void (async () => {
      try {
        if (person.avatarUrl) {
          if (still === "profile") {
            const saved = await saveOperatorAvatar({ name: state.config?.profile?.name, email: state.config?.profile?.email }, "");
            dispatch({ type: "profileSaved", profile: saved });
          } else {
            const url = await removeOwnAvatar();
            const change = { principalId, avatarUrl: url };
            const config = state.config;
            const next = config ? withViewerAvatar(config, change) : config;
            if (next && next !== config) dispatch({ type: "configStatus", config: next });
            announcePersonAvatar(change);
          }
        }
        if (animatedUrl) {
          const wrote = await saveProfileCard({ avatar: { animatedUrl: null } });
          if (!wrote) throw new OwnAvatarError("avatar_unreachable");
        }
        note({ kind: "done", text: t("myProfile.avatar.removed") });
      } catch (error) {
        fail(error);
      }
    })();
  };

  const label = t("myProfile.avatar.change");
  const row = "h-auto items-start py-1.5";
  return (
    <div ref={rootRef} className="relative size-[88px] shrink-0">
      <button
        ref={buttonRef}
        type="button"
        data-my-profile-avatar=""
        onClick={() => setMenuOpen((open) => !open)}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        className="group relative flex size-[88px] items-center justify-center overflow-hidden rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
      >
        <PersonAvatar
          avatarUrl={person.avatarUrl}
          initials={person.initials}
          size={PHOTO}
          motion="profile"
          animatedUrl={animatedUrl ?? null}
          animate={animate}
        />
        <span aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-full bg-black/45 text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 motion-reduce:transition-none">
          <Camera size={24} />
        </span>
      </button>
      {menuOpen && (
        <AnchoredPopover anchorRef={buttonRef} popoverRef={menuRef} role="menu" aria-label={label} gap={8} data-my-profile-avatar-menu="" className={cn(MENU_SURFACE, MENU_FIT_ROW)}>
          <button type="button" role="menuitem" data-my-profile-avatar-upload="" onClick={() => stillRef.current?.click()} className={cn(MENU_ROW, row)}>
            <span className="flex min-w-0 flex-col">
              <span>{t("myProfile.avatar.upload")}</span>
              <span className="text-[12px] leading-4 text-ink-secondary">{t("myProfile.avatar.uploadHint")}</span>
            </span>
          </button>
          {cardReady && (
            <button type="button" role="menuitem" data-my-profile-avatar-animated="" onClick={() => animatedRef.current?.click()} className={cn(MENU_ROW, row)}>
              <span className="flex min-w-0 flex-col">
                <span>{t("myProfile.avatar.animated")}</span>
                <span className="text-[12px] leading-4 text-ink-secondary">{t("myProfile.avatar.animatedHint")}</span>
              </span>
            </button>
          )}
          {hasPhoto && (
            <button type="button" role="menuitem" data-my-profile-avatar-initials="" onClick={() => { setMenuOpen(false); setConfirm(true); }} className={cn(MENU_ROW, row)}>
              {t("myProfile.avatar.initials")}
            </button>
          )}
        </AnchoredPopover>
      )}
      <input ref={stillRef} type="file" accept={CROP_ACCEPT} hidden data-my-profile-avatar-file="image" aria-label={t("myProfile.avatar.upload")} onChange={(event) => { chooseStill(event.target.files?.[0]); event.target.value = ""; }} />
      {cardReady && (
        <input ref={animatedRef} type="file" accept={ANIMATED_ACCEPT} hidden data-my-profile-avatar-file="animated" aria-label={t("myProfile.avatar.animated")} onChange={(event) => { chooseAnimated(event.target.files?.[0]); event.target.value = ""; }} />
      )}
      <ConfirmDialog
        open={confirm}
        title={t("myProfile.avatar.initialsTitle")}
        body={t("myProfile.avatar.initialsBody")}
        confirmLabel={t("myProfile.avatar.initials")}
        tone="neutral"
        onCancel={() => setConfirm(false)}
        onConfirm={revert}
        returnFocusRef={buttonRef}
      />
    </div>
  );
}
