// DuoWide.user.js run whole on a page that is no more than its <head> and its viewport tags, with the strip given
// through the script's own test hook (window.__duoWideDebug). Only what the script writes on the tags and on <html> is
// checked: nothing is laid out here, so whether Safari then shows the page as meant is for the phone to say.
// Run with: node --test tests/*.test.cjs
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const code = readFileSync(join(__dirname, "../DuoWide.user.js"), "utf8");

function page(height) {
  const observers = [], written = [];
  let now = 5000;
  const tell = (record) => {
    for (const o of observers) {
      const heard = o.targets.some(([t, opt]) => (t === record.target || (opt.subtree && t.contains(record.target))) &&
        (record.type === "attributes" ? opt.attributes && (!opt.attributeFilter || opt.attributeFilter.includes(record.attributeName)) : opt.childList));
      if (heard) o.queue.push(record);
    }
  };
  class Style {
    constructor() { this.set = new Map(); }
    getPropertyValue(name) { return this.set.get(name)?.[0] ?? ""; }
    getPropertyPriority(name) { return this.set.get(name)?.[1] ?? ""; }
    setProperty(name, value, priority = "") { this.set.set(name, [String(value), priority]); }
    removeProperty(name) { this.set.delete(name); }
  }
  class El {
    constructor(name) { Object.assign(this, { localName: name, nodeName: name.toUpperCase(), nodeType: 1, attrs: new Map(), children: [], parentNode: null, style: new Style(), shadowRoot: null }); }
    get parentElement() { return this.parentNode instanceof El ? this.parentNode : null; }
    get isConnected() { for (let e = this; e; e = e.parentNode) if (e === document) return true; return false; }
    getAttribute(name) { return this.attrs.get(name) ?? null; }
    hasAttribute(name) { return this.attrs.has(name); }
    setAttribute(name, value) {
      const oldValue = this.getAttribute(name);
      this.attrs.set(name, String(value));
      if (this.label && name === "content") written.push(`${this.label}: ${value}`);
      tell({ type: "attributes", target: this, attributeName: name, oldValue, addedNodes: [], removedNodes: [] });
    }
    removeAttribute(name) {
      const oldValue = this.getAttribute(name);
      if (this.attrs.delete(name)) tell({ type: "attributes", target: this, attributeName: name, oldValue, addedNodes: [], removedNodes: [] });
    }
    insertBefore(child, before) {
      if (child.parentNode) child.remove();
      child.parentNode = this;
      const at = before ? this.children.indexOf(before) : -1;
      if (at < 0) this.children.push(child); else this.children.splice(at, 0, child);
      tell({ type: "childList", target: this, addedNodes: [child], removedNodes: [] });
      return child;
    }
    appendChild(child) { return this.insertBefore(child, null); }
    after(child) { this.parentNode.insertBefore(child, this.parentNode.children[this.parentNode.children.indexOf(this) + 1] || null); }
    remove() {
      const from = this.parentNode;
      if (!from) return;
      from.children.splice(from.children.indexOf(this), 1);
      this.parentNode = null;
      tell({ type: "childList", target: from, addedNodes: [], removedNodes: [this] });
    }
    contains(node) { for (let e = node; e; e = e.parentNode) if (e === this) return true; return false; }
    within(out = []) { for (const c of this.children) { out.push(c); c.within(out); } return out; }
    querySelectorAll(selector) { return find(selector); }
    querySelector(selector) { return find(selector)[0] || null; }
    matches() { return false; }
    getBoundingClientRect() { return { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }; }
    getClientRects() { return []; }
    getAnimations() { return []; }
    getRootNode() { return document; }
    get clientWidth() { return this === html ? 382 : 0; }
    get scrollWidth() { return this === html ? 382 : 0; }
    get clientHeight() { return 0; }
    get scrollHeight() { return 2000; }
    showPopover() {}
    hidePopover() {}
    addEventListener() {}
  }
  // (The page holds nothing but its viewport tags: any other selector finds nothing.)
  const find = (selector) => {
    const all = [html, ...html.within()];
    if (selector === 'meta[name="viewport" i]') return all.filter((e) => e.localName === "meta" && (e.getAttribute("name") || "").toLowerCase() === "viewport");
    if (selector === 'meta[data-duowide="viewport"]') return all.filter((e) => e.localName === "meta" && e.getAttribute("data-duowide") === "viewport");
    return [];
  };
  class Observer {
    constructor(heard) { Object.assign(this, { heard, targets: [], queue: [] }); observers.push(this); }
    observe(target, options) { const had = this.targets.find(([t]) => t === target); if (had) had[1] = options; else this.targets.push([target, options]); }
    disconnect() { this.targets = []; this.queue = []; }
    takeRecords() { return this.queue.splice(0); }
  }
  const document = {
    nodeType: 9, documentElement: null, head: null, body: null, visibilityState: "visible", readyState: "loading", activeElement: null, fonts: null,
    styleSheets: [], adoptedStyleSheets: [],
    createElement: (name) => new El(name), querySelectorAll: find, querySelector: (selector) => find(selector)[0] || null,
    addEventListener() {}, contains: (node) => !!node && node.isConnected,
  };
  const html = new El("html");
  html.parentNode = document;
  document.documentElement = html;
  const head = document.head = html.appendChild(new El("head"));
  const computed = new Proxy({}, { get: (_, name) => (name === "getPropertyValue" ? () => "" : /^overflow[XY]$/.test(name) ? "visible" : /^(touchAction|overscrollBehaviorX|scrollbarColor|scrollbarWidth)$/.test(name) ? "auto" : "") });
  const window = {
    document, console, navigator: { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 27_1 like Mac OS X)" }, location: { hostname: "example.com" },
    matchMedia: () => ({ matches: true }), innerWidth: 382, innerHeight: 580, outerWidth: 466, outerHeight: 678, devicePixelRatio: 3,
    screen: { width: 466, height: 678, orientation: { type: "portrait-primary" } }, scrollX: 0, scrollY: 0,
    performance: { now: () => now }, setTimeout: () => 0, clearTimeout() {}, requestAnimationFrame: () => 0, cancelAnimationFrame() {},
    queueMicrotask: (run) => run(), addEventListener() {}, dispatchEvent() {}, getComputedStyle: () => computed,
    CSS: { registerProperty() {} }, MutationObserver: Observer, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
    CSSStyleSheet: class { replaceSync(text) { this.text = text; } }, Node: { ELEMENT_NODE: 1, TEXT_NODE: 3 }, Element: El, HTMLElement: El, NodeFilter: {},
    Event: class { constructor(type) { this.type = type; } }, scrollBy() {}, scrollTo() {}, getSelection: () => null,
    localStorage: { getItem: () => null, setItem() {} },
    __duoWideDebug: { strip: { side: "right", gap: 84, full: 466, height } },  // the outer screen, upright
  };
  window.window = window.top = window.self = window.globalThis = window;
  // What the page's changes tell the script, as the end of a task would.
  const settle = () => {
    for (let round = 0, again = true; again && round < 50; round++) {
      again = false;
      for (const o of observers) if (o.queue.length) { again = true; o.heard(o.takeRecords(), o); }
    }
  };
  vm.runInNewContext(code, window, { filename: "DuoWide.user.js" });
  settle();
  return {
    written,
    tag(content, label) {
      const meta = new El("meta");
      meta.label = label;
      meta.attrs.set("name", "viewport");
      meta.attrs.set("content", content);
      head.appendChild(meta);
      settle();
      return meta;
    },
    write(meta, content) { meta.setAttribute("content", content); settle(); },
    get widened() {
      const strip = window.__duoWideDebug.state().strip;
      return { strip: strip && strip.side, mark: html.getAttribute("data-duowide"), ratio: html.getAttribute("data-duowide-ratio") };
    },
  };
}

