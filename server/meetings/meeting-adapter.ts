import { parseMeetingUrl } from "../../shared/meeting-links.ts";
import * as meet from "./meet-scripts.ts";
import { zoomScripts } from "./zoom-scripts.ts";

const meetScripts = {
  hook: meet.CAPTURE_HOOK_SCRIPT,
  prepare: meet.prepareJoinScript,
  state: meet.MEETING_STATE_SCRIPT,
  classify: meet.classifyMeetPage,
  open: meet.MEETING_CHAT_OPEN_SCRIPT,
  read: meet.MEETING_CHAT_READ_SCRIPT,
  type: meet.chatTypeScript,
  posted: meet.chatPostedScript,
  start: meet.MEETING_START_SCRIPT,
  leave: meet.MEETING_LEAVE_MARK_SCRIPT,
};

export function meetingAdapter(raw: string) {
  const link = parseMeetingUrl(raw);
  if (link?.provider === "google-meet") return { provider: link.provider, url: link.url, scripts: meetScripts };
  if (link?.provider !== "zoom") return null;
  const url = new URL(link.url);
  url.pathname = `/wc/${link.code}/join`;
  return { provider: link.provider, url: url.href, scripts: zoomScripts };
}
