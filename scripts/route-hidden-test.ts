import { hiddenReason, hiddenSummary, isRemovedReason, planRouteSave, skipHiddenStops } from "../lib/route-hidden";
import { isTaggedContact, matchesTagFilter, showInContactList } from "../lib/contact-tags";

function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}

const now = new Date("2026-12-04T12:00:00-05:00");
const houses = [
  { id: "a", tags: [] as string[] },
  { id: "b", tags: ["Deceased"] },
  { id: "c", tags: ["Not Jewish"] },
  { id: "d", tags: ["Probably doesn’t exist"] },
  { id: "e", tags: ["probably non-existent"] },
  { id: "f", tags: [], deferredUntil: "2026-12-13" },
  { id: "g", tags: ["Summer home"] },
  { id: "h", tags: [], deletedByShliachAt: "2026-12-01T00:00:00Z" },
  { id: "i", tags: ["Deceased", "Summer home"] },
  { id: "j", tags: ["Moved"] },
  { id: "k", tags: ["moved to another state", "Summer home"] },
];
assert(hiddenReason(houses[0], { now }) === null, "plain contact stays");
assert(hiddenReason(houses[1], { now }) === "deceased", "deceased");
assert(hiddenReason(houses[2], { now }) === "not_jewish", "not jewish");
assert(hiddenReason(houses[3], { now }) === "doesnt_exist", "doesn't exist (curly apostrophe)");
assert(hiddenReason(houses[4], { now }) === "doesnt_exist", "non-existent spelling");
assert(hiddenReason(houses[5], { now }) === "deferred", "deferred");
assert(hiddenReason(houses[5], { now: new Date("2026-12-13T12:00:00-05:00") }) === null, "deferred comes back");
assert(hiddenReason(houses[6], { now }) === null, "summer home visible by default");
assert(hiddenReason(houses[6], { now, hideSummer: true }) === "summer", "summer hidden by button");
assert(hiddenReason(houses[7], { now }) === "deleted", "deleted by shliach");
assert(hiddenReason(undefined, { now }) === "deleted", "contact not loaded = deleted");
assert(hiddenReason(houses[8], { now, hideSummer: true }) === "deceased", "deceased beats summer");
assert(hiddenReason(houses[9], { now }) === "moved", "moved is hidden");
assert(hiddenReason(houses[10], { now }) === "moved", "moved spelled out is hidden, even with summer visible");
assert(isRemovedReason("moved"), "moved is a removed reason");
assert(isTaggedContact(["Moved"]) && !isTaggedContact(["Summer home"]), "moved counts as tagged");
assert(matchesTagFilter(["moved"], "Moved"), "Moved filter matches");
assert(!showInContactList(["Moved"], "", "main") && showInContactList(["Moved"], "", "tagged"), "moved off main list, in Tagged");
assert(hiddenSummary([{ reason: "moved" }, { reason: "deceased" }]) === "1 deceased, 1 moved", "summary lists moved");

const stops = ["a", "b", "c", "x", "f", "g"].map((householdId, position) => ({ householdId, position }));
assert(skipHiddenStops(stops, houses, { now }).map((s) => s.householdId).join() === "a,g", "skips tagged, missing (deleted) and deferred");
assert(skipHiddenStops(stops, houses, { now, hideSummer: true }).map((s) => s.householdId).join() === "a", "also summer when hidden");
assert(hiddenSummary([{ reason: "deceased" }, { reason: "deleted" }, { reason: "deceased" }]) === "1 deleted, 2 deceased", "summary order and counts");

// Saving the visible list must keep hidden stops (summer homes included) untouched and in place.
const existing = ["a", "g", "b", "x", "f"].map((householdId, position) => ({ householdId, position }));
const kept = planRouteSave(["a"], existing, houses, { now, hideSummer: true });
assert(kept.held.sort().join() === "b,f,g,x", `held: ${kept.held}`);
assert(kept.ids.join() === "a,g,b,x,f", `order: ${kept.ids}`);
const noSummer = planRouteSave(["a", "g"], existing, houses, { now });
assert(!noSummer.held.includes("g") && noSummer.ids.includes("g"), "summer homes are ordinary stops when shown");
assert(planRouteSave(["a"], existing, houses, { now: new Date("2026-12-14T12:00:00-05:00") }).held.includes("f") === false, "deferred stop is ordinary after the date");

console.log("route hidden stops ok");
