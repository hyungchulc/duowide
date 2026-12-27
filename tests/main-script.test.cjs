// Pieces of DuoWide.user.js, cut out of its text and run alone. The script itself needs Safari and the phone: what is
// checked here is only what a piece does with the values it is handed, on a style that reads back the way a page's
// inline style does. Run with: node --test tests/*.test.cjs
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const src = readFileSync(join(__dirname, "../DuoWide.user.js"), "utf8");

// A function of the script's, by name, and a statement of its, by how it starts (both at the script's own indent).
function fn(name) {
  const at = src.indexOf(`\n  function ${name}(`), end = src.indexOf("\n  }\n", at);
  assert.ok(at >= 0 && end >= 0, `function ${name} is in the script`);
  return src.slice(at + 1, end + 4);
}
function statement(start) {
  const at = src.indexOf(`\n  ${start}`), end = src.indexOf(";\n", at);
  assert.ok(at >= 0 && end >= 0, `"${start}" is in the script`);
  return src.slice(at + 1, end + 1);
}

// An element's inline style. Its transition reads as one only where all of its parts are set with one priority, and
// is written and removed as all of them, as in a browser.
const PARTS = ["transition-property", "transition-duration", "transition-timing-function", "transition-delay", "transition-behavior"];
class Style {
  constructor(set = {}) {
    this.set = new Map();
    for (const [name, value] of Object.entries(set)) this.setProperty(name, value);
  }
  getPropertyValue(name) {
    if (name !== "transition") return this.set.get(name)?.[0] ?? "";
    if (!PARTS.every((p) => this.set.has(p)) || new Set(PARTS.map((p) => this.set.get(p)[1])).size > 1) return "";
    return PARTS.map((p) => this.set.get(p)[0]).join(" ");
  }
  getPropertyPriority(name) {
    if (name === "transition") return this.getPropertyValue(name) ? this.set.get(PARTS[0])[1] : "";
    return this.set.get(name)?.[1] ?? "";
  }
  setProperty(name, value, priority = "") {
    if (name !== "transition") { this.set.set(name, [value, priority]); return; }
    const parts = value === "none" ? ["none", "0s", "ease", "0s", "normal"] : value.split(" ");  // (all five, as these tests write them)
    PARTS.forEach((p, i) => this.set.set(p, [parts[i], priority]));
  }
  removeProperty(name) { for (const p of name === "transition" ? PARTS : [name]) this.set.delete(p); }
  [Symbol.iterator]() { return this.set.keys(); }
  get text() { return [...this.set].map(([name, [value, priority]]) => `${name}: ${value}${priority ? " !" + priority : ""}`).join("; "); }
}

test("a rule's declarations are read past a string that ends in a backslash", () => {
  const declarations = vm.runInNewContext(`${fn("declarations")}\ndeclarations`);
  const read = (css) => JSON.parse(JSON.stringify(declarations(css)));
  assert.deepEqual(read('content: "\\\\"; width: 100vw; height: 10px'), [["content", '"\\\\"', ""], ["width", "100vw", ""], ["height", "10px", ""]]);
  assert.deepEqual(read("content: '\\\\'; margin-left: calc(100vw - 20px) !important"), [["content", "'\\\\'", ""], ["margin-left", "calc(100vw - 20px)", "important"]]);
  // As before: a quote after a backslash stays in its string, and a semicolon in a string or an address ends nothing.
  assert.deepEqual(read('content: "a\\"b;c"; width: 50vw'), [["content", '"a\\"b;c"', ""], ["width", "50vw", ""]]);
  assert.deepEqual(read('background: url("a;b.png"); width: 100vw'), [["background", 'url("a;b.png")', ""], ["width", "100vw", ""]]);
  assert.deepEqual(read('content: "\\f101"; left: 3vw;'), [["content", '"\\f101"', ""], ["left", "3vw", ""]]);
});

