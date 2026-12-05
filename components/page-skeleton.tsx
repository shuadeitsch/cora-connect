/** Shimmer placeholders shown while a page's data loads (loading.tsx). Shapes roughly match each page. */

function Bar({ className }: { className: string }) {
  return <div className={`skeleton ${className}`} />;
}

function Header() {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="space-y-2">
        <Bar className="h-9 w-48 rounded-2xl sm:w-64" />
        <Bar className="h-4 w-36 rounded-full" />
      </div>
      <div className="flex gap-2">
        <Bar className="h-10 w-24 rounded-full" />
        <Bar className="h-10 w-10 rounded-full" />
      </div>
    </div>
  );
}

function Frame({ children, label }: { children: React.ReactNode; label: string }) {
  return (
    <div className="space-y-4 p-4 sm:p-6" aria-busy="true" aria-live="polite" aria-label={label}>
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}

/** Contacts, Inbox-style lists: search/filter row and rows of people. */
export function ListSkeleton({ label = "Loading contacts", rows = 8 }: { label?: string; rows?: number }) {
  return (
    <Frame label={label}>
      <Header />
      <div className="flex flex-wrap gap-2">
        <Bar className="h-11 min-w-0 flex-1 rounded-2xl" />
        <Bar className="h-11 w-28 rounded-2xl" />
        <Bar className="hidden h-11 w-28 rounded-2xl sm:block" />
      </div>
      <div className="panel divide-y divide-border overflow-hidden rounded-3xl">
        {Array.from({ length: rows }).map((_, index) => (
          <div key={index} className="flex items-center gap-3 px-4 py-3">
            <Bar className="size-9 shrink-0 rounded-full" />
            <div className="min-w-0 flex-1 space-y-2">
              <Bar className={`h-4 rounded-full ${index % 3 === 0 ? "w-2/5" : index % 3 === 1 ? "w-1/2" : "w-1/3"}`} />
              <Bar className="h-3 w-1/4 rounded-full" />
            </div>
            <Bar className="hidden h-8 w-20 rounded-full sm:block" />
          </div>
        ))}
      </div>
    </Frame>
  );
}

/** Saved routes: a grid of route cards. */
export function CardsSkeleton({ label = "Loading routes", cards = 6 }: { label?: string; cards?: number }) {
  return (
    <Frame label={label}>
      <Header />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: cards }).map((_, index) => (
          <div key={index} className="panel space-y-3 rounded-3xl p-4">
            <Bar className="h-5 w-2/3 rounded-full" />
            <Bar className="h-3 w-1/3 rounded-full" />
            <div className="flex gap-2 pt-2">
              <Bar className="h-8 w-20 rounded-full" />
              <Bar className="h-8 w-20 rounded-full" />
            </div>
          </div>
        ))}
      </div>
    </Frame>
  );
}

/** One route: title, buttons, numbered stops. */
export function StopsSkeleton({ label = "Loading route", stops = 7 }: { label?: string; stops?: number }) {
  return (
    <Frame label={label}>
      <Header />
      <div className="space-y-2">
        {Array.from({ length: stops }).map((_, index) => (
          <div key={index} className="panel flex items-start gap-3 rounded-2xl p-3">
            <Bar className="size-8 shrink-0 rounded-full" />
            <div className="min-w-0 flex-1 space-y-2">
              <Bar className="h-4 w-1/2 rounded-full" />
              <Bar className="h-3 w-2/3 rounded-full" />
              <Bar className="h-3 w-1/3 rounded-full" />
            </div>
          </div>
        ))}
      </div>
    </Frame>
  );
}

/** Daily planner / Pre-planner: day tabs and stacked entries. */
export function PlannerSkeleton({ label = "Loading planner" }: { label?: string }) {
  return (
    <Frame label={label}>
      <Header />
      <div className="flex gap-2 overflow-hidden">
        {Array.from({ length: 6 }).map((_, index) => (
          <Bar key={index} className="h-10 w-24 shrink-0 rounded-full" />
        ))}
      </div>
      <div className="grid gap-3 lg:grid-cols-[2fr_1fr]">
        <div className="space-y-2">
          {Array.from({ length: 6 }).map((_, index) => (
            <div key={index} className="panel space-y-2 rounded-2xl p-3">
              <Bar className="h-4 w-1/3 rounded-full" />
              <Bar className="h-3 w-3/5 rounded-full" />
            </div>
          ))}
        </div>
        <Bar className="hidden h-80 rounded-3xl lg:block" />
      </div>
    </Frame>
  );
}

/** Map: filter chips and a big map area with a few pulsing pins. */
export function MapSkeleton({ label = "Loading map" }: { label?: string }) {
  return (
    <Frame label={label}>
      <div className="flex flex-wrap gap-2">
        <Bar className="h-10 w-32 rounded-full" />
        <Bar className="h-10 w-24 rounded-full" />
        <Bar className="h-10 w-24 rounded-full" />
      </div>
      <div className="skeleton relative h-[65vh] overflow-hidden rounded-3xl">
        {[
          ["22%", "30%"],
          ["48%", "55%"],
          ["65%", "28%"],
          ["35%", "70%"],
        ].map(([top, left], index) => (
          <span key={index} className="cora-pin absolute size-3 rounded-full bg-primary/60" style={{ top, left, animationDelay: `${index * 0.3}s` }} />
        ))}
      </div>
    </Frame>
  );
}
