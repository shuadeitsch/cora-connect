/**
 * Offline mode: pure pieces (no browser APIs) so they can be tested with tsx.
 * - mergePendingVisits: show visits logged offline right away on top of the saved data.
 * - runQueue: send queued visits one by one; idempotent because each carries a client id
 *   that becomes the visit id on the server (a retry of a saved visit is a no-op).
 */
import { applySandboxVisit } from "@/lib/tutorial-sandbox";
import type { AppData, VisitInput } from "@/lib/types";
import { defaultVisitedBy } from "@/lib/visited";

export type QueueState = "pending" | "failed";

export interface QueuedVisit {
  /** Client-generated UUID. New visits use it as the visit id; edits keep input.id. */
  clientId: string;
  /** The signed-in user who logged it. Only that user's session ever sends it. */
  userId: string;
  input: VisitInput;
  createdAt: string;
  updatedAt: string;
  attempts: number;
  state: QueueState;
  /** Last reason it couldn't be saved (shown for failed entries). */
  error?: string;
}

/** What the server said for one queued visit. */
export type SendResult =
  | { kind: "ok"; id: string }
  /** Signed out / session expired: keep everything and stop until he signs in. */
  | { kind: "auth" }
  /** Signed in as someone else on this device: leave it for its owner. */
  | { kind: "other-user" }
  /** The server refused it (permission, contact gone…). Won't fix itself by retrying. */
  | { kind: "rejected"; error: string }
  /** No connection, timeout, 5xx: try again later. */
  | { kind: "retry"; error: string };

