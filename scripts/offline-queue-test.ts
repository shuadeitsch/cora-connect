import { mergePendingVisits, runQueue, upsertQueued, visitIdOf, type QueuedVisit, type SendResult } from "../lib/offline/core";
import type { AppData, HouseholdView, VisitInput } from "../lib/types";

function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";
const ME = "user-me";
const OTHER = "user-other";

function visit(householdId: string, details: string, extra: Partial<VisitInput> = {}): VisitInput {
  return { householdId, visitDate: "2026-12-04", status: "completed", reaction: "positive", details, visited: "Chanukah 5787", visitedBy: "", activities: [], ...extra };
}

/** A pretend server that behaves like saveVisit: a new visit's clientId becomes its id; a repeat is a no-op. */
function server() {
  const rows = new Map<string, VisitInput>();
  let inserts = 0;
  return {
    rows,
    get inserts() {
      return inserts;
    },
    save(input: VisitInput): string {
      if (input.id) {
        if (!rows.has(input.id)) throw new Error("That visit is no longer here.");
        rows.set(input.id, input);
        return input.id;
      }
      const id = input.clientId!;
      if (rows.has(id)) return id;
      rows.set(id, input);
      inserts += 1;
      return id;
    },
  };
}

async function main() {
  // 1. Queue: new visits get their client id; an edit of a waiting visit changes the same entry.
  let queue: QueuedVisit[] = [];
  queue = upsertQueued(queue, ME, visit("h1", "first"), A, "2026-12-04T10:00:00.000Z");
  queue = upsertQueued(queue, ME, visit("h2", "second"), B, "2026-12-04T10:01:00.000Z");
  assert(queue.length === 2, "two queued");
  assert(queue[0]!.input.clientId === A && !queue[0]!.input.id, "new visit carries client id");
  queue = upsertQueued(queue, ME, visit("h1", "first, edited", { id: A }), C, "2026-12-04T10:02:00.000Z");
  assert(queue.length === 2, "editing a waiting visit does not add another");
  assert(queue[0]!.input.details === "first, edited" && queue[0]!.input.clientId === A && !queue[0]!.input.id, "edit keeps it a new visit with the same client id");
  // Edit of a visit already on the server is its own entry with input.id.
  queue = upsertQueued(queue, ME, visit("h3", "edit synced", { id: "server-visit" }), C, "2026-12-04T10:03:00.000Z");
  assert(queue.length === 3 && visitIdOf(queue[2]!) === "server-visit" && !queue[2]!.input.clientId, "edit of a synced visit");
  // Someone else's waiting visit on the same device.
  queue = upsertQueued(queue, OTHER, visit("h9", "not mine"), "44444444-4444-4444-8444-444444444444", "2026-12-04T09:00:00.000Z");

  // 2. Offline: every send fails with a network error -> nothing lost, stops after the first try.
  const srv = server();
  srv.rows.set("server-visit", visit("h3", "old"));
  let calls = 0;
  let out = await runQueue(queue, ME, async () => {
    calls += 1;
    throw new TypeError("Failed to fetch");
  });
  assert(calls === 1, "stops hammering when the connection is down");
  assert(out.sent.length === 0 && out.remaining.length === 4, "nothing lost offline");

  // 3. Flaky: the server saves the first visit but the answer is lost; retry must not duplicate.
  let lose = true;
  out = await runQueue(out.remaining, ME, async (entry): Promise<SendResult> => {
    const id = srv.save(entry.input);
    if (lose) {
      lose = false;
      return { kind: "retry", error: "response lost" };
    }
    return { kind: "ok", id };
  });
  assert(out.sent.length === 0 && srv.inserts === 1, "first send stored, answer lost");
  out = await runQueue(out.remaining, ME, async (entry) => ({ kind: "ok", id: srv.save(entry.input) }));
  assert(out.sent.length === 3, "my three visits sent");
  assert(srv.inserts === 2, `no duplicate visits (inserts=${srv.inserts})`);
  assert(srv.rows.get(A)!.details === "first, edited", "edited text saved");
  assert(srv.rows.get("server-visit")!.details === "edit synced", "edit of synced visit applied");
  assert(out.remaining.length === 1 && out.remaining[0]!.userId === OTHER, "other user's visit left alone");

  // 4. Session expired: keep everything, stop at the first auth answer.
  queue = upsertQueued([], ME, visit("h1", "a"), A, "2026-12-04T11:00:00.000Z");
  queue = upsertQueued(queue, ME, visit("h2", "b"), B, "2026-12-04T11:01:00.000Z");
  calls = 0;
  out = await runQueue(queue, ME, async () => {
    calls += 1;
    return { kind: "auth" };
  });
  assert(out.stoppedForAuth && calls === 1 && out.remaining.length === 2 && out.remaining.every((e) => e.state === "pending"), "auth keeps the queue");

  // 5. Rejected: marked failed with the reason, others still go; failed ones are skipped next time.
  out = await runQueue(queue, ME, async (entry) => (entry.clientId === A ? { kind: "rejected", error: "That household isn't on your routes." } : { kind: "ok", id: entry.clientId }));
  assert(out.sent.length === 1 && out.remaining.length === 1 && out.remaining[0]!.state === "failed" && out.remaining[0]!.error!.includes("routes"), "rejected is kept as failed");
  calls = 0;
  await runQueue(out.remaining, ME, async () => {
    calls += 1;
    return { kind: "ok", id: A };
  });
  assert(calls === 0, "failed entries wait for Try again");
  const retried = await runQueue(out.remaining, ME, async () => ({ kind: "ok", id: A }), { includeFailed: true });
  assert(retried.sent.length === 1, "Try again sends failed ones");

  // 6. Showing waiting visits on top of saved data (only the signed-in person's).
  const house = {
    id: "h1", name: "Cohen", city: "Bangor", state: "ME", projectId: null, projectName: null, scheduleName: "", categoryNames: [],
    contactVisits: [], visitCount: 0, latestVisited: "", latestReaction: null, lastVisitAt: null, lastStatus: null,
  } as unknown as HouseholdView;
  const data = { viewer: { id: ME, name: "Mendel" }, households: [house], visits: [] } as unknown as AppData;
  const pending = upsertQueued([], ME, visit("h1", "lit menorah"), A, "2026-12-04T12:00:00.000Z");
  const withOther = upsertQueued(pending, OTHER, visit("h1", "secret"), B, "2026-12-04T12:00:00.000Z");
  const merged = mergePendingVisits(data, withOther);
  const shown = merged.households[0]!;
  assert(shown.contactVisits.length === 1 && shown.contactVisits[0]!.id === A && shown.contactVisits[0]!.notes === "lit menorah", "waiting visit shows on the contact");
  assert(shown.visitCount === 1 && shown.lastVisitAt === "2026-12-04", "counts and last visit updated");
  assert(merged.visits.length === 1 && merged.visits[0]!.id === A, "waiting visit in the visit list");
  assert(!JSON.stringify(merged).includes("secret"), "another user's waiting visit never shows");
  assert(mergePendingVisits(merged, withOther).households[0]!.contactVisits.length === 1, "merging twice does not double");
  assert(mergePendingVisits(data, []) === data, "nothing waiting: same data");

  console.log("offline queue tests passed");
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
