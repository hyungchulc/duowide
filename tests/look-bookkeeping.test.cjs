// What a look keeps track of from one look to the next grows as a long page is scrolled: the blocks given room and the
// controls put in place further up. These check that going through them the cheaper way gives what the plain way
// gave, on a small tree that only knows what holds what. Run with: node --test tests/*.test.cjs
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const src = readFileSync(join(__dirname, "../DuoWide.user.js"), "utf8");

function fn(name) {
  const at = src.indexOf(`\n  function ${name}(`), end = src.indexOf("\n  }\n", at);
  assert.ok(at >= 0 && end >= 0, `function ${name} is in the script`);
  return src.slice(at + 1, end + 4);
}
function between(start, end) {
  const at = src.indexOf(start), to = src.indexOf(end, at);
  assert.ok(at >= 0 && to >= 0, `"${start.trim()}" is in the script`);
  return src.slice(at, to + end.length);
}

// A box that knows its parent and its children, and counts what is asked of it.
const asked = { contains: 0, rects: 0, walks: 0 };
class Box {
  constructor(parent = null) {
    this.parent = parent;
    this.children = [];
    this.isConnected = true;
    this.rect = { top: 0, bottom: 20, height: 20 };
    if (parent) parent.children.push(this);
  }
  contains(other) {
    asked.contains++;
    for (let e = other; e; e = e.parent) if (e === this) return true;
    return false;
  }
  getElementsByTagName() {
    asked.walks++;
    const out = [], walk = (e) => { for (const c of e.children) { out.push(c); walk(c); } };
    walk(this);
    return out;
  }
  getBoundingClientRect() { asked.rects++; return this.rect; }
  getClientRects() { return this.folded ? [] : [this.rect]; }
}
// A tree of `n` boxes under one root, each under a box made before it, picked by `rand`.
function tree(n, rand) {
  const all = [new Box()];
  for (let i = 1; i < n; i++) all.push(new Box(all[Math.floor(rand() * all.length)]));
  return all;
}
function seeded(seed) {
  let s = seed;
  return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
}

const blocksIn = vm.runInNewContext(fn("blocksIn") + "\nblocksIn", {});
const plain = (row, blocks) => [...blocks].filter(([b]) => row.contains(b));
// (What a piece hands back is a list of its own world: its items are compared one by one.)
const same = (got, want) => { assert.equal(got.length, want.length); for (let i = 0; i < want.length; i++) assert.equal(got[i], want[i]); };

test("the blocks in a row are the ones the plain way finds, in the same order", () => {
  const rand = seeded(7);
  for (let round = 0; round < 200; round++) {
    const all = tree(2 + Math.floor(rand() * 60), rand), other = tree(1 + Math.floor(rand() * 10), rand);
    const blocks = new Map();
    // (Some of the tree's boxes in no order, the row itself at times, and some from a tree the row is not in.)
    const picks = [...all, ...other].filter(() => rand() < 0.4).sort(() => rand() - 0.5);
    for (const b of picks) blocks.set(b, [{}]);
    for (const row of all) {
      const got = blocksIn(row, blocks), want = plain(row, blocks);
      same(got.map(([b]) => b), want.map(([b]) => b));
      same(got.map(([, nodes]) => nodes), want.map(([, nodes]) => nodes));
    }
  }
});

test("a small row among many blocks asks none of them whether it lies in the row", () => {
  const page = new Box(), row = new Box(page), blocks = new Map();
  for (let i = 0; i < 3; i++) new Box(row);
  const inside = new Box(row.children[1]);
  for (let i = 0; i < 2000; i++) blocks.set(new Box(page), []);
  asked.contains = 0;
  assert.equal(blocksIn(row, blocks).length, 0);
  const words = ["its words"];
  blocks.set(inside, words);
  const got = blocksIn(row, blocks);
  same(got.map(([b]) => b), [inside]);
  same(got.map(([, nodes]) => nodes), [words]);
  assert.equal(asked.contains, 0);
});