export interface RunOutcome {
  sent: string[];
  remaining: QueuedVisit[];
  stoppedForAuth: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isClientId(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

/** The id the visit has (or will have) on the server. */
export function visitIdOf(entry: QueuedVisit): string {
  return entry.input.id || entry.clientId;
}

/** Add or update a queued visit. Editing a visit that is still waiting changes that same entry. */
export function upsertQueued(queue: QueuedVisit[], userId: string, input: VisitInput, clientId: string, now: string): QueuedVisit[] {
  const targetId = input.id || clientId;
  const index = queue.findIndex((entry) => entry.userId === userId && visitIdOf(entry) === targetId);
  if (index >= 0) {
    const prior = queue[index]!;
    const next: QueuedVisit = {
      ...prior,
      // A visit that was never sent stays "new" (no input.id) so the server creates it with the client id.
      input: { ...input, id: prior.input.id, clientId: prior.input.id ? undefined : prior.clientId },
      updatedAt: now,
      state: "pending",
      error: undefined,
    };
    return queue.map((entry, i) => (i === index ? next : entry));
  }
  const entry: QueuedVisit = {
    clientId,
    userId,
    input: { ...input, clientId: input.id ? undefined : clientId },
    createdAt: now,
    updatedAt: now,
    attempts: 0,
    state: "pending",
  };
  return [...queue, entry];
}

/** Send this user's pending visits in the order they were logged. Never throws. */
export async function runQueue(
  queue: QueuedVisit[],
  userId: string,
  send: (entry: QueuedVisit) => Promise<SendResult>,
  options: { includeFailed?: boolean } = {},
): Promise<RunOutcome> {
  const sent: string[] = [];
  let stoppedForAuth = false;
  const remaining: QueuedVisit[] = [];
  const ordered = [...queue].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (const entry of ordered) {
    const mine = entry.userId === userId;
    const eligible = mine && !stoppedForAuth && (entry.state === "pending" || options.includeFailed);
    if (!eligible) {
      remaining.push(entry);
      continue;
    }
    let result: SendResult;
    try {
      result = await send(entry);
    } catch (error) {
      result = { kind: "retry", error: error instanceof Error ? error.message : "Network error" };
    }
    const attempts = entry.attempts + 1;
    if (result.kind === "ok") {
      sent.push(entry.clientId);
      continue;
    }
    if (result.kind === "auth") {
      stoppedForAuth = true;
      remaining.push(entry);
      continue;
    }
    if (result.kind === "other-user") {
      remaining.push(entry);
      continue;
    }
    if (result.kind === "rejected") {
      remaining.push({ ...entry, attempts, state: "failed", error: result.error });
      continue;
    }
    remaining.push({ ...entry, attempts, state: "pending", error: result.error });
    // The connection is down again; stop and wait for the next try instead of hammering.
    break;
  }
  // Anything after a network break keeps its place.
  for (const entry of ordered) {
    if (!sent.includes(entry.clientId) && !remaining.some((item) => item.clientId === entry.clientId)) remaining.push(entry);
  }
  return { sent, remaining, stoppedForAuth };
}

/** Saved data plus visits still waiting to sync, so they show right away. */
export function mergePendingVisits(data: AppData, queue: QueuedVisit[]): AppData {
  const mine = queue.filter((entry) => entry.userId === data.viewer.id);
  if (!mine.length) return data;
  const byHouse = new Map<string, QueuedVisit[]>();
  for (const entry of mine) {
    const list = byHouse.get(entry.input.householdId) ?? [];
    list.push(entry);
    byHouse.set(entry.input.householdId, list);
  }
  const households = data.households.map((house) => {
    const entries = byHouse.get(house.id);
    if (!entries) return house;
    let next = house;
    for (const entry of entries) {
      const prior = (next.contactVisits ?? []).find((item) => item.id === visitIdOf(entry));
      next = applySandboxVisit(next, { ...entry.input, id: visitIdOf(entry), visitDate: entry.input.visitDate || prior?.visitDate || entry.createdAt.slice(0, 10) });
      next = {
        ...next,
        contactVisits: next.contactVisits.map((item) =>
          item.id === visitIdOf(entry)
            ? { ...item, createdAt: prior?.createdAt ?? entry.createdAt, createdBy: data.viewer.id, canRemove: false, canEditVisit: true, projectId: prior?.projectId ?? item.projectId, visitedBy: item.visitedBy || prior?.visitedBy || defaultVisitedBy(house.state, item.visited) || data.viewer.name }
            : item,
        ),
      };
    }
    return next;
  });
  const houseById = new Map(households.map((house) => [house.id, house]));
  const known = new Set(data.visits.map((visit) => visit.id));
  const visits = data.visits.map((visit) => {
    const entry = mine.find((item) => visitIdOf(item) === visit.id);
    if (!entry) return visit;
    return {
      ...visit,
      visitDate: entry.input.visitDate || visit.visitDate,
      status: (entry.input.status || null) as typeof visit.status,
      reaction: (entry.input.reaction || null) as typeof visit.reaction,
      details: entry.input.details,
      activities: entry.input.activities ?? visit.activities,
    };
  });
  for (const entry of mine) {
    const id = visitIdOf(entry);
    if (known.has(id) || entry.input.id) continue;
    const house = houseById.get(entry.input.householdId);
    if (!house) continue;
    visits.push({
      id,
      householdId: house.id,
      householdName: house.name,
      visitorId: data.viewer.id,
      visitorName: defaultVisitedBy(house.state, entry.input.visited) ? (entry.input.visitedBy ?? "").trim() || defaultVisitedBy(house.state, entry.input.visited) : data.viewer.name,
      visitDate: entry.input.visitDate || entry.createdAt.slice(0, 10),
      status: (entry.input.status || null) as (typeof visits)[number]["status"],
      reaction: (entry.input.reaction || null) as (typeof visits)[number]["reaction"],
      details: entry.input.details,
      followUpDate: null,
      scheduleName: house.scheduleName,
      categoryNames: house.categoryNames,
      projectName: house.projectName,
      createdAt: entry.createdAt,
      activities: entry.input.activities ?? [],
    });
  }
  return { ...data, households, visits };
}
