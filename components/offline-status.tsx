"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { CloudOff, RefreshCw, Check, AlertTriangle } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useToast } from "@/components/toast";
import { mergePendingVisits } from "@/lib/offline/core";
import { discardQueued, onVisitsSynced, pendingFor, startOffline, syncNow, useOffline } from "@/lib/offline/client";
import type { AppData } from "@/lib/types";

/** Starts offline mode for the signed-in person: saves their data on the device and sends waiting visits. */
export function OfflineSync({ userId, saveSnapshots, offlineView = false }: { userId: string; saveSnapshots: boolean; offlineView?: boolean }) {
  const router = useRouter();
  const toast = useToast();
  useEffect(() => startOffline(userId, { saveSnapshots, offlineView }), [userId, saveSnapshots, offlineView]);
  useEffect(
    () =>
      onVisitsSynced((count) => {
        toast({ title: count === 1 ? "1 saved visit synced" : `${count} saved visits synced` });
        if (!offlineView) router.refresh();
      }),
    [offlineView, router, toast],
  );
  return null;
}

/** Saved data plus visits still waiting to sync, so a visit logged offline shows right away. */
export function useWithPendingVisits(data: AppData): AppData {
  const offline = useOffline();
  return useMemo(() => mergePendingVisits(data, offline.queue), [data, offline.queue]);
}

function savedLabel(iso: string | null) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/** Small status pill: offline, visits waiting, synced. Shows nothing when online and idle. */
export function OfflineStatus({ offlineView = false }: { offlineView?: boolean }) {
  const offline = useOffline();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!offline.syncedAt) return;
    setNow(Date.now());
    const timer = window.setTimeout(() => setNow(Date.now()), 5000);
    return () => window.clearTimeout(timer);
  }, [offline.syncedAt]);
  const mine = pendingFor(offline);
  const waiting = mine.filter((entry) => entry.state === "pending");
  const failed = mine.filter((entry) => entry.state === "failed");
  const showOffline = !offline.online || offlineView;
  const justSynced = offline.syncedAt > 0 && now - offline.syncedAt < 5000 && !mine.length;
  if (!showOffline && !mine.length && !justSynced) return null;

  const visits = (n: number) => (n === 1 ? "1 visit" : `${n} visits`);
  let label = "";
  let tone = "border-amber-600/50 bg-amber-50 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200";
  let Icon = CloudOff;
  if (failed.length) {
    label = `${visits(failed.length)} couldn't sync`;
    tone = "border-destructive/50 bg-destructive/10 text-destructive";
    Icon = AlertTriangle;
  } else if (offline.needsSignIn && waiting.length) {
    label = `Sign in to sync ${visits(waiting.length)}`;
    Icon = AlertTriangle;
  } else if (showOffline) {
    label = waiting.length ? `Offline · ${visits(waiting.length)} waiting to sync` : "Offline · showing saved data";
  } else if (waiting.length) {
    label = offline.syncing ? `Syncing ${visits(waiting.length)}…` : `${visits(waiting.length)} waiting to sync`;
    Icon = RefreshCw;
  } else if (justSynced) {
    label = "Synced";
    tone = "border-emerald-600/40 bg-emerald-50 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200";
    Icon = Check;
  }

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          role="status"
          aria-live="polite"
          className={`inline-flex h-6 max-w-full items-center gap-1 rounded-full border px-2 text-[11px] leading-4 font-medium whitespace-nowrap ${tone}`}
        >
          <Icon className={`size-3 shrink-0 ${offline.syncing ? "animate-spin" : ""}`} />
          <span className="truncate">{label}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-3 text-sm">
        {showOffline ? (
          <p className="text-foreground">
            No internet. You&apos;re seeing the data saved on this device{offline.snapshotAt ? ` (${savedLabel(offline.snapshotAt)})` : ""}. Visits you log are kept here and sync on their own when you&apos;re back online.
          </p>
        ) : null}
        {offline.needsSignIn && waiting.length ? <p className="mt-2 text-foreground">Your sign-in ran out. Sign in again and the visits will sync. They stay on this device until then.</p> : null}
        {waiting.length && !showOffline && !offline.needsSignIn ? <p className="text-foreground">Sending visits saved on this device…</p> : null}
        {failed.length ? (
          <div className="mt-2 space-y-2">
            {failed.map((entry) => (
              <div key={entry.clientId} className="rounded-lg border border-border p-2">
                <p className="text-xs text-muted-foreground">{entry.input.visitDate || entry.createdAt.slice(0, 10)}</p>
                <p className="text-foreground">{entry.error || "The server didn't accept this visit."}</p>
                <button type="button" className="mt-1 text-xs font-medium text-destructive" onClick={() => { if (window.confirm("Discard this visit? It hasn't been saved anywhere else.")) void discardQueued(entry.clientId); }}>
                  Discard
                </button>
              </div>
            ))}
          </div>
        ) : null}
        {(waiting.length || failed.length) && offline.online ? (
          <button type="button" className="mt-3 inline-flex h-9 items-center gap-1.5 rounded-full border border-border px-3 text-xs font-medium" onClick={() => void syncNow({ includeFailed: true })}>
            <RefreshCw className="size-3.5" /> Try again now
          </button>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
