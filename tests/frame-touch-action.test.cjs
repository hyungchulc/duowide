const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const code = readFileSync(join(__dirname, "../DuoWide-Frames.user.js"), "utf8");

function element({ value = "", priority = "", touchAction = "auto", overflowX = "hidden", overflowY = "auto" } = {}) {
  const declarations = new Map();
  if (value) declarations.set("touch-action", [value, priority]);
  const style = {
    getPropertyValue: (name) => declarations.get(name)?.[0] ?? "",
    getPropertyPriority: (name) => declarations.get(name)?.[1] ?? "",
    setProperty: (name, value, priority = "") => declarations.set(name, [value, priority]),
    removeProperty: (name) => declarations.delete(name),
  };
  return { style, scrollWidth: 320, touchAction, overflowX, overflowY };
}

function frame(html = element(), body = element()) {
  const listeners = new Map();
  const listen = (name, handler) => {
    if (!listeners.has(name)) listeners.set(name, []);
    listeners.get(name).push(handler);
  };
  const parent = { postMessage() {} };
  const document = {
    documentElement: html,
    body,
    readyState: "loading",
    addEventListener: listen,
    querySelector: () => null,
    querySelectorAll: () => [],
  };

  vm.runInNewContext(code, {
    window: { top: {}, self: {} },
    parent,
    document,
    innerWidth: 320,
    addEventListener: listen,
    getComputedStyle: (el) => ({
      touchAction: el.style.getPropertyValue("touch-action") || el.touchAction,
      overflowX: el.overflowX,
      overflowY: el.overflowY,
    }),
  });
  const send = (data) => listeners.get("message").forEach((handle) => handle({ data, source: parent }));
  return {
    hold: () => send("duowide:hold"),
    free: () => send("duowide:free"),
    load: () => listeners.get("load").forEach((handle) => handle()),
  };
}

function setting(el) {
  return [el.style.getPropertyValue("touch-action"), el.style.getPropertyPriority("touch-action")];
}

test("releasing after a hold and load restores both inline values and priorities", () => {
  const html = element({ value: "manipulation", priority: "important" });
  const body = element({ value: "auto" });
  const embedded = frame(html, body);
  embedded.hold();
  embedded.load();
  assert.deepEqual(setting(html), ["pan-y pinch-zoom", "important"]);
  assert.deepEqual(setting(body), ["pan-y pinch-zoom", "important"]);
  embedded.free();
  assert.deepEqual(setting(html), ["manipulation", "important"]);
  assert.deepEqual(setting(body), ["auto", ""]);
});

test("releasing never removes a newer touch-action set by the frame", () => {
  const html = element();
  const embedded = frame(html);
  embedded.hold();
  html.style.setProperty("touch-action", "none", "important");
  embedded.free();
  assert.deepEqual(setting(html), ["none", "important"]);
});

test("a new hold can temporarily override a newer gesture setting, then restore it", () => {
  const html = element({ value: "auto" });
  const embedded = frame(html);
  embedded.hold();
  html.style.setProperty("touch-action", "manipulation");
  embedded.hold();
  assert.deepEqual(setting(html), ["pan-y pinch-zoom", "important"]);
  embedded.free();
  assert.deepEqual(setting(html), ["manipulation", ""]);
});

test("does not leave an inline declaration when a frame had none", () => {
  const html = element();
  const embedded = frame(html);
  embedded.hold();
  assert.deepEqual(setting(html), ["pan-y pinch-zoom", "important"]);
  embedded.free();
  assert.deepEqual(setting(html), ["", ""]);
});

test("a frame becoming horizontally scrollable gets back its own gesture setting", () => {
  const html = element({ value: "manipulation" });
  const embedded = frame(html);
  embedded.hold();
  html.scrollWidth = 400;
  embedded.load();
  assert.deepEqual(setting(html), ["manipulation", ""]);
});
