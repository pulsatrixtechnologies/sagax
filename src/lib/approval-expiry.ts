/** What is left before a request expires, the one place the web app words it.
 * `words` (the layout's `approval: "once"`): from an hour up, "5 hours" or
 * "7 days" in the app's language, and the clock only under an hour. Hours up
 * to two days, so a delay is never said a day short or long near its start. */
export function approvalTimeLeft(seconds: number, words: boolean, locale: string): string {
  if (words && seconds >= 3600) {
    // a request made for seven days reads "7 days" just after it is made
    const slack = seconds + 60;
    const inDays = slack >= 2 * 86_400;
    const count = inDays ? Math.floor((seconds + 3600) / 86_400) : Math.floor(slack / 3600);
    return new Intl.NumberFormat(locale, { style: "unit", unit: inDays ? "day" : "hour", unitDisplay: "long" }).format(count);
  }
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const tail = String(seconds % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes % 60).padStart(2, "0")}:${tail}` : `${minutes}:${tail}`;
}
