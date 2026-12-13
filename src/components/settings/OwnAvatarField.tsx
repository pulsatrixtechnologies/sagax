// The signed-in person's photo on an organization server (2026-10-16): the
// avatar of the Account row becomes a button. With a photo it opens a small
// menu (Change photo, Remove photo); without one it opens the file picker.
// A chosen image opens Crop as a sub-page of Settings (src/lib/avatar-crop.ts,
// the Perspicax console's geometry: drag inside a circle, zoom), then the 256 px square is
// sent to PUT /api/me/avatar, which writes it to Perspicax as this person
// (server/routes/me-avatar.ts). Remove asks first. Errors and the outcome
// show under the row. The new URL lands in the config at once and every
// other window and person gets it through the `person.avatar` frame.
// My profile's photo is the same control, drawn at the head's size (My
// profile v2, lot 1).
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Camera } from "lucide-react";
import { MENU_FIT_ROW, MENU_ROW, MENU_ROW_DANGER, MENU_SURFACE } from "@/components/menu-look";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import {
  CROP_ACCEPT,
  CROP_CIRCLE,
  CROP_INSET,
  CROP_STAGE,
  CROP_ZOOM_MAX,
  CROP_ZOOM_MIN,
  clampPan,
  cropLayout,
  cropView,
  encodeAvatar,
} from "@/lib/avatar-crop";
import { clearAnimatedAvatar, saveProfileCard } from "@/lib/achievements";
import {
  animatedAvatarIsJpeg,
  animatedAvatarUploadFile,
  announcePersonAvatar,
  jpegDataUrl,
  OwnAvatarError,
  removeOwnAvatar,
  saveOperatorAvatar,
  uploadOwnAvatar,
  withViewerAvatar,
} from "@/lib/person-avatars";
import { storeAvatarImage } from "../appearance/AvatarSources";
import { managedProfile } from "@/lib/profile-management";
import { useStoreFields, useStoreDispatch } from "@/state/store-selector";
import { InitialsAvatar } from "../Avatar";
import { ConfirmDialog } from "../ConfirmDialog";
import { PILL, PRIMARY_PILL } from "../SettingsPrimitives";
import { AnchoredPopover } from "@/components/AnchoredPopover";

export type OwnAvatarStatus = { kind: "idle" } | { kind: "busy" } | { kind: "error"; text: string } | { kind: "done"; text: string };

type CropSession = {
  url: string;
  principalId: string;
  /** "profile" writes the operator's data URL. Absent means PUT /api/me/avatar, as the account row always did. */
  still?: "perspicax" | "profile";
  /** "profile" closes Settings back to My profile. Absent returns to Account. */
  returnTo?: "account" | "profile";
  /** When set, the original file is stored after the still, and named on the card. */
  animated?: File;
};

let cropSession: CropSession | null = null;
let cropHolders = 0;
const cropListeners = new Set<() => void>();

function publishCrop(next: CropSession | null) {
  if (cropSession?.url && cropSession.url !== next?.url) URL.revokeObjectURL(cropSession.url);
  cropSession = next;
  for (const listener of cropListeners) listener();
}

/** Open the existing crop sub-page for a still, and optionally an animated file
 * whose first frame is that still. */
export function beginOwnAvatarCrop(input: {
  file: File;
  principalId: string;
  still: "perspicax" | "profile";
  returnTo: "account" | "profile";
  animated?: File;
  dispatch: (action: { type: "toggleAppSettings"; open?: boolean; section?: "account"; subPage?: string }) => void;
}): void {
  publishCrop({
    url: URL.createObjectURL(input.file),
    principalId: input.principalId,
    still: input.still,
    returnTo: input.returnTo,
    animated: input.animated,
  });
  input.dispatch({ type: "toggleAppSettings", open: true, section: "account", subPage: "account.crop" });
}

function useCropSession(): CropSession | null {
  return useSyncExternalStore(
    (listener) => { cropListeners.add(listener); return () => cropListeners.delete(listener); },
    () => cropSession,
    () => null,
  );
}

let avatarNotice: OwnAvatarStatus = { kind: "idle" };
const noticeListeners = new Set<() => void>();

/** Saving, done or what went wrong, shared with the crop sub-page. */
export function setOwnAvatarNotice(next: OwnAvatarStatus) {
  avatarNotice = next;
  for (const listener of noticeListeners) listener();
}

export function useOwnAvatarNotice(): OwnAvatarStatus {
  return useSyncExternalStore(
    (listener) => { noticeListeners.add(listener); return () => noticeListeners.delete(listener); },
    () => avatarNotice,
    () => avatarNotice,
  );
}

