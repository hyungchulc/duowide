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
const takeBack = between("    if (!ahead) {\n      const stands", "      movers = standing;\n    }\n");
function look(movers, near) {
  const undone = [];
  const world = { ahead: false, movers, near, unsetProps: (el, props) => undone.push([el, props]) };
  vm.runInNewContext(takeBack + "\nresult = movers;", world);
  return { standing: world.result, undone };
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
