export const mailKeys = ["userId", "user_id", "mailbox", "mailboxId", "mailbox_id"];
export const calendarKeys = ["calendarId", "calendar_id"];
export const checksMail = (tool: string) => /mail|outlook/i.test(tool);
export const checksCalendar = (tool: string) => /calendar|caldav|outlook.*event/i.test(tool);
