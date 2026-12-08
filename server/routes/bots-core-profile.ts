/**
 * PATCH /api/bots/:id/profile (#1388 B1).
 * Own match scratch. Never imports server/index.ts.
 */
import { atLeast } from "../auth/authz.ts";
import { parseBotProfilePatch } from "../bots/bot-profile.ts";
import { profileSnapshot } from "../profiles/profile-revision.ts";
import { recordProfileChange } from "../profiles/profile-versions.ts";
import { historyWriterOf } from "../history-writer.ts";
import { soulSortSaysSomething } from "../../shared/soul-sort.ts";
import { pictureFieldRefusal, pictureReaderId } from "../attachments/readable-image.ts";

import type { BotsCoreRouteDeps } from "./bots-core-deps.ts";
import { PASS, type RouteHandler } from "./table.ts";

export function createBotsCoreProfileRoutes(deps: BotsCoreRouteDeps): RouteHandler {
  return async ({ req, res, path, method, auth, json, readBody }) => {
    const {
      store,
      wireBot,
      storedAvatarExists,
      botEditsNeedOwner,
      memberOwnsBot,
      viewerBotLevel,
      lockedLookRefusal,
      ownerSettingsForbidden,
      recordPersonaSave,
      broadcast,
    } = deps;
    let m: RegExpMatchArray | null = null;

    m = path.match(/^\/api\/bots\/([\w-]+)\/profile$/);
    if (m && method === "PATCH") {
      const target = store.bot(m[1]);
      if (target && botEditsNeedOwner(auth) && !memberOwnsBot(auth, target) && !atLeast(viewerBotLevel(auth, target), "edit")) {
        return json(res, 403, { error: "forbidden: only the bot owner can change its profile", code: "bot_profile_owner_only" });
      }
      const parsed = parseBotProfilePatch(await readBody(req), true);
      if (!parsed.ok) return json(res, 400, { error: parsed.error });
      const avatarRefusal = pictureFieldRefusal(
        parsed.patch.avatarUrl,
        storedAvatarExists,
        deps.imageReach,
        pictureReaderId(deps.scopedThreadViewer(), deps.requesterPrincipal(auth)),
      );
      if (avatarRefusal) return json(res, 400, { error: `avatarUrl ${avatarRefusal}` });
      if (parsed.patch.bannerUrl && !storedAvatarExists(parsed.patch.bannerUrl)) {
        return json(res, 400, { error: "bannerUrl must reference an existing stored image" });
      }
      const existingBot = store.bot(m[1]);
      const lookLocked = lockedLookRefusal(auth, existingBot, parsed.patch.mascotLook);
      if (lookLocked) return json(res, 403, lookLocked);
      // On a Cloud home a bot's name, title, description and standing
      if (parsed.patch.notifications !== undefined) {
        const refusal = ownerSettingsForbidden(auth, existingBot, { notifications: true });
        if (refusal) return json(res, 403, refusal);
      }
      const beforeProfile = existingBot ? profileSnapshot(existingBot) : undefined;
      const bot = store.patchBotProfile(m[1], parsed.patch);
      if (!bot) return json(res, 404, { error: "no such bot" });
      if (beforeProfile) recordProfileChange(bot.id, "user", "api", beforeProfile, profileSnapshot(bot), historyWriterOf(auth));
      recordPersonaSave(auth, bot.id, beforeProfile, profileSnapshot(bot));
      // #5019: what the soul write added that is not persona, once filed
      const report = parsed.patch.soul !== undefined && deps.soulSorter ? await deps.soulSorter.flush(bot.id) : null;
      const visible = wireBot(store.bot(bot.id) ?? bot);
      broadcast({ kind: "bot", bot: visible });
      return json(res, 200, { bot: visible, ...(soulSortSaysSomething(report) ? { soulSorted: report } : {}) });
    }
    return PASS;
  };
}
