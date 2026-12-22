// Live Aboard's fixed sun (Projects T0389): live_aboard_house.js fixedSun, run for real, with the light it gives.
// Prints one JSON line: {cases, failures}. usage: live_aboard_sun.mjs <www dir>
import { pathToFileURL } from "node:url";
import { join } from "node:path";

const H = await import(pathToFileURL(join(process.argv[2], "views", "live_aboard_house.js")).href);
const cases = {}, failures = [];
const check = (name, ok, got) => { cases[name] = !!ok; if (!ok) failures.push({ name, got }); };

const zenith = H.fixedSun(undefined);
check("no height gives the zenith, due south", zenith.elevation === 90 && zenith.azimuth === 180 && zenith.source === "fixed", zenith);
check("a height in range is kept", H.fixedSun(35).elevation === 35 && H.fixedSun("35.5").elevation === 35.5, [H.fixedSun(35), H.fixedSun("35.5")]);
check("a height over 90 is 90", H.fixedSun(135.5).elevation === 90, H.fixedSun(135.5));
check("a height under 0 is 0", H.fixedSun(-4).elevation === 0, H.fixedSun(-4));
check("text that is no number gives the zenith", H.fixedSun("high").elevation === 90 && H.fixedSun(null).elevation === 90, null);

const day = H.sunLight(zenith.elevation);
check("the zenith is full day: no night, the sun on", day.phase === "day" && day.night === 0 && day.sun > 0.9, day);
const d = H.sunDirection(zenith.azimuth, Math.max(zenith.elevation, 2), 0);
check("straight overhead: the light points down, not along the floor", d.up > 0.999 && Math.abs(d.x) < 0.05 && Math.abs(d.y) < 0.05, d);
const low = H.fixedSun(0);
check("height 0 is a low warm sun, still day by Home Assistant's own sunset", H.sunLight(low.elevation).phase === "twilight" && low.elevation >= -0.833, H.sunLight(low.elevation));

process.stdout.write(JSON.stringify({ cases, failures }) + "\n");
