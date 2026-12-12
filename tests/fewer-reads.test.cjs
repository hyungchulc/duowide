// A look tries room in a row and reads the row before and after: what it holds (marks), which of those lie on one
// another (overlaps), which words broke onto more lines (broken). These check that reading the page less often there
// gives what reading it every time gave, on a made-up page that counts what is asked of it. No layout runs here: a
// box lies where the test put it. Run with: node --test tests/*.test.cjs
//
// To compare all of it with the script as it was before a change, name that script:
//   git show v2.0.19:DuoWide.user.js > /tmp/before.user.js
//   DUOWIDE_BEFORE=/tmp/before.user.js node --test tests/fewer-reads.test.cjs
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const script = readFileSync(join(__dirname, "../DuoWide.user.js"), "utf8");

// The pieces of a script that read a row, as one program.
function pieces(src) {
  const fn = (name) => {
    const at = src.indexOf(`\n  function ${name}(`), end = src.indexOf("\n  }\n", at);
    assert.ok(at >= 0 && end >= 0, `function ${name} is in the script`);
    return src.slice(at + 1, end + 4);
  };
  const between = (start, end) => {
    const at = src.indexOf(start), to = src.indexOf(end, at);
    assert.ok(at >= 0 && to >= 0, `"${start.trim()}" is in the script`);
    return src.slice(at, to + end.length);
  };
  return [
    between("  const up = ", ";\n"), between("  const painted = ", ";\n"), between("  const PRESSED = ", ";\n"), between("  const CONTROL = ", ";\n"),
    fn("carouselOf"), fn("marks"), between("  const covers = ", ";\n"), between("  const crowds = ", "\n  };\n"),
    between("  const ids = new WeakMap();", "return i; };\n"), fn("overlaps"), between("  const worse = ", ";\n"), fn("lineCounts"),
    between("  const broken = ", "\n  };\n"), between("  const shrunk = ", "\n  };\n"), between("  const gone = ", "\n  };\n"),
  ].join("\n");
}

// A page that knows what holds what and where each box was put, and counts what is asked of it.
const kinds = ["contains", "closest", "matches", "style", "box", "lines", "visible"];
const none = () => Object.fromEntries(kinds.map((k) => [k, 0]));
let asked = none();
class Rect {
  constructor(x, y, w, h) { Object.assign(this, { x, y, width: w, height: h, left: x, top: y, right: x + w, bottom: y + h }); }
}
const plainStyle = { display: "block", overflowX: "visible", overflowY: "visible", position: "static", textOverflow: "clip", borderLeftWidth: "0px",
  borderRightWidth: "0px", paddingLeft: "0px", paddingRight: "0px", backgroundImage: "none", maskImage: "none", backgroundColor: "rgba(0, 0, 0, 0)",
  transform: "none", translate: "none" };
