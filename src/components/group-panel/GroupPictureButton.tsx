// The group's avatar at the top of its panel (M-20261207-033, #6664). Whoever
// may rename the group (`canEdit`: its owner on an organization server, never
// a remote client) sets its picture here, with a person's photo gesture
// (settings/OwnAvatarField): a click opens the file picker, or, once the group
// has a picture, a small menu (Change photo, Remove photo). A picture dropped
// on the avatar, or pasted while it has focus, is taken too, as on a bot's
// avatar (BotProfileAvatarCard). The file goes through a bot picture's upload
// (storeAvatarImage), then PATCH /api/groups/:id { avatarUrl }; every member
// sees it where the group's faces were (GroupAvatarStack, the sidebar row).
// Anyone else sees the avatar as before. A group with no bot and no picture
// draws the sidebar's people glyph here, so the box is never blank.
import { useRef, useState, type ReactNode } from "react";
import { Camera, Users } from "lucide-react";

import { AnchoredPopover } from "@/components/AnchoredPopover";
import { MENU_FIT_ROW, MENU_ROW, MENU_ROW_DANGER, MENU_SURFACE } from "@/components/menu-look";
import { usePopoverDismiss } from "@/hooks/use-popover-dismiss";
import { AVATAR_INPUT_TYPES, avatarImageFrom, dragMayCarryImage } from "@/lib/avatar-input";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { readableError } from "@/lib/plain-error";
import { useStoreDispatch } from "@/state/store-selector";
import type { Group } from "@/state/store";
import { groupPictureUrl } from "../../../shared/bot-avatar";
import { avatarFileProblemText, storeAvatarImage } from "../appearance/AvatarSources";

export function GroupPictureButton({ group, canEdit, empty, size, children }: {
  group: Pick<Group, "id" | "avatarUrl">;
  /** The viewer may rename the group, so may set its picture. */
  canEdit: boolean;
  /** No bot in the group: the faces draw nothing. */
  empty: boolean;
  size: number;
  /** The group's avatar (GroupAvatarStack), its picture included. */
  children: ReactNode;
}) {
  const dispatch = useStoreDispatch();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLElement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [dropping, setDropping] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const picture = groupPictureUrl(group);
  const insideMenu = useRef({ contains: (target: unknown) => target instanceof Node && Boolean(buttonRef.current?.contains(target) || menuRef.current?.contains(target)) });
  usePopoverDismiss(menuOpen, insideMenu, () => {
    setMenuOpen(false);
    buttonRef.current?.focus();
  });

  const face = empty && !picture ? (
    <span data-group-picture-empty="" aria-hidden="true" className="flex items-center justify-center rounded-full bg-raised text-ink-secondary" style={{ width: size, height: size }}>
      <Users size={Math.round(size * 0.36)} strokeWidth={1.5} />
    </span>
  ) : children;
  if (!canEdit) return <>{face}</>;

  const save = (avatarUrl: string | null) => dispatch({ type: "patchGroup", groupId: group.id, patch: { avatarUrl } });
  const upload = async (file: File | undefined) => {
    if (!file || busy) return;
    const problem = avatarFileProblemText(file);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      save(await storeAvatarImage(file));
    } catch (uploadError) {
      setError(readableError(uploadError));
    } finally {
      setBusy(false);
    }
  };
  const open = () => {
    if (busy) return;
    if (picture) setMenuOpen((value) => !value);
    else fileRef.current?.click();
  };
  const label = t(picture ? "groupPanel.picture.change" : "groupPanel.picture.add");

  return (
    <div className="relative flex flex-col items-center" data-group-picture-edit="">
      <button
        ref={buttonRef}
        type="button"
        onClick={open}
        disabled={busy}
        aria-busy={busy || undefined}
        aria-label={label}
        title={`${label} · ${t("botPanel.avatar.dropOrPaste")}`}
        aria-haspopup={picture ? "menu" : undefined}
        aria-expanded={picture ? menuOpen : undefined}
        data-group-picture-button=""
        data-avatar-dropping={dropping ? "" : undefined}
        onDragOver={(event) => {
          if (busy || !dragMayCarryImage(event.dataTransfer)) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
          setDropping(true);
        }}
        onDragLeave={() => setDropping(false)}
        onDrop={(event) => {
          setDropping(false);
          const file = avatarImageFrom(event.dataTransfer);
          if (!file) return;
          // the chat's window drop target (ComposerAttachments) must leave it
          event.preventDefault();
          void upload(file);
        }}
        onPaste={(event) => {
          const file = avatarImageFrom(event.clipboardData);
          if (!file) return;
          event.preventDefault();
          event.stopPropagation();
          void upload(file);
        }}
        className={cn(
          "group/picture relative rounded-full outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60 [&>*]:pointer-events-none",
          dropping && "ring-2 ring-accent",
        )}
      >
        {face}
        <span aria-hidden="true" className="absolute bottom-1 right-1 flex size-9 items-center justify-center rounded-full bg-circle text-circle-glyph opacity-0 ring-1 ring-circle-ring transition-opacity group-hover/picture:opacity-100 group-focus-visible/picture:opacity-100 touch:opacity-100 motion-reduce:transition-none">
          <Camera size={16} strokeWidth={1.75} />
        </span>
      </button>
      {error && <p role="alert" className="mt-1 max-w-[240px] text-center text-[11.5px] text-danger">{error}</p>}
      {menuOpen && (
        <AnchoredPopover
          anchorRef={buttonRef}
          popoverRef={menuRef}
          role="menu"
          aria-label={label}
          gap={8}
          className={cn(MENU_SURFACE, MENU_FIT_ROW)}
        >
          <button type="button" role="menuitem" autoFocus data-group-picture-change="" onClick={() => { setMenuOpen(false); fileRef.current?.click(); }} className={MENU_ROW}>
            {t("settings.profile.changePhoto")}
          </button>
          <button type="button" role="menuitem" data-group-picture-remove="" onClick={() => { setMenuOpen(false); setError(null); save(null); buttonRef.current?.focus(); }} className={MENU_ROW_DANGER}>
            {t("settings.profile.removePhoto")}
          </button>
        </AnchoredPopover>
      )}
      <input
        ref={fileRef}
        type="file"
        accept={AVATAR_INPUT_TYPES.join(",")}
        hidden
        aria-label={label}
        data-group-picture-file=""
        onChange={(event) => { void upload(event.target.files?.[0]); event.target.value = ""; }}
      />
    </div>
  );
}
