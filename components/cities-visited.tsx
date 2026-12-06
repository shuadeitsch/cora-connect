"use client";

import { useMemo, useState } from "react";
import { MapPin } from "lucide-react";
import { sortCitiesByRecent, visitedCities } from "@/lib/visited-cities";
import type { AppData } from "@/lib/types";
import { cn } from "@/lib/utils";

const COLLAPSED = 8;

function shortDate(iso: string) {
  if (!iso) return "";
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return "";
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

/** Home: cities with at least one visit on the project (any status), same scope as Visit activities. */
export function CitiesVisited({ data, projectId, state = "ALL" }: { data: AppData; projectId: string; state?: string }) {
  const [sort, setSort] = useState<"count" | "recent">("count");
  const [expanded, setExpanded] = useState(false);
  const projectName = !projectId || projectId === "ALL" ? undefined : data.projects.find((p) => p.id === projectId)?.name;
  const result = useMemo(
    () => visitedCities(data.households, { state, projectId, projectName }),
    [data.households, projectId, projectName, state],
  );
  const list = sort === "recent" ? sortCitiesByRecent(result.cities) : result.cities;
  const showState = new Set(result.cities.map((c) => c.state)).size > 1;
  const shown = expanded ? list : list.slice(0, COLLAPSED);

  return (
    <section aria-label="Cities visited">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-heading text-lg font-semibold text-foreground sm:text-xl">
          Cities visited{" "}
          <span className="text-sm font-normal text-muted-foreground tabular-nums">
            {result.visitedCities} of {result.totalCities}
          </span>
        </h2>
        {result.cities.length > 1 ? (
          <div className="flex rounded-full border p-0.5 text-xs" role="group" aria-label="Sort cities">
            {(["count", "recent"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setSort(mode)}
                aria-pressed={sort === mode}
                className={cn("rounded-full px-2.5 py-1", sort === mode ? "bg-primary text-primary-foreground" : "text-muted-foreground")}
              >
                {mode === "count" ? "Most visited" : "Latest"}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      {list.length ? (
        <>
          <ul className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
            {shown.map((c) => (
              <li
                key={`${c.city}|${c.state}`}
                className="flex items-center justify-between gap-2 rounded-xl border bg-background px-3 py-2 text-sm"
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <MapPin className="size-3.5 shrink-0 text-primary" aria-hidden />
                  <span className="truncate text-foreground">
                    {c.city}
                    {showState && c.state ? <span className="text-muted-foreground">, {c.state}</span> : null}
                  </span>
                </span>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                  <span className="font-semibold text-foreground">{c.visited}</span> visited
                  {c.lastVisit ? ` · ${shortDate(c.lastVisit)}` : ""}
                </span>
              </li>
            ))}
          </ul>
          {list.length > COLLAPSED ? (
            <button type="button" onClick={() => setExpanded((v) => !v)} className="mt-2 text-sm font-medium text-primary">
              {expanded ? "Show less" : `Show all ${list.length} cities`}
            </button>
          ) : null}
        </>
      ) : (
        <p className="rounded-xl border bg-background px-3 py-4 text-center text-sm text-muted-foreground">
          No cities visited yet. A city shows up here as soon as you log a visit with anyone there.
        </p>
      )}
    </section>
  );
}
