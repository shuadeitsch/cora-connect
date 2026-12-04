import { HDate, HebrewCalendar, flags } from "@hebcal/core";

export { DEFERRED_BADGE, deferredUntilLabel, isDeferred, skipDeferredStops, withDeferredStopsKept } from "@/lib/defer-state";

/**
 * "Defer for Chanukah": a contact-level hold, separate from a visit's Deferred status.
 * The contact stores deferred_until (a date). While today (New York) is before that date the
 * contact stays off maps, route planning, bulk texts and the Pre-planner lists, and comes back by itself.
 */

function nyToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

function iso(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** The day after the last day of the coming (or current) Chanukah, e.g. 2026-12-13 for Chanukah 2026. */
export function chanukahDeferUntil(now: Date = new Date()): string {
  const today = nyToday(now);
  const year = Number(today.slice(0, 4));
  const events = HebrewCalendar.calendar({ start: new Date(year - 1, 11, 1), end: new Date(year + 1, 11, 31), isHebrewYear: false });
  for (const event of events) {
    if (!(event.getFlags() & flags.CHANUKAH_CANDLES) || !/^Chanukah: 8 Candles$/.test(event.getDesc())) continue;
    // 8 candles is lit the evening before the 8th day; the contact comes back the day after the 8th day.
    const until = iso(new HDate(event.getDate()).add(2, "d").greg());
    if (until > today) return until;
  }
  return "2026-12-13";
}