// What the script keeps of a bar it fits, and takes back: setProp, taken, unsetProps and wiped as they are in the
// script, with a look that fits a bar the way clearBar opens and the taking back that unfix does. Looks are a frame
// apart unless `wait` says otherwise.
function barKeeper() {
  return vm.runInNewContext(`
    const fixed = new Map(), held = new Map(), freeze = () => {}, writing = null, touching = false;
    let journal = null, now = 0;
    const performance = { now: () => now };
    ${statement("const SIDES =")}
    ${fn("setProp")}
    ${statement("const styleOf =")}
    ${fn("taken")}
    ${statement("const SET_WHOLE =")}
    ${fn("unsetProps")}
    ${statement("const BAR_PROPS =")}
    ${statement("const wipes =")}
    ${statement("const endedAt =")}
    ${fn("theirStyle")}
    ${fn("wiped")}
    ({
      setProp,
      wiped,
      unsetProps,
      wait(ms) { now += ms; },
      ended(box) { if (!endedAt.has(box)) endedAt.set(box, now); },
      look(box, shadow) {
        now += 16;
        if (wiped(box)) return "left alone";
        if (!endedAt.has(box)) endedAt.set(box, now);
        unsetProps(box, BAR_PROPS);
        setProp(box, "width", "382px");
        setProp(box, "min-width", "0px");
        setProp(box, "box-shadow", shadow);
        return "fitted";
      },
      letGo() { for (const [el, saved] of fixed) unsetProps(el, Object.keys(saved)); fixed.clear(); },
    });
  `, { getComputedStyle: () => ({ getPropertyValue: () => "" }) });
}

test("a bar the page wrote one style on gets all of ours taken back", () => {
  const keeper = barKeeper(), bar = { style: new Style({ top: "0px" }) };
  assert.equal(keeper.look(bar, "84px 0 0 0 white"), "fitted");
  bar.style.setProperty("box-shadow", "0 2px 4px gray");  // the page's own shadow, as it scrolls
  assert.equal(keeper.look(bar, "84px 0 0 0 white, 0 2px 4px gray"), "fitted");
  keeper.letGo();
  assert.equal(bar.style.text, "top: 0px; box-shadow: 0 2px 4px gray");
});

test("a style the page wrote over ours is left as the page wrote it, with no look between", () => {
  const keeper = barKeeper(), bar = { style: new Style({ "box-shadow": "0 1px 0 silver" }) };
  keeper.look(bar, "84px 0 0 0 white, 0 1px 0 silver");
  bar.style.setProperty("box-shadow", "0 2px 4px gray");
  keeper.letGo();  // (the phone unfolded before the next look)
  assert.equal(bar.style.text, "box-shadow: 0 2px 4px gray");
});

test("a style of ours the page left alone goes back to what the page had there", () => {
  const keeper = barKeeper(), bar = { style: new Style({ "box-shadow": "0 1px 0 silver", width: "100%" }) };
  keeper.look(bar, "84px 0 0 0 white, 0 1px 0 silver");
  keeper.letGo();
  assert.equal(bar.style.text, "box-shadow: 0 1px 0 silver; width: 100%");
});

test("a bar that carries a style of ours without the mark stays fitted, and gets it all taken back", () => {
  const keeper = barKeeper(), bar = { style: new Style() };
  keeper.setProp(bar, "padding-right", "100px", "");
  for (let i = 0; i < 4; i++) assert.equal(keeper.look(bar, "84px 0 0 0 white"), "fitted");
  keeper.letGo();
  assert.equal(bar.style.text, "");
});

