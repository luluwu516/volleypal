import { formatInTimeZone } from "date-fns-tz";

/**
 * Whether `now`, in the app's time zone, falls on the match day. No match
 * day set → never. `matchDayDate` is the `date` column as Postgres returns
 * it ("2027-05-15").
 *
 * The player emergency broadcast is only open on the day: the button sits on
 * every page all year, and outside the event a tap would put a full-screen
 * "someone is injured" alert in front of every visitor.
 */
export function isMatchDay(matchDayDate: string | null | undefined, now: Date, tz: string): boolean {
  if (!matchDayDate) return false;
  return formatInTimeZone(now, tz, "yyyy-MM-dd") === matchDayDate;
}
