"use client";

import { useEffect, useState, useTransition } from "react";
import { usePractice } from "@/components/practice-provider";
import { Notice } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useUndoToast } from "@/components/undo-toast";
import { VisitedPicker } from "@/components/visited-picker";
import { defaultVisitedBy } from "@/lib/visited";
import { defaultVisitNote } from "@/lib/default-visit-note";
import { deleteVisitAction, saveVisitAction } from "@/lib/actions";
import { VISIT_REACTIONS } from "@/lib/constants";
import { VisitActivityPicker } from "@/components/visit-activity-picker";
import type { VisitInput } from "@/lib/types";
import { useToast } from "@/components/toast";
import { isNetworkError, isOffline, isQueuedVisit, newClientId, OFFLINE_NEEDS_INTERNET, queueVisit } from "@/lib/offline/client";

const field = "h-9 w-full rounded-lg border border-input bg-card px-3 text-sm outline-none focus:ring-2 focus:ring-ring/40";

export function VisitDialog({
  open,
  onOpenChange,
  households,
  initial,
  canDelete,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  households: { id: string; name: string; state?: string }[];
  initial?: VisitInput;
  canDelete?: boolean;
}) {
  const announce = useUndoToast();
  const toast = useToast();
  const practice = usePractice();
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const [form, setForm] = useState<VisitInput>(initial ?? emptyVisit(households[0]?.id ?? ""));

  useEffect(() => {
    if (!open) return;
    setError("");
    const base = initial ?? emptyVisit(households[0]?.id ?? "");
    // A new visit gets its id on the phone, so saving it twice (offline retry, flaky signal) never makes two visits.
    // A new Maine visit starts with the drop-off note (through Jan 6, 2027 NY); editing a visit never touches its notes.
    setForm(base.id ? base : withSeasonNote(withSeasonVisitors({ ...base, clientId: newClientId() }, base), { ...base, householdId: "" }));
    // Reset only when the dialog opens or the edited visit changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initial?.id, initial?.householdId]);

  const stateOf = (householdId: string) => households.find((household) => household.id === householdId)?.state ?? "";

  // Maine, Chanukah 5787 (and any other state season default) fills Who went, still editable.
  // Only a blank Who went, or one this filled in, is replaced when the contact or Visited changes.
  function withSeasonVisitors(next: VisitInput, previous: VisitInput): VisitInput {
    const before = defaultVisitedBy(stateOf(previous.householdId), previous.visited);
    const typed = (next.visitedBy ?? "").trim();
    if (typed && typed !== before) return next;
    return { ...next, visitedBy: defaultVisitedBy(stateOf(next.householdId), next.visited) };
  }

  // New visits only. Fills the state's default note when Notes is blank or still holds the previous contact's
  // default; anything typed (or a note the person cleared) is kept. A cleared note saves empty.
  function withSeasonNote(next: VisitInput, previous: VisitInput): VisitInput {
    if (next.id) return next;
    const before = previous.householdId ? defaultVisitNote(stateOf(previous.householdId)) : "";
    const current = next.details ?? "";
    if (current.trim() && current !== before) return next;
    if (!current.trim() && before) return next;
    return { ...next, details: defaultVisitNote(stateOf(next.householdId)) };
  }

  function set<K extends keyof VisitInput>(key: K, value: VisitInput[K]) {
    setForm((current) => {
      const next = { ...current, [key]: value };
      if (key === "householdId") return withSeasonNote(withSeasonVisitors(next, current), current);
      return key === "visited" ? withSeasonVisitors(next, current) : next;
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-heading text-foreground">{form.id ? "Edit visit" : "Log visit"}</DialogTitle>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            start(async () => {
              if (practice.active) {
                practice.saveVisit(form);
                onOpenChange(false);
                announce({ ok: true }, form.id ? "Visit updated" : "Visit logged");
                return;
              }
              const saveOnDevice = async () => {
                try {
                  await queueVisit(form);
                } catch (queueError) {
                  setError(queueError instanceof Error ? queueError.message : "Couldn't save the visit on this device.");
                  return;
                }
                onOpenChange(false);
                toast({ title: isOffline() ? "Visit saved on this device. It syncs when you're back online." : "Visit saved. Syncing…" });
              };
              // No connection, or a visit that is still only on this device: keep it here and sync later.
              if (isOffline() || isQueuedVisit(form.id)) {
                await saveOnDevice();
                return;
              }
              let result: Awaited<ReturnType<typeof saveVisitAction>>;
              try {
                result = await saveVisitAction(form);
              } catch (saveError) {
                if (isNetworkError(saveError)) {
                  await saveOnDevice();
                  return;
                }
                setError(saveError instanceof Error ? saveError.message : "Could not save the visit.");
                return;
              }
              if (!result.ok) {
                setError(result.error);
                return;
              }
              onOpenChange(false);
              announce(result, form.id ? "Visit updated" : "Visit logged");
            });
          }}
        >
          <label className="grid gap-1 text-sm">
            <span className="text-[11px] font-medium tracking-wide text-mutedink uppercase">Contact</span>
            <select className={field} value={form.householdId} onChange={(event) => set("householdId", event.target.value)} required>
              {households.map((household) => (
                <option key={household.id} value={household.id}>
                  {household.name}
                </option>
              ))}
            </select>
          </label>
          <VisitedPicker value={form.visited ?? ""} onChange={(visited) => set("visited", visited)} />
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-sm">
              <span className="text-[11px] font-medium tracking-wide text-mutedink uppercase">Date</span>
              <Input type="date" value={form.visitDate} onChange={(event) => set("visitDate", event.target.value)} />
            </label>
            <label className="grid gap-1 text-sm">
              <span className="text-[11px] font-medium tracking-wide text-mutedink uppercase">Did it happen?</span>
              <select className={field} value={form.status} onChange={(event) => set("status", event.target.value)}>
                <option value="">Not set</option>
                <option value="completed">Visited</option>
                <option value="deferred">Put off</option>
              </select>
            </label>
            <label className="grid gap-1 text-sm">
              <span className="text-[11px] font-medium tracking-wide text-mutedink uppercase">How it went</span>
              <select className={field} value={form.reaction} onChange={(event) => set("reaction", event.target.value)}>
                <option value="">None</option>
                {VISIT_REACTIONS.map((reaction) => (
                  <option key={reaction.id} value={reaction.id}>
                    {reaction.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <VisitActivityPicker value={form.activities ?? []} onChange={(activities) => set("activities", activities)} />
          <label className="grid gap-1 text-sm">
            <span className="text-[11px] font-medium tracking-wide text-mutedink uppercase">Who went</span>
            <Input
              value={form.visitedBy ?? ""}
              onChange={(event) => set("visitedBy", event.target.value)}
              placeholder="Leave blank to fill in automatically"
            />
          </label>
          <label className="grid gap-1 text-sm">
            <span className="text-[11px] font-medium tracking-wide text-mutedink uppercase">Notes</span>
            <Textarea value={form.details} onChange={(event) => set("details", event.target.value)} rows={4} placeholder="What happened?" />
          </label>
          {error ? <Notice>{error}</Notice> : null}
          <div className="flex flex-wrap justify-between gap-2">
            {canDelete && form.id ? (
              <Button
                type="button"
                variant="destructive"
                disabled={pending}
                onClick={() => {
                  if (!form.id) return;
                  if (isOffline()) {
                    setError(OFFLINE_NEEDS_INTERNET);
                    return;
                  }
                  start(async () => {
                    const result = await deleteVisitAction(form.id!);
                    if (!result.ok) {
                      setError(result.error);
                      return;
                    }
                    onOpenChange(false);
                    announce(result, "Visit removed");
                  });
                }}
              >
                Delete
              </Button>
            ) : (
              <span />
            )}
            <Button type="submit" disabled={pending} className="rounded-full">
              {pending ? "Saving…" : "Save visit"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function emptyVisit(householdId: string): VisitInput {
  return {
    householdId,
    visitDate: "",
    status: "",
    reaction: "",
    details: "",
    visited: "",
    visitedBy: "",
    activities: [],
  };
}

export function visitInputFrom(visit: {
  id: string;
  householdId: string;
  visitDate: string;
  status: string | null;
  reaction: string | null;
  details: string;
  visited?: string | null;
  visitedBy?: string | null;
  activities?: string[];
}): VisitInput {
  return {
    id: visit.id,
    householdId: visit.householdId,
    visitDate: visit.visitDate,
    status: visit.status ?? "",
    reaction: visit.reaction ?? "",
    details: visit.details,
    visited: visit.visited ?? "",
    visitedBy: visit.visitedBy ?? "",
    activities: visit.activities ?? [],
  };
}