test("a row holding more boxes than there are blocks asks each block once", () => {
  const page = new Box(), row = new Box(page), blocks = new Map();
  for (let i = 0; i < 50; i++) new Box(row);
  blocks.set(row.children[3], []).set(new Box(page), []).set(row, []);
  asked.contains = 0;
  same(blocksIn(row, blocks).map(([b]) => b), [row.children[3], row]);
  assert.equal(asked.contains, 3);
});

test("with no blocks given room yet, a row is not gone through at all", () => {
  const page = new Box(), row = new Box(page);
  for (let i = 0; i < 50; i++) new Box(row);
  asked.contains = asked.walks = 0;
  assert.equal(blocksIn(row, new Map()).length, 0);
  assert.equal(asked.contains + asked.walks, 0);
});

// The start of a look: what was put in place stays where the look does not reach, and the rest is taken back.
const takeBack = between("    if (!ahead) {\n      const lie", "      movers = standing;\n    }\n");
// (`hangs` tells what hangs out of a box on the screen, opened since it was put in place; `right` picks those that need
// not be decided anew; `held` is whether the page holds its <body> fixed; `over` lies on a page gone over for its menu.)
function look(movers, near, hangs = () => null, taken = () => [], { right = () => [], held = false, over = [] } = {}) {
  const undone = [], put = [], open = new Set(), stays = new Set(), asks = [];
  const world = { ahead: false, movers, near, open, stays, kept: [], boxes: new Set(), band: {}, min: 0, max: 466, windowHeight: () => 300, opened: hangs, taken, bodyFixed: () => held, stuckNow: () => [],
    goneBy: over, goesAlong: (el, gone) => gone.includes(el),
    stillRight: (list) => { asks.push(...list.map((m) => m.el)); return right(list); }, putPad: (m) => put.push(m.el), unsetProps: (el, props) => undone.push([el, props]) };
  vm.runInNewContext(takeBack + "\nresult = movers;", world);
  return { standing: world.result, undone, open: [...open], put, kept: world.kept, stays: [...stays], asks };
}

test("what stands past the look's reach stays, the rest is taken back once each, in order", () => {
  const rand = seeded(11), near = (r) => r.bottom > -100 && r.top < 500;
  for (let round = 0; round < 100; round++) {
    const movers = [];
    for (let i = 0; i < 1 + Math.floor(rand() * 80); i++) {
      const el = new Box(), top = Math.floor(rand() * 4000) - 2000, height = rand() < 0.2 ? 200 : 30;
      el.rect = { top, bottom: top + height, height };
      el.isConnected = rand() < 0.9;
      movers.push({ el, props: { padding: "1px" }, row: rand() < 0.5 });
    }
    // (As it was written before: each one searched for among those that stand.)
    const want = movers.filter((m) => m.el.isConnected && ((m.row && m.el.rect.height > 160) || !near(m.el.rect)));
    const back = movers.filter((m) => !want.includes(m));
    asked.rects = 0;
    const { standing, undone } = look(movers, near);
    same(standing, want);
    same(undone.map(([el]) => el), back.map((m) => m.el));
    same(undone.map(([, props]) => props.join()), back.map(() => "padding"));
    assert.equal(asked.rects, movers.filter((m) => m.el.isConnected).length, "each one in the page is measured once");
  }
});

test("what something is open out of stays, with what lies on a line with it, but not what that holds", () => {
  const box = (top, parent) => { const b = new Box(parent); b.rect = { top, bottom: top + 40, height: 40 }; return b; };
  const mover = (el) => ({ el, props: { padding: "1px" }, row: true });
  const header = box(0), list = box(20, header), inList = box(30, list), beside = box(10), below = box(80);
  const movers = [header, inList, beside, below].map(mover), near = () => true, hangs = (el) => (el === header ? list : null);
  const first = look(movers, near, hangs);
  same(first.standing.map((m) => m.el), [header, beside]);
  same(first.open, [header, beside]);
  same(first.undone.map(([el]) => el), [inList, below]);
  // Scrolled off the screen it is as it was last seen; back on it with nothing open any more, it goes as the rest do.
  header.rect = { top: -90, bottom: -50, height: 40 };
  same(look([movers[0]], near, () => null).standing.map((m) => m.el), [header]);
  header.rect = { top: 0, bottom: 40, height: 40 };
  same(look([movers[0]], near, () => null).standing, []);
  // The page has written its style anew: it stands with ours all the same.
  same(look([movers[0]], near, hangs, () => ["padding"]).put, [header]);
});

