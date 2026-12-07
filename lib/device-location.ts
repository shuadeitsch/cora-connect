/**
 * The phone's location for "Use my location" (Start route) and the map's My location button.
 * iPhones often can't get a high-accuracy GPS fix in a few seconds (indoors, in a car, home-screen app),
 * so: a quick low-accuracy fix first (a cached one up to 5 minutes old is fine), then one longer
 * high-accuracy try. Each failure gets its own message; permission denied says how to turn Location on.
 */

export type DevicePoint = { lat: number; lng: number; accuracy: number | null };

export type LocationFailure = "denied" | "unavailable" | "timeout" | "unsupported" | "insecure";

export class DeviceLocationError extends Error {
  constructor(public reason: LocationFailure, message: string) {
    super(message);
    this.name = "DeviceLocationError";
  }
}

export const LOCATION_MAX_AGE_MS = 5 * 60 * 1000;
export const QUICK_TRY = { enableHighAccuracy: false, timeout: 10_000, maximumAge: LOCATION_MAX_AGE_MS } as const;
export const PRECISE_TRY = { enableHighAccuracy: true, timeout: 25_000, maximumAge: LOCATION_MAX_AGE_MS } as const;

/** GeolocationPositionError codes: 1 denied, 2 unavailable, 3 timeout. */
export function failureFromCode(code: number | undefined): LocationFailure {
  if (code === 1) return "denied";
  if (code === 3) return "timeout";
  return "unavailable";
}

export type DeviceKind = { ios: boolean; homeScreen: boolean };

export function locationMessage(reason: LocationFailure, device: DeviceKind): string {
  const fallback = "You can still pick a starting town or contact below, or type an address.";
  switch (reason) {
    case "denied":
      if (device.ios) {
        return [
          "Location is turned off for Cora Connect.",
          "On your iPhone: Settings → Privacy & Security → Location Services → make sure Location Services is on, then tap Safari Websites and choose While Using the App.",
          "Then open Settings → Apps → Safari → Location (on older iPhones: Settings → Safari → Location) and choose Ask or Allow.",
          device.homeScreen
            ? "The home-screen app uses Safari's location setting. Close Cora Connect fully (swipe it away), open it again and tap Use my location."
            : "Then reload this page, tap Use my location and choose Allow.",
          fallback,
        ].join(" ");
      }
      return `Location is blocked for this site. Allow location in your browser's site settings (the lock or settings icon by the address), then try again. ${fallback}`;
    case "timeout":
      return `Your phone took too long to find where you are (weak GPS signal, often indoors). Try again in a moment, or near a window. ${fallback}`;
    case "unavailable":
      return `Your phone couldn't find where you are right now. Check that Location Services is on and you have signal, then try again. ${fallback}`;
    case "insecure":
      return `Location only works on the secure (https) Cora Connect site. ${fallback}`;
    case "unsupported":
    default:
      return `This device or browser can't share its location. ${fallback}`;
  }
}

export function detectDevice(): DeviceKind {
  if (typeof navigator === "undefined") return { ios: false, homeScreen: false };
  const ua = navigator.userAgent || "";
  const ios = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && (navigator.maxTouchPoints ?? 0) > 1);
  const standalone =
    (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    (typeof window !== "undefined" && window.matchMedia?.("(display-mode: standalone)").matches === true);
  return { ios, homeScreen: Boolean(standalone) };
}

type Geo = Pick<Geolocation, "getCurrentPosition">;

function once(geo: Geo, options: PositionOptions): Promise<DevicePoint> {
  return new Promise((resolve, reject) => {
    // Safari can occasionally never call back; give up a little after the browser's own timeout.
    const guard = setTimeout(() => reject({ code: 3 }), (options.timeout ?? 10_000) + 3_000);
    geo.getCurrentPosition(
      (pos) => {
        clearTimeout(guard);
        resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : null });
      },
      (err) => {
        clearTimeout(guard);
        reject(err);
      },
      options,
    );
  });
}

/** Call from a tap. Resolves with a point or rejects with a DeviceLocationError (message ready to show). */
export async function getDeviceLocation(deps?: { geo?: Geo | null; secure?: boolean; device?: DeviceKind }): Promise<DevicePoint> {
  const device = deps?.device ?? detectDevice();
  const secure = deps?.secure ?? (typeof window === "undefined" ? true : window.isSecureContext !== false);
  const geo = deps?.geo !== undefined ? deps.geo : typeof navigator !== "undefined" ? navigator.geolocation ?? null : null;
  const fail = (reason: LocationFailure) => new DeviceLocationError(reason, locationMessage(reason, device));
  if (!secure) throw fail("insecure");
  if (!geo) throw fail("unsupported");
  try {
    return await once(geo, QUICK_TRY);
  } catch (first) {
    const reason = failureFromCode((first as { code?: number })?.code);
    if (reason === "denied") throw fail("denied");
  }
  try {
    return await once(geo, PRECISE_TRY);
  } catch (second) {
    throw fail(failureFromCode((second as { code?: number })?.code));
  }
}
