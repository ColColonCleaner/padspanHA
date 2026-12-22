// The 1 m Reference card's rule for when a receiver's sample is done (views/calibration.js _refSampleDone), run:
// lifted from the file by its text, with its two limits. Prints one JSON line: {"limits": [...], "done": {case: bool}}.
// Usage: node ref_sample_done.mjs <www dir>
import { readFileSync } from "node:fs";
import { join } from "node:path";

const src = readFileSync(join(process.argv[2], "views", "calibration.js"), "utf8").replace(/\r\n/g, "\n");
const start = src.indexOf("const _REF_MIN_MS = ");
const end = src.indexOf("\n}\n", src.indexOf("function _refSampleDone(", start)) + 2;
const [done, minMs, minN] = new Function(`${src.slice(start, end)}\nreturn [_refSampleDone, _REF_MIN_MS, _REF_MIN_SAMPLES];`)();

const t0 = 1_000_000;
const cases = {
  at_15s_with_none: done(t0 + 15000, t0, 0),
  at_15s_with_4: done(t0 + 15000, t0, 4),
  at_15s_with_5: done(t0 + 15000, t0, 5),
  at_14_9s_with_9: done(t0 + 14900, t0, 9),
  at_60s_with_4: done(t0 + 60000, t0, 4),
  at_60s_with_5: done(t0 + 60000, t0, 5),
};
console.log(JSON.stringify({ limits: [minMs, minN], done: cases }));
