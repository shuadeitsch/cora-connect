import { MAX_INTERMEDIATES, reoptimizeStops, segmentsOf } from "../lib/route-reoptimize-core";

function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}

const stop = (id: string) => ({ id, lat: 43 + Number(id.slice(1)) / 100, lng: -70, address: "" });

function fakeFetch(plan: (body: { intermediates: unknown[]; optimizeWaypointOrder: boolean }) => { duration: string; index?: number[] } | number) {
  const calls: { intermediates: unknown[]; optimizeWaypointOrder: boolean }[] = [];
  const impl = (async (_url: string, init: { body: string }) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    const answer = plan(body);
    if (typeof answer === "number") return new Response("{}", { status: answer });
    return new Response(JSON.stringify({ routes: [{ duration: answer.duration, distanceMeters: 1000, optimizedIntermediateWaypointIndex: answer.index }] }), { status: 200 });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

async function main() {
  const five = ["s0", "s1", "s2", "s3", "s4"].map(stop);
  {
    const f = fakeFetch((b) => (b.optimizeWaypointOrder ? { duration: "600s", index: [2, 0, 1] } : { duration: "900s" }));
    const r = await reoptimizeStops(five, { key: "k", fetchImpl: f.impl });
    assert(r.ok && r.changed, "quicker order is used");
    assert(r.ok && r.ids.join() === "s0,s3,s1,s2,s4", `first and last stay put, got ${r.ok && r.ids.join()}`);
    assert(r.ok && r.beforeSeconds === 900 && r.afterSeconds === 600, "times before/after");
  }
  {
    const f = fakeFetch((b) => (b.optimizeWaypointOrder ? { duration: "950s", index: [2, 0, 1] } : { duration: "900s" }));
    const r = await reoptimizeStops(five, { key: "k", fetchImpl: f.impl });
    assert(r.ok && !r.changed && r.afterSeconds === 900, "a slower answer keeps the current order");
  }
  {
    const f = fakeFetch((b) => (b.optimizeWaypointOrder ? { duration: "600s", index: [0, 0, 1] } : { duration: "900s" }));
    const r = await reoptimizeStops(five, { key: "k", fetchImpl: f.impl });
    assert(!r.ok, "bad index is refused");
  }
  {
    const f = fakeFetch(() => 403);
    const r = await reoptimizeStops(five, { key: "k", fetchImpl: f.impl });
    assert(!r.ok && r.reason.includes("403"), "Google error is reported");
  }
  assert(!(await reoptimizeStops(five.slice(0, 2), { key: "k" })).ok, "fewer than 3 stops skipped");
  assert(!(await reoptimizeStops(five, { key: "" })).ok, "no key");
  {
    const many = Array.from({ length: 60 }, (_, i) => stop(`s${i}`));
    const pieces = segmentsOf(many);
    assert(pieces.every((p) => p.length - 2 <= MAX_INTERMEDIATES), "each piece within Google's limit");
    assert(pieces[0]![pieces[0]!.length - 1] === pieces[1]![0], "pieces share their boundary stop");
    assert(pieces[pieces.length - 1]!.at(-1) === many.at(-1), "last piece ends at the last stop");
    const f = fakeFetch((b) => (b.optimizeWaypointOrder ? { duration: "10s", index: b.intermediates.map((_, i) => b.intermediates.length - 1 - i) } : { duration: "20s" }));
    const r = await reoptimizeStops(many, { key: "k", fetchImpl: f.impl });
    assert(r.ok && r.ids.length === 60 && new Set(r.ids).size === 60 && r.ids[0] === "s0" && r.ids[59] === "s59", "long route keeps every stop once");
    assert(f.calls.every((c) => c.intermediates.length <= MAX_INTERMEDIATES), "no call over the limit");
  }
  {
    const exact = Array.from({ length: 27 }, (_, i) => stop(`s${i}`));
    assert(segmentsOf(exact).length === 1, "27 stops (25 in between) is one call");
  }
  console.log("route-reoptimize-test: ok");
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
