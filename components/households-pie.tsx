"use client";

import { normalizeState } from "@/lib/constants";

/** Distinct, colorblind-friendly slice colors (Okabe-Ito based, plus a few extra), then gray for Other. */
const COLORS = ["#0072B2", "#E69F00", "#009E73", "#D55E00", "#CC79A7", "#56B4E9", "#8C6D1F", "#5B3FA6", "#2E7D32", "#B71C5A"];
const OTHER = "#9CA3AF";

export type PieSlice = { label: string; count: number; color: string };

export function householdSlices(
  households: { state?: string | null; city?: string | null; deletedAt?: string | null; deletedByShliachAt?: string | null }[],
  by: "state" | "city",
  top = 10,
): PieSlice[] {
  const counts = new Map<string, { label: string; count: number }>();
  for (const h of households) {
    if (h.deletedAt || h.deletedByShliachAt) continue;
    let key: string;
    let label: string;
    if (by === "state") {
      label = normalizeState(h.state ?? "") || "No state";
      key = label;
    } else {
      const raw = (h.city ?? "").trim().replace(/\s+/g, " ");
      key = raw.toLowerCase() || "—";
      label = raw ? (raw === raw.toUpperCase() ? raw.toLowerCase().replace(/(^|[\s\-'.])([a-z])/g, (_m, p: string, c: string) => p + c.toUpperCase()) : raw) : "No city";
    }
    const row = counts.get(key);
    if (row) row.count += 1;
    else counts.set(key, { label, count: 1 });
  }
  const sorted = [...counts.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  const head = sorted.length > top + 1 ? sorted.slice(0, top) : sorted;
  const rest = sorted.length > top + 1 ? sorted.slice(top) : [];
  const slices: PieSlice[] = head.map((row, i) => ({ ...row, color: COLORS[i % COLORS.length] }));
  if (rest.length) {
    slices.push({
      label: `Other (${rest.length} ${by === "state" ? "states" : "towns"})`,
      count: rest.reduce((sum, row) => sum + row.count, 0),
      color: OTHER,
    });
  }
  return slices;
}

function arcPath(cx: number, cy: number, r: number, inner: number, start: number, end: number) {
  const large = end - start > Math.PI ? 1 : 0;
  const p = (radius: number, a: number) => `${cx + radius * Math.sin(a)} ${cy - radius * Math.cos(a)}`;
  return `M ${p(r, start)} A ${r} ${r} 0 ${large} 1 ${p(r, end)} L ${p(inner, end)} A ${inner} ${inner} 0 ${large} 0 ${p(inner, start)} Z`;
}

/** Plain-SVG donut with a key sorted by count. Tiny slices still show in the key. */
export function HouseholdsPie({ title, slices }: { title: string; slices: PieSlice[] }) {
  const total = slices.reduce((sum, s) => sum + s.count, 0);
  const R = 50;
  const INNER = 30;
  let angle = 0;
  return (
    <section className="panel rounded-3xl p-4" aria-label={title}>
      <h2 className="font-heading text-xl font-semibold text-foreground">{title}</h2>
      {total ? (
        <div className="mt-3 flex flex-col items-center gap-4 sm:flex-row sm:items-start">
          <svg viewBox="0 0 100 100" className="size-40 shrink-0 sm:size-44" role="img" aria-label={`${title}: ${slices.map((s) => `${s.label} ${s.count}`).join(", ")}`}>
            {slices.length === 1 ? (
              <>
                <circle cx="50" cy="50" r={(R + INNER) / 2} fill="none" stroke={slices[0].color} strokeWidth={R - INNER} />
              </>
            ) : (
              slices.map((s) => {
                const start = angle;
                const end = angle + (s.count / total) * Math.PI * 2;
                angle = end;
                return (
                  <path key={s.label} d={arcPath(50, 50, R, INNER, start, end)} fill={s.color} stroke="var(--background, #fff)" strokeWidth="0.6">
                    <title>{`${s.label}: ${s.count}`}</title>
                  </path>
                );
              })
            )}
            <text x="50" y="49" textAnchor="middle" className="fill-foreground" style={{ fontSize: 14, fontWeight: 600 }}>
              {total}
            </text>
            <text x="50" y="61" textAnchor="middle" className="fill-muted-foreground" style={{ fontSize: 7 }}>
              households
            </text>
          </svg>
          <ul className="grid w-full grid-cols-2 gap-x-3 gap-y-1.5 text-sm">
            {slices.map((s) => (
              <li key={s.label} className="flex min-w-0 items-center gap-1.5">
                <span className="size-3 shrink-0 rounded-sm" style={{ backgroundColor: s.color }} aria-hidden />
                <span className="truncate text-foreground">{s.label}</span>
                <span className="ml-auto shrink-0 text-muted-foreground tabular-nums">{s.count}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="py-8 text-center text-sm text-muted-foreground">No households match these filters.</p>
      )}
    </section>
  );
}
