"use client";

/**
 * Offline mode, browser side.
 * - Saves what the signed-in person can see (from /api/offline/snapshot) in IndexedDB, refreshed while online.
 * - Queues visits logged without a connection and sends them on their own when the connection is back.
 * The queue is kept per user and survives sign-out / an expired session; only the same person's session sends it.
 */
import { useSyncExternalStore } from "react";
import { idbAll, idbAvailable, idbClear, idbGet, idbReplace, idbReplaceAll, QUEUE, SNAPSHOT } from "@/lib/offline/idb";
import { isClientId, runQueue, upsertQueued, type QueuedVisit, type SendResult } from "@/lib/offline/core";
import type { AppData, VisitInput } from "@/lib/types";
import type { PreplannerTask } from "@/lib/preplanner-tasks";
import type { PlannerDay } from "@/lib/planner";

export interface OfflineSnapshot {
  userId: string;
  savedAt: string;
  build: string;
  data: AppData;
  plannerDays: PlannerDay[];
  preplannerTasks: PreplannerTask[];
}

export interface OfflineState {
  online: boolean;
  userId: string | null;
  queue: QueuedVisit[];
  syncing: boolean;
  /** Signed out or session expired while visits are waiting. */
  needsSignIn: boolean;
  /** When the last batch finished sending (for a short "Synced"). */
  syncedAt: number;
  snapshotAt: string | null;
}

const SNAPSHOT_KEY = "current";
const SNAPSHOT_MIN_AGE_MS = 5 * 60 * 1000;
const SNAPSHOT_EVERY_MS = 10 * 60 * 1000;
const RETRY_EVERY_MS = 30 * 1000;

const initial: OfflineState = { online: true, userId: null, queue: [], syncing: false, needsSignIn: false, syncedAt: 0, snapshotAt: null };
let state: OfflineState = initial;
const listeners = new Set<() => void>();
const syncedListeners = new Set<(count: number) => void>();
let started = false;
let snapshotsEnabled = true;
let syncing: Promise<void> | null = null;
let refreshing: Promise<void> | null = null;

function set(patch: Partial<OfflineState>) {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useOffline(): OfflineState {
  return useSyncExternalStore(subscribe, () => state, () => initial);
}

export function getOfflineState() {
  return state;
}

/** Visits waiting for this user. */
export function pendingFor(current: OfflineState): QueuedVisit[] {
  return current.queue.filter((entry) => entry.userId === current.userId);
}

export function isOffline() {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

/** A server call that failed because there was no connection (not a server answer). */
export function isNetworkError(error: unknown) {
  if (isOffline()) return true;
  const message = error instanceof Error ? `${error.name} ${error.message}` : String(error ?? "");
  return /failed to fetch|networkerror|network error|load failed|fetch failed|network request failed|the internet connection appears to be offline|ERR_INTERNET_DISCONNECTED|ERR_NETWORK/i.test(message);
}

export const OFFLINE_TEXTING = "You're offline. Texting needs internet. Try again when you have signal.";
export const OFFLINE_NEEDS_INTERNET = "You're offline. This needs internet. Your saved contacts and visits still work.";

export function newClientId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

async function readQueue(): Promise<QueuedVisit[]> {
  if (!idbAvailable()) return state.queue;
  try {
    return await idbAll<QueuedVisit>(QUEUE);
  } catch {
    return state.queue;
  }
}

async function writeQueue(next: QueuedVisit[]) {
  set({ queue: next });
  if (!idbAvailable()) return;
  await idbReplaceAll(QUEUE, next).catch(() => undefined);
}

/** Save a visit on this device to send later. Returns the visit's id. */
export async function queueVisit(input: VisitInput): Promise<string> {
  const userId = state.userId;
  if (!userId) throw new Error("Open Cora Connect while online once so it knows who you are.");
  const current = await readQueue();
  const clientId = !input.id && input.clientId && isClientId(input.clientId) ? input.clientId : newClientId();
  const next = upsertQueued(current, userId, input, clientId, new Date().toISOString());
  await writeQueue(next);
  if (!isOffline()) void syncNow();
  const saved = next.find((entry) => (entry.input.id || entry.clientId) === (input.id || clientId));
  return saved ? saved.input.id || saved.clientId : clientId;
}

/** True when this visit (by its id) is still only on this device. */
export function isQueuedVisit(id: string | undefined) {
  if (!id) return false;
  return state.queue.some((entry) => entry.userId === state.userId && (entry.input.id || entry.clientId) === id && !entry.input.id);
}

async function sendOne(entry: QueuedVisit): Promise<SendResult> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch("/api/offline/visits", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      cache: "no-store",
      redirect: "manual",
      signal: controller.signal,
      body: JSON.stringify({ userId: entry.userId, input: entry.input }),
    });
    if (response.type === "opaqueredirect" || response.status === 401 || (response.status >= 300 && response.status < 400)) return { kind: "auth" };
    if (response.status === 409) return { kind: "other-user" };
    let body: { ok?: boolean; id?: string; error?: string } = {};
    try {
      body = await response.json();
    } catch {
      return { kind: "retry", error: `Server answered ${response.status}` };
    }
    if (response.ok && body.ok) return { kind: "ok", id: body.id ?? entry.clientId };
    if (response.status === 400 || response.status === 403 || response.status === 422) return { kind: "rejected", error: body.error || "Could not save the visit." };
    return { kind: "retry", error: body.error || `Server answered ${response.status}` };
  } catch (error) {
    return { kind: "retry", error: error instanceof Error ? error.message : "Network error" };
  } finally {
    window.clearTimeout(timer);
  }
}