test("a page that writes a fitted bar's width over twice is left at that width", () => {
  const keeper = barKeeper(), bar = { style: new Style() };
  const pass = () => {
    if (keeper.wiped(bar)) return "left alone";
    keeper.ended(bar);
    keeper.unsetProps(bar, ["width", "min-width", "box-shadow"]);
    keeper.setProp(bar, "width", "382px");
    keeper.setProp(bar, "min-width", "0px");
    return "fitted";
  };
  assert.equal(pass(), "fitted");
  bar.style.setProperty("width", "500px", "important");
  assert.equal(pass(), "fitted");
  bar.style.setProperty("width", "500px", "important");
  assert.equal(pass(), "left alone");
  assert.equal(bar.style.getPropertyValue("width"), "500px");
  // Taking the fit back first drops the saved width the overwrite count reads, and the bar is fitted again.
  const lost = { style: new Style() };
  keeper.setProp(lost, "width", "382px");
  lost.style.setProperty("width", "500px", "important");
  keeper.unsetProps(lost, ["width"]);
  assert.equal(keeper.wiped(lost), false);
});

test("a bar whose whole style the page writes anew twice is left alone, with the page's style", () => {
  const keeper = barKeeper(), bar = { style: new Style() }, looks = [keeper.look(bar, "84px 0 0 0 white")];
  for (let i = 0; i < 3; i++) {
    bar.style = new Style({ top: "0px", width: "100%" });
    looks.push(keeper.look(bar, "84px 0 0 0 white"));
  }
  assert.deepEqual(looks, ["fitted", "fitted", "left alone", "left alone"]);
  keeper.letGo();
  assert.equal(bar.style.text, "top: 0px; width: 100%");
});

test("a bar left alone is fitted again once the page gives it another style", () => {
  const keeper = barKeeper(), bar = { style: new Style() };
  for (let i = 0; i < 3; i++) { keeper.look(bar, "84px 0 0 0 white"); bar.style = new Style({ top: "0px", width: "100%" }); }
  assert.equal(keeper.look(bar, "84px 0 0 0 white"), "left alone");
  bar.style = new Style({ top: "0px", width: "100%", height: "300px" });
  assert.equal(keeper.look(bar, "84px 0 0 0 white"), "fitted");
});

test("a bar whose whole style the page writes anew each time it opens it, or a finger moves it, stays fitted", () => {
  const opened = barKeeper(), menu = { style: new Style() };
  for (let i = 0; i < 5; i++) {
    menu.style = new Style({ top: "0px", width: "100%" });
    assert.equal(opened.look(menu, "84px 0 0 0 white"), "fitted");
    opened.wait(700);
    assert.equal(opened.look(menu, "84px 0 0 0 white"), "fitted");  // (a look meanwhile, nothing written since)
  }
  const dragged = barKeeper(), sheet = { style: new Style() };
  for (let i = 0; i < 9; i++) {
    sheet.style = new Style({ width: "100%", transform: `translateY(${i * 9}px)` });
    assert.equal(dragged.look(sheet, "84px 0 0 0 white"), "fitted");
  }
});

test("a box keeps the transition its style held once a look is over", () => {
  const looked = vm.runInNewContext(`
    ${statement("const TRANSITION =")}
    let frozen = null;
    ${fn("freeze")}
    ${fn("thaw")}
    ${statement("const unanchored =")}
    ${fn("unanchor")}
    ${fn("anchorAgain")}
    (el) => { frozen = new Map(); freeze(el); const during = el.style.getPropertyValue("transition"); thaw(); return during; }
  `, { document: { documentElement: { getBoundingClientRect() {} } }, up: (e) => e.parentElement, getComputedStyle: () => ({ overflowX: "visible", overflowY: "visible" }) });
  for (const set of [
    { "transition-delay": "0.2s" },  // a row of links coming in one after the other
    { "transition-duration": "300ms", "transition-delay": "0ms" },  // a carousel's script
    { transition: "opacity 0.3s ease 0s normal" },
    { color: "red" },
  ]) {
    const el = { style: new Style(set) }, before = el.style.text;
    assert.equal(looked(el), "none 0s ease 0s normal");
    assert.equal(el.style.text, before);
  }
});

