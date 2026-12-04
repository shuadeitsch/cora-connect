import { isDeferred, skipDeferredStops, withDeferredStopsKept } from "../lib/defer-state";

function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}

const now = new Date("2026-12-04T12:00:00-05:00");
const after = new Date("2026-12-13T12:00:00-05:00");

assert(isDeferred({ deferredUntil: "2026-12-13" }, now), "Dec 4 is still deferred");
assert(!isDeferred({ deferredUntil: "2026-12-13" }, after), "comes back on Dec 13");
assert(!isDeferred({ deferredUntil: null }, now), "unset is not deferred");
assert(!isDeferred({}, now), "missing date is not deferred");

const households = [
  { id: "a", deferredUntil: null },
  { id: "b", deferredUntil: "2026-12-13" },
  { id: "c", deferredUntil: null },
  { id: "d", deferredUntil: "2026-12-13" },
  { id: "e", deferredUntil: null },
];
const stops = ["a", "b", "c", "d", "e"].map((householdId, position) => ({ householdId, position }));
const visible = skipDeferredStops(stops, households, now);
assert(visible.map((s) => s.householdId).join() === "a,c,e", "skips deferred, keeps order");
assert(skipDeferredStops(stops, households, after).length === 5, "all stops come back after Chanukah");

const reordered = withDeferredStopsKept(["e", "c", "a"], stops, households, now);
assert(reordered.join() === "e,b,c,d,a", `held stops stay near their old places, got ${reordered.join()}`);
assert(withDeferredStopsKept(["a", "c", "e"], stops, households, now).join() === "a,b,c,d,e", "same visible order keeps original interleave");
assert(withDeferredStopsKept(["a", "c", "e"], stops, households, after).join() === "a,c,e", "after Chanukah, save does not reinsert");

console.log("defer route stops ok");
