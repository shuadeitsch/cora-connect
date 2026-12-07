/**
 * Re-orders one saved route by real drive time (Google Routes API computeRoutes, optimizeWaypointOrder),
 * keeping its first and last stop where they are and re-ordering only the stops in between.
 * Pure logic: the key and fetch are passed in so it can be tested. Never throws; returns a reason instead.
 */

export type ReoptStop = { id: string; lat: number | null; lng: number | null; address: string };
export type ReoptResult =
  | { ok: true; ids: string[]; beforeSeconds: number; afterSeconds: number; beforeMeters: number; afterMeters: number; changed: boolean; segments: number }
  | { ok: false; reason: string };

const ENDPOINT = "https://routes.googleapis.com/directions/v2:computeRoutes";
/** Google's limit for intermediate waypoints in one optimized request. */
export const MAX_INTERMEDIATES = 25;

function waypoint(stop: ReoptStop) {
  if (stop.lat != null && stop.lng != null && Number.isFinite(stop.lat) && Number.isFinite(stop.lng)) {
    return { location: { latLng: { latitude: stop.lat, longitude: stop.lng } } };
  }
  return { address: stop.address };
}

const seconds = (value: unknown) => {
  const n = typeof value === "string" ? Number(value.replace(/s$/, "")) : NaN;
  return Number.isFinite(n) ? n : NaN;
};

async function compute(
  stops: ReoptStop[],
  optimize: boolean,
  key: string,
  fetchImpl: typeof fetch,
  signal: AbortSignal,
): Promise<{ seconds: number; meters: number; index: number[] | null } | string> {
  const inner = stops.slice(1, -1);
  const body = {
    origin: waypoint(stops[0]!),
    destination: waypoint(stops[stops.length - 1]!),
    intermediates: inner.map(waypoint),
    travelMode: "DRIVE",
    routingPreference: "TRAFFIC_UNAWARE",
    optimizeWaypointOrder: optimize && inner.length > 1,
  };
  let res: Response;
  try {
    res = await fetchImpl(ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": key,
        "X-Goog-FieldMask": "routes.duration,routes.distanceMeters,routes.optimizedIntermediateWaypointIndex",
      },
      body: JSON.stringify(body),
      signal,
      cache: "no-store",
    });
  } catch {
    return "Google did not answer in time";
  }
  if (!res.ok) return `Google answered ${res.status}`;
  const json = (await res.json().catch(() => null)) as { routes?: { duration?: string; distanceMeters?: number; optimizedIntermediateWaypointIndex?: number[] }[] } | null;
  const route = json?.routes?.[0];
  if (!route) return "Google found no drivable route";
  const s = seconds(route.duration);
  if (!Number.isFinite(s)) return "Google gave no drive time";
  let index: number[] | null = null;
  if (body.optimizeWaypointOrder) {
    const got = route.optimizedIntermediateWaypointIndex;
    if (!Array.isArray(got) || got.length !== inner.length || new Set(got).size !== inner.length || got.some((i) => !Number.isInteger(i) || i < 0 || i >= inner.length)) {
      return "Google gave a bad stop order";
    }
    index = got;
  }
  return { seconds: s, meters: route.distanceMeters ?? 0, index };
}

/** Consecutive pieces sharing their boundary stop, each with at most MAX_INTERMEDIATES stops in between. */
export function segmentsOf<T>(stops: T[]): T[][] {
  const out: T[][] = [];
  const size = MAX_INTERMEDIATES + 1;
  for (let i = 0; i < stops.length - 1; i += size) out.push(stops.slice(i, Math.min(i + size + 1, stops.length)));
  return out;
}

export async function reoptimizeStops(
  stops: ReoptStop[],
  opts: { key: string | undefined; fetchImpl?: typeof fetch; timeoutMs?: number },
): Promise<ReoptResult> {
  const key = opts.key?.trim();
  if (!key) return { ok: false, reason: "No Google key on the server" };
  if (stops.length < 3) return { ok: false, reason: "Fewer than 3 stops" };
  if (new Set(stops.map((s) => s.id)).size !== stops.length) return { ok: false, reason: "Duplicate stops" };
  const fetchImpl = opts.fetchImpl ?? fetch;
  const signal = AbortSignal.timeout(opts.timeoutMs ?? 25_000);
  const pieces = segmentsOf(stops);
  let beforeSeconds = 0, afterSeconds = 0, beforeMeters = 0, afterMeters = 0;
  const ids: string[] = [stops[0]!.id];
  for (const piece of pieces) {
    const before = await compute(piece, false, key, fetchImpl, signal);
    if (typeof before === "string") return { ok: false, reason: before };
    const after = await compute(piece, true, key, fetchImpl, signal);
    if (typeof after === "string") return { ok: false, reason: after };
    const inner = piece.slice(1, -1);
    // Keep the current order of this piece unless Google's order is actually quicker.
    const better = after.index && after.seconds < before.seconds;
    const orderedInner = better ? after.index!.map((i) => inner[i]!) : inner;
    ids.push(...orderedInner.map((s) => s.id), piece[piece.length - 1]!.id);
    beforeSeconds += before.seconds;
    beforeMeters += before.meters;
    afterSeconds += better ? after.seconds : before.seconds;
    afterMeters += better ? after.meters : before.meters;
  }
  if (ids.length !== stops.length || new Set(ids).size !== stops.length) return { ok: false, reason: "Stop count changed" };
  const changed = ids.some((id, i) => id !== stops[i]!.id);
  return { ok: true, ids, beforeSeconds, afterSeconds, beforeMeters, afterMeters, changed, segments: pieces.length };
}
