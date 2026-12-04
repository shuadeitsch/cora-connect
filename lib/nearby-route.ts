import { miles, quickestOrder } from "@/lib/geo";

/** Rural towns are spread out; 15 miles still counts as close by for a same-trip route. */
export const NEARBY_MILES = 15;

export type NearbyPoint = { id: string; lat: number | null; lng: number | null };

/**
 * The origin contact first, then other mapped contacts within `withinMiles`,
 * in a nearest-first (2-opt) drive order from that origin.
 */
export function nearbyRouteIds(originId: string, points: NearbyPoint[], withinMiles = NEARBY_MILES): string[] {
  const origin = points.find((point) => point.id === originId);
  if (!origin || origin.lat == null || origin.lng == null) return [];
  const start = { lat: origin.lat, lng: origin.lng };
  const around = points.filter((point) => {
    if (point.id === originId) return false;
    if (point.lat == null || point.lng == null) return false;
    return miles(start, { lat: point.lat, lng: point.lng }) <= withinMiles;
  });
  return [originId, ...quickestOrder(start, around)];
}

/** Nearest-first order of every mapped id (unmapped ids are left out). */
export function mappedRouteIds(points: NearbyPoint[], startId?: string): string[] {
  const located = points.filter((point) => point.lat != null && point.lng != null);
  if (!located.length) return [];
  const origin = (startId && located.find((point) => point.id === startId)) || located[0]!;
  const rest = located.filter((point) => point.id !== origin.id);
  return [origin.id, ...quickestOrder({ lat: origin.lat!, lng: origin.lng! }, rest)];
}
