/** Shared "is this contact deferred for Chanukah?" helpers. No calendar library. */

function nyToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function isDeferred(house: { deferredUntil?: string | null }, now: Date = new Date()): boolean {
  const until = house.deferredUntil;
  if (!until || !/^\d{4}-\d{2}-\d{2}/.test(until)) return false;
  return nyToday(now) < until.slice(0, 10);
}

export const DEFERRED_BADGE = "Deferred (Chanukah)";

/** "Dec 13" for the badge tooltip and the toggle hint. */
export function deferredUntilLabel(until: string): string {
  const [y, m, d] = until.slice(0, 10).split("-").map(Number);
  return new Date(y!, m! - 1, d!, 12).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** Drop contacts currently deferred for Chanukah, keeping the remaining order. */
export function skipDeferredStops<T extends { householdId: string }>(
  stops: T[],
  households: { id: string; deferredUntil?: string | null }[],
  now: Date = new Date(),
): T[] {
  const byId = new Map(households.map((house) => [house.id, house]));
  return stops.filter((stop) => !isDeferred(byId.get(stop.householdId) ?? {}, now));
}

/**
 * When a saved route is rewritten, put currently deferred stops back at their old
 * positions so an edit or Start-route save does not drop them for after Chanukah.
 */
export function withDeferredStopsKept(
  nextIds: string[],
  existingStops: { householdId: string; position: number }[],
  households: { id: string; deferredUntil?: string | null }[],
  now: Date = new Date(),
): string[] {
  const byId = new Map(households.map((house) => [house.id, house]));
  const held = existingStops
    .filter((stop) => isDeferred(byId.get(stop.householdId) ?? {}, now))
    .sort((a, b) => a.position - b.position);
  if (!held.length) return nextIds;
  const heldIds = new Set(held.map((stop) => stop.householdId));
  const result = nextIds.filter((id) => !heldIds.has(id));
  for (const stop of held) {
    if (result.includes(stop.householdId)) continue;
    result.splice(Math.min(Math.max(stop.position, 0), result.length), 0, stop.householdId);
  }
  return result;
}