let made = 0;
class El {
  constructor(parent, localName, at, o = {}) {
    Object.assign(this, { nodeType: 1, n: ++made, localName, parentElement: parent, childNodes: [], rect: new Rect(...at), control: !!o.control,
      displayed: o.displayed !== false, seen: o.seen !== false, cs: { ...plainStyle, ...o.cs }, shadowRoot: null, ownerSVGElement: null, scrollLeft: 0 });
    this.scrollWidth = o.scrollWidth || at[2];
    this.clientWidth = at[2];
    if (parent) parent.childNodes.push(this);
  }
  get parentNode() { return this.parentElement; }
  get firstElementChild() { return this.childNodes.find((c) => c.nodeType === 1) || null; }
  get textContent() { return this.childNodes.map((c) => (c.nodeType === 1 ? c.textContent : c.data)).join(""); }
  contains(other) {
    asked.contains++;
    for (let e = other; e; e = e.parentElement) if (e === this) return true;
    return false;
  }
  matches() { asked.matches++; return this.control; }  // (all that is asked here: whether it is a control)
  closest() {
    asked.closest++;
    for (let e = this; e; e = e.parentElement) if (e.control) return e;
    return null;
  }
  getBoundingClientRect() { asked.box++; return this.rect; }
  getClientRects() { asked.box++; return [this.rect]; }
  checkVisibility(o) { asked.visible++; return this.displayed && (!o || this.seen); }
}
class Words {
  constructor(parent, data, lines) {
    Object.assign(this, { nodeType: 3, n: ++made, data, parentElement: parent, rects: lines.map((q) => new Rect(...q)) });
    parent.childNodes.push(this);
  }
  contains(other) { asked.contains++; return other === this; }
}
// Through what a box holds in the page's order, as the browser's own walker goes: one turned away, with all it holds.
function walker(root, show, filter) {
  const after = (n, past) => {
    if (!past && n.childNodes && n.childNodes.length) return n.childNodes[0];
    for (let e = n; e && e !== root; e = e.parentElement) {
      const all = e.parentElement.childNodes, i = all.indexOf(e);
      if (i + 1 < all.length) return all[i + 1];
    }
    return null;
  };
  let at = root;
  return {
    nextNode() {
      for (let n = after(at, false); n;) {
        const verdict = !(show & (n.nodeType === 1 ? 1 : 4)) ? 3 : filter ? filter.acceptNode(n) : 1;
        if (verdict === 1) return (at = n);
        n = after(n, verdict === 2);
      }
      return null;
    },
  };
}
function world(src, page, more = "") {
  const document = {
    body: page.body, documentElement: page.html,
    createRange: () => ({ selectNodeContents(t) { this.of = t; }, getClientRects() { asked.lines++; return this.of.rects; } }),
    createTreeWalker: walker,
  };
  return vm.runInNewContext(pieces(src) + `\n({ marks, overlaps, worse, broken, shrunk, gone${more} })`, {
    document, DOMRect: Rect, innerWidth: 466, windowHeight: () => 700, strip: { full: 466, gap: 62, side: "right" },
    Node: { ELEMENT_NODE: 1, TEXT_NODE: 3 }, NodeFilter: { SHOW_ELEMENT: 1, SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2, FILTER_SKIP: 3 },
    getComputedStyle: (el) => { asked.style++; return el.cs; },
  });
}
function seeded(seed) {
  let s = seed;
  return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
}
const blank = () => { const html = new El(null, "html", [0, 0, 466, 4000]); return { html, body: new El(html, "body", [0, 0, 466, 4000]) }; };

// What a list of marks says, in a form two readings can be compared by.
const told = (list) => list && [...list].map((m) => [m.node.n, m.kind, !!m.picture, m.q.left, m.q.top, m.q.width, m.q.height].join(" "));
const alike = (got, want, what) => assert.deepEqual(got && [...got], want && [...want], what);

// A row as a list of comments has them: a picture, a name, lines of words with links in them, the time, and buttons
// with words or an icon, the last of them where the strip would lie.
function comment(body, top) {
  const row = new El(body, "li", [0, top, 466, 96]), texts = [];
  new El(row, "img", [8, top + 8, 40, 40]);
  const head = new El(row, "div", [56, top + 6, 400, 20]);
  const name = new El(head, "a", [56, top + 6, 80, 20], { control: true, cs: { display: "inline" } });
  texts.push(new Words(name, "someone", [[56, top + 8, 60, 16]]));
  texts.push(new Words(new El(head, "span", [140, top + 6, 60, 20], { cs: { display: "inline" } }), "2 hours ago", [[140, top + 8, 58, 16]]));
  const words = new El(row, "p", [56, top + 28, 400, 40]);
  texts.push(new Words(words, "words of a comment that run on to ", [[56, top + 28, 380, 18]]));
  const link = new El(words, "a", [56, top + 46, 90, 18], { control: true, cs: { display: "inline" } });
  texts.push(new Words(link, "a link", [[56, top + 46, 40, 18]]));
  texts.push(new Words(words, " and past it", [[96, top + 46, 70, 18]]));
  const bar = new El(row, "div", [56, top + 70, 400, 24], { cs: { display: "flex" } });
  const buttons = ["reply", "like", "share"].map((label, i) => {
    const b = new El(bar, "button", [56 + i * 70, top + 70, 64, 24], { control: true });
    new El(b, "svg", [58 + i * 70, top + 74, 16, 16]);
    texts.push(new Words(new El(b, "span", [76 + i * 70, top + 72, 40, 20], { cs: { display: "inline" } }), label, [[76 + i * 70, top + 74, 36, 16]]));
    return b;
  });
  const more = new El(bar, "button", [420, top + 70, 32, 24], { control: true });
  new El(more, "svg", [428, top + 74, 16, 16]);
  return { row, texts, buttons, more, words, link, head };
}