const NOT_WIDENED = { strip: null, mark: null, ratio: null };

test("a page that writes itself a width of its own is let go, and widened again for a phone's", () => {
  const p = page(), meta = p.tag("width=device-width, initial-scale=1");
  assert.equal(p.widened.strip, "right");
  assert.equal(p.widened.mark, "right");
  assert.match(meta.getAttribute("content"), /width=466/);

  p.write(meta, "width=1024");  // its desktop layout
  assert.deepEqual(p.widened, NOT_WIDENED);
  assert.equal(meta.getAttribute("content"), "width=1024");

  p.write(meta, "width=device-width, initial-scale=1, viewport-fit=cover");
  assert.equal(p.widened.strip, "right");
  assert.match(meta.getAttribute("content"), /width=466/);
});

test("its other tag gets its own content back, and what the page wrote is the last word", () => {
  const p = page(), first = p.tag("width=device-width", "first"), last = p.tag("width=device-width, initial-scale=1", "last");
  assert.match(first.getAttribute("content"), /width=466/);  // (it carries ours too while the page is widened)
  p.written.length = 0;

  p.write(last, "width=1024");
  assert.deepEqual(p.widened, NOT_WIDENED);
  assert.equal(first.getAttribute("content"), "width=device-width");
  assert.deepEqual(p.written, ["last: width=1024", "first: width=device-width", "last: width=1024"]);
});

