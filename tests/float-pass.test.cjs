const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const assert = require("node:assert/strict");
const test = require("node:test");
const vm = require("node:vm");

const source = readFileSync(join(__dirname, "../DuoWide.user.js"), "utf8");
const pass = source.slice(source.indexOf("  const floats = new Set();"), source.indexOf("\n  function watch()"));

function rig(side = "right") {
  const rect = { top: 100, bottom: 140, left: 440, right: 470, width: 30, height: 40 };
  const reads = { walked: 0, rect: 0, roots: 0 };
  const frame = [], moved = [];
  const setup = {
    strip: { side }, MARK: "data-test-duowide", frozen: null, changes: null,
    Node: { ELEMENT_NODE: 1 }, document: { body: {} },
    windowHeight: () => 800,
    getComputedStyle: (el) => ({ position: el.fixed ? "fixed" : "static" }),
    passing: () => false, clearBand: () => ({ lo: 0, hi: 400 }),
    clearBar: (el) => moved.push(el), thaw() {},
    requestAnimationFrame: (fn) => frame.push(fn),
  };
  const fit = vm.runInNewContext(pass + "\nfitFloats", setup);
  const node = (descendants = [], options = {}) => ({
    nodeType: 1, isConnected: true, descendants, ...options,
    hasAttribute() { reads.roots++; return !!this.internal; },
    getBoundingClientRect() { reads.rect++; return this.rect ?? rect; },
    getElementsByTagName() { reads.walked += descendants.length; return descendants; },
    querySelectorAll() { reads.walked += descendants.length; return descendants; },
  });
  return { fit, node, reads, frame, moved, flush() { assert.equal(frame.length, 1); frame.shift()(); } };
}

test("large roots are left for the later pass", () => {
  const r = rig(), root = r.node(Array.from({ length: 13 }, () => r.node([], { fixed: true })));
  r.fit([root]);
  r.flush();
  assert.equal(r.reads.rect, 1);
  assert.deepEqual(r.moved, []);
});

test("a 12-descendant box still finds its first fixed control in DOM order", () => {
  const r = rig(), last = r.node([], { fixed: true });
  const root = r.node([...Array.from({ length: 11 }, () => r.node()), last]);
  r.fit([root]);
  r.flush();
  assert.deepEqual(r.moved, [last]);
  assert.equal(r.reads.rect, 13, "reuse the root's height measurement");
});

test("the first 20 distinct eligible roots win across coalesced deliveries and reset next frame", () => {
  const r = rig(), all = Array.from({ length: 200 }, () => r.node([], { fixed: true }));
  r.fit([{ nodeType: 3 }, r.node([], { internal: true }), { ...all[0], isConnected: false }, ...all.slice(0, 5), all[0]]);
  r.fit(all.slice(5));
  r.flush();
  assert.deepEqual(r.moved, all.slice(0, 19));
  assert.equal(r.reads.roots, 22);
  r.fit([all[19]]);
  r.flush();
  assert.deepEqual(r.moved, all.slice(0, 20));
});

test("roots taller than the quick-pass limit or detached roots are left alone", () => {
  const r = rig(), tall = r.node([], { fixed: true, rect: { top: 0, bottom: 500, width: 30, height: 500, left: 440, right: 470 } });
  r.fit([tall, r.node([], { fixed: true, isConnected: false })]);
  r.flush();
  assert.deepEqual(r.moved, []);
});

test("a full added-node queue does not read attribute records", () => {
  const r = rig(), added = Array.from({ length: 20 }, () => r.node([], { fixed: true }));
  const unused = { [Symbol.iterator]() { assert.fail("attribute list was read despite a full queue"); } };
  r.fit(added, unused);
  r.fit([], unused);
  r.flush();
  assert.deepEqual(r.moved, added);
});

test("attribute-only changes and mixed records retain priority and deduplicate targets", () => {
  const r = rig(), a = r.node([], { fixed: true }), b = r.node([], { fixed: true }), c = r.node([], { fixed: true });
  r.fit([a], [{ type: "childList", target: c }, { type: "attributes", target: a }, { type: "attributes", target: b }]);
  r.fit([], [{ type: "attributes", target: b }, { type: "attributes", target: c }]);
  r.flush();
  assert.deepEqual(r.moved, [a, b, c]);
  r.fit([], [{ type: "attributes", target: c }]);
  r.flush();
  assert.deepEqual(r.moved, [a, b, c, c]);
});