// The pairs as they were counted before: the page asked about every pair first, then their boxes looked at.
const plainOverlaps = `(function (list, part, whole) {
  const out = new Set(), cars = new Map(), ctl = new Map();
  const pressed = (t) => { let c = ctl.get(t); if (c === undefined) ctl.set(t, (c = !!(t.parentElement && t.parentElement.closest(CONTROL)))); return c; };
  const carOf = (n) => { const el = n.nodeType === Node.ELEMENT_NODE ? n : n.parentElement; let c = cars.get(el); if (c === undefined) cars.set(el, (c = el ? carouselOf(el) : null)); return c; };
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      if (a.node.contains(b.node) || b.node.contains(a.node) || (part && part.contains(a.node) === part.contains(b.node))) continue;
      if ((a.kind === "tap") !== (b.kind === "tap")) {
        const w = a.kind === "tap" ? b : a;
        if (w.kind !== "text" || !pressed(w.node)) continue;
      } else if (a.kind === "tap" && !crowds(a.q, b.q)) continue;
      if ((a.kind === "photo" && b.kind !== "text") || (b.kind === "photo" && a.kind !== "text")) continue;
      if (!covers(a.q, b.q) || (whole && carOf(a.node) !== carOf(b.node))) continue;
      out.add(Math.min(idOf(a.node), idOf(b.node)) + ":" + Math.max(idOf(a.node), idOf(b.node)));
    }
  }
  return out;
})`;

// A page of boxes put anywhere, some in others, with all that marks tells apart among them. `shuffle` moves some
// and re-wraps some words, as room in a row would.
function anyPage(rand, n) {
  const page = blank(), all = [new El(page.body, "div", [0, 0, 466, 400])], texts = [];
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const at = (w = 8 + rand() * 220, h = 8 + rand() * 90) => [Math.floor(rand() * 420), Math.floor(rand() * 380), Math.floor(w), Math.floor(h)];
  for (let i = 1; i < n; i++) {
    const name = pick(["div", "div", "span", "a", "button", "img", "svg", "li", "p", "x-card", "i"]), inline = /^(span|a|i)$/.test(name) && rand() < 0.7;
    const cs = { display: inline ? pick(["inline", "inline", "contents"]) : pick(["block", "flex", "inline-block"]) };
    if (rand() < 0.12) { cs.overflowX = "hidden"; cs.overflowY = "hidden"; cs.borderLeftWidth = "1px"; cs.paddingLeft = "6px"; cs.paddingRight = "4px"; if (rand() < 0.5) cs.textOverflow = "ellipsis"; }
    if (rand() < 0.04) cs.position = "fixed";
    if (rand() < 0.08) cs.backgroundImage = "url(a.png)";
    if (rand() < 0.05) { cs.maskImage = "url(m.svg)"; if (rand() < 0.7) cs.backgroundColor = "rgb(0, 0, 0)"; }
    if (rand() < 0.04) cs.translate = "10px";
    const box = at(), parent = pick(all.filter((e) => !/^(img|svg)$/.test(e.localName)));
    const el = new El(parent, name, box, { control: /^(a|button)$/.test(name) || rand() < 0.1, displayed: rand() > 0.04, seen: rand() > 0.05, cs,
      scrollWidth: rand() < 0.1 ? box[2] * (1 + rand() * 2) : 0 });
    if (rand() < 0.03) el.shadowRoot = {};
    if (rand() < 0.1) el.scrollLeft = 5;
    all.push(el);
    if (!/^(img|svg)$/.test(name) && rand() < 0.55) {
      for (let k = rand() < 0.3 ? 2 : 1; k > 0; k--) {
        const lines = [], count = Math.floor(rand() * 4), [x, y] = box;
        for (let l = 0; l < count; l++) lines.push([x + Math.floor(rand() * 20) - 6, y + l * 18 + Math.floor(rand() * 6) - 3, Math.floor(rand() * 200), rand() < 0.1 ? 2 : 16]);
        texts.push(new Words(el, rand() < 0.1 ? "  \n " : "words " + i, lines));
      }
    }
  }
  const shuffle = () => {
    for (const el of all) {
      if (rand() < 0.3) el.rect = new Rect(el.rect.left + Math.floor(rand() * 60) - 30, el.rect.top + Math.floor(rand() * 20) - 10, Math.max(1, el.rect.width - Math.floor(rand() * 30)), el.rect.height);
      if (rand() < 0.03) el.displayed = !el.displayed;
    }
    for (const t of texts) {
      if (rand() < 0.3) t.rects = t.rects.map((q) => new Rect(q.left + Math.floor(rand() * 40) - 20, q.top, q.width, q.height));
      if (rand() < 0.15 && t.rects.length) t.rects.push(new Rect(t.rects[0].left, t.rects[t.rects.length - 1].top + 18, 30, 16));
      if (rand() < 0.05) t.rects = t.rects.slice(1);
    }
  };
  return { page, all, shuffle };
}