// Browsers hold what shows where it is as a box above it grows or shrinks (scroll anchoring), in the page and in each
// box that scrolls: one look after another, as a look restyles boxes, the page and the boxes around them that scroll
// hold nothing so, and get back what their own style held once it is over.
test("while a look restyles boxes, the page and each box around them that scrolls anchor nothing", () => {
  const box = (parentElement, overflowY = "visible", set = {}) => ({ parentElement, style: new Style(set), cs: { overflowX: overflowY === "visible" ? "visible" : "hidden", overflowY } });
  const html = { ...box(null), getBoundingClientRect() {} }, body = box(html), app = box(body, "auto", { "overflow-anchor": "auto" }), post = box(app);
  const pictures = [box(post), box(post)];
  const look = vm.runInNewContext(`
    ${statement("const TRANSITION =")}
    let frozen = null;
    ${fn("freeze")}
    ${fn("thaw")}
    ${statement("const unanchored =")}
    ${fn("unanchor")}
    ${fn("anchorAgain")}
    (els, during) => { frozen = new Map(); for (const el of els) freeze(el); during(); thaw(); }
  `, { document: { documentElement: html }, up: (e) => e.parentElement, getComputedStyle: (e) => e.cs });
  const anchors = () => [html, body, app, post].map((e) => e.style.text);
  for (let i = 0; i < 2; i++) {
    let during;
    look(pictures, () => { during = anchors(); });
    assert.deepEqual(during, ["overflow-anchor: none !important", "", "overflow-anchor: none !important", ""]);
    assert.deepEqual(anchors(), ["", "", "overflow-anchor: auto", ""]);
  }
});

test("a painted wrapper with no box, or one the control does not sit in, is not its card", () => {
  const html = { parentElement: null }, body = { parentElement: html };
  const box = (rect, parent, bg = "rgb(255, 255, 255)") => ({
    parentElement: parent,
    cs: { borderLeftStyle: "none", borderRightStyle: "none", borderLeftWidth: "0", borderRightWidth: "0", borderLeftColor: "rgb(0, 0, 0)", borderRightColor: "rgb(0, 0, 0)", backgroundColor: bg },
    getBoundingClientRect: () => rect,
  });
  const cardOf = vm.runInNewContext(`
    const painted = (c) => !!c && !/^(transparent|rgba\\(.*,\\s*0\\))$/.test(c);
    ${fn("cardOf")}
    cardOf
  `, { document: { body, documentElement: html }, getComputedStyle: (el) => el.cs });
  const plain = (rect) => cardOf({ parentElement: rect, getBoundingClientRect: () => ({ left: 406, right: 438, top: 415, bottom: 447 }) });
  // Notion's pause button: the theme wrapper around it is painted and 0 wide.
  const empty = box({ left: 0, right: 0, top: 0, bottom: 0 }, body);
  assert.equal(plain(empty), null);
  // A card the control sits in is still the card, and a painted box beside it is not.
  const card = box({ left: 16, right: 450, top: 380, bottom: 520 }, body);
  assert.deepEqual(JSON.parse(JSON.stringify(plain(card))), { left: 16, right: 450 });
  const beside = box({ left: 0, right: 200, top: 380, bottom: 520 }, card);
  assert.deepEqual(JSON.parse(JSON.stringify(plain(beside))), { left: 16, right: 450 });
});

