import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/lib/session";
import { assertNotPreview } from "@/lib/preview";
import { saveVisit } from "@/lib/repo";
import type { VisitInput } from "@/lib/types";

export const dynamic = "force-dynamic";

const PRIVATE = { "Cache-Control": "private, no-store, max-age=0" };

function text(value: unknown, max = 20000) {
  return typeof value === "string" ? value.slice(0, max) : "";
}

/**
 * Offline mode: one visit that was logged without a connection.
 * Safe to send again: a new visit's clientId becomes its id, so a retry returns the same visit.
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ ok: false, auth: true, error: "Sign in again." }, { status: 401, headers: PRIVATE });
  let body: { userId?: unknown; input?: Record<string, unknown> } = {};
  try {
    body = await request.json();
  } catch {
    return Response.json({ ok: false, error: "Bad request" }, { status: 400, headers: PRIVATE });
  }
  if (typeof body.userId === "string" && body.userId !== user.id) {
    return Response.json({ ok: false, otherUser: true, error: "Logged by someone else on this device." }, { status: 409, headers: PRIVATE });
  }
  const gate = await assertNotPreview();
  if (!gate.ok) return Response.json({ ok: false, error: gate.error }, { status: 422, headers: PRIVATE });
  const raw = body.input ?? {};
  const input: VisitInput = {
    id: text(raw.id, 64) || undefined,
    clientId: text(raw.clientId, 64) || undefined,
    householdId: text(raw.householdId, 64),
    visitDate: text(raw.visitDate, 10),
    status: text(raw.status, 32),
    reaction: text(raw.reaction, 32),
    details: text(raw.details),
    visited: text(raw.visited, 200),
    visitedBy: text(raw.visitedBy, 500),
    activities: Array.isArray(raw.activities) ? raw.activities.filter((item): item is string => typeof item === "string").slice(0, 50) : [],
  };
  if (!input.id && !input.clientId) return Response.json({ ok: false, error: "Missing visit id" }, { status: 400, headers: PRIVATE });
  const result = await saveVisit(user, input);
  if (!result.ok) return Response.json({ ok: false, error: result.error }, { status: 422, headers: PRIVATE });
  revalidatePath("/", "layout");
  return Response.json({ ok: true, id: result.data?.id ?? input.id ?? input.clientId }, { headers: PRIVATE });
}