test("the pairs that lie on one another are the ones the plain way finds", () => {
  const rand = seeded(11);
  let pairs = 0;
  for (let round = 0; round < 150; round++) {
    const { page, all, shuffle } = anyPage(rand, 4 + Math.floor(rand() * 70)), w = world(script, page, `, plain: ${plainOverlaps}`);
    for (let turn = 0; turn < 2; turn++) {
      const list = w.marks(all[0], 0, 400);
      assert.ok(list, "the row is read");
      const one = all[Math.floor(rand() * all.length)], two = all[Math.floor(rand() * all.length)];
      const unit = { contains: (n) => one.contains(n) || two.contains(n) };  // (things that slide together, see scanMovers)
      for (const [part, whole] of [[null, true], [null, false], [one, false], [unit, false], [one, true]]) {
        const want = w.plain(list, part, whole);
        alike(w.overlaps(list, part, whole), want, "the same pairs");
        pairs += want.size;
      }
      shuffle();
    }
  }
  assert.ok(pairs > 1000, "and there were pairs to find");
});

test("things that lie apart are told apart by their boxes: the page is asked nothing", () => {
  const page = blank(), row = new El(page.body, "ul", [0, 0, 466, 2000]), w = world(script, page, `, plain: ${plainOverlaps}`);
  for (let i = 0; i < 20; i++) comment(row, i * 100);
  const list = w.marks(row, 0, 2000);
  assert.equal(list.length, 20 * 20, "eight texts, six places to press and six pictures a comment");
  asked = none();
  const before = w.plain(list, null, true), plainly = asked;
  asked = none();
  alike(w.overlaps(list, null, true), before);
  assert.equal(before.size, 0, "nothing lies on anything in these");
  assert.ok(plainly.contains > 2 * (list.length * (list.length - 1)) / 2 * 0.9, `the plain way asks about every pair (${plainly.contains})`);
  // (Only what lies in a button's own box, its icon and words, is asked about: none of the eighty thousand other pairs.)
  assert.ok(asked.contains <= 20 * 20, `${asked.contains} asked now`);
});

