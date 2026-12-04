"use client";

import { useState, useTransition } from "react";
import { LocateFixed, Navigation, X } from "lucide-react";
import { Notice } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { MapPoint } from "@/components/map-points";
import { geocodeStartAction } from "@/lib/actions";
import { driveOrderAction } from "@/lib/drive-order-actions";
import { fullAddress } from "@/lib/format";
import { quickestOrder } from "@/lib/geo";
import type { RouteStopView } from "@/lib/types";

// Google's documented ?api=1 links keep only 9 waypoints (and 3 in phone browsers), dropping the
// rest without warning. The /maps/dir/A/B/C path form kept every stop in our tests, so we use it:
// 10 stops per part (plus where the part starts), and one whole-route link up to 25 points for computers.
const GOOGLE_LEG = 10;
const GOOGLE_WHOLE_MAX = 25;
const dirLink = (points: string[]) => {
  const kept = points.filter((point, index) => point && point !== points[index - 1]);
  // A single place means "go here from where I am": an empty start keeps it as the destination.
  const path = (kept.length === 1 ? ["", ...kept] : kept).map((point) => encodeURIComponent(point).replace(/%20/g, "+"));
  return `https://www.google.com/maps/dir/${path.join("/")}/data=!4m2!4m1!3e0`;
};

type Start = { lat: number; lng: number; param: string };

