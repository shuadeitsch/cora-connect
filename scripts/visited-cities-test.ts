import { sortCitiesByRecent, visitedCities } from "../lib/visited-cities";

function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}

type V = { projectId?: string | null; visited: string; visitDate?: string | null; createdAt?: string | null; status?: string | null };
const house = (id: string, city: string, state: string, visits: V[], patch: Record<string, unknown> = {}) => ({
  id, city, state, projectId: null, tags: [] as string[], deletedAt: null, deletedByShliachAt: null, contactVisits: visits, ...patch,
});
const chan = (date: string, status: string | null = "completed"): V => ({ projectId: "p1", visited: "Chanukah 5787", visitDate: date, status });

const households = [
  house("a", "Windham", "ME", [chan("2026-12-04", "deferred")]),
  house("b", "windham ", "Maine", [chan("2026-12-04")]),
  house("c", "Gorham", "ME", [chan("2026-12-05", "deferred"), chan("2026-12-01")]),
  house("d", "Gorham", "ME", []),
  house("e", "Portland", "ME", [{ projectId: "p2", visited: "Summer", visitDate: "2026-07-01", status: "completed" }]),
  house("f", "York", "ME", [chan("2026-12-05")], { deletedAt: "2026-12-01" }),
  house("g", "Bath", "ME", [chan("2026-12-05")], { tags: ["Deceased"] }),
  house("h", "Nashua", "NH", [chan("2026-12-03")]),
  house("i", "", "ME", [chan("2026-12-03")]),
];

const me = visitedCities(households, { state: "ME", projectId: "p1", projectName: "Chanukah 5787" });
assert(me.visitedCities === 2, `two Maine cities visited, got ${me.visitedCities}`);
assert(me.totalCities === 3, `Windham, Gorham, Portland have live contacts, got ${me.totalCities}`);
assert(me.cities[0].city === "Windham" && me.cities[0].visited === 2, "Windham merges case/spacing and Maine/ME, Put off counts");
assert(me.cities[1].city === "Gorham" && me.cities[1].visited === 1 && me.cities[1].contacts === 2, "Gorham: 1 of 2");
assert(me.cities[1].lastVisit === "2026-12-05", "latest visit date per city");
assert(sortCitiesByRecent(me.cities)[0].city === "Gorham", "Latest sort puts Gorham first");
assert(!me.cities.some((c) => c.city === "Portland"), "visit on another project does not count");

const all = visitedCities(households, { state: "ALL", projectId: "ALL" });
assert(all.visitedCities === 4, `all projects/states: Windham, Gorham, Portland, Nashua, got ${all.visitedCities}`);

const late = visitedCities([house("z", "Windham", "ME", [{ projectId: "p1", visited: "x", visitDate: null, createdAt: "2026-12-06T02:04:35Z" }])], { projectId: "p1" });
assert(late.cities[0].lastVisit === "2026-12-05", `evening visit with no date is the New York day, got ${late.cities[0].lastVisit}`);

console.log("visited-cities-test: ok");