test("a row's marks are what they were, each text read once", () => {
  const page = blank(), row = new El(page.body, "ul", [0, 0, 466, 400]), c = comment(row, 0), w = world(script, page);
  asked = none();
  const list = w.marks(c.row, 0, 96);
  // (A control with words is where it is pressed, and its words; one without them is its icon as well.)
  const kindsOf = (node) => told(list).filter((m) => m.startsWith(node.n + " ")).map((m) => m.split(" ")[1]);
  assert.deepEqual(kindsOf(c.buttons[0]), ["tap"]);
  assert.deepEqual(kindsOf(c.more), ["tap", "icon"]);
  assert.deepEqual(kindsOf(c.link), ["tap"]);
  for (const t of c.texts) assert.deepEqual(kindsOf(t), ["text"]);
  assert.equal(list.length, 20);
  assert.equal(asked.lines, c.texts.length, "each text is read once, a control's words too");
  // The name and the time run in one box, the comment's words and its link in another, each button's label in its own:
  // each of those five is measured once, not once for each text in it and again for a control's words. (The rest: each
  // of the row's eighteen boxes as the walker passes it, eleven controls and pictures, and sixteen asked whether they show.)
  assert.equal(asked.box, 18 + 11 + 16 + 5, "boxes measured");
});

test("words cut off by their box are cut where they were, whichever text of the box comes first", () => {
  const page = blank(), row = new El(page.body, "div", [0, 0, 466, 40]), w = world(script, page);
  const title = new El(row, "h3", [10, 0, 200, 20], { cs: { overflowX: "hidden", overflowY: "hidden", textOverflow: "ellipsis", borderLeftWidth: "2px", paddingLeft: "8px", paddingRight: "8px" } });
  const first = new Words(new El(title, "b", [10, 0, 120, 20], { cs: { display: "inline" } }), "a long", [[4, 2, 126, 16]]);
  const second = new Words(title, " title", [[130, 2, 120, 16]]);
  const hidden = new Words(new El(title, "span", [260, 0, 40, 20], { cs: { display: "inline" } }), "more", [[260, 2, 40, 16]]);
  const list = told(w.marks(row, 0, 40));
  assert.deepEqual(list, [`${first.n} text false 20 2 110 16`, `${second.n} text false 130 2 72 16`]);
  assert.ok(!list.some((m) => m.startsWith(hidden.n + " ")), "what lies past the cut is not seen");
});

test("words broken onto more lines are told as before, their box found once", () => {
  const page = blank(), row = new El(page.body, "div", [0, 0, 466, 200]), w = world(script, page);
  const label = new El(row, "div", [0, 0, 120, 20]), text = new Words(new El(label, "span", [0, 0, 60, 20], { cs: { display: "inline" } }), "label", [[0, 2, 40, 16]]);
  const para = new El(row, "p", [0, 30, 300, 60]), words = new Words(para, "words read from line to line", [[0, 30, 300, 16], [0, 48, 300, 16], [0, 66, 120, 16]]);
  const seen = w.marks(row, 0, 200);
  words.rects = [...words.rects, new Rect(0, 84, 80, 16)];
  assert.equal(w.broken(seen, w.marks(row, 0, 200)), false, "a paragraph takes another line");
  text.rects = [new Rect(0, 2, 20, 16), new Rect(0, 20, 20, 16)];
  const now = w.marks(row, 0, 200);
  asked = none();
  assert.equal(w.broken(seen, now), true, "a label breaks in two");
  assert.equal(asked.style, 3, "the label's span and box, and the paragraph: once each, not once a line");
});

// The pieces of trying to slide a group over, cut from where they stand in a look.
const cut = (start, end) => {
  const at = script.indexOf(start), to = script.indexOf(end, at);
  assert.ok(at >= 0 && to >= 0, `"${start.trim()}" is in the script`);
  return script.slice(at, to + end.length);
};