export function StartRoute({
  stops,
  pointOf,
  canSave,
  onOrder,
  onSave,
  onClose,
}: {
  stops: RouteStopView[];
  pointOf: (stop: RouteStopView) => MapPoint | null;
  canSave: boolean;
  onOrder: (ids: string[] | null) => void;
  onSave: (ids: string[]) => Promise<string | null>;
  onClose: () => void;
}) {
  const [text, setText] = useState("");
  const [start, setStart] = useState<Start | null>(null);
  const [order, setOrder] = useState<string[] | null>(null);
  const [byDrive, setByDrive] = useState(false);
  const [leg, setLeg] = useState(0);
  const [appleStop, setAppleStop] = useState(0);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [pending, run] = useTransition();

  async function plan(from: Start) {
    const points = stops.map((stop) => {
      const point = pointOf(stop);
      return { id: stop.householdId, lat: point?.lat ?? null, lng: point?.lng ?? null };
    });
    // Drive-time order from Google when it's set up on the server; the straight-line order if not, or on any problem.
    let ids = quickestOrder(from, points);
    let google = false;
    try {
      const result = await driveOrderAction({ start: { lat: from.lat, lng: from.lng }, stops: points });
      if (result.source === "google" && result.ids.length === points.length) { ids = result.ids; google = true; }
    } catch {}
    setByDrive(google);
    setStart(from);
    setOrder(ids);
    setLeg(0);
    setAppleStop(0);
    setSaved(false);
    onOrder(ids);
  }

  const ordered = order ? order.flatMap((id) => stops.filter((stop) => stop.householdId === id)) : [];
  const place = (stop: RouteStopView) => {
    const point = pointOf(stop);
    return point && !point.approximate ? `${point.lat},${point.lng}` : fullAddress(stop);
  };
  const legs = Math.ceil(ordered.length / GOOGLE_LEG);
  const chunk = ordered.slice(leg * GOOGLE_LEG, (leg + 1) * GOOGLE_LEG);
  const legOrigin = leg === 0 ? start?.param ?? "" : place(ordered[leg * GOOGLE_LEG - 1]!);
  const google = chunk.length ? dirLink([legOrigin, ...chunk.map(place)]) : "";
  const firstStop = leg * GOOGLE_LEG + 1;
  const lastStop = leg * GOOGLE_LEG + chunk.length;
  const whole = legs > 1 && ordered.length + 1 <= GOOGLE_WHOLE_MAX ? dirLink([start?.param ?? "", ...ordered.map(place)]) : "";
  const appleTo = ordered[appleStop];
  const appleFrom = appleStop === 0 ? start?.param ?? "" : ordered[appleStop - 1] ? place(ordered[appleStop - 1]!) : "";
  const apple = appleTo ? `https://maps.apple.com/?saddr=${encodeURIComponent(appleFrom)}&daddr=${encodeURIComponent(place(appleTo))}&dirflg=d` : "";

  return (
    <div className="mt-3 rounded-2xl bg-card p-3 shadow-sm ring-1 ring-foreground/8">
      <div className="flex items-center justify-between">
        <h2 className="font-heading font-semibold text-foreground">Start route</h2>
        <button type="button" aria-label="Close" onClick={() => { onOrder(null); onClose(); }}><X className="size-4" /></button>
      </div>
      <form
        className="mt-2 flex flex-wrap gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          setError("");
          const typed = text.trim();
          if (!typed) return;
          run(async () => {
            const result = await geocodeStartAction(typed);
            if (!result.ok) setError(result.error);
            else await plan({ lat: result.data.lat, lng: result.data.lng, param: typed });
          });
        }}
      >
        <Input className="min-w-0 flex-1" value={text} onChange={(event) => setText(event.target.value)} placeholder="Starting address" aria-label="Starting address" />
        <Button type="submit" className="rounded-full" disabled={pending || !text.trim()}>{pending ? "Finding…" : "Go"}</Button>
        <Button
          type="button"
          variant="outline"
          className="basis-full rounded-full sm:basis-auto"
          onClick={() => {
            setError("");
            if (!navigator.geolocation) { setError("This device can't share its location."); return; }
            navigator.geolocation.getCurrentPosition(
              (pos) => { setText("My location"); run(async () => { await plan({ lat: pos.coords.latitude, lng: pos.coords.longitude, param: `${pos.coords.latitude},${pos.coords.longitude}` }); }); },
              () => setError("Location is blocked. Allow location for this site, or type an address."),
              { enableHighAccuracy: true, timeout: 15000 },
            );
          }}
        >
          <LocateFixed className="size-4" /> Use my location
        </Button>
      </form>
      {error ? <div className="mt-2"><Notice>{error}</Notice></div> : null}
      {order ? (
        <>
          {byDrive ? <p className="mt-3 text-xs text-muted-foreground">Ordered by drive time.</p> : null}
          <ol className="mt-3 space-y-1 text-sm">
            {ordered.map((stop, index) => (
              <li key={stop.householdId} className="flex gap-2 rounded-lg bg-background px-2 py-1.5">
                <span className="w-5 shrink-0 font-semibold text-primary">{index + 1}</span>
                <span className="min-w-0"><span className="font-medium text-foreground">{stop.name}</span> <span className="text-xs text-muted-foreground">{stop.city}</span></span>
              </li>
            ))}
          </ol>
          <div className="mt-3 grid gap-2">
            {legs > 1 ? (
              <p className="text-sm font-medium text-foreground">
                Part {leg + 1} of {legs}: {lastStop > firstStop ? `stops ${firstStop}–${lastStop}` : `stop ${firstStop}`}
                <span className="block text-xs font-normal text-muted-foreground">
                  {leg === 0 ? "Starts where you start." : `Starts at stop ${firstStop - 1}, where part ${leg} ended.`} Google Maps takes about 10 stops at a time on a phone.
                </span>
              </p>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              <a href={google} target="_blank" rel="noopener noreferrer" className="inline-flex h-10 items-center gap-1.5 rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground">
                <Navigation className="size-4" /> {legs > 1 ? `Open part ${leg + 1} in Google Maps` : "Open in Google Maps"}
              </a>
              {legs > 1 ? (
                <Button type="button" variant="outline" className="rounded-full" onClick={() => setLeg((leg + 1) % legs)}>
                  {leg + 1 < legs ? `Next: part ${leg + 2}` : "Back to part 1"}
                </Button>
              ) : null}
            </div>
            {whole ? (
              <a href={whole} target="_blank" rel="noopener noreferrer" className="justify-self-start text-sm text-primary underline underline-offset-2">
                On a computer: whole route in one Google Maps link
              </a>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              <a href={apple} target="_blank" rel="noopener noreferrer" className="inline-flex h-10 items-center gap-1.5 rounded-full border bg-card px-4 text-sm font-medium text-foreground">
                <Navigation className="size-4" /> Open in Apple Maps: stop {appleStop + 1}{appleTo ? `, ${appleTo.name}` : ""}
              </a>
              {ordered.length > 1 ? (
                <Button type="button" variant="outline" className="rounded-full" onClick={() => setAppleStop((appleStop + 1) % ordered.length)}>
                  {appleStop + 1 < ordered.length ? "Next stop" : "Back to stop 1"}
                </Button>
              ) : null}
            </div>
            {canSave ? (
              <Button
                type="button"
                variant="outline"
                className="justify-self-start rounded-full"
                disabled={pending || saved}
                onClick={() => run(async () => {
                  const problem = await onSave(order);
                  if (problem) setError(problem);
                  else setSaved(true);
                })}
              >
                {saved ? "Order saved" : "Save this order"}
              </Button>
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  );
}
