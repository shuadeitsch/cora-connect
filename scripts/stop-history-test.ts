import { stopHistory } from "../lib/stop-history";
import type { ContactVisitView, MessageThread } from "../lib/types";

function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}

function cv(partial: Partial<ContactVisitView>): ContactVisitView {
  return {
    id: partial.id ?? "v",
    visited: "Chanukah 5786",
    visitedBy: null,
    reaction: null,
    notes: "",
    visitDate: null,
    status: "completed",
    createdAt: "2025-01-01T00:00:00.000Z",
    createdBy: null,
    canRemove: false,
    canEditVisit: false,
    activities: [],
    ...partial,
  };
}

const now = new Date("2026-12-04T17:00:00Z");

// Never visited: nothing, a blank Visited row, and a legacy row don't count.
assert(stopHistory({ contactVisits: [] }, [], now).summary === "Never visited", "empty");
assert(stopHistory({ contactVisits: [cv({ id: "a", visited: "" }), cv({ id: "legacy-h1", visited: "Summer 5786" })] }, [], now).summary === "Never visited", "blank + legacy");
assert(stopHistory(undefined, [], now).visits.length === 0, "missing household");

// Several visits, newest first, with reaction label.
const many = stopHistory({
  contactVisits: [
    cv({ id: "old", visitDate: "2024-12-20", reaction: "cold", notes: "Not home" }),
    cv({ id: "new", visitDate: "2025-11-12", reaction: "very_happy", notes: "Lit the menorah", visitedBy: "Zevi" }),
    cv({ id: "mid", visitDate: "2025-06-01", visited: "Summer 5785" }),
  ],
}, [], now);
assert(many.summary === "Visited 3 times · last Nov 12, 2025, Very happy", `many summary: ${many.summary}`);
assert(many.visits.map((v) => v.id).join() === "new,mid,old", "newest first");
assert(many.visits[0]!.notes === "Lit the menorah" && many.visits[0]!.visitedBy === "Zevi", "notes kept");
assert(many.visits[2]!.reaction === "Cold", "reaction label");

// One visit; a newer Deferred one is mentioned.
const deferred = stopHistory({ contactVisits: [cv({ id: "c", visitDate: "2025-11-12" }), cv({ id: "d", visitDate: "2026-12-01", status: "deferred" })] }, [], now);
assert(deferred.summary === "Visited once · last Nov 12, 2025 · deferred Dec 1, 2026", `deferred: ${deferred.summary}`);
assert(deferred.completedCount === 1 && deferred.visits.length === 2, "deferred counts");
const onlyDeferred = stopHistory({ contactVisits: [cv({ id: "d", visitDate: "2026-12-01", status: "deferred" })] }, [], now);
assert(onlyDeferred.summary === "Never visited · deferred Dec 1, 2026", `only deferred: ${onlyDeferred.summary}`);

// No date: falls back to the Visited season.
assert(stopHistory({ contactVisits: [cv({ id: "s", visited: "Summer 5785", visitDate: null, createdAt: "" })] }, [], now).summary === "Visited once · last Summer 5785", "season fallback");

// Texts.
function thread(partial: Partial<MessageThread>): MessageThread {
  return { id: "t", orgId: "o", householdId: "h", personId: null, channelId: null, channelType: "sms_twilio", contactAddress: "", projectId: null, lastAt: "", lastPreview: "", lastDirection: "out", unreadCount: 0, lastInboundAt: null, ...partial };
}
assert(stopHistory({ contactVisits: [] }, [thread({ lastAt: "2026-12-01T20:00:00Z" })], now).message === "Last texted Dec 1", "texted");
assert(stopHistory({ contactVisits: [] }, [thread({ lastAt: "2026-12-01T20:00:00Z", lastDirection: "in", lastPreview: "Yes  please\ncome Sunday" })], now).message.startsWith("Replied Dec 1: “Yes please"), "replied");
assert(stopHistory({ contactVisits: [] }, [thread({ lastAt: "2026-12-02T20:00:00Z", lastInboundAt: "2026-11-29T20:00:00Z" })], now).message === "Last texted Dec 2 · replied Nov 29", "texted after reply");
assert(stopHistory({ contactVisits: [] }, [thread({ lastAt: "2025-12-02T20:00:00Z" })], now).message === "Last texted Dec 2, 2025", "older year");
assert(stopHistory({ contactVisits: [] }, [], now).message === "", "no threads");

console.log("stop history ok");
