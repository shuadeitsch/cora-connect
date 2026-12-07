import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { getCurrentUser } from "@/lib/session";
import { geocodeMany } from "@/lib/geocode";
import { reoptimizeStops, type ReoptStop } from "@/lib/route-reoptimize-core";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Admin tool: drive-time order for saved routes, keeping each route's first and last stop.
 * Read-only: it computes and returns the order and the drive time before/after; it writes nothing.
 * Allowed for a signed-in admin, or with Authorization: Bearer $ROUTE_REOPTIMIZE_TOKEN (server env, one-off runs).
 * Body: { routes: [{ id, stops: [{ id, lat, lng, street, city, state, zip }] }] } (up to 10 routes, 60 stops each).
 */

function tokenOk(req: Request) {
  const want = process.env.ROUTE_REOPTIMIZE_TOKEN?.trim();
  const header = req.headers.get("authorization") ?? "";
  const got = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!want || !got || want.length !== got.length) return false;
  return timingSafeEqual(Buffer.from(want), Buffer.from(got));
}

type InStop = { id?: unknown; lat?: unknown; lng?: unknown; street?: unknown; city?: unknown; state?: unknown; zip?: unknown };
const str = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 200) : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

export async function POST(req: Request) {
  let allowed = tokenOk(req);
  if (!allowed) {
    const user = await getCurrentUser().catch(() => null);
    allowed = Boolean(user && user.role === "admin");
  }
  if (!allowed) return NextResponse.json({ ok: false }, { status: 401 });

  const body = (await req.json().catch(() => null)) as { routes?: { id?: unknown; stops?: InStop[] }[] } | null;
  const routes = Array.isArray(body?.routes) ? body!.routes.slice(0, 10) : [];
  const results: Record<string, unknown>[] = [];
  for (const route of routes) {
    const id = str(route.id);
    const raw = (Array.isArray(route.stops) ? route.stops : []).slice(0, 60).map((s) => ({
      id: str(s.id), lat: num(s.lat), lng: num(s.lng), street: str(s.street), city: str(s.city), state: str(s.state), zip: str(s.zip),
    }));
    // Same map points the app uses: saved coordinates, else the Census/town lookup; Google's own address match last.
    const lookups = await geocodeMany(raw.filter((s) => s.lat == null || s.lng == null).map((s) => ({ key: s.id, street: s.street, city: s.city, state: s.state, zip: s.zip })));
    const stops: ReoptStop[] = raw.map((s) => ({
      id: s.id,
      lat: s.lat ?? lookups[s.id]?.lat ?? null,
      lng: s.lng ?? lookups[s.id]?.lng ?? null,
      address: [s.street, s.city, [s.state, s.zip].filter(Boolean).join(" ")].filter(Boolean).join(", "),
    }));
    const approximate = raw.filter((s) => s.lat == null && lookups[s.id]?.approximate).length;
    const result = await reoptimizeStops(stops, { key: process.env.GOOGLE_MAPS_API_KEY });
    results.push({ id, approximate, ...result });
  }
  return NextResponse.json({ ok: true, results });
}