test("what is still right is neither taken back nor handed on as standing: the look enters it as its own", () => {
  const box = (top) => { const b = new Box(); b.rect = { top, bottom: top + 40, height: 40 }; return b; };
  const movers = [box(0), box(60), box(9000)].map((el) => ({ el, props: { padding: "1px" }, row: true }));
  const near = (r) => r.top < 500, got = look(movers, near, undefined, undefined, { right: (list) => list.filter((m) => m === movers[0]) });
  same(got.asks, [movers[0].el, movers[1].el]);  // (one past the look's reach stands as it is)
  same(got.standing, [movers[2]]);
  same(got.kept, [movers[0]]);
  same(got.stays, [movers[0].el]);
  same(got.undone.map(([el]) => el), [movers[1].el]);
});

test("what the page has folded away or slid off to a side, or holds still under something opened over it, stands as it was", () => {
  const box = (top) => { const b = new Box(); b.rect = { top, bottom: top + 40, height: 40 }; return b; };
  const before = { el: box(0), props: { padding: "1px" }, row: true }, since = { el: box(60), props: { padding: "1px" }, row: true, heldStill: true };
  const got = look([before, since], () => true, undefined, undefined, { held: true });
  same(got.standing, [before]);  // (one put in place while it is held is looked at as any other)
  same(got.undone.map(([el]) => el), [since.el]);
  before.el.folded = true;
  same(look([before], () => true).standing, [before]);
  before.el.folded = false;
  same(look([before], () => true).standing, []);
  same(look([before, since], () => true, undefined, undefined, { over: [before.el] }).standing, [before]);
  Object.assign(before.el.rect, { left: 466, right: 932 });
  same(look([before], () => true).standing, [before]);
});

// A row given room while the page came, taken out of the page before the look that decides it anew.
const hangs = between("  const hanging = (el, r", "    return null;\n  };\n");
const decideAnew = between("    const again = ahead ?", "    const had = new Set(roomed.keys());");
test("a big row the page has taken out is let go of, and the look goes on", () => {
  for (const [count, connected] of [[401, false], [3, false], [401, true]]) {
    const row = { isConnected: connected, contains: () => false };
    row.getBoundingClientRect = () => (connected ? { left: 0, right: 400, top: 0, bottom: 40, width: 400, height: 40 } : { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 });
    row.getElementsByTagName = () => Array.from({ length: count }, () => ({ getBoundingClientRect: row.getBoundingClientRect }));
    // (Out of the page, the root of a box is the topmost box it was taken out with: it has no elementFromPoint.)
    row.getRootNode = () => (connected ? { elementFromPoint: () => null } : row);
    const roomed = new Map([[row, { "padding-right": "84px" }]]), undone = [];
    const world = { ahead: false, anew: new Set([row]), roomed, goneBy: [], goesAlong: () => false, windowHeight: () => 600, anchorNow: () => null, unsetProps: (el) => undone.push(el), unroom: (el) => roomed.delete(el) };
    vm.runInNewContext(hangs + "\nconst opened = (el, r) => hanging(el, r);\n" + decideAnew, world);
    assert.equal(roomed.size, 0);
    assert.equal(undone.length, connected ? 1 : 0);
  }
});

