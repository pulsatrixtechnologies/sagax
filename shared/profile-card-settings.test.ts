// The profile card's rows of sagax_settings (shared/profile-card-settings.ts):
// each replays the route the screen calls and reads the snapshot back.
import { describe, expect, it } from "vitest";

import { pickValue, settingSpec, valueFits } from "./settings-actions.ts";

describe("the profile card in sagax_settings", () => {
  it("writes through the achievements settings PUT, card beside settings", () => {
    const banner = { bannerPreset: "dots", bannerEffects: { grain: true } };
    expect(settingSpec("account.profileBanner")!.write({}, banner)).toEqual({ method: "PUT", path: "/api/me/achievements/settings", body: { card: { banner } } });
    expect(settingSpec("account.profileBanner")!.write({}, null)).toEqual({ method: "PUT", path: "/api/me/achievements/settings", body: { card: { banner: null } } });
    const showcase = { achievements: ["first-words"], botId: "nimbus" };
    expect(settingSpec("account.profileShowcase")!.write({}, showcase)).toEqual({ method: "PUT", path: "/api/me/achievements/settings", body: { card: { showcase } } });
    expect(settingSpec("account.profileAvatarMotion")!.write({}, false)).toEqual({ method: "PUT", path: "/api/me/achievements/settings", body: { card: { avatar: { animate: false } } } });
    expect(settingSpec("account.achievementSound")!.write({}, false)).toEqual({ method: "PUT", path: "/api/me/achievements/settings", body: { settings: { sound: false } } });
    for (const key of ["account.profileBanner", "account.profileShowcase"]) {
      expect(valueFits(settingSpec(key)!.value, null), key).toBe(true);
      expect(valueFits(settingSpec(key)!.value, "dots"), key).toBe(false);
    }
    expect(valueFits(settingSpec("account.achievementSound")!.value, "off")).toBe(false);
  });

  it("reads the person's own snapshot, an absent switch as on", () => {
    const snapshot = { settings: { public: true }, card: { banner: { bannerPreset: "dots" } } };
    const read = (key: string) => {
      const spec = settingSpec(key)!.read!({});
      expect(spec.path, key).toBe("/api/me/achievements");
      const value = pickValue(snapshot, spec.field);
      return spec.shape ? spec.shape(value) : value;
    };
    expect(read("account.profileBanner")).toEqual({ bannerPreset: "dots" });
    expect(read("account.profileShowcase")).toBeUndefined();
    expect(read("account.profileAvatarMotion")).toBe(true);
    expect(read("account.achievementSound")).toBe(true);
    snapshot.settings = { ...snapshot.settings, sound: false } as typeof snapshot.settings;
    (snapshot.card as Record<string, unknown>).avatar = { animate: false };
    expect(read("account.profileAvatarMotion")).toBe(false);
    expect(read("account.achievementSound")).toBe(false);
  });

  it("keeps the photo row as it was", () => {
    const spec = settingSpec("account.avatar")!;
    expect(spec).toMatchObject({ family: "account", target: "none", value: "string?", where: "Settings > General" });
    expect(spec.read).toBeUndefined();
    expect(spec.write({}, null)).toEqual({ method: "DELETE", path: "/api/me/avatar" });
    expect(spec.write({}, "data:image/png;base64,AA==")).toEqual({ method: "PUT", path: "/api/me/avatar", body: { avatarUrl: "data:image/png;base64,AA==" } });
  });
});
