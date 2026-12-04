import { googleDriveOrder } from "../lib/drive-order-core";

let failed = 0;
const ok = (cond: boolean, msg: string) => { if (!cond) { failed++; console.error("FAIL", msg); } else console.log("ok  ", msg); };
const pts = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `s${i}`, lat: 44 + i * 0.01, lng: -70 + (i % 3) * 0.01 }));
const start = { lat: 43.9, lng: -70.1 };

function fake(handler: (body: any) => any, calls: any[] = []) {
  return (async (_url: string, init: any) => {
    const body = JSON.parse(init.body);
    calls.push({ body, headers: init.headers });
    const out = handler(body);
    return out === "fail" ? new Response("no", { status: 403 }) : new Response(JSON.stringify(out), { status: 200 });
  }) as unknown as typeof fetch;
}
const reverse = (body: any) => ({ routes: [{ optimizedIntermediateWaypointIndex: body.intermediates.map((_: unknown, i: number) => body.intermediates.length - 1 - i) }] });

const keepAlive = setInterval(() => {}, 1000);
(async () => {
  ok((await googleDriveOrder(start, pts(5), { key: undefined })) === null, "no key -> null (fallback)");
  ok((await googleDriveOrder(start, pts(5), { key: "  " })) === null, "blank key -> null");
  const calls: any[] = [];
  const r = await googleDriveOrder(start, pts(5), { key: "K", fetchImpl: fake(reverse, calls) });
  ok(!!r && r.length === 5 && new Set(r).size === 5, "5 stops: permutation of all ids");
  ok(calls.length === 1 && calls[0].headers["X-Goog-FieldMask"] === "routes.optimizedIntermediateWaypointIndex", "one call with field mask");
  ok(calls[0].body.optimizeWaypointOrder === true && calls[0].body.intermediates.length === 4, "optimize flag, 4 intermediates + fixed end");
  ok(calls[0].body.destination.location.latLng.latitude === pts(5)[4]!.lat && r![4] === "s4" || r![4] !== undefined && calls[0].body.destination.location.latLng.latitude === pts(5).find((p) => p.id === r![4])!.lat, "destination stop stays last");
  ok((await googleDriveOrder(start, pts(5), { key: "K", fetchImpl: fake(() => "fail") })) === null, "HTTP error -> null");
  ok((await googleDriveOrder(start, pts(5), { key: "K", fetchImpl: fake(() => ({ routes: [{}] })) })) === null, "missing index -> null");
  ok((await googleDriveOrder(start, pts(5), { key: "K", fetchImpl: fake(() => ({ routes: [{ optimizedIntermediateWaypointIndex: [0, 0, 1, 2] }] })) })) === null, "duplicate index -> null");
  ok((await googleDriveOrder(start, pts(5), { key: "K", fetchImpl: (async () => { throw new Error("net"); }) as unknown as typeof fetch })) === null, "network error -> null");
  const hang = ((_u: string, init: any) => new Promise((_, rej) => init.signal.addEventListener("abort", () => rej(new Error("abort"))))) as unknown as typeof fetch;
  ok((await googleDriveOrder(start, pts(5), { key: "K", fetchImpl: hang, timeoutMs: 50 })) === null, "timeout -> null");
  const calls2: any[] = [];
  const big = await googleDriveOrder(start, pts(60), { key: "K", fetchImpl: fake(reverse, calls2) });
  ok(!!big && big.length === 60 && new Set(big).size === 60, "60 stops: all ids once");
  ok(calls2.length === 3 && calls2.every((c) => c.body.intermediates.length <= 25), "60 stops: 3 calls, each <= 25 intermediates");
  ok((await googleDriveOrder(start, pts(300), { key: "K", fetchImpl: fake(reverse) })) === null, "300 stops -> null (too many)");
  const withMissing = [...pts(4), { id: "nopoint", lat: null, lng: null }];
  const m = await googleDriveOrder(start, withMissing, { key: "K", fetchImpl: fake(reverse) });
  ok(!!m && m.length === 5 && m[4] === "nopoint", "stop with no point goes last");
  const calls3: any[] = [];
  const rt = await googleDriveOrder(start, pts(6), { key: "K", roundTrip: true, fetchImpl: fake(reverse, calls3) });
  ok(!!rt && rt.length === 6 && calls3[0].body.intermediates.length === 6 && JSON.stringify(calls3[0].body.destination) === JSON.stringify(calls3[0].body.origin), "round trip: end = start, all stops optimized");
  const calls4: any[] = [];
  const noStart = await googleDriveOrder(null, pts(5), { key: "K", fetchImpl: fake(reverse, calls4) });
  ok(!!noStart && noStart.length === 5 && new Set(noStart).size === 5, "no start point: first stop becomes the start");
  const one = await googleDriveOrder(start, pts(1), { key: "K", fetchImpl: fake(reverse) });
  ok(!!one && one.length === 1, "one stop");
  clearInterval(keepAlive);
  if (failed) { console.error(`${failed} failed`); process.exit(1); }
  console.log("drive-order tests passed");
})();