test("what a group would lie on, and whether it is laid over words, come out as the plain way tells them", () => {
  const liesOn = cut("    const liesOn = (els, list) => {", "\n    };\n"), laid = cut("        const owned = new Map(), holds = ", "holds(i.node)));\n");
  const rand = seeded(23);
  let lain = 0, over = 0;
  for (let round = 0; round < 150; round++) {
    const { page, all, shuffle } = anyPage(rand, 6 + Math.floor(rand() * 60));
    const w = world(script, page, `, liesOn: (function () { ${liesOn} return liesOn; })(), laid: function (g, seen) { ${laid} return laid; }`);
    shuffle();
    const seen = w.marks(all[0], 0, 400), g = all[1 + Math.floor(rand() * (all.length - 1))], other = all[1 + Math.floor(rand() * (all.length - 1))];
    const plainOn = (els, list) => [...list].filter((m) => m.kind === "tap" && !els.some((e) => e.contains(m.node) || m.node.contains(e)) &&
      els.some((e) => [...e.getClientRects()].some((q) => Math.max(0, Math.min(q.right, m.q.right) - Math.max(q.left, m.q.left)) *
        Math.max(0, Math.min(q.bottom, m.q.bottom) - Math.max(q.top, m.q.top)) > 0.25 * m.q.width * m.q.height)));
    const covers = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > Math.min(a.height, b.height) * 0.4;
    const plainLaid = [...seen].some((m) => m.kind === "text" && !g.contains(m.node) && [...seen].some((i) => g.contains(i.node) && i.kind !== "tap" && covers(i.q, m.q)));
    for (const els of [[g], [g, other]]) {
      const want = plainOn(els, seen);
      asked = none();
      const got = w.liesOn(els, seen);
      assert.deepEqual(told(got), told(want));
      assert.ok(asked.box <= els.length, "where each of them lies is read once");
      lain += want.length;
    }
    assert.equal(w.laid(g, seen), plainLaid);
    over += plainLaid ? 1 : 0;
  }
  assert.ok(lain > 30 && over > 10 && over < 140, `met both ways (${lain}, ${over})`);
});

test("the pairs a slide adds are counted anew when the row is read again or a button comes along, and only then", () => {
  const fresh = cut("        let was = null, is = null;\n", "          return worse(was.pairs, is.pairs);\n        };\n");
  const rand = seeded(29);
  let news = 0;
  for (let round = 0; round < 120; round++) {
    const { page, all, shuffle } = anyPage(rand, 8 + Math.floor(rand() * 60));
    const w = world(script, page, `, trial: function (seen, g) {
      let now = null;
      const along = [], unit = { contains: (n) => g.contains(n) || along.some((a) => a.el.contains(n)) };
      ${fresh}
      return { fresh, unit, along, read: (list) => { now = list; } };
    }, plain: ${plainOverlaps}`);
    const row = all[0], pick = () => all[1 + Math.floor(rand() * (all.length - 1))];
    const seen = w.marks(row, 0, 400), t = w.trial(seen, pick());
    let now = null;
    for (let step = 0; step < 6; step++) {
      // As a look goes: the row read again after something slid, or another button taken along, or only asked again.
      const kind = step === 0 ? "read" : ["read", "along", "again"][Math.floor(rand() * 3)];
      if (kind === "read") { shuffle(); t.read((now = w.marks(row, 0, 400))); }
      if (kind === "along") t.along.push({ el: pick() });
      asked = none();
      const got = t.fresh(), spent = asked.contains + asked.closest;
      if (kind === "again") assert.equal(spent, 0, "asked again with nothing new, the page is asked nothing");
      assert.equal(got, w.worse(w.plain(seen, t.unit), w.plain(now, t.unit)), `round ${round}, step ${step}: ${kind}`);
      news += got ? 1 : 0;
    }
  }
  assert.ok(news > 20, "and some slides added pairs");
});

