// A person's photo changed (server/routes/me-avatar.ts, 2026-10-16): the
// `person.avatar` frame, and the answer of the person's own upload, carry the
// new versioned URL (null once removed). The viewer's own copy lives in the
// config (`viewer.avatarUrl`); everyone's lives in the organization directory
// (src/lib/perspicax-org.ts loadOrgPeople), read again here so the sidebar,
// rooms and pickers draw the new picture. A component that holds people
// listens to PERSON_AVATAR_EVENT.
import { managedProfile, personAvatarSrc } from "@/lib/profile-management";

export const PERSON_AVATAR_EVENT = "sagax:person-avatar";

export interface PersonAvatarChange {
  principalId: string;
  avatarUrl: string | null;
}

/** The only config fields this update reads. The full status stays in the
 * store, so this module does not import it (#1381). */
type AvatarConfig = {
  viewer?: {
    principalId?: string | null;
    avatarUrl?: string;
  } | null;
};

/** The config with the viewer's avatar replaced, when the change is the
 * viewer's own; the same object otherwise (nothing to dispatch). */
export function withViewerAvatar<C extends AvatarConfig>(config: C, change: PersonAvatarChange): C {
  const viewer = config.viewer;
  const me = viewer?.principalId?.trim().toLowerCase();
  if (!viewer || !me || me !== change.principalId.trim().toLowerCase()) return config;
  const url = personAvatarSrc(change.avatarUrl);
  if ((viewer.avatarUrl ?? undefined) === url) return config;
  const { avatarUrl: _previous, ...rest } = viewer;
  // Only avatarUrl changes; the rest of the caller's config is the same object.
  return { ...config, viewer: { ...rest, ...(url ? { avatarUrl: url } : {}) } } as C;
}

/** Tell the page: the directory is read again by whoever listens. */
export function announcePersonAvatar(change: PersonAvatarChange): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<PersonAvatarChange>(PERSON_AVATAR_EVENT, { detail: change }));
}

export type OwnAvatarErrorCode =
  | "avatar_session_only"
  | "avatar_sign_in_again"
  | "avatar_type"
  | "avatar_unreadable"
  | "avatar_too_large"
  | "avatar_rejected"
  | "avatar_perspicax_outdated"
  | "avatar_unreachable";

export class OwnAvatarError extends Error {
  readonly code: OwnAvatarErrorCode | "network";
  constructor(code: OwnAvatarErrorCode | "network") {
    super(code);
    this.code = code;
  }
}

const KNOWN: readonly OwnAvatarErrorCode[] = [
  "avatar_session_only", "avatar_sign_in_again", "avatar_type", "avatar_unreadable",
  "avatar_too_large", "avatar_rejected", "avatar_perspicax_outdated", "avatar_unreachable",
];

async function send(init: RequestInit): Promise<string | null> {
  let res: Response;
  try {
    res = await fetch("/api/me/avatar", { credentials: "same-origin", ...init });
  } catch {
    throw new OwnAvatarError("network");
  }
  const body = await res.json().catch(() => ({})) as { ok?: boolean; avatarUrl?: unknown; code?: unknown };
  if (!res.ok || body.ok !== true) {
    const code = KNOWN.find((known) => known === body.code);
    throw new OwnAvatarError(code ?? "avatar_unreachable");
  }
  return personAvatarSrc(body.avatarUrl) ?? null;
}

/** PUT /api/me/avatar with the cropped image; the new URL. */
export function uploadOwnAvatar(image: Blob): Promise<string | null> {
  return send({ method: "PUT", headers: { "content-type": image.type || "application/octet-stream" }, body: image });
}

/** DELETE /api/me/avatar; null. */
export function removeOwnAvatar(): Promise<string | null> {
  return send({ method: "DELETE" });
}

/** Where an animated avatar plays. `profile` is the profile head; `hover` plays
 * only while the pointer is over the face; `still` never plays. */
export type AvatarMotion = "profile" | "hover" | "still";

/** Which picture a surface draws. */
export type AvatarSource = "animated" | "still" | "initials";

/** A stored GIF, WebP or PNG attachment, the same shape as
 * `animatedAvatarUrlSchema`, or a data URL of those types (the gallery). */
const STORED_ANIMATED = /^\/api\/attachments\/[A-Za-z0-9-]+\.(?:png|gif|webp)$/;
const DATA_ANIMATED = /^data:image\/(?:gif|webp|png|apng);base64,[A-Za-z0-9+/]+={0,2}$/;
const DATA_STILL = /^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/;

export function animatedAvatarSrc(value: unknown): string | undefined {
  if (typeof value !== "string" || !value) return undefined;
  if (STORED_ANIMATED.test(value) || DATA_ANIMATED.test(value)) return value;
  return undefined;
}

/** A still the profile may draw: this server's people photo, or a PNG or JPEG
 * data URL the operator saved. Anything else stays initials. */
export function profilePhotoSrc(value: unknown): string | undefined {
  return personAvatarSrc(value) ?? (typeof value === "string" && DATA_STILL.test(value) ? value : undefined);
}

