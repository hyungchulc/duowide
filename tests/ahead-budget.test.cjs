const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const src = readFileSync(join(__dirname, "../DuoWide.user.js"), "utf8");
const start = src.indexOf("  let movesFrame =");
const stop = src.indexOf("\n  }\n", start) + 4;
assert.ok(start >= 0 && stop > start);

function setup(initialCost, side = "right") {
  const frames = [];
  const work = [];
  const world = {
    strip: { side }, document: { body: {} }, passing: () => false, dbg: null,
    requestAnimationFrame: (cb) => frames.push(cb),
    performance: { now: () => 0 }, scrollY: 100,
    belowPass: () => ({ span: [1, 2] }),
    shownBoxes: () => { work.push("snapshot"); return []; },
    tryPass: () => { work.push("prefit"); return { kept: true }; },
    lookedOver: () => { work.push("record-coverage"); },
  };
  const setCost = (cost) => vm.runInContext("lookMs = " + cost, world);
  vm.createContext(world);
  const queue = vm.runInContext(src.slice(start, stop) + "\nmoveAhead", world);
  setCost(initialCost);
  const step = () => { assert.ok(frames.length); frames.shift()(); };
  return { queue, step, frames, work, setCost };
}

const expected = ["snapshot", "prefit", "record-coverage"];

test("a look that gets expensive between frames cancels a queued prefit before any layout work", () => {
  const t = setup(42);
  t.queue();
  t.step();
  t.setCost(132);
  t.step();
  assert.deepEqual(t.work, []);
  assert.equal(t.frames.length, 0);

  t.setCost(42);
  t.queue();
  t.step();
  t.step();
  assert.deepEqual(t.work, expected, "the canceled request must release the frame slot");
});

test("a look that gets expensive before the first frame also cancels prefit", () => {
  const t = setup(42);
  t.queue();
  t.setCost(81);
  t.step();
  t.step();
  assert.deepEqual(t.work, []);
});

test("a look at the original threshold stays eligible, and a duplicate request stays coalesced", () => {
  const t = setup(42);
  t.queue();
  t.queue();
  assert.equal(t.frames.length, 1);
  t.step();
  t.setCost(80);
  t.queue();
  assert.equal(t.frames.length, 1);
  t.step();
  assert.deepEqual(t.work, expected);
});

test("a slow starting look is not scheduled and two strips still do not prefit", () => {
  const slow = setup(81);
  slow.queue();
  assert.equal(slow.frames.length, 0);
  const both = setup(42, "both");
  both.queue();
  both.step();
  both.step();
  assert.deepEqual(both.work, []);
});
