import { normalizeRequestedTime, preplannerActiveState, preplannerStateMenu, threadsInState, unreadInState, parseReachedHow, parseReachedHows, parseStage, preplannerCounts, preplannerSortKey, preplannerWhen, reachedHowLabel } from "../lib/preplanner";

function assert(ok: unknown, message: string) {
  if (!ok) throw new Error(message);
}

assert(normalizeRequestedTime("9:05") === "09:05", "pads the hour");
assert(normalizeRequestedTime("14:30:00") === "14:30", "strips seconds");
assert(normalizeRequestedTime("24:00") === null, "rejects an invalid hour");
assert(normalizeRequestedTime("") === null, "requires a time");
assert(parseReachedHow("whatsapp") === "whatsapp", "keeps a known channel");
assert(parseReachedHow("pigeon") === "other", "unknown channels become Other");
assert(JSON.stringify(parseReachedHows("email")) === JSON.stringify(["email"]), "wraps a single stored value");
assert(JSON.stringify(parseReachedHows(["email", "text", "email"])) === JSON.stringify(["email", "text"]), "keeps unique channels in order");
assert(reachedHowLabel(["email", "whatsapp"]) === "Email, WhatsApp", "labels several channels");
assert(reachedHowLabel("in_person") === "In person", "labels In person");
assert(preplannerWhen("2026-11-16", "09:05").includes("9:05"), `time in label, got ${preplannerWhen("2026-11-16", "09:05")}`);
assert(preplannerSortKey("2026-11-16", "9:05") < preplannerSortKey("2026-11-16", "10:00"), "sorts by time on the same day");
assert(preplannerSortKey("2026-11-15", "23:00") < preplannerSortKey("2026-11-16", "00:30"), "sorts by date first");
console.log("preplanner-test ok");

assert(parseStage("confirmed") === "confirmed", "confirmed stage");
assert(parseStage("nope") === "reached_out", "unknown stage is reached out");
const counts = preplannerCounts(
  [
    { stage: "reached_out", projectId: "chanukah", householdId: "a" },
    { stage: "reached_out", projectId: "summer", householdId: "a" },
    { stage: "confirmed", projectId: "chanukah", householdId: "a" },
    { stage: "confirmed", projectId: "chanukah", householdId: "b" },
  ],
  [{ id: "a", state: "ME" }, { id: "b", state: "NH" }],
  { projectId: "chanukah", state: "ME" },
);
assert(counts.reachedOut === 1 && counts.confirmed === 1, `chanukah+ME counts, got ${counts.reachedOut}/${counts.confirmed}`);
console.log("preplanner stage counts ok");

// Pre-planner State menu and Inbox filtering by state.
const houseState: Record<string, string> = { me1: "ME", me2: "Maine", nh1: "New Hampshire", ny1: "NY", none: "" };
const stateOf = (id: string) => houseState[id] ?? "";
const threads = [
  { householdId: "me1", unreadCount: 2 },
  { householdId: "me2", unreadCount: 0 },
  { householdId: "nh1", unreadCount: 3 },
  { householdId: "ny1", unreadCount: 1 },
  { householdId: "none", unreadCount: 4 },
];
assert(threadsInState(threads, stateOf, "").length === 5, "All states keeps every conversation");
assert(threadsInState(threads, stateOf, "Maine").map((t) => t.householdId).join() === "me1,me2", "Maine keeps ME and Maine contacts");
assert(threadsInState(threads, stateOf, "New Hampshire").map((t) => t.householdId).join() === "nh1", "New Hampshire keeps NH only");
assert(threadsInState(threads, stateOf, "New York").map((t) => t.householdId).join() === "ny1", "New York keeps NY only");
assert(unreadInState(threads, stateOf, "Maine") === 2, "Maine unread count");
assert(unreadInState(threads, stateOf, "New Hampshire") === 3, "New Hampshire unread count");
assert(unreadInState(threads, stateOf, "") === 10, "All states unread counts everything");

const adminMenu = preplannerStateMenu({ isAdmin: true, own: [], known: ["New York", "Maine", "NH"] });
assert(adminMenu.allStates, "admins get All states");
assert(adminMenu.choices.join() === "Maine,New Hampshire,New York", `admin choices, got ${adminMenu.choices.join()}`);
assert(preplannerActiveState("", adminMenu) === "", "admin default is All states");
assert(preplannerActiveState("Maine", adminMenu) === "Maine", "admin keeps a saved state");
assert(preplannerActiveState("Wisconsin", adminMenu) === "", "a saved state no longer on the menu falls back to All states");
const multi = preplannerStateMenu({ isAdmin: false, own: ["ME", "New Hampshire"], known: ["Maine", "New Hampshire", "New York"] });
assert(multi.allStates && multi.choices.join() === "Maine,New Hampshire", "multi-state shliach gets his states plus All states");
assert(preplannerActiveState("New York", multi) === "", "multi-state shliach cannot pick another state");
const single = preplannerStateMenu({ isAdmin: false, own: ["ME"], known: ["Maine", "New Hampshire"] });
assert(!single.allStates && single.choices.join() === "Maine", "single-state shliach has no All states");
assert(preplannerActiveState("New Hampshire", single) === "", "single-state shliach is never filtered on the client");
console.log("preplanner state menu ok");