/** Send waiting visits now (no-op offline, or while another send is running). */
export function syncNow(options: { includeFailed?: boolean } = {}): Promise<void> {
  if (syncing) return syncing;
  syncing = (async () => {
    try {
      const userId = state.userId;
      if (!userId || isOffline()) return;
      const queue = await readQueue();
      const mine = queue.filter((entry) => entry.userId === userId && (entry.state === "pending" || options.includeFailed));
      if (!mine.length) {
        set({ queue, needsSignIn: false });
        return;
      }
      set({ syncing: true, queue });
      const outcome = await runQueue(queue, userId, sendOne, options);
      // Visits queued or edited while this ran are kept.
      const latest = await readQueue();
      const sent = new Set(outcome.sent);
      const remaining = new Map(outcome.remaining.map((entry) => [entry.clientId, entry]));
      const original = new Map(queue.map((entry) => [entry.clientId, entry]));
      const finalQueue: QueuedVisit[] = [];
      for (const item of latest) {
        const before = original.get(item.clientId);
        if (before && item.updatedAt > before.updatedAt) {
          // Edited while it was being sent: if the first version got through, the edit updates that visit.
          finalQueue.push(sent.has(item.clientId) && !item.input.id ? { ...item, input: { ...item.input, id: item.clientId, clientId: undefined } } : item);
          continue;
        }
        if (sent.has(item.clientId)) continue;
        finalQueue.push(remaining.get(item.clientId) ?? item);
      }
      await writeQueue(finalQueue);
      set({ needsSignIn: outcome.stoppedForAuth, syncedAt: outcome.sent.length ? Date.now() : state.syncedAt });
      if (outcome.sent.length) {
        for (const listener of syncedListeners) listener(outcome.sent.length);
        void refreshSnapshot(true);
      }
    } finally {
      set({ syncing: false });
      syncing = null;
    }
  })();
  return syncing;
}

/** Drop one visit that the server refused. */
export async function discardQueued(clientId: string) {
  const queue = await readQueue();
  await writeQueue(queue.filter((entry) => entry.clientId !== clientId));
}

export function onVisitsSynced(listener: (count: number) => void) {
  syncedListeners.add(listener);
  return () => {
    syncedListeners.delete(listener);
  };
}