test("a field narrowed with the important mark is put back with that mark", () => {
  const keeper = vm.runInNewContext(`
    const fixed = new Map(), freeze = () => {}, writing = null;
    let journal = null;
    ${statement("const SIDES =")}
    ${fn("setProp")}
    ${fn("putPad")}
    ${statement("const styleOf =")}
    ${statement("const SET_WHOLE =")}
    ${fn("unsetProps")}
    ({ setProp, putPad, unsetProps })
  `, { getComputedStyle: (el) => ({ getPropertyValue: (prop) => el.style.getPropertyValue(prop) }) });
  const field = { style: new Style() };
  keeper.setProp(field, "max-width", "160px");
  keeper.setProp(field, "margin-left", "40px");
  const held = {
    "max-width": field.style.getPropertyPriority("max-width"),
    "margin-left": field.style.getPropertyPriority("margin-left"),
  };
  assert.equal(held["margin-left"], "important");
  keeper.unsetProps(field, ["max-width", "margin-left"]);
  // The placement used to put the words back with no mark. max-width is held again when it does not take; a margin is not.
  keeper.setProp(field, "max-width", "160px", "");
  keeper.setProp(field, "margin-left", "40px", "");
  assert.equal(field.style.getPropertyPriority("margin-left"), "");
  keeper.unsetProps(field, ["max-width", "margin-left"]);
  keeper.putPad({ el: field, props: { "max-width": "160px", "margin-left": "40px" }, held });
  assert.equal(field.style.getPropertyPriority("margin-left"), "important");
  assert.equal(field.style.getPropertyValue("margin-left"), "40px");
  assert.equal(field.style.getPropertyPriority("max-width"), "important");
  // A pad tried with no mark is still put back with no mark.
  keeper.unsetProps(field, ["max-width", "margin-left"]);
  keeper.putPad({ el: field, props: { "padding-right": "12px" } });
  assert.equal(field.style.getPropertyPriority("padding-right"), "");
});

test("a sheet floating clear of the top and bottom does not carry its fill under the strip", () => {
  const carriedAmong = vm.runInNewContext(
    `${fn("edgeBar")}\n${fn("meetsBar")}\n${fn("sameRun")}\n${fn("carriedAmong")}; carriedAmong`,
    { windowHeight: () => 678 },
  );
  const box = (top, bottom, left = 0, right = 466) => ({ top, bottom, left, right, width: right - left, height: bottom - top });
  const header = box(0, 56), tabs = box(56, 100), notice = box(0, 52), pushed = box(60, 116);
  const footer = box(614, 678), player = box(550, 614), sheet = box(220, 540);
  assert.deepEqual(carriedAmong([header, tabs, sheet, player, footer]), [true, true, false, true, true]);
  assert.deepEqual(carriedAmong([footer, player, sheet, tabs, header]), [true, true, false, true, true]);
  assert.deepEqual(carriedAmong([notice, pushed]), [true, true]);
  assert.deepEqual(carriedAmong([sheet]), [false]);
  assert.match(src, /reached\[strip\.side\]\) && carriesOn\(box\)/);
  assert.match(src, /if \(noteWipe\(el\)\) return;\n    unbar\(el\);/);
  assert.match(src, /function unbar\(box\) \{\n    unsetProps\(box, BAR_PROPS\);/);
  assert.match(src, /if \(getComputedStyle\(box\)\.visibility !== "hidden"\) restoreFitted\(box\);/);
  assert.match(src, /if \(noteWipe\(box\)\) return;/);
  assert.match(src, /if \(getComputedStyle\(el\)\.visibility === "hidden"\) return;/);
  assert.match(src, /if \(r\.width < 1 \|\| r\.height < 1\) \{\n        for \(const c of el\.children\) if \(getComputedStyle\(c\)\.position === "absolute"\) walk\(c\);/);
});

test("the field fallback keeps the mark the trial used, and narrows on the side the control came from", () => {
  assert.match(src, /narrowed\(field, fr, px, R \? "right" : "left"\)/);
  assert.match(src, /held\[p\] = field\.style\.getPropertyPriority\(p\)/);
  assert.match(src, /gave\.push\(\{ el: field, props, held \}\)/);
  assert.match(src, /function narrowed\(box, r, px, on\)/);
  assert.match(src, /roomSides\(r, px, on\)/);
  assert.match(src, /for \(const s of \[\.\.\.inner, \.\.\.made\]\) putPad\(s\);/);
});
