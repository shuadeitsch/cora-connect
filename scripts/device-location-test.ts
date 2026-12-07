import { DeviceLocationError, PRECISE_TRY, QUICK_TRY, failureFromCode, getDeviceLocation, locationMessage } from "../lib/device-location";

function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}

const iphoneApp = { ios: true, homeScreen: true };
const iphoneSafari = { ios: true, homeScreen: false };
const other = { ios: false, homeScreen: false };

assert(failureFromCode(1) === "denied" && failureFromCode(2) === "unavailable" && failureFromCode(3) === "timeout", "codes 1/2/3 stay separate");
assert(QUICK_TRY.enableHighAccuracy === false && QUICK_TRY.maximumAge >= 120_000, "quick try is low accuracy and accepts a cached fix");
assert(PRECISE_TRY.enableHighAccuracy === true && PRECISE_TRY.timeout >= 20_000, "second try is high accuracy with a longer timeout");

const denied = locationMessage("denied", iphoneApp);
assert(denied.includes("Location Services") && denied.includes("Safari Websites") && denied.includes("While Using"), "iPhone denied explains Settings");
assert(denied.includes("home-screen app"), "home-screen app gets its own hint");
assert(locationMessage("denied", iphoneSafari).includes("reload"), "Safari tab says reload");
assert(!locationMessage("denied", other).includes("iPhone"), "non-iPhone message has no iPhone steps");
const messages = new Set((["denied", "unavailable", "timeout", "unsupported", "insecure"] as const).map((r) => locationMessage(r, iphoneApp)));
assert(messages.size === 5, "every failure has its own message");
for (const m of messages) assert(m.includes("starting town or contact"), "every message offers the fallback");

type Call = { options: PositionOptions };
function fakeGeo(results: ({ ok: true } | { code: number })[]) {
  const calls: Call[] = [];
  return {
    calls,
    geo: {
      getCurrentPosition(ok: PositionCallback, bad?: PositionErrorCallback | null, options?: PositionOptions) {
        calls.push({ options: options ?? {} });
        const next = results.shift()!;
        if ("ok" in next) ok({ coords: { latitude: 43.8, longitude: -70.4, accuracy: 30 } } as GeolocationPosition);
        else bad?.({ code: next.code, message: "" } as GeolocationPositionError);
      },
    },
  };
}

async function main() {
  {
    const f = fakeGeo([{ ok: true }]);
    const point = await getDeviceLocation({ geo: f.geo, secure: true, device: iphoneApp });
    assert(point.lat === 43.8 && f.calls.length === 1 && f.calls[0].options.enableHighAccuracy === false, "quick fix used when it works");
  }
  {
    const f = fakeGeo([{ code: 3 }, { ok: true }]);
    await getDeviceLocation({ geo: f.geo, secure: true, device: iphoneApp });
    assert(f.calls.length === 2 && f.calls[1].options.enableHighAccuracy === true, "timeout retries with high accuracy");
  }
  {
    const f = fakeGeo([{ code: 1 }]);
    try {
      await getDeviceLocation({ geo: f.geo, secure: true, device: iphoneApp });
      assert(false, "denied should throw");
    } catch (error) {
      assert(error instanceof DeviceLocationError && error.reason === "denied", "denied reason");
      assert(f.calls.length === 1, "denied does not retry");
    }
  }
  {
    const f = fakeGeo([{ code: 2 }, { code: 3 }]);
    try {
      await getDeviceLocation({ geo: f.geo, secure: true, device: iphoneApp });
    } catch (error) {
      assert(error instanceof DeviceLocationError && error.reason === "timeout", "second failure decides the message");
    }
  }
  {
    try {
      await getDeviceLocation({ geo: null, secure: true, device: other });
    } catch (error) {
      assert(error instanceof DeviceLocationError && error.reason === "unsupported", "no geolocation");
    }
    try {
      await getDeviceLocation({ geo: fakeGeo([]).geo, secure: false, device: other });
    } catch (error) {
      assert(error instanceof DeviceLocationError && error.reason === "insecure", "insecure context");
    }
  }
  console.log("device-location-test: ok");
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
