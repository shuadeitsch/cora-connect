import { normalizeState } from "@/lib/constants";

/** Maine, Chanukah 5787: most visits are a package left at the door, so a new Maine visit starts with this note (Mendel, Dec 6, 2026). */
export const MAINE_DROPOFF_NOTE = "Did not answer, dropped off Chanukah package.";
/** Last day (inclusive, New York time) the Maine note is filled in. */
export const MAINE_DROPOFF_NOTE_UNTIL = "2027-01-06";

function nyDay(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** Notes a NEW visit starts with for a contact in this state ("" when none). Never used when editing a visit. */
export function defaultVisitNote(state: string | null | undefined, now: Date = new Date()): string {
  if (normalizeState(state ?? "") !== "ME") return "";
  if (nyDay(now) > MAINE_DROPOFF_NOTE_UNTIL) return "";
  return MAINE_DROPOFF_NOTE;
}
