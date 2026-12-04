import { dirLink, googleParts, stopParam } from "../lib/google-links";
import { mappedRouteIds, nearbyRouteIds } from "../lib/nearby-route";

function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}

const portland = { id: "p", lat: 43.6591, lng: -70.2568 };
const nearby = { id: "n", lat: 43.67, lng: -70.27 };
const far = { id: "f", lat: 44.8, lng: -68.8 };

assert(stopParam({ lat: 43.6, lng: -70.2 }) === "43.6,-70.2", "coordinates win");
assert(stopParam({ address: "1 Main St", city: "Portland", state: "ME" }) === "1 Main St, Portland, ME", "address fallback");
assert(stopParam({ lat: null, lng: null, street: "" }) === "", "empty when nothing to go on");

const fromHereOne = dirLink(["", "43.6,-70.2"]);
assert(fromHereOne === "https://www.google.com/maps/dir//43.6%2C-70.2/data=!4m2!4m1!3e0", `single stop from here, got ${fromHereOne}`);

const fromHereMany = dirLink(["", "43.6,-70.2", "43.7,-70.3"]);
assert(fromHereMany === "https://www.google.com/maps/dir//43.6%2C-70.2/43.7%2C-70.3/data=!4m2!4m1!3e0", `multi-stop from here, got ${fromHereMany}`);

const spaced = dirLink(["1 Main Street, Portland, ME"]);
assert(spaced.includes("1+Main+Street%2C+Portland%2C+ME"), `spaces become pluses, got ${spaced}`);
assert(!spaced.includes("%20"), "no raw %20 in path");

const twelve = Array.from({ length: 12 }, (_, i) => `43.${i},-70.${i}`);
const { parts, whole } = googleParts("", twelve);
assert(parts.length === 2, `12 stops split into 2 parts, got ${parts.length}`);
assert(parts[0]!.label === "Part 1 of 2: stops 1–10", parts[0]!.label);
assert(parts[1]!.label === "Part 2 of 2: stops 11–12", parts[1]!.label);
assert(parts[0]!.url.includes("/maps/dir//43.0%2C"), "part 1 starts from here then stop 1");
assert(parts[1]!.url.includes("/maps/dir/43.9%2C"), "part 2 starts at the last stop of part 1");
assert(Boolean(whole), "12+origin fits the 25-place whole-route link");
const tooBig = googleParts("start", Array.from({ length: 25 }, (_, i) => `s${i}`));
assert(tooBig.parts.length === 3, "25 stops -> 3 parts of 10");
assert(!tooBig.whole, "26 places (start + 25) is over the whole-route cap");

const ids = nearbyRouteIds("p", [portland, nearby, far]);
assert(ids.join() === "p,n", `nearby keeps origin + close contact, not the far one: ${ids.join()}`);
assert(nearbyRouteIds("missing", [portland]).join() === "", "unknown origin is empty");
assert(nearbyRouteIds("p", [{ id: "p", lat: null, lng: null }]).join() === "", "unmapped origin is empty");

const selected = mappedRouteIds([far, portland, nearby], "p");
assert(selected[0] === "p", "mapped route can start at a chosen id");
assert(selected.includes("f") && selected.includes("n"), "all mapped ids are kept");
assert(mappedRouteIds([{ id: "x", lat: null, lng: null }]).length === 0, "unmapped-only list is empty");

console.log("google links and nearby route ok");