// All of it against the script as it was, when one is named: the same marks, pairs and verdicts at every step of
// trying room in a row, on pages of boxes put anywhere and on a list of comments; and how much less the page is asked.
test("everything a try reads comes out as the script before gave it", { skip: !process.env.DUOWIDE_BEFORE && "no script to compare with (see the top of this file)" }, () => {
  const before = readFileSync(process.env.DUOWIDE_BEFORE, "utf8"), rand = seeded(3), sums = { before: none(), now: none() };
  const came = { read: 0, unread: 0, pairs: 0, worse: [0, 0], broken: [0, 0], shrunk: [0, 0], gone: [0, 0] };  // what the tries came to, to see that each way was met
  const tryRoom = (w, sum, row, top, bottom, change, cap = 800) => {
    asked = none();
    const seen = w.marks(row, top, bottom, cap), said = [told(seen)];
    const spent = asked;
    change();
    asked = none();
    const now = w.marks(row, top, bottom, cap);
    said.push(told(now));
    if (seen && now) {
      const were = w.overlaps(seen, null, true), are = w.overlaps(now, null, true);
      said.push([...were], [...are], w.worse(were, are), w.broken(seen, now), w.shrunk(seen, now), w.gone(seen, now));
    }
    for (const k of kinds) sum[k] += spent[k] + asked[k];
    return said;
  };
  for (let round = 0; round < 300; round++) {
    const size = 4 + Math.floor(rand() * 110);
    const a = anyPage(seeded(5000 + round), size), b = anyPage(seeded(5000 + round), size);  // the same page twice: each changes as it is tried
    const cap = round % 9 === 8 ? 40 : 800;  // (some rows hold more than a look reads)
    const was = tryRoom(world(before, a.page), sums.before, a.all[0], 0, 400, a.shuffle, cap);
    const is = tryRoom(world(script, b.page), sums.now, b.all[0], 0, 400, b.shuffle, cap);
    // (Marks are told by the order their boxes were made in, which is the same on both pages.)
    const base = (said, first) => JSON.parse(JSON.stringify(said).replace(/"(\d+) /g, (m, n) => `"${n - first} `));
    assert.deepEqual(base(is.slice(0, 2), b.page.html.n), base(was.slice(0, 2), a.page.html.n), `marks, round ${round}`);
    assert.deepEqual(is.slice(4), was.slice(4), `verdicts, round ${round}`);
    if (is.length < 3) { came.unread++; continue; }
    assert.equal(is[2].length, was[2].length, `pairs seen, round ${round}`);
    assert.equal(is[3].length, was[3].length, `pairs now, round ${round}`);
    came.read++;
    came.pairs += is[2].length + is[3].length;
    ["worse", "broken", "shrunk", "gone"].forEach((k, i) => came[k][is[4 + i] ? 1 : 0]++);
  }
  console.log("what the tries on pages of boxes put anywhere came to:", JSON.stringify(came));
  for (const k of ["worse", "broken", "shrunk", "gone"]) assert.ok(came[k][0] > 10 && came[k][1] > 10, `${k} came out both ways`);
  assert.ok(came.pairs > 1000 && came.unread > 0, "there were pairs, and rows too long to read");
  const anywhere = JSON.parse(JSON.stringify(sums));
  for (const k of kinds) sums.before[k] = sums.now[k] = 0;
  for (const [src, sum] of [[before, sums.before], [script, sums.now]]) {
    const page = blank(), list = new El(page.body, "ul", [0, 0, 466, 52000]), w = world(src, page), said = [];
    const rows = [];
    for (let i = 0; i < 520; i++) rows.push(comment(list, i * 100));
    for (const c of rows) {
      const top = c.row.rect.top;
      said.push(tryRoom(w, sum, c.row, top, top + 96, () => { c.more.rect = new Rect(372, top + 70, 32, 24); c.more.childNodes[0].rect = new Rect(380, top + 74, 16, 16); }).slice(4));
    }
    sum.said = JSON.stringify(said);
  }
  assert.equal(sums.now.said, sums.before.said, "the same verdicts on every comment");
  delete sums.before.said;
  delete sums.now.said;
  const total = (c) => kinds.reduce((n, k) => n + c[k], 0);
  console.log("pages of boxes put anywhere, asked before:", JSON.stringify(anywhere.before), total(anywhere.before), "now:", JSON.stringify(anywhere.now), total(anywhere.now));
  console.log("520 comments, asked before:", JSON.stringify(sums.before), total(sums.before), "now:", JSON.stringify(sums.now), total(sums.now));
  for (const k of kinds) assert.ok(sums.now[k] <= sums.before[k] && anywhere.now[k] <= anywhere.before[k], `never more of ${k}`);
});
