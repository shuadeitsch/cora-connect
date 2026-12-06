import { MAINE_DROPOFF_NOTE, defaultVisitNote } from "../lib/default-visit-note";

function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}

const dec6 = new Date("2026-12-06T18:00:00Z");
assert(MAINE_DROPOFF_NOTE === "Did not answer, dropped off Chanukah package.", "exact wording");
assert(defaultVisitNote("ME", dec6) === MAINE_DROPOFF_NOTE, "Maine (ME) gets the note");
assert(defaultVisitNote("Maine", dec6) === MAINE_DROPOFF_NOTE, "Maine spelled out gets the note");
assert(defaultVisitNote(" me ", dec6) === MAINE_DROPOFF_NOTE, "lowercase/padded ME gets the note");
assert(defaultVisitNote("NH", dec6) === "", "New Hampshire gets nothing");
assert(defaultVisitNote("", dec6) === "", "no state gets nothing");
assert(defaultVisitNote(null, dec6) === "", "null state gets nothing");
// Jan 6, 2027 11:59 PM New York (EST, UTC-5) = Jan 7 04:59 UTC: still on.
assert(defaultVisitNote("ME", new Date("2027-01-07T04:59:00Z")) === MAINE_DROPOFF_NOTE, "last minute of Jan 6 NY still on");
// Jan 7, 2027 12:00 AM New York = 05:00 UTC: off.
assert(defaultVisitNote("ME", new Date("2027-01-07T05:00:00Z")) === "", "Jan 7 NY is off");
assert(defaultVisitNote("ME", new Date("2027-03-01T12:00:00Z")) === "", "stays off later");

console.log("default-visit-note-test: ok");
