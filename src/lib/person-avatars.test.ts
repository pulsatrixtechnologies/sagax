import { describe, expect, it } from "vitest";

import { animatedAvatarFile, animatedAvatarSrc, avatarDraw, profilePhotoSrc, shownProfilePhoto, stillAvatarFile, withViewerAvatar } from "./person-avatars";

const ME = "pr_00000001-0000-4000-8000-000000000000";
const config = (avatarUrl?: string) => ({
  viewer: { operator: false, principalId: ME, email: "a@example.test", name: "Ada", role: "member", ...(avatarUrl ? { avatarUrl } : {}) },
});

describe("the viewer's own photo from a person.avatar frame", () => {
  it("replaces the viewer's avatar with the new versioned URL", () => {
    const next = withViewerAvatar(config(`/api/people/${ME}/avatar?v=old`), { principalId: ME.toUpperCase(), avatarUrl: `/api/people/${ME}/avatar?v=new` });
    expect(next.viewer?.avatarUrl).toBe(`/api/people/${ME}/avatar?v=new`);
  });

  it("drops it when the photo was removed", () => {
    const next = withViewerAvatar(config(`/api/people/${ME}/avatar?v=old`), { principalId: ME, avatarUrl: null });
    expect(next.viewer).not.toHaveProperty("avatarUrl");
  });

  it("leaves the config alone for someone else, an unchanged URL or a URL that is not ours", () => {
    const base = config(`/api/people/${ME}/avatar?v=old`);
    expect(withViewerAvatar(base, { principalId: "pr_00000002-0000-4000-8000-000000000000", avatarUrl: null })).toBe(base);
    expect(withViewerAvatar(base, { principalId: ME, avatarUrl: `/api/people/${ME}/avatar?v=old` })).toBe(base);
    // an outside URL is never put in the config: it reads as removed
    expect(withViewerAvatar(base, { principalId: ME, avatarUrl: "https://evil.example.test/x.png" }).viewer).not.toHaveProperty("avatarUrl");
  });
});

const GIF = "/api/attachments/wave.gif";
const STILL = `/api/people/${ME}/avatar`;

describe("which picture a surface draws", () => {
  it("plays on the profile and while hovering, and stays still everywhere else", () => {
    expect(avatarDraw({ stillUrl: STILL, animatedUrl: GIF, motion: "profile" })).toEqual({ source: "animated", src: GIF });
    expect(avatarDraw({ stillUrl: STILL, animatedUrl: GIF, motion: "hover", hovering: true })).toEqual({ source: "animated", src: GIF });
    expect(avatarDraw({ stillUrl: STILL, animatedUrl: GIF, motion: "hover" })).toEqual({ source: "still", src: STILL });
    expect(avatarDraw({ stillUrl: STILL, animatedUrl: GIF, motion: "still", hovering: true })).toEqual({ source: "still", src: STILL });
  });

  it("stays still under reduced motion, when the switch is off, or when the file is not one we store", () => {
    expect(avatarDraw({ stillUrl: STILL, animatedUrl: GIF, motion: "profile", reduced: true })).toEqual({ source: "still", src: STILL });
    expect(avatarDraw({ stillUrl: STILL, animatedUrl: GIF, motion: "profile", animate: false })).toEqual({ source: "still", src: STILL });
    expect(avatarDraw({ stillUrl: STILL, animatedUrl: "https://evil.example.test/a.gif", motion: "profile" })).toEqual({ source: "still", src: STILL });
    expect(avatarDraw({ stillUrl: STILL, animatedUrl: "/api/attachments/wave.jpg", motion: "profile" })).toEqual({ source: "still", src: STILL });
  });

  it("draws initials when there is no still", () => {
    expect(avatarDraw({})).toEqual({ source: "initials" });
    expect(avatarDraw({ animatedUrl: GIF, motion: "hover" })).toEqual({ source: "initials" });
    expect(avatarDraw({ animatedUrl: GIF, motion: "profile" })).toEqual({ source: "animated", src: GIF });
  });
});

describe("files and urls the avatar menu accepts", () => {
  it("accepts a GIF, WebP or PNG animation and refuses JPEG", () => {
    expect(animatedAvatarFile({ type: "image/gif", name: "wave.gif" })).toBe(true);
    expect(animatedAvatarFile({ type: "image/webp", name: "wave.webp" })).toBe(true);
    expect(animatedAvatarFile({ type: "image/png", name: "wave.png" })).toBe(true);
    expect(animatedAvatarFile({ type: "image/apng", name: "wave.apng" })).toBe(true);
    expect(animatedAvatarFile({ type: "", name: "wave.gif" })).toBe(true);
    expect(animatedAvatarFile({ type: "image/jpeg", name: "wave.jpg" })).toBe(false);
    expect(animatedAvatarFile({ type: "image/gif", name: "wave.jpg" })).toBe(false);
    expect(stillAvatarFile({ type: "image/jpeg" })).toBe(true);
    expect(stillAvatarFile({ type: "image/gif" })).toBe(false);
  });

  it("keeps a stored animation or a data URL, and a people photo or a still data URL", () => {
    expect(animatedAvatarSrc(GIF)).toBe(GIF);
    expect(animatedAvatarSrc("data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7")).toMatch(/^data:image\/gif/);
    expect(animatedAvatarSrc("/api/attachments/wave.jpg")).toBeUndefined();
    expect(profilePhotoSrc(STILL)).toBe(STILL);
    expect(profilePhotoSrc("data:image/jpeg;base64,aGVsbG8=")).toMatch(/^data:image\/jpeg/);
    expect(profilePhotoSrc("data:image/gif;base64,aGVsbG8=")).toBeUndefined();
    expect(profilePhotoSrc(GIF)).toBeUndefined();
  });

  it("matches the signed-in person's still from their managed photo, else the profile data URL", () => {
    expect(shownProfilePhoto({ viewer: { profileManagedBy: "perspicax", avatarUrl: STILL }, profile: { avatarUrl: "data:image/jpeg;base64,aGVsbG8=" } })).toBe(STILL);
    expect(shownProfilePhoto({ profile: { avatarUrl: "data:image/png;base64,aGVsbG8=" } })).toBe("data:image/png;base64,aGVsbG8=");
    expect(shownProfilePhoto({ profile: { avatarUrl: GIF } })).toBeUndefined();
  });
});
