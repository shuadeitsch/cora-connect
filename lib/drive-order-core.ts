import { nearestNeighbor, quickestOrder } from "@/lib/geo";

/**
 * Orders stops by real drive time using the Google Routes API (computeRoutes with optimizeWaypointOrder).
 * Pure logic with the API key and fetch passed in, so it can be tested. The key is only ever read on the
 * server (lib/drive-order.ts). Any problem returns null and the caller keeps the straight-line order.
 */

export type DrivePoint = { id: string; lat: number | null; lng: number | null };
type Located = { id: string; lat: number; lng: number };
type Pt = { lat: number; lng: number };

const ENDPOINT = "https://routes.googleapis.com/directions/v2:computeRoutes";
/** Google allows 25 stops between the start and end of one request, so 26 stops per block (the 26th is the fixed end). */
export const BLOCK = 26;
const MAX_BLOCKS = 6;

const waypoint = (p: Pt) => ({ location: { latLng: { latitude: p.lat, longitude: p.lng } } });

async function optimizeBlock(
  origin: Pt,
  block: Located[],
  roundTrip: boolean,
  key: string,
  fetchImpl: typeof fetch,
  signal: AbortSignal,
): Promise<Located[] | null> {
  // Fixed end: back at the start for a round trip, otherwise the last stop of the straight-line order.
  const inner = roundTrip ? block : block.slice(0, -1);
  const last = roundTrip ? null : block[block.length - 1]!;
  if (inner.length < 2 && !roundTrip) return block;
  const body = {
    origin: waypoint(origin),
    destination: waypoint(roundTrip ? origin : last!),
    intermediates: inner.map(waypoint),
    travelMode: "DRIVE",
    routingPreference: "TRAFFIC_UNAWARE",
    optimizeWaypointOrder: true,
  };
  const res = await fetchImpl(ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": key,
      "X-Goog-FieldMask": "routes.optimizedIntermediateWaypointIndex",
    },
    body: JSON.stringify(body),
    signal,
    cache: "no-store",
  });
  if (!res.ok) return null;
  const json = (await res.json()) as { routes?: { optimizedIntermediateWaypointIndex?: number[] }[] };
  const index = json.routes?.[0]?.optimizedIntermediateWaypointIndex;
  if (!Array.isArray(index) || index.length !== inner.length) return null;
  const seen = new Set<number>();
  for (const i of index) {
    if (!Number.isInteger(i) || i < 0 || i >= inner.length || seen.has(i)) return null;
    seen.add(i);
  }
  const ordered = index.map((i) => inner[i]!);
  return last ? [...ordered, last] : ordered;
}

/**
 * Drive-time order for `points` from `start` (null: the first stop in nearest-neighbor order is the start).
 * Returns all ids (stops with no map point go last), or null if Google couldn't be used.
 */
export async function googleDriveOrder(
  start: Pt | null,
  points: DrivePoint[],
  opts: { key: string | undefined; roundTrip?: boolean; fetchImpl?: typeof fetch; timeoutMs?: number },
): Promise<string[] | null> {
  const key = opts.key?.trim();
  if (!key) return null;
  const located = points.filter((p): p is Located => p.lat != null && p.lng != null && Number.isFinite(p.lat) && Number.isFinite(p.lng));
  const missing = points.filter((p) => !located.some((l) => l.id === p.id)).map((p) => p.id);
  if (located.length < 2 && !(start && located.length === 1)) return null;
  try {
    let origin: Pt;
    let seed: Located[];
    let head: Located[] = [];
    if (start) {
      origin = start;
      const byId = new Map(located.map((p) => [p.id, p]));
      seed = quickestOrder(start, located).filter((id) => byId.has(id)).map((id) => byId.get(id)!);
    } else {
      const byId = new Map(located.map((p) => [p.id, p]));
      const nn = nearestNeighbor(null, located).filter((id) => byId.has(id)).map((id) => byId.get(id)!);
      head = [nn[0]!];
      origin = nn[0]!;
      seed = nn.slice(1);
    }
    if (!seed.length) return [...head.map((p) => p.id), ...missing];
    const roundTrip = !!opts.roundTrip && !!start && seed.length <= BLOCK - 1;
    const blocks: Located[][] = [];
    if (roundTrip) blocks.push(seed);
    else for (let i = 0; i < seed.length; i += BLOCK) blocks.push(seed.slice(i, i + BLOCK));
    if (blocks.length > MAX_BLOCKS) return null;
    const signal = AbortSignal.timeout(opts.timeoutMs ?? 12000);
    const fetchImpl = opts.fetchImpl ?? fetch;
    const out: Located[] = [...head];
    let from: Pt = origin;
    for (const block of blocks) {
      const done = await optimizeBlock(from, block, roundTrip, opts.key!.trim(), fetchImpl, signal);
      if (!done) return null;
      out.push(...done);
      from = done[done.length - 1]!;
    }
    if (out.length !== located.length) return null;
    return [...out.map((p) => p.id), ...missing];
  } catch {
    return null;
  }
}