export async function loadSnapshot(): Promise<OfflineSnapshot | undefined> {
  if (!idbAvailable()) return undefined;
  try {
    return await idbGet<OfflineSnapshot>(SNAPSHOT, SNAPSHOT_KEY);
  } catch {
    return undefined;
  }
}

/** Pull a fresh copy of everything this person can see and keep it on the device. */
export function refreshSnapshot(force = false): Promise<void> {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    try {
      if (!snapshotsEnabled || isOffline() || !idbAvailable()) return;
      if (!force && state.snapshotAt && Date.now() - Date.parse(state.snapshotAt) < SNAPSHOT_MIN_AGE_MS) return;
      const response = await fetch("/api/offline/snapshot", { credentials: "same-origin", cache: "no-store", redirect: "manual" });
      if (response.type === "opaqueredirect" || response.status === 401) {
        // Signed out: nothing of the old account stays on the device (waiting visits do, for when he signs in again).
        await clearOfflineData();
        return;
      }
      if (!response.ok) return;
      const body = (await response.json()) as { ok?: boolean } & OfflineSnapshot;
      if (!body.ok || !body.userId || !body.data) return;
      if (state.userId && body.userId !== state.userId) return;
      const snapshot: OfflineSnapshot = {
        userId: body.userId,
        savedAt: body.savedAt,
        build: body.build,
        data: body.data,
        plannerDays: body.plannerDays ?? [],
        preplannerTasks: body.preplannerTasks ?? [],
      };
      // Only one account's data is ever kept on a device.
      await idbReplace(SNAPSHOT, snapshot, SNAPSHOT_KEY);
      set({ snapshotAt: snapshot.savedAt });
    } catch {
      // Try again on the next round.
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

/** Sign-out: remove the saved copy of the account's data. Waiting visits stay for when the same person signs in. */
export async function clearOfflineData() {
  set({ snapshotAt: null });
  if (!idbAvailable()) return;
  await idbClear(SNAPSHOT).catch(() => undefined);
}

/** Start offline mode for the signed-in person (once per page). */
export function startOffline(userId: string, options: { saveSnapshots: boolean; offlineView?: boolean }) {
  snapshotsEnabled = options.saveSnapshots;
  set({ userId, online: !isOffline() });
  if (started) return () => undefined;
  started = true;
  void (async () => {
    set({ queue: await readQueue() });
    const snap = await loadSnapshot();
    if (snap && snap.userId !== userId && !options.offlineView) await clearOfflineData();
    else if (snap) set({ snapshotAt: snap.savedAt });
    if (!isOffline()) {
      void syncNow();
      if (!options.offlineView) void refreshSnapshot();
    }
    try {
      await navigator.storage?.persist?.();
    } catch {
      // Best effort: asks the browser not to evict saved data.
    }
  })();
  const onOnline = () => {
    set({ online: true });
    void syncNow();
    void refreshSnapshot();
  };
  const onOffline = () => set({ online: false });
  const onVisible = () => {
    if (document.visibilityState !== "visible") return;
    set({ online: !isOffline() });
    void syncNow();
    void refreshSnapshot();
  };
  window.addEventListener("online", onOnline);
  window.addEventListener("offline", onOffline);
  document.addEventListener("visibilitychange", onVisible);
  const retry = window.setInterval(() => {
    if (pendingFor(state).some((entry) => entry.state === "pending")) void syncNow();
  }, RETRY_EVERY_MS);
  const snap = window.setInterval(() => {
    if (document.visibilityState === "visible") void refreshSnapshot();
  }, SNAPSHOT_EVERY_MS);
  return () => {
    started = false;
    window.removeEventListener("online", onOnline);
    window.removeEventListener("offline", onOffline);
    document.removeEventListener("visibilitychange", onVisible);
    window.clearInterval(retry);
    window.clearInterval(snap);
  };
}

/** For the sign-in page: how many visits are waiting on this device. */
export async function waitingCount(): Promise<number> {
  const queue = await readQueue();
  return queue.length;
}
