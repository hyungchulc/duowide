// A test can ask a look how long each of its parts took: with `__duoWideDebug.parts = []`, every look and every pass
// pushes [where the page stood, "look" or "pass", how many stuck controls it found, { part: ms }]. These check the
// timer alone, with a clock that is told the time: that it is silent unless asked, that each part gets the time since
// the part before it, and that the script times its ten parts once each, in order. (How long a look really takes is
// for a browser to say.) Run with: node --test tests/*.test.cjs
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const src = readFileSync(join(__dirname, "../DuoWide.user.js"), "utf8");
const NAMES = ["taken back", "players", "words", "found", "rows", "lists", "for good", "slides", "taken again", "placed"];

function line(start) {
  const at = src.indexOf(start), end = src.indexOf("\n", at);
  assert.ok(at >= 0 && src.indexOf(start, at + 1) < 0, `"${start.trim()}" is in the script once`);
  return src.slice(at, end);
}
const body = () => {
  const at = src.indexOf("\n  function scanMovers("), end = src.indexOf("\n  }\n", at);
  assert.ok(at >= 0 && end >= 0, "scanMovers is in the script");
  return src.slice(at, end);
};

// The timer's own three lines, run with a clock that gives the times it is handed, one for each time it is asked.
function timed(dbg, times, more = {}) {
  let i = 0;
  const world = vm.createContext({ dbg, performance: { now: () => times[i++] }, scrollY: 1234.4, ahead: false, items: [1, 2, 3], ...more });
  const code = [line("    const parts = dbg && dbg.parts ?"), line("    const part = (name) =>"),
    ...NAMES.map((n) => `part(${JSON.stringify(n)});`), line("    if (parts) dbg.parts.push("), "asked = () => i;"].join("\n");
  vm.runInContext(`let i = 0; const clock = performance.now; performance.now = () => { i++; return clock(); };\n${code}`, world);
  return world;
}

test("nothing is timed or kept unless a test asks", () => {
  for (const dbg of [undefined, null, {}, { trace: [] }]) {
    const w = timed(dbg, []);
    assert.equal(vm.runInContext("asked()", w), 0, "the clock is not read");
    if (dbg) assert.deepEqual(Object.keys(dbg), dbg.trace ? ["trace"] : []);
  }
});

test("each part gets the time since the part before it", () => {
  const dbg = { parts: [] };
  const times = [100, 100.03125, 103, 103, 110.25, 111, 150, 150.0625, 180, 181, 181.5];  // (halves and such: exact in a float)
  const w = timed(dbg, times);
  assert.equal(vm.runInContext("asked()", w), 11, "the clock is read once at the start and once for each part");
  assert.equal(dbg.parts.length, 1);
  const [at, kind, found, ms] = dbg.parts[0];
  assert.equal(at, 1234);
  assert.equal(kind, "look");
  assert.equal(found, 3);
  assert.deepEqual(Object.keys(ms), NAMES);
  assert.deepEqual(Object.values(ms), [0, 3, 0, 7.3, 0.8, 39, 0.1, 29.9, 1, 0.5]);  // to a tenth of a millisecond
  const sum = Object.values(ms).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - 81.5) < 0.3, "the parts add up to the whole, rounding aside");
});

test("a pass ahead says it is one, and a second look adds a second line", () => {
  const dbg = { parts: [] };
  timed(dbg, Array.from({ length: 11 }, (_, k) => k), { ahead: true, items: [], scrollY: 0 });
  timed(dbg, Array.from({ length: 11 }, (_, k) => 2 * k));
  assert.equal(dbg.parts.length, 2);
  assert.deepEqual(dbg.parts.map((p) => [p[0], p[1], p[2]]), [[0, "pass", 0], [1234, "look", 3]]);
  assert.ok(Object.values(dbg.parts[0][3]).every((v) => v === 1) && Object.values(dbg.parts[1][3]).every((v) => v === 2));
});

test("the script times its ten parts once each, in order, and all inside a look", () => {
  const all = [...src.matchAll(/^\s*part\("([^"]+)"\);$/gm)].map((m) => m[1]);
  assert.deepEqual(all, NAMES);
  const inside = [...body().matchAll(/^    part\("([^"]+)"\);$/gm)].map((m) => m[1]);
  assert.deepEqual(inside, NAMES, "each at the top level of scanMovers, not inside a loop or a branch");
  const from = body().indexOf("const parts = dbg && dbg.parts ?"), to = body().indexOf("if (parts) dbg.parts.push(");
  assert.ok(from >= 0 && to > from);
  assert.equal(/^    (if \(.*\) )?return\b/m.test(body().slice(from, to)), false, "a look does not leave before its line is pushed");
});