const ERROR_KEYS: Record<string, LocaleKey> = {
  avatar_session_only: "settings.profile.photoError.sessionOnly",
  avatar_sign_in_again: "settings.profile.photoError.signIn",
  avatar_type: "settings.profile.photoError.type",
  avatar_unreadable: "settings.profile.photoError.unreadable",
  avatar_too_large: "settings.profile.photoError.tooLarge",
  avatar_rejected: "settings.profile.photoError.rejected",
  avatar_perspicax_outdated: "settings.profile.photoError.outdated",
  avatar_unreachable: "settings.profile.photoError.unreachable",
  network: "settings.profile.photoError.unreachable",
};

/** Who keeps the signed-in person's photo, so where they change it: "perspicax" on an organization server (this
 * control, written to Perspicax as them), "server" for the operator of a personal server (Settings > Account's own
 * photo menu, saved in this server's profile), null where the person cannot change it here. One rule for the account
 * row and My profile. */
export type OwnPhotoControl = { kind: "perspicax"; principalId: string } | { kind: "server" } | null;

export function ownPhotoControl(viewer: { operator?: boolean; principalId?: string | null } | null | undefined): OwnPhotoControl {
  if (managedProfile(viewer)) {
    const principalId = viewer && !viewer.operator ? viewer.principalId?.trim() : "";
    return principalId ? { kind: "perspicax", principalId } : null;
  }
  return !viewer || viewer.operator ? { kind: "server" } : null;
}

/** Not a JPEG, then the one picture upload (type, size, and the split above 4 MB). */
export async function uploadOwnAnimatedAvatar(file: File): Promise<string> {
  const prepared = animatedAvatarUploadFile(file);
  if (animatedAvatarIsJpeg(file) || animatedAvatarIsJpeg(prepared)) throw new OwnAvatarError("avatar_type");
  return storeAvatarImage(prepared);
}

/** The sentence shown for a failed upload or removal. */
export function ownAvatarErrorText(error: unknown): string {
  const code = error instanceof OwnAvatarError ? error.code : "avatar_unreadable";
  return t(ERROR_KEYS[code] ?? "settings.profile.photoError.unreachable");
}

export function OwnAvatarField({ principalId, avatarUrl, initials, size = 36, onStatus }: {
  principalId: string;
  avatarUrl?: string;
  initials: string;
  /** The photo's size in px: the account row's 36 by default, the profile head's 88. */
  size?: number;
  /** Saving, done or what went wrong, for the line under the account row. */
  onStatus: (status: OwnAvatarStatus) => void;
}) {
  const state = useStoreFields("config");
  const dispatch = useStoreDispatch();
  const fileRef = useRef<HTMLInputElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuElRef = useRef<HTMLElement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const status = useOwnAvatarNotice();
  const busy = status.kind === "busy";
  const setStatus = (next: OwnAvatarStatus) => {
    setOwnAvatarNotice(next);
    onStatus(next);
  };

  useEffect(() => {
    if (!menuOpen) return;
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent && event.key !== "Escape") return;
      if (event instanceof MouseEvent && (event.target as Node | null)?.parentElement?.closest("[data-own-avatar]")) return;
      if (event instanceof MouseEvent && menuElRef.current?.contains(event.target as Node | null)) return;
      setMenuOpen(false);
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", close);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", close);
    };
  }, [menuOpen]);

  const applied = (url: string | null, done: string) => {
    const change = { principalId, avatarUrl: url };
    const config = state.config;
    const next = config ? withViewerAvatar(config, change) : config;
    if (next && next !== config) dispatch({ type: "configStatus", config: next });
    announcePersonAvatar(change);
    setStatus({ kind: "done", text: done });
  };

  const choose = (file: File | undefined) => {
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
      setStatus({ kind: "error", text: t("settings.profile.photoError.type") });
      return;
    }
    setStatus({ kind: "idle" });
    beginOwnAvatarCrop({ file, principalId, still: "perspicax", returnTo: "account", dispatch });
  };

  const remove = () => {
    setConfirmRemove(false);
    setStatus({ kind: "busy" });
    void removeOwnAvatar().then(
      () => {
        applied(null, t("settings.profile.photoRemoved"));
        clearAnimatedAvatar();
      },
      (error) => setStatus({ kind: "error", text: ownAvatarErrorText(error) }),
    );
  };

  const open = () => {
    if (busy) return;
    if (avatarUrl) setMenuOpen((value) => !value);
    else fileRef.current?.click();
  };

  return (
    <div className="relative shrink-0" data-own-avatar="">
      <button
        ref={buttonRef}
        type="button"
        onClick={open}
        disabled={busy}
        aria-label={t("settings.profile.changePhoto")}
        title={t("settings.profile.changePhoto")}
        aria-haspopup={avatarUrl ? "menu" : undefined}
        aria-expanded={avatarUrl ? menuOpen : undefined}
        data-own-avatar-button=""
        style={{ width: size, height: size }}
        className="group relative flex items-center justify-center overflow-hidden rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:opacity-60"
      >
        {avatarUrl
          ? <img src={avatarUrl} alt="" width={size} height={size} style={{ width: size, height: size }} className="rounded-full object-cover" />
          : <InitialsAvatar initials={initials} size={size} />}
        <span aria-hidden="true" className="absolute inset-0 flex items-center justify-center rounded-full bg-black/45 text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 motion-reduce:transition-none">
          <Camera size={size >= 64 ? 24 : 14} />
        </span>
      </button>
      {menuOpen && (
        <AnchoredPopover anchorRef={buttonRef} popoverRef={menuElRef} role="menu" aria-label={t("settings.profile.changePhoto")} gap={8} className={cn(MENU_SURFACE, MENU_FIT_ROW)}>
          <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); fileRef.current?.click(); }} className={MENU_ROW}>
            {t("settings.profile.changePhoto")}
          </button>
          <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); setConfirmRemove(true); }} className={MENU_ROW_DANGER}>
            {t("settings.profile.removePhoto")}
          </button>
        </AnchoredPopover>
      )}
      <input
        ref={fileRef}
        type="file"
        accept={CROP_ACCEPT}
        hidden
        aria-label={t("settings.profile.uploadPhoto")}
        onChange={(event) => { choose(event.target.files?.[0]); event.target.value = ""; }}
      />
      <ConfirmDialog
        open={confirmRemove}
        title={t("settings.profile.photoRemoveTitle")}
        body={t("settings.profile.photoRemoveBody")}
        confirmLabel={t("settings.profile.removePhoto")}
        tone="danger"
        onCancel={() => setConfirmRemove(false)}
        onConfirm={remove}
        returnFocusRef={buttonRef}
      />
    </div>
  );
}

