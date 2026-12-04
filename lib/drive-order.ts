import "server-only";
import { googleDriveOrder, type DrivePoint } from "@/lib/drive-order-core";

type Pt = { lat: number; lng: number };

const cache = new Map<string, { at: number; ids: string[] }>();
const TTL = 60 * 60 * 1000;

/** True when a Google key is set on the server. The key itself never leaves the server. */
export function driveOrderConfigured() {
  return !!process.env.GOOGLE_MAPS_API_KEY?.trim();
}

/** Google drive-time order, or null (no key, error, timeout) so the caller keeps its straight-line order. Repeats within an hour reuse the answer. */
export async function driveOrder(start: Pt | null, points: DrivePoint[], opts: { roundTrip?: boolean } = {}): Promise<string[] | null> {
  const key = process.env.GOOGLE_MAPS_API_KEY;
  if (!key?.trim()) return null;
  const r = (n: number | null) => (n == null ? "x" : n.toFixed(5));
  const cacheKey = [start ? `${r(start.lat)},${r(start.lng)}` : "-", opts.roundTrip ? "rt" : "op", ...[...points].sort((a, b) => a.id.localeCompare(b.id)).map((p) => `${p.id}:${r(p.lat)},${r(p.lng)}`)].join("|");
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < TTL) return hit.ids;
  const ids = await googleDriveOrder(start, points, { key, roundTrip: opts.roundTrip });
  if (ids) {
    if (cache.size > 100) cache.clear();
    cache.set(cacheKey, { at: Date.now(), ids });
  }
  return ids;
}
