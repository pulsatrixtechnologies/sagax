// "Me joindre" as sagax_settings reads and changes it, by the routes the bot
// page calls (server/routes/reach-me.ts). shared/settings-actions.ts calls
// addReachMeSettings.
import type { SettingClass } from "./settings-actions-policy.ts";
import type { SettingClassContext, SettingSpec } from "./settings-spec.ts";

const enc = (value: string): string => /^[\w.:@+-]+$/.test(value) ? value : encodeURIComponent(value);
const serverWide = (_value: unknown, ctx: SettingClassContext): SettingClass[] => ctx.organization ? ["org"] : ["own"];

export function addReachMeSettings(add: (spec: SettingSpec) => void, carriesSecret: (value: unknown) => boolean): void {
  // 2026-10-26 "Me joindre": how this bot reaches the person speaking outside
  // the app (push, sms with their own number, teams, telegram, whatsapp) and
  // when (hours in a time zone). The person's own setting: no admin. The
  // Telegram token and the WhatsApp access token and app secret are secrets:
  // the policy's secret class asks on a card.
  add({
    key: "notifications.reachMe", family: "notifications", target: "bot", value: "object",
    label: "Reach me: how this bot reaches you outside the app when a card waits on you ({ channels: push|sms|teams|teamschannel|telegram|whatsapp, smsNumber?: your own E.164 number, hours: { always: true } or { always: false, timeZone, ranges: [{ days: 0-6, start: HH:MM, end: HH:MM }] } })",
    where: "Bot panel > Overview > Reach me",
    read: (ids) => ({ path: `/api/bots/${enc(ids.target!)}/reach-me`, field: "settings" }),
    write: (ids, v) => ({ method: "PUT", path: `/api/bots/${enc(ids.target!)}/reach-me`, body: v }),
  });
  add({
    key: "notifications.reachMeTeamsChannel", family: "notifications", target: "bot", value: "object",
    label: "Reach me in a Teams channel: connect its Workflows webhook ({ address }, checked and sent a confirmation), or { disconnect: true }",
    where: "Bot panel > Overview > Reach me > Teams channel",
    // whether one is connected, never the address
    read: (ids) => ({ path: `/api/bots/${enc(ids.target!)}/reach-me`, field: "channels.teamschannel" }),
    write: (ids, v) => (v && typeof v === "object" && (v as { disconnect?: unknown }).disconnect === true)
      ? { method: "DELETE", path: `/api/bots/${enc(ids.target!)}/reach-me/teams-channel` }
      : { method: "POST", path: `/api/bots/${enc(ids.target!)}/reach-me/teams-channel`, body: v },
    // the address carries its own signature: a secret
    classes: (value, ctx) => (value && typeof value === "object" && "address" in value) ? ["secret"] : serverWide(value, { ...ctx, organization: false }),
  });
  add({
    key: "notifications.reachMeTelegram", family: "notifications", target: "bot", value: "object",
    label: "Reach me by Telegram: connect your own bot ({ token } from BotFather; the answer gives the t.me link to press Start), link a Telegram group to one team with { team: room id } (the answer gives the t.me link that adds your bot to the group) or { team, unlink: true }, or { disconnect: true }",
    where: "Bot panel > Overview > Reach me > Telegram",
    write: (ids, v) => (v && typeof v === "object" && (v as { disconnect?: unknown }).disconnect === true)
      ? { method: "DELETE", path: `/api/bots/${enc(ids.target!)}/reach-me/telegram` }
      : { method: "POST", path: `/api/bots/${enc(ids.target!)}/reach-me/telegram`, body: v },
    classes: (value, ctx) => carriesSecret(value) ? ["secret"] : serverWide(value, { ...ctx, organization: false }),
  });
  add({
    key: "notifications.reachMeWhatsApp", family: "notifications", target: "bot", value: "object",
    label: "Reach me by WhatsApp: connect your own WhatsApp Business number ({ accessToken, phoneNumberId, appSecret?, templateName?, templateLanguage?, businessAccountId? } from your Meta app; the template is checked with Meta), change { templateName?, templateLanguage?, appSecret?, businessAccountId? } or check the template again with { update: true }, prove your number with { link: {} } (a wa.me code), { link: { number } } (the code by your template) then { link: { code } }, or { disconnect: true }",
    where: "Bot panel > Overview > Reach me > WhatsApp",
    write: (ids, v) => {
      const value = (v && typeof v === "object" ? v : {}) as { disconnect?: unknown; update?: unknown; link?: unknown };
      const path = `/api/bots/${enc(ids.target!)}/reach-me/whatsapp`;
      if (value.disconnect === true) return { method: "DELETE", path };
      if (value.link !== undefined) return { method: "POST", path: `${path}/link`, body: value.link && typeof value.link === "object" ? value.link : {} };
      if (value.update === true) {
        const { update: _update, ...rest } = value as Record<string, unknown>;
        return { method: "PUT", path, body: rest };
      }
      return { method: "POST", path, body: v };
    },
    classes: (value, ctx) => carriesSecret(value) ? ["secret"] : serverWide(value, { ...ctx, organization: false }),
  });
}
