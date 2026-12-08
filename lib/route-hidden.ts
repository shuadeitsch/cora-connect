import { canonicalTag, isSummerHome, type ContactTag } from "@/lib/contact-tags";
import { deferredUntilLabel, isDeferred } from "@/lib/defer-state";

/**
 * Why a contact is kept off a route's list, map, miles, Maps links and Start route. The stop stays in the
 * database (except the one-time cleanup of deleted/tagged people) so nothing is lost if the reason goes away.
 */
export type HiddenReason = "deleted" | "deceased" | "not_jewish" | "doesnt_exist" | "moved" | "deferred" | "summer";

export interface HiddenStop {
  householdId: string;
  name: string;
  reason: HiddenReason;
  /** Deferred, or summer homes hidden until after Chanukah: the date the contact comes back (YYYY-MM-DD). */
  until?: string;
}

export interface HiddenCheckHousehold {
  tags?: string[] | null;
  deletedAt?: string | null;
  deletedByShliachAt?: string | null;
  deferredUntil?: string | null;
}

const TAG_REASON: Record<ContactTag, HiddenReason> = {
  Deceased: "deceased",
  "Not Jewish": "not_jewish",
  "Probably doesn't exist": "doesnt_exist",
  Moved: "moved",
};

/** Order the reasons are reported in when a contact has several. */
const PRIORITY: HiddenReason[] = ["deleted", "deceased", "not_jewish", "doesnt_exist", "moved", "deferred", "summer"];

/**
 * The reason this contact must not appear on a route, or null. A contact the app can't load at all
 * (undefined) is a deleted one: deleted contacts are not loaded. Summer homes only count when the
 * Summer homes button is hiding them.
 */
export function hiddenReason(
  household: HiddenCheckHousehold | null | undefined,
  opts: { now?: Date; hideSummer?: boolean } = {},
): HiddenReason | null {
  if (!household) return "deleted";
  if (household.deletedAt || household.deletedByShliachAt) return "deleted";
  const found: HiddenReason[] = [];
  for (const tag of household.tags ?? []) {
    const canonical = canonicalTag(tag);
    if (canonical) found.push(TAG_REASON[canonical]);
  }
  if (isDeferred(household, opts.now)) found.push("deferred");
  if (opts.hideSummer && isSummerHome(household.tags)) found.push("summer");
  if (!found.length) return null;
  return PRIORITY.find((reason) => found.includes(reason)) ?? null;
}

/** Deleted or tagged: gone for good (as opposed to deferred / summer, which come back by themselves or by a button). */
export function isRemovedReason(reason: HiddenReason): boolean {
  return reason === "deleted" || reason === "deceased" || reason === "not_jewish" || reason === "doesnt_exist" || reason === "moved";
}

const LABEL: Record<HiddenReason, [string, string]> = {
  deleted: ["deleted", "deleted"],
  deceased: ["deceased", "deceased"],
  not_jewish: ["not Jewish", "not Jewish"],
  doesnt_exist: ["probably doesn't exist", "probably don't exist"],
  moved: ["moved", "moved"],
  deferred: ["deferred for Chanukah", "deferred for Chanukah"],
  summer: ["summer home", "summer homes"],
};

export function hiddenReasonLabel(reason: HiddenReason, count = 1): string {
  return LABEL[reason][count === 1 ? 0 : 1];
}

/** "2 deleted, 3 deceased, 1 not Jewish" in a fixed order. */
export function hiddenSummary(hidden: { reason: HiddenReason }[]): string {
  const parts: string[] = [];
  for (const reason of PRIORITY) {
    const count = hidden.filter((stop) => stop.reason === reason).length;
    if (count) parts.push(`${count} ${hiddenReasonLabel(reason, count)}`);
  }
  return parts.join(", ");
}

export { deferredUntilLabel };

/** Keep the stops that are not hidden, in order. A stop whose contact is missing counts as deleted. */
export function skipHiddenStops<T extends { householdId: string }>(
  stops: T[],
  households: (HiddenCheckHousehold & { id: string })[],
  opts: { now?: Date; hideSummer?: boolean } = {},
): T[] {
  const byId = new Map(households.map((house) => [house.id, house]));
  return stops.filter((stop) => !hiddenReason(byId.get(stop.householdId), opts));
}

/**
 * Plan a route save. `ids` is the new order for the stops the person can see (new visible stops first,
 * then hidden ones slotted back at their old positions). `held` are existing stops left in the database
 * untouched: hidden contacts (deferred, tagged, summer homes while hidden) and contacts that are no
 * longer loaded (deleted). `positions` gives every id its place in the combined order.
 */
export function planRouteSave(
  visibleIds: string[],
  existingStops: { householdId: string; position: number }[],
  households: (HiddenCheckHousehold & { id: string })[],
  opts: { now?: Date; hideSummer?: boolean } = {},
): { ids: string[]; held: string[] } {
  const byId = new Map(households.map((house) => [house.id, house]));
  const heldStops = existingStops
    .filter((stop) => hiddenReason(byId.get(stop.householdId), opts))
    .sort((a, b) => a.position - b.position);
  if (!heldStops.length) return { ids: visibleIds, held: [] };
  const heldIds = new Set(heldStops.map((stop) => stop.householdId));
  const ids = visibleIds.filter((id) => !heldIds.has(id));
  for (const stop of heldStops) {
    if (ids.includes(stop.householdId)) continue;
    ids.splice(Math.min(Math.max(stop.position, 0), ids.length), 0, stop.householdId);
  }
  return { ids, held: [...heldIds] };
}