/** One line under the account row: saving, done, or what went wrong. */
export function OwnAvatarStatusLine({ status }: { status: OwnAvatarStatus }) {
  if (status.kind === "idle") return null;
  if (status.kind === "error") return <p role="alert" className="mt-2 text-[12px] leading-4 text-danger" data-own-avatar-status="">{status.text}</p>;
  const text = status.kind === "busy" ? t("settings.profile.photoSaving") : status.text;
  return <p role="status" className="mt-2 text-[12px] leading-4 text-ink-secondary" data-own-avatar-status="">{text}</p>;
}

/** Crop inside Settings > Account, not a second window. */
export function AvatarCropPage() {
  const session = useCropSession();
  const state = useStoreFields("config");
  const dispatch = useStoreDispatch();
  useEffect(() => {
    cropHolders += 1;
    return () => {
      cropHolders -= 1;
      queueMicrotask(() => {
        if (cropHolders === 0) publishCrop(null);
      });
    };
  }, []);
  const back = () => dispatch({ type: "toggleAppSettings", open: true, section: "account" });
  const upload = (blob: Blob) => {
    const principalId = session?.principalId ?? "";
    const still = session?.still ?? "perspicax";
    const returnTo = session?.returnTo ?? "account";
    const animated = session?.animated;
    const config = state.config;
    setOwnAvatarNotice({ kind: "busy" });
    if (returnTo === "profile") dispatch({ type: "toggleAppSettings", open: false });
    else back();
    const finish = async (url: string | null) => {
      if (animated) {
        if (!url) return;
        const animatedUrl = await uploadOwnAnimatedAvatar(animated);
        const wrote = await saveProfileCard({ avatar: { animatedUrl } });
        if (!wrote) throw new OwnAvatarError("avatar_unreachable");
        setOwnAvatarNotice({ kind: "done", text: t("myProfile.avatar.animatedSaved") });
        return;
      }
      if (returnTo === "profile") clearAnimatedAvatar();
      setOwnAvatarNotice({ kind: "done", text: returnTo === "profile" ? t("myProfile.avatar.saved") : t("settings.profile.photoSaved") });
    };
    const fail = (error: unknown) => setOwnAvatarNotice({ kind: "error", text: ownAvatarErrorText(error) });
    if (still === "profile") {
      void jpegDataUrl(blob).then(async (dataUrl) => {
        const saved = await saveOperatorAvatar({ name: config?.profile?.name, email: config?.profile?.email }, dataUrl);
        dispatch({ type: "profileSaved", profile: saved });
        await finish(dataUrl);
      }).catch(fail);
      return;
    }
    void uploadOwnAvatar(blob).then(
      (url) => {
        const change = { principalId, avatarUrl: url };
        const next = config ? withViewerAvatar(config, change) : config;
        if (next && next !== config) dispatch({ type: "configStatus", config: next });
        announcePersonAvatar(change);
        return finish(url);
      },
      fail,
    ).catch(fail);
  };
  if (!session) return <p className="text-[13px] leading-relaxed text-ink-secondary">{t("settings.profile.photoCropBody")}</p>;
  return <CropEditor url={session.url} onCancel={back} onApply={upload} />;
}

