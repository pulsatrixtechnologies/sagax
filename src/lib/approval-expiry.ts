/** What is left before a request expires, the one place the web app words it.
 * From an hour up, "5 hours" or "7 days" in the app's language; the clock
 * only under an hour. Hours up
 * to two days, so a delay is never said a day short or long near its start. */
export function approvalTimeLeft(seconds: number, locale: string): string {
  if (seconds >= 3600) {
    // a request made for seven days reads "7 days" just after it is made
    const slack = seconds + 60;
    const inDays = slack >= 2 * 86_400;
    const count = inDays ? Math.floor((seconds + 3600) / 86_400) : Math.floor(slack / 3600);
    return new Intl.NumberFormat(locale, { style: "unit", unit: inDays ? "day" : "hour", unitDisplay: "long" }).format(count);
  }
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
