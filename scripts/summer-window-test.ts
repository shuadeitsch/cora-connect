import { SUMMER_SHOW_FOR_NOW, summerHiddenUntil, summerModeFrom } from "../lib/summer";

function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}

const during = new Date("2026-12-12T23:30:00-05:00");
const after = new Date("2026-12-13T00:05:00-05:00");
assert(summerHiddenUntil(during) === "2026-12-13", "hidden through Dec 12 New York time");
assert(summerHiddenUntil(after) === null, "back on Dec 13 New York time");
assert(summerHiddenUntil(new Date("2026-12-13T03:00:00Z")) === "2026-12-13", "Dec 13 03:00 UTC is still Dec 12 in New York");
assert(summerModeFrom(undefined, during) === "hide", "hidden by default");
assert(summerModeFrom("all", during) === "hide", "an old All choice does not show them");
assert(summerModeFrom(SUMMER_SHOW_FOR_NOW, during) === "all", "show for now");
assert(summerModeFrom(undefined, after) === "all", "after Chanukah default is all again");
assert(summerModeFrom("hide", after) === "hide", "after Chanukah the button works as before");
assert(summerModeFrom(SUMMER_SHOW_FOR_NOW, after) === "all", "leftover show-for-now reads as all");
console.log("summer window ok");