function CropEditor({ url, onCancel, onApply }: { url: string; onCancel: () => void; onApply: (blob: Blob) => void }) {
  const imgRef = useRef<HTMLImageElement>(null);
  const drag = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const [natural, setNatural] = useState({ w: 0, h: 0 });
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [failed, setFailed] = useState<string | null>(null);

  const move = (x: number, y: number, nextZoom = zoom) => setPan(clampPan(natural.w, natural.h, nextZoom, x, y));
  const layout = cropLayout(natural.w, natural.h, zoom, pan.x, pan.y);

  const apply = async () => {
    const img = imgRef.current;
    if (!img || !img.naturalWidth) {
      setFailed(t("settings.profile.photoError.unreadable"));
      return;
    }
    try {
      onApply(await encodeAvatar(img, cropView(img.naturalWidth, img.naturalHeight, zoom, pan.x, pan.y)));
    } catch {
      setFailed(t("settings.profile.photoError.tooLarge"));
    }
  };

  const onKeyNudge = (event: React.KeyboardEvent) => {
    const step = event.shiftKey ? 20 : 4;
    const moves: Record<string, [number, number]> = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    const delta = moves[event.key];
    if (!delta) return;
    event.preventDefault();
    move(pan.x + delta[0], pan.y + delta[1]);
  };

  return (
    <div data-own-avatar-crop="" className="flex max-w-[420px] flex-col gap-3">
      <p id="own-avatar-crop-body" className="text-[13px] leading-5 text-ink-secondary">{t("settings.profile.photoCropBody")}</p>
      <div
        tabIndex={0}
        role="img"
        aria-label={t("settings.profile.photoCropTitle")}
        onKeyDown={onKeyNudge}
        className="relative mx-auto overflow-hidden rounded-[10px] bg-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
        style={{ width: CROP_STAGE, height: CROP_STAGE, cursor: "grab", touchAction: "none" }}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { x: event.clientX, y: event.clientY, px: pan.x, py: pan.y };
        }}
        onPointerMove={(event) => {
          if (!drag.current) return;
          move(drag.current.px + (event.clientX - drag.current.x), drag.current.py + (event.clientY - drag.current.y));
        }}
        onPointerUp={() => { drag.current = null; }}
        onPointerCancel={() => { drag.current = null; }}
      >
        <img
          ref={imgRef}
          src={url}
          alt=""
          draggable={false}
          onLoad={(event) => setNatural({ w: event.currentTarget.naturalWidth, h: event.currentTarget.naturalHeight })}
          onError={() => setFailed(t("settings.profile.photoError.unreadable"))}
          className="pointer-events-none absolute max-w-none select-none"
          style={{ left: layout.left, top: layout.top, width: layout.width, height: layout.height }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute rounded-full"
          style={{
            left: CROP_INSET,
            top: CROP_INSET,
            width: CROP_CIRCLE,
            height: CROP_CIRCLE,
            boxShadow: "0 0 0 999px rgb(0 0 0 / 0.5)",
            border: "1px solid rgb(255 255 255 / 0.8)",
          }}
        />
      </div>
      <label className="flex items-center gap-3 text-[13px] text-ink-secondary">
        <span className="shrink-0">{t("settings.profile.photoZoom")}</span>
        <input
          type="range"
          min={CROP_ZOOM_MIN}
          max={CROP_ZOOM_MAX}
          step={0.05}
          value={zoom}
          onChange={(event) => {
            const next = Number(event.target.value);
            setZoom(next);
            move(pan.x, pan.y, next);
          }}
          className="min-w-0 flex-1 accent-[var(--color-accent)]"
        />
      </label>
      {failed && <p role="alert" className="text-[12px] text-danger">{failed}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className={PILL}>{t("common.cancel")}</button>
        <button type="button" onClick={() => void apply()} disabled={!natural.w} data-own-avatar-apply="" className={PRIMARY_PILL}>
          {t("settings.profile.photoApply")}
        </button>
      </div>
    </div>
  );
}