test("an independently written fixed width is let go even when it matches the widened width", () => {
  const p = page(), meta = p.tag("width=device-width, initial-scale=1");
  assert.match(meta.getAttribute("content"), /width=466/);

  p.write(meta, "width=466, initial-scale=0.8");
  assert.deepEqual(p.widened, NOT_WIDENED);
  assert.equal(meta.getAttribute("content"), "width=466, initial-scale=0.8");
});

test("adding a viewport directive to DuoWide's tag keeps the widened layout", () => {
  const p = page(), meta = p.tag("width=device-width, initial-scale=1");
  p.write(meta, meta.getAttribute("content") + ", interactive-widget=resizes-content");
  assert.equal(p.widened.mark, "right");
  assert.match(meta.getAttribute("content"), /width=466/);
  assert.match(meta.getAttribute("content"), /interactive-widget=resizes-content/);
});

for (const [name, edit, carried] of [
  ["normalizes initial scale", (own) => own.replace("initial-scale=1", "initial-scale=1.0") + ", maximum-scale=1.0", /maximum-scale=1\.0/],
  ["rewrites minimum scale", (own) => own + ", minimum-scale=1.0, maximum-scale=1.0, user-scalable=no", /user-scalable=no/],
  ["changes initial scale", (own) => own.replace("initial-scale=1", "initial-scale=0.5"), /height=580/],
]) {
  test("a copy of the fitted geometry stays widened when the page " + name, () => {
    const p = page(580), meta = p.tag("width=device-width, initial-scale=1");
    const own = meta.getAttribute("content");
    assert.match(own, /height=580/);
    p.write(meta, edit(own));
    assert.equal(p.widened.mark, "right");
    const after = meta.getAttribute("content");
    assert.match(after, /initial-scale=1(?:,|$)/);
    assert.match(after, carried);
  });
}

test("a fixed width without the fitted height is not mistaken for a copy after release", () => {
  const p = page(580), meta = p.tag("width=device-width, initial-scale=1");
  assert.match(meta.getAttribute("content"), /height=580/);
  p.write(meta, "width=1024");
  assert.deepEqual(p.widened, NOT_WIDENED);

  const fixed = "width=466, initial-scale=1, minimum-scale=1";
  p.write(meta, fixed);
  assert.deepEqual(p.widened, NOT_WIDENED);
  assert.equal(meta.getAttribute("content"), fixed);
});
