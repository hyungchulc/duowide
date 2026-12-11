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
// script, with a look that fits a bar the way clearBar opens and the taking back that unfix does.
function barKeeper() {
  return vm.runInNewContext(`
    const fixed = new Map(), freeze = () => {};
    let journal = null;
    ${statement("const SIDES =")}
    ${fn("setProp")}
    ${statement("const styleOf =")}
    ${fn("taken")}
    ${statement("const SET_WHOLE =")}
    ${fn("unsetProps")}
    ${statement("const BAR_PROPS =")}
    ${statement("const wipes =")}
    ${fn("wiped")}
    ({
      setProp,
      look(box, shadow) {
        if (wiped(box)) return "left alone";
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

test("a box keeps the transition its style held once a look is over", () => {
  const looked = vm.runInNewContext(`
    ${statement("const TRANSITION =")}
    let frozen = null;
    ${fn("freeze")}
    ${fn("thaw")}
    (el) => { frozen = new Map(); freeze(el); const during = el.style.getPropertyValue("transition"); thaw(); return during; }
  `, { document: { documentElement: { getBoundingClientRect() {} } } });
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
