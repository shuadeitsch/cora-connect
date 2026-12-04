"use server";

import { getCurrentUser } from "@/lib/session";
import { driveOrder } from "@/lib/drive-order";
import { nearestNeighbor, quickestOrder } from "@/lib/geo";

type Pt = { lat: number; lng: number };
type Stop = { id: string; lat: number | null; lng: number | null };
export type DriveOrderResult = { ids: string[]; source: "google" | "straight-line" };

const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);

/**
 * Stop order for a route. Uses real drive time from Google when a server key is set; otherwise (or on any error or timeout)
 * the same straight-line order as before. Nothing is saved.
 */
export async function driveOrderAction(input: { start: Pt | null; stops: Stop[]; roundTrip?: boolean }): Promise<DriveOrderResult> {
  const stops = (Array.isArray(input?.stops) ? input.stops : []).slice(0, 150).map((stop) => ({ id: String(stop.id), lat: num(stop.lat), lng: num(stop.lng) }));
  const start = input?.start && num(input.start.lat) != null && num(input.start.lng) != null ? { lat: input.start.lat, lng: input.start.lng } : null;
  const straight = () => (start ? quickestOrder(start, stops) : nearestNeighbor(null, stops));
  const user = await getCurrentUser();
  if (!user) return { ids: straight(), source: "straight-line" };
  const ids = await driveOrder(start, stops, { roundTrip: !!input.roundTrip });
  return ids ? { ids, source: "google" } : { ids: straight(), source: "straight-line" };
}