/** The still shown for the signed-in person, so another surface can tell their
 * face from a colleague's and play their animation on hover. */
export function shownProfilePhoto(config: { profile?: { avatarUrl?: unknown } | null; viewer?: unknown } | null | undefined): string | undefined {
  if (!config) return undefined;
  return managedProfile(config.viewer)?.avatarUrl ?? profilePhotoSrc(config.profile?.avatarUrl);
}

/** The picture a surface draws. Still when motion is reduced, the switch is
 * off, the surface is not the profile and the pointer is away, or there is
 * no animated file. */
export function avatarDraw(input: {
  stillUrl?: string | null;
  animatedUrl?: string | null;
  animate?: boolean;
  motion?: AvatarMotion;
  hovering?: boolean;
  reduced?: boolean;
}): { source: AvatarSource; src?: string } {
  const still = input.stillUrl || undefined;
  const animated = animatedAvatarSrc(input.animatedUrl);
  const motion = input.motion ?? "hover";
  const play = Boolean(animated) && input.animate !== false && !input.reduced && motion !== "still" && (motion === "profile" || input.hovering === true);
  if (play && animated) return { source: "animated", src: animated };
  if (still) return { source: "still", src: still };
  return { source: "initials" };
}

const ANIMATED_MIME = new Set(["image/gif", "image/webp", "image/png", "image/apng"]);

function declaredMime(type: string): string {
  return type.split(";", 1)[0]!.trim().toLowerCase();
}

/** JPEG is a still. It is never an animated avatar, whatever the type or the name says. */
export function animatedAvatarIsJpeg(file: { type: string; name: string }): boolean {
  const type = declaredMime(file.type);
  const name = file.name.toLowerCase();
  return type === "image/jpeg" || type === "image/jpg" || name.endsWith(".jpg") || name.endsWith(".jpeg");
}

/** GIF, WebP or PNG (APNG). JPEG is never an animated avatar. */
export function animatedAvatarFile(file: { type: string; name: string }): boolean {
  if (animatedAvatarIsJpeg(file)) return false;
  if (ANIMATED_MIME.has(file.type)) return true;
  return file.type === "" && /\.(gif|webp|png|apng)$/.test(file.name.toLowerCase());
}

const STORED_BY_EXT: Record<string, string> = { gif: "image/gif", webp: "image/webp", png: "image/png", apng: "image/png" };

/** The file the shared picture upload receives. An APNG is a PNG. A file the
 * browser left untyped takes the type of a gif, webp, png or apng name. */
export function animatedAvatarUploadFile(file: File): File {
  const ext = file.name.toLowerCase().split(".").pop() ?? "";
  const declared = declaredMime(file.type);
  const stored = declared === "image/apng" || ext === "apng" ? "image/png" : declared || STORED_BY_EXT[ext] || "";
  const name = ext === "apng" ? file.name.replace(/\.apng$/i, ".png") : file.name;
  if (stored === declared && name === file.name) return file;
  return new File([file], name, { type: stored, lastModified: file.lastModified });
}

/** PNG, JPEG or WebP, the still the crop already accepts. */
export function stillAvatarFile(file: { type: string }): boolean {
  return file.type === "image/png" || file.type === "image/jpeg" || file.type === "image/webp";
}

/** The operator's photo on a personal server: PUT /api/config, the same body
 * Settings > Account already sends. A JPEG data URL stays under the field's
 * length; the current name and email go with it so they are not wiped. */
export async function saveOperatorAvatar(current: { name?: string; email?: string }, avatarUrl: string): Promise<{ name: string; email: string; avatarUrl: string }> {
  if (avatarUrl.length > 300_000) throw new OwnAvatarError("avatar_too_large");
  const profile = {
    name: current.name?.trim() ?? "",
    email: current.email?.trim().toLowerCase() ?? "",
    avatarUrl,
  };
  let res: Response;
  try {
    res = await fetch("/api/config", {
      method: "PUT",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ profile }),
    });
  } catch {
    throw new OwnAvatarError("network");
  }
  if (!res.ok) throw new OwnAvatarError("avatar_unreachable");
  const body = await res.json().catch(() => ({})) as { profile?: { name?: string; email?: string; avatarUrl?: string } };
  return {
    name: body.profile?.name ?? profile.name,
    email: body.profile?.email ?? profile.email,
    avatarUrl: body.profile?.avatarUrl ?? profile.avatarUrl,
  };
}

/** The cropped still as a JPEG data URL, so the operator path stays under the
 * profile field's length (a PNG data URL of the same square can exceed it). */
export function jpegDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth || 256;
      canvas.height = image.naturalHeight || 256;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        URL.revokeObjectURL(url);
        reject(new OwnAvatarError("avatar_unreadable"));
        return;
      }
      ctx.drawImage(image, 0, 0);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL("image/jpeg", 0.85));
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new OwnAvatarError("avatar_unreadable"));
    };
    image.src = url;
  });
}
