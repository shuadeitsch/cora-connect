import { visitReactionMeta } from "@/lib/constants";
import { channelFamily } from "@/lib/messaging";
import { isRealVisit } from "@/lib/visited";
import type { ContactVisitView, HouseholdView, MessageThread } from "@/lib/types";

export type StopVisit = {
  id: string;
  date: string;
  visited: string;
  status: "completed" | "deferred";
  reaction: string;
  visitedBy: string;
  notes: string;
};

export type StopHistory = {
  /** Every real visit, newest first (Completed and Deferred). */
  visits: StopVisit[];
  completedCount: number;
  summary: string;
  /** Short texting line, or "" when there's nothing (or the viewer can't message). */
  message: string;
};

function dayLabel(iso: string | null | undefined, withYear: boolean): string {
  if (!iso) return "";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T12:00:00Z`) : new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(withYear ? { year: "numeric" as const } : {}),
    timeZone: /^\d{4}-\d{2}-\d{2}$/.test(iso) ? "UTC" : "America/New_York",
  });
}

export function visitDateLabel(iso: string | null | undefined): string {
  return dayLabel(iso, true);
}

function shortDay(iso: string | null | undefined, now: Date): string {
  if (!iso) return "";
  const year = Number(new Date(iso).toLocaleDateString("en-US", { year: "numeric", timeZone: "America/New_York" }));
  const thisYear = Number(now.toLocaleDateString("en-US", { year: "numeric", timeZone: "America/New_York" }));
  return dayLabel(iso, year !== thisYear);
}

function sortKey(visit: Pick<ContactVisitView, "visitDate" | "createdAt">): string {
  return `${(visit.visitDate || visit.createdAt || "").slice(0, 10)}|${visit.createdAt ?? ""}`;
}

/** Visit and texting history for one route stop, from data already loaded for the page (no extra queries). */
export function stopHistory(
  household: Pick<HouseholdView, "contactVisits"> | undefined,
  threads: MessageThread[] = [],
  now = new Date(),
): StopHistory {
  const visits: StopVisit[] = (household?.contactVisits ?? [])
    .filter((visit) => !visit.id.startsWith("legacy-") && isRealVisit(visit.visited))
    .slice()
    .sort((a, b) => sortKey(b).localeCompare(sortKey(a)))
    .map((visit) => ({
      id: visit.id,
      date: visitDateLabel(visit.visitDate || visit.createdAt) || "No date",
      visited: visit.visited.trim(),
      status: visit.status === "deferred" ? "deferred" : "completed",
      reaction: visitReactionMeta(visit.reaction)?.label ?? "",
      visitedBy: visit.visitedBy?.trim() ?? "",
      notes: visit.notes?.trim() ?? "",
    }));
  const completed = visits.filter((visit) => visit.status === "completed");
  let summary: string;
  if (completed.length) {
    const last = completed[0]!;
    const times = completed.length === 1 ? "once" : `${completed.length} times`;
    summary = `Visited ${times} · last ${last.date === "No date" ? last.visited : last.date}${last.reaction ? `, ${last.reaction}` : ""}`;
  } else {
    summary = "Never visited";
  }
  // A Deferred visit newer than the last Completed one is worth seeing on the line too.
  const newest = visits[0];
  if (newest && newest.status === "deferred") {
    summary += ` · deferred ${newest.date === "No date" ? newest.visited : newest.date}`;
  }
  return { visits, completedCount: completed.length, summary, message: messageLine(threads, now) };
}

function messageLine(threads: MessageThread[], now: Date): string {
  const latest = threads.filter((thread) => thread.lastAt).sort((a, b) => b.lastAt.localeCompare(a.lastAt))[0];
  if (!latest) return "";
  const verb = channelFamily(latest.channelType) === "email" ? "emailed" : channelFamily(latest.channelType) === "whatsapp" ? "WhatsApped" : "texted";
  if (latest.lastDirection === "in") {
    const preview = latest.lastPreview.replace(/\s+/g, " ").trim();
    const cut = preview.length > 70 ? `${preview.slice(0, 69)}…` : preview;
    return `Replied ${shortDay(latest.lastAt, now)}${cut ? `: “${cut}”` : ""}`;
  }
  const replied = threads.map((thread) => thread.lastInboundAt ?? "").filter(Boolean).sort().pop();
  return `Last ${verb} ${shortDay(latest.lastAt, now)}${replied ? ` · replied ${shortDay(replied, now)}` : ""}`;
}
