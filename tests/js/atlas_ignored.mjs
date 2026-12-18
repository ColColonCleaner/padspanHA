// Mapping → Ignored (Projects T0389): views/lights_map.js withoutIgnored, run for real, cut out of the file by its own
// text (the module itself needs the panel's DOM). Prints one JSON line: {cases, failures}.
import { readFileSync } from "node:fs";
import { join } from "node:path";

const src = readFileSync(join(process.argv[2], "views", "lights_map.js"), "utf-8");
const a = src.indexOf("const _ignoredCache = new WeakMap();");
const b = src.indexOf("export function gatherLights(");
const body = src.slice(a, b).replace("export function withoutIgnored", "function withoutIgnored");
const withoutIgnored = new Function(`${body}\nreturn withoutIgnored;`)();

const cases = {}, failures = [];
const check = (name, ok, got) => { cases[name] = !!ok; if (!ok) failures.push({ name, got }); };

const states = { "light.hall": { state: "on" }, "sensor.cpu": { state: "3" }, "sensor.watchman": { state: "9" } };
check("an empty list gives the same object", withoutIgnored(states, []) === states, null);
check("no list gives the same object", withoutIgnored(states, undefined) === states, null);
const out = withoutIgnored(states, ["sensor.cpu", "sensor.watchman"]);
check("the ignored entities go", JSON.stringify(Object.keys(out)) === '["light.hall"]', Object.keys(out));
check("the states object is untouched", Object.keys(states).length === 3, Object.keys(states));
check("the same states and list give the same copy", withoutIgnored(states, ["sensor.cpu", "sensor.watchman"]) === out, null);
check("another list gives another copy", Object.keys(withoutIgnored(states, ["sensor.cpu"])).length === 2, null);
check("an entry that is no text is left out of the list", Object.keys(withoutIgnored(states, [null, 5, "sensor.cpu"])).length === 2, null);
check("no states give an empty object", JSON.stringify(withoutIgnored(null, ["sensor.cpu"])) === "{}", null);

process.stdout.write(JSON.stringify({ cases, failures }) + "\n");
