// Usage: node tests/overflow-cssom.cjs [path/to/DuoWide.user.js] > /tmp/overflow.html
// Open the generated page in a browser; PASS and FAIL are written into the page.
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const src = readFileSync(process.argv[2] || join(__dirname, "../DuoWide.user.js"), "utf8");
const fn = (name) => src.match(new RegExp("^  function " + name + "\\(.*?^  }\\n", "ms"))?.[0];
const constant = (name) => src.match(new RegExp("^  const " + name + " = [^\\n]+", "m"))?.[0];
const code = [
  ...["SIDES", "styleOf", "SET_WHOLE", "CUT", "CUT_WHOLE_OVERFLOW"].map(constant),
  ...["setProp", "unsetProps", "cutProps"].map(fn),
].filter(Boolean).join("\n");
if (!fn("setProp") || !fn("unsetProps") || !constant("CUT")) throw Error("Could not find the DuoWide helpers");

console.log(`<!doctype html><meta charset=utf-8><pre id="report">PENDING</pre><script>
const fixed = new Map(), freeze = () => {};
let journal = null;
${code}
const results = [];
function check(name, initial, changed, expected) {
  const el = document.body.appendChild(document.createElement("div"));
  el.style.cssText = initial;
  const props = typeof cutProps === "function" ? cutProps(el.style) : CUT;
  for (const [key, value] of Object.entries(props)) setProp(el, key, value, "");
  for (const [key, value, priority] of changed) el.style.setProperty(key, value, priority || "");
  unsetProps(el, Object.keys(props));
  const actual = Object.keys(expected).map(k => [el.style.getPropertyValue(k), el.style.getPropertyPriority(k)]);
  results.push({ name, pass: JSON.stringify(actual) === JSON.stringify(Object.values(expected)), actual });
}
check("site changes x", "overflow:auto scroll", [["overflow-x", "visible", "important"]],
  {"overflow-x":["visible","important"],"overflow-y":["scroll",""]});
check("site changes y", "overflow:auto scroll", [["overflow-y", "clip"]],
  {"overflow-x":["auto",""],"overflow-y":["clip",""]});
check("no original declaration", "", [["overflow-x", "scroll"]],
  {"overflow-x":["scroll",""],"overflow-y":["",""]});
check("mixed original priorities", "overflow-x:auto!important;overflow-y:scroll", [],
  {"overflow-x":["auto","important"],"overflow-y":["scroll",""]});
check("site changes both axes at once", "", [["overflow", "scroll auto"]],
  {"overflow-x":["scroll",""],"overflow-y":["auto",""]});
check("var shorthand remains restorable", "overflow:var(--original)!important;--original:auto scroll", [],
  {"overflow":["var(--original)","important"],"--original":["auto scroll",""]});
document.querySelector("#report").textContent = JSON.stringify({ verdict: results.every(r=>r.pass)?"PASS":"FAIL", results });
</script>`);
