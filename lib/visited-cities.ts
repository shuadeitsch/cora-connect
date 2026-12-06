import { normalizeState, sameState } from "@/lib/constants";
import { isTaggedContact } from "@/lib/contact-tags";

export type VisitedCity = {
  /** Display name, e.g. "Windham". */
  city: string;
  /** State as stored on the contacts (e.g. "ME"). */
  state: string;
  /** People (contacts) in this city with at least one visit on the project. */
  visited: number;
  /** Live contacts in this city (same scope). */
  contacts: number;
  /** Latest visit date in this city (YYYY-MM-DD), "" if unknown. */
  lastVisit: string;
};

type CityHouse = {
  id: string;
  city?: string | null;
  state?: string | null;
  projectId?: string | null;
  tags?: string[];
  deletedAt?: string | null;
  deletedByShliachAt?: string | null;
  contactVisits: { projectId?: string | null; visited: string; visitDate?: string | null; createdAt?: string | null }[];
};

function nyDay(ts?: string | null): string {
  if (!ts) return "";
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return ts.slice(0, 10);
  return date.toLocaleDateString("en-CA", { timeZone: "America/New_York" });
}

function cityKey(city: string, state: string) {
  return `${city.trim().toLowerCase().replace(/\s+/g, " ")}|${normalizeState(state || "").toUpperCase()}`;
}

function tidyCity(city: string) {
  const clean = city.trim().replace(/\s+/g, " ");
  // ALL CAPS or all lower imports read better title-cased; keep mixed case as typed.
  if (clean === clean.toUpperCase() || clean === clean.toLowerCase()) {
    return clean.toLowerCase().replace(/(^|[\s\-'.])([a-z])/g, (_m, p: string, c: string) => p + c.toUpperCase());
  }
  return clean;
}

/**
 * Home "Cities visited": a city counts as soon as one live contact in it has a visit on the project,
 * whatever the visit's status (Put off with a package at the door counts). Same scope as the Home
 * activity counts: live contacts only, tagged (not Jewish / deceased / doesn't exist) left out,
 * state filter for admins. One pass over the contacts and their visits (O(contacts + visits)).
 */
export function visitedCities(
  households: CityHouse[],
  filters: { state?: string; projectId?: string; projectName?: string },
): { cities: VisitedCity[]; visitedCities: number; totalCities: number } {
  const allProjects = !filters.projectId || filters.projectId === "ALL";
  const projectName = filters.projectName?.trim().toLowerCase() ?? "";
  const byKey = new Map<string, VisitedCity>();
  for (const house of households) {
    if (house.deletedAt || house.deletedByShliachAt) continue;
    if (filters.state && filters.state !== "ALL" && !sameState(house.state ?? "", filters.state)) continue;
    if (isTaggedContact(house.tags ?? [])) continue;
    const rawCity = (house.city ?? "").trim();
    if (!rawCity) continue;
    const key = cityKey(rawCity, house.state ?? "");
    let row = byKey.get(key);
    if (!row) {
      row = { city: tidyCity(rawCity), state: normalizeState(house.state ?? ""), visited: 0, contacts: 0, lastVisit: "" };
      byKey.set(key, row);
    }
    row.contacts += 1;
    let latest = "";
    let hit = false;
    for (const cv of house.contactVisits ?? []) {
      const onProject =
        allProjects ||
        cv.projectId === filters.projectId ||
        (!cv.projectId && house.projectId === filters.projectId) ||
        (projectName !== "" && cv.visited.trim().toLowerCase() === projectName);
      if (!onProject) continue;
      hit = true;
      // visit_date is a plain date; created_at is a UTC timestamp, so read it as a New York day.
      const when = cv.visitDate ? cv.visitDate.slice(0, 10) : nyDay(cv.createdAt);
      if (when > latest) latest = when;
    }
    if (!hit) continue;
    row.visited += 1;
    if (latest > row.lastVisit) row.lastVisit = latest;
  }
  const all = [...byKey.values()];
  const cities = all
    .filter((row) => row.visited > 0)
    .sort((a, b) => b.visited - a.visited || b.lastVisit.localeCompare(a.lastVisit) || a.city.localeCompare(b.city));
  return { cities, visitedCities: cities.length, totalCities: all.length };
}

export function sortCitiesByRecent(cities: VisitedCity[]): VisitedCity[] {
  return [...cities].sort((a, b) => b.lastVisit.localeCompare(a.lastVisit) || b.visited - a.visited || a.city.localeCompare(b.city));
}
