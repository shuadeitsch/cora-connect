import { officialTags, taggedAlongRoute, type RouteStopPlace } from "@/lib/contact-tags";
import { deferredUntilLabel, hiddenReasonLabel, hiddenSummary, type HiddenStop } from "@/lib/route-hidden";

export function TaggedRouteNotice({
  households,
  stops,
  hidden = [],
}: {
  households: { id: string; name: string; city: string; state: string; tags: string[] }[];
  stops: RouteStopPlace[];
  hidden?: HiddenStop[];
}) {
  // Tagged contacts already hidden from this route are counted above, not listed again.
  const hiddenIds = new Set(hidden.map((stop) => stop.householdId));
  const nearby = taggedAlongRoute(households, stops).filter((household) => !hiddenIds.has(household.id));
  if (!nearby.length && !hidden.length) return null;
  const deferred = hidden.find((stop) => stop.reason === "deferred" && stop.until);
  const summer = hidden.find((stop) => stop.reason === "summer");
  return (
    <div className="rounded-2xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950">
      {hidden.length ? (
        <div>
          <p className="font-medium">{hidden.length} {hidden.length === 1 ? "contact is" : "contacts are"} hidden from this route</p>
          <p className="mt-1 text-xs">{hiddenSummary(hidden)}. They are not in the stops, the map, the miles or the Google Maps links{deferred?.until ? `. Deferred contacts come back ${deferredUntilLabel(deferred.until)}` : ""}.</p>
          {summer ? (
            <p className="mt-1 text-xs font-medium">
              {summer.until
                ? `Summer homes are hidden until after Chanukah (back ${deferredUntilLabel(summer.until)}). Their stops stay on the route. Tap Summer homes at the top to show them for now.`
                : "Summer homes are hidden by the Summer homes button at the top. Their stops stay on the route."}
            </p>
          ) : null}
          <ul className="mt-2 space-y-1">
            {hidden.map((stop) => (
              <li key={stop.householdId}>
                <span className="font-medium">{stop.name}</span>
                <span className="text-xs"> · {hiddenReasonLabel(stop.reason)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {nearby.length ? (
        <div className={hidden.length ? "mt-3" : ""}>
          <p className="font-medium">Skip these tagged contacts</p>
          <p className="mt-1 text-xs">They are in the same town as a stop.</p>
          <ul className="mt-2 space-y-1">
            {nearby.map((household) => (
              <li key={household.id}>
                <span className="font-medium">{household.name}</span>
                <span className="text-xs"> · {officialTags(household.tags).join(", ")}{household.city ? ` · ${household.city}` : ""}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
