import { getAppData, getCurrentUser } from "@/lib/session";
import { loadPlanner } from "@/lib/planner";
import { loadPreplannerTasks } from "@/lib/preplanner-task-actions";

export const dynamic = "force-dynamic";

const PRIVATE = { "Cache-Control": "private, no-store, max-age=0" };

/** Everything the signed-in person can see, saved on the device for offline mode. Same scope as the pages (getAppData). */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return Response.json({ ok: false, auth: true }, { status: 401, headers: PRIVATE });
  if (user.status !== "approved") return Response.json({ ok: false, error: "Account not approved" }, { status: 403, headers: PRIVATE });
  const data = await getAppData();
  if (!data) return Response.json({ ok: false, auth: true }, { status: 401, headers: PRIVATE });
  const plannerAllowed = !(data.viewer.role === "bochur" && data.viewer.canSeePlanner === false);
  const [planner, tasks] = await Promise.all([
    plannerAllowed ? loadPlanner().catch(() => ({ days: [], error: "" })) : Promise.resolve({ days: [], error: "" }),
    data.viewer.canPreplanner === false ? Promise.resolve([]) : loadPreplannerTasks().catch(() => []),
  ]);
  return Response.json(
    {
      ok: true,
      userId: user.id,
      savedAt: new Date().toISOString(),
      build: process.env.NEXT_PUBLIC_BUILD_ID || "",
      data,
      plannerDays: planner.days,
      preplannerTasks: tasks,
    },
    { headers: PRIVATE },
  );
}