test("what is unfolded gives room to boxes in it only, once each: one around it is for the whole page to say", () => {
  const page = new Box(), answer = new Box(page), text = new Box(answer);
  Object.assign(answer, { nodeType: 1, localName: "p", textContent: "a".repeat(400), hasAttribute: () => false });
  const show = (box, { reading = new Map(), pressed = false, unsurveyed = false } = {}) => {
    const given = [], world = { Node: { ELEMENT_NODE: 1 }, MARK: "data-duowide", SILENT: /^script$/, LONG: 300, unsurveyed, surveyed: { n: 9 }, reading, given, unfoldings: new Set(),
      reads: () => true, goneOver: () => [], readIn: () => null, justPressed: () => pressed, byPressed: () => false, oneMore: () => false, survey: () => [[box, []]], wordsIn: () => true, giveReading: (e) => given.push(e) };
    vm.runInNewContext(fn("cameToRead") + "\ncameToRead([answer], {}, true);", Object.assign(world, { answer }));
    return { given, asks: world.unsurveyed, apart: [...world.unfoldings] };
  };
  same(show(text).given, [text]);
  same(show(answer).given, [answer]);
  same(show(text, { reading: new Map([[text, {}]]) }).given, []);
  same(show(page).given, []);
  assert.equal(show(page).asks, true);
  assert.equal(show(text).asks, false);
  // Unfolded by a tap, it is gone through by itself from then on, and at once even with the page still to be gone through.
  same(show(text).apart, []);
  same(show(text, { pressed: true }).apart, [answer]);
  same(show(text, { unsurveyed: true }).given, []);
  same(show(text, { unsurveyed: true, pressed: true }).given, [text]);
});

// Adjacent equal-size map pieces may share their overlap identity; independently identified photos may not.
test("an overlap on one labelled or linked photo does not authorize an overlap on its neighbour", () => {
  const code = between("  const covers =", ";\n") + "\n" + between("  const ids = new WeakMap()", "  const worse = (before, after) => [...after].some((k) => !before.has(k));");
  const compare = vm.runInNewContext(code + "\n(before, after) => worse(overlaps(before, null, true), overlaps(after, null, true))", {
    Node: { ELEMENT_NODE: 1 }, CONTROL: "a", carouselOf: () => null
  });
  const item = (attrs = {}, action = null) => ({
    nodeType: 1, contains: () => false, getAttribute: (name) => attrs[name] ?? null, closest: () => action
  });
  const rect = (left, right, top = 0, bottom = 120) => ({ left, right, top, bottom, width: right-left, height: bottom-top });
  const label = item();
  const testPair = (a, b) => {
    const photos = [{ node: a, q: rect(0, 200), kind: "photo", picture: true }, { node: b, q: rect(200, 400), kind: "photo", picture: true }];
    return compare([...photos, { node: label, q: rect(28, 148, 40, 60), kind: "text" }], [...photos, { node: label, q: rect(228, 348, 40, 60), kind: "text" }]);
  };
  assert.equal(testPair(item(), item()), false, "unlabelled map tiles remain a single picture");
  assert.equal(testPair(item({alt:"first"}), item({alt:"second"})), true);
  assert.equal(testPair(item(), item({"aria-label":"second"})), true);
  assert.equal(testPair(item({title:"first"}), item()), true);
  assert.equal(testPair(item({"aria-labelledby":"caption"}), item()), true);
  const mapCard = {}, otherCard = {};
  assert.equal(testPair(item({},mapCard), item({},otherCard)), true);
  assert.equal(testPair(item({},mapCard), item({},mapCard)), false, "tiles pressed together remain one picture");
  assert.equal(testPair(item({alt:"Map"}), item({alt:" Map " })), false, "tiles with one name remain one picture");
  assert.equal(testPair(item({alt:"Map"},mapCard), item({alt:"Map"},mapCard)), false);
  assert.equal(testPair(item({alt:"Map"},mapCard), item({alt:"Map"},otherCard)), true);
  assert.equal(testPair(item({alt:"West"},mapCard), item({alt:"East"},mapCard)), true);
  assert.equal(testPair(item({alt:"a\nb",title:"c"}), item({alt:"a",title:"b\nc"})), true, "compare attributes separately");
});
