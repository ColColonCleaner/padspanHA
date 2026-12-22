// The Model tab's line on the radio model in use (views/calibration.js _radioModelLine), run: lifted from the file by
// its text, with t()/tn() that fill their {names} in English. Prints one JSON line: {"lines": {case: text}}.
// Usage: node radio_model_line.mjs <www dir>
import { readFileSync } from "node:fs";
import { join } from "node:path";

const src = readFileSync(join(process.argv[2], "views", "calibration.js"), "utf8").replace(/\r\n/g, "\n");
const start = src.indexOf("function _radioModelLine(r) {");
const end = src.indexOf("\n}\n", start) + 2;
const fill = (s, v) => String(s).replace(/\{(\w+)\}/g, (m, k) => (v && k in v ? String(v[k]) : m));
const t = (s, v) => fill(s, v);
const tn = (n, one, other, v) => fill(n === 1 ? one : other, { n, ...(v || {}) });
const line = new Function("t", "tn", `${src.slice(start, end)}\nreturn _radioModelLine;`)(t, tn);

const scores = (right) => ({ own: { room_spots: 93, rooms_right: right } });
const cases = {
  pins: { kind: "pins", why: "better", by: "own", visits: 26, scores: scores(61), before: scores(56) },
  pins_one: { kind: "pins", why: "kept", by: "own", visits: 1, scores: scores(61), before: scores(61) },
  visits: { kind: "visits", why: "better", by: "own", visits: 40, scores: scores(50), before: scores(44) },
  default: { kind: "default", why: "kept", by: "own", scores: scores(56), before: scores(56) },
  too_few: { kind: "pins", why: "too_few", visits: 26 },
};
console.log(JSON.stringify({ lines: Object.fromEntries(Object.entries(cases).map(([k, r]) => [k, line(r)])) }));
