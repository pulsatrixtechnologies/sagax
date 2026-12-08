import { describe, expect, it, vi } from "vitest";

import { avatarFileProblem } from "./avatar-input";
import { animatedAvatarFile, animatedAvatarSrc, animatedAvatarUploadFile, avatarDraw, profilePhotoSrc, shownProfilePhoto, stillAvatarFile, withViewerAvatar } from "./person-avatars";
import { uploadOwnAnimatedAvatar } from "@/components/settings/OwnAvatarField";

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

  it("sends an animated file above 4 MB through the shared picture upload, in pieces", async () => {
    const chunk = 4 * 1024 * 1024;
    const file = new File([new Uint8Array(chunk + 8)], "wave.gif", { type: "image/gif" });
    const posted: number[] = [];
    const phases: string[] = [];
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = new URL(String(input), "http://fixture");
      const phase = url.searchParams.get("phase") ?? "";
      phases.push(phase);
      const body = init?.body;
      if (body instanceof Blob) posted.push(body.size);
      if (phase === "status") return new Response(JSON.stringify({ error: "no upload" }), { status: 404, headers: { "content-type": "application/json" } });
      if (phase === "chunk") {
        const offset = Number(url.searchParams.get("offset")) + (body instanceof Blob ? body.size : 0);
        return new Response(JSON.stringify({ offset, total: file.size }), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (phase === "commit") {
        return new Response(JSON.stringify({ saved: { path: "/data/attachments/11111111-1111-4111-8111-111111111111.gif", mime: "image/gif", bytes: file.size } }), { status: 200, headers: { "content-type": "application/json" } });
      }
      return new Response(JSON.stringify({ path: "/data/attachments/11111111-1111-4111-8111-111111111111.gif" }), { status: 201, headers: { "content-type": "application/json" } });
    });
    try {
      await expect(uploadOwnAnimatedAvatar(file)).resolves.toBe("/api/attachments/11111111-1111-4111-8111-111111111111.gif");
      expect(phases).toContain("chunk");
      expect(posted.length).toBeGreaterThan(1);
      expect(posted.every((size) => size <= chunk)).toBe(true);
    } finally {
      fetch.mockRestore();
    }
  });

  it("turns an APNG or a typeless picture into a type the shared picture check accepts", () => {
    const apng = animatedAvatarUploadFile(new File([new Uint8Array([1])], "wave.apng", { type: "image/apng" }));
    expect(apng.type).toBe("image/png");
    expect(apng.name).toBe("wave.png");
    expect(avatarFileProblem(apng)).toBeNull();
    const bare = animatedAvatarUploadFile(new File([new Uint8Array([1])], "wave.gif", { type: "" }));
    expect(bare.type).toBe("image/gif");
    expect(avatarFileProblem(bare)).toBeNull();
    const odd = animatedAvatarUploadFile(new File([new Uint8Array([1])], "notes.txt", { type: "" }));
    expect(avatarFileProblem(odd)).toBe("type");
    const gif = animatedAvatarUploadFile(new File([new Uint8Array([1])], "wave.gif", { type: "image/gif" }));
    expect(avatarFileProblem({ type: gif.type, size: 25 * 1024 * 1024 + 1 })).toBe("size");
  });

  it("uploads an APNG as a PNG and a typeless gif as a gif, and refuses a JPEG before any request", async () => {
    const types: string[] = [];
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
      const headers = new Headers(init?.headers);
      const mime = headers.get("content-type") ?? "";
      types.push(mime);
      const ext = mime === "image/gif" ? "gif" : "png";
      return new Response(JSON.stringify({ path: `/data/attachments/11111111-1111-4111-8111-111111111111.${ext}`, mime, bytes: 1 }), { status: 201, headers: { "content-type": "application/json" } });
    });
    try {
      await expect(uploadOwnAnimatedAvatar(new File([new Uint8Array([1])], "wave.apng", { type: "image/apng" }))).resolves.toBe("/api/attachments/11111111-1111-4111-8111-111111111111.png");
      await expect(uploadOwnAnimatedAvatar(new File([new Uint8Array([1])], "wave.gif", { type: "" }))).resolves.toBe("/api/attachments/11111111-1111-4111-8111-111111111111.gif");
      expect(types).toEqual(["image/png", "image/gif"]);
      await expect(uploadOwnAnimatedAvatar(new File([new Uint8Array([1])], "still.jpg", { type: "image/jpeg" }))).rejects.toMatchObject({ code: "avatar_type" });
      expect(types).toEqual(["image/png", "image/gif"]);
    } finally {
      fetch.mockRestore();
    }
  });

  it("matches the signed-in person's still from their managed photo, else the profile data URL", () => {
    expect(shownProfilePhoto({ viewer: { profileManagedBy: "perspicax", avatarUrl: STILL }, profile: { avatarUrl: "data:image/jpeg;base64,aGVsbG8=" } })).toBe(STILL);
    expect(shownProfilePhoto({ profile: { avatarUrl: "data:image/png;base64,aGVsbG8=" } })).toBe("data:image/png;base64,aGVsbG8=");
    expect(shownProfilePhoto({ profile: { avatarUrl: GIF } })).toBeUndefined();
  });
});
