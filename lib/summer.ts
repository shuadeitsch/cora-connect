import { parseSummerMode, type SummerMode } from "@/lib/contact-tags";

export const SUMMER_COOKIE = "cora_summer";

/**
 * Summer homes are hidden for everyone until after Chanukah 5787: the same return date as the
 * Chanukah deferrals (households.deferred_until = 2026-12-13, see chanukahDeferUntil). From that day
 * (New York time) the Summer homes button works as before.
 */
export const SUMMER_HIDE_UNTIL = "2026-12-13";

/** Cookie value for "show summer homes for now" while they are hidden by default. */
export const SUMMER_SHOW_FOR_NOW = "show-for-now";
export const SUMMER_SHOW_FOR_NOW_MINUTES = 20;

function nyToday(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** The date summer homes come back by themselves, while they are hidden by default; null otherwise. */
export function summerHiddenUntil(now: Date = new Date()): string | null {
  return nyToday(now) < SUMMER_HIDE_UNTIL ? SUMMER_HIDE_UNTIL : null;
}

/** What the Summer homes cookie means today: hidden by default until after Chanukah unless shown for now. */
export function summerModeFrom(cookie: string | undefined | null, now: Date = new Date()): SummerMode {
  if (summerHiddenUntil(now)) return cookie === SUMMER_SHOW_FOR_NOW ? "all" : "hide";
  return parseSummerMode(cookie);
}
