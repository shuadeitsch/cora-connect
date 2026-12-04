"use client";

import { useMemo } from "react";
import { History, MessageSquare } from "lucide-react";
import { stopHistory, type StopHistory } from "@/lib/stop-history";
import type { AppData, MessageThread } from "@/lib/types";
import { cn } from "@/lib/utils";

/**
 * History for every stop, built once from data the page already has (visits and threads are loaded
 * together with the contacts, already limited to what this person may see), so no per-stop requests.
 */
export function useStopHistory(data: Pick<AppData, "households" | "messageThreads">) {
  return useMemo(() => {
    const houses = new Map(data.households.map((household) => [household.id, household]));
    const threads = new Map<string, MessageThread[]>();
    for (const thread of data.messageThreads ?? []) {
      if (!thread.householdId) continue;
      const list = threads.get(thread.householdId);
      if (list) list.push(thread);
      else threads.set(thread.householdId, [thread]);
    }
    const cache = new Map<string, StopHistory | null>();
    return (householdId: string): StopHistory | null => {
      if (cache.has(householdId)) return cache.get(householdId)!;
      const house = houses.get(householdId);
      const value = house ? stopHistory(house, threads.get(householdId)) : null;
      cache.set(householdId, value);
      return value;
    };
  }, [data.households, data.messageThreads]);
}

/** "Visited 3 times · last Nov 12, 2025, Warm" (or "Never visited"); tap to see every visit, newest first. */
export function StopHistoryLine({ history, className }: { history: StopHistory | null; className?: string }) {
  if (!history) return null;
  const visited = history.completedCount > 0;
  return (
    <div className={cn("mt-1 text-xs", className)}>
      {history.visits.length ? (
        <details className="group">
          <summary className="flex min-h-7 cursor-pointer list-none items-start gap-1 [&::-webkit-details-marker]:hidden">
            <History className={cn("mt-0.5 size-3.5 shrink-0", visited ? "text-green-700 dark:text-green-300" : "text-muted-foreground")} />
            <span className={cn("min-w-0", visited ? "font-medium text-foreground" : "text-muted-foreground")}>
              {history.summary}
              <span className="ml-1 text-link group-open:hidden">Show</span>
              <span className="ml-1 hidden text-link group-open:inline">Hide</span>
            </span>
          </summary>
          <ul className="mt-1 space-y-1 border-l-2 border-foreground/10 pl-3">
            {history.visits.map((visit) => (
              <li key={visit.id} className="leading-snug">
                <span className="font-medium text-foreground">{visit.date}</span>
                {visit.visited && visit.date !== visit.visited ? <span className="text-muted-foreground"> · {visit.visited}</span> : null}
                {visit.status === "deferred" ? <span className="text-orange-700 dark:text-orange-300"> · Deferred</span> : null}
                {visit.reaction ? <span className="text-foreground"> · {visit.reaction}</span> : null}
                {visit.visitedBy ? <span className="text-muted-foreground"> · {visit.visitedBy}</span> : null}
                {visit.notes ? <span className="block whitespace-pre-wrap text-muted-foreground">{visit.notes}</span> : null}
              </li>
            ))}
          </ul>
        </details>
      ) : (
        <p className="flex items-center gap-1 text-muted-foreground"><History className="size-3.5 shrink-0" /> {history.summary}</p>
      )}
      {history.message ? (
        <p className="mt-0.5 flex items-start gap-1 text-muted-foreground"><MessageSquare className="mt-0.5 size-3.5 shrink-0" /> <span className="min-w-0 break-words">{history.message}</span></p>
      ) : null}
    </div>
  );
}
