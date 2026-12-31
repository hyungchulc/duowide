// ==UserScript==
// @name         DuoWide
// @namespace    https://github.com/hyungchulc/duowide
// @version      2.0.33
// @description  Lets web pages use the whole iPhone Duo outer screen in Safari, under the side strip, and keeps what you tap clear of the strip.
// @author       hyungchulc
// @homepageURL  https://github.com/hyungchulc/duowide
// @supportURL   https://github.com/hyungchulc/duowide/issues
// @updateURL    https://raw.githubusercontent.com/hyungchulc/duowide/main/DuoWide.user.js
// @downloadURL  https://raw.githubusercontent.com/hyungchulc/duowide/main/DuoWide.user.js
// @license      MIT
// @match        *://*/*
// @run-at       document-start
// @noframes
// @inject-into  content
// @grant        GM.getValue
// @grant        GM.setValue
// @grant        GM.xmlHttpRequest
// ==/UserScript==

(() => {
  "use strict";

  // Settings. An update replaces this file, so set them again after one.
  // 설정. 업데이트하면 이 파일이 새로 바뀌니 다시 정해 주세요.
  const CONFIG = {
    skip: [],          // Sites to leave as they are, e.g. "example.com" (its subdomains too). 넓히지 않을 사이트(하위 도메인도 같이).
    landscape: false,  // Widen in landscape too; not supported yet. 가로에서도 넓힐지(아직 지원 전).
    left: false,       // With landscape on, widen when the strip is on the left too. 가로를 켰을 때 버튼 줄이 왼쪽이어도 넓힐지.
    bar: true,         // Hide iOS's sideways scroll bar and draw the up-and-down one in its place. 아래 가로 스크롤 막대를 없앨지.
    split: true,       // On the unfolded screen beside another window, run the page's colors under the strip too. 펼친 화면의 스플릿 뷰에서도 색을 버튼 줄 밑까지 칠할지.
  };

  if (window.top !== window.self || window.__duoWideLoaded) return;
  window.__duoWideLoaded = true;
  const site = location.hostname.replace(/^www\./, "");
  if (CONFIG.skip.some((d) => site === d || site.endsWith("." + d))) return;
  // Safari keeps its controls in a side strip only on a phone's screen.
  if (!matchMedia("(pointer: coarse)").matches || !/iPhone/.test(navigator.userAgent)) return;

  const STRIP = [40, 120];  // a gap this wide is Safari's control strip; a wider one is a window beside another app
  const TAP = 28;           // how much of a control has to stay clear of the strip to be tapped: Apple's smallest button
  const MARK = "data-duowide";
  const BAR = MARK + "-bar";  // on <html> while the page's scroll bars are ours
  const RATIO = MARK + "-ratio";  // on <html> while widened: the whole screen over the part shown (see scriptWidth)
  const FRAME = MARK + "-frame";  // on <html> while widened beside another window, once its boxes hold the room (see frame)
  const READS = MARK + "-reads";  // on a box given its room to be read in: what it holds counts vw as Safari does (see wholeScreen)
  const HELD = MARK + "-held";  // on <html> while the page is held sideways: where (see PAGE_KEEP)
  const ACROSS = MARK + "-across";  // on <html> while the page is wider than the screen, and not held: how wide the screen is (see PAGE_KEEP)
  const dbg = window.__duoWideDebug;  // tests: { strip: { side, gap, full } } stands in for the measured strip
  // DuoWide-WideText.user.js, while it is on in the Userscripts menu, asks for lines of words to run on under the strip
  // too (see fitLines). Userscripts runs it in this same content world, before or after this script.
  const wideText = () => window.__duoWideText === "wide";

  const store = {
    async get(key, fallback) {
      try { if (typeof GM !== "undefined" && GM && GM.getValue) return await GM.getValue(key, fallback); } catch (e) { /* fall through */ }
      try { const v = localStorage.getItem("duoWide:" + key); return v == null ? fallback : JSON.parse(v); } catch (e) { return fallback; }
    },
    async set(key, value) {
      try { if (typeof GM !== "undefined" && GM && GM.setValue) return await GM.setValue(key, value); } catch (e) { /* fall through */ }
      try { localStorage.setItem("duoWide:" + key, JSON.stringify(value)); } catch (e) { /* ignore */ }
    },
  };

  // ---------- where Safari's strip is ----------

  let stripPhone = false;  // this phone has shown the strip upright, so a landscape gap is the strip too (not a notch)
  let stripKept = null;    // whether the store holds that already, once read (see start)
  let pageZoom = 1;        // Safari's page zoom, as last read in a window across a whole screen (see heldStill)

  // Safari's page zoom (aA in the address bar, or Settings > Apps > Safari > Page Zoom: 50% to 300%) lays a page out in
  // that many fewer or more CSS pixels and shows it scaled by as much, so the page's lengths are no longer points: at
  // 115% it counts 332 where the strip leaves 382 points clear, and a page laid out 466 wide would run 70 points past
  // the screen. visualViewport.scale counts the zoom, the scale the viewport tag asks for and a pinch together, and
  // 100vw counts the clear part over the first two only: a pinch is how much wider 100vw is than the part shown
  // (visualViewport.width), and what is left of the scale after the pinch and the tag's is the zoom. (A zoom made with
  // CSS zoom instead, as an app's WKWebView pageZoom does, leaves the scale alone and multiplies the pixel ratio: 3.45
  // at 115% on the phone's 3x screen.) `shown` is the width of the part shown, in points.
  function scales() {
    const v = window.visualViewport, w = viewWidth(), r = devicePixelRatio;
    const css = Math.abs(r - Math.round(r)) > 0.01 ? r / 3 : 1;
    if (!v) return { zoom: css, view: 1, pinch: 1, shown: innerWidth * css };
    const shown = v.width * v.scale * css;
    if (!w) return { zoom: css, view: 1, pinch: v.scale, shown };  // (100vw not read: as if Safari did not zoom)
    // (Widened beside another window (see beside), Safari may count 100vw across the whole page rather than the part
    // shown.)
    const across = strip && strip.side === "both" && w > v.width * 1.2 ? v.width + 2 * strip.gap : v.width;
    const pinch = w / across, view = v.scale / pinch / tagScale();
    return { zoom: view * css, view, pinch, shown };
  }
  // 100vw in CSS pixels, read off a length property of ours that our sheet sets to it on <html> (see wholeScreen).
  const VIEW = "--duowide-view";
  try { CSS.registerProperty({ name: VIEW, syntax: "<length>", inherits: false, initialValue: "0px" }); } catch (e) { /* (there already) */ }
  function viewWidth() {
    const v = getComputedStyle(document.documentElement).getPropertyValue(VIEW).trim();
    return v.endsWith("px") ? parseFloat(v) : 0;
  }
  // The scale the viewport tag Safari goes by asks for: the page's own, or ours (1).
  function tagScale() {
    const t = own || meta || viewportTag();
    const k = parseFloat(parse(t && t.getAttribute("content")).get("initial-scale"));
    return k > 0 ? k : 1;
  }

  // Safari's fingerprinting protection (in private tabs, and wherever Settings > Apps > Safari > Advanced > Advanced
  // Tracking and Fingerprinting Protection puts it) hides the screen from pages: screen reads the first of a few
  // iPhones' sizes at least as wide as it, 414×896 for any wider (as the folded screen's 466 is), and the window's
  // outer size reads as its inner one (WebKit's screenSizeForFingerprintingProtections). The strip can't be measured
  // then: read off a screen 414 wide, it came to 32, and pages were left as Safari lays them out (GitHub issue #2). A
  // window that shows less than the narrowest screen read so (one 391 to 414 wide, or wider, reads 414) has something
  // beside it all the same, and it is taken for Safari's strip, as wide as it measures where the screen can be read:
  // 84 points, on the folded screen (466 less 382) and beside another window (469 less 385). Other phones show the
  // whole width of their screen, more than the narrowest one read so (a 393 one reads 414 too), and are left alone as
  // before. (The height tells the outer size from the inner: the width may be read as the page's scripts read it, see
  // PAGE_WIDTH, where ours runs in the page's own world, as in the lab.)
  const STANDINS = [[320, 568], [375, 667], [390, 844], [414, 896]];
  const STRIP_PT = 84;
  const screenHidden = () => outerHeight === innerHeight && STANDINS.some(([w, h]) => screen.width === w && screen.height === h);
  function hiddenStrip(shown) {
    const i = screenHidden() ? STANDINS.findIndex(([w]) => w === screen.width) : -1;
    return i > 0 && shown < STANDINS[i - 1][0] ? STRIP_PT : 0;
  }

  // The window's height as it is without the keyboard. While a field's keyboard (or picker) is up, Safari lets the page
  // scroll past its foot by as much as the keyboard covers, and WebKit then counts the window only as far down as the
  // page goes (WKWebView's _createVisibleContentRectUpdate cuts the part it shows to the page's bounds), with no resize
  // to tell of it: scrolled to the search box under DC's gallery list, the window 580 high read 322, less than its 382
  // width, and was taken for one partway through turning sideways (see odd). Three quarters of a second later the page
  // was back at Safari's own width, as he began to type (his recordings, 11-01 and 11-02). So while a keyboard is up
  // (the part shown a quarter lower than the window: Safari's own too, as for Find on Page) or a field that takes one
  // has focus, a window that reads lower than it last did at the same width is as high as it was; one that reads
  // higher (Safari's bars gone) is as it reads. Everything that goes by the window's height reads it here.
  const fullHeights = new Map();  // the window's width -> its height, as last read but for a keyboard
  function windowHeight() {
    const h = innerHeight, was = fullHeights.get(innerWidth);
    if (h < was && ((window.visualViewport && visualViewport.height < was * 0.75) || takesKeys(deepActive()))) return was;
    if (h !== was) fullHeights.set(innerWidth, h);
    return h;
  }

  // Safari reports the part of the page it shows as the visual viewport and the folded screen as screen.width/height,
  // before and after the page is widened. The strip sits on the camera side: right when upright or turned with the
  // camera down, left when turned the other way. Pinched, or on the way back out, the page is left as it is (see
  // passing). What this returns is in the page's CSS pixels, but `width`, the width for the viewport tag.
  const zoomed = () => !!window.visualViewport && Math.abs(scales().pinch - 1) > 0.01;
  function detect() {
    if (zoomed()) return null;
    if (dbg && dbg.strip) return { zoom: 1, width: dbg.strip.full, ...dbg.strip };
    const type = (screen.orientation && screen.orientation.type) || "";
    const o = innerWidth > windowHeight() ? "landscape" : "portrait";
    if (!type.startsWith(o)) return o === "portrait" && CONFIG.split ? beside() : null;  // a window beside another app on an unfolded screen
    pageZoom = scales().view;  // (across a whole screen, Safari's scale is its page zoom alone: see heldStill)
    if (o === "landscape" && !CONFIG.landscape) return null;  // turned sideways: Safari's own layout unless asked for
    const side = type === "portrait-primary" || type === "landscape-secondary" ? "right" : type === "landscape-primary" ? "left" : null;
    // A strip on the left hides where lines begin, and keeping them clear of it would push the whole page back over:
    // Safari's own layout, which starts after it, is left as it is unless asked for.
    if (!side || (side === "left" && !CONFIG.left)) return null;
    const { zoom, view, shown } = scales(), hidden = hiddenStrip(shown);
    const full = hidden ? shown + hidden : o === "landscape" ? Math.max(screen.width, screen.height) : Math.min(screen.width, screen.height);
    const gap = full - shown;
    if (gap < STRIP[0] || gap > STRIP[1]) return null;
    if (o === "portrait" && !stripPhone) { stripPhone = true; stripKept?.then((kept) => { if (!kept) store.set("stripPhone", true); }); }
    if (o === "landscape" && !stripPhone) return null;
    // The tag gives the screen over the scale Safari zooms the view by (a CSS zoom takes the tag's numbers as points),
    // and the visible page's height, which Safari's bars change.
    const width = Math.round(full / view);
    return { side, gap: gap / zoom, full: (width * view) / zoom, width, zoom, height: windowHeight() * tagScale() };
  }

  // A window beside another on the unfolded screen (Split View) stands upright on a screen turned sideways, and Safari's
  // strip, as wide as on the folded screen, sits on its outer side: 84 of its 469 points, on the left in the left window
  // and on the right in the right one, the window's width less the part shown. Which side, nothing the page reads tells:
  // the two windows read alike (screen, window and visual viewport sizes and places, safe areas, orientation, touches,
  // what may play, what IntersectionObserver sees). So the page is laid out the strip's width wider on both sides and
  // held scrolled by that much, the part shown in the middle: each window's strip covers one end, and the other end lies
  // past the window's edge. What the page shows keeps to the middle, and only its colors run on to the ends (see frame).
  function beside() {
    const { zoom, view, shown } = scales();
    const gap = hiddenStrip(shown) || outerWidth - shown;
    if (gap < STRIP[0] || gap > STRIP[1]) return null;
    const width = Math.round((shown + 2 * gap) / view);
    return { side: "both", gap: gap / zoom, full: (width * view) / zoom, width, zoom, height: windowHeight() * tagScale() };
  }

  // ---------- the viewport tag ----------

  function parse(content) {
    const map = new Map();
    for (const part of String(content || "").split(/[,;]/)) {
      const [k, v = ""] = part.split("=").map((s) => s.trim().toLowerCase());
      if (k) map.set(k, v);
    }
    return map;
  }

  // Pages laid out to the phone's width. Pages with a desktop width are left alone.
  function fitsPhone(content) {
    const m = parse(content);
    const w = m.get("width");
    return w === "device-width" || (!w && m.has("initial-scale"));
  }

  // The page laid out across the whole screen at its own scale; Safari draws what falls under the strip there. Given
  // only the width, Safari makes the page as much taller as it is wider than the visible part (708 for 580 upright),
  // and fixed boxes then sit against that taller box: a bottom bar starts 128 points below the screen and only comes
  // up as the page scrolls down. So the height is the visible page's, and never short of it: laid out a fraction of a
  // pixel shorter than the window, a page had its fixed boxes that much lower in it, and a line of what lay under them
  // showed across the top of the window, white over Apple's dark bar (beside another window, as it loaded). A fraction
  // more leaves a bottom bar that much past the window's foot instead, which doesn't show.
  const tagHeight = (h) => Math.ceil(h - 0.05);
  function widened(content, s) {
    const m = parse(content);
    m.set("width", String(s.width));
    if (s.height) m.set("height", String(tagHeight(s.height)));
    m.set("initial-scale", "1");
    m.set("minimum-scale", "1");
    const out = [...m].map(([k, v]) => (v ? `${k}=${v}` : k)).join(", ");
    wrote.set(out, content);  // (see theirs)
    return out;
  }

  const viewportTag = () => [...document.querySelectorAll('meta[name="viewport" i]')].filter((t) => t !== own).pop() || null;

  // ---------- state ----------

  let meta = null;    // the page's viewport tag
  let orig = null;    // its own content while ours is in place
  let ours = "";      // the content we wrote
  const wrote = new Map();  // each content of ours -> the page's own content it was written for (see theirs)
  const others = new Map();  // the page's other viewport tags -> their own content, while they carry ours too
  let own = null;     // a viewport tag of ours, read after the page's, while those keep the page's own content
  let strip = null;   // { side, gap, full, width, zoom, height } while the page is widened (see detect; side "both", beside)
  let rewrites = [];  // when the page put its own content back while ours was in place
  let yielded = false;
  let shape = "";     // the screen's size when the page was widened
  let scaled = false; // the reader has zoomed the page, so WebKit keeps its scale itself (see sleep)
  let byReader = false; // the zoom the page shows is the reader's own, a pinch or a double tap (see unzoom)
  let asleep = false; // the page's own viewport is back while it is hidden (see sleep)
  let plain = false;  // a look in view found no strip: the page is in its own layout on a window that has none (see lasts)

  // n points in the page's CSS pixels (see scales); TAP, EDGE and the scroll bar's TRACK are in points.
  const pt = (n) => n / (strip ? strip.zoom : 1);
  // Another side, screen or zoom than the page was widened for.
  const refit = (s) => s.side !== strip.side || s.width !== strip.width || Math.abs(s.gap - strip.gap) > 0.5;

  const screenShape = () => Math.min(screen.width, screen.height) + "x" + Math.max(screen.width, screen.height);
  // A size the same screen can't show: the phone partway through turning (its orientation and the window's shape
  // still disagree), or a window wider than the screen itself (as Safari goes to the background, iOS lays the page
  // out for a moment the other way round to picture it for the app switcher). The page keeps its layout through it;
  // the size after it settles what to do. So it does while it is hidden (Safari in the background, the switcher
  // picturing it) and while it is zoomed into: changing the page's layout under a zoom leaves it zoomed.
  function passing() {
    if (strip && document.visibilityState === "hidden") return true;
    if (odd()) { lasting(); return true; }
    return !!strip && zoomed();
  }
  function odd() {
    if ((dbg && dbg.strip) || !strip || screenShape() !== shape) return false;
    if (strip.side === "both") return scales().shown > Math.max(screen.width, screen.height) + 1;  // (upright on a screen turned sideways)
    const type = (screen.orientation && screen.orientation.type) || "";
    const o = innerWidth > windowHeight() ? "landscape" : "portrait";
    const side = o === "landscape" ? Math.max(screen.width, screen.height) : Math.min(screen.width, screen.height);
    return !type.startsWith(o) || scales().shown > side + 1;
  }
  // But the unfolded screen reads as the folded one, 466×678, only turned sideways: a window beside another stands
  // upright on it for good, and one across all of it is wider than that screen for good. A page widened on the folded
  // screen and unfolded beside another window was taken for one partway through a turn that never ended, and kept the
  // folded screen's layout there, its words and buttons under the strip, for as long as it was open (and a page
  // widened beside another window kept that layout across the whole unfolded screen). So numbers that still disagree a
  // moment later are the window's own: the page starts again from its own layout (see afresh). A moment is as long as
  // a turn only for a window as wide as the screen one way round or the other, as a window turning is: one of another
  // width (469 beside another window, 950 across the unfolded screen) is the window's own at once, rather than showing
  // the folded screen's layout for 0.75 seconds as it opens. (A window whose width isn't known, as where Safari hides
  // the screen (see hiddenStrip), is taken as turning.)
  const fillsScreen = () => !(outerWidth > 0) || screenHidden() || [screen.width, screen.height].some((s) => Math.abs(outerWidth - s) <= 1);
  let oddAt = 0, oddDue = 0;
  function lasting() {
    const wait = fillsScreen() ? 750 : 100;
    if (oddAt && oddDue <= performance.now() + wait) return;
    const at = (oddAt = performance.now());
    oddDue = at + wait;
    setTimeout(() => {
      if (oddAt !== at) return;
      oddAt = 0;
      if (odd() && document.visibilityState !== "hidden") afresh();
    }, wait);
  }

  // Folded or unfolded: the strip on one side of the screen then, beside another window now, or the other way round.
  // Measured under the layout it had for the one, the page would be widened for the other wrong (Safari lays a window
  // beside another out at 0.77, and a page still laid out for the folded screen there reads 1), so it starts again from
  // its own layout, as when it first comes.
  const otherKind = (s) => (s.side === "both") !== (strip.side === "both");
  function afresh() {
    restore();
    setTimeout(consider, 250);  // (and as Safari lays it out again)
  }

  // A window that has just come beside another (from the full screen, unfolded, or the other window closed and opened)
  // Safari lays out at one scale and a moment later at its own (1 for up to 0.7 seconds, then 0.77): measured at the
  // first, the page would be widened for a window that isn't there and kept at that scale. So the page is widened there
  // once what Safari shows across has held still a while since the window came (a page as it first comes goes by what
  // it finds), and if Safari's scale changes after all, with no finger zooming, it is fitted to it again (see watch). The
  // first scale is the page at Safari's page zoom alone (unscaled at 100%, 0.85 at 85%): once Safari shows the window
  // scaled down from that (0.77 of it), it has laid it out as it will, and a short stillness will do (the colors came
  // under the strips 1.4 to 2.1 seconds after unfolding, waiting at least 1.2), as long as the window's own move would
  // take to show a change: 0.15 seconds, asked again as soon as that is due. (Moved there from the full screen, Apple's
  // page was widened half a second after the window had come to rest, 0.3 then, asked every 0.1.) The zoom is the scale
  // last read in a window across a whole screen, 100% until one: taken for 100%, a page zoomed to 85% was widened for the
  // first scale as soon as the window came, and a page that first comes beside another at a zoom under 100% still is,
  // then fitted again as Safari settles its own. Safari's numbers may settle after the window's last resize: they are
  // asked again as the part shown changes (see watch).
  const shapeNow = () => { const v = window.visualViewport; return innerWidth + (v ? `@${v.width.toFixed(1)}x${v.scale.toFixed(3)}` : ""); };
  let shapeSeen = "", shapeSince = -Infinity, waitingSince = 0, askedAt = 0, stillTimer = 0;
  function noteShape() {
    const now = shapeNow();
    if (now !== shapeSeen) { shapeSeen = now; shapeSince = performance.now(); }
  }
  function heldStill() {
    noteShape();
    const t = performance.now();
    if (shapeSince === -Infinity) return true;
    if (t - askedAt > 500) waitingSince = t;  // (a wait of its own, not the last one asked again)
    askedAt = t;
    const [still, least] = scales().view < 0.99 * pageZoom ? [150, 0] : [600, 1200];
    if ((t - shapeSince >= still && t - waitingSince >= least) || t - waitingSince > 3000) return true;  // (one that keeps changing is taken as it is)
    clearTimeout(stillTimer);
    stillTimer = setTimeout(consider, Math.min(100, Math.max(16, still - (t - shapeSince), least - (t - waitingSince))));  // (asked again when due)
    return false;
  }

  // A page in its own layout on a window with no strip (the unfolded screen) keeps it while it is hidden and through a
  // size that doesn't last, as a widened page keeps its widening (see passing): as Safari goes to the background iOS
  // lays the page out at other sizes to picture it, the folded screen's among them on the unfolded phone, and the page,
  // nothing holding it, was widened for the picture at once. Safari came back to the unfolded window with the folded
  // screen's tag on the page, 466 across a window 867 wide, until the page was let go again a moment later, slid
  // sideways by then (his log, 12-08, the page let go on the unfolded screen at 35.6s: "45.7s apply right w466 h438",
  // "52.1s restore", and again at 62.4s and 68.9s, each time Safari was left for some seconds; scrollX 57 after). So a
  // page a look in view has found with no strip is not widened while it is hidden, and a strip read on the folded
  // screen's side then must read the same a moment later in a frame Safari draws: it draws none for a page in the
  // background, and tells the page of its window's size before a frame (the sizes may come before the page is said to
  // be hidden, see unzoom). Folding the phone widens the page that moment later. A page as it first comes goes by what
  // it finds, and one beside another window waits as that window does (see heldStill).
  const STAY = 200;
  let stayFor = "", stayNo = 0, staying = false, stayed = false;  // the strip waited on; which wait; whether it runs; a frame after it is being drawn
  function lasts(s) {
    const now = `${s.side} ${s.width} ${Math.round(s.gap)}`;
    if (stayed && now === stayFor) return true;
    if (staying && now === stayFor) return false;
    stayFor = now;
    staying = true;
    const mine = ++stayNo;
    setTimeout(() => requestAnimationFrame(() => {
      if (stayNo !== mine) return;
      staying = false;
      stayed = true;
      try { consider(); } finally { stayed = false; }
    }), STAY);
    return false;
  }
  const noStay = () => { stayFor = ""; staying = false; stayNo++; };
  // Should Safari still draw the page that moment after the picture's size has come, the page is widened for it all
  // the same, and said to be hidden only then (how long before the sizes may come isn't known; the wait of a turn, 0.75
  // seconds, has kept a widened page through Safari's leaving, see lasting). So a page said to be hidden within a
  // second of being widened so takes its own layout back there, out of view (as a page asleep does, see sleep), and is
  // widened as it shows again where the screen is the folded one after all.
  const SOON = 1000;
  let plainAt = 0;  // when the page was widened out of its own layout on a window with no strip, if it was
  function takenBack() {
    if (!strip || !plainAt || performance.now() - plainAt > SOON) return false;
    restore();
    plain = true;
    return true;
  }

  const sameTag = (a, b) => [...parse(a)].sort().join() === [...parse(b)].sort().join();

  // A page may put in a copy of its head as it was: Turbo (GitHub's) keeps snapshots of the page, our tag in them as it
  // was, and puts one's head in again going from one tab to the next and coming back. A new tag saying what ours said
  // was taken for the page's own new content: the page was let go, that tag still saying ours, so it stayed laid out
  // across the screen with nothing held, and went sideways under a finger (GitHub's insights tabs, his recording,
  // 11-03). What ours said stands for the page's own content it was written for: a tag saying it is the page's own tag,
  // and takes ours or gets its own back; a copy of our own tag (see ownTag) goes.
  const theirs = (c) => (wrote.has(c) ? wrote.get(c) : fromOurs(c) ?? c);
  function theirsBack() {
    for (const t of document.querySelectorAll('meta[name="viewport" i]')) {
      if (t === own) continue;
      const c = t.getAttribute("content") || "";
      if (t.getAttribute(MARK) === "viewport") t.remove();
      else if (theirs(c) !== c) t.setAttribute("content", theirs(c));
    }
  }

  // A page may edit the tag it finds instead of writing one of its own: it reads what the tag says, ours while the page
  // is widened, and writes that back with a word of its own added or changed (Google's search page adds
  // interactive-widget two seconds in, as its search box loads). Taken for the page's own new content, our width in
  // it, that let the page go while the tag still widened it: it stayed laid out across the screen with nothing fitted,
  // the sign-in circle and each result's ⋮ back under the strip a moment after the page came (his recording, 12-18).
  // A numeric width on its own can be the page's fixed layout. Match it together with the fitted height
  // when available, so a page can still edit or reformat the scale on a copy of our tag. Without a height,
  // require the scale directives to match too.
  const OURS = ["width", "height", "initial-scale", "minimum-scale"];
  function fromOurs(c) {
    const m = parse(c);
    for (const [w, base] of [...wrote].reverse()) {
      const o = parse(w);
      const same = (k) => m.get(k) === o.get(k);
      if (!(o.has("height") ? same("width") && same("height") : OURS.every(same))) continue;
      const own = parse(base);
      let edited = false;
      for (const k of new Set([...o.keys(), ...m.keys()])) {
        if (OURS.includes(k) || m.get(k) === o.get(k)) continue;
        if (m.has(k)) own.set(k, m.get(k));
        else own.delete(k);
        edited = true;
      }
      return edited ? [...own].map(([k, v]) => (v ? `${k}=${v}` : k)).join(", ") : base;
    }
    return null;
  }

  function consider() {
    for (const t of document.querySelectorAll(`meta[${MARK}="viewport"]`)) if (t !== own) t.remove();  // (a copy, see theirs)
    if (yielded || (asleep && document.visibilityState === "hidden")) return;
    let tag = viewportTag();
    // A page that takes its tag out and puts none in (GitHub's, coming back to a page Turbo kept, see theirs) leaves
    // Safari going by the last one it read, ours: let go there, the page stayed widened with nothing held. Its tag goes
    // back in as it was.
    if (!tag && meta && orig !== null && !meta.isConnected) (document.head || document.documentElement).appendChild((tag = meta));
    if (own) {
      // (see ownTag) The page's tags keep what it writes in them, and ours carries the page's own content widened.
      theirsBack();
      if ((!own.isConnected || own.getAttribute("content") !== ours) && !rewrote()) return;  // (the page took ours, or wrote on it)
      if (tag !== meta) { meta = tag; if (meta) metaWatch.observe(meta, { attributes: true, attributeFilter: ["content"] }); }
      const content = meta ? meta.getAttribute("content") || "" : "";
      if (!meta || !fitsPhone(content)) { restore(); return; }
      if (content !== orig) { orig = content; ours = widened(orig, strip); }
      const s = passing() ? strip : detect();
      if (!s) { restore(); return; }
      if (refit(s)) { if (otherKind(s)) afresh(); else apply(orig, s); return; }
      if (s.height && tagHeight(s.height) !== tagHeight(strip.height)) { strip.height = s.height; ours = widened(orig, strip); }
      lastOurs();
      return;
    }
    if (tag !== meta) {
      // A page that renders its head again (a framework taking the page over as it starts) puts in a new tag saying
      // what the old one said (or ours, see theirs): ours goes on it at once, and what was fitted stays. Taken down and
      // put back, the bars showed unfitted for a moment (the top of mlb.com flashing, openai.com jolting once loaded).
      const says = tag ? theirs(tag.getAttribute("content") || "") : "", again = !!(meta && orig !== null && tag && (sameTag(says, orig) || asWide(says)));
      if (meta && orig !== null && !again) restore();
      if (again && meta.isConnected) others.set(meta, orig);  // (still there: it carries ours, and gets its own back)
      meta = tag;
      if (meta) metaWatch.observe(meta, { attributes: true, attributeFilter: ["content"] });
      if (again) rewrite(says);
    }
    if (!meta) return;
    let content = meta.getAttribute("content") || "";
    if (orig !== null && content === ours) {
      // A page may have more than one viewport tag (one in the page, one its script adds or rewrites later), and Safari
      // goes by the one it read last: each of them carries ours, and one the page writes to again gets ours back.
      for (const [t] of others) if (!t.isConnected) others.delete(t);
      for (const t of document.querySelectorAll('meta[name="viewport" i]')) {
        const c = t.getAttribute("content") || "";
        if (t === meta || c === ours) continue;
        if (others.has(t) && !rewrote()) return;
        if (!others.has(t)) metaWatch.observe(t, { attributes: true, attributeFilter: ["content"] });
        others.set(t, theirs(c));
        t.setAttribute("content", ours);
      }
      if (passing()) return;
      const s = detect();
      if (!s) restore();
      else if (refit(s)) { if (otherKind(s)) afresh(); else apply(orig, s); }
      else if (s.height && tagHeight(s.height) !== tagHeight(strip.height)) {
        // Safari's bars grew or shrank: the page keeps its width and follows the height.
        const was = ours;
        strip.height = s.height;
        ours = widened(orig, strip);
        meta.setAttribute("content", ours);
        for (const [t] of others) if (t.getAttribute("content") === was) t.setAttribute("content", ours);
      }
      return;
    }
    if (orig !== null && theirs(content) === orig) {
      // The page put its own content back (some do whenever the window resizes), or ours from before (see theirs): ours
      // goes straight back, before Safari lays the page out again, and what was fitted to it stays.
      if (rewrote()) meta.setAttribute("content", ours);
      return;
    }
    if (orig !== null && asWide(theirs(content))) {
      // The page edited ours (see fromOurs), or wrote its tag anew: what it says now is its own content, and ours, written
      // for that, goes back on. The width and scales ours sets stay as they were, so what was fitted stays too. (DC's page
      // to write a post on writes its tag anew a second in, to stop a zoom: let go and widened again for that, all that
      // had been put in place stood under the strip for a sixth of a second, 12-27.)
      if (rewrote()) rewrite(theirs(content));
      return;
    }
    if (orig !== null) {
      // The page wrote itself another layout: that is its own content now.
      orig = null;
      unfix();
    }
    if (theirs(content) !== content) { theirsBack(); content = meta.getAttribute("content") || ""; }  // (ours, see theirs)
    // A page that was widened and will not be widened again for what it wrote is let go: left with the strip still
    // counted as there, a page that had written itself a width of its own (a switch to its desktop layout), or one
    // that wrote its tag anew with no strip there any more, kept the mark on <html> and its vw units counted across
    // the folded screen, and had its bars ended at a strip in a layout that was never widened, until its tag changed
    // again. (Its other tags get their own content back; what it wrote on this one is read again after them, the
    // last word. Beside another window that has not yet held still it is asked again within the second, see heldStill.)
    const letGo = () => {
      if (!strip) return;
      const more = others.size;
      restore();
      if (more && meta.isConnected) meta.setAttribute("content", content);
    };
    if (!fitsPhone(content)) { letGo(); return; }
    const s = detect(), seen = document.visibilityState !== "hidden";
    if (!s) { letGo(); if (seen) plain = true; noStay(); tuckSoon(); return; }
    if (plain && (!seen || (s.side !== "both" && (!fillsScreen() || !lasts(s))))) return;  // (see lasts, takenBack)
    if (s.side !== "both" || heldStill()) apply(content, s);
  }

  // Whether a page saying so is widened as it is now: laid out for the phone's width, whatever else it says.
  const asWide = (content) => !!strip && fitsPhone(content);
  // What the page says anew taken for its own content, ours written for it, on each of its tags that carries ours.
  function rewrite(content) {
    const was = ours;
    orig = content;
    ours = widened(orig, strip);
    meta.setAttribute("content", ours);
    for (const [t] of others) if (t !== meta && t.getAttribute("content") === was) t.setAttribute("content", ours);
  }

  // A page that keeps putting its own content back on its tag, over and over at once, gets it to keep (see ownTag):
  // false once it has. One that keeps writing on ours as well is left as it wants rather than the two going back and
  // forth without end.
  function rewrote() {
    const now = performance.now();
    rewrites = rewrites.filter((t) => now - t < 1000).concat(now);
    if (rewrites.length < (own ? 5 : 3)) return true;
    if (!own && meta && strip) { ownTag(); return false; }
    yielded = true;
    if (own) {
      own.remove();
      own = null;
      if (meta) meta.setAttribute("content", meta.getAttribute("content") || "");  // (the page's own, read again)
    }
    for (const [t, c] of others) if (t.getAttribute("content") === ours) t.setAttribute("content", c);
    others.clear();
    theirsBack();
    orig = null;
    ours = "";
    strip = null;
    unfix();
    wholeScreen();
    guardEdge();
    ownBar(false);
    document.documentElement.removeAttribute(MARK);
    scriptWidth(null);
    return false;
  }

  // A page that writes its own content back on its tag as soon as it finds ours there (a script that looks at the tag
  // whenever the window resizes, sets it again and has the page resize once more, as samsung.com's does) would go back
  // and forth with us without end: its tags keep its own content, and ours goes on a tag of our own that Safari reads
  // after them.
  function ownTag() {
    rewrites = [];
    for (const [t, c] of others) if (t.getAttribute("content") === ours) t.setAttribute("content", c);
    others.clear();
    if (meta.getAttribute("content") === ours) meta.setAttribute("content", orig);
    own = document.createElement("meta");
    own.setAttribute("name", "viewport");
    own.setAttribute(MARK, "viewport");
    lastOurs();
    metaWatch.observe(own, { attributes: true, attributeFilter: ["content"] });
  }

  // Ours is read last: after the page's tags, and again each time the page writes one of them.
  function lastOurs() {
    const all = document.querySelectorAll('meta[name="viewport" i]');
    if (!own.isConnected || all[all.length - 1] !== own) (document.head || document.documentElement).appendChild(own);
    own.setAttribute("content", ours);
    metaWatch.takeRecords();  // (its own)
  }

  function apply(content, s) {
    unfix();
    untuck();
    edgeNo++;  // (held where it is widened from here on, see leftEdge)
    plainAt = plain ? performance.now() : 0;
    plain = false;
    noStay();
    orig = content;
    strip = s;
    shape = screenShape();
    const was = ours;
    ours = widened(content, s);
    if (own) lastOurs();
    else {
      meta.setAttribute("content", ours);
      for (const t of document.querySelectorAll('meta[name="viewport" i]')) {
        const c = t.getAttribute("content") || "";
        if (t === meta || c === ours) continue;
        if (!others.has(t)) { others.set(t, theirs(c)); metaWatch.observe(t, { attributes: true, attributeFilter: ["content"] }); }
        else if (c !== was) others.set(t, theirs(c));  // (the page's own, written since)
        t.setAttribute("content", ours);
      }
    }
    document.documentElement.setAttribute(MARK, s.side);
    scriptWidth(s);
    wholeScreen();
    guardEdge();
    pin();
    // Safari lays the page out widened as soon as it is next read, before it draws it: beside another window the room is
    // handed down at once, so the colors are under the strips in the first frame drawn widened rather than a look later
    // (white under them for 0.15 seconds as Apple's page was widened, moved there from the full screen). The bars wait
    // for the look (see settle): Safari places fixed boxes against the wider page only a moment after. Only a page that
    // has loaded: one still coming waits for the look, as its scripts size what they lay out as it comes (handed down
    // before Samsung's banner had come in, the room left it as wide as the page when Samsung's script measured it, and
    // it was sized for that, half again as tall, its picture across the strips).
    if (s.side === "both" && document.body && document.readyState === "complete") {
      frozen = new Map();
      try { frame(); } finally { thaw(); }
      if (changes) changes.takeRecords();  // (its own restyling)
    }
    settle();
    if (s.side !== "both") firstFrame();  // (beside another window the room waits for the look, as above)
  }

  function restore() {
    const held = !!strip && !yielded && !(wide && touchedAt > wideSince);  // (see leftEdge)
    wide = false;
    if (own) {
      own.remove();
      own = null;
      if (meta && meta.isConnected) meta.setAttribute("content", meta.getAttribute("content") || "");  // (the page's own, read again)
    } else if (meta && orig !== null && meta.getAttribute("content") === ours) meta.setAttribute("content", orig);
    for (const [t, c] of others) if (t.getAttribute("content") === ours) t.setAttribute("content", c);
    others.clear();
    theirsBack();  // (and copies of ours)
    orig = null;
    ours = "";
    strip = null;
    unfix();
    wholeScreen();
    guardEdge();
    ownBar(false);
    document.documentElement.removeAttribute(MARK);
    scriptWidth(null);
    if (held) leftEdge();
    tuckSoon();
  }

  // A page let go may be left slid sideways, where its own layout runs past the window's edge. Widened, it is laid out
  // across the folded screen and held at the left edge of its own layout (see pin); let go on a window that isn't the
  // folded screen (the phone unfolded under it, or the folded screen's sizes read for a while on the unfolded one, see
  // lasts), Safari lays it out again for that window from where the widened one stood, and a page wider there than the
  // window ends at its right end. record.pt's own layout is 924 across the 867 that Safari's column of tabs leaves of
  // the unfolded screen (an image placed past its edge; so it is with the script off): widened and let go there, it
  // stood 57 to the left, its left end under the column (his log, 12-08: scrollX 0 as it was let go at 35.6s, 57 after
  // "45.7s apply right w466 h438" and "52.1s restore"; a reader's report, 12-08, "part of the website is hidden behind
  // Safari's left sidebar"). Nothing put it back: letting go gave the page its viewport tag back and left it where
  // Safari had it. And Safari brings a page it loads again back to where it stood, sideways too (iOS 27.1 in the
  // simulator: a page 57 wider than its window, scrolled to 57 and reloaded, is put at 57 again 1.7 seconds in), so a
  // refresh kept it there ("Refreshing does not resolve the issue"), and the script, which leaves a page on that
  // window alone, was nowhere in it by then. No finger can have slid a page that was held, so where it stands
  // sideways once its own viewport is back is the widening's doing: it is put back at its left edge, looked at in
  // each frame Safari draws for a second and a half after (none while it is hidden: from when it shows again), until
  // a finger comes down or the page is widened again, and no more than three times (a page that slides itself there
  // is left to it). Not a page that has yielded (it slides itself, or is wider than its window, see aside and pin),
  // nor one wider than the screen with a finger on it since it was (the reader has panned it), nor one zoomed into.
  // (By how far, not to where: see pin.)
  const EDGE_FOR = 1500;
  let edgeNo = 0;  // which letting go is being seen to
  function leftEdge() {
    const mine = ++edgeNo, since = performance.now();
    let shown = 0, last = 0, puts = 0;
    requestAnimationFrame(function look(t) {
      if (mine !== edgeNo || strip || touching || touchedAt > since || zoomed()) return;
      if (last) shown += Math.min(t - last, 50);
      last = t;
      if (Math.abs(scrollX) > 0.5) {
        if (++puts > 3) return;
        scrollBy({ left: -scrollX, top: 0, behavior: "instant" });
      }
      if (shown < EDGE_FOR) requestAnimationFrame(look);
    });
  }

  // ---------- the unfolded screen with Safari's column of tabs ----------

  // Across the unfolded screen Safari may keep a column of tabs down its left side, as wide as its strip (84 of the
  // window's 951 points), and lays the page out in the 867 right of it. That window is not widened and its page is the
  // page's own. But the column is glass over the page as the strip is: a page slid sideways there has its left end
  // under it, and a page slides wherever its own layout is wider than the window. record.pt's is, with the script or
  // without it: its banner's picture is placed past the banner's right end (absolute, right -623px), 924 across the
  // 867, so the page could stand 57 to the left, its logo and its first words under the column ("part of the website
  // is hidden behind Safari's left sidebar", a reader's report, 12-08; his own look with Userscripts off, the same
  // day: "userscripts를 꺼도 저 그 문제 배너의 아이콘이 튀어나오는건 똑같음 사이드바가 있는경우", "걍 저 아이콘이
  // 들어가게 만들어야할지도"). So in that window alone, a page that fits it but for boxes placed out of the flow that
  // stick out past its right edge has those brought in by as much as they stick out (by translate: the page's own
  // placing stands), and has nowhere left to slide. Only where that is all of it: a page with anything else past
  // that edge (a table, a line of code, a picture in its flow) is one to be panned and has nothing written on it, and
  // one still wider than the window after gets everything back as it was. Left as they are: a box held in one that clips or scrolls it sideways (a carousel's slides, a map's tiles), one
  // wholly past the edge (a drawer kept there to slide in), one wider than the window, one the page moves itself (its
  // own translate, an animation), a page read right to left, and a page that clips its own width. The window is told
  // by what no other gives: the screen read turned sideways, the window wider than that screen's longer side (the
  // unfolded screen reads as the folded one, see lasting), and the part shown a strip's width short of the window.
  // Without the column the page slides under nothing of Safari's, and is left to it; so is any other phone. Nothing
  // is done to a page zoomed into or under a finger (it is looked at again after), and the viewport tag is never
  // touched here: a pinch and a double tap zoom as ever.
  const tucked = new Map();  // box -> [its own inline translate, its priority, ours as it reads back, whether it had a style attribute]
  let tuckSeen = "", tuckTimer = 0, tuckSizes = null;  // the widths it was last looked over at; a look that is due; the watch on the page's size
  function column() {
    if (strip || (dbg && dbg.strip)) return false;
    const type = (screen.orientation && screen.orientation.type) || "";
    if (!type.startsWith("landscape") || innerWidth <= windowHeight()) return false;
    if (!(outerWidth > Math.max(screen.width, screen.height) + 1)) return false;
    const gap = outerWidth - scales().shown;
    return gap >= STRIP[0] && gap <= STRIP[1];
  }
  // (A page that eases every change of a box's style would ease this one in over a while: it is there at once.)
  const atOnce = (el) => { try { for (const a of el.getAnimations()) if (a.transitionProperty === "translate") a.finish(); } catch (e) {} };
  function untuck() {
    for (const [el, [value, priority, mine, had]] of tucked) {
      if (styleOf(el, "translate") !== mine) continue;  // (the page has written its own since)
      if (value) el.style.setProperty("translate", value, priority);
      else el.style.removeProperty("translate");
      if (!had && el.getAttribute("style") === "") el.removeAttribute("style");
      atOnce(el);
    }
    tucked.clear();
    tuckSeen = "";
  }
  function tuckSoon() {
    if (tuckTimer) return;
    tuckTimer = setTimeout(() => { tuckTimer = 0; requestAnimationFrame(tuck); }, 100);
  }
  function tuck() {
    const root = document.documentElement, body = document.body;
    if (!root || !body) return;  // (a page still coming is looked over as it comes: it can be slid, and Safari slides one it loads again, before it is all there)
    if (strip || yielded || !window.visualViewport) { untuck(); return; }
    if (zoomed()) return;
    if (touching) { tuckSoon(); return; }
    if (!column()) { untuck(); return; }
    // (From here on, in this window, a page that grows or shrinks is looked over again: what a script puts in it comes with no word.)
    if (!tuckSizes && window.ResizeObserver) (tuckSizes = new ResizeObserver(tuckSoon)).observe(body);
    const cw = root.clientWidth, x = scrollX;
    const widths = () => `${root.clientWidth} ${root.scrollWidth} ${tucked.size}`;
    // (Looked over at these widths already, and what was brought in still ends at the window's edge.)
    if (widths() === tuckSeen && [...tucked.keys()].every((el) => el.isConnected && Math.abs(el.getBoundingClientRect().right + x - cw) <= 1)) return;
    untuck();
    const fits = () => root.scrollWidth <= cw + 0.5;
    if (!fits() && !clips(root) && !clips(body) && getComputedStyle(root).direction !== "rtl" && getComputedStyle(body).direction !== "rtl") {
      const out = [];
      let more = false;  // something else runs past the edge: the page is wider than the window by more than these
      const look = (el) => {
        for (const c of el.children) {
          const cs = getComputedStyle(c);
          if (cs.display === "none" || cs.position === "fixed") continue;  // (a fixed box adds nothing to the page's width)
          const r = c.getBoundingClientRect(), over = r.right + x - cw;
          if (cs.position === "absolute" && over > 0.5) {
            if (r.width > 0 && r.height > 0 && r.width <= cw && r.left + x < cw - 1 && cs.visibility === "visible" && cs.translate === "none" && !(c.getAnimations && c.getAnimations().length)) out.push([c, over]);
            else if (r.width > 0 && r.height > 0) more = true;
            continue;
          }
          if (over > 0.5 && r.width > 0 && r.height > 0) { more = true; return; }
          if (cs.overflowX !== "visible") continue;  // (it holds what is in it)
          look(c);
          if (more) return;
        }
      };
      look(body);
      if (!more) for (const [el, over] of out) {
        const value = el.style.getPropertyValue("translate"), priority = el.style.getPropertyPriority("translate"), had = el.hasAttribute("style");
        el.style.setProperty("translate", `${-over}px`, "important");
        tucked.set(el, [value, priority, styleOf(el, "translate"), had]);
        atOnce(el);
      }
      if (!fits()) untuck();
      else if (Math.abs(scrollX) > 0.5) scrollBy({ left: -scrollX, top: 0, behavior: "instant" });  // (nowhere to stand slid any more)
    }
    tuckSeen = widths();
  }
  // What changes how wide the page is without the window changing: a picture or a font that comes, the page shown
  // again; and a page found slid sideways is looked over at once.
  function tuckWatch() {
    document.addEventListener("DOMContentLoaded", tuckSoon);
    document.addEventListener("load", tuckSoon, true);
    addEventListener("pageshow", tuckSoon);
    addEventListener("scroll", () => { if (!strip && Math.abs(scrollX) > 0.5) tuckSoon(); }, { passive: true });
    if (document.fonts) document.fonts.addEventListener("loadingdone", tuckSoon);
  }

  // Once the reader has zoomed a page (a pinch, or a double tap, which Safari answers on a page whose viewport tag
  // gives its width as a number, as a widened page's does), WebKit no longer puts it back at the scale its tag asks for
  // when the window changes size: it keeps the same share of the page's width in view, and a page Safari loads again
  // from where it was (after dropping it in the background, say) keeps that too. Widened, that share is only the part
  // the strip leaves clear, 382 of 466 upright, and as Safari goes to the background iOS lays the page out at other
  // sizes to picture it for the app switcher; kept across those, the share can bring the page back zoomed in, by up to
  // the screen over that part. So a page the reader has zoomed gets its own viewport back while it is hidden, in view
  // as wide as it is laid out, and is widened again as it shows (see shows).
  function sleep() {
    if (!strip || !scaled || zoomed()) return;
    asleep = true;
    restore();
  }

  // Safari may lay the page out at those sizes before it says the page is hidden, though: the page came back zoomed in
  // all the same, by 1.22 (his recording, 11-02), no finger on it. A viewport tag the page writes keeps the reader's
  // scale too (WebPage::viewportConfigurationChanged), but for one at the tag's least, which goes to the new tag's least.
  // So a page zoomed in with no finger on it gets ours written twice at once: first with its least a little over the
  // scale shown, which takes the page there, then as it was, which takes it on to the least, as the reader left it.
  // Safari draws neither in between. A page the reader never zoomed may be zoomed in so too: a Naver page went to 1.22
  // as Safari went to the background, its keyboard up, and came back so (his screenshot, 11-03). And one that comes
  // back zoomed in with none of the reader's zoom on it, Safari having zoomed it while it was hidden, is put back as it
  // shows. A double tap or a pinch zooms as ever.
  function unzoom() {
    const t = own || meta;
    if (!t || !ours || t.getAttribute("content") !== ours) return;
    const m = parse(ours), least = Math.min(5, Math.round((scales().pinch * 1.25 + 0.05) * 1000) / 1000);
    m.set("minimum-scale", String(least));
    m.set("maximum-scale", "5");
    m.set("user-scalable", "yes");
    t.setAttribute("content", [...m].map(([k, v]) => (v ? `${k}=${v}` : k)).join(", "));
    t.setAttribute("content", ours);
    metaWatch.takeRecords();  // (its own)
  }

  // ---------- the screen's width in CSS units ----------

  // Safari counts vw (and dvw, svw, lvw) in the part of the screen its strip leaves clear, 382 upright, not in the page
  // it lays out under the strip: what a page sizes to the screen's width with them (an app's frame at 100vw, a grid's
  // column that may grow to 100vw, a pager's panes) stays that much narrower, and the strip's part of the screen is
  // left empty (LinkedIn's feed, mlb.com) or a pane never lines up (chatgpt.com pulling sideways). While the page is
  // widened its lengths in those units count the whole screen instead: each becomes calc(N * var(--duowide-vw, 1vw)), the
  // variable set in a sheet of ours, and gone when the page is not widened, the page's own unit back. They are
  // rewritten where they are, in the page's own sheets and style attributes; a sheet from another site, which the page
  // may not read, is fetched again where that site allows it, and those of its rules are laid over it in our sheet.
  const VW = /(?<![\w.#/"'-])(-?(?:\d*\.)?\d+)([dsl]?vw)\b/gi;
  const hasVW = (s) => { VW.lastIndex = 0; return VW.test(s); };
  const inScreen = (value) => value.replace(VW, (_, n, unit) => `calc(${n} * var(--duowide-vw, 1${unit}))`);
  const counted = new WeakSet();     // rules rewritten (or with nothing to rewrite)
  let sheetSizes = new WeakMap();    // sheet -> how many rules it had when last read
  const fetched = new WeakSet();     // sheets the page may not read, fetched again (or being, or not to be had)
  const unfetched = new WeakSet();   // of those, ones the page's own way could not fetch, not tried the Userscripts way
  const laidOver = [];               // [sheet, its rules in vw, rewritten]
  let screenSheet = null, screenStyle = null, screenText = null;
  let inVW = false;                  // whether any of these was rewritten

  // A rule's or an element's declarations, [property, value, priority], from its CSS text.
  function declarations(css) {
    const out = [];
    let depth = 0, quote = "", from = 0;
    for (let i = 0; i <= css.length; i++) {
      const ch = css[i];
      if (quote) { if (ch === "\\") i++; else if (ch === quote) quote = ""; continue; }  // (a backslash takes what follows it: "\\" ends at its second quote)
      if (ch === '"' || ch === "'") quote = ch;
      else if (ch === "(") depth++;
      else if (ch === ")") depth--;
      else if (i === css.length || (ch === ";" && depth <= 0)) {
        const d = css.slice(from, i), c = d.indexOf(":");
        from = i + 1;
        if (c < 1) continue;
        const v = d.slice(c + 1).trim(), important = /!\s*important$/i.test(v);
        out.push([d.slice(0, c).trim(), important ? v.replace(/!\s*important$/i, "").trim() : v, important ? "important" : ""]);
      }
    }
    return out;
  }
  // (Not a picture's address: relative to a sheet from elsewhere, it would point somewhere else from ours. Nor the size
  // of words: they are laid out in the part the strip leaves clear, so a title sized in vw keeps the size Safari gives
  // it rather than growing with the whole screen, and breaking onto more lines there.)
  const rewritable = (p, v) => hasVW(v) && !/^(font|font-size|line-height|letter-spacing|word-spacing)$/i.test(p) && !v.includes("--duowide-vw") && !/url\(/i.test(v);

  function wholeWidth(style) {
    const css = style.cssText, was = [];
    if (hasVW(css)) for (const [p, v, important] of declarations(css)) if (rewritable(p, v)) { style.setProperty(p, inScreen(v), important); was.push([p, v, important, style.getPropertyValue(p)]); inVW = true; }
    return was;
  }
  const ownWidths = new WeakMap();  // element -> what its style said in vw before that: [name, value, mark, what we made of it]

  function countRules(rules) {
    for (const r of rules) {
      if (!shift && counted.has(r)) continue;
      if (r.style && !counted.has(r)) { counted.add(r); wholeWidth(r.style); }
      if (r.media && shift) move(r.media);  // (@media, @import)
      if (r.cssRules) countRules(r.cssRules);
      else if (r.styleSheet) countSheet(r.styleSheet);  // (@import)
    }
  }

  function countSheet(sheet) {
    let rules;
    try { rules = sheet.cssRules; } catch (e) { refetch(sheet); return; }
    if (!rules || sheetSizes.get(sheet) === rules.length) return;  // (a page's script adds rules to its sheets as it goes)
    sheetSizes.set(sheet, rules.length);
    countRules(rules);
  }

  // The rules among these that hold lengths in vw, with only those declarations, rewritten, in the conditions they had.
  function overText(rules) {
    let css = "";
    for (const r of rules) {
      if (r.type === 6) continue;  // (@page)
      if (r.type === 7) { if (hasVW(r.cssText)) css += inScreen(r.cssText); continue; }  // (@keyframes go whole: the last of a name counts)
      let own = "";
      if (r.style) for (const [p, v, important] of declarations(r.style.cssText)) if (rewritable(p, v)) own += `${p}:${inScreen(v)}${important ? " !important" : ""};`;
      const inner = r.cssRules ? overText(r.cssRules) : "";
      if (!own && !inner) continue;
      css += `${r.selectorText !== undefined ? r.selectorText : r.cssText.slice(0, r.cssText.indexOf("{")).trim()}{${own}${inner}}`;
    }
    return css;
  }

  // A sheet's text, fetched again: by the page, where the site it is on allows that, and otherwise (with `gm`) the way
  // Userscripts fetches for a script, which no site's headers hold back (Naver's and dcinside's sheets come with no CORS
  // header). That way is taken only where the text is needed beside another window, for the sheet's media conditions
  // (see moveMedia): elsewhere it would fetch a page's main sheets once more on every page, for its lengths in vw only.
  function fetchText(url, gm) {
    return fetch(url, { mode: "cors", credentials: "omit" }).then((r) => (r.ok ? r.text() : null), () => null).then((text) => {
      if (text !== null || !gm || !/^https?:/i.test(url) || typeof GM === "undefined" || !GM || typeof GM.xmlHttpRequest !== "function") return text;
      return new Promise((resolve) => {
        let done = false;
        const finish = (v) => { if (!done) { done = true; resolve(v); } };
        const got = (r) => {
          const raw = r && (typeof r.responseText === "string" ? r.responseText : r.response);
          finish(r && r.status >= 200 && r.status < 300 && typeof raw === "string" ? raw : null);
        };
        try {
          const req = GM.xmlHttpRequest({ url, method: "GET", timeout: 15000, onload: got, onerror: () => finish(null), ontimeout: () => finish(null) });
          if (req && typeof req.then === "function") req.then(got, () => finish(null));
        } catch (e) { finish(null); }
      });
    });
  }

  function refetch(sheet) {
    if (fetched.has(sheet) && !(shift && unfetched.has(sheet))) return;  // (one tried only the page's way: now the other)
    fetched.add(sheet);
    unfetched.delete(sheet);
    // (Its media conditions, see moveMedia: its text, to stand in for it, where it names widths. One that a sheet
    // imports has no place of its own to stand in, and keeps its own, as does one not to be had.)
    const unknown = () => sheetMedia.set(sheet, null);
    if (!sheet.href || !/^(https?|data|blob):/i.test(sheet.href)) { unknown(); return; }
    const gm = !!shift;
    fetchText(sheet.href, gm).then((text) => {
      if (text === null) { unknown(); if (!gm) unfetched.add(sheet); return false; }
      const copy = new CSSStyleSheet();
      copy.replaceSync(text);  // (without its @import rules, which a sheet made this way does not take)
      const widths = /@import[^;]*\bwidth\b/i.test(text) || setsWidths(copy.cssRules);
      sheetMedia.set(sheet, !widths ? false : sheet.ownerNode ? absolute(text, sheet.href) : null);
      const over = hasVW(text) ? overText(copy.cssRules) : "";
      if (over) { laidOver.push([sheet, over]); inVW = true; }
      wholeScreen();
      return standIns.has(sheet);
    }).catch(() => { unknown(); return false; }).then((laid) => {
      // Standing in, it lays the page out anew (m.naver.com's feed, set out for a tablet until then, in one column): as
      // when the phone turns, what was fitted to the layout before starts again, at once, and the page's scripts are
      // told of it as a resize, to measure what they lay out by script again (dcinside's carousels kept a tablet's
      // slides). (Room given for good to words then under the strip would stay, and cut short words that no longer are.)
      if (!laid || !strip) return;
      if (keepers.size || fixed.size || insets.size) { unfix(); refix(true); }
      tell();
    });
  }

  // ---------- the screen's width in media queries ----------

  // Beside another window the page is laid out two strips wider than the part shown (see beside), and its media
  // queries go by the width it is laid out in: 718 where Safari lays it out in 500, past a tablet's breakpoints (576,
  // 600, 640). The part shown then held the page laid out for a tablet, and Wikipedia's tables, no longer in boxes of
  // their own that scroll, ran on past its end. While the page is laid out that way, the widths its media conditions
  // name are moved up by the two strips, so they choose what they choose in Safari's own layout: in the page's own
  // sheets, where they are; a sheet from another site, which the page may not read, is fetched again where that site
  // allows it and stands in for it, moved; and what the page's scripts ask matchMedia is moved too (see PAGE_WIDTH). A
  // sheet that can be read neither way keeps its own conditions while the rest are moved: held back for one, Korean
  // Wikipedia, whose gadgets' sheet comes from its desktop address, went on laying its tables out for a tablet.
  const SHIFT = MARK + "-shift";  // on <html> while they are moved: by how many CSS pixels (see PAGE_WIDTH)
  let shift = 0;                  // CSS pixels the page's media conditions are moved up by
  let looked = new WeakSet();     // media lists moved (or with no width to move)
  const moved = new Map();        // media list -> its own text
  const sheetMedia = new WeakMap();  // sheet the page may not read -> its text, if it sets out widths; false; null (not to be had)
  const standIns = new Map();     // such a sheet -> our <style> standing in for it
  // A media condition with the widths it names moved up by d CSS pixels (an em there is always 16 of them), a width
  // worked out with calc() as a whole (Wikipedia's (max-width: calc(640px - 1px)), which reads back as calc(639px)).
  // (It goes into the page too, so it keeps to itself.)
  function movedText(text, d) {
    return text.replace(/\(((?:[^()]|\([^()]*\))*)\)/g, (all, inner) => (!/(^|[^\w-])(min-|max-)?width\b/i.test(inner) ? all :
      "(" + inner.replace(/calc\(([^()]*)\)|(-?(?:\d*\.)?\d+)(px|r?em)\b/gi, (_, sum, n, u) =>
        sum !== undefined ? `calc(${sum} + ${d}px)` : +(+n + (/px/i.test(u) ? d : d / 16)).toFixed(4) + u) + ")"));
  }
  function move(list) {
    if (looked.has(list)) return;
    looked.add(list);
    const own = list.mediaText, text = movedText(own, shift);
    if (text === own) return;
    try { list.mediaText = text; moved.set(list, own); } catch (e) { /* (one that can't be written) */ }
  }
  // Whether rules hold a media condition that names a width.
  function setsWidths(rules) {
    for (const r of rules) {
      if (r.media && movedText(r.media.mediaText, 1) !== r.media.mediaText) return true;
      if (r.cssRules && setsWidths(r.cssRules)) return true;
    }
    return false;
  }
  // A sheet's text with the addresses in it made whole, to mean the same from the page.
  function absolute(css, base) {
    const whole = (u) => { try { return new URL(u, base).href; } catch (e) { return u; } };
    return css.replace(/url\(\s*(['"]?)(.*?)\1\s*\)/gi, (all, q, u) => (/^(data:|#|$)/i.test(u) ? all : `url(${q}${whole(u)}${q})`))
      .replace(/@import\s+(['"])(.*?)\1/gi, (_, q, u) => `@import ${q}${whole(u)}${q}`);
  }
  // Our copy of a sheet the page may not read, moved, in its place: right after it, and the page's own turned off.
  function standIn(sheet, text) {
    const owner = sheet.ownerNode;
    if (!owner || owner.nodeType !== Node.ELEMENT_NODE || !owner.isConnected) return false;
    const el = document.createElement("style");
    el.setAttribute(MARK, "media");
    if (owner.getAttribute("media")) el.setAttribute("media", owner.getAttribute("media"));
    if (owner.nonce) el.nonce = owner.nonce;  // (a page whose policy lets in only the styles it marks)
    el.textContent = text;
    owner.after(el);
    let rules = null;
    try { rules = el.sheet && el.sheet.cssRules; } catch (e) { /* (none) */ }
    if (!rules || !rules.length) { el.remove(); return false; }  // (kept out by the page's policy)
    sheet.disabled = true;
    standIns.set(sheet, el);
    return true;
  }
  function moveBy(d) {
    for (const [list, own] of moved) try { list.mediaText = own; } catch (e) { /* (gone with its rule) */ }
    moved.clear();
    for (const [sheet, el] of standIns) { el.remove(); sheet.disabled = false; }
    standIns.clear();
    looked = new WeakSet();
    sheetSizes = new WeakMap();  // (each sheet read again, see countSheet)
    shift = d;
    const root = document.documentElement;
    if (d) { root.setAttribute(SHIFT, String(d)); inPageOnce(); } else root.removeAttribute(SHIFT);
  }
  // Moved while the page is laid out beside another window: its own sheets at once, one from elsewhere once it is
  // fetched again and stands in.
  function moveMedia(live) {
    const d = strip && strip.side === "both" ? strip.full - Math.round(strip.full - 2 * strip.gap) : 0;
    if (d !== shift) moveBy(d);
    for (const [sheet, el] of standIns) if (!live.has(sheet)) { el.remove(); standIns.delete(sheet); }  // (the page took its sheet out)
    if (shift) for (const sheet of live) {
      const text = sheetMedia.get(sheet);
      if (typeof text === "string" && !standIns.has(sheet) && !sheet.disabled && !standIn(sheet, text)) sheetMedia.set(sheet, null);
    }
  }

  // A component that keeps its sheets inside it (an open shadow root's own and adopted ones: Reddit's cookie notice laid
  // itself out for a tablet) is moved too, as a look finds it.
  function moveShadows() {
    if (!shift) return;
    const find = (scope) => {
      for (const el of scope.querySelectorAll("*")) {
        const root = el.shadowRoot;
        if (!root) continue;
        for (const sheet of [...root.styleSheets, ...(root.adoptedStyleSheets || [])]) { move(sheet.media); countSheet(sheet); }
        find(root);
      }
    };
    find(document);
  }

  // Our sheet: 100vw to read as a length (see scales), the variable while the page is widened, and the rules laid over
  // sheets that are still there. With them, the scroll bars made clear while we draw our own (see ownBar), and words
  // kept at the size the page gives them: as Safari goes to the background, iOS lays the page out for a moment twice as
  // wide to picture it for the app switcher, and Safari enlarges the words of a page that hasn't said otherwise
  // (-webkit-text-size-adjust) in boxes wider than the screen, half again as big; enlarged like that, a page came back
  // with its words bigger than it left. (Each yields to the page's own setting.) And no ::backdrop for our boxes at the
  // strip's edge in the top layer (see topEdge). Beside another window, the vw counts the part shown, where the page
  // lays out what it shows, and <html> holds the room on both sides until a look hands it down (see frame). What lies
  // in a box given its room to be read in counts that part too, as in Safari's own layout, but not the box itself: one
  // 100vw wide would be narrower with it, and stand in the middle of the screen (joongang.co.kr's articles).
  function wholeScreen() {
    const live = new Set(document.styleSheets);
    moveMedia(live);
    const both = strip && strip.side === "both";
    const unit = dbg && dbg.vw ? dbg.vw : strip && (both ? strip.full - 2 * strip.gap : strip.full) / 100;  // (tests: a vw as Safari counts it, to see the difference)
    const text = `:root{${VIEW}:100vw}` + (strip ? `:root{--duowide-vw:${unit}px !important}:where(html[${MARK}]){-webkit-text-size-adjust:100%}` +
      `:where(html[${BAR}]){scrollbar-color:transparent transparent}:where(html[${BAR}]>body){scrollbar-color:auto}` +
      `[${MARK}=edge]::backdrop{display:none!important}[${READS}]>*{--duowide-vw:${(strip.full - strip.gap) / 100}px}` : "") +
      (both ? `html[${MARK}=both]:not([${FRAME}]){padding-left:${strip.gap}px!important;padding-right:${strip.gap}px!important;box-sizing:border-box!important}` : "") +
      laidOver.filter(([s]) => live.has(s) && !standIns.has(s)).map(([, over]) => over).join("");  // (one standing in is read itself)
    if (text !== screenText) {
      screenText = text;
      try {
        if (!screenSheet) screenSheet = new CSSStyleSheet();
        screenSheet.replaceSync(text);
      } catch (e) { screenSheet = null; }
    }
    try {
      if (screenSheet && !document.adoptedStyleSheets.includes(screenSheet)) document.adoptedStyleSheets = [...document.adoptedStyleSheets, screenSheet];
    } catch (e) { screenSheet = null; }
    if (!screenSheet) {  // (a browser that can't take a sheet that way gets an element)
      if (!screenStyle) { screenStyle = document.createElement("style"); screenStyle.setAttribute(MARK, "vw"); }
      if (screenStyle.textContent !== text) screenStyle.textContent = text;
      if (!screenStyle.isConnected && document.documentElement) document.documentElement.appendChild(screenStyle);
    }
    if (!strip) return;
    countSheets();
    for (const el of document.querySelectorAll(SIZED)) widthsOf(el);
  }
  const SIZED = "[style*='vw' i]";
  function countSheets() {
    for (const sheet of [...document.styleSheets, ...(document.adoptedStyleSheets || [])]) {
      if (sheet === screenSheet || (!shift && fetched.has(sheet))) continue;  // (ours; one the page may not read, see refetch)
      if (shift) move(sheet.media);
      countSheet(sheet);
    }
  }
  function widthsOf(el) {
    if (el.hasAttribute(MARK) || inWriting(el)) return;
    const was = wholeWidth(el.style);
    if (was.length) ownWidths.set(el, [...(ownWidths.get(el) || []), ...was]);
  }
  // Lengths in vw that come between two looks count the whole screen in the frame they come in, too: a rule that a script
  // puts into a sheet there already (a page made of components writes their styles so as it puts them in, and nothing
  // tells of it), and one in the style of a box it puts in or restyles. Until the next look they went by the part the
  // strip leaves clear: Musinsa's cards came in 112 wide and were 136 a quarter of a second later, each with its button
  // elsewhere, the last ones under the strip (12-27).
  const sized = new Map();  // box -> whether what it holds came in with it
  let sizedFrame = false;
  function newWidths(records) {
    for (const rec of records) {
      if (rec.attributeName === "style") { if (!sized.has(rec.target)) sized.set(rec.target, false); }
      else for (const n of rec.addedNodes) if (n.nodeType === Node.ELEMENT_NODE) sized.set(n, true);
    }
    if (sizedFrame) return;
    sizedFrame = true;
    beforeDrawn(() => {
      sizedFrame = false;
      const came = [...sized];
      sized.clear();
      if (!strip) return;
      countSheets();
      for (const [n, whole] of came) if (n.isConnected) for (const el of [...(n.matches(SIZED) ? [n] : []), ...(whole ? n.querySelectorAll(SIZED) : [])]) widthsOf(el);
      if (changes) changes.takeRecords();  // its own restyling
    });
  }

  // ---------- the screen's width in scripts ----------

  // Safari counts innerWidth too in the part of the screen its strip leaves clear, so a page's script that lays things
  // out by it goes by that part while the page's sheets, widened, go by the whole screen: at 75% zoom the sheets of
  // m.naver.com's feed set out two columns in the 621 pixels it is laid out in, and its script, reading 509, filled
  // only the first. While the page is widened, its scripts read innerWidth across the whole screen too. They run apart
  // from ours (Userscripts runs ours in a world of its own), so a few lines go into the page itself, as Userscripts
  // puts in a script that asks to run there, where the page lets inline scripts run: they scale the page's innerWidth
  // by the whole screen over the part shown, kept on <html>. A change of that is told to the page as a resize, as
  // Safari tells its own. And what the page asks matchMedia names its widths moved as its sheets' are (see
  // moveMedia), by as much as they are moved when it is answered: a list the page made before they were moved, or
  // keeps after, answers for the moment it is read, and tells its listeners when that answer changes, moved or not.
  const PAGE_WIDTH = `(() => {
    let o = window, d;
    while (o && !(d = Object.getOwnPropertyDescriptor(o, "innerWidth"))) o = Object.getPrototypeOf(o);
    if (d && d.get) Object.defineProperty(window, "innerWidth", { configurable: true, enumerable: d.enumerable, set: d.set, get() {
      const w = d.get.call(this), r = parseFloat(document.documentElement?.getAttribute("${RATIO}"));
      return r > 1 ? Math.round(w * r) : w;
    } });
    const ask = window.matchMedia, proto = window.MediaQueryList && MediaQueryList.prototype, moved = ${movedText};
    const matches = proto && Object.getOwnPropertyDescriptor(proto, "matches"), on = proto && Object.getOwnPropertyDescriptor(proto, "onchange");
    if (!ask || !matches || !on || !window.MediaQueryListEvent) return;
    const by = () => parseFloat(document.documentElement?.getAttribute("${SHIFT}")) || 0, add = EventTarget.prototype.addEventListener;
    const checks = new Set();
    new MutationObserver(() => { for (const check of checks) check(); }).observe(document.documentElement, { attributes: true, attributeFilter: ["${SHIFT}"] });
    window.matchMedia = function matchMedia(query) {
      const q = String(query), list = ask.call(this, q);
      if (moved(q, 1) === q) return list;
      let at = 0, other = null, armed = false, was;
      const now = () => {
        const d = by();
        if (d !== at) {
          if (other && armed) other.removeEventListener("change", check);
          at = d;
          other = d ? ask.call(window, moved(q, d)) : null;
          if (other && armed) add.call(other, "change", check);
        }
        return other ? matches.get.call(other) : matches.get.call(list);
      };
      function check() {
        const m = now();
        if (m !== was) { was = m; list.dispatchEvent(new MediaQueryListEvent("change", { matches: m, media: q })); }
      }
      const arm = () => {
        if (armed) return;
        armed = true;
        add.call(list, "change", (e) => { if (e.isTrusted) { e.stopImmediatePropagation(); check(); } });
        if (other) add.call(other, "change", check);
        was = now();
        checks.add(check);
      };
      Object.defineProperties(list, {
        matches: { configurable: true, enumerable: true, get: now },
        onchange: { configurable: true, enumerable: true, get() { return on.get.call(this); }, set(fn) { arm(); on.set.call(this, fn); } },
        addListener: { configurable: true, writable: true, value(fn) { arm(); return proto.addListener.call(this, fn); } },
        addEventListener: { configurable: true, writable: true, value(type, fn, options) { if (type === "change") arm(); return add.call(this, type, fn, options); } },
      });
      return list;
    };
  })();`;
  let inPage = false, telling = false, tellTimer = 0;
  function inPageOnce() {
    if (inPage) return;
    inPage = true;
    try {
      const el = document.createElement("script");
      el.setAttribute(MARK, "width");
      el.textContent = PAGE_WIDTH;
      (document.head || document.documentElement).appendChild(el);
      el.remove();
    } catch (e) { /* (a page that takes only scripts made trusted, see Trusted Types) */ }
  }
  function scriptWidth(s) {
    const root = document.documentElement;
    // (Beside another window, the page lays out what it shows in the part shown, as Safari counts it: see frame.)
    const r = s && s.side !== "both" ? (s.full * s.zoom) / scales().shown : 1;
    const v = Number.isFinite(r) && r > 1.001 ? r.toFixed(5) : null;  // (none where all of it shows, as in Chromium)
    if (v === root.getAttribute(RATIO)) return;
    if (v) inPageOnce();
    if (v) root.setAttribute(RATIO, v);
    else root.removeAttribute(RATIO);
    tell();
  }
  // The page told of a resize, as Safari tells its own, once Safari has laid it out again (see settle).
  function tell() {
    clearTimeout(tellTimer);
    tellTimer = setTimeout(() => {
      telling = true;
      try { dispatchEvent(new Event("resize")); } finally { telling = false; }
    }, 120);
  }

  // ---------- the page's own scrolls ----------

  // A page's script that scrolls something into view (or the page to a place, or puts a button in focus) has Safari go
  // by the part it counts as shown, the strip's width narrower than the widened page: centered across that part, a box
  // as wide as the page sends the page half the strip's width sideways. Google's search does that with its button for
  // more results as it is tapped (12-17, "그 more search result 하면 옆으로 움직임"). Put back only once the page was seen
  // still a frame later (a finger the page never heard of would go on moving it, see watch), the page showed that far
  // over for a frame or two. So its scrolls are told, in its own world as its innerWidth is (see PAGE_WIDTH), to leave
  // it where it is held sideways: what they ask of it up and down, and of the boxes in it, is done as asked, at once or
  // gliding. Gliding, nothing has moved yet as the call returns: where the page and those boxes would go is seen by
  // sending them there at once, and they glide there from where they were, the page only up or down. Not while the
  // page is wider than the screen, or zoomed into (see pin): the reader pans it then, and so may its scripts. Wider
  // than the screen, a page goes as far across for a box brought into view as it would with all of the screen counted
  // as shown: not at all for one that is all on the screen, half the strip's width less to center it, all of that less
  // to have its end at the screen's. (A shop's description, unfolded with a table wider than the screen in it, was
  // brought into view a moment later, and the page stayed 16 or 42 over.)
  const PAGE_KEEP = `(() => {
    const key = Symbol.for("duowide.keep");
    if (window[key]) return;
    window[key] = true;
    const W = window, E = Element.prototype, to = W.scrollTo, by = W.scrollBy, boxTo = E.scrollTo, intoView = E.scrollIntoView;
    const held = () => { const v = document.documentElement?.getAttribute("${HELD}"); return v == null ? null : +v; };
    const whole = () => { const v = document.documentElement?.getAttribute("${ACROSS}"); return v == null || !W.visualViewport ? 0 : +v; };
    // Where the page is to stand sideways, a box in it just brought into view from \`was\`.
    const stand = (el, was, inline) => {
      const x = held(), now = W.scrollX, all = whole(), less = all && all - W.visualViewport.width;
      if (x !== null) return x;
      if (less < 1 || Math.abs(now - was) < 0.5 || inline === "start") return now;
      if (inline === "center" || inline === "end") return Math.max(0, now - (inline === "end" ? less : less / 2));
      const r = el.getBoundingClientRect(), left = r.left + now - was;
      return left > -0.5 && left + r.width < all + 0.5 ? was : now;
    };
    const across = (own, isBy) => function (a, b) {
      const x = held();
      if (x === null) return own.apply(this, arguments);
      if (arguments.length > 1) return own.call(this, isBy ? 0 : x, b);
      if (a !== null && typeof a === "object" && a.left !== undefined) return own.call(this, { top: a.top, behavior: a.behavior, left: isBy ? 0 : x });
      return own.apply(this, arguments);
    };
    W.scrollTo = across(to, false);
    W.scroll = across(W.scroll, false);
    W.scrollBy = across(by, true);
    for (const [name, isBy] of [["scrollTo", false], ["scroll", false], ["scrollBy", true]]) {
      const own = E[name], ours = own && across(own, isBy);
      if (ours) E[name] = function () { return (this === document.scrollingElement ? ours : own).apply(this, arguments); };
    }
    const left = Object.getOwnPropertyDescriptor(E, "scrollLeft");
    if (left && left.set) Object.defineProperty(E, "scrollLeft", { configurable: true, enumerable: left.enumerable, get: left.get, set(v) {
      const x = this === document.scrollingElement ? held() : null;
      left.set.call(this, x === null ? v : x);
    } });
    const after = (own) => function (a) {
      if (held() === null && !whole()) return own.apply(this, arguments);
      const was = W.scrollX, r = own.apply(this, arguments), x = Math.abs(W.scrollX - was) > 0.5 ? stand(this, was, a?.inline) : W.scrollX;
      if (Math.abs(W.scrollX - x) > 0.5) by.call(W, { left: x - W.scrollX, top: 0, behavior: "instant" });
      return r;
    };
    if (E.scrollIntoViewIfNeeded) E.scrollIntoViewIfNeeded = after(E.scrollIntoViewIfNeeded);
    for (const P of [window.HTMLElement, window.SVGElement, window.MathMLElement]) {
      const own = P && Object.getOwnPropertyDescriptor(P.prototype, "focus"), ours = own && typeof own.value === "function" && after(own.value);
      if (ours) P.prototype.focus = function (o) { return (o && o.preventScroll ? own.value : ours).apply(this, arguments); };
    }
    const atOnce = after(intoView);
    E.scrollIntoView = function (a) {
      const o = a !== null && typeof a === "object" ? a : null;
      const behavior = o && (o.behavior === "smooth" || o.behavior === "instant") ? o.behavior : "auto";
      if ((held() === null && !whole()) || behavior === "instant" || (behavior === "auto" && getComputedStyle(document.documentElement).scrollBehavior !== "smooth")) return atOnce.apply(this, arguments);
      const boxes = [], was = W.scrollX, y = W.scrollY;
      for (let n = this; (n = n.assignedSlot || n.parentElement || (n.parentNode instanceof ShadowRoot ? n.parentNode.host : null)); )
        if (n !== document.documentElement && n !== document.scrollingElement && (n.scrollWidth > n.clientWidth || n.scrollHeight > n.clientHeight)) boxes.push([n, n.scrollLeft, n.scrollTop]);
      intoView.call(this, o ? { block: o.block, inline: o.inline, behavior: "instant" } : { block: a === undefined || a === null || a ? "start" : "end", behavior: "instant" });
      const there = W.scrollY, x = stand(this, was, o?.inline), moved = [];
      for (const [n, l, t] of boxes) if (n.scrollLeft !== l || n.scrollTop !== t) { moved.push([n, n.scrollLeft, n.scrollTop]); boxTo.call(n, { left: l, top: t, behavior: "instant" }); }
      to.call(W, { left: held() === null ? was : x, top: y, behavior: "instant" });
      for (const [n, l, t] of moved) boxTo.call(n, { left: l, top: t, behavior });
      to.call(W, { left: x, top: there, behavior });
    };
  })();`;
  // The page's own scripts are all there once it has been read through: a page that lets in only scripts carrying its
  // nonce (Google's search) takes these with it then. (In the lab, where the stand-ins for Safari's own scrolls run in
  // the page's world, only where a test asks for it.)
  let keepAsked = false;
  function keepInPage() {
    if (keepAsked || (dbg && !dbg.keep)) return;
    keepAsked = true;
    const put = () => {
      const theirs = document.querySelector("script[nonce]");
      try {
        const el = document.createElement("script");
        el.setAttribute(MARK, "keep");
        if (theirs) el.nonce = theirs.nonce || theirs.getAttribute("nonce");
        el.textContent = PAGE_KEEP;
        (document.head || document.documentElement).appendChild(el);
        el.remove();
      } catch (e) { /* (a page that takes only scripts made trusted, see Trusted Types) */ }
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", put, { once: true });
    else put();
  }
  // Where the page is held sideways, on <html> for its own scrolls (see PAGE_KEEP); null: not held, and then how wide
  // the screen is under a page wider than it.
  function heldAt(x, whole = null) {
    const root = document.documentElement;
    if (!root) return;
    for (const [name, v] of [[HELD, x], [ACROSS, whole]]) {
      if (root.getAttribute(name) === (v === null ? null : String(v))) continue;
      if (v === null) root.removeAttribute(name);
      else { root.setAttribute(name, String(v)); keepInPage(); }
    }
  }

  const metaWatch = new MutationObserver(() => consider());

  // Safari applies a viewport change on its next layout; fit the page's bars and controls after that.
  let settleTimer = 0, pinTimer = 0;
  // Looked at once Safari has laid the page out widened, and again a second or so later, as a touch would have it: what
  // the page's scripts and pictures did after the first look is framed then too. (Samsung's banner, the window moved
  // beside another, stayed white under one strip until a touch.)
  function settle() {
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => { pin(); refix(true); refixAllSoon(1200); }, 120);
  }
  // Safari draws a page that is still coming only once it has something to show (WebKit holds its frames back until
  // the page's first visually non-empty layout), and the page's animation frames run first in that frame. A page
  // widened as it comes is looked at there too, before Safari first draws it, its controls in place from the start.
  // Looked at only a moment on, Apple's menu bar first showed its search, bag and menu buttons where the widened page
  // lays them out (322..466, the menu button under the strip), and they jumped into place (his recording, 11-03).
  // (And one widened once it has come, the script slow to start or the page let go for a moment: the first frame that
  // shows it widened is the first that has it in place.)
  let firstAsk = 0;
  function firstFrame() {
    if (firstAsk) return;
    firstAsk = requestAnimationFrame(function first() {
      firstAsk = 0;
      if (!strip) return;
      if (document.body && !document.body.firstElementChild && document.readyState === "complete") return;  // (an empty page: what comes in is seen to as it does)
      if (!document.body || !document.body.firstElementChild || unstyled()) { firstAsk = requestAnimationFrame(first); return; }  // (nothing to show yet)
      refix(true);
    });
  }

  // The page is wider than the part Safari counts as visible, so Safari lets it slide sideways by the strip's width.
  // Keep it where it lines up with the screen: at the left edge, or past the strip when the strip is on the left (or
  // may be, beside another window).
  const pinX = () => (strip && strip.side !== "right" ? strip.gap : 0);
  // A sideways drag would only slide the page by the strip's width and back, so it pans nothing at all: carousels the
  // browser scrolls still swipe (each starts afresh), and the page's own carousels still get the touches. A page that
  // already limits what a touch does keeps its own setting.
  // A page wider than the screen itself (a header laid out for a bigger screen) still pans to what is past its edge.
  // Whether it is that wide is read afresh each time: a page may lay itself out wider once its scripts run, before the
  // next look (chatgpt.com puts its sidebar beside the page as it starts, scrolled past it, and held at the left edge
  // on an older answer, the sidebar slid open).
  // One a little wider is panned only where there is something past that edge to see or touch (see pastEdge, asked once
  // a look, and as the page's width or what shows on it changes). Wider by a third of the screen, it has a part of its
  // own there, whatever of it shows yet.
  const HOLD = "pan-y pinch-zoom";
  const clips = (e) => !!e && /hidden|clip/.test(getComputedStyle(e).overflowX);
  const SLACK = 8;  // how far past the screen's edge the page, or a line of words, may run and still count as ending at it
  let edgeSeen = { width: 0, look: NaN, more: false };
  const widePage = () => {
    const root = document.documentElement, width = root.scrollWidth, over = width - strip.full, flat = over <= SLACK || clips(root) || clips(document.body);
    if (flat || over > strip.full / 3) { edgeSeen.width = 0; return !flat; }
    if (width !== edgeSeen.width || lastFull !== edgeSeen.look) edgeSeen = { width, look: lastFull, more: pastEdge() };
    return edgeSeen.more;
  };
  // Whether words end past the screen's edge, or a twentieth or more of a picture, a frame, a field or a control lies
  // there. A page runs past it by its boxes alone as well: a row drawn out by its margins further than the box around
  // it leaves room, a box as wide as the screen set in by its place, a menu or a hint kept hidden until it is asked
  // for. In Safari's own layout such a page slides by that much, and widened by the strip's width on top, to show only
  // blank at its end: on a news site whose article is drawn out by 10 at each side, past boxes that leave none, a finger
  // going across slid the page by 94, and its search icon, given room for a page held in place, came to lie under the
  // strip (his recording, 12-26: "이 사이트는 왜 옆으로 밀림?"). Held, such a page is pinched into as any other, and then
  // pans to all of it. What a box around it cuts off is cut off there in Safari's own layout too, and what lies in a row
  // comes in as the row is scrolled: those go by that box. (A page read right to left runs out past its left edge
  // instead, and is panned as before.) `x` is how far the page, or a body that scrolls it, is slid.
  function pastEdge(x = scrollX) {
    const root = document.documentElement, body = document.body;
    if (!body || [root, body].some((e) => getComputedStyle(e).direction === "rtl")) return true;
    const edge = strip.full - x, words = document.createRange();
    const TO_SEE = `img,svg,video,canvas,iframe,frame,embed,object,${CONTROL}`;
    // (An icon may be a box's background, or a letter of a font of icons before or after its words; and a component whose
    // inside is closed to us has something in it.)
    const drawn = (el) => el.matches(TO_SEE) || getComputedStyle(el).backgroundImage.includes("url(") || (el.localName.includes("-") && !el.shadowRoot && !el.firstChild) ||
      ["::before", "::after"].some((pe) => { const c = getComputedStyle(el, pe).content; return !/^(none|normal)$/.test(c) && /[^\s"']/.test(c); });
    // Whether what ends at `right`, in the box `from` and placed as `pos`, ends there by itself: not cut off by a box
    // around it (a component's own, for what the page puts in it), in none that scrolls sideways, and not fixed on the
    // screen, which adds nothing to the page's width.
    const ends = (from, pos, right) => {
      for (let e = from; e && e !== root; e = e.assignedSlot || up(e)) {
        const cs = getComputedStyle(e);
        if (pos === "fixed" ? !holdsFixed(cs) : pos === "absolute" && cs.position === "static" && !holdsFixed(cs)) continue;
        pos = cs.position;
        if (e === body || cs.overflowX === "visible") continue;
        if (sideways(e, cs) || right > e.getBoundingClientRect().right - (parseFloat(cs.borderRightWidth) || 0) + 0.5) return false;
      }
      return pos !== "fixed";
    };
    const look = (within) => {
      for (const el of within.querySelectorAll("*")) {
        if (el.shadowRoot && look(el.shadowRoot)) return true;
        if (!inLayout(el)) continue;
        const r = el.getBoundingClientRect(), out = r.right - edge;
        // (Words may run on out of a box that ends at the edge.)
        if (out <= SLACK && !(r.width && el.scrollWidth > el.clientWidth && r.left + el.scrollWidth - edge > SLACK)) continue;
        if (r.bottom + scrollY <= 0 || el.hasAttribute(MARK) || (el.checkVisibility && !el.checkVisibility({ visibilityProperty: true, opacityProperty: true }))) continue;
        // (Not a picture or a frame of a point or two, kept to count readers by.)
        if (out > Math.max(SLACK, r.width / 20) && r.width > 2 && r.height > 2 && drawn(el) && ends(el.assignedSlot || up(el), getComputedStyle(el).position, r.right)) return true;
        for (const t of el.childNodes) {
          if (t.nodeType !== Node.TEXT_NODE || !/\S/.test(t.data)) continue;
          words.selectNodeContents(t);
          for (const q of words.getClientRects()) if (q.width >= 1 && q.right - edge > SLACK && ends(el, "static", q.right)) return true;
        }
      }
      return false;
    };
    return look(body);
  }
  let wide = false, wideAt = 0, seenX = 0, focusedAt = -Infinity;  // (seenX: where the page last was sideways, see watch; focusedAt: see revealing)
  let wideSince = 0;  // since when the page has been that wide, free for a finger to pan (see leftEdge)
  const STILL = 120;  // (milliseconds since its last scroll that a page counts as moving: see pin)
  let backed = { at: -Infinity, frames: Infinity, by: 0 }, shoved = 0, shovedUntil = 0;  // the page's last put-back: when, how many frames ago (up to 2), how far; how many a finger undid running, and until when it is left to that finger (see watch)
  // A field that takes the keyboard (or a picker) is scrolled into view by Safari as that comes up, and centered across
  // the part it shows (WebKit's _zoomToFocusRect): on the widened page, one right of that part's middle (a search box
  // after a menu, as under each DC gallery's list) slides the page sideways too, in a quarter of a second. Put back at
  // once (the page's scroll and the keyboard's resize come as the slide starts), or halfway, the page jerked back: it
  // is let finish and glides back (see watch). Only a field the reader tapped, or went on to with the keyboard up: one a
  // page focuses by itself takes no keyboard. (A field tapped is mostly kept from sliding the page at all, see steer:
  // this is for the rest.)
  const REVEAL = 1000;
  const revealing = () => performance.now() - focusedAt < REVEAL;
  const NO_KEYS = /^(button|submit|reset|checkbox|radio|range|color|file|image|hidden)$/;
  const takesKeys = (el) => el instanceof HTMLElement && (el.isContentEditable || /^(textarea|select)$/.test(el.localName) || (el.localName === "input" && !NO_KEYS.test(el.type)));
  const deepActive = () => { let a = document.activeElement; while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement; return a; };
  const keyboardUp = () => !!window.visualViewport && visualViewport.height < windowHeight() * 0.75;
  function pin(glide = false, now = false) {
    if (!strip) return;
    const root = document.documentElement, wasWide = wide;
    wide = widePage();
    if (wide && !wasWide) wideSince = performance.now();
    if (strip.side === "both") {
      // Beside another window, a page wider than it is widened to keeps one end past the window's edge, out of reach
      // (chatgpt.com lays its menu beside the page): once it has stayed that wide for a second, it is left at Safari's
      // own width, which it pans in.
      if (!wide || zoomed()) wideAt = 0;
      else if (!wideAt) { wideAt = performance.now(); setTimeout(pin, 1000); }
      else if (performance.now() - wideAt >= 1000) { yielded = true; restore(); return; }
    }
    if (wide || zoomed()) {  // zoomed in: the reader is panning on purpose
      heldAt(null, wide && !zoomed() && strip.side === "right" ? strip.full : null);
      unsetProps(root, ["touch-action", "overscroll-behavior-x"]);
      for (const el of holds) unsetProps(el, ["touch-action"]);
      holds.clear();
      rowsHeld.clear();
      for (const el of contained) unsetProps(el, ["overscroll-behavior-x"]);
      contained.clear();
      holdFrames(false);
      ownBar(false);
      if (wide && !zoomed() && !aside()) line();
      return;
    }
    ownBar(true);
    heldAt(pinX());
    // A page's own setting that still lets a touch slide it sideways (manipulation, which pages set to tap at once)
    // gives way to ours, keeping whether it lets a pinch zoom. Otherwise each slide would be put back while the finger
    // still pushes it, and the page shook from side to side.
    const cs = getComputedStyle(root), own = cs.touchAction, hold = /^(auto|manipulation)$|pinch-zoom/.test(own) ? HOLD : "pan-y";
    if (root.style.getPropertyValue("touch-action") !== hold && (/^(auto|manipulation)$/.test(own) || /pan-x/.test(own))) setProp(root, "touch-action", hold);
    // WebKit can't set that hold for a finger that comes down on the page still gliding, even in the last slow second of
    // a glide that shows no move any more: it leaves such a touch out (_shouldIgnoreTouchEvent, so the page hears nothing
    // of it either). What the touch before had set is still there, so with every touch held these are too (in Safari on
    // the simulator, 12-30: up and across onto a glide, the page went no point sideways), unless a script scrolled the
    // page since (WebKit lets go of it then, as when the glide ends). Two of the seven slides in his recording
    // of The Verge were such touches (11-04 02:25, the page had last heard of a touch 0.8 and 1.2 seconds before). One
    // that goes up and across, with no hold, takes the page some 100 points past its left edge, on the rubber band, as
    // on The Verge any touch did (11-04 00:56, "the verge 얘는 왜이러냐"; see bodyPans for why any). Kept from bouncing
    // sideways, the page goes nowhere that way. (WebKit reads this on <html> alone; Safari's swipes back and forward
    // don't look at it, and the bounce up and down has a setting of its own. The other way the page has the strip's
    // width to go: see watch.)
    if (cs.overscrollBehaviorX !== "none") setProp(root, "overscroll-behavior-x", "none");
    // (Under a finger it is put back once the finger lifts. At once: on a page that eases its own scrolling, it would
    // be seen sliding back. Moving, it is not put back by the way, whenever a look at the page or a change of its size
    // happens to come: the page lurched back and slid on again every tenth of a second all through each glide on The
    // Verge. The last move set a timer to look once it stops, and watch knows when it can't wait.)
    const x = pinX(), off = Math.abs(scrollX - x);
    if (off > 0.5 && !touching && (glide || !revealing()) && (glide || now || performance.now() - slid >= STILL)) {
      if (glide) scrollTo({ left: x, top: scrollY, behavior: "smooth" });
      else {
        // (By how far, not to where: scrollTo has Safari put the page where the page last knew it to be, up or down too,
        // and a glide loses what went by since, 17 points gliding 11 a frame; scrollBy goes that far from where Safari
        // has it now, WebKit's DeltaUpdate, up and down left alone.)
        scrollBy({ left: x - scrollX, top: 0, behavior: "instant" });
        const was = (backed = { at: performance.now(), frames: 0, by: off });
        requestAnimationFrame(() => { was.frames++; requestAnimationFrame(() => { was.frames++; }); });
      }
    }
    seenX = scrollX;
  }

  // Gliding back still showed the page slide over and back (11-01, DC's gallery search, his recording). Nothing a page
  // does keeps Safari's scroll to a field from going sideways but asking for none (focus with preventScroll, which
  // WebKit's _zoomToRevealFocusedElement heeds and nothing else does): it centers the field across the part it shows,
  // up to the page's edge, however far the page is from it. WebKit hands the field's focus to Safari as the page is
  // next drawn, asking what the last focus of it asked: the tap's own (its mousedown's) asks for the scroll, and a
  // focus of the field focused already takes its place while no keyboard is up (WebPage::elementDidRefocus; with one
  // up, see steerDown).
  // So a field the reader taps, where Safari would slide the page, is focused again here as the tap's mouseup comes,
  // asking for no scroll, and again after the page's own handlers of its click; the tap has put the caret where it
  // landed. (Focused as the finger lifted, before the tap's own focus, the field went to Safari with that one after
  // all, and the page still slid: his recording, 11-01 23:47.) The scroll up or down Safari would have made is made
  // here (see reveal). Where Safari would scroll it up or down only, the field is left to Safari, as is one the page
  // takes the touch or the mousedown for, one low in a bar (where scrolling the page doesn't bring it up, see keepPut),
  // one with the keyboard up for it as the finger came down (tapped again, Safari moves only the caret), and one the
  // reader goes on to with the keyboard's arrows (see revealing). The tap's field is the one its mouse events come to
  // as well as the one the finger came down on: on a page a double tap zooms, as a widened one is, Safari sends those
  // a few tenths of a second after the finger lifts, once no second tap has come, and the page may have put a field in
  // focus there meanwhile. Naver Cafe answers a tap on its search box with its search screen, its field in focus where
  // the finger was. That focus brings up no keyboard (the reader isn't touching the page as it comes); the tap's
  // mousedown on the field then focuses it once more, which asks for the scroll and brings the keyboard up, and the
  // page slid 25 points over and back (his recordings, 11-03). A field focused before the tap without the keyboard
  // up, as a page may focus one by itself, goes to Safari with the tap's focus in the same way. (A tap as Safari takes
  // it: a finger on the field, off within half a second, no more than 10 points from where it came down.)
  const PICKS = /^(date|datetime-local|month|week|time)$/;
  const typesIn = (el) => el instanceof HTMLElement && (el.isContentEditable || ((el.localName === "textarea" || (el.localName === "input" && !NO_KEYS.test(el.type) && !PICKS.test(el.type))) && !el.disabled && !el.readOnly));
  let steered = null;  // { field, at, caret, top, bar }: a field focused so, until the reader leaves it (caret: where in it, see steer)
  let tapUp = null;    // the tap whose mouseup and click are still to come (see watch)
  let tapped = null;   // the last tap, after those
  function steer(e) {
    const t = tapUp, field = deepActive(), on = (n) => n instanceof Node && (field === n || field.contains(n));
    if (!t || !e.isTrusted || performance.now() - t.end > 1000 || !typesIn(field) || (field === t.was && t.keys) || !(on(t.target) || on(e.composedPath()[0]))) return;
    if (steered && steered.field === field) { field.focus({ preventScroll: true }); return; }  // (again, after the page's own)
    keepPut(field, t);
  }
  // With the keyboard up, a focus of the field focused already counts for nothing: WebKit holds that the keyboard is up
  // for whichever field is in focus until Safari has the next one (WebPage::shouldDispatchUpdateAfterFocusingElement),
  // so a field the reader goes on to goes to Safari with its first focus, the tap's own. Focused again as its mouseup
  // came, DC's password field, tapped with the keyboard up for the nickname field beside it, slid the page 84 points
  // over and back (his recording, 12-21 00:26). So a field tapped while another is in focus, where Safari would slide
  // the page, is focused here before that, as the tap's mousedown ends (after the page's own handlers of it), asking
  // for no scroll; the tap's own focus of it then changes nothing. (With no keyboard up, the tap's own takes this one's
  // place and the mouseup's takes its, as above. One its page or its label puts in focus while the keyboard is up for
  // another goes to Safari with that focus all the same: see revealing.)
  function steerDown(e) {
    const t = tapUp, was = deepActive();
    let field = e.composedPath()[0];
    while (field instanceof HTMLElement && field.isContentEditable && field.parentElement && field.parentElement.isContentEditable) field = field.parentElement;
    if (!t || !e.isTrusted || e.defaultPrevented || performance.now() - t.end > 1000 || !takesKeys(was) || field === was || !typesIn(field)) return;
    keepPut(field, t);
  }
  // A field the page focuses itself in answer to a tap (a search button that opens a search sheet with its field in
  // focus, a label) goes to Safari with that focus, which asks for the scroll: Apple's search sheet slid the page 14
  // points over and back as its keyboard came up (his recording, 11-02). It is focused again once the page's script
  // that focused it is done, and once more after that task, in case none of the page's was running (a label's), the
  // caret where such a focus leaves it: at the end of what is in the field, at the start of an empty one. And once
  // more as the page is next drawn, the last moment before WebKit hands Safari the focus: Safari goes by the first
  // focus of a field it takes (WKContentView's _isSameAsFocusedElement), and the page may be drawn between one task
  // and the next. Naver Cafe's search field, focused by its page, was focused again only after the task, and the page
  // still slid 25 points over and back (his recordings, 11-03; it slid as much with this, by the tap's own focus of the
  // field after the page's, see steer).
  function steerFocused(e) {
    const t = tapped, field = deepActive();
    if (!t || !e.isTrusted || touchedAt > t.end || performance.now() - t.end > 1000 || !typesIn(field) || field === t.was || field === t.target || field.contains(t.target)) return;
    const again = () => {
      if (deepActive() !== field) return;
      if (steered && steered.field === field) field.focus({ preventScroll: true });
      else keepPut(field, null);
    };
    queueMicrotask(again);
    setTimeout(again, 0);
    requestAnimationFrame(again);
  }
  // A field in a bar the page keeps on the screen (fixed or sticky) shows where it is however the page is scrolled:
  // one above where the keyboard comes up is focused so too, and not scrolled to (Naver Cafe's search box in its sticky
  // bar slid the page 25 points over and back: his recording, 11-02). One lower down is left to Safari, which brings it
  // up above the keyboard. (A rect in WebKit counts from the corner of the part shown, see sidewaysTo.)
  function keepPut(field, t) {
    const v = window.visualViewport;
    if (!v || !strip || wide || passing() || (dbg && dbg.steer === false)) return;
    let bar = false;
    for (let el = field; el && el !== document.documentElement; el = up(el)) if (/fixed|sticky/.test(getComputedStyle(el).position)) { bar = true; break; }
    const r = field.getBoundingClientRect();
    if (bar && !(r.top >= -1 && r.bottom <= (keyboardUp() ? v.height : windowHeight() * 0.4))) return;
    // The caret, as the tap leaves it: where it landed, on its line; at the start of an empty field. Single-line
    // fields have it the whole line high.
    const s = getComputedStyle(field), px = (p) => parseFloat(s[p]) || 0;
    const box = { left: px("borderLeftWidth") + px("paddingLeft"), right: r.width - px("borderRightWidth") - px("paddingRight"), top: px("borderTopWidth") + px("paddingTop"), bottom: r.height - px("borderBottomWidth") - px("paddingBottom") };
    const empty = field.isContentEditable ? !field.textContent.trim() : !field.value;
    const line = parseFloat(s.lineHeight) || 1.2 * px("fontSize");
    const x = empty ? box.left : t ? Math.min(Math.max(t.x - r.left, box.left), box.right) : box.right;
    const y = field.localName === "input" ? (box.top + box.bottom) / 2 : empty ? box.top + line / 2 : t ? Math.min(Math.max(t.y - r.top, box.top + line / 2), box.bottom - line / 2) : box.bottom - line / 2;
    const caret = { left: x, right: x + 1, top: field.localName === "input" ? box.top : y - line / 2, bottom: field.localName === "input" ? box.bottom : y + line / 2 };
    // Safari goes by where the field is once its keyboard is up, a quarter of a second on: one the page focused itself,
    // or one still moving as it is focused (a sheet growing open around it), may not be where it will be. Apple's search
    // field, focused as its sheet opened, lay centered in the part shown (40..341) and ended wider (40..366), 12 points
    // right of the middle, as far as the page slid. Those are held whatever their place now.
    const moving = () => { for (let e = field; e && e !== document.documentElement; e = up(e)) if (e.getAnimations && e.getAnimations().some((a) => a.playState === "running")) return true; return false; };
    if (t && !moving() && Math.abs(sidewaysTo(r, caret) - v.pageLeft) < 0.5) return;
    field.focus({ preventScroll: true });
    steered = { field, at: performance.now(), caret, top: NaN, bar };
    if (!bar) setTimeout(reveal, keyboardUp() ? 0 : 600);  // (the keyboard up already, or none coming: one on its own)
  }
  // Where Safari puts the part it shows, sideways, for a field the keyboard comes up for (WebKit's _zoomToFocusRect,
  // in the page's terms): its left edge where the field is centered across it, or, for a field wider than it, as near
  // as it is now with the field's left edge in its left half; the caret 8 points in from either edge; and the part
  // inside the page. (A rect's place in the page is the rect's plus the page's scroll: WebKit measures rects from where
  // the page is scrolled to, the corner of the part shown (LocalFrameView::documentToClientOffset), and Chromium from
  // the part fixed boxes are laid out in, whose corner its scroll is. In WebKit that part is another, which the visual
  // viewport's offset counts from: see reveal. The part shown is as wide as the screen less the strip, which is what
  // Safari reports as the visual viewport's width, unpinched.)
  function sidewaysTo(r, caret) {
    const v = visualViewport, vw = strip.full - (strip.side === "both" ? 2 : 1) * strip.gap;
    const x = r.left + scrollX, max = Math.max(0, document.documentElement.scrollWidth - vw);
    let to = r.width < vw ? x - (vw - r.width) / 2 : Math.min(Math.max(v.pageLeft, x - vw / 2), x);
    to = Math.min(Math.max(to, x + caret.right + pt(8) - vw), Math.min(max, x + caret.left - pt(8)));
    return Math.min(Math.max(to, 0), max);
  }
  // Safari's scroll up or down to the field, made for one focused so, as the keyboard comes up (the visual viewport's
  // resize), or at once with it up already: the field centered in what shows above the keyboard, or, taller than that,
  // as near as it is now with its top in the upper half; the caret 8 points in from either edge; and no further down
  // than to bring the page's foot to the keyboard (_zoomToFocusRect again). As the keyboard settles at another height
  // (it may come up in two steps), it is made again, within a second and a half. Safari scrolls past the foot that
  // far, where a page's own scroll stops at it: the room for it is made (see roomBelow). The page's script scrolling it so,
  // no scroll bar is drawn (see scrolledBar). The field's place in the page is its rect's plus the page's scroll (see
  // sidewaysTo). Counted from the part fixed boxes are laid out in, as from the visual viewport's offset, it was put up
  // to 308 points too high on the phone: with the keyboard up, the part shown moves on down inside that part and pushes
  // it along only at its foot, so it lags the part shown by as much as the keyboard covers once the page has gone down to
  // the field. The scroll made again 0.6 seconds after the tap went that far up, the field under the keyboard, and the
  // page came back half a second later (his recording, 11-02 01:28). (The field in focus may be one in a page's own
  // shadow tree, where the page itself reads only the component it is in as in focus: taken for another, such a field
  // was focused asking for no scroll and then never scrolled to, left under the keyboard.)
  function reveal() {
    const st = steered, v = window.visualViewport;
    if (!st || st.bar || !v || !strip || deepActive() !== st.field || !st.field.isConnected || performance.now() - st.at > 1500) return;
    const r = st.field.getBoundingClientRect(), vh = v.height;
    const y = r.top + scrollY, foot = pageFoot();
    let to = r.height < vh ? y - (vh - r.height) / 2 : Math.min(Math.max(v.pageTop, y - vh / 2), y);
    to = Math.min(Math.max(to, y + st.caret.bottom + pt(8) - vh), Math.min(foot - vh, y + st.caret.top - pt(8)));
    to = Math.max(0, to);
    if (Math.abs(to - v.pageTop) < 1 || Math.abs(to - st.top) < 1) return;
    st.top = to;
    roomBelow(to);
    barUntil = 0;
    scrollTo({ left: scrollX, top: scrollY + to - v.pageTop, behavior: "smooth" });
  }
  // Room below the page's foot while the keyboard is up, for that scroll (see reveal): an empty box from the page's top
  // down past the foot by as much as it takes, out of sight behind the keyboard and taking no touches. Safari lets the
  // reader scroll no further either. Once the keyboard is down, the page glides back to its foot, as with Safari's own
  // (see leaveRoom). While it is in, the page is never laid out shorter: the box is neither taken out for a moment nor
  // made lower. WebKit scrolls a page no further than its foot as it lays it out, there and then, and leaves it there
  // once the page is longer again (ScrollView::setContentsSize). Taken out to read the page's own foot, the box left the
  // page, scrolled past that foot to the field, at the foot: 0.6 seconds after the tap with the scroll made again, the
  // field under the keyboard until a key typed brought it back, and as the keyboard went down, there at once rather than
  // gliding (his recording, 11-02 01:50). So the page's own foot is read past the box, and short of it is the one last
  // read without it.
  let roomBox = null, bareFoot = 0;
  function pageFoot() {
    const h = document.documentElement.scrollHeight;
    if (!roomBox || h > roomBox.getBoundingClientRect().bottom + scrollY + 0.5) bareFoot = h;
    return bareFoot;
  }
  function roomBelow(to) {
    const need = to + windowHeight();
    if (need <= pageFoot() + 0.5) return;
    if (!roomBox) {
      roomBox = document.createElement("div");
      roomBox.setAttribute(MARK, "room");
      roomBox.style.cssText = "position: absolute !important; top: 0 !important; left: 0 !important; width: 1px !important; margin: 0 !important; padding: 0 !important; border: 0 !important; visibility: hidden !important; pointer-events: none !important;";
      document.documentElement.appendChild(roomBox);
    }
    const h = Math.ceil(need + 1);
    if (!(parseFloat(roomBox.style.height) >= h)) roomBox.style.setProperty("height", h + "px", "important");
    if (changes) changes.takeRecords();  // (its own)
  }
  function leaveRoom() {
    if (!roomBox) return;
    const max = Math.max(0, pageFoot() - windowHeight());
    if (scrollY > max + 0.5) scrollTo({ left: scrollX, top: max, behavior: "smooth" });
    let tries = 0;
    const drop = () => {
      if (!roomBox || keyboardUp()) return;  // (up again: kept)
      if (scrollY > max + 1 && ++tries < 12) { setTimeout(drop, 100); return; }
      roomBox.remove();
      roomBox = null;
      if (changes) changes.takeRecords();
    };
    drop();
  }

  // Safari lays the fixed boxes (bars, sheets, popups) out in a part of the page as wide as the screen, which follows
  // the part it shows, the strip's width narrower, only where that pushes against its edges. On a page wider than the
  // screen, scrolled right (chatgpt.com starts scrolled past its sidebar, and scrolls past it again as its menu closes),
  // it is left behind by up to the strip's width, and every fixed box shows that much further left: its left edge cut off
  // by the screen's, its right edge before the strip, as if clear of it already. (On chatgpt.com, whose bars and box to
  // type in are all fixed, the whole page went left with the closing menu, and came back only once put in line.)
  // Scrolled on by as much as it lags and back, the part shown pushes it into line with the screen; the fixed boxes,
  // pushed along as far as the page goes on, show nothing of the trip. (With the page's end in view it can't go on that
  // far, and stays behind.) Safari draws only the last place the page was sent to in a frame, and then puts the part
  // back where it was, so the trip there and the way back each go in a frame of their own. A page that sends itself
  // back within the first (chatgpt.com does, as it stops, to where it means to be) makes it the same: the part comes
  // back out of line a moment later (visualViewport scrolls), and the trip is made again. It is made once the page
  // has stopped and done with stopping (two frames after scrollend), and never while it still slides, which would stop
  // it where it is. That still leaves the fixed boxes behind for as long as the page slides and a moment after: a page
  // that puts itself sideways before it is touched is left at Safari's own width instead (see aside), and this is for
  // one sent sideways after.
  let lined = null, lining = 0, slid = -Infinity, swept = -Infinity, seenY = 0, trip = false;  // where the page was last put in line, and how many times; until when its scrolls are ours; when it last scrolled, when it last went fast sideways, and to what height; a trip under way
  function line(still = false) {
    const v = window.visualViewport;
    if (!v || !strip || strip.side !== "right" || touching || trip || (!still && performance.now() - slid < 120)) return;  // (no strip: let go in the frame since it was asked for, see watch)
    const root = document.documentElement, x = scrollX, y = scrollY;
    const want = Math.min(x, root.scrollWidth - root.clientWidth);  // in line with the screen, or as far on as it goes
    if (x - v.offsetLeft >= want - 0.5) return;
    if (!lined || Math.abs(lined.x - x) > 0.5) lined = { x, tries: 0 };
    if (++lined.tries > 3) return;  // (it won't stay)
    const on = want + root.clientWidth - v.width;
    lining = performance.now() + 600;
    trip = true;
    requestAnimationFrame(() => {
      if (touching || Math.abs(scrollX - x) > 0.5) { trip = false; return; }  // (moved on meanwhile)
      scrollTo({ left: on, top: y, behavior: "instant" });
      // (Unless the page has gone back by then, or elsewhere.)
      requestAnimationFrame(() => { trip = false; if (Math.abs(scrollX - on) < 0.5) scrollTo({ left: x, top: y, behavior: "instant" }); });
    });
    setTimeout(pin, 300);  // (to see that it stayed)
    refixAllSoon(50);  // the bars, sheets and buttons, measured where they showed
  }

  // A page wider than the screen that has put itself sideways before anyone touched it lays itself out beside the
  // screen on purpose and slides there and back by itself: chatgpt.com starts scrolled past the menu it keeps beside
  // the page, scrolls back to open it and past it again to close it. Widened, its fixed boxes fall behind each slide to
  // the right as far as the strip is wide, and show that far left until the slide is over and they are put back in line
  // (see line): the whole page went left with the closing menu and jumped back once it had closed. At Safari's own
  // width the part it lays them out in is the part it shows, and they keep in place. So such a page is left as it is
  // from then on, its own viewport back. (Pages wider than the screen are panned by the reader, who has touched them by
  // then; one Safari brings back scrolled sideways, reloaded, goes as it would without the script.)
  function aside() {
    if (touchedAt !== -Infinity || scrollX < 0.5 || strip.side !== "right" || passing() || !widePage()) return false;
    yielded = true;
    restore();
    return true;
  }

  // Held at the left edge, the page is still wider than the part Safari counts as visible by the strip's width, and
  // iOS shows its sideways scroll bar along the bottom whenever the page scrolls at all. WebKit hides the page's scroll
  // bars only both together (scrollbar-color on <html> colors both; a box that scrolls by itself takes its own), so
  // while the page is held they are made clear (see wholeScreen) and the one that goes up and down is drawn instead,
  // where iOS has it and as it looks there (Safari 27.1 on the folded screen, measured): 2.7pt wide and 3.3pt in from
  // the screen's edge, moving along the screen's height less 62pt at each end, as much of that as the screen is of the
  // page with what Safari's bars cover and at least 36pt, half black or half white as the page is light or dark. Like
  // iOS's, it shows only as the reader scrolls the page (a finger on it, then the glide after it, whose first move may
  // come most of a second after the finger lifts), not as the page's script scrolls it, and goes half a second after
  // the page stops. Zoomed in, or on a page wider than the screen, the page does go sideways, and iOS's own come back.
  // A page that colors its own scroll bars keeps them, the one along the bottom too, and one that hides them has none
  // drawn; so also when it does that only later.
  const TRACK = { width: 8 / 3, edge: 10 / 3, ends: 62, min: 36 };
  const CLEAR = "rgba(0, 0, 0, 0) rgba(0, 0, 0, 0)";  // (scrollbar-color as ours leaves it)
  let bar = null, barShown = 0, barFrame = 0, barColor = "", barUntil = 0;
  function ownBar(on) {
    const root = document.documentElement, ours = root.hasAttribute(BAR);
    if (!CONFIG.bar || (!on && !ours)) return;
    const cs = on && getComputedStyle(root);
    if (on && cs.scrollbarWidth !== "none" && cs.scrollbarColor === (ours ? CLEAR : "auto")) {
      if (!ours) root.setAttribute(BAR, "");
      return;
    }
    if (!ours) return;
    root.removeAttribute(BAR);
    hideBar();
  }

  function scrolledBar() {
    if (!touching && performance.now() >= barUntil) return;
    if (!touching) barUntil = performance.now() + 1000;
    showBar();
  }

  function liftBar() {
    barUntil = performance.now() + 1000;
    if (barShown) { clearTimeout(barShown); barShown = setTimeout(hideBar, 500); }
  }

  function showBar() {
    if (barFrame || !document.documentElement.hasAttribute(BAR)) return;
    barFrame = requestAnimationFrame(() => {
      barFrame = 0;
      const root = document.documentElement, z = strip ? strip.zoom : 1;  // (worked out in points, as iOS draws it)
      // (Where Safari hides the screen (see hiddenStrip), along the window's height.)
      const H = screenHidden() ? windowHeight() * z : innerWidth > windowHeight() ? Math.min(screen.width, screen.height) : Math.max(screen.width, screen.height);
      const track = H - 2 * TRACK.ends, page = root.scrollHeight * z, seen = windowHeight() * z, max = root.scrollHeight - windowHeight();
      if (!root.hasAttribute(BAR) || max < 1 || track < TRACK.min) return;
      const over = Math.max(0, -scrollY, scrollY - max) * z;  // (pulled past either end, it shortens, as iOS's does)
      const len = Math.max(Math.max(TRACK.min, (track * H) / (page + H - seen)) - over, 2 * TRACK.width);
      const top = TRACK.ends + (track - len) * Math.min(1, Math.max(0, scrollY / max));
      if (!barShown) barColor = pageIsDark() ? "rgba(255, 255, 255, 0.5)" : "rgba(0, 0, 0, 0.5)";
      if (!bar) {
        bar = document.createElement("div");
        bar.setAttribute(MARK, "bar");
        bar.setAttribute("aria-hidden", "true");
      }
      // (Beside another window, at the right edge of the part shown: the strip lies past it, or the window's edge.)
      const inset = strip && strip.side === "both" ? strip.gap : 0;
      bar.style.cssText = cssOf({ position: "fixed", top: "0", right: `${pt(TRACK.edge) + inset}px`, left: "auto", bottom: "auto",
        width: `${pt(TRACK.width)}px`, height: `${pt(len)}px`, margin: "0", padding: "0", border: "0", "border-radius": `${pt(TRACK.width / 2)}px`,
        background: barColor, transform: `translateY(${pt(top)}px)`, display: "block", visibility: "visible", opacity: "1",
        transition: "none", "pointer-events": "none", "z-index": "2147483647" });
      if (bar.parentNode !== root) root.insertBefore(bar, [...root.children].find((e) => e.getAttribute(MARK) === "edge") || null);  // (under ours at the strip's edge, see guardBox)
      clearTimeout(barShown);
      barShown = touching ? -1 : setTimeout(hideBar, 500);  // (kept while a finger is on the page)
    });
  }

  function hideBar() {
    clearTimeout(barShown);
    barShown = 0;
    if (!bar) return;
    // (Hidden once faded, out of what Safari looks at by the strip's edge, see guardBox.)
    bar.style.setProperty("transition", "opacity 0.25s, visibility 0s 0.25s", "important");
    bar.style.setProperty("opacity", "0", "important");
    bar.style.setProperty("visibility", "hidden", "important");
  }

  // Dark or light as WebKit tells the page's background for its own: the root's color, else the body's, else the page's
  // color scheme.
  function pageIsDark() {
    for (const el of [document.documentElement, document.body]) {
      if (!el) continue;
      const c = (getComputedStyle(el).backgroundColor.match(/[\d.]+/g) || []).map(Number);
      if (c.length < 3 || c[3] === 0) continue;
      return Math.max(c[0], c[1], c[2]) + Math.min(c[0], c[1], c[2]) <= 255;  // (lightness half or less)
    }
    return /dark/.test(getComputedStyle(document.documentElement).colorScheme) && matchMedia("(prefers-color-scheme: dark)").matches;
  }

  // WebKit starts a touch's touch-action afresh in a box that scrolls by itself (overflow auto or scroll), whether or
  // not it has anything to scroll: the page's setting above doesn't reach a touch that lands in one, and a sideways
  // drag there slides the whole page by the strip's width, its scroll bar showing along the bottom (a wiki's tables,
  // each in a box of its own). Each such box gets the page's setting too, and still scrolls up and down. One that
  // scrolls sideways as well then can't be scrolled that way by the browser: it is scrolled here, under the finger, and
  // glides on and comes to rest as the browser would have it (see drag). Left to the browser, a row of cards slid the
  // page with any touch that came down on it, up or down as well as across: by as far as the finger drifted sideways,
  // and when flicked up or down, by all of the strip's width and on past it, the middle under the strip on one side and
  // the page's edge showing on the other until it was still again (his recording, 11-03 18:32, Amazon's home beside
  // another window: for four seconds at a time as he went on scrolling). One that scrolls sideways hands a drag past
  // its end on to the page (WebKit has a box pass on what it can't scroll while its overscroll-behavior is auto), which
  // slid it just the same: it keeps that to itself (contain). (Not the body, whose scrolling may be the page's own.) A
  // few screens around this one, as a look does, and as the page scrolls on, those it goes toward (see holdSoon).
  // One laid in a box that scrolls sideways by a setting of the page's own (pan-x) is left as it is too: a sideways
  // drag on it goes to that box, not to the page. Given the page's setting, a card in a row of cards that scrolls by
  // itself (Amazon's cards of four products, overflow auto) took no sideways drag at all, and the row stopped under the
  // finger whenever one of them was in the middle (his recording, 11-03: "40초 이후에는 내가 스크롤을해도 캐러셀이
  // 안넘어감").
  // A finger's moves can be taken from Safari (a swipe on a carousel, a row scrolled here: see swipe) only where it waits,
  // before it scrolls anything, for the page to answer the first of them: where a listener for them says it may. It is
  // said of those boxes alone. Said of the whole page, as it was, it lost the hold: a flick over before a busy page
  // answers has the finger lifted with nothing scrolling yet, WebKit drops what the touch had set
  // (_resetPanningPreventionFlags), and the scroll that then comes takes the page over by all of the strip's width, no
  // finger on it (in Safari on the simulator, 12-30: a page busy 300 ms at a time, held everywhere, slid 84 with a flick
  // of 170 ms, and not at all with nothing there to wait for). Elsewhere Safari scrolls from the finger's first move,
  // held.
  const waitedOn = new WeakSet();
  let onSwipe = null;  // (what hears the moves there: see swipe)
  const waitOn = (el) => { if (!waitedOn.has(el)) { waitedOn.add(el); el.addEventListener("touchmove", (e) => { if (onSwipe) onSwipe(e); }, { passive: false }); } };
  const holds = new Set();  // boxes given the page's touch-action
  const contained = new Set();  // boxes that scroll sideways, kept from handing a drag on
  const rowsHeld = new Set();  // boxes given it that scroll sideways: scrolled that way here (see drag)
  const sideways = (el, cs) => /auto|scroll/.test(cs.overflowX) && el.scrollWidth > el.clientWidth + 1;
  // The body is one to keep its own only where it does scroll sideways by itself. With <html> left at visible its
  // overflow is the page's, and the page is held or wide whatever the body's width reads as; but to WebKit an element
  // with overflow auto or scroll starts a touch afresh, whether it scrolls or not, so a page that sets that on its body
  // and is a point or two wider than the screen held no touch anywhere: all of The Verge, on the phone (468 wide, by a
  // box out past its edge), every touch slid it sideways by the finger, and the page to its end, all 86 points of it
  // (his recordings, 11-04, the diagnostic read each touch as auto@body). Or a wee bit, by itself: no more than the page
  // counts as wide by, or with nothing there to see (see widePage).
  const bodyPans = (cs) => {
    const b = document.body, html = getComputedStyle(document.documentElement), over = b.scrollWidth - b.clientWidth;
    return sideways(b, cs) && over > SLACK && (html.overflowX !== "visible" || html.overflowY !== "visible") && (over > strip.full / 3 || pastEdge(scrollX + b.scrollLeft));
  };
  // (Up to one fixed on the screen: what scrolls under it is the page.)
  const inSideways = (el) => {
    for (let a = el; a && a !== document.body && a !== document.documentElement; a = a.assignedSlot || up(a)) {
      const cs = getComputedStyle(a);
      if (a !== el && sideways(a, cs) && !rowsHeld.has(a)) return true;
      if (cs.position === "fixed") return false;
    }
    return false;
  };
  // Whether the page is gliding up or down with no finger on it, told by how it slows: let go, Safari has it keep 0.998 of
  // its speed each millisecond, and no finger goes that evenly. A page hears nothing of a finger that comes down on it
  // while it still glides (see pin), nor of that one lifting: this tells, five or six frames after. `at`, `y` and `x`:
  // when and where each scroll of the page found it, told as they come. (On the fingers and glides in his recording of
  // 12-30, 60 and 30 scrolls a second: two in three frames of a glide, one in twenty under a finger.)
  // So it is, too, for a moment after a finger heard to lift before the page went anywhere under it (see waitOn).
  const SLOWS = Math.log(0.998);
  let lately = [], liftedAt = -Infinity;  // (liftedAt: when such a finger lifted)
  function gliding(at, y, x) {
    if (lately.length && at - lately[lately.length - 1][0] > 60) lately = [];  // (it stood still between: another finger, another glide)
    lately.push([at, y, x]);
    while (lately.length > 2 && at - lately[0][0] > 150) lately.shift();
    const n = lately.length, [t0, y0] = lately[0], span = at - t0;
    if (n < 4 || span < (n < 5 ? 95 : 80)) return false;
    let m = 1;
    while (m < n - 2 && lately[m][0] - t0 < span / 2) m++;
    const [tm, ym] = lately[m], first = (ym - y0) / (tm - t0), second = (y - ym) / (at - tm);
    const slowed = second / first / Math.exp((SLOWS * span) / 2);  // (1: just as a glide would)
    if (Math.abs(first) < pt(0.03) || !(slowed >= 0.88 && slowed <= 1.06)) return false;
    return lately.every(([t, was], i) => {
      if (!i) return true;
      const [before, from] = lately[i - 1], due = first * Math.exp(SLOWS * ((before + t) / 2 - (t0 + tm) / 2)) * (t - before);
      return Math.abs(was - from - due) <= Math.abs(due) * 0.3 + pt(1.5);
    });
  }
  // How fast it goes sideways, points a 60th of a second, over its last few scrolls: one of them may come early or late.
  const sideSpeed = () => {
    const [at, , x] = lately[lately.length - 1], [t, , was] = lately.find(([t]) => at - t <= 50);
    return at > t ? (Math.abs(x - was) / (at - t)) * 16.7 : 0;
  };
  let holdY = 0;  // scrollY as the boxes around it were last held
  const contain = (el, cs) => { if (!contained.has(el) && cs.overscrollBehaviorX === "auto") { setProp(el, "overscroll-behavior-x", "contain"); contained.add(el); } };
  // What a box with a setting of its own is held to: up and down, and a pinch where its own lets one zoom. (pan-x pan-y,
  // which keeps a pinch from zooming, lets a touch slide the page as much as auto does.) None where a touch can't slide
  // the page there, or where up and down is the page's script's.
  const heldTo = (own) => (/^(auto|manipulation)$/.test(own) ? HOLD : /pan-x/.test(own) && /pan-y/.test(own) ? (/pinch-zoom/.test(own) ? HOLD : "pan-y") : "");
  const holdIf = (el, cs) => {
    if (!/auto|scroll/.test(cs.overflowX + cs.overflowY)) return;
    if (el === document.body && bodyPans(cs)) return;
    const across = el !== document.body && sideways(el, cs);
    if (across) contain(el, cs);
    if (across && el.ownerDocument !== document) return;  // (in a frame: no finger on it is heard here, so the browser scrolls it)
    const to = heldTo(cs.touchAction);
    if (!to || inSideways(el)) return;
    setProp(el, "touch-action", to);  // (over a sheet that puts every part of a notice back to auto, important and all)
    holds.add(el);
    if (across) holdRow(el);
  };
  const holdRow = (el) => { rowsHeld.add(el); waitOn(el); };
  // (A page's script that writes a box's whole style anew drops the hold with the rest: it is one to hold again, and
  // what it had before is gone too.)
  const lostHold = (el) => {
    if (!taken(el).includes("touch-action")) return;
    delete fixed.get(el)["touch-action"];
    holds.delete(el);
    rowsHeld.delete(el);
  };
  // The body at once, as the page changes it (see watch): until the next look, every touch on the page would start
  // afresh there.
  function holdBody() {
    const b = document.body;
    if (!b || !strip || wide || zoomed()) return;
    lostHold(b);
    if (!holds.has(b)) holdIf(b, getComputedStyle(b));
  }
  function holdBoxes(span = [-1, 3]) {
    holdY = scrollY;
    for (const el of holds) {
      lostHold(el);
      if (!holds.has(el)) continue;
      if (el.isConnected && el.ownerDocument.defaultView && !inSideways(el) && !(el === document.body && bodyPans(getComputedStyle(el)))) continue;
      unsetProps(el, ["touch-action"]);
      holds.delete(el);
      rowsHeld.delete(el);
    }
    for (const el of contained) {
      if (el.isConnected && sideways(el, getComputedStyle(el))) continue;
      unsetProps(el, ["overscroll-behavior-x"]);
      contained.delete(el);
    }
    if (!document.body || wide || zoomed()) return;
    holdFrames(true);
    // The body as well, looked at every time (a menu that opens holds the page still by its body's overflow): a page
    // that cuts its body off sideways (overflow-x hidden) has it scroll up and down by itself as WebKit counts, though
    // the page scrolls, and every touch on the page started afresh there.
    if (!holds.has(document.body)) holdIf(document.body, getComputedStyle(document.body));
    holdIn([document.body], span);
    for (const f of document.querySelectorAll("iframe, frame")) holdInFrame(f);
  }
  // The boxes in `roots` and in the open insides of components there, those within `span` (screens from the top of the
  // window, down to so many).
  // (Each read every time. One once seen not to scroll by itself was passed over from then on, which saved nothing, the
  // walk being most of the cost; and a box may come to: a shop's description, cut off while it is folded, scrolls by
  // itself once it is unfolded, and every finger that went up and across on it from then on slid the page over by the
  // strip's width. His recording, 12-30.)
  function holdIn(roots, span) {
    // (One held, counted again: it may have come to scroll sideways since, or no longer do.)
    const recount = (el, cs) => {
      if (!sideways(el, cs) || el === document.body) { rowsHeld.delete(el); return; }
      contain(el, cs);
      if (el.ownerDocument === document) { holdRow(el); return; }
      unsetProps(el, ["touch-action"]);
      holds.delete(el);
    };
    const look = (el) => {
      // (Words and links laid in lines have no box of their own to scroll: most of a page, passed over unread.)
      if (!el.clientHeight || !el.clientWidth) return;
      const cs = getComputedStyle(el);
      if (holds.has(el)) recount(el, cs);
      else if (/auto|scroll/.test(cs.overflowX + cs.overflowY)) holdIf(el, cs);
    };
    const filter = {
      acceptNode(el) {
        if (el.hasAttribute(MARK) || (!inLayout(el) && getComputedStyle(el).display !== "contents") || (writing && inWriting(el))) return NodeFilter.FILTER_REJECT;
        const r = el.getBoundingClientRect();
        // (Nothing of a part the page hides shows to be touched: a wiki's folded sections and its notes, thousands of
        // parts, passed over whole. A box that only hands its parts on, laid out as they are, isn't one.)
        if (!r.width && !r.height) return getComputedStyle(el).display === "none" ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
        if (r.width && r.height && ((r.bottom < span[0] * windowHeight() && bottomOf(el, r) < span[0] * windowHeight()) || r.top > span[1] * windowHeight())) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    };
    const see = (el) => { look(el); if (el.shadowRoot) walk(el.shadowRoot); };
    const walk = (root) => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, filter);
      for (let el = walker.nextNode(); el; el = walker.nextNode()) see(el);
    };
    for (const root of roots) {
      if (root !== document.body) {
        if (filter.acceptNode(root) === NodeFilter.FILTER_REJECT) continue;
        see(root);
      }
      walk(root);
    }
  }
  // A frame without an address of its own (its text given or written by the page: many an ad) has no DuoWide-Frames in
  // it (see holdFrames): Safari runs an extension's scripts only where there is one. The page reaches into it, though, so
  // what is in it is held from here. (Not one that is written in: what is set in there may be saved with the text. One
  // written into by the page reads as being at the page's own address.)
  function holdInFrame(f) {
    let doc = null;
    try { doc = f.contentDocument; } catch (e) { /* another site's */ }
    const html = doc && doc.documentElement;
    if (!html || !doc.body || f.contentWindow.__duoWideFrame) return;
    // (Nor one that scrolls sideways by itself: its reader swipes it.)
    if (doc.designMode === "on" || doc.body.isContentEditable || html.scrollWidth > f.clientWidth + 1) {
      for (const el of holds) if (el.ownerDocument === doc) { unsetProps(el, ["touch-action"]); holds.delete(el); rowsHeld.delete(el); }
      return;
    }
    const to = heldTo(getComputedStyle(html).touchAction);
    if (to && !holds.has(html)) { setProp(html, "touch-action", to); holds.add(html); }
    holdIn([doc.body], [-Infinity, Infinity]);
  }

  // What the page puts in, or gives another class, style or state, is looked at as the next frame is drawn, with all
  // there is in it (a class reaches that too): who has just unfolded something goes on to scroll it, and the next look
  // comes a second later, or once the page stands still. A touch-action moves nothing that shows. On a page that never
  // stops changing, no more than a small share of the time: what changes meanwhile is looked at together after.
  const toHold = new Set();
  let holdWaits = false, holdFrom = 0;  // from when it may look again
  const TOUCHED = /(?:^|;)\s*(?:overflow|touch-action|display|content-visibility)[-xy]*\s*:[^;]*/gi;  // (what of a box's style tells)
  function holdChanged(records) {
    const told = (style) => String((style || "").match(TOUCHED));
    for (const rec of records) {
      if (rec.type === "childList") { for (const n of rec.addedNodes) if (n.nodeType === Node.ELEMENT_NODE) toHold.add(n); }
      else if (!rec.target.ownerSVGElement && !/^(src|srcset|sizes|href|alt|title|value)$/.test(rec.attributeName) &&
        (rec.attributeName !== "style" || told(rec.oldValue) !== told(rec.target.getAttribute("style")))) toHold.add(rec.target);
    }
    if (!toHold.size || holdWaits) return;
    holdWaits = true;
    setTimeout(() => requestAnimationFrame(() => {
      holdWaits = false;
      const all = toHold.size > 40 || [...toHold].some((el) => el.contains(document.body) || /^(style|link)$/.test(el.localName));
      const roots = all ? [document.body] : [...toHold].filter((el) => el.isConnected && ![...toHold].some((o) => o !== el && o.contains(el)));
      for (const el of toHold) lostHold(el);
      toHold.clear();
      if (!strip || !document.body || wide || passing()) return;
      const from = performance.now();
      if (all && !holds.has(document.body)) holdIf(document.body, getComputedStyle(document.body));
      holdIn(roots, [-1, 3]);
      holdFrom = performance.now() + 30 * (performance.now() - from);
      if (changes) changes.takeRecords();  // its own restyling
    }), Math.max(0, holdFrom - performance.now()));
  }
  // And a box under the finger that no look has held all the same (switched by the state of another box, by a rule put in
  // by a script): too late for this touch, but the next one finds it held.
  function holdUnder(path) {
    if (!strip || !document.body || wide || zoomed()) return;
    for (const el of path) if (el instanceof Element && el !== document.documentElement && !holds.has(el) && !el.hasAttribute(MARK) && !(writing && inWriting(el))) holdIf(el, getComputedStyle(el));
    if (changes) changes.takeRecords();  // its own restyling
  }

  // A page scrolled on past the screens the last look held, without stopping, came to boxes still left as they were:
  // a finger that came down on one there to scroll on slid the page sideways (his GitHub page's table, 11-02, held only
  // once the page had been still a moment). As the page goes, every couple of screens the boxes a few screens toward
  // where it is going are held, in the next frame: a touch-action moves nothing that shows.
  let holdFrame = 0;
  function holdSoon(down) {
    if (holdFrame) return;
    holdFrame = requestAnimationFrame(() => {
      holdFrame = 0;
      if (!strip || !document.body || passing()) return;
      holdBoxes(down ? [-1, 4] : [-4, 1]);
      if (changes) changes.takeRecords();  // its own restyling
    });
  }

  // A touch that lands in a frame laid in from elsewhere (an ad, an embedded video) goes by that frame's own page's
  // touch-action, which none of the above reaches: DuoWide-Frames.user.js, running in frames, holds a frame's page
  // the same way while the page it is laid in is held. Told when that changes; a frame asks as its page starts.
  let framesHeld = false;
  function holdFrames(on) {
    if (on === framesHeld) return;
    framesHeld = on;
    for (const f of document.querySelectorAll("iframe, frame")) {
      try { if (f.contentWindow) f.contentWindow.postMessage(on ? "duowide:hold" : "duowide:free", "*"); } catch (e) { /* gone */ }
    }
  }

  // ---------- keeping the page's bars and controls clear of the strip ----------

  const fixed = new Map();  // element -> { prop: [value, priority] } as the page had them

  // While the script looks a page over, what it restyles changes at once: a page's own transition (a sheet easing to
  // its width) would leave it reading the old size, as if the box were already clear of the strip. Each one gets its
  // transitions back once its new size has been laid out.
  // (What its style holds of them: all of them as one, or, where the page wrote only some, a delay for a row of menu
  // links coming in one after the other, a duration a carousel's script sets, each of those. A style that holds only
  // some reads as holding no transition at all, and those were dropped from the box for good as ours went.)
  // (One under way on it goes on: told it has no transitions at all, a browser drops the one it is in the middle of, and
  // a drawer sliding in as the script ended it before the strip stood at its place at once.)
  const TRANSITION = ["transition-property", "transition-duration", "transition-timing-function", "transition-delay", "transition-behavior"];
  let frozen = null, underWay = null;  // (what is under way as a look begins: element -> its properties)
  function freeze(el) {
    if (!frozen || frozen.has(el)) return;
    if (!frozen.size) {
      document.documentElement.getBoundingClientRect();  // (see unanchor)
      underWay = new Map();
      for (const a of document.getAnimations ? document.getAnimations() : []) {
        const t = a.transitionProperty && a.playState === "running" && a.effect && a.effect.target;
        if (t) underWay.set(t, [...(underWay.get(t) || []), a.transitionProperty]);
      }
    }
    unanchor(el);
    const whole = el.style.getPropertyValue("transition"), on = underWay.get(el);
    frozen.set(el, (whole ? ["transition"] : TRANSITION).map((p) => [p, el.style.getPropertyValue(p), el.style.getPropertyPriority(p)]));
    if (on) el.style.setProperty("transition-property", on.join(), "important");
    else el.style.setProperty("transition", "none", "important");
  }
  function thaw() {
    if (!frozen) return;
    const els = frozen;
    frozen = null;
    if (els.size) document.documentElement.getBoundingClientRect();  // lay out the new sizes before transitions return
    for (const [el, was] of els) {
      el.style.removeProperty("transition");
      for (const [p, value, priority] of was) if (value) el.style.setProperty(p, value, priority);
    }
    anchorAgain();
  }
  // Runs `fn` with fixed boxes on their way to their place (a drawer sliding in, a sheet coming up, a menu not to be seen
  // until its fade has begun) standing there already: a look in the middle of the way would end them by where they were
  // just then, and one that waited until they had come would have them jump there. Where they are on their way is put
  // back before anything is drawn. (Not what goes on and on, nor what fades in one: that is followed as it goes, see
  // repaint.)
  const GOES = /^(transform|translate|scale|opacity|visibility|left|right|top|bottom|width|height|(min|max)(Width|Height)|inset.*|margin.*)$/;
  // (Of all that is on its way, with no `boxes` given: some 80 at most, a page that moves hundreds is moving for show.)
  const held = new Map();  // box held where it is laid out for now -> its own transform
  function atRest(boxes, band, fn) {
    const on = [], list = boxes ? [...boxes] : [], mine = [];
    for (const a of document.getAnimations ? document.getAnimations() : []) {
      if (on.length > 80) break;
      const t = a.playState === "running" && a.effect && !a.effect.pseudoElement && a.effect.target, at = a.currentTime;
      if (!t || typeof at !== "number" || (boxes && !list.some((box) => t.contains(box)))) continue;
      const end = a.effect.getComputedTiming().endTime, says = [...new Set(a.effect.getKeyframes().flatMap((k) => Object.keys(k)))].filter((p) => GOES.test(p));
      if (end < 5000 && at < end - 1 && says.length) on.push([a, at, end, says.some((p) => !/^(opacity|visibility)$/.test(p))]);
    }
    for (const [a, , end] of on) a.currentTime = end - 0.01;
    // (Not one an animation moves: told of another place, it would begin anew. One that fades in as a script moves it is.)
    for (const box of list) if (movedBy(box, band) && !on.some(([a, , , goes]) => goes && a.effect.target.contains(box))) {
      freeze(box);
      held.set(box, [box.style.getPropertyValue("transform"), box.style.getPropertyPriority("transform")]);
      mine.push(box);
      box.style.setProperty("transform", "none", "important");
    }
    try { return fn(); } finally {
      for (const box of mine) {
        const [value, priority] = held.get(box);
        if (value) box.style.setProperty("transform", value, priority); else box.style.removeProperty("transform");
        held.delete(box);
      }
      for (const [a, at] of on) if (a.playState === "running") a.currentTime = at;
    }
  }
  // How far a box is moved sideways just now from where it is laid out, on the screen, by a script or under a finger, a
  // step at a time (a drawer coming in, at rest once it is moved no more), or 0: one partly past one side of the screen,
  // or moved within the last few frames. (One centered by half of its own width stays that much of it over as it is
  // ended before the strip, or the words in it change: that is no move.)
  const steps = new WeakMap();  // fixed box -> { dx, by: that in its own widths, at: when it last changed }
  function movedBy(box, { min, max }) {
    if (held.has(box)) return 0;
    const r = box.getBoundingClientRect(), t = r.width < 1 ? "none" : getComputedStyle(box).transform;
    if (t === "none") { steps.delete(box); return 0; }
    const m = new DOMMatrixReadOnly(t), dx = m.is2D && Math.abs(m.a - 1) < 0.001 && Math.abs(m.b) < 0.001 && Math.abs(m.c) < 0.001 ? m.e : 0;
    const was = steps.get(box), by = dx / r.width, now = performance.now();
    const at = was && Math.abs(dx - was.dx) > 0.5 && Math.abs(by - was.by) > 0.002 ? now : was ? was.at : -Infinity;
    steps.set(box, { dx, by, at });
    if (!dx || r.left >= max - 0.5 || r.right <= min + 0.5) return 0;
    if ((r.left < min - 2) === (r.right > max + 2) && now - at > 150) return 0;
    if (r.left - dx < min - 2 || r.right - dx > max + 2) return 0;
    steps.get(box).at = now;  // (ended before the strip it may no longer reach past the side it comes in from)
    return dx;
  }
  // A look tries room on a box and takes it back, measuring in between (see forGood, narrowed, tryPass). WebKit now
  // holds what shows where it is as a box above it grows or shrinks (CSS scroll anchoring, in the page and in each box
  // that scrolls), and it held it for one of the two and not the other, leaving the page scrolled by as much as the box
  // changed in the trial: on a DC post of captures, each look tried room on the picture whose foot showed at the top
  // (its 댓글 button under the strip), and each time he stopped scrolling the page jumped by the 82 to 104 points a
  // picture lost (his recording, 12-20: "스크롤 내릴때마다 뭔가 바뀌는거같냐?"). What a look keeps it holds in place
  // itself (see keepAnchor), and its measures read where boxes are in the window, which a scroll between two reads
  // moves. So while the script restyles a box, the anchoring of the page and of each box around it that scrolls is off,
  // on again once the new sizes are laid out. (On those boxes themselves: a sheet put in or taken out has WebKit work
  // out the style of the whole page again, 20 ms on Apple's page each time, 100 on GitHub's.) What the page itself has
  // just changed is laid out first, while it is still on: off by then, what showed went down by as much as a box above
  // it had grown.
  // (A box that scrolls -> its own overflow-anchor while ours holds it off; and the boxes gone up through to find them.)
  const unanchored = new Map(), walked = new Set();
  function unanchor(el) {
    for (let e = el; e && !walked.has(e); e = up(e)) {
      walked.add(e);
      if (e !== document.documentElement) {
        const cs = getComputedStyle(e);
        if (/^(visible|clip)$/.test(cs.overflowX) && /^(visible|clip)$/.test(cs.overflowY)) continue;
      }
      unanchored.set(e, [e.style.getPropertyValue("overflow-anchor"), e.style.getPropertyPriority("overflow-anchor")]);
      e.style.setProperty("overflow-anchor", "none", "important");
    }
  }
  function anchorAgain() {
    for (const [e, [value, priority]] of unanchored) {
      if (value) e.style.setProperty("overflow-anchor", value, priority);
      else e.style.removeProperty("overflow-anchor");
    }
    unanchored.clear();
    walked.clear();
  }

  // A rule of the page's own marked !important wins over a box's style without the mark: Hyundai Card holds the sides of
  // its paragraphs with classes (pd_x12: padding 12px on each side, !important), so the room given a centered line
  // never took and the line ran on under the strip (12-08). Room on a box's sides that doesn't take so is held as the
  // page holds its own. (Read back as it is laid down, no layout: a margin reads as laid out, so margins are left as
  // they are.)
  const SIDES = /^(padding-(left|right)|max-width)$/;
  // While a pass ahead of the page runs (see moveAhead), what each box had before the pass touched it, so that all of the
  // pass can be put back: box -> prop -> [its style's value, priority, our saved entry or none].
  let journal = null;
  function note(el, prop) {
    let m = journal.get(el);
    if (!m) journal.set(el, (m = new Map()));
    if (m.has(prop)) return;
    const saved = fixed.get(el);
    m.set(prop, [el.style.getPropertyValue(prop), el.style.getPropertyPriority(prop), saved && prop in saved ? saved[prop].slice() : undefined]);
  }
  function setProp(el, prop, value, priority = "important") {
    if (writing && inWriting(el)) return;
    if (journal) note(el, prop);
    freeze(el);
    let saved = fixed.get(el);
    if (!saved) fixed.set(el, (saved = {}));
    if (!(prop in saved)) saved[prop] = [el.style.getPropertyValue(prop), el.style.getPropertyPriority(prop)];
    el.style.setProperty(prop, value, priority);
    if (!priority && SIDES.test(prop) && /^[\d.]+px$/.test(value) && Math.abs(parseFloat(getComputedStyle(el).getPropertyValue(prop)) - parseFloat(value)) > 0.01) el.style.setProperty(prop, value, "important");
    saved[prop][2] = styleOf(el, prop);  // (ours, as it reads back: see taken)
  }
  // A pad is put back the way the look set it. Most are set with no mark, and a side that does not take is then held
  // as the page holds its own (see SIDES). A field narrowed so a control at its end could slide in is held with the
  // mark the trial used: narrowed() sets the margin with it, and a margin put back with no mark loses to a page rule
  // of margin-left: 0 !important, while the narrower width stays. (A 200px field tried at 40–200 came back at 0–160.)
  function putPad(m) {
    for (const [p, v] of Object.entries(m.props)) setProp(m.el, p, v, m.held && p in m.held ? m.held[p] : "");
  }
  const styleOf = (el, prop) => el.style.getPropertyValue(prop) + "!" + el.style.getPropertyPriority(prop);
  // Whether a rule of the page's own, come since, holds one of these over ours.
  const overruled = (el, props) => {
    const cs = getComputedStyle(el);
    return props.some((p) => { const v = el.style.getPropertyValue(p); return SIDES.test(p) && /^[\d.]+px$/.test(v) && !(Math.abs(parseFloat(cs.getPropertyValue(p)) - parseFloat(v)) <= 0.5); });
  };
  // What of ours on a box the page has written over since: a page's script that writes a box's whole style anew (its
  // cssText, its style attribute) drops ours with it.
  function taken(el) {
    const saved = fixed.get(el);
    return saved ? Object.keys(saved).filter((p) => saved[p][2] !== undefined && styleOf(el, p) !== saved[p][2]) : [];
  }

  // Ours is taken back where it still reads as we left it. One the page has written over since is the page's as it
  // now stands (see taken; so untuck goes about it too): given what the box had before ours, a style the page had
  // written since went back to the one from when the box was fitted, a row's at the next look, a header's shadow as
  // the page was let go before one.
  // The shorthands that must be set whole (see cutProps) still go back whole: if a page changes one part,
  // giving up ownership of the shorthand would leave our other part in place.
  const SET_WHOLE = /^(overflow|white-space)$/;
  function unsetProps(el, props) {
    const saved = fixed.get(el);
    if (!saved) return;
    freeze(el);
    for (const prop of props) {
      if (!(prop in saved)) continue;
      if (journal) note(el, prop);
      const [value, priority, mine] = saved[prop];
      if (mine === undefined || SET_WHOLE.test(prop) || styleOf(el, prop) === mine) {
        if (value) el.style.setProperty(prop, value, priority);
        else el.style.removeProperty(prop);
      }
      delete saved[prop];
    }
    if (!Object.keys(saved).length) fixed.delete(el);
  }

  function unfix() {
    for (const [el, saved] of fixed) unsetProps(el, Object.keys(saved));
    fixed.clear();
    movers = [];
    cameFrom = new WeakMap();
    writers.clear();
    bars.clear();
    holds.clear();
    rowsHeld.clear();
    contained.clear();
    holdFrames(false);
    insets.clear();
    for (const box of reading.keys()) box.removeAttribute(READS);
    reading.clear();
    unsurveyed = true;
    roomed.clear();
    early.clear();
    anew.clear();
    shades.clear();
    shadeSizes.disconnect();
    goneThrough = new WeakMap();
    loosed = new Set();
    unshown = new WeakMap();
    showing.disconnect();
    outs.clear();
    outsRows = new Set();
    outsSeen.clear();
    outsWatched = new WeakSet();
    outSizes.disconnect();
    ends.clear();
    painting.clear();
    keepers.clear();
    handed.clear();
    placed.clear();
    brought.clear();
    edges.clear();
    edged.clear();
    unframed = false;
    wideAt = 0;
    heldAt(null);
    if (document.documentElement) document.documentElement.removeAttribute(FRAME);  // (<html> holds the room again)
  }

  // What a box's padding and borders add to the width it is given, unless that width counts them already.
  const besides = (cs) => (cs.boxSizing === "border-box" ? 0 :
    ["paddingLeft", "paddingRight", "borderLeftWidth", "borderRightWidth"].reduce((s, k) => s + (parseFloat(cs[k]) || 0), 0));

  // What a box keeps from the screen's edge on the strip's side, up to 16px: it keeps as much from the strip once inside.
  // (Beside another window, on the side it reaches past.)
  const margin = (r) => {
    const { hi, min, max } = clearBand(), right = strip.side === "right" || (strip.side === "both" && r.right > hi + 0.5);
    return Math.max(0, Math.min(16, right ? max - r.right : r.left - min));
  };
  // Beside another window, how far a box gives way on each side to clear the strips there, keeping as much from them as
  // it kept from the page's ends.
  function sidesOf(b, band = clearBand()) {
    const { lo, hi, min, max } = band, g = strip.gap, keep = (d) => Math.max(0, Math.min(16, d));
    return { left: b.left < lo - 0.5 ? Math.min(g, lo - b.left + keep(b.left - min)) : 0, right: b.right > hi + 0.5 ? Math.min(g, b.right - hi + keep(max - b.right)) : 0 };
  }

  // The part of the screen the strip leaves clear [lo, hi] and the whole screen [min, max], in the coordinates the
  // page's boxes report. Safari counts only the clear part as the visible page (innerWidth) starting at x = 0, so the
  // strip lies past its right end, or before x = 0 when the page is held scrolled by the strip's width. Beside another
  // window, the page runs a strip's width past both ends.
  function clearBand() {
    const W = document.documentElement.clientWidth, g = strip.gap, v = innerWidth, both = strip.side === "both";
    if (v < W - 1) return strip.side === "left" ? { lo: 0, hi: v, min: -g, max: v } : both ? { lo: 0, hi: v, min: -g, max: v + g } : { lo: 0, hi: v, min: 0, max: v + g };
    // A browser that lays the strip inside the visible page (the Chromium test harness).
    return strip.side === "left" ? { lo: g, hi: W, min: 0, max: W } : both ? { lo: g, hi: W - g, min: 0, max: W } : { lo: 0, hi: W - g, min: 0, max: W };
  }

  // Fixed boxes on the page, outermost only, hidden ones too (a bar that appears once the page scrolls). Safari does not
  // hit-test under its strip, so they are found by walking the page. By their style: asked for the offsetParent or the
  // boxes of something in a part the page has folded away for now (content-visibility, a closed <details>), WebKit lays
  // that part out anew every time, and Wikipedia's folded sections, 5,000 boxes, held each look and each small change up
  // by an eighth of a second (his word, 12-27: "반응이 느릴때가 있는데"). Nothing in such a part shows, nor is it placed on
  // the screen by itself. Widgets a page takes from elsewhere keep theirs inside a component
  // of their own (a shop's overseas-cart bar): its open inside is walked as well. The open insides the walk goes through
  // are kept for the look that follows, which finds players in them too (see scanMovers), and watched for players
  // coming into them (a video's picture that turns into its frame when pressed).
  const holderOf = new WeakMap();  // fixed box -> the fixed box it is in, if any
  let shadows = [];  // the open insides of components the last walk went through
  const shadowsWatched = new WeakSet();
  const shadowAdds = new MutationObserver((records) => {
    if (strip && records.some((rec) => [...rec.addedNodes].some((n) => n.nodeType === Node.ELEMENT_NODE && (n.matches(MEDIA) || !!n.querySelector(MEDIA))))) refixAllSoon();
  });
  // (With `around`, only of what is in those boxes: see rowsAround.)
  function fixedBoxes(around = null) {
    const found = [], roots = [];
    // (A page held still under what it opens has its <body> fixed on the screen, and may move that by nothing meanwhile:
    // what is fixed in there is placed against it then, and on the screen all the same. Daum's menu was taken for a part
    // of the page, and the button at its end stayed under the strip, 12-27.)
    const bcs = getComputedStyle(document.body), still = bcs.position === "fixed" && Math.abs(overBy(document.body, bcs, document.body.offsetWidth)[0]) < 1;
    const walk = (root, within = null) => {  // `within`: the fixed box the walk is in
      const acceptNode = (el) => {
        const cs = getComputedStyle(el);
        if (cs.display === "none" || inClosed(el)) return NodeFilter.FILTER_REJECT;
        while (within && !within.contains(el)) within = holderOf.get(within) || null;
        if (el.shadowRoot) { roots.push(el.shadowRoot); walk(el.shadowRoot); }
        // One in a box that is moved or drawn to scale is placed against that box, which then counts as its
        // offsetParent, and is no bar of the page's. In a fixed box that slides as a whole (a menu coming in from the
        // side, its close button placed past its edge) it is one still.
        if (cs.position === "fixed" && (within || el.offsetParent === null || (still && el.offsetParent === document.body)) && el.getClientRects().length) {
          found.push(el);
          holderOf.set(el, within);
          within = el;
        }
        // (What sits inside a fixed box moves with it, except a fixed box in it, which is placed on the screen by
        // itself: a message's own close button bar inside a fixed layer.)
        return folds(cs) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
      };
      if (root.nodeType === Node.ELEMENT_NODE && root !== document.body && acceptNode(root) === NodeFilter.FILTER_REJECT) return;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, { acceptNode });
      while (walker.nextNode());
    };
    const barAround = (e) => { for (let a = up(e); a; a = up(a)) if (walkedBars.has(a)) return a; return null; };
    if (around) { for (const box of around) if (inLayout(box)) walk(box, barAround(box)); } else walk(document.body);
    shadows = around ? [...new Set([...shadows.filter((s) => s.host.isConnected), ...roots])] : roots;
    for (const s of roots) if (!shadowsWatched.has(s)) {
      shadowsWatched.add(s);
      shadowAdds.observe(s, { childList: true, subtree: true });
      for (const type of ["load", "play"]) s.addEventListener(type, noteMedia, true);
    }
    return found;
  }

  // Whether what a box holds is folded away in it for now (hidden="until-found", content-visibility), and whether a box
  // is so in a closed <details>.
  const folds = (cs) => cs.contentVisibility === "hidden";
  const inClosed = (e) => { const p = e.parentElement; return !!p && p.localName === "details" && !p.open && e.localName !== "summary"; };
  // Whether a box is laid out: displayed, and in no such part. To say where something in one lies, WebKit lays out all
  // of it, which it leaves undone otherwise: asked first, before a look measures what it finds all over the page.
  const inLayout = (e) => !e.checkVisibility || e.checkVisibility();
  // The box a box is laid in, out of a component's open inside into the page as well.
  const up = (e) => e.parentElement || (e.parentNode && e.parentNode.host) || null;
  // How far down a box goes with what runs on out of it. A page may hold <html>, <body> and its own wrapper at the height
  // of the window and let all it shows run out of them: once those were a few screens up, all of Korean Wikipedia's
  // mobile page was passed over with them, and nothing further down was ever fitted (his screenshot, 12-27:
  // "위키백과는 자기마음대론데??").
  const bottomOf = (e, r) => (e.scrollHeight > e.clientHeight + 1 && getComputedStyle(e).overflowY === "visible" ? Math.max(r.bottom, r.top + e.clientTop + e.scrollHeight) : r.bottom);
  const inFixed = (el, boxes) => { for (let e = el; e && e !== document.body; e = up(e)) if (boxes.has(e)) return true; return false; };

  const watched = new WeakSet();
  const sizes = new ResizeObserver(() => {
    if (!strip) return;
    refixSoon(60);
    awaited++;
    requestAnimationFrame(() => { awaited--; });
    checkBars();  // (in the frame it shows its new size in)
  });
  // Pictures that load, and other changes in the page's height, move rows up and down the page.
  const pageSize = new ResizeObserver(() => { if (strip) refixAllSoon(400); });
  let pageWatched = null;  // the <body> it watches

  // Safari paints its whole strip in one solid color, hiding the page under it (a white strip over a post, a black one
  // beside a video), whenever it finds a fixed or sticky box at the middle of the strip's edge: a bar across the page
  // as it scrolls past the middle of the screen, a player held at the top, a layer over the page. It looks at that one
  // point, through what is there first, and passes over a small fixed box. A small one of ours sits there above
  // everything, showing nothing and taking no touches, so the strip stays glass. It goes in as soon as the page is
  // widened, before the page's own boxes are drawn. Beside another window, where the strip may be on either side, one
  // sits at each edge of the part shown.
  // The point is 4 points in from the end of the part fixed boxes are laid out in (as wide as the screen), halfway
  // down it as far as the page reaches, and a box counts as small by the same part (WebKit's
  // LocalFrameView::fixedContainerEdges). Ours is a line a point high at the top of the window, small at any height,
  // and what it holds hangs down past the foot of the window from it: Safari finds that wherever the middle is, and
  // counts ours, the fixed box it is in.
  // Nothing else of ours may lie over it there: a box Safari finds first that is hidden or all but clear and takes no
  // touches has it look again past everything that takes no touches, ours too. Our scroll bar runs along that very
  // edge, and faded out it stayed in place over ours: Naver Cafe's sticky search bar was found under it, and the strip
  // went gray as the keyboard came up and stayed so while that bar showed (his recordings, 11-02 and 11-03; macOS
  // WebKit paints its strip so too, test/strip-color.swift). The bar goes in under ours, and is hidden once it has
  // faded (see showBar).
  let edge = null, edgeCss = "", edgeLeft = null, edgeLeftCss = "";
  const cssOf = (css) => Object.entries(css).map(([k, v]) => `${k}:${v}!important`).join(";");
  const guards = () => (strip && strip.side === "both" ? [edge, edgeLeft] : [edge]).filter(Boolean);
  function guardBox(side) {
    const box = document.createElement("div");
    box.setAttribute(MARK, "edge");
    box.setAttribute("aria-hidden", "true");
    // An empty box with no color counts as nothing there, so it holds one: what Safari finds there first is that, a
    // box with no ::backdrop of its own in the top layer either (see topEdge). (Fixed boxes take no room in the page,
    // nor does what they hold: it doesn't make the page longer.)
    const fill = document.createElement("div");
    fill.style.cssText = cssOf({ position: "absolute", display: "block", top: "0", [side]: "0", width: "100%", height: "200vh", margin: "0", padding: "0",
      border: "0", background: "none", "pointer-events": "none" });
    box.appendChild(fill);
    return box;
  }
  function guardEdge() {
    if (!strip || strip.side === "left") { if (edge) edge.remove(); if (edgeLeft) edgeLeft.remove(); lifted = new Set(); return; }
    if (!edge) edge = guardBox("right");
    const { lo, hi, min, max } = clearBand(), both = strip.side === "both";
    const at = (side, width) => cssOf({ position: "fixed", top: "0", height: "1px", right: side === "right" ? "0" : "auto", left: side === "left" ? "0" : "auto",
      bottom: "auto", width: `${width}px`, margin: "0", padding: "0", border: "0", display: "block", overflow: "visible", opacity: "1", visibility: "visible",
      background: "none", transform: "none", "pointer-events": "none", "z-index": "2147483647" });
    const css = at("right", max - hi + 8);
    if (css !== edgeCss || !edge.style.cssText) { edge.style.cssText = css; edgeCss = css; }
    if (both) {
      if (!edgeLeft) edgeLeft = guardBox("left");
      const left = at("left", lo - min + 8);
      if (left !== edgeLeftCss || !edgeLeft.style.cssText) { edgeLeft.style.cssText = left; edgeLeftCss = left; }
    } else if (edgeLeft) edgeLeft.remove();
    const out = guards().filter((e) => e.parentNode !== document.documentElement), back = out.length > 0;
    if (back) {
      for (const e of out) document.documentElement.appendChild(e);
      lifted = new Set();  // (in again, under all the top layer holds)
    }
    topEdge(!back);
    if (back && document.body) release();
  }

  // What the page shows in the top layer (a dialog shown over the page, a popover: a sign-in sheet, a menu) is drawn over
  // all the rest, ours as well: Safari finds it at the strip's edge and paints the strip in one solid color for as long
  // as it shows, hiding what the page draws under the strip (chatgpt.com's sign-in sheet beside a black strip). While the
  // page has one open, ours goes into the top layer too, after it, as a popover of its own, which takes no touches and
  // no focus; once the page has none open it comes back out, so that the page's own rules on what is open don't count
  // it. Safari looks through what takes no touches, the rest of the page held still under a dialog included, but takes
  // a box in the top layer that it finds itself, rather than one inside it, for a dimmed page by its ::backdrop: ours
  // has none, and what it finds is the box inside it (see guardEdge). Shown in the same task as the page's, or in the
  // frame it is drawn in, it is there before Safari looks; shown later (one the browser tells only afterwards),
  // Safari's color is let go of as well.
  let lifted = new Set();  // the page's ones in the top layer, ours went in after
  function topOnes() {
    const out = [];
    for (const sel of ["dialog:modal", ":popover-open"]) {
      try {
        for (const root of [document, ...shadows]) for (const e of root.querySelectorAll(sel)) if (!e.hasAttribute(MARK)) out.push(e);
      } catch (e) { /* (no top layer of that kind) */ }
    }
    return out;
  }
  function topEdge(late = false) {
    const mine = guards().filter((e) => e.isConnected);
    if (!mine.length) return;
    const ones = topOnes(), fresh = ones.some((e) => !lifted.has(e));
    lifted = new Set(ones);
    if (!ones.length) { for (const box of mine) if (box.hasAttribute("popover")) box.removeAttribute("popover"); return; }
    if (!fresh) return;
    try {
      for (const box of mine) {
        if (box.getAttribute("popover") !== "manual") box.setAttribute("popover", "manual");
        if (box.matches(":popover-open")) box.hidePopover();
        box.showPopover();
      }
    } catch (e) { return; }  // (no popovers)
    if (late) release();
  }

  // A page may take it out (a framework putting <html> back the way it rendered it, as mlb.com's does once it starts):
  // it goes back at once, before Safari draws the page without it, so no color is taken that the full-page layer would
  // have to let go of, flashing the top of the screen. A page that keeps taking it out gets it back at the next look.
  let edgeTakes = [];
  function edgeTaken() {
    if (!strip || strip.side === "left") return;
    const out = guards().filter((e) => !e.isConnected);
    if (!out.length) return;
    const now = performance.now();
    edgeTakes = edgeTakes.filter((t) => now - t < 1000).concat(now);
    if (edgeTakes.length > 5) return;
    for (const e of out) document.documentElement.appendChild(e);
    if (changes) changes.takeRecords();  // its own
  }

  // Safari keeps the color of the box it last painted its strip from for as long as that box shows, even with ours in
  // front of it: one it found before ours went in (a page drawn before the script came, or one that took ours away)
  // would keep the strip painted. A layer of ours over the whole page, all but clear, takes its place for a frame
  // (Safari takes it for the page dimmed under a sheet and keeps the color) and then goes, and the color goes with it.
  function release() {
    const stand = document.createElement("div");
    stand.setAttribute(MARK, "edge");
    stand.setAttribute("aria-hidden", "true");
    stand.style.cssText = cssOf({ position: "fixed", inset: "0", width: "auto", height: "auto", margin: "0", padding: "0", border: "0",
      display: "block", overflow: "visible", opacity: "1", visibility: "visible", background: "rgba(128, 128, 128, 0.01)", transform: "none",
      "pointer-events": "none", "z-index": "2147483647" });
    document.documentElement.appendChild(stand);
    // (Over what the page shows in the top layer, in there too: see topEdge.)
    if (lifted.size) try { stand.setAttribute("popover", "manual"); stand.showPopover(); } catch (e) { /* (no popovers) */ }
    requestAnimationFrame(() => requestAnimationFrame(() => stand.remove()));
  }

  function refix(all = false) {
    if (!strip || !document.body || passing()) return;
    seekWriting();
    const band = clearBand();
    // (The <body> there now: a page that brings each of its pages in as a new one, as a framework's page visits do,
    // left the watch on the one it took out, and what its pictures moved as they came waited for a scroll or a tap.)
    if (pageWatched !== document.body) {
      if (pageWatched) pageSize.unobserve(pageWatched);
      pageSize.observe((pageWatched = document.body));
    }
    frozen = new Map();
    try {
      guardEdge();
      const boxes = refixBars(band, all);
      if (all) {
        lastFull = performance.now();
        cameSince = false;
        keepLooked();
        wholeScreen();  // (sheets and rules the page added since)
        moveShadows();
        frame();  // (before the rest: what the page shows is measured where it then lies)
        loosenPage();
        pin();
        if (!strip) return;  // (let go there: a page wider than the screen for a second, or one that slid itself, see pin and aside)
        atRest(null, band, () => scanMovers(band, boxes));  // (a card still growing, a tab's page sliding in: by where they will be)
        holdBoxes();
        lookMs = performance.now() - lastFull;
        if (dbg && dbg.log) dbg.log.push([Math.round(lastFull), Math.round(lookMs)]);  // tests: when looks ran, how long
        lookedOver(scanY - 3 * windowHeight(), scrollY + 6 * windowHeight());
        moveAboveSoon(0);  // (once it stands still, see moveAbove)
      } else if (edgeSeen.width) {  // (a menu past the screen's edge shown, or hidden again)
        edgeSeen.width = 0;
        pin();
      }
    } finally { thaw(); }
    if (changes) changes.takeRecords();  // its own restyling
  }

  // The fixed boxes: each ended before the strip, or moved out from under it. Gives those the rest of a look leaves out.
  function refixBars(band, all) {
    const boxes = new Set(fixedBoxes()), was = bars, wasPages = pages, free = [];
    // One the page fixes still, but whose place is that of a box around it for now, moved over as a menu opens beside it,
    // goes with that box as it lies (see fixedBoxes): let go of, Daum's notice of its app jumped wider as it slid away,
    // and back as the menu closed (12-27).
    const carried = (el) => el.isConnected && el.getClientRects().length > 0 && getComputedStyle(el).position === "fixed";
    const along = new Set([...was].filter((el) => !boxes.has(el) && carried(el)));
    bars = new Set([...boxes, ...along]);
    for (const [box, kind] of kinds) if (!bars.has(box) || (kind.page && barNow(box))) kinds.delete(box);
    if (all) notePage(boxes);
    walkedBars = new Set(boxes);
    atRest(boxes, band, () => {
      wipeSeen = new Set();
      backedOff = new Set();
      // The page's own geometry, including a bar a sizeless fixed box shows in its place: a later look would otherwise
      // measure a bar already ended at the strip. The overwrite is counted before that fit is taken back, or the
      // saved style the count reads is already gone.
      for (const box of boxes) {
        if (getComputedStyle(box).visibility !== "hidden") restoreFitted(box);
      }
      markCarried(boxes);
      pages = new Set([...along].filter((box) => wasPages.has(box)));
      for (const box of [...boxes]) {
        if (getComputedStyle(box).visibility !== "hidden" && clearBar(box, band)) { boxes.delete(box); pages.add(box); }  // (the page itself)
        // Safari settles fixed boxes against the wider page a moment after the page itself; look again when they do.
        if (!watched.has(box)) { watched.add(box); sizes.observe(box); }
      }
      // A box the page fixed for a while and lets go of again (the page held still under a sheet, scrolling once more as
      // the sheet closes) gets back what it had: still narrowed, the page would end at the strip, white beside it.
      for (const el of was) {
        if (bars.has(el) || !el.isConnected) continue;
        if (el.getClientRects().length) { unbar(el); free.push(el); } else bars.add(el);  // (hidden: seen to once it shows)
      }
      for (const box of bars) { const at = underStrip(box, band); if (at) leftAs.set(box, at); else leftAs.delete(box); }
    });
    // What one let go of holds is the page's again, and has room of its own from the same step on: left to the next look,
    // the icons of Google's search stood under the strip as the search closed over the results.
    if (!all) for (const el of free) fitPart(el, band, boxes);
    return boxes;
  }

  // Puts what a box holds in place, as the look would, with nothing around it looked at anew.
  function fitPart(el, band, boxes) {
    const H = windowHeight(), r = el.getBoundingClientRect(), top = Math.max(r.top, -H) - 1, bottom = Math.min(bottomOf(el, r), 2 * H) + 1;
    if (bottom <= top || !reach(band).hidden(r.left, r.right)) return;
    scanMovers(band, boxes, { up: false, edge: top, span: [top, bottom], words: [top, bottom], clear: (q, slack = 0) => q.top >= top - slack && q.bottom <= bottom + slack });
  }

  // A fixed box shown, or let go of, is put in place in the frame it shows in. Found only at the look after, a third of
  // a second to one second on, what a page opens over itself (a search, a menu, a notice about cookies) and what it puts
  // a header into as it scrolls stood wide first and then moved in from the strip, each time it was opened (his
  // recording, 12-27, Google's search). So in a frame in which the page has switched a class or a style or has put
  // something in, its fixed boxes are gone through, a few milliseconds, and looked at if one lies under the strip that
  // did not at the last look, or is ended by us and no longer fixed: DC's header, which becomes the top of its search
  // screen as that opens over the results, held the whole screen inside the part shown for a second, white under the
  // strip beside its gray. (Not one fitted in place of the sizeless fixed box it is in: taken for one let go of, it had
  // the whole page looked over at each change of an attribute anywhere on it.) This goes on while the page scrolls: a
  // header is fixed and let go of just then, and only what is on it is touched.
  // So too with a field or a button that came to lie under the strip without being put in or fixed, by a class on it or
  // on what is around it: IKEA's search field grows as it is pressed, over the button beside it, and its last part stood
  // under the strip until he had stopped typing (12-27); Yahoo's header shows two more buttons as the page scrolls.
  const leftAs = new WeakMap();  // fixed box still under the strip after a look, as it is to be: where it lay
  let walkedBars = new Set();    // the fixed boxes as last gone through
  // Where a fixed box lies if it reaches under the strip (or what a sizeless one shows in its place), or "".
  function underStrip(box, band) {
    if (!box.isConnected) return "";
    const cs = getComputedStyle(box), r = box.getBoundingClientRect(), { min, max } = band;
    if (cs.visibility === "hidden") return "";
    if (r.height >= 1 && r.height < 8 && !box.firstElementChild) return "";  // (a line that tells how far one has read, longer in each frame: seen to by the looks)
    if (r.width < 1 || r.height < 1) return [...box.children].map((c) => (getComputedStyle(c).position === "absolute" ? underStrip(c, band) : "")).join("");
    if (r.left >= max - 0.5 || r.right <= min + 0.5) return "";  // (off the screen)
    const dx = movedBy(box, band), left = r.left - dx, right = r.right - dx;
    if (!dx && (left < min - 2) !== (right > max + 2)) return "";  // (on its way in, to where can't be told)
    return reach(band).hidden(left + 0.5, right - 0.5) ? [left, right].map(Math.round).join() + ";" : "";
  }
  // Where a change to some boxes may have moved something sideways, or fixed it on the screen: for each, the nearest box
  // around it nearly as wide as the screen, out of which nothing else goes but up or down, or itself where it lies apart
  // from what is around it; and what lies over the page beside that (a menu shown by a class on its button), or comes next
  // after it. Null for the whole page. Pages switch a class in every frame they scroll in (Yahoo, Apple, on what comes
  // into view), and with all that is on the page gone through each time that took a seventh of the time. What a rule
  // reaches from further off is found once the page is still (see fitShown).
  function rowsAround(nodes) {
    const out = new Set(), apart = (e) => /absolute|fixed/.test(getComputedStyle(e).position), wide = (e) => e.getBoundingClientRect().width >= strip.full * 0.9;
    for (const n of nodes) {
      if (!n.isConnected) continue;
      if (n.contains(document.body) || /^(style|link)$/.test(n.localName)) return null;
      if (document.head && document.head.contains(n)) continue;
      let box = n;
      if (!apart(n)) while (!wide(box) && up(box) && up(box) !== document.body) box = up(box);
      out.add(box);
      if (box === n) for (let e = n.nextElementSibling, i = 0; e && i < 40; e = e.nextElementSibling, i++) if (apart(e) || (i < 2 && e.getElementsByTagName("*").length < 300)) out.add(e);
    }
    return [...out].filter((box) => { for (let a = up(box); a; a = up(a)) if (out.has(a)) return false; return true; });
  }
  // Whether a fixed box waits to be ended, or let go of: of all on the page, of those in `around` and those known
  // already, or of `some`. One the page has written the style of anew over ours waits too, where it lay as it was left:
  // a notice about cookies, its room inside it, had its close button go back under the strip as it came to rest, for a
  // second.
  function barsDue(band, some = null, around = null) {
    const found = some || new Set(around ? [...[...walkedBars].filter((box) => box.isConnected && box.getClientRects().length && getComputedStyle(box).position === "fixed"), ...fixedBoxes(around)] : fixedBoxes());
    if (!some) walkedBars = found;
    for (const box of some || bars) {
      if (bars.has(box) && getComputedStyle(box).position !== "fixed" && box.isConnected && fixed.has(box) && !standsIn(box) && box.getClientRects().length) return true;
    }
    const lost = (box) => fixed.has(box) && taken(box).some((p) => BAR_PROPS.includes(p));
    return atRest(found, band, () => [...found].some((box) => { const at = pages.has(box) && !barNow(box) ? "" : underStrip(box, band); return at && (at !== leftAs.get(box) || lost(box)); }));
  }
  let barsFrame = false, barsAll = false, barsSpent = 0, barsAt = 0, wholeMs = 0;  // (wholeMs: what it took to go through the whole page for nothing, a page where that is little gone through whole each time)
  // What changed since they were last gone through (nothing given: something was pressed or opened), and what was put in.
  // Of what changes in frame after frame for nothing (a ticker a script moves, or puts in anew), only the fixed boxes
  // themselves are looked at: a drawer a script slides in is there in one of those frames. (By what of a box changes: a
  // page that writes how far it has scrolled into the style of its header in every frame may switch a class on it once.)
  const barsBy = new Map(), barsOnly = new Set(), barsNear = new Set();  // (barsBy: box -> what changed on it: attributes, "" for what it holds)
  const barsVain = new WeakMap();  // box -> what changed on it -> [how often it did lately for nothing, since when]
  function seeBars(by = null, added = []) {
    const now = performance.now(), tired = (n, what) => { const v = barsVain.has(n) && barsVain.get(n).get(what); return !!v && v[0] >= 6 && now - v[1] <= 1500; };
    const see = (n, what, near) => { if (!barsBy.has(n)) barsBy.set(n, new Set()); barsBy.get(n).add(what); barsNear.add(near); };
    if (!by) barsAll = true;
    else for (const [n, what] of by) if (!tired(n, what)) see(n, what, n); else if (walkedBars.has(n)) barsOnly.add(n);
    for (const n of added) if (!tired(n.parentElement, "")) see(n.parentElement, "", n); else for (const e of [n, ...n.children]) barsOnly.add(e);
    if (barsFrame || !(barsAll || barsBy.size || barsOnly.size)) return;
    barsFrame = true;
    beforeDrawn(() => { if (barsFrame) checkBars(); });
  }
  function checkBars() {
    const t0 = performance.now(), by = [...barsBy], some = barsAll || by.length || !barsOnly.size ? null : new Set([...barsOnly].filter((e) => e.isConnected && (bars.has(e) || getComputedStyle(e).position === "fixed"))), most = barsAll ? 240 : 120;
    const near = barsAll || some ? null : [...barsNear, ...barsOnly];
    barsFrame = barsAll = false;
    for (const set of [barsBy, barsOnly, barsNear]) set.clear();
    barsSpent = Math.max(0, barsSpent - (t0 - barsAt) / 8);
    barsAt = t0;
    if (!strip || !document.body || passing() || (some && !some.size) || barsSpent > most) return;  // (a tenth of the time or so: the look after sees to the rest)
    const band = clearBand();
    let due = false, around = null;
    frozen = new Map();
    try {
      around = near && wholeMs > 2 ? rowsAround(near) : null;
      due = barsDue(band, some, around);
      if (due) { seekWriting(); refixBars(band, false); }
      // (Words that can't wrap in what this has shown, the answer to a question unfolded, have the page run on past the screen.)
      if (!some && document.documentElement.scrollWidth > Math.max(strip.full, wideThen) + 1) loosenPage();
    } finally { thaw(); }
    if (changes) changes.takeRecords();  // its own restyling
    if (!some && lastFull > 0 && (barsSpent < most / 2 || !moving())) due = fitStuck(band, around) || due;  // (while the page moves, half of that time is the fixed boxes' own)
    if (!some && !around && !due) wholeMs = performance.now() - t0;
    for (const [n, whats] of by) {
      if (due) { barsVain.delete(n); continue; }
      if (!barsVain.has(n)) barsVain.set(n, new Map());
      const of = barsVain.get(n);
      for (const what of whats) { const v = of.get(what); of.set(what, v && t0 - v[1] < 1500 ? [v[0] + 1, v[1]] : [1, t0]); }
    }
    barsSpent += performance.now() - t0;
  }

  // The fields and buttons on the screen (or soon there, as the page moves) that lie under the strip and did not at the
  // last look, or will once what is on its way is there, put in place by themselves, or else by a look (not while he
  // types). Whether there were any.
  function fitStuck(band, around) {
    const bound = new Set([...bars].filter((b) => !pages.has(b)));
    const { hidden, covered } = reach(band), under = (e) => { const q = e.getBoundingClientRect(); return e.matches(FIELD) ? hidden(q.left, q.right) : covered(q); };
    return atRest(null, band, () => {
      const all = stuckNow(bound, band, soonThere(), around), goneBy = all.length ? goneOver() : [];
      const there = (e) => { for (let a = e; a && a !== document.body; a = up(a)) if (!goneBy.some(([box]) => box === a) && offPlace(a)) return false; return !goesAlong(e, goneBy); };
      const stuck = all.filter(there);
      if (!stuck.length) return false;
      if (!placeNew(stuck.map(yardOf), stuck, under)) { if (performance.now() - typedAt > 700 && !moving()) refix(true); else refixAllSoon(); }
      return true;
    });
  }

  const painted = (c) => !!c && !/^(transparent|rgba\(.*,\s*0\))$/.test(c);
  // A color as it shows through a box `o` opaque.
  const thin = (color, o) => (o < 1 ? `color-mix(in srgb, ${color} ${+(o * 100).toFixed(1)}%, transparent)` : color);

  // The color a bar shows: its own background, or that of a layer covering it that carries the paint (a pseudo-element,
  // or a child the size of the bar, as Apple's navigation bar has). (The size inside its borders: one carrying its paint
  // on by them is that much wider, see carryOn.) As much of it as shows: a dialog kept closed on the page holds its
  // dimming layer faded out, and a dozen of those carried on in full stood black under the strip (IKEA).
  function paintOf(box) {
    const bcs = getComputedStyle(box), own = bcs.backgroundColor;
    if (painted(own)) return own;
    const b0 = box.getBoundingClientRect(), [bt, br, bb, bl] = ["Top", "Right", "Bottom", "Left"].map((s) => parseFloat(bcs[`border${s}Width`]) || 0);
    const r = { left: b0.left + bl, right: b0.right - br, top: b0.top + bt, bottom: b0.bottom - bb, width: b0.width - bl - br, height: b0.height - bt - bb };
    for (const pe of ["::before", "::after"]) {
      const cs = getComputedStyle(box, pe), o = cs.visibility === "visible" ? parseFloat(cs.opacity) : 0;
      if (cs.content !== "none" && /absolute|fixed/.test(cs.position) && painted(cs.backgroundColor) && o &&
        parseFloat(cs.width) >= r.width - 1 && parseFloat(cs.height) >= r.height - 1) return thin(cs.backgroundColor, o);
    }
    const cover = coverOf(box, r);
    return cover ? thin(getComputedStyle(cover).backgroundColor, showsIn(box, cover)) : null;
  }
  // How much of a box shows, through its own opacity and those of the boxes between it and `box`: none of one hidden.
  function showsIn(box, c) {
    let o = getComputedStyle(c).visibility === "visible" ? 1 : 0;
    for (let e = c; o && e !== box; e = e.parentElement) o *= parseFloat(getComputedStyle(e).opacity);
    return o;
  }
  // The box in a bar as large as it (as `r`) that carries its paint.
  function coverOf(box, r = box.getBoundingClientRect()) {
    for (const c of box.querySelectorAll(":scope > *, :scope > * > *")) {
      const b = c.getBoundingClientRect();
      if (Math.abs(b.left - r.left) > 1 || Math.abs(b.right - r.right) > 1 || Math.abs(b.top - r.top) > 1 || Math.abs(b.bottom - r.bottom) > 1) continue;
      if (painted(getComputedStyle(c).backgroundColor) && showsIn(box, c)) return c;
    }
    return null;
  }

  // The one box in a bar that draws at the strip, as large as the bar or a part of it (Naver search's tabs, shorter than
  // the fixed box around them, which draws nothing). None where more than one box runs to that edge, and none in a box
  // over the whole screen: what floats in one ends at the strip.
  function soleOf(box) {
    const big = coverOf(box);
    if (big || box.getBoundingClientRect().height >= windowHeight() * 0.8) return big;
    for (let e = box, i = 0; i < 4; i++) {
      const r = e.getBoundingClientRect(), at = [...e.children].filter((c) => {
        const q = c.getBoundingClientRect(), cs = getComputedStyle(c);
        return q.height > 0.5 && q.width >= r.width / 2 && cs.visibility === "visible" && cs.opacity !== "0" &&
          (strip.side === "left" || Math.abs(q.right - r.right) <= 1) && (strip.side === "right" || Math.abs(q.left - r.left) <= 1);
      });
      if (at.length !== 1) return null;
      e = at[0];
      const cs = getComputedStyle(e);
      if (painted(cs.backgroundColor)) return e;
      if (hasLines(cs) || casts(cs)) return null;
    }
    return null;
  }

  // A bar painted with a fade (a gradient of its own, or on a layer covering it): its paint can't carry on under the
  // strip in one color.
  function fades(box) {
    if (/gradient\(/.test(getComputedStyle(box).backgroundImage)) return true;
    const r = box.getBoundingClientRect();
    return ["::before", "::after"].some((pe) => {
      const cs = getComputedStyle(box, pe);
      return cs.content !== "none" && /absolute|fixed/.test(cs.position) && /gradient\(/.test(cs.backgroundImage) && parseFloat(cs.width) >= r.width - 1;
    });
  }

  // The paint a bar carries on under the strip, `gap` wide: its own color, and over it each row inside it that runs to
  // its edge in a color of its own (a colored line with an offer above a white header) and a line along its top or
  // bottom, at their own heights. Shadows draw it: the bar's shape shrunk to a row's height and moved beside the bar,
  // at the row's place (a thin row in a tall box can't reach across the strip that way, and is left out). Null when it
  // shows no color there. Beside another window, `gap` is { left, right }: the paint carries on under both strips.
  function underOf(box, gap, side = strip.side) {
    if (side === "both") return [underOf(box, gap.left, "left"), underOf(box, gap.right, "right")].filter(Boolean).join(", ") || null;
    if (!(gap > 0)) return null;
    const right = side === "right", r = box.getBoundingClientRect(), bg = paintOf(box), rows = stripesOf(box, side, bg);
    const out = [];
    for (const [top, bottom, color] of rows.reverse()) {  // (the first shadow is drawn on top)
      const s = (r.height - (bottom - top)) / 2;
      if (bottom - top < 0.5 || gap + 2 * s > r.width) continue;
      out.push(`${right ? gap + s : -gap - s}px ${top - s}px 0 ${-s}px ${color}`);
    }
    if (bg) out.push(`${right ? gap : -gap}px 0 0 0 ${bg}`);
    return out.length ? out.join(", ") : null;
  }
  // The rows of other colors a bar's paint has at its edge on that side, and the lines along the top or bottom of it and
  // of the boxes in it: [top, bottom, color, mine], from the bar's top, `mine` where the bar itself draws it and not a
  // box in it. (Beside another window, at either end.) A notice's line is often on a box inside the fixed one: PyPI's
  // orange line under its notice stopped at the strip, the notice's color going on without it (his screenshot, 12-22).
  // It goes on whatever draws it: a border, a ::before or ::after laid along the box (Naver's home), a shadow with no
  // blur; and where it hangs out of the bar by a little, on a box a line taller than the bar (Reddit's header). `lines`
  // false leaves those out, for what tells by the rows how a bar is to be carried on (see carryOn).
  function stripesOf(box, side = strip.side, bg = paintOf(box), lines = true) {
    if (side === "both") return [...stripesOf(box, "left", bg, lines), ...stripesOf(box, "right", bg, lines)];
    const right = side === "right", r = box.getBoundingClientRect(), own = getComputedStyle(box), rows = [];
    if (r.height >= windowHeight() * 0.8) return rows;
    // (Drawn out of the bar, a row lies under what hangs there as well: only one that can't be seen through, or on a box
    // that can't, looks the same there.)
    const hang = lines && own.overflowY === "visible" ? 8 : 0, solid = (c) => /^rgb\(/.test(c);
    let mine = true;
    const row = (top, bottom, color, fade, backed) => {
      const out = fade === 1 && (backed || solid(color)) ? hang : 0;
      const t = top < r.top - out ? r.top : top, b = bottom > r.bottom + out ? r.bottom : bottom;
      if (b > t && painted(color)) rows.push([t - r.top, b - r.top, thin(color, fade), mine]);
    };
    const ground = (color, fade) => color === bg || thin(color, fade) === bg;
    const linesOf = (cs, q, fade = 1, thick = 1) => {
      const backed = solid(cs.backgroundColor), w = (k) => parseFloat(cs[`border${k}Width`]) * thick;
      if (lineAt(cs, "Top")) row(q.top, q.top + w("Top"), cs.borderTopColor, fade, backed);
      if (lineAt(cs, "Bottom")) row(q.bottom - w("Bottom"), q.bottom, cs.borderBottomColor, fade, backed);
    };
    // (A shadow straight up or down with no blur is a line: inside the box along its edge, or just past it. The bar's own
    // past its edge goes on by itself or not at all.)
    const hairsOf = (cs, q, fade) => {
      for (const h of cs.boxShadow === "none" ? [] : cs.boxShadow.split(/,(?![^(]*\))/)) {
        const m = /^\s*(.*?) (-?[\d.]+)px (-?[\d.]+)px (-?[\d.]+)px (-?[\d.]+)px( inset)?\s*$/.exec(h), y = m ? +m[3] : 0;
        if (!y || +m[2] || +m[4] || +m[5] || Math.abs(y) > 8 || (cs === own && !m[6])) continue;
        const from = m[6] ? (y > 0 ? q.top + (parseFloat(cs.borderTopWidth) || 0) : q.bottom - (parseFloat(cs.borderBottomWidth) || 0) + y) : y > 0 ? q.bottom : q.top + y;
        row(from, from + Math.abs(y), m[1], fade, m[6] && solid(cs.backgroundColor));
      }
    };
    const reaches = (q) => q.width >= r.width / 2 && Math.abs(right ? q.right - r.right : q.left - r.left) <= 1 && q.bottom > r.top - hang && q.top < r.bottom + hang;
    const laid = (e, pe, at, fade) => {
      const p = lines && laidOn(e, pe, at);
      if (!p || !reaches(p.place)) return;
      fade *= parseFloat(p.cs.opacity);
      if (!ground(p.cs.backgroundColor, fade)) row(p.place.top, p.place.bottom, p.cs.backgroundColor, fade);
      if (!endsAt(p.cs, side)) linesOf(p.cs, p.place, fade, p.thick);
    };
    // (A row that reaches the edge sits in boxes that do. One not shown, a menu kept faded out over the bar, has none.)
    const walk = (e, depth, at, faded) => {
      for (const c of e.children) {
        const q = c.getBoundingClientRect();
        if (!reaches(q)) continue;
        const cs = getComputedStyle(c), fade = faded * parseFloat(cs.opacity), shown = cs.visibility === "visible";
        if (!fade) continue;
        const here = cs.position !== "static" || cs.transform !== "none" ? c : at;
        if (shown) {
          if (!ground(cs.backgroundColor, fade)) row(q.top, q.bottom, cs.backgroundColor, fade);
          if (lines && !endsAt(cs, side)) { linesOf(cs, q, fade); hairsOf(cs, q, fade); }  // (a box closed off there, a field or a card, is not a line)
          laid(c, "::before", here, fade);
        }
        if (depth < 4 && rows.length < 12) walk(c, depth + 1, here, fade);
        if (shown) laid(c, "::after", here, fade);
      }
    };
    laid(box, "::before", box, 1);
    mine = false;
    walk(box, 1, box, 1);
    mine = true;
    laid(box, "::after", box, 1);
    linesOf(own, r);
    if (lines) hairsOf(own, r, 1);
    return rows;
  }
  // What a ::before or ::after placed absolutely draws: its style and its place, `at` the box it is placed in, and how
  // much thinner than written its lines are (a hairline is often one drawn at twice its size and shrunk).
  function laidOn(e, pe, at) {
    const cs = getComputedStyle(e, pe);
    if (cs.content === "none" || cs.position !== "absolute" || cs.opacity === "0" || cs.visibility !== "visible") return null;
    const r = at.getBoundingClientRect(), a = getComputedStyle(at), n = (c, k) => parseFloat(c[k]) || 0;
    const inner = cs.boxSizing === "border-box" ? 0 : 1, sum = (...ks) => inner * ks.reduce((t, k) => t + n(cs, k), 0);
    const w = n(cs, "width") + sum("paddingLeft", "paddingRight", "borderLeftWidth", "borderRightWidth");
    const h = n(cs, "height") + sum("paddingTop", "paddingBottom", "borderTopWidth", "borderBottomWidth");
    const m = /^matrix\(([^)]*)\)/.exec(cs.transform), [sx, , , sy, dx, dy] = m ? m[1].split(",").map(Number) : [1, 0, 0, 1, 0, 0];
    const [ox, oy] = cs.transformOrigin.split(" ").map(parseFloat);
    const left = r.left + n(a, "borderLeftWidth") + n(cs, "left") + n(cs, "marginLeft") + ox * (1 - sx) + dx;
    const top = r.top + n(a, "borderTopWidth") + n(cs, "top") + n(cs, "marginTop") + oy * (1 - sy) + dy;
    return { cs, thick: sy, place: { left, top, width: w * sx, right: left + w * sx, bottom: top + h * sy } };
  }
  const lineAt = (cs, k) => parseFloat(cs[`border${k}Width`]) > 0 && cs[`border${k}Style`] !== "none" && painted(cs[`border${k}Color`]);
  const hasLines = (cs) => ["Top", "Right", "Bottom", "Left"].some((k) => lineAt(cs, k));
  // Whether a box casts a shadow around it.
  const casts = (cs) => cs.boxShadow !== "none" && cs.boxShadow.split(/,(?![^(]*\))/).some((s) => !/\binset\b|transparent|rgba\([^)]*,\s*0\)/.test(s));
  // Whether a box shows an end of its own on that side: a rounded corner, or a line down it.
  const ENDS = { left: ["border-top-left-radius", "border-bottom-left-radius"], right: ["border-top-right-radius", "border-bottom-right-radius"] };
  const endsAt = (cs, side) => ENDS[side].some((p) => parseFloat(cs.getPropertyValue(p)) > 1) || lineAt(cs, side === "right" ? "Right" : "Left");

  // What plays a video or shows a page laid in from elsewhere with buttons the script can't move: the frame itself, or a
  // video with the browser's own buttons. The buttons a page draws over its video move like any others, the picture
  // keeping its size (a preview playing over a list's thumbnail would show the thumbnail beside it). A video that loops
  // (a moving picture at the top of a page, even one with buttons), one in a link, and what takes no touches are
  // pictures: null.
  const MEDIA = "video, iframe, embed, object";
  function playerOf(el) {
    if (getComputedStyle(el).pointerEvents === "none") return null;
    if (el.localName !== "video") return el;
    return el.controls && !el.loop && !el.closest("a[href]") ? el : null;
  }
  const holdsMedia = (box, r) => [...box.querySelectorAll(MEDIA)].some((m) => {
    const q = m.getBoundingClientRect();
    return q.width >= r.width * 0.5 && q.height >= 80;
  });

  // A player is left as it is until it is pressed or plays: a picture under the strip with its play button in the
  // middle, as a wiki's video component shows one before it lays in its frame. Then it ends before the strip (see
  // scanMovers), where its own buttons can be pressed. A video with the browser's own buttons shows only that button
  // until it first plays. A frame's page tells whether it holds a video and when it is first pressed or plays
  // (DuoWide-Frames.user.js); a frame holding none (a map), or one that can't tell, ends before the strip once its
  // page has loaded, as before, and one in a component's inside at once (it may have loaded before a look found it).
  const frameSaid = new WeakMap();  // a frame's window -> what its page last told: "page" (it is there), "video", "plain", "used"
  const framesLoaded = new WeakSet();
  function waits(player) {
    if (player.localName === "video") return player.paused && !player.played.length;
    if (!/^i?frame$/.test(player.localName)) return false;
    const said = player.contentWindow && frameSaid.get(player.contentWindow);
    if (said) return said === "video" || said === "page";
    return player.getRootNode() === document && !framesLoaded.has(player);
  }
  // Why one the strip covers part of stays as wide as it is: it waits, or it is a frame in a card beside another, which
  // stays as large as that one until it is pressed (an advert among a grid's stories on Naver's home, 134 wide beside
  // pictures 221 wide, see fitLines). "" if it is to end before the strip.
  const staysWide = (player) => (waits(player) ? "waits to be pressed" : /^i?frame$/.test(player.localName) && frameSaid.get(player.contentWindow) !== "used" && sideBySide(player) ? "beside another" : "");
  const playsAt = (r) => r.width >= 120 && r.height >= 80;
  // (A frame whose page loaded, a player that started: put in place by itself in that frame, see fitNew. An advert drew
  // itself on under the strip and came in a third of a second later, or once the page stood still.)
  function noteMedia(e) {
    const el = e.target;
    if (!(el instanceof Element)) return;
    const frame = e.type === "load" && /^i?frame$/.test(el.localName);
    if (frame) framesLoaded.add(el);
    if (strip && (frame || (e.type === "play" && el.localName === "video" && playerOf(el)))) { lookAtNew([el]); refixAllSoon(frame ? 300 : 0); }
  }


  // A fixed box that reaches into the strip: Safari takes every touch on its strip, empty parts included, so bars and
  // buttons that stay on screen keep clear of all of it. It is measured afresh each time, as the page lays it out now:
  // boxes settle after turning the phone, and pages move them (a notice sliding up, a bar hiding while scrolling).
  const BAR_PROPS = ["width", "min-width", "translate", "margin-left", "margin-right", "box-shadow", "padding-left", "padding-right", "box-sizing",
    "padding-top", "padding-bottom", "background-color", "--duowide-vw", "border-left-style", "border-left-width", "border-left-color",
    "border-right-style", "border-right-width", "border-right-color", "max-width",
    "border-top-left-radius", "border-bottom-left-radius", "border-top-right-radius", "border-bottom-right-radius"];
  let bars = new Set();  // the fixed boxes at the last look, and what was fitted in place of one
  let pages = new Set(); // those of them that are the page itself (see clearBar)

  // Moves a fixed box sideways: by translate, or by its margins where the page translates it itself (a bar that slides
  // away while scrolling, a button that pops in).
  function nudge(box, dx) {
    const cs = getComputedStyle(box);
    if (cs.translate === "none") { setProp(box, "translate", `${dx}px 0px`); return; }
    const was = box.getBoundingClientRect().left;
    for (const [p, sign] of [["margin-left", 1], ["margin-right", -1]]) {
      setProp(box, p, `${(parseFloat(cs.getPropertyValue(p)) || 0) + sign * dx}px`);
      if (Math.abs(box.getBoundingClientRect().left - (was + dx)) < 1) return;
      unsetProps(box, [p]);
    }
  }

  // A page that writes its own style back over a bar (a notice it keeps exactly as it was) gets it: after it has put
  // the same one back twice, each time within a few frames of ours, the bar is left alone for as long as it has that,
  // rather than restyled back and forth against the page. (One that writes a bar's whole style anew each time it opens
  // it, or as a finger moves it, is not at odds with ours: the bar is fitted again, in the frame it shows in.)
  // Written over is what of ours no longer reads as we left it (see taken), and only that is the page's from then on.
  // Told by any style of ours on the bar that was not marked !important, a bar the page wrote one style on (its shadow,
  // as it scrolls), or one given room as a row is, without the mark, had all that was kept for it dropped: its width and
  // its place, still ours and still in its style, were never taken back, and it stayed ended at a strip no longer there
  // once the phone was unfolded or turned.
  // So too after eight times at once, whatever it writes: a component that sees its style changed and puts it back, with a
  // count of its own in it, does that several times in each frame, for as long as ours goes on. (Not under a finger,
  // which may have the page write it twice in a frame.)
  // (For each such bar: how often the page put one style back, one time after the other, how often at once, and that
  // style; and when the bar was fitted, first since the page last wrote.)
  const wipes = new WeakMap();
  const endedAt = new WeakMap();
  // What a box's style says but for what of ours still stands.
  function theirStyle(box, over = taken(box)) {
    const saved = fixed.get(box) || {};
    return [...box.style].filter((p) => !(p in saved) || over.includes(p)).map((p) => `${p}: ${p === "transform" && held.has(box) ? held.get(box).join("!") : styleOf(box, p)}`).join("; ");
  }
  function wiped(box) {
    const over = taken(box);
    if (over.some((p) => BAR_PROPS.includes(p))) {
      const text = theirStyle(box, over), was = wipes.get(box) || { n: 0, answers: 0 }, since = endedAt.has(box) ? performance.now() - endedAt.get(box) : Infinity;
      wipes.set(box, since < 200 ? { n: was.text === text ? was.n + 1 : 1, answers: was.answers + (since < 6 && !touching ? 1 : 0), text } : { n: 0, answers: 0, text });
      endedAt.delete(box);
      const saved = fixed.get(box);
      for (const p of over) delete saved[p];  // what the page wrote stands
      if (!Object.keys(saved).length) fixed.delete(box);
    }
    const last = wipes.get(box);
    return !!last && (last.n >= 2 || last.answers >= 8) && theirStyle(box) === last.text;
  }

  // How much of a box shows, through its own opacity and its holders' (a layer faded out, or not faded in yet).
  function opacityOf(el) {
    let o = 1;
    for (let e = el; e && o > 0.01; e = e.parentElement || (e.getRootNode().host || null)) o *= parseFloat(getComputedStyle(e).opacity) || 0;
    return o;
  }

  // What a fixed box over the whole screen is: the page itself, or a layer over the page. The page is, in a frame of its
  // own, a feed scrolled inside a box with nothing else on the page (it runs under the strip as a page does, and what is
  // pressed in it comes in as anywhere on the page), or the box that held it all, fixed where it was scrolled to while
  // a sheet or a menu is open over it (ended at the strip, the whole page would be laid out again behind that). All else
  // is a layer (a search, a menu, a sheet) and ends at the strip.
  // Settled once, as the box first covers the screen, and kept for as long as it does. Asked at each look by how much
  // the box held just then, Google's search, a list of suggestions that grows and shrinks with each letter, was a layer
  // at one look and the page at the next: its line ran out to the screen's edge and back, its buttons went under the
  // strip or stood in by it twice, over and over as he typed (his recording, 12-27: "최선 최고의 방법 원인분석부터 싹 다").
  const kinds = new Map();  // fixed box -> { page, over: what the page is, under a layer; shell: taken for the page as it scrolls and nothing was under it }
  // The boxes that held the page in the document's flow when it last showed there: from <body> down, each time the one
  // most of its height is in; and how tall the last of them was.
  let flow = { boxes: [], tall: 0 };
  function notePage(boxes) {
    const root = document.documentElement, H = windowHeight(), out = [];
    if (getComputedStyle(document.body).position === "fixed") return;  // (held still itself)
    const whole = root.scrollHeight;
    if (whole <= H * 1.25 && !showsPage(boxes)) return;
    for (let e = document.body; e; e = out.length < 12 && [...e.children].find((c) => !boxes.has(c) && c.getBoundingClientRect().height >= whole * 0.75)) out.push(e);
    flow = { boxes: out, tall: out[out.length - 1].getBoundingClientRect().height };
  }
  // Whether what the page lays out outside its fixed boxes reaches over half of the window, words, pictures and controls.
  function showsPage(boxes) {
    const H = windowHeight(), range = document.createRange();
    let top = Infinity, bottom = -Infinity, n = 0;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(e) {
        if (e.nodeType === Node.TEXT_NODE) return /\S/.test(e.data) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
        if (e.hasAttribute(MARK) || boxes.has(e) || e.ownerSVGElement || /^(script|style|noscript|template)$/.test(e.localName) || (!inLayout(e) && getComputedStyle(e).display !== "contents")) return NodeFilter.FILTER_REJECT;
        return e.matches(`${CONTROL}, ${MEDIA}, img, svg, canvas`) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      },
    });
    for (let e = walker.nextNode(); e && n < 2000; e = walker.nextNode(), n++) {
      const el = e.nodeType === Node.TEXT_NODE ? e.parentElement : e;
      if (e !== el) range.selectNodeContents(e);
      const q = (e === el ? e : range).getBoundingClientRect();
      if (q.width <= 2 || q.height <= 2 || q.bottom <= 0 || q.top >= H || (q.top >= top && q.bottom <= bottom)) continue;
      if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      top = Math.min(top, Math.max(0, q.top));
      bottom = Math.max(bottom, Math.min(H, q.bottom));
      if (bottom - top >= H / 2) return true;
    }
    return false;
  }
  // What the page is under a fixed box, or null.
  function pageUnder(box) {
    for (const [other, kind] of kinds) if (kind.page && other !== box && bars.has(other) && !other.contains(box) && !box.contains(other) && other.getClientRects().length) return other;
    const last = flow.boxes[flow.boxes.length - 1];
    if (last && last.isConnected && !box.contains(last) && (!inLayout(last) || last.getBoundingClientRect().height >= flow.tall / 2)) return last;  // (hidden under the layer, it is there all the same)
    return document.documentElement.scrollHeight > windowHeight() * 1.25 || showsPage(bars) ? document.body : null;
  }
  const LAYER = "dialog, [popover], [aria-modal=true], [role=dialog], [role=alertdialog], [role=menu], [role=listbox]";
  // (Shut to a bar, what was the page is one. By its own size: slid aside or drawn smaller, it is the page still.)
  const barNow = (box) => box.offsetWidth < strip.full * 0.9 || box.offsetHeight < windowHeight() * 0.8;
  function isPage(box, r, full) {
    const H = windowHeight(), known = kinds.get(box), typing = box.contains(deepActive()) && deepActive() !== box;
    const say = (page, over, shell = false) => { kinds.set(box, { page, over, shell }); return page; };
    // (One that stood alone as the page was coming, a cookie notice as long as the screen, is a layer once a page is there.)
    if (known && known.shell && document.documentElement.scrollHeight > H * 1.25) return say(false, pageUnder(box) || document.body);
    if (known && (known.page || typing || (known.over.isConnected && (known.over !== document.body || pageUnder(box))))) return known.page;
    if (r.width < full * 0.9 || r.height < H * 0.8 || r.top > H / 2 || r.bottom < H / 2) return false;
    if (flow.boxes.includes(box) || (r.top <= 1 && r.bottom >= H - 1 && r.height > H * 1.5)) return say(true, null);
    const under = !box.closest(LAYER) && pageUnder(box);
    if (under !== null) return say(false, under || document.body);
    const scrolls = (e, depth) => {
      const q = e.getBoundingClientRect();
      if (q.height < H * 0.5 || q.width < r.width * 0.8) return false;
      if (/auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + H / 2) return true;
      return depth < 6 && [...e.children].some((c) => scrolls(c, depth + 1));
    };
    return !typing && scrolls(box, 0) && say(true, null, true);  // (one with no page under it that holds no more than it shows yet is asked again)
  }

  // The color a bar ended at the strip carries on under the strip (see underOf), over the bar's own shadow: drawn over
  // it, that shadow stood as a gray band down the strip's edge, where the bar was ended. A bar may change its color as
  // the page moves (a clear header over a cover picture turns solid further down): the color under the strip follows it
  // a frame later, rather than once the page is still again.
  const overShadow = (under, own) => (own && own !== "none" ? `${under}, ${own}` : under);  // (the first shadow is drawn on top)
  const painting = new Map();  // bar ended at the strip -> { gap, own, last, edge }: the strip's width past it, its own shadow, ours, and whether a border carries it
  function paint(box) {
    const p = painting.get(box);
    if (p.edge) {
      // (A background of its own runs on under its borders by itself: painted there too, a color that lets the page
      // through showed twice as thick under the strip.)
      const cs = getComputedStyle(box), own = painted(cs.backgroundColor) && cs.backgroundImage === "none" && cs.backgroundClip === "border-box";
      const want = (!own && paintOf(box)) || "transparent";
      if (want === p.last) return false;
      p.last = want;
      for (const side of ["left", "right"]) if (box.style.getPropertyValue(`border-${side}-style`) === "solid") setProp(box, `border-${side}-color`, want);
      return true;
    }
    const under = underOf(box, p.gap), want = under && overShadow(under, p.own);
    if (want === p.last) return false;
    p.last = want;
    if (want) setProp(box, "box-shadow", want);
    else unsetProps(box, ["box-shadow"]);
    return true;
  }
  // A bar that blurs what is behind it (backdrop-filter) shows its paint over that blur, and a shadow beside it carries
  // the paint on under the strip but not the blur: what lay under the strip showed through it sharp, in other colors
  // than the bar's (Apple's navigation bar, dark over a picture in the middle and light gray over the page beside it,
  // two bands under the strip). Such a bar runs on under the strip itself, by a border as wide as the strip there in its
  // paint, so that its blur goes on under the strip too, under the same paint; what it holds stays where it was, inside
  // the border. (Not one with lines of its own down its sides, nor one whose paint has rows of other colors in it, which
  // a border can't draw: those keep the shadow.)
  // So does one with rounded corners at that end, or a shadow around it. Ended at the strip, it showed its corner there,
  // in front of its own color going on: PyPI's banner at the foot of the page, its line curving down at the strip and
  // starting again beside it, its shadow down the edge between them (his screenshot, 12-22: "아니 난 밑에 팝업말야.."). Run
  // on under the strip it has its corner at the screen's edge, where the page drew it, and its shadow goes all along it.
  const blurs = (cs) => !/^(none)?$/.test(cs.backdropFilter || cs.webkitBackdropFilter || "none");
  // A bar meets the top or the bottom of the screen, or covers it, and its color carries on under the strip. A sheet
  // floating between them ends at the strip and the strip stays glass beside it: carried on, its fill stood as a slab
  // under the buttons, the height of the sheet and square where the sheet itself is not (his screenshot of Google's
  // AI Mode sheet, 12-20). A second bar fixed against one that carries on keeps its color too: tabs under a header,
  // a header under a notice, a mini player over a bottom bar. The stack is read from every fixed box before any of
  // them is ended at the strip, so the order they are found in does not decide it. A sheet that meets none of them
  // stays out of the stack. The stack is read on the page's own geometry: a later look would otherwise measure a
  // bar already ended at the strip, and a header that then wraps would leave the tabs under it. A hidden bar does
  // not seed the stack, or a sheet under it would take the fill of a bar nobody sees. A fixed box with no size of
  // its own is not a bar: the absolutely placed boxes it shows in its place are, the same ones the look fits.
  function edgeBar(r) {
    const H = windowHeight();
    return r.top <= 8 || r.bottom >= H - 8 || r.height >= H * 0.9;
  }
  function meetsBar(a, b) {
    return Math.abs(a.top - b.bottom) <= 8 || Math.abs(a.bottom - b.top) <= 8;
  }
  function sameRun(a, b) {
    return Math.min(a.right, b.right) - Math.max(a.left, b.left) >= Math.min(a.width, b.width) * 0.8;
  }
  function carriedAmong(rects) {
    const on = rects.map(edgeBar);
    let grew = true;
    while (grew) {
      grew = false;
      for (let i = 0; i < rects.length; i++) {
        if (on[i]) continue;
        if (rects.some((q, j) => on[j] && meetsBar(rects[i], q) && sameRun(rects[i], q))) { on[i] = true; grew = true; }
      }
    }
    return on;
  }
  let carried = new Set();
  let wipeSeen = new Set(), backedOff = new Set();
  function noteWipe(box) {
    if (wipeSeen.has(box)) return backedOff.has(box);
    wipeSeen.add(box);
    if (wiped(box)) backedOff.add(box);
    return backedOff.has(box);
  }
  function restoreFitted(el) {
    if (noteWipe(el)) return;
    unbar(el);
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) {
      for (const c of el.children) if (getComputedStyle(c).position === "absolute") restoreFitted(c);
    }
  }
  function markCarried(boxes) {
    const items = [];
    const walk = (el) => {
      if (getComputedStyle(el).visibility === "hidden") return;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) {
        for (const c of el.children) if (getComputedStyle(c).position === "absolute") walk(c);
        return;
      }
      items.push({ el, r });
    };
    for (const el of boxes) walk(el);
    const on = carriedAmong(items.map((x) => x.r));
    carried = new Set(items.filter((_, i) => on[i]).map((x) => x.el));
  }
  const carriesOn = (box) => carried.has(box);
  const coveredBy = new WeakMap();  // a bar that draws nothing itself -> the box in it that is carried on in its place
  function carryOn(box, gap, cs) {
    const sides = typeof gap === "object" ? gap : { left: strip.side === "left" ? gap : 0, right: strip.side === "right" ? gap : 0 };
    const shut = (c) => ["left", "right"].some((s) => sides[s] > 0.5 && endsAt(c, s));
    // (A picture it cuts off, as at the window's edge in Safari's own layout, is cut off at the screen's: a job site's
    // broad logo, 739 wide in a header that hides what runs past it, ended at the strip in the middle of itself, bare
    // white beside it; his recording, 12-27.)
    if (cutsPicture(box, cs, sides) && byRoom(box, sides)) return;
    // (A fixed box is often only the frame of the one drawn, which has the corners and the shadow: carried on by the
    // frame, square, the color stood beside the corner. A frame that cuts off what passes it runs on as well, by room
    // inside it. Where that can't be, or another box around the drawn one cuts it off, the frame carries it on all the
    // same, the corner squared.)
    const cover = !painted(cs.backgroundColor) && !shut(cs) && !hasLines(cs) && !casts(cs) && !blurs(cs) && soleOf(box);
    if (cover) {
      const c = getComputedStyle(cover);
      let cut = cover.parentElement;
      while (cut !== box && getComputedStyle(cut).overflowX === "visible") cut = cut.parentElement;
      const run = (shut(c) || casts(c)) && cut === box && !noteWipe(cover) && (cs.overflowX === "visible" || byRoom(box, sides, true));
      if (run || shut(c)) coveredBy.set(box, cover);
      if (run) { carryOn(cover, gap, c); return; }
      squareOff(cover, c, sides);
    }
    const bg = paintOf(box), ended = !!bg && shut(cs), lines = hasLines(cs), blurred = blurs(cs);
    const edge = ((blurred && !ended) || (!!bg && !lines && (ended || casts(cs)))) &&
      ["Left", "Right"].every((s) => cs[`border${s}Style`] === "none" || !(parseFloat(cs[`border${s}Width`]) > 0)) &&
      !stripesOf(box, strip.side, bg, !ended && !blurred).length && byBorder(box, sides);
    if (!edge && (ended || blurred || (!!bg && casts(cs)))) {
      if (byRoom(box, sides)) return;
      // (Neither will do for it: it ends at the strip, its lines going on beside it with no end of their own there.)
      if (ended && lines) squareOff(box, cs, sides);
    }
    painting.set(box, { gap, own: cs.boxShadow, last: null, edge });
    paint(box);
    if (box.getAnimations({ subtree: true }).length) repaintSoon(100);  // (a layer of it fading in)
  }
  // Whether a bar ended at the strip cuts off a picture there that runs on past it, and nothing in it lies only past its
  // end (the next page of a menu, waiting to slide in): that would show under the strip. (Asked again as one still to
  // come shows, see showing.)
  function cutsPicture(box, cs, sides) {
    if (!/hidden|clip/.test(cs.overflowX)) return false;
    for (const p of box.querySelectorAll("img")) if (p.getClientRects().length && p.getBoundingClientRect().width < 1) watchFor(p, (e) => e.getBoundingClientRect().width >= 1);
    if (!(sides.left > 0.5) && box.scrollWidth <= box.clientWidth + 1) return false;
    const b = box.getBoundingClientRect(), cut = (r) => (sides.right > 0.5 && r.right > b.right + 1) || (sides.left > 0.5 && r.left < b.left - 1);
    const past = [...box.querySelectorAll("*")].map((e) => [e, e.getBoundingClientRect()]).filter(([, r]) => r.width >= 1 && r.height >= 1 && cut(r));
    return past.some(([e]) => e.matches(PICTURE) || getComputedStyle(e).backgroundImage.includes("url(")) && past.every(([, r]) => Math.min(r.right, b.right) - Math.max(r.left, b.left) > 1);
  }
  function squareOff(el, cs, sides) { for (const [k, v] of Object.entries(squared(cs, sides))) setProp(el, k, v); }
  function squared(cs, sides) {
    const props = {};
    for (const s of ["left", "right"]) {
      if (!(sides[s] > 0.5) || !endsAt(cs, s)) continue;
      const k = s === "right" ? "Right" : "Left";
      if (lineAt(cs, k)) {  // (its width goes to the room inside: only made clear, it cut the lines along the top and bottom off at a slant)
        props[`border-${s}-style`] = "none";
        props[`padding-${s}`] = `${(parseFloat(cs[`padding${k}`]) || 0) + parseFloat(cs[`border${k}Width`])}px`;
      }
      for (const p of ENDS[s]) props[p] = "0px";
    }
    return props;
  }
  // Takes back what carried a bar on, and what ended it at the strip.
  function unbar(box) {
    unsetProps(box, BAR_PROPS);
    painting.delete(box);
    const cover = coveredBy.get(box);
    if (cover) { coveredBy.delete(box); noteWipe(cover); unbar(cover); }
  }
  // Runs a bar ended at the strip on under it by a border there, or by room inside it (padding), as wide as the strip.
  // True if what is inside is as wide as it was, where it was; put back if not.
  function byBorder(box, sides) {
    const was = box.getBoundingClientRect();
    return runOn(box, () => {
      for (const side of ["left", "right"]) {
        if (!(sides[side] > 0.5)) continue;
        setProp(box, `border-${side}-style`, "solid");
        setProp(box, `border-${side}-width`, `${sides[side]}px`);
        setProp(box, `border-${side}-color`, "transparent");
      }
      return holdInside(box, was, () => { const r = box.getBoundingClientRect(), c = getComputedStyle(box); return { left: r.left + parseFloat(c.borderLeftWidth), width: r.width - parseFloat(c.borderLeftWidth) - parseFloat(c.borderRightWidth) }; });
    });
  }
  // By room inside it, a bar's own line along the top goes on to its corner at the screen's edge, and its shadow or its
  // blur with it, which neither a border nor a shadow can draw. Only where all it holds then lies just where it did (a
  // close button placed against its end would go back under the strip), and no box in it reaches that end in a color or
  // with a line of its own, which would stop at the strip. (A line it draws by a ::before laid along it goes on as well.
  // `frame`: the box in it that draws is to run on by itself.) Nor one that keeps something hidden to be placed against
  // that end, or sized by the bar, a search laid over a header once it is opened: that would open with its close button
  // under the strip, until the next look. (Not words kept for screen readers, a point wide where they stand in the text:
  // PyPI's banner, folded to a line, holds some in the part it hides, and it was ended at the strip again once folded,
  // clean while open; his screenshots, 12-22.)
  function byRoom(box, sides, frame = false) {
    const cs = getComputedStyle(box);
    if (!frame && ((!painted(cs.backgroundColor) && coverOf(box)) || stripesOf(box).some((row) => !row[3]))) return false;
    const byEnd = (p) => ["left", "right"].some((s) => sides[s] > 0.5 && p[s] !== "auto") || ["left", "right", "width", "minWidth", "marginLeft", "marginRight"].some((k) => p[k].includes("%"));
    const waits = (e) => [...e.children].some((c) => {
      const p = getComputedStyle(c);
      if (/absolute|fixed/.test(p.position)) return !c.getClientRects().length && (p.position === "absolute" || holdsFixed(cs)) && byEnd(p);
      return p.position === "static" && p.transform === "none" && waits(c);
    });
    if (waits(box)) return false;
    const held = [box, ...box.querySelectorAll("*")], lie = () => held.map((e) => e.getBoundingClientRect());
    if (["::before", "::after"].some((pe) => { const c = getComputedStyle(box, pe); return c.content !== "none" && c.position === "fixed"; })) return false;
    const laid = () => ["::before", "::after"].map((pe) => laidOn(box, pe, box)?.place);
    const same = (a, b, keys = ["left", "right", "top", "bottom"]) => keys.every((k) => Math.abs(a[k] - b[k]) < 1);
    const was = box.getBoundingClientRect(), at = lie(), drew = laid();
    return runOn(box, () => {
      for (const s of ["left", "right"]) if (sides[s] > 0.5) setProp(box, `padding-${s}`, `${(parseFloat(cs.getPropertyValue(`padding-${s}`)) || 0) + sides[s]}px`);
      holdInside(box, was, () => { const r = box.getBoundingClientRect(); return { left: r.left + sides.left, width: r.width - sides.left - sides.right }; });
      const now = box.getBoundingClientRect(), draws = laid(), across = ["left", "right"], down = ["top", "bottom"];
      return lie().every((q, i) => same(q, at[i], i ? undefined : down)) &&
        drew.every((d, i) => (d && draws[i] ? same(draws[i], d, down) && (same(d, was, across) ? same(draws[i], now, across) : same(draws[i], d, across)) : !d && !draws[i]));
    });
  }
  const RUN_PROPS = ["width", "max-width", "translate", "margin-left", "margin-right", ...["left", "right"].flatMap((s) => [`padding-${s}`, `border-${s}-style`, `border-${s}-width`, `border-${s}-color`])];
  function runOn(box, put) {
    const ours = fixed.get(box) || {}, had = RUN_PROPS.map((p) => [p, p in ours ? box.style.getPropertyValue(p) : null]);
    if (put()) return true;
    for (const [p, v] of had) if (v === null) unsetProps(box, [p]); else setProp(box, p, v);
    return false;
  }
  // (A bar sized with its borders and padding gets them added to its width, one held to the width of the screen as it
  // counts it is let past that, and what is put on its left moves it over by as much.)
  function holdInside(box, was, now) {
    const off = () => was.width - now().width, widen = () => setProp(box, "width", `${parseFloat(getComputedStyle(box).width) + off()}px`);
    if (Math.abs(off()) > 0.5) widen();
    if (off() > 0.5) { setProp(box, "max-width", "none"); if (Math.abs(off()) > 0.5) widen(); }
    const dx = was.left - now().left;
    if (Math.abs(dx) > 0.5) {
      const t = getComputedStyle(box).translate, x = t === "none" ? 0 : parseFloat(t);
      if (t === "none" || "translate" in (fixed.get(box) || {})) setProp(box, "translate", `${x + dx}px 0px`);
      else nudge(box, dx);
    }
    return Math.abs(off()) < 1 && Math.abs(was.left - now().left) < 1;
  }
  // A layer of a bar fading in or out (a dialog's dimming layer, a header turning solid) is followed for as long as it
  // changes, looked at for `ms` first; no longer than a second and a half, as some never end.
  let painter = 0, paintAt = 0, paintTo = 0;
  function repaintSoon(ms = 0) {
    paintAt = performance.now();
    paintTo = Math.max(paintTo, paintAt + ms);
    if (!painter && painting.size) painter = requestAnimationFrame(repaint);
  }
  function repaint() {
    painter = 0;
    if (!strip || passing()) return;
    let changed = false;
    for (const box of [...painting.keys()]) if (!box.isConnected) painting.delete(box); else if (paint(box)) changed = true;
    if (changes) changes.takeRecords();  // its own restyling
    const now = performance.now();
    if (changed) paintTo = now + 100;
    if (now < Math.min(paintTo, paintAt + 1500)) painter = requestAnimationFrame(repaint);
  }
  // Whether a box was fitted in place of the sizeless fixed box it is in (see clearBar), never fixed itself.
  const standsIn = (c) => {
    const box = c.parentElement;
    if (!box || !bars.has(box) || getComputedStyle(c).position !== "absolute" || getComputedStyle(box).position !== "fixed") return false;
    const r = box.getBoundingClientRect();
    return r.width < 1 || r.height < 1;
  };

  // True for one that is the page itself. What one holds that had room of its own is in with it once it is ended, or
  // moved: a row of buttons given room as the box still ran on under the strip stood in from it twice until the look
  // after (his recording, 12-27, Google's search as it opens).
  function clearBar(box, band) {
    const page = endBar(box, band);
    if (!page && fixed.has(box)) {
      if (!endedAt.has(box)) endedAt.set(box, performance.now());
      roomsBack(box);
    }
    return page;
  }
  function endBar(box, band) {
    const { lo, hi, min, max } = band;
    painting.delete(box);
    bars.add(box);
    if (noteWipe(box)) return;
    unbar(box);
    const r = box.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) {
      // A fixed box with no size of its own shows what it holds in boxes placed against it (a bottom bar's floating
      // "back to top" and menu buttons): those are fitted instead.
      for (const c of box.children) if (getComputedStyle(c).position === "absolute") clearBar(c, band);
      return;
    }
    if (r.left >= max - 0.5 || r.right <= min + 0.5) return;  // parked off the screen, like a closed drawer
    // Safari paints its strip in the color of a fixed box it finds at the strip's edge (see guardEdge). One that shows
    // nothing (faded out, or not faded in yet) would have it painted in a color seen nowhere, over the page under it:
    // it keeps a point clear of the edge as well, where Safari doesn't look.
    const keep = opacityOf(box) < 0.05 ? 1 : 0, l = strip.side !== "right" ? lo + keep : lo, h = strip.side !== "left" ? hi - keep : hi;
    if (r.right <= h + 0.5 && r.left >= l - 0.5) return;
    const cs = getComputedStyle(box);
    if (r.width >= (max - min) * 0.5) {
      if (isPage(box, r, max - min)) return true;
      // Beside another window, one no wider than the middle was placed against an edge of the part shown, as Safari
      // counts it (sized in vw, which counts that part: Reddit's cookie sheet at 0-500): it comes in whole, by the
      // strip's width, rather than cut at the strip. One that covers the middle runs its color on to both ends.
      if (strip.side === "both" && r.width <= h - l + 0.5) {
        nudge(box, r.left < l ? l - r.left : h - r.right);
        const a = box.getBoundingClientRect();
        if (a.width >= h - l - 1 && carriesOn(box)) {
          carryOn(box, { left: a.left - min, right: max - a.right }, cs);
        }
        return;
      }
      // A bar, panel, player or dimming layer across the page: end it at the strip, so what is on it is inside (a video
      // held on the screen is seen whole, its buttons shown once tapped are inside), and let its own color carry on
      // under the strip.
      const left = Math.max(r.left, l), right = Math.min(r.right, h);
      // What is on it is laid out in the part shown from here on, so what the page sized by the screen's width in it (in
      // vw, which counts the whole screen while the page is widened, see wholeScreen) is sized by that part, as Safari
      // counts vw: Apple's sheets, held at least min(816px, 100vw) wide in the dimming layer they are in, ran on past
      // that layer's end at the strip, cut off there with the right of their fields and their close button (his
      // screenshot of Apple's pickup sheet, 11-05).
      setProp(box, "--duowide-vw", `${(hi - lo) / 100}px`);
      // A fade keeps running under the strip, and what is on it keeps clear of the strip by the bar's own padding,
      // if that brings all of it in.
      if (!paintOf(box) && fades(box)) {
        const pads = strip.side === "both" ? [["padding-left", left - r.left], ["padding-right", r.right - right]].filter(([, n]) => n > 0.5)
          : [strip.side === "right" ? ["padding-right", r.right - right] : ["padding-left", left - r.left]];
        for (const [p, n] of pads) setProp(box, p, `${(parseFloat(cs.getPropertyValue(p)) || 0) + n}px`);
        setProp(box, "box-sizing", "border-box");
        const a = box.getBoundingClientRect();
        const clear = [...box.querySelectorAll(CONTROL)].every((c) => { const q = c.getBoundingClientRect(); return q.width < 1 || (q.right <= hi + 0.5 && q.left >= lo - 0.5); });
        if (clear && Math.abs(a.left - r.left) < 1 && Math.abs(a.right - r.right) < 1) return;
        unsetProps(box, [...pads.map(([p]) => p), "box-sizing"]);
      }
      const extra = besides(cs);
      setProp(box, "width", Math.max(0, Math.round((right - left - extra) * 100) / 100) + "px");
      setProp(box, "min-width", "0px");
      const moved = box.getBoundingClientRect();
      const dx = left - moved.left;
      if (Math.abs(dx) > 0.5) nudge(box, dx);  // one with auto margins centres itself in the room it had
      // A player keeps its height, its picture narrower in the middle of it on the player's color: the page keeps room
      // under it as tall as it was on the whole screen's width, which would show empty below a shorter one.
      const short = r.height - moved.height;
      if (short > 1 && holdsMedia(box, moved)) {
        const pc = paintOf(box) || "rgb(0, 0, 0)";
        for (const k of ["top", "bottom"]) setProp(box, `padding-${k}`, `${(parseFloat(cs.getPropertyValue(`padding-${k}`)) || 0) + short / 2}px`);
        if (!painted(cs.backgroundColor)) setProp(box, "background-color", pc);
      }
      const reached = { left: r.left <= min + 1, right: r.right >= max - 1 };  // only bars that ran to the screen's edge (beside another window, either end)
      if ((strip.side === "both" ? reached.left || reached.right : reached[strip.side]) && carriesOn(box)) {
        const gap = { left: reached.left ? left - min : 0, right: reached.right ? max - right : 0 };
        carryOn(box, strip.side === "both" ? gap : gap[strip.side], cs);
      }
    } else {
      // A button placed past the edge of a layer by the screen's width (a menu 80% of the screen wide, its close button
      // out in the rest): the layer is laid out by the width Safari counts as the screen's, as without the script, and
      // what it places by it comes beside the strip with it.
      const layer = holderOf.get(box), q = layer && layer.isConnected && layer.getBoundingClientRect();
      if (q && q.right <= hi + 0.5 && q.left >= lo - 0.5) {
        const ended = "--duowide-vw" in (fixed.get(layer) || {});  // (a layer ended at the strip, looked at first, has it already)
        if (!ended) setProp(layer, "--duowide-vw", `${(hi - lo) / 100}px`);
        const a = box.getBoundingClientRect();
        if (a.right <= h + 0.5 && a.left >= l - 0.5) return;
        if (!ended) unsetProps(layer, ["--duowide-vw"]);
      }
      // A button or badge in the strip: move it out, as far from the strip as it was from the screen's edge.
      nudge(box, r.right > h ? h - r.right - margin(r) : l - r.left + margin(r));
    }
  }

  // ---------- beside another window: what the page shows in the middle ----------

  // Widened beside another window (see beside), what the page shows keeps to the part the strip leaves clear, laid out
  // as in Safari's own layout of the window, and only its colors run on to the ends: under the strip at one end, past
  // the window's edge at the other. Our sheet pads <html> by the strip's width on both sides as soon as the page is
  // widened, which keeps all of it in the middle, colors too (see wholeScreen). A look then hands that room down from
  // <html>, box by box, for as long as the boxes are laid across all of the box they are in, as boxes in the page's flow
  // are unless given a width of their own (a wrapper, a header, a section, a feed's cards): those run on to both ends
  // with their colors. The first box down that holds anything else (words, a picture, boxes side by side, a box
  // narrower than it) keeps the room, as a clear border (or padding) as wide as the strip on each side, and lays out
  // what it holds as Safari would in the window. What comes in or changes later is placed the same way in the frame
  // it shows in.
  const keepers = new Set();  // boxes holding the room
  const handed = new Set();   // boxes it was handed down through
  let unframed = false;       // a page whose <html> keeps the room after all (see holdAll)
  const framed = (e) => keepers.has(e) || handed.has(e);
  const EDGE_PROPS = ["border-image-source", "border-image-slice", "border-image-width", "border-image-outset", "border-image-repeat"];
  const FRAME_PROPS = ["padding-left", "padding-right", "box-sizing", "border-left-width", "border-left-style", "border-left-color",
    "border-right-width", "border-right-style", "border-right-color", "aspect-ratio", "overflow-x", "scroll-padding-left", "scroll-padding-right", ...EDGE_PROPS];
  const edged = new Set();    // keepers holding it as a clear border (see holding)
  const WHOLE = /^(img|picture|video|canvas|iframe|embed|object|svg|table|input|select|textarea|button)$/;  // (laid out whole: no room goes into one)

  // A box that only hands on what it holds: one with display: contents, or an inline box holding nothing but boxes laid
  // out as blocks, which Safari lays out as if it weren't there (Apple's <div id=globalheader>, made inline around its
  // navigation bar: taken for a box holding words, it kept <body> from handing the room down, and the page's colors
  // stayed out of the strips). Not one that places what it holds itself.
  function passes(e) {
    if (e.nodeType !== Node.ELEMENT_NODE || e.hasAttribute(MARK) || WHOLE.test(e.localName)) return false;
    const cs = getComputedStyle(e);
    if (cs.display === "contents") return true;
    if (cs.display !== "inline" || places(cs) || ownMarks(e)) return false;
    let blocks = false;
    for (const n of e.childNodes) {
      if (n.nodeType === Node.TEXT_NODE) { if (/\S/.test(n.data)) return false; continue; }
      if (n.nodeType !== Node.ELEMENT_NODE || n.hasAttribute(MARK)) continue;
      const c = getComputedStyle(n);
      if (c.display === "none" || /^(absolute|fixed)$/.test(c.position)) continue;
      if (!/^(block|flex|grid|flow-root|list-item|table)$/.test(c.display) && !passes(n)) return false;
      blocks = true;
    }
    return blocks;
  }
  // The box something is laid in, past boxes that only hand theirs on.
  const boxAround = (e) => { let p = e.parentElement; while (p && passes(p)) p = p.parentElement; return p; };
  // The boxes a box holds, through those that only hand theirs on.
  const childrenOf = (e) => [...e.children].flatMap((c) => (passes(c) ? childrenOf(c) : [c]));
  // Where a box lays out what it holds, across.
  function insideOf(e) {
    const r = e.getBoundingClientRect(), cs = getComputedStyle(e);
    return { left: r.left + (parseFloat(cs.borderLeftWidth) || 0) + (parseFloat(cs.paddingLeft) || 0), right: r.right - (parseFloat(cs.borderRightWidth) || 0) - (parseFloat(cs.paddingRight) || 0) };
  }
  // What a box lays out in its flow that shows: its boxes, through those that only hand theirs on, and words.
  function kidsOf(e, out = []) {
    for (const n of e.childNodes) {
      if (n.nodeType === Node.TEXT_NODE) { if (/\S/.test(n.data)) out.push(n); continue; }
      if (n.nodeType !== Node.ELEMENT_NODE || n.hasAttribute(MARK)) continue;
      const cs = getComputedStyle(n);
      if (cs.display === "none" || /^(absolute|fixed)$/.test(cs.position)) continue;
      if (passes(n)) { kidsOf(n, out); continue; }
      const r = n.getBoundingClientRect();
      if (r.width < 1 || (r.height < 1 && n.scrollHeight < 1)) continue;  // (a tracking pixel, a box with nothing in it yet)
      out.push(n);
    }
    return out;
  }
  // Words or a picture drawn before or after what a box holds, in its flow.
  const ownMarks = (e) => ["::before", "::after"].some((pe) => {
    const cs = getComputedStyle(e, pe);
    return !/^(none|normal|""|'')$/.test(cs.content) && cs.display !== "none" && !/^(absolute|fixed)$/.test(cs.position);
  });
  // Where a box is laid out across: getBoundingClientRect has it where it is drawn, moved by its own transform. One
  // that only slides it along (a carousel's track moved on to its next slide, a panel swiped in) is laid out where it
  // would be without; one that turns or scales it is taken as drawn, and so is one moved off its place by left or right
  // as well (a box as wide as the screen, set half the box in and slid back by half its width). (Naver Cafe's grid of
  // cafés slides a box as wide as the one it is in, which kept the room: swiped, it was taken for a box no longer laid
  // across that one, the room went up to the box around it, and the grid laid its pages out anew, out of line with the
  // middle.)
  function laidAt(e) {
    const r = e.getBoundingClientRect(), cs = getComputedStyle(e);
    if (cs.position === "relative" && ((parseFloat(cs.left) || 0) !== 0 || (parseFloat(cs.right) || 0) !== 0)) return r;
    let x = 0;
    if (cs.transform !== "none") {
      const m = new DOMMatrix(cs.transform);
      x = m.e;
      m.e = m.f = m.m43 = 0;
      if (!m.isIdentity) return r;
    }
    if (cs.translate && cs.translate !== "none") {
      const at = lengthPercent(cs.translate.split(/\s+(?![^(]*\))/)[0]);
      if (!at) return r;
      x += at[0] * r.width + at[1];
    }
    if (!x || (cs.rotate && cs.rotate !== "none") || (cs.scale && cs.scale !== "none")) return r;
    return { left: r.left - x, right: r.right - x };
  }
  // Laid across all of where a box lays out what it holds (see insideOf), margins and all.
  function spans(c, inside) {
    const r = laidAt(c), cs = getComputedStyle(c);
    return Math.abs(r.left - (parseFloat(cs.marginLeft) || 0) - inside.left) < 1 && Math.abs(r.right + (parseFloat(cs.marginRight) || 0) - inside.right) < 1;
  }
  // One the room can be handed on to: a box in the flow laid across all of the one it is in, with no width of its own.
  // One held to its max-width and centered by its margins would be laid out narrower in Safari's own layout by less
  // than the room, or not at all. One whose max-width is wider than it is here is held by nothing (Apple's <main>, at
  // most 2560 wide: kept from the room, it kept all of the page's colors from the strips). Nor one drawn with lines down
  // its sides (a search field's frame, a bordered card), nor a link or button drawn as a shape, painted with its corners
  // rounded short of the page's sides (a pill): they mark where it ends, which would go out to the strips; the box
  // around it keeps the room, and it is drawn whole in the middle, as a <button> is. (A line only under or over a box
  // runs on with its colors. Systembolaget's dark "opening hours" pill was laid out to both ends, its words held in the
  // middle by padding: a black bar with its round ends under the strip and past the window's edge.) One across all of
  // the page is a bar, its corners at the window's ends (Wikipedia's "Last edited" link), and a panel painted with
  // rounded corners is the background of what it holds: both run on under the strips. (Kept from the room, a panel kept
  // it on the box around it, and the rows beside it stopped at the strips' edges.)
  const CORNERS = ["TopLeft", "BottomLeft", "TopRight", "BottomRight"];
  const acrossPage = (c) => { const r = c.getBoundingClientRect(), p = document.documentElement.getBoundingClientRect(); return r.left - p.left < 0.5 && p.right - r.right < 0.5; };
  function fills(c, inside) {
    if (c.nodeType !== Node.ELEMENT_NODE || WHOLE.test(c.localName)) return false;
    const cs = getComputedStyle(c);
    if (!/^(block|flex|grid|flow-root|list-item)$/.test(cs.display) || cs.float !== "none" || !spans(c, inside)) return false;
    if (["Left", "Right"].some((s) => !/^(none|hidden)$/.test(cs[`border${s}Style`]) && parseFloat(cs[`border${s}Width`]) > 0 && painted(cs[`border${s}Color`]))) return false;
    if (c.matches(CONTROL) && (painted(cs.backgroundColor) || cs.backgroundImage !== "none") && CORNERS.some((k) => parseFloat(cs[`border${k}Radius`]) > 1) && !acrossPage(c)) return false;
    if (cs.maxWidth === "none") return true;
    if (cs.maxWidth.endsWith("px")) return c.getBoundingClientRect().width < parseFloat(cs.maxWidth) + besides(cs) - 1;
    const ml = parseFloat(cs.marginLeft) || 0, mr = parseFloat(cs.marginRight) || 0;  // (one that depends on the box it is in: min(), a percentage)
    return !(ml > 1 && Math.abs(ml - mr) < 1);
  }
  // A box whose height follows its width (aspect-ratio: a card's picture, a banner, a video's frame) would grow taller
  // with the room, what it shows drawn larger and cut anew, the page under it pushed down: it keeps the room itself, at
  // the height it has in Safari's own layout (see holdAll), one placed across another too. (OpenAI's home draws a card's
  // picture 4:5 in boxes 4:5 over a gray box of the same shape, shown while the picture loads: handed the room, the
  // boxes grew by half, the picture drawn larger, and the gray box showed under the strips beside it. As tall as before,
  // the box around the picture carries its edges on over the gray one.) Its width over its height, on the box its
  // box-sizing names, or 0: not one held to a height of its own, or made taller by what it holds.
  function ratioOf(e) {
    if (WHOLE.test(e.localName)) return 0;
    const cs = getComputedStyle(e), m = /([\d.]+)(?:\s*\/\s*([\d.]+))?\s*$/.exec(cs.aspectRatio);  // ("4 / 5", "auto 4 / 5")
    if (!m || cs.aspectRatio === "auto") return 0;
    const r = e.getBoundingClientRect(), inner = cs.boxSizing === "content-box";
    const sum = (...ps) => ps.reduce((n, p) => n + (parseFloat(cs[p]) || 0), 0);
    const w = r.width - (inner ? sum("paddingLeft", "paddingRight", "borderLeftWidth", "borderRightWidth") : 0);
    const h = r.height - (inner ? sum("paddingTop", "paddingBottom", "borderTopWidth", "borderBottomWidth") : 0);
    return h >= 1 && Math.abs((w * (m[2] || 1)) / m[1] - h) < 1 ? w / h : 0;
  }
  // A box placed across all of the one it is placed against rather than laid in its flow (a cover's caption over its
  // picture): the room is handed on to it too.
  function across(a, e) {
    if (a.hasAttribute(MARK) || getComputedStyle(a).position !== "absolute") return false;
    const r = a.getBoundingClientRect(), b = e.getBoundingClientRect(), cs = getComputedStyle(e);
    return r.width >= 1 && r.height >= 1 && Math.abs(r.left - b.left - (parseFloat(cs.borderLeftWidth) || 0)) < 1 && Math.abs(b.right - (parseFloat(cs.borderRightWidth) || 0) - r.right) < 1;
  }

  // A picture that a box handed the room or keeping it places with its background (an icon at the start of a row, a
  // banner's drawing at its side: not one repeated across the box or sized to it) stays where it was against the
  // middle as the box grows by the strip on each side. Placed a·100% + b across, it goes to a·100% + b + g·(1 − 2a):
  // one at the start moves in by the strip, one at the end back by as much, one in the middle stays. (Korean
  // Wikipedia's notice banner drew its picture under the strip.)
  const placed = new Set();
  function lengthPercent(v) {
    let m = /^(-?[\d.]+)(px|%)$/.exec(v);
    if (m) return m[2] === "%" ? [m[1] / 100, 0] : [0, +m[1]];
    m = /^calc\((-?[\d.]+)% ([+-]) ([\d.]+)px\)$/.exec(v);
    if (m) return [m[1] / 100, (m[2] === "-" ? -1 : 1) * m[3]];
    m = /^calc\((-?[\d.]+)px ([+-]) ([\d.]+)%\)$/.exec(v);
    if (m) return [((m[2] === "-" ? -1 : 1) * m[3]) / 100, +m[1]];
    return null;
  }
  function place(e) {
    if (placed.has(e)) return;
    const cs = getComputedStyle(e);
    if (!cs.backgroundImage.includes("url(") || cs.backgroundAttachment.includes("fixed")) return;
    const list = (v) => v.split(/,(?![^(]*\))/).map((x) => x.trim());
    const xs = list(cs.backgroundPositionX), reps = list(cs.backgroundRepeat), sizes = list(cs.backgroundSize), origins = list(cs.backgroundOrigin);
    const inside = edged.has(e) ? /padding-box|content-box/ : /content-box/;  // (placed from inside the room already)
    let moved = false;
    const next = list(cs.backgroundImage).map((image, i) => {
      const x = xs[i % xs.length], at = lengthPercent(x);
      if (!image.includes("url(") || !/^(no-repeat|repeat-y)/.test(reps[i % reps.length]) || /cover|contain|%/.test(sizes[i % sizes.length]) ||
          inside.test(origins[i % origins.length]) || !at) return x;
      moved = true;
      return `calc(${+(at[0] * 100).toFixed(3)}% + ${+(at[1] + strip.gap * (1 - 2 * at[0])).toFixed(3)}px)`;
    });
    if (!moved) return;
    setProp(e, "background-position-x", next.join(", "));
    placed.add(e);
  }
  function unplace(e) { if (placed.delete(e)) unsetProps(e, ["background-position-x"]); }
  function unhand(e) { handed.delete(e); unplace(e); sendBack(e); }

  // A box that clips what it holds sideways, holds more than it shows, and holds a box the page's script moves by a
  // transform (a carousel: its slides laid out in a row on past its sides, their track moved to show one, as carouselOf
  // tells one) keeps the room itself, as a carousel of cards does (see rolls), rather than hand it on: the script
  // slides the row by the box's width. Not one holding more of the page than a screen (a page's wrapper). (Naver Cafe's
  // grid of cafés, swiped a page at a time along a row as wide as its box: handed on, the room left the box as wide as
  // the screen while the pages were laid out in the middle, and at the last page the row stopped short by the strips'
  // width, half of each of the last two pages in the middle. Samsung's rows of products slide a box offset a tenth of
  // its width, its track inside it: taken for laid across the box that clips them (see laidAt), they had the room
  // handed down to the track, and the script laid the cards out across the whole screen.)
  function slides(e, kids) {
    if (!/hidden|clip/.test(getComputedStyle(e).overflowX) || e.scrollWidth <= e.clientWidth + 1 || holdsPage(e)) return false;
    const moved = (n) => { const cs = getComputedStyle(n); return cs.transform !== "none" || (!!cs.translate && cs.translate !== "none"); };
    return kids.some((c) => c.nodeType === Node.ELEMENT_NODE && (moved(c) || kidsOf(c).some((n) => n.nodeType === Node.ELEMENT_NODE && moved(n))));
  }

  // A pager's frame (a box that clips sideways holding one box, its row, which holds a float as wide as the frame: the
  // first of its panels, floated so that those the page's script lays beside it lie side by side once the script has
  // made the row as long as all of them) is measured by that script, border and all, and the panels and the row are
  // sized to it: as the script starts, a moment after the page has loaded, and each time the window resizes (Naver's
  // home, by getBoundingClientRect, as Swipe does). Handed the room or keeping it, the frame measured as wide as the
  // whole page, and the panels were laid out across all of it, their words and cards cut off at the middle's end, until
  // a look a second later sent the room up (see measured) and the page laid them out again: each time the page was
  // loaded. The box it is in keeps the room instead, from the first look, before the script measures, and the frame is
  // as wide as in Safari's own layout however it is read. The panel is as wide as the frame as the page lays it out
  // before the script has sized it, or as in Safari's own layout once it has. (A float as wide as a box that clips it,
  // with no row between them, is that box's own words, floated: a cookie notice's.)
  function framesPanels(c) {
    if (c.nodeType !== Node.ELEMENT_NODE || !/hidden|clip/.test(getComputedStyle(c).overflowX)) return false;
    const kids = kidsOf(c), inside = insideOf(c), w = inside.right - inside.left;
    if (kids.length !== 1 || kids[0].nodeType !== Node.ELEMENT_NODE) return false;
    return kidsOf(kids[0]).some((p) => p.nodeType === Node.ELEMENT_NODE && getComputedStyle(p).float !== "none" &&
      [w, w - 2 * strip.gap].some((x) => Math.abs(p.getBoundingClientRect().width - x) < 1));
  }

  // Where the room goes from a box laid across all of the one it is in (or <html>), read off the page as it lies, with
  // nothing changed while reading: `out.hand`, boxes it is handed on through, and `out.hold`, those to keep it, with
  // their places and paddings then. A box that draws what it holds where it can't be read (a component's inside) keeps
  // it, and so does one holding a pager's frame (see framesPanels). Boxes already keeping it are passed over: what they
  // hold is in the middle.
  function plan(e, out) {
    if (keepers.has(e)) return;
    const kids = kidsOf(e), sealed = !!e.shadowRoot || (!kids.length && e.localName.includes("-") && e.getBoundingClientRect().height >= 1);
    const past = placedOut(e), over = childrenOf(e).filter((a) => across(a, e)), ratio = ratioOf(e);
    const out_ = past.length > 0 && !(holdsPage(e) && past.every(comesIn));  // (see bringIn)
    // (Nothing laid out or placed in it: a box that only shows its color, as tall as before unless its height follows
    // its width. One that holds all it shows placed across it, nothing in its flow, hands the room on to that: Apple's
    // navigation bar, its row of links placed over it.)
    if (!kids.length && !sealed && !past.length && !over.length && !ratio) return;
    const inside = insideOf(e), afloat = holdsPage(e) ? kids.filter(floatsIn) : [];
    // (What in it isn't laid across it, when that alone keeps it from handing the room on: a box or a few, see freed.)
    let short = sealed || out_ || ratio || ownMarks(e) ? null : [];
    const amid = [];
    for (const c of short ? kids : []) {
      if (afloat.includes(c) || fills(c, inside)) continue;
      if (inMiddle(c, inside)) { amid.push(c); continue; }
      short.push(c);
      if (short.length > 3 || c.nodeType !== Node.ELEMENT_NODE) { short = null; break; }  // (its own words, or rows of their own)
    }
    if (short && !short.length && !slides(e, kids) && !kids.some(framesPanels)) {
      blockers.delete(e);
      out.hand.push(e);
      for (const c of [...past, ...afloat]) out.bring.push([c, e]);
      for (const c of kids) if (!afloat.includes(c) && !amid.includes(c)) plan(c, out);
    } else {
      const held = holding(e);
      out.hold.push(held);
      if (short && short.length) blockers.set(e, short);
      else blockers.delete(e);
      if (held[5]) return;  // (what is placed against it is placed inside its border, in the middle)
    }
    for (const a of over) plan(a, out);
  }
  // A box that kept the room for no more than a box or a few in it not laid across it, as it lies now, hands it on once
  // it lays none of them out any more (taken out, hidden, placed by itself, emptied): planned afresh, as a look at the
  // page as it is then would. Amazon's home puts a spinner in the middle of its deck of cards while it brings more in:
  // the deck kept the room from then on, the spinner long gone, and its row of cards that a finger scrolls was laid out
  // in the middle, cut off at the strips' edges, white under them (his recording, 11-03; on the phone the page comes in
  // slower than in the lab, and the spinner was there as the deck was looked at, at each load).
  const blockers = new WeakMap();  // a box keeping the room -> what in it wasn't laid across it
  // One centered in the box, no wider than the middle there, nor anything in it running on past it, needs none of it
  // where the box's middle is the middle's as well (as far under the strip on one side as on the other): with the room
  // handed on it stays where it would be with the room kept, in the middle (a box planned is laid out across all it is
  // laid in, the room let go). Amazon's spinner, centered by its margins, kept the room on the deck all the same while
  // it showed, which was each time the deck brought more cards in as he scrolled down: the rows in it were cut off at
  // the middle's ends, white under the strips beside them, the row of cards he had swiped along cut off in the middle
  // of a card (his recording, 11-03 18:32: "중간부분 폰케이스있는데는 왜저럼"), and laid out anew in the middle's width
  // each time.
  function inMiddle(c, inside) {
    if (c.nodeType !== Node.ELEMENT_NODE) return false;
    const r = c.getBoundingClientRect(), { lo, hi } = clearBand(), mid = (inside.left + inside.right) / 2;
    if (Math.abs((Math.max(inside.left, lo) + Math.min(inside.right, hi)) / 2 - mid) >= 1) return false;  // (the middle of what it keeps)
    return Math.abs((r.left + r.right) / 2 - mid) < 1 && r.left >= lo - 0.5 && r.right <= hi + 0.5 && r.left + c.scrollWidth <= hi + 0.5;
  }
  function freed(k) {
    const b = blockers.get(k);
    if (!b) return false;
    const kids = kidsOf(k);
    return b.every((c) => !kids.includes(c));
  }
  // What a box places against its own sides that ends up past the middle: the part of a row set at its end by position
  // rather than laid in its flow (a count, a carousel's arrows and page number, a header's menu and sign-in buttons on
  // dcinside), or anything else it places that isn't laid across all of it. Handed on, the room would leave that in a
  // strip, against the box's ends; the box keeps the room instead, inside its border, so that what it places is placed
  // in the middle, as against the window's ends in Safari's own layout. A box holding more of the page than a screen
  // hands the room on all the same, and what it places comes in by itself (see bringIn). (Only what the box itself
  // places: the walk stops at a box that places what it holds itself. Not what is off the screen, kept for screen
  // readers, or not shown.)
  const places = (cs) => cs.position !== "static" || cs.transform !== "none" || cs.filter !== "none" || /paint|layout|strict|content/.test(cs.contain);
  // Shown on the screen, past the middle. (Not a box kept for screen readers, a pixel or two or clipped away: Apple's
  // page title, 1×1 at the start of <body>, kept the room on <body> and all of the page's colors from the strips.)
  function outside(c, { lo, hi, min, max }) {
    const r = c.getBoundingClientRect();
    if (r.width < 4 || r.height < 4 || r.right <= min + 0.5 || r.left >= max - 0.5 || (r.left >= lo - 0.5 && r.right <= hi + 0.5)) return false;
    const cs = getComputedStyle(c);
    return cs.clip === "auto" && !/inset\(\s*50%/.test(cs.clipPath) && !(c.checkVisibility && !c.checkVisibility({ visibilityProperty: true, opacityProperty: true }));
  }
  function placedOut(e) {
    const past = [];
    if (!places(getComputedStyle(e))) return past;
    const band = clearBand();
    const walk = (p, depth) => {
      for (const c of p.children) {
        if (c.hasAttribute(MARK)) continue;
        const cs = getComputedStyle(c);
        if (cs.display === "none" || cs.position === "fixed") continue;
        if (cs.position === "absolute") { if (!across(c, e) && outside(c, band)) past.push(c); continue; }
        if (depth < 3 && !places(cs)) walk(c, depth + 1);
      }
    };
    walk(e, 1);
    return past;
  }
  // A box the room is handed through that holds more of the page than a screen (<body>, a page's wrapper) and places
  // something past the middle (Samsung's cookie settings link, placed against <body> by its left side at the foot of
  // the page): keeping the room, it would keep all of the page's colors in the middle for that (and did, its strips
  // white beside a dark page). It hands the room on, and what it places comes in by the strip's width from the side it
  // was on, where it is in Safari's own layout as placed against the box's side there; one wider than the middle can't,
  // and the box keeps the room as a row does. Brought in by translate (see nudge), so that the page's own placing stands.
  const holdsPage = (e) => e.getBoundingClientRect().height > windowHeight();
  const comesIn = (c) => { const { lo, hi } = clearBand(); return c.getBoundingClientRect().width <= hi - lo + 0.5; };
  // So does a button or an icon it floats to one side, in its flow (a "back to top" button floated to the right of the
  // page's end): it comes in by its margin there, as wide as it was. Taken for one that doesn't lie across the box,
  // Inven's ▲ kept the room on the page's wrapper beside another window, and its header's dark bar ended at the strip,
  // white under it (his recording, 11-03: "스플릿뷰에서 인벤 오른쪽 위 안채워짐"). (No wider than the strip: a float
  // as wide as a column of the page is laid out by the box's width, as the box keeps the room.)
  const floatsIn = (c) => c.nodeType === Node.ELEMENT_NODE && getComputedStyle(c).float !== "none" && c.getBoundingClientRect().width <= strip.gap;
  const brought = new Map();  // what a box handed the room places, brought in -> that box
  const NUDGES = ["translate", "margin-left", "margin-right"];
  function bringIn(c, e) {
    if (brought.has(c)) unsetProps(c, NUDGES);  // (placed anew since: measured from where the page has it)
    brought.delete(c);
    const band = clearBand();
    if (!outside(c, band)) return;
    const dx = c.getBoundingClientRect().left < band.lo - 0.5 ? strip.gap : -strip.gap, side = dx > 0 ? "left" : "right";
    if (getComputedStyle(c).float !== side) nudge(c, dx);
    else setProp(c, `margin-${side}`, `${(parseFloat(getComputedStyle(c).getPropertyValue(`margin-${side}`)) || 0) + strip.gap}px`);  // (what flows beside it makes way as there)
    brought.set(c, e);
  }
  // (The box keeps the room after all, or lets it go: what it places goes back to where the page has it.)
  function sendBack(e) { for (const [c, b] of [...brought]) if (b === e) { brought.delete(c); unsetProps(c, NUDGES); } }
  // How a box keeps the room: as a clear border on each side, where it has no border of its own there and paints its
  // color under its border too (most do), so that what it holds and what is placed against it start where they do in
  // Safari's own layout, and the page's scripts read it as wide as it is there by clientWidth (one that reads the border
  // box, as the pager on Naver's home does, is kept from the room altogether: see framesPanels); otherwise as padding.
  // A border of no width is none: a page styled as Tailwind's gives every box a solid one (kept as padding, OpenAI's
  // pictures had none of their edges carried on, and what was placed against their boxes went out to the strips). A
  // carousel (see rolls) keeps it as padding: it clips what it holds at its padding, not at its border, so its row of
  // cards runs on under the strips. And the height to keep a box whose height follows its width at (see ratioOf): as
  // tall as in Safari's own layout.
  function holding(e) {
    const cs = getComputedStyle(e), roll = rolls(e), r = e.getBoundingClientRect(), ratio = ratioOf(e);
    const bare = (s) => /^(none|hidden)$/.test(cs[`border${s}Style`]) || !(parseFloat(cs[`border${s}Width`]) > 0);
    const edge = !roll && bare("Left") && bare("Right") && cs.borderImageSource === "none" &&
      cs.backgroundClip.split(",").every((v) => v.trim() === "border-box");
    const pads = roll && /auto|scroll/.test(cs.overflowX) ? [cs.scrollPaddingLeft, cs.scrollPaddingRight] : null;  // (a row a finger scrolls: see rolls)
    return [e, r, parseFloat(cs.paddingLeft) || 0, parseFloat(cs.paddingRight) || 0, cs.boxSizing, edge, roll, ratio && r.height - (2 * strip.gap) / ratio, pads];
  }
  // A box that clips what it holds sideways and lays a row of it out past its sides, cards narrower than the middle it
  // would keep (a carousel showing the edge of the next card): kept in the middle inside a clear border, it cut the row
  // off at the middle's ends, white under the strips beside it (Samsung's rows of phones and TVs), where Apple's
  // carousels, laid across the page, ran on under them. Holding the room as padding instead, inside its clip, it shows
  // the cards on either side of the ones in the middle under the strips, as on a wider screen, the cards as wide as
  // before and the first where it was; the arrows and page numbers it places against its sides come in by the strip's
  // width (see bringIn). A carousel of slides as wide as the middle or the page (a banner) keeps the border, its
  // picture's edges carried on under the strips (see carryEdges). A script that sizes the cards to the box anew (to its
  // clientWidth, which counts the padding) sends the room up (see measured). The cards lie side by side, one of them in
  // the box: not panels as wide as the middle, swiped in whole, nor a column of cards in a panel further along (Naver's
  // home, its panels sized to the page's own width by its script: given the room as padding, the next panel showed
  // under the strip and the panels were sized to the whole page, until a look sent the room up a second later).
  // A row the browser scrolls under the finger (overflow-x auto or scroll) rolls the same way: inside a clear border, it
  // cut its cards off at the middle's ends too, white under the strips beside Amazon's rows of cards and products (his
  // recording, 11-03: "아마존 캐러셀 이런거 좌우 다 보이게?"). Held as padding, it shows them under the strips, and
  // where it snaps and what it scrolls into view are taken in the middle, by a scroll padding as wide (see holdAll; and
  // a card the page's script turns it to, see rowScrolled). Not one holding a page of its own, taller than the screen.
  // One laid out past its sides even widened is read as in Safari's own layout as well, where it is the strips' width
  // narrower, as in the middle once it keeps the room: its cards laid out from its start, as wide as here or as the
  // same share of it. Widened, Amazon's row of two cards ("Keep shopping for ...": "For you" and "Deals") had the second
  // card's middle inside it, though mostly past the middle's end; taken for a row laying nothing out past its sides, it
  // was held inside a clear border, the second card cut off at the middle's end, white under the strip (his recording,
  // 11-03 20:05).
  function rolls(e) {
    const cs = getComputedStyle(e), ox = cs.overflowX, scrolls = /auto|scroll/.test(ox);
    if (scrolls ? holdsPage(e) : !/hidden|clip/.test(ox)) return false;
    const inside = insideOf(e), strips = 2 * strip.gap, whole = inside.right - inside.left, w = whole - strips;
    const beside = (a, b) => Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > Math.min(a.height, b.height) / 2;
    // (Cards narrower than `most`, one with its middle between `from` and `to` beside one without.)
    const row = (p, depth, most, from, to) => {
      const shown = (q) => q.left + q.width / 2 >= from && q.left + q.width / 2 <= to;
      const items = [...p.children].filter((c) => !c.hasAttribute(MARK) && !/^(inline|contents|none)$/.test(getComputedStyle(c).display))
        .map((c) => c.getBoundingClientRect()).filter((q) => q.width >= 1 && q.height >= 20);
      if (items.length >= 2 && items.every((q) => q.width < most) && items.some((a) => shown(a) && items.some((b) => !shown(b) && beside(a, b)))) return true;
      return depth < 3 && [...p.children].some((c) => !c.hasAttribute(MARK) && row(c, depth + 1, most, from, to));
    };
    if (w <= 0) return false;
    if (!scrolls || e.scrollWidth <= e.clientWidth + 1) return row(e, 1, w * 0.9, inside.left, inside.right);
    const rtl = cs.direction === "rtl";
    return row(e, 1, w * 0.9, inside.left + (rtl ? strips : 0), inside.right - (rtl ? 0 : strips)) || row(e, 1, whole * 0.9, inside.left, inside.right);
  }

  // Whether a box lies in the flow of one keeping the room (or of one in `also`, about to). Not one placed by itself
  // (absolute or fixed) on the way: placed across a box keeping it as padding, it takes the room as well (see plan).
  function inRoom(e, also = null) {
    let a = e.parentElement;
    while (a && !keepers.has(a) && !(also && also.has(a))) a = a.parentElement;
    if (!a) return false;
    for (let c = e; c !== a; c = c.parentElement) if (/^(absolute|fixed)$/.test(getComputedStyle(c).position)) return false;
    return true;
  }

  // Gives the boxes of a plan the room: a border or padding as wide as the strip on each side, out of their own width. All are
  // written, then all read, so the page is laid out a few times per look, not once per box. One sized to a width of its
  // own gives the room up from inside it too; one that still moves or grows hands it up to the box around it.
  function holdAll(out) {
    const g = strip.gap;
    // (Planned from more than one box at once, as what comes into a page is (see frameIn), a box may lie in the flow of
    // another that takes the room now, or keeps it already: it is taken once, by the outer one. Amazon's home brought a
    // card into its deck as the deck came to keep the room, the card's header took it again inside, and the card's
    // words and pictures were laid out in what was left, two strips in from each side.)
    const taking = new Set(out.hold.map(([e]) => e));
    out.hold = out.hold.filter(([e]) => !inRoom(e, taking));
    out.hand = out.hand.filter((e) => !inRoom(e, taking));
    for (const e of out.hand) handed.add(e);
    for (const [e] of out.hold) {
      if (!handed.has(e)) continue;  // (it handed the room on before: what keeps it inside gives it back)
      for (const k of [...keepers]) if (e.contains(k)) letGo(k);
      for (const k of [...handed]) if (k !== e && e.contains(k)) unhand(k);
    }
    for (const [e, , pl, pr, , edge, , , pads] of out.hold) {
      if (edge) for (const side of ["left", "right"]) { setProp(e, `border-${side}-style`, "solid"); setProp(e, `border-${side}-color`, "transparent"); setProp(e, `border-${side}-width`, `${g}px`); }
      else { setProp(e, "padding-left", `${pl + g}px`); setProp(e, "padding-right", `${pr + g}px`); }
      if (pads) pads.forEach((v, i) => setProp(e, `scroll-padding-${i ? "right" : "left"}`, v === "auto" ? `${g}px` : `calc(${v} + ${g}px)`));
    }
    const grew = new Set(out.hold.filter(([e, b, , , sizing]) => sizing !== "border-box" && Math.abs(e.getBoundingClientRect().width - b.width) > 0.5).map(([e]) => e));
    for (const e of grew) setProp(e, "box-sizing", "border-box");
    // (A box whose height follows its width by its border box, as wide as it was, is made as tall as in Safari's own
    // layout. By its content box, that is as wide as there again, and so is its height.)
    for (const [e, b, , , sizing, , , tall] of out.hold) if (tall >= 1 && (sizing === "border-box" || grew.has(e))) setProp(e, "aspect-ratio", `${+b.width.toFixed(2)} / ${+tall.toFixed(2)}`);
    const failed = [];
    for (const [e, b, , , , edge, , , pads] of out.hold) {
      const a = e.getBoundingClientRect();
      handed.delete(e);
      sendBack(e);
      if (Math.abs(a.left - b.left) < 0.5 && Math.abs(a.width - b.width) < 0.5) {
        keepers.add(e);
        if (edge) edged.add(e);
        else edged.delete(e);
        if (pads) rowOurs.set(e, performance.now() + 500);
        continue;
      }
      edged.delete(e);
      unsetProps(e, FRAME_PROPS);
      unplace(e);
      failed.push(e);
    }
    for (const e of out.hand) if (handed.has(e)) place(e);
    for (const [e] of out.hold) if (keepers.has(e)) { place(e); cutAtMiddle(e); }
    for (const e of failed) {
      if (!e.isConnected || keepers.has(e)) continue;
      const p = e === document.documentElement ? null : boxAround(e);
      if (p) demote(p);
      else unframe();
    }
    for (const [c, e] of out.bring || []) if (handed.has(e) && c.isConnected) bringIn(c, e);
    for (const [e, , , , , , roll] of out.hold) if (roll && keepers.has(e)) for (const c of placedOut(e)) if (comesIn(c)) bringIn(c, e);
  }
  function letGo(e) { unsetProps(e, FRAME_PROPS); keepers.delete(e); edged.delete(e); edges.delete(e); unplace(e); sendBack(e); }

  // A row the page's script scrolls by itself (one turning its cards every few seconds, a bar of tabs bringing the one
  // tapped to its middle or its start), held or not, goes by what that script reads. Beside another window, it reads
  // innerWidth as the part shown and the places of boxes from the page's left end, as in Safari's own layout, where the
  // part shown begins there; widened, it begins a strip further on. Centering a card by both put it a strip's width to
  // the left of the middle: Amazon's row of cards, turned on every four seconds to offsetLeft − (innerWidth − the
  // card's width) / 2, stopped with its card half under the left strip, inside a clear border as inside padding (273,
  // 575 and 877 across in Safari's own layout, 357, 659 and 961 widened; its cards don't snap while it turns). A tab
  // brought to the start by its offsetLeft less the row's went under the left strip as well. Once such a scroll is
  // still, a row that has a card centered or starting where the page reckons the part shown is, and none where it is,
  // goes on by the strip. (Only a scroll no finger made: none sliding on the row, or lifted from it a moment before,
  // nor the glide after. Not one of ours.)
  const rowOurs = new WeakMap();  // a row -> until when its scrolls are ours (the room taken, a card brought to the middle)
  const readerAt = new WeakMap(); // a row -> when the reader last scrolled it
  const settling = new Map();     // a row the page scrolled by itself -> the timer looking at it once still
  let slidAt = -Infinity, slidOn = null, fingerAt = null;  // when a finger last slid on the page (or lifted from sliding), on what; where it came down
  function rowScrolled(k) {
    if (strip.side !== "both") return;
    const now = performance.now();
    if (now < (rowOurs.get(k) ?? 0)) return;
    if ((now - slidAt < 1000 && slidOn && k.contains(slidOn)) || now - (readerAt.get(k) ?? -Infinity) < 1000) { readerAt.set(k, now); return; }
    clearTimeout(settling.get(k));
    settling.set(k, setTimeout(() => { settling.delete(k); recenter(k); }, 120));
  }
  function recenter(k) {
    if (!strip || !k.isConnected || touching || performance.now() < (rowOurs.get(k) ?? 0) || getComputedStyle(k).direction === "rtl") return;
    const { lo, hi } = clearBand(), g = strip.gap, s = k.scrollLeft;
    if (s < g - 0.5) return;
    let n = 0, off = false, on = false;
    const look = (p, depth) => {
      for (const c of p.children) {
        if (++n > 300) return;
        if (c.hasAttribute(MARK)) continue;
        const q = c.getBoundingClientRect(), at = (x) => Math.abs((q.left + q.right) / 2 - ((lo + hi) / 2 - x)) < 1.5 || Math.abs(q.left - (lo - x)) < 1.5;
        if (q.width >= 10 && q.width <= hi - lo + 1) { if (at(g)) off = true; if (at(0)) on = true; }
        if (depth < 4 && getComputedStyle(c).overflowX === "visible") look(c, depth + 1);
      }
    };
    look(k, 1);
    if (!off || on) return;
    rowOurs.set(k, performance.now() + 1000);  // (the glide there)
    k.scrollTo({ left: s - g, behavior: "smooth" });
  }

  // A box keeping the room as a clear border, in a page's wrapper that cuts off what it holds sideways (or in a page
  // whose <body> does), cuts off what it holds at the inside of its border itself. In Safari's own layout the wrapper is
  // as wide as the window and cuts off what reaches past it there, the slides beside the one a carousel shows among
  // it; handed the room, it runs on to the screen's ends and cuts off nothing short of them. Inven's home showed its
  // next slide's list under the strip on the right, and swiped on, the slide before under the strip on the left (his
  // recording, 11-03): its carousel's box doesn't clip its slides, the wrapper did. Cut off at the inside of the border,
  // where the window's edges are in Safari's own layout, they are out of sight again, and the box's own color still
  // runs on under the strips. (Only one whose inside is all of the middle: in a wrapper with paddings of its own, it
  // would cut off what shows in them. Nor one that lays boxes of its own past its sides, a carousel's row of slides
  // that it slides along itself: cut off where it lies, it would cut off the next slide as it slid that in. Clipped,
  // unlike hidden, it scrolls nothing and lays nothing out anew. Where its boxes are laid out, not where a transform
  // draws them: a box holding the row of slides its script slides along is cut off as the row slides in it. Inven's
  // home, once its wrapper handed the room on, kept it on the box its row of panels slides in, and that row, slid to
  // its second panel as the page starts, was taken for one laid past the box: the next panel's list showed under the
  // strip again.)
  function cutAtMiddle(e) {
    const cs = getComputedStyle(e), r = e.getBoundingClientRect(), { lo, hi } = clearBand();
    if (!edged.has(e) || cs.overflowX !== "visible") return;
    const left = r.left + (parseFloat(cs.borderLeftWidth) || 0), right = r.right - (parseFloat(cs.borderRightWidth) || 0);
    if (Math.abs(left - lo) > 1 || Math.abs(right - hi) > 1) return;
    const past = (c) => { const q = laidAt(c); return q.left < left - 0.5 || q.right > right + 0.5; };
    if (kidsOf(e).some((c) => c.nodeType === Node.ELEMENT_NODE && past(c)) || !panelsIn(e)) return;
    for (let p = up(e); p; p = up(p)) if (/hidden|clip/.test(getComputedStyle(p).overflowX)) { setProp(e, "overflow-x", "clip"); return; }
  }
  // Whether a box holds a row of panels as wide as the middle, one shown across its middle and another beside it:
  // slides that Safari's own layout cuts off at the window's edges. A row of cards narrower than that shows the cards
  // beside the ones in the middle under the strips, as a wider screen does (see rolls): Apple's gallery of shows, cut
  // off at the middle, left the strips beside its cards white (his recording, 11-03: "스플릿뷰에서 애플 캐러셀 같은건
  // 어케안되나?"). (As wide as the middle or wider: the page's script may not have sized them to it yet, as the box
  // takes the room. Looked at again at each look until then, see frame.)
  function panelsIn(e) {
    const { lo, hi } = clearBand(), w = hi - lo, mid = (lo + hi) / 2;
    const shown = (q) => q.left <= mid && q.right >= mid;
    const beside = (a, b) => Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > Math.min(a.height, b.height) / 2;
    let budget = 400;
    const row = (p, depth) => {
      const kids = [...p.children].filter((c) => !c.hasAttribute(MARK));
      if ((budget -= kids.length) < 0) return false;
      // (Beside it by its top, as tall as it or not: the panels Inven's home doesn't show are as tall as nothing, their
      // lists running out of them.)
      const items = kids.map((c) => c.getBoundingClientRect()).filter((q) => q.width >= w * 0.9);
      if (items.some((a) => a.height >= 20 && shown(a) && items.some((b) => !shown(b) && (Math.abs(a.top - b.top) < 2 || beside(a, b))))) return true;
      return depth < 5 && kids.some((c) => row(c, depth + 1));
    };
    return row(e, 1);
  }

  // A box keeping the room whose look is a picture filling all of it (a page's banner or cover: a picture as wide as the
  // middle and as tall as the box, drawn to its edges) carries the picture on into the strips, across the box's clear
  // border there (border-image), so the strips beside it run on in the picture rather than in the page's white. The
  // picture itself stays as it is, in the middle. One covering the box by its height, wider than it, hides its sides:
  // the strips show what it hides there, as large as it is drawn, as a wider screen would (stretched across a strip
  // where it hides less than that). One hiding nothing (stretched to the box, or as wide as it) has its outermost column
  // drawn across, row by row. (Samsung's banners and covers are pictures sized to the middle, its sections drawn with
  // them: the strips beside them stayed white, and the page looked laid out no wider than without the script. Play3's
  // front picture, 800×450 covering 500×400, hides 105 on each side: its outermost columns, drawn across the strips, were
  // not what its edges show, a dark band beside the sky.) The outermost columns are for a picture the page lays words
  // over, the look of what lies over it (a banner under its headline and buttons, a section's picture under its words).
  // A picture shown for itself, with no words over it (a post's photo or screenshot, a card's picture), runs on only in
  // what it hides: drawn across, its outermost columns showed the picture itself stretched on under the strips (a
  // screenshot in a Naver Cafe post, as wide as the middle, ran on in its dark outermost columns). Not one the box shows
  // only part of its height, or one with a border of its own over or under it, which border-image would replace.
  const edges = new Map();  // keepers -> the picture whose edges they carry on, or the colors of their rows (see rowColors), and how
  function edgePicture(k) {
    const b = k.getBoundingClientRect(), inside = insideOf(k), cs = getComputedStyle(k);
    if (parseFloat(cs.borderTopWidth) > 0 || parseFloat(cs.borderBottomWidth) > 0) return null;
    for (const img of k.querySelectorAll("img")) {
      const r = img.getBoundingClientRect();
      if (Math.abs(r.left - inside.left) > 1.5 || Math.abs(r.right - inside.right) > 1.5 || Math.abs(r.top - b.top) > 1.5 || Math.abs(r.bottom - b.bottom) > 1.5) continue;
      if (!img.complete || !img.naturalWidth || !(img.currentSrc || img.src) || (img.checkVisibility && !img.checkVisibility({ visibilityProperty: true, opacityProperty: true }))) continue;
      // (Drawn across all of it with all of its height: stretched to it, covering it by its height, or fitting it as it is.)
      const fit = getComputedStyle(img).objectFit, wide = img.naturalWidth / img.naturalHeight, box = r.width / r.height;
      if (fit === "fill" || (fit === "cover" && wide >= box * 0.99) || (/contain|scale-down/.test(fit) && Math.abs(wide / box - 1) < 0.01)) return img;
    }
    return null;
  }
  // What a picture covering its box hides past each side, on the screen, [left, right]: it lies across as its
  // object-position says, a share of what doesn't fit and a length from the box's left.
  function hiddenSides(img) {
    const cs = getComputedStyle(img), r = img.getBoundingClientRect();
    const past = cs.objectFit === "cover" ? (img.naturalWidth * r.height) / img.naturalHeight - r.width : 0;
    const at = lengthPercent(cs.objectPosition.split(/\s+(?![^(]*\))/)[0]);
    if (past < 1 || !at) return [0, 0];
    const left = Math.min(past, Math.max(0, at[0] * past - at[1]));
    return [left, past - left];
  }
  // Words the page lays over a picture: in the boxes around it no taller than it (a banner's headline and buttons in a
  // box laid over its picture), shown or still to fade in, and drawn a few pixels across at least (not words kept for
  // screen readers alone). A caption under the picture lies past it.
  function wordsOn(img) {
    const r = img.getBoundingClientRect();
    let box = img;
    for (let e = img.parentElement; e && e !== document.body; e = e.parentElement) {
      const q = e.getBoundingClientRect();
      if (q.top < r.top - 1 || q.bottom > r.bottom + 1) break;
      box = e;
    }
    const over = (q) => q.width >= 4 && q.height >= 6 && q.left < r.right - 1 && q.right > r.left + 1 && q.top < r.bottom - 1 && q.bottom > r.top + 1;
    const range = document.createRange(), walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      const p = t.parentElement;
      if (!/\S/.test(t.data) || !p || !over(p.getBoundingClientRect()) || (p.checkVisibility && !p.checkVisibility({ visibilityProperty: true }))) continue;
      range.selectNodeContents(t);
      if ([...range.getClientRects()].some(over)) return true;
    }
    return false;
  }
  // A picture may fill the box later, or another one (one loading after the look, a banner's next slide): what changes
  // in a box carrying edges or around one, a picture that loads in one, and a transition or animation that ends there
  // (a slide faded or zoomed in) has it looked at again in that frame. Its edges stay while no picture fills it (a
  // banner between two slides), until the next look.
  // A box keeping the room that shows no picture there carries on the colors of the rows it holds across its inside
  // instead (a pager's panel, its sections white between gray gaps, the box they slide in clear), row by row, by a
  // gradient of them drawn across its clear border: the strips beside it show what a wider screen would, not the color
  // of the box around it. (Inven's home keeps its panels in the middle by the box they slide in, and the strips beside
  // its white sections showed the gray of the page behind them.) Only rows laid across all of its inside, painted a
  // color of their own and shown; deeper ones over those around them. None that is or lies in a shape, its corners
  // rounded or lines down its sides (a card, a table drawn in a frame): what it holds ends where it ends. [top, bottom,
  // color], from the box's top. Not in a box with paddings of its own beside its inside, which would show between the
  // rows and the strips. (Looked for only in boxes across all of it, or laying boxes out past their sides, a row of
  // slides moved along: what lies in a narrower one is narrower too, and a page of many boxes kept in the middle,
  // Wikipedia's, had each look read the words of every paragraph. Nor in one drawn see-through, a slide faded out: its
  // rows aren't what shows.)
  function rowColors(k) {
    const r = k.getBoundingClientRect(), cs = getComputedStyle(k), inside = insideOf(k), rows = [];
    if (Math.abs(inside.left - r.left - (parseFloat(cs.borderLeftWidth) || 0)) > 1 || Math.abs(r.right - (parseFloat(cs.borderRightWidth) || 0) - inside.right) > 1) return rows;
    const bare = (c, s) => /^(none|hidden)$/.test(c[`border${s}Style`]) || !(parseFloat(c[`border${s}Width`]) > 0);
    const queue = [[k, 1, 1]];
    for (let n = 0, i = 0; i < queue.length && n < 400 && rows.length < 48; i++) {
      const [e, depth, alpha] = queue[i];
      for (const c of e.children) {
        if (++n >= 400) break;
        if (c.hasAttribute(MARK)) continue;
        const q = c.getBoundingClientRect();
        if (!q.width && !q.height) { if (depth < 6 && getComputedStyle(c).display === "contents") queue.push([c, depth + 1, alpha]); continue; }  // (its boxes are its parent's)
        if (q.height < 1 || q.bottom <= r.top || q.top >= r.bottom || ((q.left > inside.left + 1 || q.right < inside.right - 1) && !(c.scrollWidth > c.clientWidth + 1))) continue;
        const ccs = getComputedStyle(c), seen = alpha * parseFloat(ccs.opacity);
        if (ccs.display === "none" || /^(fixed|sticky)$/.test(ccs.position) || !(seen > 0.01) ||
          CORNERS.some((s) => parseFloat(ccs[`border${s}Radius`]) > 1) || !bare(ccs, "Left") || !bare(ccs, "Right")) continue;
        if (Math.abs(q.left - inside.left) < 1 && Math.abs(q.right - inside.right) < 1 && painted(ccs.backgroundColor) && ccs.visibility !== "hidden" && seen > 0.99)
          rows.push([Math.max(q.top, r.top) - r.top, Math.min(q.bottom, r.bottom) - r.top, ccs.backgroundColor]);
        if (depth < 6) queue.push([c, depth + 1, seen]);
      }
    }
    return rows;
  }
  // Those rows down the box's height, each over those before it, clear between them.
  function rowGradient(rows, height) {
    const ys = [...new Set([0, height, ...rows.flatMap(([t, b]) => [t, b])])].sort((a, b) => a - b), stops = [];
    for (let i = 0; i + 1 < ys.length; i++) {
      const mid = (ys[i] + ys[i + 1]) / 2, last = stops[stops.length - 1];
      let color = "transparent";
      for (const [t, b, c] of rows) if (t <= mid && mid < b) color = c;
      if (last && last[0] === color) last[2] = ys[i + 1];
      else stops.push([color, ys[i], ys[i + 1]]);
    }
    return `linear-gradient(${stops.map(([c, a, b]) => `${c} ${+a.toFixed(1)}px ${+b.toFixed(1)}px`).join(", ")})`;
  }
  const rowsAt = new WeakMap(), rowsLater = new Set();  // a box whose rows' colors were last read -> when; those to read once more
  let rowsTimer = 0;
  function carryEdges(k, keep = false) {
    const img = edged.has(k) ? edgePicture(k) : null;
    let src = "", how = "", sides = [];
    if (!img && edged.has(k)) {
      // (Read again twice a second at most as what it holds changes, see edgesIn: a box whose rows change in every
      // frame, a ticker's, isn't walked through in every frame. Once more half a second on, so that how it changed last,
      // a slide come to rest, is what its strips show. A look reads them again.)
      if (keep && performance.now() - (rowsAt.get(k) || -Infinity) < 500) {
        rowsLater.add(k);
        if (!rowsTimer) rowsTimer = setTimeout(() => {
          rowsTimer = 0;
          const ks = [...rowsLater];
          rowsLater.clear();
          for (const b of ks) if (b.isConnected && keepers.has(b)) carryEdges(b, true);
        }, 500);
        return;
      }
      rowsAt.set(k, performance.now());
      const rows = rowColors(k), cs = getComputedStyle(k);
      if (rows.length) {
        src = rowGradient(rows, k.getBoundingClientRect().height);
        sides = ["Left", "Right"].map((s) => ["1", parseFloat(cs[`border${s}Width`]) || 0, 0]);  // (one column of it, the whole of its height)
        how = JSON.stringify([src, sides]);
      }
    }
    if (img) {
      // On each side, from the picture's own side in: what it hides past the box's padding, as a share of it, drawn as
      // wide as it is drawn and out past the box where that is more than the border; or its outermost column, under
      // words only.
      const cs = getComputedStyle(k), past = hiddenSides(img), drawn = img.getBoundingClientRect().width + past[0] + past[1];
      const room = ["Left", "Right"].map((s, i) => [parseFloat(cs[`border${s}Width`]) || 0, past[i] - (parseFloat(cs[`padding${s}`]) || 0)]);
      const alone = room.some(([border, more]) => border > 0 && more < 1) && !wordsOn(img);
      src = img.currentSrc || img.src;
      sides = room.map(([border, more]) => (more >= 1 ? [`${+((100 * more) / drawn).toFixed(3)}%`, +Math.max(more, border).toFixed(1), +Math.max(0, more - border).toFixed(1)] :
        alone ? ["0", 0, 0] : ["1", border, 0]));
      if (sides.some(([, w]) => w > 0)) how = JSON.stringify([src, sides]);
    }
    if ((edges.get(k) || "") === how || (keep && !how)) return;
    if (!how) { edges.delete(k); unsetProps(k, EDGE_PROPS); return; }
    edges.set(k, how);
    const [[sl, wl, ol], [sr, wr, or]] = sides;
    setProp(k, "border-image-source", img ? `url("${src.replace(/["\\]/g, "\\$&")}")` : src);
    setProp(k, "border-image-slice", `0 ${sr} 0 ${sl}`);  // (the whole of its height)
    setProp(k, "border-image-width", `0 ${wr}px 0 ${wl}px`);
    setProp(k, "border-image-outset", `0 ${or}px 0 ${ol}px`);
    setProp(k, "border-image-repeat", "stretch");
  }
  function edgesIn(nodes) {
    if (!edged.size) return;
    const ks = new Set();
    for (const n of nodes) {
      for (let e = n; e && e !== document.body; e = e.parentElement) if (edged.has(e)) { ks.add(e); break; }
      if (n.nodeType === Node.ELEMENT_NODE) for (const k of edged) if (n.contains(k)) ks.add(k);
    }
    for (const k of ks) carryEdges(k, true);
  }
  // A box keeping the room whose style the page wrote anew lost the room with it (see taken): Apple's iPhone page fades
  // <body> in by its cssText a second after it comes, and the page was laid out across the strips again, its menu
  // button off the screen, while looks still took <body> for keeping the room. What the page wrote stands, as the box's
  // own, and the box keeps the room again from its own paddings then, at once, before Safari draws it without. (A page
  // that keeps writing it anew gets it back at the next look.)
  let reheld = [];
  function rehold(k) {
    const saved = fixed.get(k), own = !frozen;
    for (const p of taken(k)) delete saved[p];
    letGo(k);
    if (own) frozen = new Map();
    try { holdAll({ hand: [], hold: [holding(k)] }); } finally { if (own) thaw(); }
  }
  // A box the room went through that keeps it after all (something came into it that isn't laid across all of it, or a
  // box in it couldn't take the room): what keeps it inside gives it back.
  function demote(p) {
    if (keepers.has(p) || inRoom(p)) return;
    blockers.delete(p);  // (kept for what is in it now, not for what was: see freed)
    for (const k of [...keepers]) if (p.contains(k)) letGo(k);
    for (const k of [...handed]) if (p.contains(k)) unhand(k);
    holdAll({ hand: [], hold: [holding(p)] });
  }
  // (<html> keeps the room by our sheet again, for as long as the page stays widened.)
  function unframe() {
    for (const k of [...keepers]) letGo(k);
    for (const k of [...handed]) unhand(k);
    unframed = true;
    document.documentElement.removeAttribute(FRAME);
  }

  // A box keeping the room that isn't laid across the one it is in any more (given a width of its own since) gives it
  // back, and that one keeps it. (Not one hidden for now, or held on the screen: a page held still under a menu.)
  function stale(k) {
    const p = k !== document.documentElement && boxAround(k);
    if (!p || !handed.has(p) || !k.getClientRects().length) return false;
    const pos = getComputedStyle(k).position;
    if (pos === "fixed" || (pos === "absolute" ? across(k, p) : spans(k, insideOf(p)))) return false;
    letGo(k);
    demote(p);
    return true;
  }

  // A box keeping the room that the page's script measures to lay out what it holds (a row of panels to swipe, each set
  // as wide as the box: Naver's home) has that laid out across the room as well, a box in it as wide as all of it
  // starting where the room ends. The room goes up to the box around it, the box is as wide as in Safari's own layout
  // again, and the page is told of a resize to measure it afresh.
  function measured(k) {
    const r = k.getBoundingClientRect(), inside = insideOf(k);
    const wide = (e, depth) => {
      for (const c of e.children) {
        // (Not a box placed against the screen, or against a box around this one: those are sized by it, not by this
        // box. Reddit's page-loading bar, fixed at 100% of the screen, read as measured and sent the room up to <html>.)
        const pos = getComputedStyle(c).position;
        if (pos === "fixed" || (pos === "absolute" && !(c.offsetParent && k.contains(c.offsetParent)))) continue;
        const q = c.getBoundingClientRect();
        if (Math.abs(q.width - r.width) < 1.5 && Math.abs(q.left - inside.left) < 1.5) return true;
        if (depth < 3 && wide(c, depth + 1)) return true;
      }
      return false;
    };
    return r.width - (inside.right - inside.left) >= 2 * strip.gap - 1 && wide(k, 1);
  }

  // A look: the room comes off <html> (see wholeScreen) and is handed down afresh.
  function frame() {
    if (!strip || strip.side !== "both" || !document.body || unframed) return;
    const root = document.documentElement;
    if (!root.hasAttribute(FRAME)) root.setAttribute(FRAME, "");
    for (const k of [...keepers]) if (!k.isConnected) letGo(k);
    for (const k of [...handed]) if (!k.isConnected) unhand(k);
    for (const k of [...keepers]) if (keepers.has(k) && taken(k).length) rehold(k);
    for (const k of [...keepers]) if (keepers.has(k)) stale(k);
    let up = false;
    for (const k of [...keepers]) {
      if (!keepers.has(k) || !measured(k)) continue;
      const p = k === root ? null : boxAround(k);
      letGo(k);
      if (p) demote(p);
      else unframe();
      up = true;
    }
    if (up) tell();
    if (unframed) return;
    const out = { hand: [], hold: [], bring: [] };
    const free = [...keepers].filter(freed);  // (see freed)
    for (const k of free) letGo(k);
    plan(root, out);
    for (const p of pages) plan(p, out);  // (a fixed box that is the page itself, see clearBar)
    const planned = new Set([...out.hand, ...out.hold.map(([e]) => e)]);
    for (const k of free) if (k.isConnected && !planned.has(k)) plan(k, out);  // (one placed across a box keeping the room, see frameIn)
    holdAll(out);
    for (const k of edged) if (k.scrollWidth > k.clientWidth + 1) cutAtMiddle(k);  // (its panels laid out since, see panelsIn)
    for (const k of keepers) carryEdges(k);
  }

  // What came in or changed since the last frame shows placed as a look would place it, before Safari draws it: a box
  // keeping the room checks that it still may, and the box the room was handed through that something came into or
  // changed in, in its flow, is placed again; one placed across a box keeping the room takes it on. A box that only
  // changed (a class switched, a style written) and is laid out as it was, as wide and as tall, in the same place in
  // its flow, changes nothing of where the room goes, and is passed over: Samsung's page switches classes on dozens of
  // boxes in every frame it scrolls (its header turning dark, a banner's lines easing in, a carousel's slides), and
  // each had the page's whole wrapper planned again, every box in it, in every frame, and the page stuttered as it
  // scrolled. (Its pictures changed too, as they load: those are laid out anew.) What it holds counts too: a class
  // switched on a box that stays its size may show one of its children and hide another (a tab's panels).
  const laidOut = new WeakMap();  // a box -> how it was laid out when it last changed
  const sizeOf = (e) => e instanceof HTMLElement ? `${e.offsetLeft},${e.offsetWidth},${e.offsetHeight}` : (({ width, height }) => `${width},${height}`)(e.getBoundingClientRect());  // (not offsetTop: a sticky box's moves as the page scrolls)
  const layoutOf = (e) => {
    const cs = getComputedStyle(e), kids = [];
    for (const c of e.children) { if (kids.length >= 100) break; if (c instanceof HTMLElement) kids.push(sizeOf(c)); }
    return `${sizeOf(e)} ${cs.display} ${cs.position} ${kids.join(" ")}`;
  };
  function frameIn(nodes, changed = []) {
    if (!strip || strip.side !== "both" || unframed || !document.documentElement.hasAttribute(FRAME)) return;
    const out = { hand: [], hold: [], bring: [] }, seen = new Set();
    nodes = [...nodes];
    for (const n of changed) {
      if (!n.isConnected) continue;
      const now = layoutOf(n), was = laidOut.get(n);
      laidOut.set(n, now);
      if (now !== was) nodes.push(n);
    }
    for (const n of nodes) {
      if (!n.isConnected || seen.has(n) || (document.head && document.head.contains(n))) continue;  // (sheets, scripts)
      seen.add(n);
      if (keepers.has(n)) { if (freed(n)) { letGo(n); plan(n, out); } else stale(n); continue; }
      for (let c = n, p = boxAround(n); p; c = p, p = boxAround(p)) {
        const own = c.nodeType === Node.ELEMENT_NODE && /^(absolute|fixed)$/.test(getComputedStyle(c).position);  // (placed by itself, not in its flow)
        if (keepers.has(p) && freed(p)) { letGo(p); if (!seen.has(p)) { seen.add(p); plan(p, out); } break; }  // (what kept it there gone, see freed)
        if (keepers.has(p)) { if (own && !edged.has(p) && !seen.has(c) && across(c, p)) { seen.add(c); plan(c, out); } break; }  // (inside a border, it is in the middle)
        if (!handed.has(p)) continue;
        if (own && !across(c, p)) {
          // (Placed against the box that places it, past the middle: that box is planned again, see placedOut, or what
          // it placed comes in, see bringIn.)
          if (getComputedStyle(c).position !== "absolute" || !outside(c, clearBand())) break;
          let q = p;
          while (q && handed.has(q) && !places(getComputedStyle(q))) q = q.parentElement;
          if (q && handed.has(q) && holdsPage(q) && comesIn(c)) { bringIn(c, q); break; }
          if (q && handed.has(q) && !seen.has(q)) { seen.add(q); plan(q, out); }
          break;
        }
        if (own ? across(c, p) && !seen.has(c) : !seen.has(p)) { seen.add(own ? c : p); plan(own ? c : p, out); }
        break;
      }
    }
    if (out.hand.length || out.hold.length) holdAll(out);
  }

  // ---------- text and controls under the strip ----------

  // Links, buttons and fields stay inside at every height: Safari takes every touch on its strip, so under it they
  // can't be pressed. Their row makes room on the strip's side; where that would change the row (an extra line, a
  // title re-wrapped), or they sit in no row, they slide over as a group. Left where the page put them: what a swipe
  // brings out from under the strip (a carousel the browser scrolls, and its arrows), and a link to the page a wider one
  // beside it opens (a list's comment count beside its title).
  //
  // Words and pictures run under a strip on the right as they are: Safari's strip is glass they show through, and
  // scrolling brings any line past the empty height between its buttons. Only a sentence with a link under the strip
  // gives up the strip's width, once, so the link comes in with its lines. A strip on the left hides where lines begin,
  // so there every line keeps clear of it, given the room once when first seen (stepping in and out while scrolling
  // would re-wrap it, words jumping between lines). Pictures, backgrounds and bars still run under it.
  //
  // What is pressed as a whole. A box given only a place in the keyboard's order (a tabindex and nothing else) is a
  // control too, but as a region the keyboard reaches, a map for one: what is in it is pressed on its own.
  const PRESSED = "a[href],button,input:not([type=hidden]),select,textarea,label,summary,[role=button],[role=link],[role=tab]," +
    "[role=menuitem],[role=checkbox],[role=switch],[role=option],[onclick]";
  const CONTROL = `${PRESSED},[tabindex]:not([tabindex='-1'])`;
  // What acts on the page where it is, rather than going somewhere.
  const ACTS = "button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=checkbox],[role=switch],[role=tab],[role=menuitem],[role=option]";
  // Fields show what is typed or picked in them, so all of one belongs in the clear part, not just enough to tap.
  const FIELD = "input:not([type=checkbox],[type=radio],[type=range],[type=color],[type=image],[type=submit],[type=button],[type=reset]),select,textarea";
  const fieldFrames = new WeakSet();  // boxes a page draws a field's frame on, just around it
  // A box the page lets be written in (contenteditable) keeps what is written with the markup and the styles it has: a
  // post is sent with them. Nothing in one is ever given anything of ours. (The words typed on DC's page were given room
  // paragraph by paragraph, a padding on each that would have gone out with the post.) The box itself, or what is drawn
  // around it, ends before the strip instead (see fitWriting).
  const writes = (e) => e.hasAttribute("contenteditable") && e.isContentEditable;
  // The outermost such box something is in, or is.
  function writingAt(e) {
    let out = null;
    for (let h = e && e.closest("[contenteditable]"); h; h = h.parentElement && h.parentElement.closest("[contenteditable]")) if (h.isContentEditable) out = h;
    return out;
  }
  const inWriting = (e) => { const h = writingAt(e); return !!h && h !== e; };
  let writing = false;  // the page has one, as last seen (see setProp)
  const writers = new Map();  // each it has, as last seen -> the boxes given room for it (see fitWriting)
  // One that has only now become such a box (a post edited where it stands) gets all in it back as the page has it. One
  // that is no more, or has gone, is a box like any other again.
  function seekWriting() {
    const hosts = [...document.querySelectorAll("[contenteditable]")].filter(writes);
    writing = hosts.length > 0;
    for (const [host, given] of writers) if (!host.isConnected || !writes(host)) {
      writers.delete(host);
      for (const e of given) { unsetProps(e, lineRoom.get(e) || []); unroom(e); }
    }
    for (const host of hosts) if (!writers.has(host)) {
      writers.set(host, new Set());
      roomsBack(host);
      for (const e of [...fixed.keys()]) if (e !== host && host.contains(e)) unsetProps(e, Object.keys(fixed.get(e)));
      for (const e of host.querySelectorAll("[style*='--duowide-vw']")) for (const [p, v, mark, made] of ownWidths.get(e) || []) if (e.style.getPropertyValue(p) === made) e.style.setProperty(p, v, mark);
    }
  }
  // A picture as small as a button, with no words, in a bar the page keeps on the screen as it scrolls (sticky), is a
  // button too when nothing in the markup says so: pages make the icons in their bars buttons by script (play3.de's
  // account button, a span holding a picture at the right end of its sticky header, stayed under the strip on the
  // folded screen, where it can't be pressed). It goes as the outermost box around the picture that holds nothing else
  // and is no bigger than a button. Only one reaching past the clear part is looked at; a fixed bar is fitted whole (see
  // clearBar).
  const ICON = 48;
  function iconButtons({ lo, hi }, around = null) {
    const out = new Set();
    for (const pic of among(around, "svg, img")) {
      if (!inLayout(pic)) continue;
      const r = pic.getBoundingClientRect();
      if (r.width < 8 || r.height < 8 || r.width > ICON || r.height > ICON || (r.left >= lo - 0.5 && r.right <= hi + 0.5)) continue;
      if ((pic.parentElement && pic.parentElement.closest("svg")) || pic.closest(CONTROL) || inWriting(pic)) continue;  // (a drawing's part; a link's or button's; one written)
      let box = pic;
      for (let e = pic.parentElement; e && e !== document.body; e = e.parentElement) {
        const q = e.getBoundingClientRect();
        if (q.width > ICON || q.height > ICON || /\S/.test(e.innerText) || [...e.querySelectorAll("svg, img")].some((p) => p !== pic && !pic.contains(p))) break;  // (words shown: not a menu it opens)
        box = e;
      }
      for (let e = box; e && e !== document.body; e = e.parentElement) if (getComputedStyle(e).position === "sticky") { out.add(box); break; }
    }
    return out;
  }

  let movers = [];          // { el, props }: what the script moved inside, and how (a row it gave room: the control that was for, its colors then, see asIs)
  let unseen = new Set();   // controls the last look found under the strip, hidden (see changes)
  const insets = new Map(); // block -> its text nodes, given room for good: lines on the left, words around a link, rows for a control
  const lineRoom = new WeakMap(); // block of words, box of pictures, player or table in it -> the styles its room is made of
  const roomWide = new WeakMap(); // block of words given room -> how wide it was with it
  const roomed = new Map(); // row -> what it was given: room for good for a control (see forGood)
  const early = new Map();  // of those, the rows given it while the page or its fonts were still coming (see scanMovers) -> what each was like then (see asIs)
  const anew = new Set();   // of those, the rows to decide anew at the next look, the page or its fonts having come since
  const coming = () => document.readyState !== "complete" || (!!document.fonts && document.fonts.status === "loading");
  const roomFor = (row, props, gap, el) => { insets.set(row, []); roomed.set(row, props); shade(row, props, gap); hadPictures.set(row, new Set(widePictures(row))); if (coming()) early.set(row, { of: el }); };
  const unroom = (row) => { insets.delete(row); roomWide.delete(row); roomed.delete(row); early.delete(row); shades.delete(row); shadeSizes.unobserve(row); };
  // A page comes in parts, its styles after what they are for: Google's line with the place it searched from showed
  // 0.08 seconds before its color came. Room in the box around the line had cut nothing until then, and it ended the
  // line at the strip from there on, until the page had come (his recording, 12-22: "그 구글 위치 칸은 근데 딜레이가
  // 약간있어보인다?ㅠ"). So what a row held and showed as it was given its room is kept while the page comes: the colors
  // its room may end (see colorsOf), and how much is in it, how tall.
  const colorsIn = (el, row) => {
    const boxes = [row, ...[...row.children].slice(0, 200).filter((c) => !c.contains(el))];
    for (let a = el.parentElement; a && a !== row; a = a.parentElement) boxes.push(a);
    return boxes.map((b) => getComputedStyle(b).backgroundColor).filter(painted).join();
  };
  const asIs = (row, el) => ({ of: el, colors: colorsIn(el, row), size: row.getElementsByTagName("*").length + "," + Math.round(row.getBoundingClientRect().height) });
  const changedSince = (row, was) => { const now = asIs(row, was.of); return now.colors !== was.colors || now.size !== was.size; };
  // Room for good keeps every wide picture in the row its width (see shrunk), but not one that comes into it later:
  // OpenAI's page puts its films in once their pause buttons stand there, and a film then ended a strip's width before
  // its card did. A row such a picture has come into since is decided anew with it there.
  const hadPictures = new WeakMap();  // row -> the wide pictures it held when it was given its room
  const third = () => (strip.full - (strip.side === "both" ? 2 : 1) * strip.gap) / 3;
  const widePictures = (row) => [...row.querySelectorAll("img, video, canvas")].filter((p) => p.getBoundingClientRect().width > third());
  const gotPicture = (row) => widePictures(row).some((p) => !hadPictures.get(row).has(p));
  // A block given room for good by ending before the strip carries its color and border lines under the strip (see
  // underOf) for the height it had then: one that grows (a page's categories opened out) carries them again for its
  // new height, or its border's lines would paint a block of their color under the strip.
  const shades = new Map(); // block -> { gap, h }: the room it gave, and its height when its lines were drawn
  const shade = (block, props, gap) => { if ("box-shadow" in props) { shades.set(block, { gap, h: block.getBoundingClientRect().height }); shadeSizes.observe(block); } };
  const shadeSizes = new ResizeObserver((entries) => {
    if (!strip) return;
    for (const { target } of entries) {
      const s = shades.get(target);
      if (!s || !target.isConnected) continue;
      const h = target.getBoundingClientRect().height;
      if (Math.abs(h - s.h) < 0.5) continue;
      s.h = h;
      unsetProps(target, ["box-shadow"]);
      const own = getComputedStyle(target).boxShadow, under = underOf(target, s.gap);
      if (under) setProp(target, "box-shadow", overShadow(under, own), "");
    }
    if (changes) changes.takeRecords();  // its own
  });
  const ends = new Map();   // carousels given room at their far end -> { want: [[right?, px]] for where it lay, props }
  // What hangs out of a box: something it holds, placed apart from the rest, that shows just below or above it (a list or
  // a window opened out of a header's button). Null off the screen, where nothing tells what shows.
  const hanging = (el, r = el.getBoundingClientRect()) => {
    // (A row the page has taken out since, as a script writes its header anew: its root is then a box, which can't be
    // asked what shows at a place, and the look would end there, as would each one after it.)
    if (!el.isConnected) return null;
    const root = el.getRootNode(), inside = el.getElementsByTagName("*");
    // (What shows at a place takes long to tell on a big page: it is asked only where something in the box reaches.)
    const reached = (y) => inside.length > 400 || [...inside].some((e) => { const q = e.ownerSVGElement ? r : e.getBoundingClientRect(); return q.top <= y && q.bottom >= y && q.width > 0; });
    for (const y of [r.bottom + 24, r.top - 24]) {
      if (y <= 0 || y >= windowHeight() || !reached(y)) continue;
      for (let i = 1; i < 16; i += 2) {
        const at = root.elementFromPoint(r.left + (r.width * i) / 16, y);
        if (!at || !el.contains(at)) continue;
        let out = at, apart = false;
        for (let p = at; p && p !== el; p = p.parentElement) {
          const q = p.getBoundingClientRect();
          if (q.top <= y && q.bottom >= y) out = p;
          apart = apart || /absolute|fixed/.test(getComputedStyle(p).position);
        }
        if (apart) return out;
      }
    }
    return null;
  };
  const hung = new WeakSet();  // rows and groups that had something hanging out of them already as they were put in place
  const opened = (el, r) => (hung.has(el) ? null : hanging(el, r));
  let scanY = 0;            // scrollY at the last look, which covered a few screens around it
  let scanTops = new WeakMap();  // the same for a box that scrolls a page of its own (see isPage): its scrollTop
  let aheadY = 0;           // scrollY as lines were last fitted up to a few screens on, at a look or as it went (see fitAhead)
  let aheadTops = new WeakMap();  // the same for a box that scrolls a page of its own
  let holdTops = new WeakMap();   // and its scrollTop as the boxes around were last held (see holdSoon)

  // A link inside running text moves with its sentence.
  function inText(el) {
    if (el.localName !== "a") return false;
    const p = el.parentElement;
    if (!p || getComputedStyle(el).display !== "inline") return false;
    for (const n of p.childNodes) if (n !== el && n.nodeType === 3 && /[^\s·|,/\-–—•]{2,}/.test(n.data)) return true;
    return false;
  }

  // The box something slides sideways in (a carousel, scrolled natively or by the page's script). The reader swipes
  // things out from under the strip, so only its far end needs room, and what is in it keeps its place: a carousel the
  // page's script slides may copy its slides to loop round, styles and all, which would leave copies moved for good.
  // A box that only cuts off the end of its row (a menu a little too wide) is no carousel: one the page's script slides
  // has its slides moved (translated, or the box scrolled), or holds a good part of a screen more than it shows.
  // Its frame may cut nothing off either, the row running on past the edge of the screen, where the window cuts it: DC's
  // page to write a post on lays its subjects out so (Swiper), and the row, taken for one that wants more lines, stood
  // on three, all below it pushed down (his recording, 12-27: "글쓰기도.. 이것도 해결해라").
  function carouselOf(el) {
    const c = slidesOf(el);
    if (c && !waitedOn.has(c) && !/auto|scroll/.test(getComputedStyle(c).overflowX) && rowIn(c)) waitOn(c);  // (one its script slides: see swipe)
    return c;
  }
  // Whether what runs past the sides of a box is a box or a picture, not words held to one line: a title cut off with
  // "…" reads as wide as any row, and no finger is to wait there.
  const noRow = new WeakMap();  // such a box -> how wide what it holds was then
  function rowIn(box) {
    if (noRow.get(box) === box.scrollWidth) return false;
    const b = box.getBoundingClientRect(), all = [...box.children];
    for (let i = 0; i < all.length; i++) {
      if (i >= 60) return true;
      const e = all[i], r = e.getBoundingClientRect();
      if (r.width >= 1 && (r.right > b.right + 1 || r.left < b.left - 1) && (/^(img|video|canvas|iframe)$/.test(e.localName) || !/^(inline|contents)$/.test(getComputedStyle(e).display))) return true;
      all.push(...e.children);
    }
    noRow.set(box, box.scrollWidth);
    return false;
  }
  function slidesOf(el) {
    for (let e = up(el); e && e !== document.body; e = up(e)) {
      if (e.scrollWidth <= e.clientWidth + 1) continue;
      const cs = getComputedStyle(e);
      if (/auto|scroll/.test(cs.overflowX)) return e;
      if (cs.overflowX === "visible" && slidByScript(e, cs)) return up(e) === document.body ? e : up(e);
      // (Not a whole page's wrapper: one taller than most of a screen, measured the same way the phone is held.)
      if (!/hidden|clip/.test(cs.overflowX) || e.getBoundingClientRect().height >= Math.max(innerWidth, windowHeight()) * 0.8) continue;
      if (e.scrollLeft > 0 || e.scrollWidth > e.clientWidth * 1.5) return e;
      for (let s = el; s && s !== e; s = up(s)) {
        const ss = getComputedStyle(s);
        if (ss.transform !== "none" || ss.translate !== "none") return e;
      }
    }
    return null;
  }

  // A row that runs past the edge of the screen, laid on one line, that a script slides: it says so by where it has
  // moved it, by how it means to, or by leaving a finger's drag across to itself.
  const slidByScript = (e, cs) => laysOneLine(cs) && e.getBoundingClientRect().left + e.scrollWidth > clearBand().max + 1 &&
    (cs.transform !== "none" || cs.translate !== "none" || /transform|translate|scroll-position/.test(cs.willChange) || /transform|translate/.test(cs.transitionProperty) || /pan-y/.test(cs.touchAction));

  // A box the browser scrolls sideways holding one row of controls that the widened page just fits, its far end under
  // the strip: nothing lies past that end yet, but room there (see the end of scanMovers) makes it scroll, and the
  // reader swipes its last ones out as in any carousel. Google's filter tabs can fit the whole screen as the script
  // looks (on some searches, or before the rest of the row has come in), and the row got room for good instead: its
  // tabs run onto more lines, Search tools and Feedback stacked in a column of their own beside them, and kept so once
  // the rest came in and the row scrolled after all (GitHub issue #4, 11-27). Only a row: a box on the way from the
  // control laying what it holds on one line (a flex row that doesn't wrap, or words that don't), and the box that
  // scrolls no taller than about two of its controls. A table in a box that scrolls sideways is laid out anew instead
  // (see scanMovers), and a block of words or code keeps its lines.
  const laysOneLine = (cs) => (/flex/.test(cs.display) && cs.flexWrap === "nowrap" && !/column/.test(cs.flexDirection)) || /^(nowrap|pre)$/.test(cs.whiteSpace);
  function rowScroller(el, lo, hi) {
    const tall = Math.max(2 * el.getBoundingClientRect().height, 2 * pt(TAP));
    let line = false;
    for (let e = up(el); e && e !== document.body; e = up(e)) {
      const cs = getComputedStyle(e);
      if (!/auto|scroll/.test(cs.overflowX)) { line = line || laysOneLine(cs); continue; }
      const b = e.getBoundingClientRect();
      return (line || laysOneLine(cs)) && b.height <= tall && (b.right > hi + 0.5 || b.left < lo - 0.5) ? e : null;
    }
    return null;
  }

  // The box the browser scrolls sideways that a carousel's own arrow is laid over or beside, the arrow sitting in the
  // carousel's frame rather than in the box: a swipe brings every slide out from under the strip, so the arrow may
  // stay there.
  function scrollerBeside(el) {
    const r = el.getBoundingClientRect(), y = (r.top + r.bottom) / 2;
    const near = (q, n) => q.top <= y && (q.bottom >= y || bottomOf(n, q) >= y) && q.left <= r.right + 1 && q.right >= r.left - 1;
    for (let e = el.parentElement, i = 0; e && e !== document.body && i < 4; e = e.parentElement, i++) {
      const walk = document.createTreeWalker(e, NodeFilter.SHOW_ELEMENT, {
        acceptNode(n) {
          if (n === el) return NodeFilter.FILTER_REJECT;
          const q = n.getBoundingClientRect();
          if (!near(q, n)) return NodeFilter.FILTER_REJECT;
          // (A row of slides, not a whole page's wrapper.)
          return n.clientWidth >= 3 * r.width && n.scrollWidth > n.clientWidth + 1 && q.height < 1.5 * q.width &&
            /auto|scroll/.test(getComputedStyle(n).overflowX) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
        },
      });
      const s = walk.nextNode();
      if (s) return s;
    }
    return null;
  }

  // Whether something rides with a carousel's slides, rather than being one of its own buttons (arrows, dots, pause)
  // that stay put while they slide: in one the browser scrolls everything rides along; in one the page's script
  // slides, what sits in the strip of slides (moved by the script, or far wider than the carousel), or in one of a row
  // of slides (alike in tag and class, and together wider than it; a row of dots is not).
  function inSlides(el, c) {
    if (/auto|scroll/.test(getComputedStyle(c).overflowX)) return true;
    const room = c.clientWidth + 1;
    for (let e = el; e && e !== c; e = e.parentElement) {
      if (e.getBoundingClientRect().width > room * 1.5) return true;
      if (e !== el) {  // its own turn or nudge is how it is drawn
        const cs = getComputedStyle(e);
        if (cs.transform !== "none" || cs.translate !== "none") return true;
      }
      const alike = e.parentElement ? [...e.parentElement.children].filter((x) => x.localName === e.localName && x.className === e.className) : [];
      if (alike.length > 1 && alike.reduce((w, x) => w + x.getBoundingClientRect().width, 0) > room) return true;
    }
    return false;
  }

  // The left and right ends of some text and how many lines it takes, from the boxes of its lines. Inside a block that
  // clips its text (a title cut short with an ellipsis), only the part the block shows counts.
  function textBox(nodes, block) {
    const range = document.createRange();
    const boxes = [];
    for (const n of nodes) {
      if (!n.isConnected) continue;
      range.selectNodeContents(n);
      for (const q of range.getClientRects()) if (q.width >= 0.5 && q.height >= 0.5) boxes.push(q);
    }
    if (!boxes.length) return null;
    boxes.sort((a, b) => a.top - b.top);
    let lines = 1, bottom = boxes[0].bottom, left = Infinity, right = -Infinity;  // a box starting below the line so far starts a new line
    for (const q of boxes) {
      if (q.top >= bottom - 2) { lines++; bottom = q.bottom; } else bottom = Math.max(bottom, q.bottom);
      left = Math.min(left, q.left);
      right = Math.max(right, q.right);
    }
    const top = boxes[0].top;
    const cs = block && getComputedStyle(block);
    if (cs && cs.overflowX !== "visible") {
      const b = block.getBoundingClientRect();
      left = Math.max(left, b.left + (parseFloat(cs.borderLeftWidth) || 0) + (parseFloat(cs.paddingLeft) || 0));
      right = Math.min(right, b.right - (parseFloat(cs.borderRightWidth) || 0) - (parseFloat(cs.paddingRight) || 0));
    }
    return { left, right, lines, top, bottom };
  }

  // A box rolled up to no height (the answer to a question, until that is tapped) holds its words all the same, in the
  // lines they will show in. They have their room there ahead: a page's script tells by how tall they are how far it is
  // to open. Given it once open, they wrapped anew under the reader's eyes, 0.4 seconds later, and the last of them were
  // cut off, or none was given, for the lines it would have taken more (12-27, the questions on Raycast's page of prices).
  // (Or starting to open: its script may have given it a pixel or two in the frame it shows in.)
  const rolledUp = (e) => e.clientHeight < 7 && e.offsetWidth >= 100 && e.scrollHeight >= 6 && getComputedStyle(e).overflowY !== "visible";

  // Text held to a few lines (clamped, or cut off below by its own box): its width changes which of its words show,
  // not its height.
  function heldText(block) {
    const cs = getComputedStyle(block), clamp = cs.webkitLineClamp || cs.getPropertyValue("-webkit-line-clamp");
    return (!!clamp && clamp !== "none") || (/hidden|clip/.test(cs.overflowY) && block.scrollHeight > block.clientHeight + 1 && !rolledUp(block));
  }

  // Words held on one line (a list's title cut short with an ellipsis where its box ends): they can't wrap, or their
  // box is clamped to the one line. Room taken out of the box doesn't bring them onto another line, only cuts more of
  // them off.
  function oneLine(block, nodes) {
    const cs = getComputedStyle(block), clamp = cs.webkitLineClamp || cs.getPropertyValue("-webkit-line-clamp");
    if (clamp === "1") return true;
    return nodes.every((n) => { const s = getComputedStyle(n.parentElement); return /^(nowrap|pre)$/.test(s.whiteSpace) || s.textWrapMode === "nowrap"; });
  }

  // A block of running text, rather than a box that also holds other blocks, which giving it room would squeeze too.
  function textOnly(block) {
    for (const c of block.children) {
      const d = getComputedStyle(c).display;
      if (d === "none" || d === "contents" || d.startsWith("inline") || c.localName === "br") continue;
      if (c.getBoundingClientRect().height > 30) return false;
    }
    return true;
  }

  // A block whose words run on into the strip that holds, besides them, only more blocks of words in the page's flow (a
  // list under a list item, a footnote under its line): room taken out of it narrows those as it does its own lines,
  // and they would need the room as much. Hyundai Card's terms are such list items, and their lines ran on under the
  // strip while the plain ones around them ended before it (his word, 12-08: "이 사이트 문제있는디?"). Not one holding
  // pictures, players, tables, fields or buttons, or boxes laid out side by side or out of the flow: room would squeeze
  // those.
  const LAID = "img, picture, video, iframe, embed, object, canvas, svg, table, input, select, textarea, button";
  const FLOW = /^(block|list-item|flow-root)$/;
  function wordsAround(block, depth = 0) {
    const bs = getComputedStyle(block);
    if (!FLOW.test(bs.display) || (depth > 0 && (bs.float !== "none" || /absolute|fixed/.test(bs.position))) || depth > 3) return false;
    for (const c of block.children) {
      const d = getComputedStyle(c).display;
      if (d === "none" || d === "contents" || d.startsWith("inline") || c.localName === "br") continue;
      if (c.getBoundingClientRect().height > 30 && !wordsAround(c, depth + 1)) return false;
    }
    return depth > 0 || ![...block.querySelectorAll(LAID)].some((m) => m.getBoundingClientRect().height > 30);
  }

  // Finds the block some words are laid out in, for one going through many of them. (Null: straight in <body>.)
  function blockFinder() {
    const display = new Map();
    return (el) => {
      for (let e = el; e && e !== document.body; e = e.parentElement) {
        let d = display.get(e);
        if (d === undefined) display.set(e, (d = getComputedStyle(e).display));
        if (d !== "inline" && d !== "contents") return e;
      }
      return null;
    };
  }

  // Words that can't wrap where their box ends run on past it, under the strip and past the screen's edge. A job's
  // description on Lever, pasted in with each of its 534 spaces a no-break one, ran on in single lines to 1394, in
  // Safari's own layout too, and the whole page slid sideways under a finger (his recording, 12-27: "이 사이트는
  // 왜이럼"); an address does so in a post that says nothing of how to break it. Room can't bring those in, as there is
  // nowhere in them to go on to the next line. So they are let wrap: at those spaces as at any other, and inside what is
  // twenty letters long or more without a space, which is no word to be kept whole. Only where they run out: a line
  // that has room for them keeps a number with its unit, and a French question mark with its word. Not words the page
  // holds on one line, or cuts short with an ellipsis there, or cuts off clear of the strip; nor those on a button, or in
  // what slides sideways: as it still does with them let wrap, or as they do themselves, a line of news that runs by.
  // (-webkit-nbsp-mode is WebKit's own, and so Safari's alone.)
  const LOOSE = [["-webkit-nbsp-mode", "space", /\u00a0/], ["overflow-wrap", "anywhere", /\S{20}/]];
  const stuck = (words) => LOOSE.some(([, , such]) => such.test(words));
  // The words laid out in a block, those in the blocks in it left out (`nodes`), and what they say as its lines run on
  // (`said`): what is in a link or set in bold goes on without a space, and there is one where a line may end though none
  // is written there, at <br> and at a picture or a box laid among them. (iOS makes a link of each telephone number once
  // a page has loaded. Two names with theirs, held together by brackets and commas, were in five pieces by then, none of
  // them twenty letters long, and ran on out of their box under the strip: his screenshot, 12-31.)
  const APART = /^(w?br|img|svg|video|audio|canvas|iframe|object|embed)$/;
  function saidIn(block, all = { said: "", nodes: [] }) {
    for (const n of block.childNodes) {
      if (n.nodeType === Node.TEXT_NODE) { all.said += n.data; if (/\S/.test(n.data)) all.nodes.push(n); }
      if (n.nodeType !== Node.ELEMENT_NODE) continue;
      const { display } = getComputedStyle(n);
      if (display === "contents" || (display === "inline" && !APART.test(n.localName))) saidIn(n, all);
      else if (display !== "none") all.said += " ";
    }
    return all;
  }
  // Lets those of some blocks wrap that end further in for it: what was set, each with what it was set on. (What slides
  // is told once all of them are: three paragraphs in a box that is scrolled sideways had each been held for the two
  // others.) `room`: how much further out a block would end without the room it has from us.
  let loosed = new Set();  // the blocks whose words may end a line anywhere
  function loosen(blocks, room) {
    const done = [...blocks].map((block) => [block, loosenOne(block, room ?? roomAround(block))]).filter(([, props]) => props.length);
    const back = new Set(done.filter(([block]) => carouselOf(block)));
    for (const [block, props] of back) unsetProps(block, props);
    const kept = done.filter((one) => !back.has(one)), split = kept.filter(([, props]) => props.includes("overflow-wrap")).map(([block]) => block);
    for (const block of split) loosed.add(block);
    return [...kept, ...split.flatMap(keepWhole)];
  }
  // A telephone number in one of those goes on to the next line whole: held on one line, so that the bracket after it goes
  // with it. (Right beside another, in a row of cells and in a box with less room than it takes, as a box laid among the
  // words: Safari ends no line between two held on one, a cell is no narrower than what is, and a line may still end in
  // one laid so that has no room for it.)
  const numbersIn = (block) => [...block.querySelectorAll("a[href^='tel:']")].filter((a) => {
    const { display, whiteSpace } = getComputedStyle(a);
    return display === "inline" && whiteSpace !== "nowrap" && /^\S+$/.test(a.textContent);
  });
  const keepWhole = (block) => {
    const numbers = numbersIn(block), { left, right } = numbers.length ? insideOf(block) : {};
    const props = numbers.map((a) => ([a.previousSibling, a.nextSibling].some((n) => n && n.localName === "a") || a.closest("td:not(:only-child)")
      || [...a.getClientRects()].reduce((w, q) => w + q.width, 0) > right - left ? ["display", "inline-block"] : ["white-space", "nowrap"]));
    numbers.forEach((a, i) => setProp(a, ...props[i]));
    return numbers.map((a, i) => [a, [props[i][0]]]);
  };
  function roomAround(e) {
    if (strip.side === "both") return strip.gap;
    for (; e; e = up(e)) if (insets.has(e)) return strip.gap;
    return 0;
  }
  function loosenOne(block, room) {
    if (!stuck(block.textContent)) return [];
    const { said, nodes } = saidIn(block);
    if (!stuck(said)) return [];
    const band = clearBand(), { lo, hi, max } = band, { hidden } = reach(band), own = getComputedStyle(block), roomy = () => block.getBoundingClientRect().width >= 100;
    let t = textBox(nodes);
    const runsOut = () => {
      const b = block.getBoundingClientRect(), n = (p) => parseFloat(own[p]) || 0;
      if (!roomy() || t.right - t.left <= Math.min(b.width - n("borderLeftWidth") - n("borderRightWidth") - n("paddingLeft") - n("paddingRight"), hi - lo) + Math.max(2, n("fontSize") / 2)) return false;
      // (By how far they show, or would without that room, which has brought in the end of what cuts them off.)
      const s = shownAcross(block, t);
      if (own.overflowX !== "visible") { s.left = Math.max(s.left, b.left + n("borderLeftWidth")); s.right = Math.min(s.right, b.right - n("borderRightWidth")); }
      const right = Math.min(t.right, s.right + room);
      return hidden(Math.max(t.left, s.left - (strip.side === "both" ? room : 0)), right) || right > max + 1;
    };
    if (!t || !runsOut() || oneLine(block, nodes) || block.closest(ACTS) || writes(block)) return [];
    const c = carouselOf(block);
    if (own.textOverflow === "ellipsis" && own.overflowX !== "visible" && /^(none)?$/.test(own.webkitLineClamp || "")) return [];
    for (let e = block; c && e && e !== c; e = up(e)) if (Math.abs(overBy(e, getComputedStyle(e), e.offsetWidth)[0]) > 0.5 || e.getAnimations().some((a) => a.playState === "running")) return [];
    const ours = [];
    for (const [p, v, such] of LOOSE) {
      if (p in (fixed.get(block) || {}) || !such.test(said)) continue;
      setProp(block, p, v);
      const now = textBox(nodes);
      // (Nor by a letter or two a line, in a cell the rest of its row leaves no more for.)
      if (!now || now.right - now.left > t.right - t.left - 1 || !roomy()) { unsetProps(block, [p]); continue; }
      ours.push(p);
      t = now;
      if (!runsOut()) break;
    }
    return ours;
  }
  // Those in some boxes that may run on past `end`, by the block they are in. (What holds nothing past there is not gone
  // into: on most pages, nothing at all; nor again what is scrolled sideways, a long table or a file of code, while it is
  // as wide as it was then.)
  let goneThrough = new WeakMap();  // box scrolled sideways -> how wide what it holds was then
  function stuckIn(roots, end) {
    const blockOf = blockFinder(), out = new Set(), walked = new Set(), seen = new Set(), { lo, hi } = clearBand();
    let before = "";  // the letters that go right on into the next words, out of a link or into one (see saidIn)
    const goInto = (e) => {
      if (walked.has(e) || SILENT.test(e.localName) || e.hasAttribute(MARK) || inClosed(e) || writes(e) || (e.hasAttribute("hidden") && foldedAway(e))) return false;
      const w = e.clientWidth, wide = e.scrollWidth;
      if (w || APART.test(e.localName)) before = "";
      if (!w) return e.getClientRects().length > 0 || getComputedStyle(e).display === "contents";
      if (wide <= w + 1) return e.getBoundingClientRect().right > end + 1;
      if (/auto|scroll/.test(getComputedStyle(e).overflowX)) { if (goneThrough.get(e) === wide) return false; if (!moving()) goneThrough.set(e, wide); }
      return true;
    };
    const filter = { acceptNode(n) {
      if (n.nodeType !== Node.ELEMENT_NODE) {
        const words = before + n.data;
        before = /\S*$/.exec(words.slice(-20))[0];
        return stuck(words) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      }
      if (!goInto(n)) return NodeFilter.FILTER_REJECT;
      walked.add(n);
      return NodeFilter.FILTER_SKIP;
    } };
    for (const root of roots) {
      if (walked.has(root)) continue;
      before = "";
      const walk = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, filter);
      while (walk.nextNode()) {
        const block = blockOf(walk.currentNode.parentElement);
        if (!block || seen.has(block)) continue;
        seen.add(block);
        if (block.scrollWidth > block.clientWidth + 1 || block.clientWidth > hi - lo) out.add(block);  // (the rest have theirs inside)
      }
    }
    return out;
  }
  // Lets wrap what runs on past `end` in some boxes, and keeps whole the numbers that have become links since in some let
  // wrap before (`linked`), what shows held where it is (`hold`: see anchorNow). While the page moves, only what starts on
  // the screen or below: that moves nothing but what follows it, and what is above would take scrolling the page to hold
  // it (see fitLines).
  function loosenIn(roots, end, hold = null, linked = []) {
    const on = moving(), free = (block) => !on || block.getBoundingClientRect().top > -1;
    const found = [...stuckIn(roots, end)].filter(free), split = linked.filter((block) => numbersIn(block).length && free(block));
    if (!found.length && !split.length) return;
    const anchor = hold && !on ? hold() : null;
    loosen(found);
    split.forEach(keepWhole);
    keepAnchor(anchor);
  }
  // And past the screen's edge anywhere in the page, before it is told how wide the page is, or in what came into it or
  // shows now (`news`). What showed before stays where it is. (Beside another window, the page is narrower by the middle
  // it is held in, and what a box in it may cut off for that is gone through as well: all of it, each time that is
  // another width, and all that comes.)
  let wideThen = 0;  // how wide the page was once gone through (see checkBars)
  function loosenPage(news = null) {
    const { max } = clearBand(), { body } = document, held = strip.side === "both", past = (e) => e.scrollWidth > e.clientWidth + 1 || e.getBoundingClientRect().right > max + 1;
    // (A piece of a line by the box it is laid in: the letters on either side of it may go right on into its own.)
    const laidIn = (n) => { let e = n.nodeType === Node.ELEMENT_NODE ? n : n.parentElement; while (e && !e.clientWidth && e.getClientRects().length) e = e.parentElement; return e; };
    const roots = news ? news.map(laidIn).filter((e) => e && e.isConnected && (held || past(e))) : [body];
    const all = held && (!!news || goneThrough.get(body) !== body.clientWidth);
    if (!news) goneThrough.set(body, body.clientWidth);
    for (const block of loosed) if (!block.isConnected || !("overflow-wrap" in (fixed.get(block) || {}))) loosed.delete(block);
    const linked = [...loosed].filter((block) => !news || news.some((n) => block.contains(n)));
    loosenIn(roots, all ? -Infinity : max, () => anchorNow(news && ((el) => !news.some((n) => n.contains(el)))), linked);
    if (!news) wideThen = document.documentElement.scrollWidth;
  }

  // Blocks whose text runs into the strip, with the text nodes that flow in them: on one line, or on several. `loosened`
  // lets those wrap that can't, and says whether it did.
  function lineBlocks(hidden, onScreen, loosened) {
    const blockOf = blockFinder();
    const byBlock = new Map(), runOut = new Set(), rects = new Map();
    const rectOf = (e) => { let r = rects.get(e); if (!r) rects.set(e, (r = e.getBoundingClientRect())); return r; };
    const filter = {
      acceptNode(n) {
        if (n.nodeType !== Node.ELEMENT_NODE) return /\S/.test(n.data) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
        if (SILENT.test(n.localName) || reading.has(n) || writes(n)) return NodeFilter.FILTER_REJECT;
        // One that isn't laid out holds no words that show, until it does itself (see showing).
        if (n.firstChild && foldedAway(n, inClosed(n) ? null : rectOf(n))) {
          if (!n.hasAttribute(MARK)) watchFor(n, (box) => !foldedAway(box));
          return NodeFilter.FILTER_REJECT;
        }
        // A box off the screen, or clear of the strip with nothing sticking out of it, holds no words running under
        // the strip: the walk skips what is inside it, which on a long page is most of it.
        const r = rectOf(n);
        if (r.width >= 1 && r.height >= 1 && ((!onScreen(r) && !onScreen({ left: r.left, right: r.right, top: r.top, width: r.width, height: r.height, bottom: bottomOf(n, r) })) ||
          (!hidden(r.left, r.right) && n.scrollWidth <= n.clientWidth + 1))) return NodeFilter.FILTER_REJECT;
        // So does one that cuts off what runs past its sides inside its borders, clear of the strip: the words further
        // along it (a row of cards to swipe, the next ones cut off at its end as at the window's edge in Safari's own
        // layout) show nowhere until swiped in, and room given to them would show then, narrowing their titles.
        if (r.width >= 1 && r.height >= 1 && n.scrollWidth > n.clientWidth + 1) {
          const cs = getComputedStyle(n);
          if (cs.overflowX !== "visible" && !hidden(r.left + (parseFloat(cs.borderLeftWidth) || 0), r.right - (parseFloat(cs.borderRightWidth) || 0))) return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_SKIP;
      },
    };
    // (Words in a box to be read are in their room, but for what goes on past its line, see letOut.)
    const texts = function* () {
      for (const root of [document.body, ...[...reading.values()].flatMap((own) => [...own.apart])]) {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, filter);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) yield n;
      }
    };
    for (const n of texts()) {
      const p = n.parentElement;
      if (!p) continue;
      const pr = rectOf(p), tall = pr.height < 6 && rolledUp(p) ? p.scrollHeight : pr.height;
      if (!onScreen({ left: pr.left, right: pr.right, top: pr.top, bottom: pr.top + tall, width: pr.width, height: tall })) continue;
      const clear = !hidden(pr.left, pr.right);
      if (clear && p.scrollWidth <= p.clientWidth + 1) continue;
      const block = blockOf(p);
      if (!block || insets.has(block)) continue;
      if (clear) { runOut.add(block); continue; }
      if (!byBlock.has(block)) byBlock.set(block, []);
      byBlock.get(block).push(n);
    }
    // (Out of a box that ends before the strip by itself: such words need no room, only to be let wrap.)
    for (const block of runOut) if (!byBlock.has(block)) loosened(block);
    const single = new Map(), multi = new Map(), long = new Map();
    for (const [block, nodes] of byBlock) {
      let b = block.getBoundingClientRect();
      if (b.height < 6 && !rolledUp(block)) continue;  // text kept for screen readers
      let t = textBox(nodes, block);
      if (!t || !hidden(t.left, t.right)) continue;
      if (loosened(block)) { b = block.getBoundingClientRect(); t = textBox(nodes, block); if (!hidden(t.left, t.right)) continue; }
      if (t.lines === 1 && b.height <= 160) { single.set(block, nodes); continue; }
      // Running text is wide and stays inside its block; words stacked in a narrow box or pushed out of it are an
      // icon's label kept for screen readers. Many lines of it around pictures are an article's body, as is a sentence
      // of a couple of lines around one (see short).
      // (The space at the end of a justified line hangs past its end: a paragraph of brunch's stayed under the strip.)
      if (b.width < 100 || t.left < b.left - 2 || t.right > b.right + Math.max(2, (parseFloat(getComputedStyle(block).fontSize) || 0) / 2)) continue;
      if (t.lines === 1) { if (wordsAround(block)) multi.set(block, nodes); continue; }
      if (textOnly(block) || wordsAround(block)) multi.set(block, nodes);
      else if (t.lines >= 4 || short(block, nodes)) long.set(block, nodes);
    }
    return { single, multi, long };
  }

  // Gives a block `px` more padding on the strip's side, out of its own width. Returns what it set and the page's own
  // value, or undoes it and returns null when the block's box moved or grew instead (or changed height, if it may not).
  // With `cut`, a line of words that would wrap onto another line is cut short with an ellipsis instead. Beside another
  // window, the room is on each side the block reaches into a strip, as far as it does, or `px` on the side `on` says.
  const CUT = { "white-space": "nowrap", "overflow-x": "hidden", "overflow-y": "hidden", "text-overflow": "ellipsis" };
  const CUT_WHOLE_OVERFLOW = { "white-space": "nowrap", overflow: "hidden", "text-overflow": "ellipsis" };
  function cutProps(style) {
    // A shorthand with an unresolved substitution (e.g. var(--overflow)) can read back whole while its axes
    // read empty. Keep it whole so both its text and priority are restorable. Otherwise own each axis separately.
    if (style.getPropertyValue("overflow") &&
        (!style.getPropertyValue("overflow-x") || !style.getPropertyValue("overflow-y"))) return CUT_WHOLE_OVERFLOW;
    return CUT;
  }
  function makeRoom(block, px, keepHeight, cut, narrow, tall, on) {
    if (framed(block)) return null;  // (its sides are the frame's, see frame)
    if (narrow) return narrowRoom(block, px, keepHeight, tall, on);
    const b = block.getBoundingClientRect(), cs = getComputedStyle(block), props = {};
    for (const [s, n] of roomSides(b, px, on)) {
      const side = `padding-${s}`;
      props[side] = `${(parseFloat(cs.getPropertyValue(side)) || 0) + n}px`;
      setProp(block, side, props[side], "");
    }
    if (!Object.keys(props).length) return null;
    let a = block.getBoundingClientRect();
    if (Math.abs(a.width - b.width) > 0.5 && getComputedStyle(block).boxSizing !== "border-box") {
      props["box-sizing"] = "border-box";  // sized to its parent: give up the room from inside instead of growing
      setProp(block, "box-sizing", "border-box", "");
      a = block.getBoundingClientRect();
    }
    if (a.width > b.width + 0.5) {  // sized by its contents: held to the width it had, it gives up the room inside
      props["max-width"] = `${b.width}px`;
      setProp(block, "max-width", props["max-width"], "");
      a = block.getBoundingClientRect();
    }
    const same = () => Math.abs(a.left - b.left) < 1 && Math.abs(a.right - b.right) < 1 && (!keepHeight || Math.abs(a.height - b.height) < 1);
    if (!same() && cut && Math.abs(a.left - b.left) < 1 && Math.abs(a.right - b.right) < 1) {
      for (const [p, v] of Object.entries(cutProps(block.style))) { props[p] = v; setProp(block, p, v, ""); }
      a = block.getBoundingClientRect();
    }
    if (same()) return { props };
    unsetProps(block, Object.keys(props));
    return null;
  }

  // A bar whose padding moves nothing has its parts placed against its own edge (a menu's "all" button laid over the
  // end of its tabs): the bar ends before the strip instead, as on a narrower phone, and its color carries on under
  // the strip. Only a bar one line tall (a menu, tabs, a header), so that a banner keeps running under the strip, or,
  // `tall`, words held to a few lines with a "more" laid over their end (or as tall as it says); and only if that
  // changes nothing but its width.
  function narrowRoom(block, px, keepHeight, tall, on) {
    const b = block.getBoundingClientRect(), cs = getComputedStyle(block);
    if (b.height > (tall > 1 ? tall : tall ? 160 : 64) || framed(block)) return null;
    const by = Object.fromEntries(roomSides(b, px, on)), pl = by.left || 0, pr = by.right || 0;
    if (!pl && !pr) return null;
    const extra = besides(cs), field = block.matches(FIELD) || fieldFrames.has(block) || writes(block);
    // One that draws a single color to its end, and no lines, keeps its width and gives up the room inside it, by a
    // clear border: what is placed against its end is placed inside that, and its own color, its corners, its ring and
    // its shadow go on to where the page drew them.
    if (!field && painted(cs.backgroundColor) && cs.backgroundImage === "none" && cs.backgroundClip === "border-box" && !/^table/.test(cs.display) &&
      !hasLines(cs) && !["Left", "Right"].some((s) => cs[`border${s}Style`] !== "none" && parseFloat(cs[`border${s}Width`]) > 0) && !stripesOf(block).length) {
      const props = {};
      for (const s of ["left", "right"]) if (by[s]) Object.assign(props, { [`border-${s}-style`]: "solid", [`border-${s}-width`]: `${by[s]}px`, [`border-${s}-color`]: "transparent" });
      for (const [k, v] of Object.entries(props)) setProp(block, k, v, "");
      const a = block.getBoundingClientRect();
      if (Math.abs(a.left - b.left) < 1 && Math.abs(a.right - b.right) < 1 && (!keepHeight || Math.abs(a.height - b.height) < 1)) return { props };
      unsetProps(block, Object.keys(props));
    }
    // A margin narrows a bar sized by its parent; one given a width of its own is held to a narrower one.
    const kept = () => {
      const a = block.getBoundingClientRect();
      return Math.abs(a.left - (b.left + pl)) < 1 && Math.abs(a.right - (b.right - pr)) < 1 && (!keepHeight || Math.abs(a.height - b.height) < 1);
    };
    let props = null;
    const margins = {};
    if (pl) margins["margin-left"] = `${(parseFloat(cs.marginLeft) || 0) + pl}px`;
    if (pr) margins["margin-right"] = `${(parseFloat(cs.marginRight) || 0) + pr}px`;
    // (Held to a narrower width, a box on the left strip's side keeps to the far edge by an automatic margin; one held
    // in from both sides starts that much further in.)
    const held = { "max-width": `${b.width - pl - pr - extra}px` };
    if (pl) held["margin-left"] = pr ? margins["margin-left"] : "auto";
    // A field is held to its narrower width first: what it sits in may end before the strip too (a search form with its
    // button), and it then fills that, rather than keeping a gap of its own before the button.
    for (const p of field ? [held, margins] : [margins, held]) {
      for (const [k, v] of Object.entries(p)) setProp(block, k, v, "");
      if (kept()) { props = p; break; }
      unsetProps(block, Object.keys(p));
    }
    if (!props) return null;
    const gap = strip.side === "both" ? { left: pl, right: pr } : pl + pr;
    // What is closed at that end comes in whole: a field, a box with a line drawn around it, and one that draws nothing
    // itself but holds such a one, or one with round corners, as large as it. Carried on, its end stood at the strip in
    // front of its own color (PyPI's search box, in a form that ended before the strip; a search box's frame, its button
    // placed against its end). One closed only at the edge of the screen goes on to there, squared off at the strip.
    const cover = !painted(cs.backgroundColor) && coverOf(block), drawn = cover ? getComputedStyle(cover) : cs;
    const shut = ["left", "right"].filter((s) => by[s] && endsAt(drawn, s));
    const line = ["Top", "Right", "Bottom", "Left"].some((k) => lineAt(drawn, k) && drawn[`border${k}Color`] !== drawn.backgroundColor);
    const whole = field || (cover && cover.matches(FIELD)) || ((cover || line) && shut.some((s) => (s === "right" ? b.right < strip.full - 1 : b.left > 1)));
    const under = !whole && underOf(block, gap);
    if (under) {
      const more = { ...(line && !cover && squared(cs, by)), "box-shadow": overShadow(under, cs.boxShadow) };
      for (const [k, v] of Object.entries(more)) setProp(block, k, v, "");
      Object.assign(props, more);
    }
    return { props, gap };
  }

  // The sides a box gives up room on, and how much: `px` on the strip's side; beside another window, `px` on the side
  // `on` says, or else on each side as far as the box reaches into the strip there (see sidesOf).
  function roomSides(b, px, on) {
    if (strip.side !== "both") return [[strip.side, px]];
    if (on) return [[on, px]];
    const s = sidesOf(b);
    return ["left", "right"].filter((k) => s[k] >= 0.5).map((k) => [k, s[k]]);
  }

  // Blocks around something (itself included), innermost first, that could make room for it: no taller than a row,
  // reaching into the strip, with as much of their width clear of it as they would give up.
  function* rowsOf(el, lo, hi, tallest = 160) {
    const right = strip.side === "right", both = strip.side === "both";
    let tries = 0;
    for (let e = el; e && e !== document.body && e !== document.documentElement && tries < 4; e = e.parentElement) {
      const b = e.getBoundingClientRect();
      if (b.height > tallest) return;
      if (b.height < 6 || insets.has(e)) continue;  // a wrapper with no height places its contents by itself
      const into = both ? Math.max(b.right - hi, lo - b.left) : right ? b.right - hi : lo - b.left;
      const room = both ? Math.min(b.right, hi) - Math.max(b.left, lo) : right ? hi - b.left : b.right - lo;
      const { display } = into > 1 && room >= Math.min(strip.gap, into) ? getComputedStyle(e) : { display: "inline" };
      if (display === "inline") continue;
      tries++;
      // (A table's row takes neither padding nor a width: tried on each of the hundred rows of a list on Wikipedia, that
      // held its first look up by a third of a second.)
      if (!/^table-(row|.+-group)$/.test(display)) yield e;
    }
  }

  // The cluster something sits in: the widest box around it that is still narrow (under half the screen), short, and
  // reaching into the strip itself.
  function groupOf(el, lo, hi, full) {
    let group = el;
    for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) {
      const b = e.getBoundingClientRect();
      if (b.width >= full * 0.5 || b.height > 160) break;
      if (strip.side === "both" ? b.right <= hi + 0.5 && b.left >= lo - 0.5 : strip.side === "right" ? b.right <= hi + 0.5 : b.left >= lo - 0.5) break;
      group = e;
    }
    return group;
  }

  function clipOf(el) {
    for (let e = el.parentElement; e && e !== document.body && e !== document.documentElement; e = e.parentElement) {
      if (getComputedStyle(e).overflowX !== "visible") return e.getBoundingClientRect();
    }
    return null;
  }
  // Where the box drawn around something holds it, as a card does: the nearest box around it with lines down its sides
  // or a color of its own, inside its border. (Slid out of its card, the head of GitHub's chart card on the right,
  // title and buttons, went over onto the card on the left, carrying that one's gear along onto its title: 11-03.)
  function cardOf(el) {
    const held = el.getBoundingClientRect();
    const midX = (held.left + held.right) / 2, midY = (held.top + held.bottom) / 2;
    for (let e = el.parentElement; e && e !== document.body && e !== document.documentElement; e = e.parentElement) {
      const cs = getComputedStyle(e);
      const lined = ["Left", "Right"].some((s) => !/^(none|hidden)$/.test(cs[`border${s}Style`]) && parseFloat(cs[`border${s}Width`]) > 0 && painted(cs[`border${s}Color`]));
      if (!lined && !painted(cs.backgroundColor)) continue;
      const b = e.getBoundingClientRect();
      const left = b.left + (parseFloat(cs.borderLeftWidth) || 0), right = b.right - (parseFloat(cs.borderRightWidth) || 0);
      // A painted wrapper with no box, or one the control does not sit in, is not the card drawn around it. (Notion's
      // pause button sat in a theme wrapper whose box was 0 wide, and the slide that would clear the strip was refused.)
      if (right - left < 1 || b.bottom - b.top < 1) continue;
      if (midX < left - 0.5 || midX > right + 0.5 || midY < b.top - 0.5 || midY > b.bottom + 0.5) continue;
      return { left, right };
    }
    return null;
  }

  // Where a box shows across: where it lies, cut off by the boxes around it that clip what they hold sideways, each
  // at the inside of its border. One placed absolutely is cut off only by the box it is placed against and those that
  // one is in, and one placed fixed only by a box that holds it as that one would (a transformed one). What lies past
  // a box keeping the room in the middle that cuts off what it holds there (see cutAtMiddle) doesn't show under the
  // strip: the slides beside the one a carousel shows, and the buttons in them (Inven's search box and its button, on
  // the slide swiped away under the strip, slid out of it onto the slide shown).
  const holdsFixed = (cs) => cs.transform !== "none" || cs.filter !== "none" || cs.perspective !== "none" || /paint|layout|strict|content/.test(cs.contain) ||
    !/^(none)?$/.test(cs.backdropFilter || "none") || /transform|filter|perspective/.test(cs.willChange);
  function shownAcross(el, r = el.getBoundingClientRect()) {
    let { left, right } = r, pos = getComputedStyle(el).position;
    const root = document.documentElement, propagated = getComputedStyle(root).overflowX === "visible";  // (<body>'s clips the screen, see reach)
    for (let e = up(el); e && e !== root && right - left >= 1; e = up(e)) {
      const cs = getComputedStyle(e);
      if (pos === "fixed" ? !holdsFixed(cs) : pos === "absolute" && cs.position === "static" && !holdsFixed(cs)) continue;
      pos = cs.position;
      if (cs.overflowX === "visible" || (e === document.body && propagated)) continue;
      const b = e.getBoundingClientRect();
      left = Math.max(left, b.left + (parseFloat(cs.borderLeftWidth) || 0));
      right = Math.min(right, b.right - (parseFloat(cs.borderRightWidth) || 0));
    }
    return { left, right };
  }

  const before = (a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);

  // The icons a page draws on a control from the control or a box just around it, placed by themselves (an order
  // picker's arrow, drawn by its box's ::after and placed against the far edge of the row the picker ends): room made
  // inside the row moves the control and leaves them where they were, and a box slid over by its translate becomes the
  // one they are placed in, so they jump within it (the arrow onto the picker's words). Each with where it lies from the
  // control, so that a change can be seen to keep it there (see apart): from the control's nearer end each way, as an
  // arrow at the end of a field stays at its end when the field gets narrower. Not a layer the size of the row, nor
  // one kept for screen readers (a pixel or two, or clipped away) or not shown.
  function drawnOn(el) {
    const r = el.getBoundingClientRect(), out = [];
    const add = (box, pe) => {
      const q = placedBox(box, pe);
      if (q && q.width >= 4 && q.height >= 4 && q.width <= 64 && q.height <= 64 && Math.min(q.right, r.right) - Math.max(q.left, r.left) > 0.5 &&
        Math.min(q.bottom, r.bottom) - Math.max(q.top, r.top) > 0.5 && !(box.checkVisibility && !box.checkVisibility({ visibilityProperty: true, opacityProperty: true }))) {
        const end = q.left + q.right > r.left + r.right, low = q.top + q.bottom > r.top + r.bottom;
        out.push({ box, pe, end, low, at: offsetIn(q, r, end, low) });
      }
    };
    for (let a = el, i = 0; a && a !== document.body && i < 4; a = a.parentElement, i++) {
      add(a, "::before");
      add(a, "::after");
      // (Or one of the page's own boxes beside the control in a box around it.)
      if (a !== el && a.children.length <= 12) for (const c of a.children) if (!c.contains(el)) add(c, null);
    }
    return out;
  }
  const offsetIn = (q, r, end, low) => [end ? q.right - r.right : q.left - r.left, low ? q.bottom - r.bottom : q.top - r.top];
  // Whether a change moved a control away from what is drawn on it, or that away from the control.
  const apart = (el, parts) => {
    if (!parts.length) return false;
    const r = el.getBoundingClientRect();
    return parts.some(({ box, pe, end, low, at }) => {
      const q = placedBox(box, pe), now = q && offsetIn(q, r, end, low);
      return !now || Math.abs(now[0] - at[0]) > 1 || Math.abs(now[1] - at[1]) > 1;
    });
  };
  // Where a box placed by itself (absolute), or a box's ::before or ::after, lies, if it draws anything. A pseudo-element
  // has no box to ask: it lies where the page places it from the box it is placed in.
  function placedBox(box, pe) {
    const cs = getComputedStyle(box, pe);
    if (cs.position !== "absolute" || cs.display === "none" || (pe && /^(none|normal)$/.test(cs.content)) || !draws(cs, box, pe)) return null;
    if (cs.visibility === "hidden" || parseFloat(cs.opacity) === 0 || (cs.clip && cs.clip !== "auto") || /inset\(\s*50%/.test(cs.clipPath)) return null;
    if (!pe) return box.getBoundingClientRect();
    const w = parseFloat(cs.width), h = parseFloat(cs.height), cb = placesIn(box);
    if (!(w > 0 && h > 0)) return null;
    const b = cb ? cb.getBoundingClientRect() : new DOMRect(-scrollX, -scrollY, document.documentElement.clientWidth, document.documentElement.clientHeight);
    const bs = cb ? getComputedStyle(cb) : null, side = (k) => (bs ? parseFloat(bs[`border${k}Width`]) || 0 : 0);
    const at = (a, z, from, to, size) => (!isNaN(parseFloat(a)) ? from + parseFloat(a) : !isNaN(parseFloat(z)) ? to - parseFloat(z) - size : NaN);
    let x = at(cs.left, cs.right, b.left + side("Left"), b.right - side("Right"), w), y = at(cs.top, cs.bottom, b.top + side("Top"), b.bottom - side("Bottom"), h);
    if (isNaN(x) || isNaN(y)) return null;
    const m = /^matrix\(1, 0, 0, 1, ([^,]+), ([^)]+)\)$/.exec(cs.transform);  // (moved by its transform, where that only moves it)
    if (m) { x += parseFloat(m[1]) || 0; y += parseFloat(m[2]) || 0; }
    if (cs.translate && cs.translate !== "none") { const [tx, ty] = cs.translate.split(" ").map(parseFloat); x += tx || 0; y += ty || 0; }
    return new DOMRect(x, y, w, h);
  }
  // The box what a box's own ::before and ::after placed by themselves is placed in: the nearest one, from that box
  // itself, that is positioned or holds what is placed in it by a transform, a filter or containment of its own.
  function placesIn(box) {
    for (let e = box; e && e !== document.documentElement; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.position !== "static" || cs.transform !== "none" || cs.perspective !== "none" || cs.filter !== "none" ||
        ["translate", "rotate", "scale", "backdropFilter", "webkitBackdropFilter"].some((k) => cs[k] && cs[k] !== "none") ||
        /layout|paint|strict|content/.test(cs.contain) || /transform|translate|perspective|filter/.test(cs.willChange)) return e;
    }
    return null;
  }
  // Whether a box, or a box's ::before or ::after, draws anything of its own: a picture, a glyph, a color, a border.
  const draws = (cs, box, pe) => cs.backgroundImage !== "none" || painted(cs.backgroundColor) ||
    ["maskImage", "webkitMaskImage"].some((k) => cs[k] && cs[k] !== "none") ||
    ["Top", "Right", "Bottom", "Left"].some((k) => parseFloat(cs[`border${k}Width`]) > 0 && painted(cs[`border${k}Color`])) ||
    (pe ? /url\(|image|^["'].*\S.*["']$/.test(cs.content) : /^(img|svg|canvas|picture|video)$/.test(box.localName) || /\S/.test(box.textContent));

  // What the reader tells apart on screen, as boxes of a kind: lines of words ("text"); pictures (images, drawings,
  // background pictures) and controls that show no words, small ones as icons ("icon") and big ones as pictures
  // ("photo": a photo, or a link laid over a whole card or title to tap anywhere on it). A control that shows words is
  // where its words are, not all of its box, which may span a whole card. Only those level with [top, bottom]; past
  // `cap` nodes it gives up (null) rather than read a whole page. (One with display: contents has no box, and says it
  // does not show, but what it holds does. Taken at its word, all in it went unseen: IKEA's film at the top of its page
  // is in one, and room made around it for its pause button ended it at the strip, the page's color beside it; his
  // screenshot, 12-22.)
  // (Read for a control (`of`) in a layer the page keeps clear for now, all of that layer counts as it will show: the
  // words beside a link on Google's map were laid out before the map faded in, and room for the link broke their line.)
  function marks(scope, top, bottom, of = null, cap = 800) {
    const out = [], seen = new Map(), range = document.createRange(), clear = [];
    const isClear = (e) => getComputedStyle(e).opacity === "0";
    if (of && of.checkVisibility && !of.checkVisibility({ opacityProperty: true })) for (let e = of; e; e = up(e)) if (isClear(e)) clear.push(e);
    const inOther = (el) => { for (let e = el; e; e = up(e)) if (!clear.includes(e) && isClear(e)) return true; return false; };
    const shown = (el) => {
      let v = seen.get(el);
      if (v === undefined) {
        const r = el.getBoundingClientRect();  // text kept for screen readers sits in a box a pixel wide
        v = r.width > 2 && r.height > 2 && !(el.checkVisibility && !el.checkVisibility({ opacityProperty: !clear.length, visibilityProperty: true })) && !(clear.length && inOther(el));
        seen.set(el, v);
      }
      return v;
    };
    // Where the boxes around an element let it show: one that cuts off what overflows it hides what is past its edges
    // (a row kept to one line, the items that don't fit wrapped onto a line below it).
    const cuts = new Map();
    const room = (el) => {
      if (!el || el === document.body || el === document.documentElement) return null;
      if (cuts.has(el)) return cuts.get(el);
      const cs = getComputedStyle(el);
      let r = cs.position === "fixed" ? null : room(el.parentElement);  // (placed on the screen by itself)
      if (cs.display !== "contents" && (cs.overflowX !== "visible" || cs.overflowY !== "visible")) {
        const b = el.getBoundingClientRect();
        r = !r ? b : new DOMRect(Math.max(r.left, b.left), Math.max(r.top, b.top), Math.max(0, Math.min(r.right, b.right) - Math.max(r.left, b.left)),
          Math.max(0, Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top)));
      }
      cuts.set(el, r);
      return r;
    };
    const level = (q, holder) => {
      if (!(q.width > 2 && q.height > 2 && q.bottom > top && q.top < bottom)) return false;
      const r = room(holder);
      return !r || (Math.min(q.right, r.right) - Math.max(q.left, r.left) > 2 && Math.min(q.bottom, r.bottom) - Math.max(q.top, r.top) > 2);
    };
    // The lines a text shows: inside its own box (text kept for screen readers is pushed out of it), and cut where
    // the box cuts it off: at its padding, or where a title ends in an ellipsis, at its content's edge.
    const lines = (t) => {
      if (!/\S/.test(t.data)) return [];
      let p = t.parentElement;
      while (p && getComputedStyle(p).display === "contents") p = p.parentElement;
      if (!p || !shown(p)) return [];
      while (p.parentElement && /^(inline|contents)$/.test(getComputedStyle(p).display)) p = p.parentElement;  // the box its lines run in
      const ps = getComputedStyle(p), cut = ps.overflowX !== "visible", dots = cut && ps.textOverflow === "ellipsis";
      const b = p.getBoundingClientRect(), side = (k) => (parseFloat(ps[`border${k}Width`]) || 0) + (dots ? parseFloat(ps[`padding${k}`]) || 0 : 0);
      const pr = cut ? new DOMRect(b.left + side("Left"), b.top, b.width - side("Left") - side("Right"), b.height) : b;
      range.selectNodeContents(t);
      const out = [];
      for (const q of range.getClientRects()) {
        if (q.width <= 2 || q.height <= 2 || q.right <= pr.left || q.left >= pr.right || q.bottom <= pr.top - 2 || q.top >= pr.bottom + 2) continue;
        out.push(cut ? new DOMRect(Math.max(q.left, pr.left), q.top, Math.min(q.right, pr.right) - Math.max(q.left, pr.left), q.height) : q);
      }
      return out;
    };
    const kind = (q) => (q.width > 64 || q.height > 64 ? "photo" : "icon");
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (node.nodeType !== Node.ELEMENT_NODE) return NodeFilter.FILTER_ACCEPT;
        if (/^(script|style|noscript|template)$/.test(node.localName) || node.ownerSVGElement) return NodeFilter.FILTER_REJECT;
        if (node.checkVisibility && !node.checkVisibility()) return getComputedStyle(node).display === "contents" ? NodeFilter.FILTER_SKIP : NodeFilter.FILTER_REJECT;  // not displayed
        const r = node.getBoundingClientRect();  // a box well above or below holds nothing level with it
        return r.height >= 1 && ((r.bottom < top - 200 && bottomOf(node, r) < top - 200) || r.top > bottom + 200) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
      },
    });
    let n = 0;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (++n > cap) return null;
      if (node.nodeType !== Node.ELEMENT_NODE) {
        for (const q of lines(node)) if (level(q, node.parentElement)) out.push({ q, node, kind: "text" });
        continue;
      }
      const control = node.matches(CONTROL);
      // (A picture drawn through a mask counts as one drawn as a background: a box painting its color through an icon's
      // shape. Naver Cafe's hearts are so drawn, and a column of a comment's buttons slid in over its words, its heart
      // on them, unseen (his screenshot, 12-08: "여기 글자랑 아이콘이 겹치는데").)
      const ns = getComputedStyle(node);
      const picture = /^(img|svg|video|canvas|iframe|embed|object)$/.test(node.localName) || /url\(/.test(ns.backgroundImage) ||
        (["maskImage", "webkitMaskImage"].some((k) => /url\(/.test(ns[k] || "")) && (painted(ns.backgroundColor) || ns.backgroundImage !== "none"));
      // A component that draws its insides where they can't be read: all of its box counts, as words if it is big.
      const sealed = !!node.shadowRoot || (node.localName.includes("-") && !node.firstElementChild && !/\S/.test(node.textContent));
      if (sealed && !control) {
        const q = node.getBoundingClientRect();
        if (level(q, node.parentElement) && shown(node)) out.push({ q, node, kind: q.width > 64 || q.height > 64 ? "text" : "icon" });
        continue;
      }
      if (!control && !picture) continue;
      const q = node.getBoundingClientRect();
      // (A picture its page keeps hidden until it has loaded counts as the one it will be: without them Musinsa's banner
      // was ended at the strip for its pager, and stood as wide as the page had it again once its pictures had come.)
      const toCome = node.localName === "img" && !node.complete;
      if (!level(q, node.parentElement) || !(shown(node) || (toCome && shown(node.parentElement)))) continue;
      // Where it is pressed, too: two of these on top of each other take each other's taps.
      if (control) out.push({ q, node, kind: "tap" });
      if (control) {
        const words = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
        let shows = false;
        for (let t = words.nextNode(); t && !shows; t = words.nextNode()) shows = lines(t).length > 0;
        if (shows) continue;
      }
      out.push({ q, node, kind: kind(q), picture });
    }
    return out;
  }

  // Whether a box lays its lines out centered in it: its words, or the boxes of a flex row.
  const centers = (cs) => (/flex/.test(cs.display) && !/column/.test(cs.flexDirection) ? /center|space-around|space-evenly/.test(cs.justifyContent) : /^(center|-webkit-center)$/.test(cs.textAlign));

  // Two of them on top of each other: across more than a sliver, and level by a good part of a line.
  const covers = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 &&
    Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > Math.min(a.height, b.height) * 0.4;

  // Two places to press on top of each other so much that one takes a good part of the other's taps (a tile slid
  // half over the next), or at all when they are of a size (a pause button on the page count beside it): not a small
  // button on a picture or card that is pressed everywhere else.
  const crowds = (a, b) => {
    const w = Math.min(a.right, b.right) - Math.max(a.left, b.left), h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    const big = Math.max(a.width * a.height, b.width * b.height), small = Math.min(a.width * a.height, b.width * b.height);
    return w > 2 && h > 2 && (w * h > 0.25 * big || big < 4 * small);
  };

  // The pairs of them that sit on top of each other (a control and its own words aside, and an icon on a picture):
  // any two, or one inside `part` and one outside it. A change may keep the pairs there were, not make new ones.
  // With `whole`, what lies on a carousel from outside it is left out: the slides pass under what the page lays over
  // them (a menu's "all" button at the end of its tabs) and are swiped out from under it. A map's tiles, of one size and
  // edge to edge, are one picture in pieces: words laid over one of them may come to lie on the next.
  const ids = new WeakMap();
  let lastId = 0;
  const idOf = (n) => { let i = ids.get(n); if (!i) ids.set(n, (i = ++lastId)); return i; };
  function overlaps(list, part, whole) {
    const out = new Set(), cars = new Map(), ctl = new Map();
    const pressed = (t) => {
      let c = ctl.get(t);
      if (c === undefined) ctl.set(t, (c = !!(t.parentElement && t.parentElement.closest(CONTROL))));
      return c;
    };
    const carOf = (n) => {
      const el = n.nodeType === Node.ELEMENT_NODE ? n : n.parentElement;
      let c = cars.get(el);
      if (c === undefined) cars.set(el, (c = el ? carouselOf(el) : null));
      return c;
    };
    const firsts = new Map();  // a picture -> the first piece, to the left and up, of the one it is a piece of
    const same = (a, b) => Math.abs(a - b) < 0.6;
    // Equal-size adjacent pieces may share one name and one control (or neither), as on a map card. A different
    // name or action is a different picture even when it touches the first: its overlap must be checked separately.
    const told = new Map();
    const toldBy = (m) => {
      if (!told.has(m.node)) told.set(m.node, [m.node.closest("a[href],button,[role=link],[role=button]"),
        ...["alt", "aria-label", "aria-labelledby", "title"].map((name) => (m.node.getAttribute(name) || "").trim())]);
      return told.get(m.node);
    };
    const pieceOf = (m) => {
      if (!m.picture || m.kind !== "photo") return m.node;
      if (!firsts.has(m)) {
        const own = toldBy(m);
        const alike = list.filter((o) => o.picture && o.kind === "photo" && same(o.q.width, m.q.width) &&
          same(o.q.height, m.q.height) && toldBy(o).every((v, i) => v === own[i]));
        let at = m;
        for (let next = m; next; next = alike.find((o) => (same(o.q.right, at.q.left) && same(o.q.top, at.q.top)) || (same(o.q.bottom, at.q.top) && same(o.q.left, at.q.left)))) at = next;
        firsts.set(m, at.node);
      }
      return firsts.get(m);
    };
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j];
        if (a.node.contains(b.node) || b.node.contains(a.node) || (part && part.contains(a.node) === part.contains(b.node))) continue;
        if ((a.kind === "tap") !== (b.kind === "tap")) {
          // Where one is pressed counts against the words of another one, which it would take the taps of.
          const w = a.kind === "tap" ? b : a;
          if (w.kind !== "text" || !pressed(w.node)) continue;
        } else if (a.kind === "tap" && !crowds(a.q, b.q)) continue;
        if ((a.kind === "photo" && b.kind !== "text") || (b.kind === "photo" && a.kind !== "text")) continue;  // icons may sit on pictures, words not
        if (!covers(a.q, b.q) || (whole && carOf(a.node) !== carOf(b.node))) continue;
        const ia = idOf(pieceOf(a)), ib = idOf(pieceOf(b));
        out.add(Math.min(ia, ib) + ":" + Math.max(ia, ib));
      }
    }
    return out;
  }
  const worse = (before, after) => [...after].some((k) => !before.has(k));

  // Words that sat on one line and now break onto more: a label squeezed down to a letter a line. Making room may carry
  // whole parts of a row onto another line, never split one. Words read from line to line wrap as such words do (see
  // fitLines): a line of a box that held its words on more lines already (a comment's lines, each ended by a <br>), or
  // one as long as a line is read. (Naver Cafe's best comments kept their buttons under the strip: their words ended
  // just short of it, and each of their lines wrapping counted as a label broken up.)
  function lineCounts(list) {
    const rects = new Map();
    for (const m of list) if (m.kind === "text") { if (!rects.has(m.node)) rects.set(m.node, []); rects.get(m.node).push(m.q); }
    const out = new Map();
    for (const [node, qs] of rects) {
      qs.sort((a, b) => a.top - b.top);
      let n = 0, last = -Infinity;
      for (const q of qs) if (q.top > last + q.height / 2) { n++; last = q.top; }
      out.set(node, n);
    }
    return out;
  }
  const broken = (before, after) => {
    const was = lineCounts(before), runs = new Map();  // the box words run in -> the lines its words lay on, and how far they reached
    const runIn = (t) => { let p = t.parentElement; while (p && p.parentElement && /^(inline|contents)$/.test(getComputedStyle(p).display)) p = p.parentElement; return p; };
    for (const m of before) {
      if (m.kind !== "text") continue;
      const b = runIn(m.node);
      if (!runs.has(b)) runs.set(b, []);
      runs.get(b).push(m.q);
    }
    const band = strip.full - (strip.side === "both" ? 2 : 1) * strip.gap;
    const read = new Set([...runs].filter(([, qs]) => {
      qs.sort((a, b) => a.top - b.top);
      let lines = 0, last = -Infinity;
      for (const q of qs) if (q.top > last + q.height / 2) { lines++; last = q.top; }
      return lines > 1 || Math.max(...qs.map((q) => q.right)) - Math.min(...qs.map((q) => q.left)) >= Math.min(160, band / 2);
    }).map(([b]) => b));
    return [...lineCounts(after)].some(([node, n]) => n > 1 && was.get(node) === 1 && !read.has(runIn(node)));
  };
  // Photos that came out narrower or moved sideways. Making room for a control keeps every photo its size and its
  // place: a photo with a button on its corner keeps its width, and the button moves over it instead. Apple's tiles lay
  // their picture behind their words where the tile centers what it holds, so room in the tile for the pause button on
  // its corner slid the picture three quarters of the strip's width toward the screen's other edge, past it, and the
  // words with it (his screenshot, 12-09: "얘 왜 전체가 다 옮겨졌냐? 아이콘만이 아니라?"). Pictures a third of the page wide or
  // less may give a little (a menu's grid of tiles brought inside).
  const shrunk = (before, after) => {
    const was = new Map(), big = third();
    for (const m of before) if (m.picture && m.q.width > big) was.set(m.node, m.q);
    return after.some((m) => { const q = was.get(m.node); return !!q && (m.q.width < q.width - 1 || Math.abs(m.q.left - q.left) > 1); });
  };
  // Something not seen in the row at all any more, that no swipe brings back: a row of the page's own that keeps to one
  // line hides what no longer fits on it (a greeting and an account button wrapping onto a line their box cuts off).
  const gone = (before, after) => {
    const have = new Set(after.map((m) => m.node));
    return before.some((m) => !have.has(m.node) && !carouselOf(m.node.nodeType === 1 ? m.node : m.node.parentElement));
  };
  // Whether room in a row did nothing but bring in controls laid over it (`of`: those under the strip): nothing else to
  // see in it went anywhere. That is not worth the row's width, for what the page puts into the row later has less of it:
  // the controls slide over on their own. Google's results show places on a map with a button on its corner, and the
  // button comes first: with room in the box around it, the map that came after was made for what was left, ending a
  // strip's width before its card did, the card's dark ground beside it (his recording, 12-27: "야 얘 구글지도는 왜").
  const onlyLaidOver = (row, before, after, of) => {
    const placesOf = (list) => {
      const out = new Map();
      for (const { node, kind, q } of list) { const k = kind + idOf(node); if (!out.has(k)) out.set(k, { node, at: [] }); out.get(k).at.push(q.left, q.right, q.top, q.bottom); }
      return out;
    };
    const laidOver = (node) => {
      for (let e = of.find((c) => c.contains(node)); e && e !== row && row.contains(e); e = e.parentElement) if (getComputedStyle(e).position === "absolute") return true;
      return false;
    };
    const was = placesOf(before), now = placesOf(after);
    let moved = false;
    for (const [k, { node, at }] of was) {
      const q = now.get(k);
      if (q && q.at.length === at.length && q.at.every((v, i) => Math.abs(v - at[i]) < 0.5)) continue;
      if (!q || !laidOver(node)) return false;
      moved = true;
    }
    return moved && now.size === was.size;
  };
  // tests: the pairs a change would add, by name
  const newPairs = (seen, now, part, whole) => {
    const names = new Map();
    for (const m of [...seen, ...now]) names.set(String(idOf(m.node)), m.kind + ":" + (m.node.nodeType === 3 ? m.node.data.trim().slice(0, 16) : m.node.localName + "." + String(m.node.className).slice(0, 16)));
    const before = overlaps(seen, part, whole);
    return [...overlaps(now, part, whole)].filter((k) => !before.has(k)).map((k) => k.split(":").map((i) => names.get(i)).join(" / "));
  };

  // Something on screen to hold in place while text above it re-wraps. At the top of the page there is none: the page
  // stays at its top, where the reader starts (words fitted before they show would open it scrolled down).
  // Where some of what is on the screen is only now coming in or showing, something `drawn` before: the reader has seen
  // that where it is. (Something that starts on the screen, or a paragraph or a picture that runs on into it: not a box
  // around such as those, met in a gap between two of them, which starts further up and stays where it is as what is in
  // it above the screen grows. namu.wiki's whole article, met so, let the page move by 225 as its tables came in.)
  function anchorNow(drawn = null) {
    if (scrollY < 1) return null;
    let around = null;
    for (const at of [1 / 3, 1 / 6, 1 / 12, 2 / 3]) {
      const el = document.elementFromPoint(innerWidth / 2, windowHeight() * at);
      if (!el || el === document.documentElement || el === document.body || (drawn && !drawn(el))) continue;
      const a = { el, top: el.getBoundingClientRect().top };
      if ((a.top >= 0 || !el.childElementCount || [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && /\S/.test(n.data))) && withPage(el)) return a;
      around = around || a;
    }
    return around;
  }
  // (To the nearest whole point: WebKit drops what is past one, so that 178.6 grown above, held by 178, left all that
  // shows 0.6 lower. The scroll is ours, not the page's moving: see watch.)
  function keepAnchor(a) {
    if (!a || !a.el.isConnected) return;
    const d = a.el.getBoundingClientRect().top - a.top, y = scrollY;
    if (Math.abs(d) <= 0.5) return;
    scrollTo({ left: wide ? scrollX : pinX(), top: Math.round(y + d), behavior: "instant" });
    seenY += scrollY - y;
  }

  // How a look measures things against the strip.
  function reach({ lo, hi, min, max }, span = [-3 * windowHeight(), 6 * windowHeight()]) {
    const right = strip.side === "right", both = strip.side === "both";
    // A few screens around this one, more of them ahead, so things are in place before they scroll into view (or the
    // `span` of them a page on its way down fits as it goes, see fitAhead).
    const near = (r) => r.bottom > span[0] && r.top < span[1];
    const onScreen = (r) => r.width >= 1 && r.height >= 1 && r.right > min && r.left < max && near(r);
    const hidden = (l, r) => (both ? r > hi + 1 || l < lo - 1 : right ? r > hi + 1 : l < lo - 1);
    // How far a box gives way to clear the strip: what it keeps from the screen's edge (up to 16px) it keeps from the
    // strip, rather than ending against it. (Beside another window, on the side it reaches further past: the room
    // itself goes on each side it reaches past, see roomSides.)
    const need = (b) => {
      if (!both) return Math.min(strip.gap, right ? b.right - hi + margin(b) : lo - b.left + margin(b));
      const s = sidesOf(b, { lo, hi, min, max });
      return Math.max(s.left, s.right);
    };
    // Whether something reaches past the strip on the right rather than the left (both ways beside another window).
    const toRight = (r) => (both ? r.right - hi >= lo - r.left : right);
    // A place to press that shows too little of itself beside the strip to be pressed (see stuckControl).
    const covered = (r) => Math.min(r.right, hi) - Math.max(r.left, lo) < Math.min(pt(TAP), r.width * 0.7) - 0.5;
    return { right, both, toRight, onScreen, hidden, need, covered, near };
  }

  // ---------- the box a page is read in ----------

  // A page there to be read (an article, a wiki's, an answer, a handbook's) holds what is read in one box: paragraphs,
  // and between them notices, tables, pictures, code, a card of links, all ending where the box's inside does. Given
  // room one by one as a look found each of them under the strip, what no rule had thought of ran on under it beside
  // words that ended before it, and a flick went on past what had been fitted: namu.wiki's notices and tables ended at
  // 370 and the card of links between them at 454, and lines further down came up under the strip and wrapped anew (his
  // screenshots, 12-27: "지멋대로 일관성 없는", "반응이 느릴때가 있는데"). So that box takes the room itself, once, in
  // the frame its words come in: all it holds is laid out as in Safari's own layout, what is still to come and what is
  // unfolded later too, and nothing in it is left to do as the page is scrolled.
  //
  // It is found from its words, on the whole page and not only near the screen (a drama's page on namu.wiki begins with
  // screens of notices, tables and links, two sentences among them): some lines of them one under another, and up from
  // those through the boxes whose insides end at the same line, as long as such words are a third of all that is written
  // there, tables and code aside. Not a card or a post among others like it, nor a list of those: a page of them (a
  // portal's home, a shop's grid, a feed) keeps the whole screen, and what is under the strip there comes in by itself,
  // as before.
  //
  // What goes on past the line in it, as wide as it was: what slides sideways and draws no end of its own, with room
  // past its end to bring that out from under the strip (a wide table on namu.wiki was cut off in the middle of its last
  // column where the words ended: "이부분은 옆에 더 해도될텐데?"); and what went across the whole screen, a picture, or
  // a band of color, the words on it in the room and what slides on it going on with it. What has a frame or a ground of
  // its own that ends before that ends at the line with the rest, and slides inside its frame.
  const FEW = 6;     // lines of words, one under another
  const LONG = 300;  // letters
  const BOXES = /^(div|section|figure|table|ul|ol|pre|nav|article|aside|main|center|dl|form|fieldset|details|.+-.+)$/;
  const SILENT = /^(script|style|noscript|textarea|select|option|title|template|svg|head)$/;
  const ITEM = "article, li, [role=article], [role=listitem]";
  const reading = new Map();         // box -> { px, x: where its inside ended, by: some of the paragraphs it was found by, out: what goes on past its line -> the styles that is made of, apart: what else reaches past it, early: given while the page was still coming }
  const passedOver = new WeakSet();  // boxes whose words the room did not bring in
  let surveyed = { at: "", n: 0, t: 0, ms: 0 };  // the page's address and style sheets and how many elements it had when it was last gone through for them, when that was and how long it took
  let unsurveyed = true;             // whether words have come in since
  // (Not with DuoWide-WideText on, see fitLines, nor beside another window, where everything ends in the middle, see frame.)
  const reads = () => strip.side === "right" && !wideText() && !(dbg && dbg.reads === false);  // (tests: a page as one without such a box is fitted)
  const insideEnd = (e, cs = getComputedStyle(e)) => e.getBoundingClientRect().right - (parseFloat(cs.borderRightWidth) || 0) - (parseFloat(cs.paddingRight) || 0);
  const readIn = (e) => { for (const box of reading.keys()) if (box.contains(e)) return box; return null; };
  const roomOf = (e) => { const box = readIn(e); return box ? reading.get(box).px : 0; };
  const roomIn = (x, { hi, max }) => Math.min(strip.gap, x - hi + Math.max(0, Math.min(16, max - x)));

  // Whether the page's style sheets are still on their way: until they are in, WebKit draws nothing of it, and answers a
  // script with a page laid out without them (Korean Wikipedia's, its words then ending as far in as <body>'s own margin).
  // For two seconds at most: a sheet asked for later may never come.
  let stylesSince = 0;
  function unstyled() {
    const late = document.readyState !== "complete" && [...document.querySelectorAll('link[rel~="stylesheet" i][href]')].some((l) => !l.sheet && !l.disabled && (!l.media || matchMedia(l.media).matches));
    if (!late) { stylesSince = 0; return false; }
    if (!stylesSince) stylesSince = performance.now();
    return performance.now() - stylesSince < 2000;
  }

  // The boxes around some words, from the one they are laid in (`first`; their own, `alone`, where they end before that
  // does) up as far as `root`, whose insides end at the same line `x`: not past one that slides sideways, one laid
  // beside another about as wide, a table's, or one placed by itself, nor around one that has its room. One whose inside
  // ends where the screen does is taken by itself: the boxes around it end there too, whatever they hold.
  // And the box in which words go on in other boxes than the one they are in (`from`) that end at that line (`held`:
  // how many of those a box holds), each with sides of its own and none a card: an article put together block by block,
  // or laid out in the middle column of a grid.
  function aligned({ first, x, alone }, root, held) {
    const same = [], { min, max } = clearBand();
    let around = null, last = first, out = false;
    for (let e = first; e && e !== document.documentElement; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.display !== "contents") {
        const end = insideEnd(e, cs) + roomOf(e);
        if (!/^(block|flow-root|list-item|flex|grid)$/.test(cs.display) || (/auto|scroll/.test(cs.overflowX) && e.scrollWidth > e.clientWidth + 1)) break;
        if (e !== first && besideOne(last)) break;
        out = out || Math.abs(end - x) > 1;
        if (out) {
          const r = last.getBoundingClientRect();
          if (end < x || end > x + 48 || (drawsEnd(last) && !(r.left <= min + 1 && r.right >= max - 1))) break;
        }
        if ([...reading].some(([box, own]) => !own.early && box !== e && e.contains(box))) break;
        if (!out) { if (e !== first || !alone) same.push(e); } else if (held(e).n > held(last).n) { around = e; break; }
        if (x > max - 1 || (/^(absolute|fixed|sticky)$/.test(cs.position) && !pages.has(e))) break;
        last = e;
      }
      if (e === root) break;
    }
    return { same, around, from: last };
  }
  const wordless = (e) => {
    const walk = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) if (/\S/.test(walk.currentNode.data) && !SILENT.test(walk.currentNode.parentElement.localName)) return false;
    return true;
  };
  function besideOne(e) {
    const q = e.getBoundingClientRect();
    for (const side of ["previousElementSibling", "nextElementSibling"]) for (let s = e[side], i = 0; s && i < 3; s = s[side], i++) {
      const o = s.getBoundingClientRect();
      if (o.width >= q.width / 2 && !s.hasAttribute(MARK) && (o.right <= q.left + 1 || o.left >= q.right - 1) && Math.min(o.bottom, q.bottom) - Math.max(o.top, q.top) > Math.min(o.height, q.height) / 2) return true;
    }
    return false;
  }

  // Whether three of a box's children are such as asked for. (No further: a feed may hold thousands of posts, and this is
  // asked for many of them.)
  const hasThree = (e, such) => { let n = 0; for (let o = e.firstElementChild; o && n < 3; o = o.nextElementSibling) if (such(o)) n++; return n === 3; };
  // Whether a box is one among others like it, or in one inside `top`: a post in a feed, a comment, a card. (Not an article
  // with others under it: one taller than a screen and a half is read by itself.)
  function oneOfMany(box, top = null) {
    for (let e = box, i = 0; e && e !== top && e !== document.body && i < 6; e = e.parentElement, i++) {
      if (e.getBoundingClientRect().height > windowHeight() * 1.5) return false;
      if (hasThree(e.parentElement, (o) => o.localName === e.localName && o.className === e.className && o.getClientRects().length)) return true;
    }
    return false;
  }

  // What a tap unfolded: gone through by itself from then on, and the page as if it weren't there. By a short answer that
  // was open as a list of links came in at its foot, a page was taken for one of words, and every question on it moved
  // over (12-27).
  const unfoldings = new Set();
  // Goes through the page, or through what has just shown in it (`root`), for boxes to be read: [box, some of its blocks
  // of running words with their text nodes]. What was folded away until now (`byItself`) is so read, whatever it is one
  // of: the answers to a list of questions lie in boxes all alike. One that holds nothing but words is their box: the one
  // it is laid in, and those around that, are the questions', and the page's.
  function survey(root = document.body, byItself = false) {
    const { hi } = clearBand(), blocks = new Map(), folded = new Map(), find = blockFinder(), blockOf = (e) => find(e) || document.body;
    // What is folded away for now is to be read once it is unfolded: a phone gets Wikipedia's articles with all but
    // their first lines folded away. How many letters it holds in paragraphs and items of a few lines, and in all.
    const unfolds = (e, box) => {
      const own = folded.get(box) || { len: 0, run: 0 };
      for (const p of [e, ...e.querySelectorAll("p, li")]) if (p.matches("p, li") && !p.closest("table")) { const n = p.textContent.trim().length; own.len += n; if (n >= 100) own.run += n; }
      folded.set(box, own);
    };
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(e) {
        if (e.nodeType !== Node.ELEMENT_NODE) return /\S/.test(e.data) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
        if (SILENT.test(e.localName) || /^(table|pre)$/.test(e.localName) || (reading.has(e) && !reading.get(e).early) || writes(e)) return NodeFilter.FILTER_REJECT;
        if (inClosed(e)) { unfolds(e, e.parentElement); return NodeFilter.FILTER_REJECT; }
        const w = e.offsetWidth;
        if (w === 0 ? !e.getClientRects().length && getComputedStyle(e).display !== "contents" : e.hasAttribute("hidden") && foldedAway(e)) {
          if (folds(getComputedStyle(e))) unfolds(e, e);
          return NodeFilter.FILTER_REJECT;
        }
        if (unfoldings.has(e)) return NodeFilter.FILTER_REJECT;
        if (w > 100 && e.scrollWidth > e.clientWidth + 1 && e.clientWidth && getComputedStyle(e).overflowX !== "visible" && carouselOf(e.firstElementChild || e) === e) {
          blocks.set(e, { len: e.textContent.replace(/\s+/g, " ").length, nodes: [] });  // (read sideways)
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_SKIP;
      },
    });
    while (walk.nextNode()) {
      const t = walk.currentNode, b = blockOf(t.parentElement);
      if (!blocks.has(b)) blocks.set(b, { len: 0, nodes: [] });
      const own = blocks.get(b);
      own.len += t.data.trim().length;
      own.nodes.push(t);
    }
    for (const [e, { run }] of folded) if (run < LONG) folded.delete(e);
    // (Words read from line to line: a couple of lines at least, most of them no link's; as wide as what they are in, or
    // ending before it, `loose`, as the middle column of a grid does.)
    const seeds = new Map(), loose = new Map(), laidIn = (e) => { do e = e.parentElement; while (e && getComputedStyle(e).display === "contents"); return e; };
    for (const [b, own] of blocks) {
      if (own.len < 30 || b === document.body) continue;
      const r = b.getBoundingClientRect();
      if (r.width < 100 || (r.height < 36 && !(rolledUp(b) && b.scrollHeight >= 36)) || r.right + roomOf(b) <= hi + 1 || !article(b, own.nodes) || !wordsIn(b)) continue;
      const box = textOnly(b) && !(byItself && b === root) ? laidIn(b) : b;
      if (!box) continue;
      const alone = box !== b && Math.abs(r.right + (parseFloat(getComputedStyle(b).marginRight) || 0) - insideEnd(box)) > 1, first = alone ? b : box;
      (alone ? loose : seeds).set(b, { first, x: insideEnd(first) + roomOf(first), alone });
    }
    if (!seeds.size && loose.size < 2) return [];
    // How many letters each box holds, and how many of them in words to be read (a control's aside, and what is as short
    // as a label) that lie some lines of them one under another: a box's own words, or those of the boxes laid in one
    // (the items of a list among the words, however deep, together).
    const stretches = new Map(), stretch = (e, lines) => stretches.set(e, (stretches.get(e) || 0) + lines), plain = new Map();
    const stretchOf = (b) => {
      let e = b;
      for (let l = b.closest("li"); l && getComputedStyle(l).listStyleType !== "none"; l = l.parentElement.closest("li")) e = l;
      while (e.parentElement.childElementCount === 1 && e.parentElement !== document.body) e = e.parentElement;
      return laidIn(e) || document.body;
    };
    for (const [b, { len, nodes }] of blocks) {
      if (b === document.body || !(seeds.has(b) || (len >= 15 && nodes.reduce((k, t) => k + (t.parentElement.closest(PRESSED) ? 0 : t.data.trim().length), 0) >= len / 2))) continue;
      const broad = nodes.reduce((k, t) => k + (t.data.match(/[\u1100-\u11ff\u2e80-\ud7ff\uf900-\ufaff\uff00-\uffef]/g) || []).length, 0), of = stretchOf(b);
      const lines = Math.max(1, Math.round((broad * 0.9 + (len - broad) * 0.5) * (parseFloat(getComputedStyle(b).fontSize) || 16) / Math.max(50, b.clientWidth)));
      stretch(b, lines);
      stretch(of, lines);
      plain.set(b, of);
    }
    const long = (b) => plain.has(b) && (stretches.get(b) >= FEW || stretches.get(plain.get(b)) >= FEW), holds = new Map();
    const count = (e, len, run) => { for (; e; e = e.parentElement) { const sum = holds.get(e); if (sum) { sum.len += len; sum.run += run; } else holds.set(e, { len, run }); } };
    for (const [b, { len }] of blocks) count(b, len, long(b) ? len : 0);
    for (const [e, { len, run }] of folded) count(e, len, run);
    const out = [], ends = new Map([...seeds, ...loose]);
    // How many of the words that end at a line each box holds, and how many letters that is. (Counted once for a line,
    // not for each of the posts of a feed.)
    const lines = new Map(), heldAt = (x) => {
      const line = Math.round(x), none = { n: 0, len: 0 };
      if (!lines.has(line)) {
        const sums = new Map();
        for (const [b, at] of ends) if (Math.abs(at.x - line) <= 1.5) for (let e = b; e; e = e.parentElement) {
          if (!sums.has(e)) sums.set(e, { n: 0, len: 0 });
          sums.get(e).n++;
          sums.get(e).len += blocks.get(b).len;
        }
        lines.set(line, (e) => sums.get(e) || none);
      }
      return lines.get(line);
    };
    const no = new Set(), chosen = (box, by) => {
      const { len, run } = holds.get(box);
      if (no.has(box) || passedOver.has(box) || run < len / (reading.has(box) ? 4 : 3)) return null;
      const many = oneOfMany(box, byItself ? root : null), mine = many ? [] : [...by.keys()].filter((o) => box.contains(o)), posts = !many && postsIn(box, mine, blocks) > run / 2;
      if (dbg && dbg.survey) dbg.survey.push([nameOf(box), "words " + Math.round(run / len * 100) + "% of " + len, mine.length, many ? "MANY" : posts ? "POSTS" : ""]);
      if (many || posts) { no.add(box); return null; }
      return [box, mine.map((o) => [o, blocks.get(o).nodes])];
    };
    const height = (e, r = e.getBoundingClientRect()) => bottomOf(e, r) - r.top;
    // The box around one chosen that lies in from the screen's side, where it holds little else and another right above
    // or below begins and ends where that does: an article's title and its tabs, the rule under them (Korean
    // Wikipedia's ran on under the strip over words that ended before it).
    const withHead = (box) => {
      const p = laidIn(box), r = box.getBoundingClientRect(), { max } = clearBand();
      if (!p || p === document.documentElement || box === root || r.right + roomOf(p) > max - 1 || !/^(block|flow-root)$/.test(getComputedStyle(p).display) || height(box) < height(p) * 0.75) return null;
      for (const o of p.children) if (o !== box && o.offsetHeight >= 20) {
        const q = o.getBoundingClientRect();
        if (Math.abs(q.left - r.left) <= 1 && Math.abs(q.right - r.right) <= 1 && (q.bottom <= r.top + 1 || q.top >= r.bottom - 1)) return chosen(p, ends);
      }
      return null;
    };
    // (Words are gone through with the first of those in the same box, or beside them where they end before it does.)
    const done = new Set(), beside = new Set();
    const isDone = (b) => { for (let e = b; e; e = e.parentElement) if (done.has(e)) return true; return loose.has(b) && beside.has(b.parentElement); };
    for (const b of [...ends.keys()].filter((b) => folded.size || long(b)).sort((a, b) => blocks.get(b).len - blocks.get(a).len)) {
      if (isDone(b)) continue;
      const own = ends.get(b), held = heldAt(own.x), { same, around, from } = aligned(own, root, held);
      // (Where one of those boxes holds most of the words, it is the one to be read, a page's cards and lists around it
      // left as they are; unless it is nearly all there is, with the page's head and foot around it, as on namu.wiki.)
      let found = around && (held(from).len < held(around).len * 0.75 || height(from) > height(around) * 0.75) ? chosen(around, ends) : null;
      const all = found ? around : same[same.length - 1];
      if (all) done.add(all); else if (own.alone) beside.add(b.parentElement);
      for (let i = same.length - 1; !found && i >= 0; i--) found = chosen(same[i], seeds);
      if (!found) continue;
      found = withHead(found[0]) || found;
      done.add(found[0]);
      out.push(found);
    }
    return out;
  }
  // Finds the boxes to be read in the page as it stands and gives them their room, once more of the page has come in than
  // when it was last gone through, or another page in its place; `may` says which may have it now. In a frame in which
  // something came in (`came`), not again until ten times as long has passed as that took. A box given its room while
  // the page was still coming is chosen again, while the page stands `still`: what has come since may lie in it or
  // around it.
  function readAnew(band, may, came, still, goneBy) {
    const n = document.getElementsByTagName("*").length, at = `${address()} ${document.styleSheets.length}`, t = performance.now();
    if (!unsurveyed && at === surveyed.at && n < surveyed.n * 1.25 + 20 && n > surveyed.n * 0.75) return;
    if (goneBy.length || unstyled() || (came && t - surveyed.t < surveyed.ms * 10)) { unsurveyed = true; return; }
    const found = survey();
    for (const n of unfoldings) {
      const box = readIn(n);
      if (!n.isConnected) unfoldings.delete(n);
      else if (inLayout(n) && !(box && !reading.get(box).early) && !found.some(([b]) => b.contains(n))) found.push(...survey(n, true).filter(([b]) => n.contains(b)));
    }
    const chosen = new Set(found.map(([box]) => box)), early = document.readyState !== "complete";
    unsurveyed = false;
    if (still) for (const [box, own] of [...reading]) {
      if (own.early && !chosen.has(box) && box.getClientRects().length) unread(box);
      own.early = own.early && early;
    }
    for (const [box, by] of found) if (!reading.has(box)) { if (may(box)) giveReading(box, by, band); else unsurveyed = true; }
    surveyed = { at, n, t, ms: performance.now() - t };
    if (dbg && dbg.survey) dbg.survey.push("took " + Math.round(surveyed.ms));
  }
  // How many of the letters in a box are its posts' (a list of articles or of comments, as the page marks them up; not
  // the items of a list among the words, each with its bullet or number).
  function postsIn(box, seeds, blocks) {
    let n = 0;
    const some = new Map(), inAll = (tag) => { if (!some.has(tag)) some.set(tag, box.querySelectorAll(tag).length >= 3); return some.get(tag); };
    for (const b of seeds) {
      let item = b.closest(ITEM);
      while (item && item.localName === "li" && getComputedStyle(item).listStyleType !== "none") item = item.parentElement.closest(ITEM);
      if (!item || item === box || !box.contains(item) || item.getBoundingClientRect().height > windowHeight() * 1.5) continue;
      if (hasThree(item.parentElement, (o) => o.localName === item.localName) || (item.localName !== "li" && inAll(item.localName))) n += blocks.get(b).len;
    }
    return n;
  }

  // What in a box had room of its own gives it back: it is in with the box.
  function roomsBack(box) {
    for (const c of [...reading.keys()]) if (c !== box && box.contains(c)) unread(c);
    for (const [e] of blocksIn(box, insets)) {
      if (e === box) continue;
      unsetProps(e, [...(lineRoom.get(e) || []), ...Object.keys(roomed.get(e) || {})]);
      unroom(e);
    }
    movers = movers.filter((m) => { if (!box.contains(m.el)) return true; unsetProps(m.el, Object.keys(m.props)); return false; });
    for (const [c, { props }] of [...ends]) if (box.contains(c)) { unsetProps(c, props); ends.delete(c); }
  }
  function unread(box) {
    unsurveyed = true;
    for (const [e, props] of reading.get(box).out) { unsetProps(e, props); insets.delete(e); }
    reading.delete(box);
    box.removeAttribute(READS);
    unsetProps(box, lineRoom.get(box) || []);
    unroom(box);
  }

  // Gives a box to be read its room: as a clear border, so that what is placed against its side is placed inside that
  // and a style of the page's that comes later finds the box's own padding; or as padding, where it draws lines or a
  // picture there or cuts off what runs past it.
  function giveReading(box, by, band) {
    const cs = getComputedStyle(box), b = box.getBoundingClientRect(), x = insideEnd(box, cs), px = roomIn(x, band);
    if (px < 1) return false;
    const none = (k) => !(parseFloat(cs[`border${k}Width`]) > 0) || /^(none|hidden)$/.test(cs[`border${k}Style`]);
    let room = null;
    if (["Top", "Right", "Bottom"].every(none) && cs.overflowX === "visible" && cs.backgroundImage === "none" && cs.borderImageSource === "none" && cs.backgroundClip === "border-box") {
      const props = { "border-right-style": "solid", "border-right-color": "transparent", "border-right-width": `${px}px` };
      for (const [p, v] of Object.entries(props)) setProp(box, p, v);
      if (cs.boxSizing !== "border-box" && Math.abs(box.getBoundingClientRect().width - b.width) > 0.5) { props["box-sizing"] = "border-box"; setProp(box, "box-sizing", "border-box"); }
      const a = box.getBoundingClientRect();
      if (Math.abs(a.left - b.left) < 1 && Math.abs(a.right - b.right) < 1) room = Object.keys(props);
      else unsetProps(box, Object.keys(props));
    }
    if (!room) { const made = makeRoom(box, px, false); room = made && Object.keys(made.props); }
    if (!room) { passedOver.add(box); return false; }
    by = by.slice(0, 12);
    // (Seen to bring its words in before what they hold gives its own room back: turned down after, the words given theirs
    // one by one would have been left without.)
    const { hidden } = reach(band), under = by.filter(([e, nodes]) => { const t = textBox(nodes, e); return t && hidden(t.left, t.right); });
    if (under.length > by.length / 2) { unsetProps(box, room); passedOver.add(box); return false; }
    if (inVW) box.setAttribute(READS, "");
    roomsBack(box);
    insets.set(box, []);
    lineRoom.set(box, room);
    reading.set(box, { px, x, by: by.map(([e]) => e), out: new Map(), apart: new Set(), early: document.readyState !== "complete" });
    loosenIn([box], -Infinity);  // (words that fitted on their line without the room, which a box in it may cut off now: all of it is gone through, this once)
    letOut(box, band);
    return true;
  }

  // Whether a box draws where it ends: a line down its side, a shadow, or a ground other than the one it lies on.
  function drawsEnd(e, cs = getComputedStyle(e)) {
    if (lineAt(cs, "Right") || cs.boxShadow !== "none" || cs.backgroundImage !== "none") return true;
    if (!painted(cs.backgroundColor)) return false;
    let under = "rgb(255, 255, 255)";
    for (let a = up(e); a; a = up(a)) { const c = getComputedStyle(a).backgroundColor; if (painted(c)) { under = c; break; } }
    return cs.backgroundColor !== under;
  }

  // Lets out what goes on past the line in a box to be read (see above), as it takes its room and as more comes into it
  // or is unfolded there (`roots`). Each keeps its left side and ends where it did without the room, or it stays in.
  function letOut(box, band, roots = null) {
    const own = reading.get(box), { px, out, apart } = own, line = insideEnd(box), plan = [];
    const laidIn = (e) => { let p = e.parentElement; while (p !== box && getComputedStyle(p).display === "contents") p = p.parentElement; return p; };
    // The boxes on the way that cut off what runs past them, outermost first; null where it would not end at the line,
    // or lies in something that draws its own end there (a band of color that went out itself ends at the screen's).
    const cuts = (e) => {
      const cut = [];
      for (let c = e; c !== box;) {
        const cs = getComputedStyle(c), p = laidIn(c), ps = getComputedStyle(p);
        if (/^(absolute|fixed)$/.test(cs.position) || Math.abs(c.getBoundingClientRect().right + (parseFloat(cs.marginRight) || 0) - insideEnd(p, ps)) > 1) return null;
        if (p !== box && !(out.has(p) && insets.has(p)) && drawsEnd(p, ps)) return null;
        if (p !== box && ps.overflowX !== "visible" && !out.has(p)) cut.unshift(p);
        c = p;
      }
      return cut;
    };
    const slides = (e, cs) => {
      if (/auto|scroll/.test(cs.overflowX)) return true;
      if (cs.textOverflow === "ellipsis" || e.getBoundingClientRect().height >= Math.max(innerWidth, windowHeight()) * 0.8) return false;
      return e.scrollLeft > 0 || e.scrollWidth > e.clientWidth * 1.5 || [...e.children].some((k) => { const s = getComputedStyle(k); return s.transform !== "none" || s.translate !== "none"; });
    };
    // What slides sideways in it, however deep.
    const sliding = (e) => {
      if (e.hasAttribute(MARK) || SILENT.test(e.localName) || e.matches(FIELD) || writes(e)) return NodeFilter.FILTER_REJECT;
      if (!BOXES.test(e.localName)) return e.firstElementChild ? NodeFilter.FILTER_SKIP : NodeFilter.FILTER_REJECT;
      if (inClosed(e) || e.hasAttribute("hidden") || !e.clientWidth) {
        if (!foldedAway(e)) return NodeFilter.FILTER_SKIP;
        watchFor(e, (b) => !foldedAway(b));  // (gone through as it shows, see showing)
        return NodeFilter.FILTER_REJECT;
      }
      if (e.scrollWidth <= e.clientWidth + 1 || out.has(e)) return NodeFilter.FILTER_SKIP;
      const cs = getComputedStyle(e);
      if (cs.overflowX === "visible" || !slides(e, cs)) return NodeFilter.FILTER_SKIP;
      const cut = drawsEnd(e, cs) ? null : cuts(e);
      if (cut) plan.push(...cut.map((c) => [c, true]), [e, /auto|scroll/.test(cs.overflowX)]);
      return NodeFilter.FILTER_REJECT;
    };
    const slidingIn = (roots) => {
      for (const root of roots) {
        if (root !== box && sliding(root) === NodeFilter.FILTER_REJECT) continue;
        const walk = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, { acceptNode: sliding });
        while (walk.nextNode());
      }
    };
    // What went across the whole screen, and what else reaches past the line.
    const flush = line > band.hi - 1, across = (r) => r.left <= band.min + 1 && r.right + px >= band.max - 1;
    const past = (e) => {
      const inside = () => { if (!folds(getComputedStyle(e))) for (const k of e.children) past(k); };
      if (e.hasAttribute(MARK) || SILENT.test(e.localName) || inClosed(e)) return;
      if (out.has(e)) { if (insets.has(e)) inside(); return; }  // (a band: more pictures may have come into it since)
      const r = e.getBoundingClientRect(), over = r.right > line + 1;
      if (r.width < 1 && r.height < 1) {
        if (getComputedStyle(e).display === "contents") inside();
        else if (flush && e.matches(PICTURE)) watchFor(e, (p) => p.getBoundingClientRect().width > 1);  // (still to come, see showing)
        return;
      }
      if (!over && !flush) { if (e.clientWidth && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX === "visible") inside(); return; }
      if (!across(r)) { if (over) apart.add(e); return; }
      const cs = getComputedStyle(e), drawn = drawsEnd(e, cs) || lineAt(cs, "Top") || lineAt(cs, "Bottom");
      // (Placed by itself, only a band: the search bar under namu.wiki's header.)
      if (cs.position === "fixed" || (cs.position === "absolute" && !drawn)) return;
      if (cs.position !== "absolute" && (e.matches(`${PICTURE}, ${MEDIA}`) || (pictured(e, r) && wordless(e) && picturesIn(e).some((p) => across(p.getBoundingClientRect()))))) { plan.push([e, false]); return; }
      // (And a band in it, as wide: a gray one with a white one in it, on dcinside's comments. And what would cut a
      // picture in it off.)
      if (drawn || cs.overflowX !== "visible") plan.push([e, true]);
      if (!textOnly(e) || e.querySelector(`${PICTURE}, ${MEDIA}`)) inside();
    };
    // Does what is planned, and gives back the boxes with room at their end that it let out.
    const goOn = () => {
      const were = new Map(), bands = [];
      for (const [e, end] of plan.splice(0)) if (!were.has(e)) {
        const cs = getComputedStyle(e), r = e.getBoundingClientRect(), num = (p) => parseFloat(cs[p]) || 0;
        were.set(e, { r, props: { width: `${r.width + px}px`, "max-width": "none", "margin-right": `${num("marginRight") - px}px`, "box-sizing": "border-box",
          ...(end && { "padding-right": `${num("paddingRight") + px}px` }), ...(end && /auto|scroll/.test(cs.overflowX) && { "scroll-padding-right": `${num("scrollPaddingRight") + px}px` }) }, end });
      }
      for (const [e, { props }] of were) for (const [p, v] of Object.entries(props)) setProp(e, p, v);
      for (const [e, { r, props, end }] of were) {
        const a = e.getBoundingClientRect();
        if (Math.abs(a.left - r.left) >= 1 || Math.abs(a.right - r.right - px) >= 1) { unsetProps(e, Object.keys(props)); continue; }
        out.set(e, Object.keys(props));
        if (end) { insets.set(e, []); bands.push(e); } else apart.add(e);
      }
      return bands;
    };
    slidingIn(roots || [box]);
    if (!roots) { apart.clear(); for (const e of box.children) past(e); }
    else if (flush) for (const root of roots) {
      const at = plan.length, cut = [];
      for (let e = up(root); e && e !== box; e = up(e)) if (!out.has(e) && getComputedStyle(e).overflowX !== "visible") cut.unshift([e, true]);
      past(root);
      if (plan.length > at) plan.splice(at, 0, ...cut);
    }
    // (What slides in a band goes on with it: namu.wiki's article lies on a ground of its own, its tables in that.)
    slidingIn(goOn().filter((e) => !/auto|scroll/.test(getComputedStyle(e).overflowX)));
    goOn();
  }

  // What was pressed last, and whether something that came in just after is its own: put in right below it, or beside it
  // in a box that holds little else (many a page's script puts an answer in only as its question is tapped).
  let lastPressed = null;
  const justPressed = () => !!lastPressed && performance.now() - lastPressed.at < 1500;
  const byPressed = (n) => {
    const { el } = lastPressed, over = n.previousElementSibling;
    if (over && over.contains(el)) return true;
    let e = n.parentElement, letters = 0;
    while (e && !e.contains(el)) e = e.parentElement;
    if (!e || e === document.body) return false;
    const walk = document.createTreeWalker(e, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, (o) => (o === n || SILENT.test(o.localName) ? NodeFilter.FILTER_REJECT : o.nodeType === Node.TEXT_NODE ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP));
    while (letters < LONG && walk.nextNode()) letters += walk.currentNode.data.trim().length;
    return letters < LONG;
  };
  // One more of what stands beside it (the next comments, under a "more"): it lies as they do, and is no answer. (Right
  // below what was pressed, it is one only with others that came with it: a question and its answer may lie in boxes all
  // alike.)
  const oneMore = (n, all) => {
    const over = n.previousElementSibling, asked = justPressed() && !!over && over.contains(lastPressed.el);
    return n.localName !== "p" && [over, n.nextElementSibling].some((o) => o && o.localName === n.localName && o.classList[0] === n.classList[0] && o.getClientRects().length > 0 && (!asked || all.includes(o)));
  };
  // What comes into a box that has its room, or shows there, is in it already: only what goes on past the line is let
  // out. (With none of the words left that the box was found by, it holds another page's by now, and is looked at anew.)
  // Words that come in elsewhere may be some to be read. What shows (`shown`: the answer to a question, a tab's page), or
  // is put in by what was just pressed, is gone through by itself: what lies around it stands where it was as it unfolds,
  // and after. So is what comes in place of a box that had its room (a page its script draws anew over what the server
  // sent, the next article a link in it opens).
  function cameToRead(nodes, band, shown = false) {
    if (!reads()) return;
    if (goneOver().length) { unsurveyed = true; return; }
    const inPlace = !shown && [...reading.keys()].some((box) => !box.isConnected), by = new Map();
    let letters = 0;
    for (const n of nodes) {
      if (!n.isConnected || n.nodeType !== Node.ELEMENT_NODE || n.hasAttribute(MARK)) continue;
      const box = readIn(n);
      if (box && box !== n) { by.set(box, [...(by.get(box) || []), n]); continue; }
      const pressed = justPressed();
      if (SILENT.test(n.localName) || (unsurveyed && !pressed)) continue;
      const len = n.textContent.length, byItself = (shown || (pressed && byPressed(n))) && !oneMore(n, nodes), unfolded = byItself && pressed && len >= 30;
      if (unfolded) unfoldings.add(n);
      if (unsurveyed && !(unfolded && surveyed.n)) continue;
      if (!shown && !unfolded && !inPlace) letters += len;
      else if (len >= LONG) for (const [e, words] of survey(n, byItself)) {
        // (Not one around it, told by these words alone: a shop's whole page, its goods too, came in with one answer
        // unfolded at its foot. That is for all that is written on the page to say. Nor one that has its room already.)
        if (!n.contains(e)) unsurveyed = true;
        else if (!reading.has(e) && wordsIn(e)) giveReading(e, words, band);
      }
    }
    if (letters >= LONG) unsurveyed = true;
    for (const [box, came] of by) {
      if (reading.get(box).by.some((b) => b.isConnected && box.contains(b))) { loosenIn(came, -Infinity); letOut(box, band, came); }
      else unread(box);
    }
  }

  // Boxes given their room before: those no longer there, holding other words by now (a page put in another's place) or
  // ending elsewhere without it (the page's styles come in since) give it back, to be found anew. What came into the
  // rest since is let out too.
  function keepReading(band, goneBy) {
    for (const [box, own] of [...reading]) {
      if (goesAlong(box, goneBy)) continue;
      const holds = box.isConnected && own.by.some((b) => b.isConnected && box.contains(b));
      if (holds && Math.abs(insideEnd(box) + own.px - own.x) < 1 && !overruled(box, lineRoom.get(box))) {
        if (inVW && !box.hasAttribute(READS)) box.setAttribute(READS, "");
        loosenIn([box], band.hi);
        letOut(box, band);
      } else {
        if (dbg && dbg.survey) dbg.survey.push("back " + nameOf(box) + (holds ? " x " + Math.round(own.x) + " now " + Math.round(insideEnd(box) + own.px) + (overruled(box, lineRoom.get(box)) ? " overruled" : "") : " gone"));
        unread(box);
      }
    }
  }

  // Text first: on the left it changes the page's height, so the rest is measured after it. A strip on the left hides
  // where lines begin, and a title stepping in beside lines that stay put would leave a ragged edge: every line there
  // keeps clear of it for good, as does every line beside another window, where an end may lie past the window's edge
  // (WideText or not; the frame keeps most of them in already). So do the words on the right that are read from line
  // to line, which would end their lines under Safari's buttons, all alike: a post's or an article's paragraphs, a
  // comment, a notice of a line or two, a title in a list that wraps (held to a few lines, it shows fewer words). Left
  // as they are: a table's cells, code, a bar of links or buttons (they move by themselves, below), a short label at
  // the end of a row (a nickname, a time), which starts under the strip or is too short to be a line of words, words
  // held on one line, which room would only cut shorter, and a card or an item of a list, whose pictures room would
  // squeeze (an article's words laid out in one box with its pictures come in with them). A box of pictures or a table
  // between paragraphs given room, in their column, comes in with them. With DuoWide-WideText on, the reader would
  // rather have more words on a line: those on the right run on under the strip as pictures do, all but the ones around
  // a link of theirs that it covers, which come in for the link to be pressed.
  // Returns the blocks of words it found, on one line and on several, and how it gives one room. In a pass over part of
  // the page that does not show (see pastShown), only the blocks there, so that nothing that shows changes (see
  // fitAhead). Otherwise what is on the screen stays where it is: `hold` says what of it (null: the page is not scrolled).
  // `came`: in the frame in which something came in (see fitLinesSoon).
  function fitLines(band, usable, pass = null, hold = pass ? null : () => anchorNow(), came = false) {
    const { lo, hi } = band, { right, both, onScreen, hidden, need, covered, near } = reach(band, pass ? pass.words : undefined);
    const wide = right && wideText(), read = !journal && reads();
    let anchor = null;
    if (read && (!pass || came)) {
      const goneBy = goneOver();
      anchor = hold && hold();
      if (!pass) keepReading(band, goneBy);
      readAnew(band, (box) => usable(box) && (!pass || pass.clear(box.getBoundingClientRect())) && !onTheirWay().some((e) => e.contains(box)), came, !pass, goneBy);
    }
    // (Words that can't wrap are let first: laid out in lines, they are given room as any others.)
    const loosened = (block) => {
      if (!stuck(block.textContent) || !usable(block) || (pass && !pass.clear(block.getBoundingClientRect()))) return false;
      if (!anchor && hold) anchor = hold();
      return loosen([block]).length > 0;
    };
    const { single, multi, long } = lineBlocks(hidden, onScreen, loosened);
    let lasting = new Map([...multi, ...single]);
    if (right) {
      const reads = (b, nodes) => {
        if (b.closest("table, pre, [role=table], [role=grid]")) return false;
        // (Words held on one line run on under the strip, where the wider screen is there to show more of them: given
        // room, Clien's list titles ended in "…" well short of their comment counts, which stay under the strip.)
        if (oneLine(b, nodes)) return false;
        const t = textBox(nodes, b);
        if (!t || t.left > hi - pt(TAP) || (t.lines === 1 && t.right - t.left < Math.min(160, (hi - lo) / 2))) return false;
        let own = 0, all = 0;
        for (const n of nodes) {
          const len = n.data.trim().length, c = n.parentElement.closest(CONTROL);
          all += len;
          if (!c || c === b || !b.contains(c)) own += len;
        }
        // (A box that also holds other boxes is read as lines when its own words fill them, as an article's do around
        // its pictures, its players and its tables, which then end where they do: not a card's scattered labels, nor an
        // item of a list, whose picture stays as large as the others'. namu.wiki lays a section's words out in one box
        // with the video among them: left as they were for the video's sake, 30 lines stayed under the strip however
        // long the page stood; his recording, 12-26.)
        if (long.has(b) && (all / t.lines < 20 || (holdsLarge(b) && !article(b, nodes)))) return false;
        // (A bar: two controls or more, holding most of its words, on one line. Links that run on over several lines,
        // as words do (a page's categories or tags), wrap as words do: placed one by one instead, each would land on
        // the next.)
        return own >= all / 2 || b.querySelectorAll(CONTROL).length < 2 || t.lines > 1;
      };
      const linkUnder = (b, nodes) => nodes.some((n) => {
        const c = n.parentElement.closest(CONTROL), r = c && c.getBoundingClientRect();
        return !!c && c !== b && b.contains(c) && onScreen(r) && covered(r);
      });
      lasting = new Map([...multi, ...long, ...single].filter(([b, nodes]) => reads(b, nodes) && (!wide || linkUnder(b, nodes))));
      // (The outer box first: a paragraph inside one that made room is clear of the strip already.)
      const depth = (e) => { let d = 0; for (let p = e.parentElement; p; p = p.parentElement) d++; return d; };
      lasting = new Map([...lasting].sort((a, b) => depth(a[0]) - depth(b[0])));
    }
    // (What is on its way is looked over once it is there.)
    let way = null;
    const there = (parts) => {
      if (!way) way = onTheirWay();
      const stands = !way.some((e) => parts.some((p) => e.contains(p)));
      if (!stands) refixAllSoon();
      return stands;
    };
    const giveRoom = (block, nodes, link) => {
      if (!usable(block) || (pass && !pass.clear(block.getBoundingClientRect())) || !there(nodes)) return;
      const b = block.getBoundingClientRect(), was = textBox(nodes, block), held = heldText(block);
      const px = need(b), shapes = long.has(block) ? shapesOf(picturesIn(block)) : [];
      // Words held to a few lines end before the strip as a narrower box: a page places the "more" laid over their
      // end by the box's width, which room taken inside it would not change (LinkedIn's feed).
      const room = px >= 1 && ((held && makeRoom(block, px, false, false, true, true)) || makeRoom(block, px, false));
      if (!room) return;
      // Held to its width, a label that sizes its box would break up rather than come in; words that can't wrap (held
      // on one line) don't come in at all. On the right, neither do words that would wrap onto a line their box cuts
      // off (a title in a box one line high), unless the room is to bring a link in.
      let now = textBox(nodes, block);
      // (It came in where it ran past: beside another window, on each side it did.)
      const stood = () => was && now && (both ? (was.right > hi + 1 && now.right > was.right - 0.5) || (was.left < lo - 1 && now.left < was.left + 0.5)
        : right ? now.right > was.right - 0.5 : now.left < was.left + 0.5);
      const loose = loosen([block], strip.gap);  // (they fitted in the wider box, on a line that can't wrap)
      if (loose.length) now = textBox(nodes, block);
      const stays = stood();
      if (("max-width" in room.props && single.has(block) && (now || { lines: 1 }).lines > 1) || (right && !link && !held && heldText(block)) || stays || !keepShape(shapes)) {
        for (const [e, props] of [[block, Object.keys(room.props)], ...loose]) unsetProps(e, props);
        return;
      }
      insets.set(block, nodes);
      lineRoom.set(block, Object.keys(room.props));
      roomWide.set(block, block.offsetWidth);
      shade(block, room.props, room.gap);
      // (What it holds may have had room of its own already, from a pass that left the box itself alone as it runs on
      // into what shows: clear of the strip with it, that is given back, or its words would end twice as far in.)
      if (long.has(block)) for (const [i] of blocksIn(block, insets)) {
        const q = i.getBoundingClientRect();
        if (i !== block && lineRoom.has(i) && !hidden(q.left, q.right)) { unsetProps(i, lineRoom.get(i)); unroom(i); }
      }
    };
    // (Not in a pass: below what shows, nothing that shows moves, and the page is not scrolled under a moving finger,
    // which would lose the finger its hold (WebKit clears it with any scroll a script asks for that lands), or a glide,
    // which would lose ground. Above it, the pass holds the page once, at its end, see moveAbove.)
    if (!anchor && lasting.size && hold) anchor = hold();
    for (const [block, nodes] of lasting) giveRoom(block, nodes, wide);
    // Pictures in a column of words end where its words do. Its paragraphs given room, a picture between them ran on
    // under the strip, and the column had two right edges, the picture's frame and caption past the words (namu.wiki's
    // pictures, each in a bordered box with its caption: his screenshot, 11-03, "폭이 다름"). A box of pictures (a caption
    // aside) in the flow beside paragraphs given room, as wide as they are from the same left, takes the same room, as
    // on a narrower phone: its pictures smaller. A picture wider than the words (a banner across the page) runs on under
    // the strip as before, as do pictures beside words that run on with DuoWide-WideText, and a player (see waits).
    // A card's picture over its own title is no picture in a column of words, and it stays as large as the pictures of
    // the cards beside and around it. Naver Sports lays its news out two cards to a row: each card's title given room
    // took its picture with it, only in the card reaching under the strip, a picture 129 wide beside one 213 wide (his
    // recording, 11-03: "오른쪽 사진이 왜저럼"). A list of cards one under another would have had a narrower picture only
    // over the titles that wrap.
    if (!wide) for (const [column, rows] of columnsOf()) {
      for (const box of column.children) {
        if (insets.has(box) || framed(box)) continue;
        const r = box.getBoundingClientRect(), beside = () => rows.some((q) => Math.abs(q.left - r.left) < 1 && Math.abs(q.right - r.right) < 1);
        if (r.width >= 1 && near(r) && hidden(r.left, r.right) && picturesIn(box).some((p) => p.getBoundingClientRect().height < 2) && beside() && !pictured(box, r)) {
          watchFor(box, () => pictured(box, box.getBoundingClientRect()));  // (still to come, see showing)
          continue;
        }
        if (!onScreen(r) || !hidden(r.left, r.right) || (pass && !pass.clear(r))) continue;
        if (!beside() || !pictured(box, r) || !usable(box) || sideBySide(column) || !there(picturesIn(box))) continue;
        if (!anchor && hold) anchor = hold();
        const given = blocksIn(box, insets).filter(([b, nodes]) => nodes.length && lineRoom.has(b)).map(([b]) => b);
        let parts = partsOf(box, given).filter((part) => { const q = part.getBoundingClientRect(); return !insets.has(part) && hidden(q.left, q.right) && !(pass && !pass.clear(q)); });
        const takes = (part, q = part.getBoundingClientRect()) => narrowed(part, q, need(q)), back = (part) => unsetProps(part, ["max-width", "margin-left"]);
        if (!parts.length || !takes(box, r)) continue;
        if (parts[0] !== box) {  // (it can come in: its parts do, or all of it where one of them can't by itself)
          back(box);
          const out = parts.findIndex((part) => !takes(part));
          if (out >= 0) { parts.slice(0, out).forEach(back); if (!takes(box, r)) continue; parts = [box]; }
        }
        for (const part of parts) {
          for (const b of given) if (part.contains(b)) { unsetProps(b, lineRoom.get(b)); unroom(b); }  // (clear of the strip with it: once, not twice)
          insets.set(part, []);
          lineRoom.set(part, ["max-width", "margin-left"]);
        }
      }
    }
    keepAnchor(anchor);
    return { single, multi, giveRoom };
  }

  // Words read from line to line: not a card's title, a link's words or words held to a few lines.
  function paragraph(block, nodes) {
    if (heldText(block)) return false;
    let own = 0, all = 0;
    for (const n of nodes) {
      if (!n.parentElement) continue;  // (written anew since)
      const len = n.data.trim().length;
      all += len;
      if (!n.parentElement.closest(PRESSED)) own += len;
    }
    return own > 0 && own >= all / 2;
  }
  // Whether a box or one around it lies beside another about as wide: a grid's card, one of a few columns. (Not beside
  // what runs down its side, a comment's picture of its writer.)
  function sideBySide(box) {
    for (let p = box, i = 0; p && p !== document.body && i < 5; p = p.parentElement, i++) {
      const q = p.getBoundingClientRect();
      for (const s of [p.previousElementSibling, p.nextElementSibling]) {
        if (!s || s.hasAttribute(MARK)) continue;
        const o = s.getBoundingClientRect();
        if (o.width >= q.width / 2 && (o.right <= q.left + 1 || o.left >= q.right - 1) && Math.min(o.bottom, q.bottom) - Math.max(o.top, q.top) > Math.min(o.height, q.height) / 2) return true;
      }
    }
    return false;
  }
  // Sentences laid out down the page with what they are about among them, in a box that is no button and no card.
  const article = (box, nodes) => FLOW.test(getComputedStyle(box).display) && paragraph(box, nodes) && !box.closest(PRESSED) && !sideBySide(box);
  // One of a line or two, a picture, a player or a table among them on lines of their own (a list of interviews on
  // namu.wiki, each with its video under it): not with fields or buttons, or boxes side by side, which room would squeeze.
  const short = (box, nodes) => article(box, nodes) && !box.querySelector("input, select, textarea, button") && [...box.children].every((c) => {
    const cs = getComputedStyle(c);
    return /^(inline|none|contents)/.test(cs.display) || (cs.float === "none" && (FLOW.test(cs.display) || cs.display === "table")) || c.getBoundingClientRect().height <= 30;
  });
  // The boxes holding paragraphs given room, each with the sides of those it holds (through any boxes around one that
  // hold only it).
  function columnsOf() {
    const out = new Map();
    for (const [b, nodes] of insets) {
      if (!nodes.length || !b.isConnected || !paragraph(b, nodes)) continue;
      let w = b;
      while (w.parentElement && w.parentElement !== document.body && w.parentElement.childElementCount === 1) w = w.parentElement;
      if (!w.parentElement) continue;
      if (!out.has(w.parentElement)) out.set(w.parentElement, []);
      out.get(w.parentElement).push(w.getBoundingClientRect());
    }
    return out;
  }
  // Whether pictures fill most of a box (its caption aside), none of them a player. (Not of a box of cards, each a
  // picture over a title of its own: Microsoft's, between the words of its page, ended before the strip once their
  // pictures came to half of the box.)
  const PICTURE = "img, canvas, svg";
  const picturesIn = (box) => (box.matches(PICTURE) ? [box] : [...box.querySelectorAll(PICTURE)].filter((p) => !(p.parentElement && p.parentElement.closest("svg"))));
  function pictured(box, r) {
    if (box.matches(MEDIA) || box.querySelector(`${MEDIA}, h1, h2, h3, h4, h5, h6`)) return false;
    const seen = new Set();
    let area = 0;
    for (const p of picturesIn(box)) {
      const q = p.getBoundingClientRect(), w = Math.min(q.right, r.right) - Math.max(q.left, r.left), h = Math.min(q.bottom, r.bottom) - Math.max(q.top, r.top);
      const at = [q.left, q.top, q.width, q.height].map(Math.round).join();
      if (w <= 0 || h <= 0 || seen.has(at)) continue;  // (one laid over another, a picture over its placeholder, counts once)
      seen.add(at);
      area += w * h;
    }
    return area > 0 && area >= (r.width * r.height) / 2;
  }
  // What of a box of pictures comes in: all of it, or, where words in it have room of their own (`given`), each picture
  // in what holds it without them. Those words are clear of the strip, and stay as they are: come in with the box as its
  // pictures load, they moved over once more. (What has an edge of its own drawn around them comes in whole, and so do
  // pictures side by side: Danawa's cards, two to a row, a title among them given room, had the picture on the right of
  // each row narrower than the one beside it. So does a box whose picture can't come in by itself: Hankyoreh lays a
  // photo and its caption out as a table, centered, which a narrower photo would only make narrower on both sides.)
  function partsOf(box, given) {
    const edge = (e) => { const cs = getComputedStyle(e); return cs.boxShadow !== "none" || ["Left", "Right"].some((s) => parseFloat(cs[`border${s}Width`]) && painted(cs[`border${s}Color`])); };
    if (!given.length || edge(box)) return [box];
    const parts = [...new Set(picturesIn(box).map((p) => {
      let part = p;
      for (let e = p; e !== box; e = e.parentElement) if (edge(e) || !given.some((b) => e.contains(b))) part = e;
      return part;
    }))];
    return parts.some(sideBySide) ? [box] : parts;
  }
  // Pictures stretched to their boxes and how wide each is for its height, to tell whether a narrower box left them their
  // shape (one the page crops to its box or fits into it shows as it was, only less of it or smaller).
  const shapeOf = (p) => { const q = p.getBoundingClientRect(); return q.height ? q.width / q.height : 0; };
  const shapesOf = (pics) => pics.filter((p) => p.localName !== "svg" && getComputedStyle(p).objectFit === "fill").map((p) => [p, shapeOf(p)]);
  const keepShape = (shapes) => shapes.every(([p, was]) => !was || Math.abs(shapeOf(p) / was - 1) < 0.02);
  const holdsLarge = (box) => [...box.querySelectorAll("img, picture, video, iframe, canvas, svg, table")].some((m) => m.getBoundingClientRect().height > 40);
  // A box narrowed by `px` on the strip's side (beside another window, on each side it reaches into a strip), its other
  // side where it was: whether it took that, what it holds coming in with it and its pictures keeping their shape.
  // (Its left margin is held, or a box the page centers would center in what is left: namu.wiki's did, its right side
  // still under the strip.)
  function narrowed(box, r, px, on) {
    const cs = getComputedStyle(box), sides = Object.fromEntries(roomSides(r, px, on)), L = sides.left || 0, R = sides.right || 0;
    if (L + R < 1) return false;
    const pics = picturesIn(box), shapes = shapesOf(pics);
    const props = { "max-width": `${r.width - L - R - besides(cs)}px`, "margin-left": `${(parseFloat(cs.marginLeft) || 0) + L}px` };
    for (const [k, v] of Object.entries(props)) setProp(box, k, v);
    const a = box.getBoundingClientRect();
    const within = (e) => { const q = e.getBoundingClientRect(); return q.width < 1 || (q.left >= a.left - 1 && q.right <= a.right + 1); };
    if (Math.abs(a.left - (r.left + L)) < 1 && Math.abs(a.right - (r.right - R)) < 1 && [...pics, ...box.querySelectorAll("table")].every(within) &&
      keepShape(shapes)) return true;
    unsetProps(box, Object.keys(props));
    return false;
  }

  // The blocks of `blocks` (block -> its text nodes) that lie in a row, the row itself too, in the order `blocks` has
  // them. A row is asked for each control under the strip at each look, and the blocks come to be as many as the
  // paragraphs the page was given room for as it was scrolled, nearly all of them far from the row: so where the row
  // holds fewer boxes than there are blocks they are looked for among what the row holds, not each block asked whether
  // it lies in the row, and none of them is gone through for a row that holds none. (With no blocks yet, as on a page
  // just widened, the row is not gone through either.)
  function blocksIn(row, blocks) {
    const out = [];
    if (!blocks.size) return out;
    const inside = row.getElementsByTagName("*");
    if (inside.length >= blocks.size) {
      blocks.forEach((nodes, b) => { if (row.contains(b)) out.push([b, nodes]); });
      return out;
    }
    const found = new Set();
    if (blocks.has(row)) found.add(row);
    for (const e of inside) if (blocks.has(e)) found.add(e);
    if (found.size) blocks.forEach((nodes, b) => { if (found.has(b)) out.push([b, nodes]); });
    return out;
  }

  // A place to write in is given its room before anything is written, empty or not, however tall it is: words that wrap
  // past the clear part take the caret under the strip, and Safari slides the page over to show it, at every line (his
  // recording, 12-27). What is drawn around it, with its buttons, ends before the strip; where nothing is, the box
  // itself does, or the box its lines slide in, for one that keeps them whole (a code editor's). It ends there rather
  // than being given room inside: what a page lays over or measures by the box (a menu at the words, a place to drop a
  // picture) then stays in the part shown too.
  function fitWriting(band, usable, pass = null, hosts = [document, ...shadows].flatMap((root) => [...root.querySelectorAll("[contenteditable]")])) {
    const { min, max } = band, { right, onScreen, hidden, need } = reach(band, pass ? pass.span : undefined);
    for (const host of hosts) {
      if (writingAt(host) !== host) continue;
      const r = host.getBoundingClientRect(), hs = getComputedStyle(host);
      if (!onScreen(r) || (pass && !pass.clear(r))) continue;
      let box = null;
      for (let e = host, i = 0; e && e !== document.body && i < 6 && !framed(e); e = up(e), i++) {
        const b = e.getBoundingClientRect(), cs = getComputedStyle(e);
        if (b.height > r.height + 160) break;
        if (b.left >= min + 1 && b.right <= max - 1 && ["left", "right"].every((k) => endsAt(cs, k))) { box = e; break; }
      }
      const slides = (e) => /auto|scroll/.test(getComputedStyle(e).overflowX), whole = /^(pre|nowrap)$/.test(hs.whiteSpace) || hs.textWrapMode === "nowrap";
      for (let e = host, i = 0; !box && whole && e && e !== document.body && i < 6; e = up(e), i++) if (slides(e)) box = e;
      if (box && box !== host) fieldFrames.add(box);
      for (const e of new Set([box || host, host])) {
        const b = e.getBoundingClientRect(), cs = getComputedStyle(e), end = right ? b.right - (parseFloat(cs.borderRightWidth) || 0) - (parseFloat(cs.paddingRight) || 0) : b.right;
        if (!hidden(b.left, end)) { if (e === box) break; continue; }
        if (insets.has(e)) { unsetProps(e, lineRoom.get(e) || []); unroom(e); }
        if (!usable(e)) break;
        const px = need(e.getBoundingClientRect());
        const room = px >= 1 && (narrowRoom(e, px, false, Infinity) || (e === host && makeRoom(e, px, false)));
        if (!room) continue;
        insets.set(e, []);
        lineRoom.set(e, Object.keys(room.props));
        if (!writers.has(host)) writers.set(host, new Set());
        writers.get(host).add(e);
        break;
      }
    }
  }

  // Whether the page holds its <body> fixed, still under something opened over it, and no longer as wide as the screen:
  // only as wide as what it holds. (One that has it fixed as wide as the screen is laid out as ever, some for good.)
  const bodyFixed = () => getComputedStyle(document.body).position === "fixed" && document.body.offsetWidth < strip.full - 1;
  // How a row that made room, or a group that went over, lay as a look was done with it: it, the box it is in, and the
  // control that was for, from side to side, and how tall it was and how many boxes it held;
  // and for a group, how many others close around it that are pressed it lies over or under. (`near`: where those lie,
  // for each such box, once.)
  const layOf = (m, near = new Map()) => [m.el, m.el.parentElement, m.of].flatMap((e) => { const r = e && e.isConnected && e.getBoundingClientRect(); return r ? [r.left, r.right] : [0, 0]; }).concat(m.el.getBoundingClientRect().height, m.el.childElementCount, m.over ? crowd(m.el, near) : 0);
  const asItLay = (m, near) => { const now = layOf(m, near); return !!m.lay && now.every((v, i) => Math.abs(v - m.lay[i]) < 0.5); };
  function crowd(el, near) {
    const yard = yardOf(el), r = el.getBoundingClientRect();
    if (!near.has(yard)) near.set(yard, [...yard.querySelectorAll(CONTROL)].filter(inLayout).map((e) => [e, e.getBoundingClientRect()]));
    return near.get(yard).filter(([e, q]) => Math.min(q.right, r.right) - Math.max(q.left, r.left) > 4 && Math.min(q.bottom, r.bottom) - Math.max(q.top, r.top) > 4 && !el.contains(e) && !e.contains(el)).length;
  }
  // All of a kind on the page, or in some boxes of it, none of them in another.
  const among = (boxes, kind) => (boxes ? boxes.flatMap((box) => [...(box.matches(kind) ? [box] : []), ...box.querySelectorAll(kind)]) : [...document.querySelectorAll(kind)]);
  // The controls that lie under the strip, and where (of those within `span`, or a few screens around this one).
  function underNow(span, around = null) {
    const { onScreen, covered, hidden } = reach(clearBand(), span), out = new Map();
    for (const el of among(around, CONTROL)) {
      if (!inLayout(el)) continue;
      const r = el.getBoundingClientRect();
      if (onScreen(r) && (el.matches(FIELD) ? hidden(r.left, r.right) : covered(r)) && !(el.checkVisibility && !el.checkVisibility({ visibilityProperty: true }))) out.set(el, r);
    }
    return out;
  }
  // Those that do as a look begins, with all it has done so far in place, but for what the last look left there, where it
  // was, what is swiped out from under it, and what lies in words or in a bar.
  let leftUnder = new Map();
  function stuckNow(boxes, { lo, hi }, span, around = null) {
    return [...underNow(span, around)].filter(([el, r]) => {
      const was = leftUnder.get(el);
      if ((was && Math.abs(was.left - r.left) < 0.5 && Math.abs(was.right - r.right) < 0.5) || inFixed(el, boxes) || inText(el)) return false;
      const c = carouselOf(el) || scrollerBeside(el) || rowScroller(el, lo, hi);
      return !c || !inSlides(el, c);
    }).map(([el]) => el);
  }
  // The boxes close around one: four up from it, none taller than the window.
  const yardOf = (el) => { let a = el; for (let i = 0; i < 4 && a.parentElement && a.parentElement !== document.body && a.parentElement.getBoundingClientRect().height <= windowHeight(); i++) a = a.parentElement; return a; };
  const unitOf = (m) => m.with || m.by || m.el;  // what a row or a group in place went with
  // Those of the rows and groups in place that a look need not decide anew, each with all that went with it: they lie as
  // they did when they were put in place, with nothing of ours on them written over; and nothing new lies under the
  // strip in them, close around them, or in the list they are in, whose items go alike. (Put in place as the page came,
  // too: with its styles or its fonts they lie otherwise, or are of other colors, and are decided anew by that.)
  function stillRight(list, stuck) {
    const units = new Map();
    for (const m of list) units.set(unitOf(m), [...(units.get(unitOf(m)) || []), m]);
    const all = new Map();  // (how many parts each unit has, those not asked about too: kept whole or not at all)
    for (const m of movers) all.set(unitOf(m), (all.get(unitOf(m)) || 0) + 1);
    const listOf = (el) => { for (let a = el, i = 0; a && a.parentElement && a.parentElement !== document.body && i < 12; a = a.parentElement, i++) if (a.localName === "li" || (a.classList[0] && [...a.parentElement.children].some((o) => o !== a && o.classList[0] === a.classList[0]))) return a.parentElement; return null; };
    const near = new Map();
    return [...units].filter(([k, ms]) => ms.length === all.get(k) && ms.every((m) => !m.poor && !m.heldStill && (m.colors === undefined || colorsIn(m.of, m.el) === m.colors) && !taken(m.el).length && !overruled(m.el, Object.keys(m.props)) && asItLay(m, near)) &&
      !(stuck.length && [yardOf(k), listOf(k)].some((box) => box && stuck.some((el) => box.contains(el))))).flatMap(([, ms]) => ms);
  }

  // The row of a list something is in: one of the boxes one under another in one box, of one tag and kind (their first
  // class, or list items), starting at one left edge.
  const kindOf = (e) => `${e.localName}.${e.classList[0]}`;
  const likeRow = (a) => { const kind = kindOf(a), left = a.getBoundingClientRect().left; return (s) => kindOf(s) === kind && Math.abs(s.getBoundingClientRect().left - left) < 1; };
  function itemOf(el) {
    for (let a = el; a.parentElement && a.parentElement !== document.body; a = a.parentElement) {
      if (!a.classList[0] && a.localName !== "li") continue;
      const like = likeRow(a);
      for (let s = a.parentElement.firstElementChild; s; s = s.nextElementSibling) if (s !== a && like(s)) return a;
    }
    return null;
  }
  // The ends of such rows go alike too. Each value on chatgpt.com's profile page is a button, all of them ending at one
  // line: those that showed next to nothing of themselves beside the strip came in, and the longest one, wide enough to
  // be pressed on what showed of it, stood on under the strip by itself, half its words gone (his screenshot, 12-31:
  // "저것만 왜 저러냐"). So one that reaches under the strip at all comes in with those of the other rows.
  // What stands in each row of its list where `el` does in its own: the boxes on the way there counted from the strip's
  // side, and of the same kinds (the parts of a page may be rows of one class that hold anything). It may be of another
  // tag, or lie less deep: words that are no button. (`seen`: what one look has asked for.)
  function rowEnds(el, R, seen) {
    const item = itemOf(el);
    if (!item || item === el) return null;
    const nth = (all, n) => all[R ? all.length - 1 - n : n], way = [], list = item.parentElement;
    for (let e = el, box = e.parentElement; e !== item; e = box, box = e.parentElement) { let n = 0; while (nth(box.children, n) !== e) n++; way.unshift([n, kindOf(box)]); }
    const key = [Math.round(item.getBoundingClientRect().left), ...way].join();
    if (!seen.has(list)) seen.set(list, new Map());
    const places = seen.get(list);
    if (!places.has(key)) {
      const ends = [...list.children].filter(likeRow(item)).map((row) => {
        let at = row;
        for (const [n, kind] of way) {
          const next = nth(at.children, n);
          if (!next || at.matches(CONTROL)) break;
          if (kindOf(at) !== kind) return { row, at: row };
          at = next;
        }
        return { row, at };
      });
      places.set(key, { ends: ends.filter(({ row, at }) => at !== row), led: new Map() });
    }
    return { item, place: places.get(key) };
  }
  let cameFrom = new WeakMap();  // what was brought in from under the strip -> where it ended there, on that side
  // Its row, and the others whose end is brought in from the line `el` ends at: it is there to be, or it was. (Those
  // further on than a look reaches count as well: a long list goes alike from the start. And its own once it came in.)
  function broughtIn(el, { covered, hidden, toRight }, seen, leave = () => false) {
    const r = el.getBoundingClientRect(), R = toRight(r), line = R ? r.right : r.left, key = Math.round(line), { item, place } = rowEnds(el, R, seen) || {};
    if (!item) return null;
    const from = (c) => cameFrom.has(c) && Math.abs(cameFrom.get(c) - line) <= 1;
    if (!place.led.has(key)) place.led.set(key, place.ends.filter(({ row, at }) => {
      const c = at.closest(CONTROL);
      if (!c || c === row || !row.contains(c) || !inLayout(c) || !shows(c)) return false;
      const q = c.getBoundingClientRect();
      if (q.width < 1 || q.height < 1) return false;
      if (Math.abs((R ? q.right : q.left) - line) > 1) return from(c) && !hidden(q.left, q.right);
      return (c.matches(FIELD) ? hidden(q.left, q.right) : covered(q)) && !leave(c);
    }).map(({ row }) => row));
    let rows = place.led.get(key).filter((row) => row !== item);
    if (!rows.length && from(el)) rows = [item];
    return rows.length ? { item, place, rows } : null;
  }

  function scanMovers(band, boxes, pass = null) {
    // (With `pass`, a pass over part of the page that does not show, a few screens below it as the page goes down or
    // above what the look covered while it stands still, what is in place already left as it is: see pastShown.)
    const ahead = pass !== null;
    const { lo, hi, min, max } = band, { right, both, toRight, onScreen, hidden, need, covered, near } = reach(band, ahead ? pass.span : undefined), full = max - min;
    const goneBy = goneOver();
    const trace = dbg && dbg.trace ? (el, ...why) => dbg.trace.push([el, ...why]) : () => {};  // tests: why something stayed
    // tests: how long each part of it took, to tell where a slow look spends its time
    const parts = dbg && dbg.parts ? { at: performance.now(), ms: {} } : null;
    const part = (name) => { if (parts) { const t = performance.now(); parts.ms[name] = Math.round((t - parts.at) * 10) / 10; parts.at = t; } };
    // A row that made room at the last look and has since grown taller than a row (see rowsOf) keeps that room while it
    // stands so: Apple's nav bar stands as tall as the screen under the menu or search it opens over itself, its search
    // and bag buttons hidden, and a look then gave the room back; closing it, they faded in under the strip and jumped
    // over at the next look (his recordings, 11-02 and 11-03). Once a row again, it is looked at as any other.
    // What was put in place further up or down than this look reaches stays so too, until a look reaches it again: taken
    // back, a cafe's comments at the top came into view under the strip as the page was scrolled back up to them from
    // the end of the list, and slid in only once the page had stopped and the next look came (his recording, 12-09).
    // (They come to be as many as the page has been scrolled past: each is measured once and looked up in a set, not
    // searched for among all that stand.)
    // And what a list or a window has been opened out of since it was put in place stays so while that is open, with
    // what lies on a line with it. Google's home opens its apps, and the reader's account, in a frame hanging from its
    // header: measured with the header's room taken back, the frame, reaching 3px into the header, had that room
    // refused for moving a picture, and the window and the buttons over it went under the strip for a second; and the
    // frame, under the strip there, was ended before it, so that it stood too far in, a part of it cut off, once the
    // header had come in again (his recording, 12-26: "이거 왜이래").
    // What is still right stays as well (see stillRight): decided anew at each look, with a letter more in a field or an
    // ad come in, a button went from beside its words to over them and back. And so does what the page has folded away,
    // or holds still in another shape, under something it has opened over itself: Google fixes its <body> under its
    // search, which then is only as wide as what it holds, and its header, clear of the strip in that shape without
    // room of ours, came back without it as the search closed, its buttons under the strip for a second (12-27).
    const open = new Set(), stays = new Set();
    let kept = [];
    if (!ahead) {
      const lie = movers.filter((m) => m.el.isConnected).map((m) => [m, m.el.getBoundingClientRect()]), heldStill = bodyFixed();
      const out = [];  // where what has something open out of it lies, and what that is
      for (const [m, r] of lie) {
        if (r.bottom > 0 && r.top < windowHeight()) m.out = opened(m.el, r);  // (off the screen, as it was last seen)
        if (m.out) out.push([r, m.out]);
      }
      for (const [m, r] of lie) if (out.some(([b, box]) => r.bottom > b.top && r.top < b.bottom && !box.contains(m.el))) open.add(m.el);
      // (Nor what has gone off the screen to a side, or is on its way there: a tab's page sliding out lost its room as it went.)
      const shut = (m, r) => r.height < 1 && !!m.lay && m.lay[6] >= 1;  // (folded to no height, as a header's second row while the page scrolls)
      const away = (m, r) => (heldStill && !m.heldStill) || !m.el.getClientRects().length || shut(m, r) || r.right <= min || r.left >= max || goesAlong(m.el, goneBy);
      const standing = lie.filter(([m, r]) => (m.row && r.height > 160) || !near(r) || open.has(m.el) || away(m, r)).map(([m]) => m), stay = new Set(standing);
      kept = stillRight(lie.map(([m]) => m).filter((m) => !stay.has(m)), stuckNow(boxes, band));
      for (const m of kept) { stay.add(m); stays.add(m.el); }
      for (const m of movers) if (!stay.has(m)) unsetProps(m.el, Object.keys(m.props));
      // (The page may have written the style of one anew as it opened the list: it stands with ours all the same.)
      for (const m of standing) if (open.has(m.el) && taken(m.el).length) { unsetProps(m.el, Object.keys(m.props)); putPad(m); }
      movers = standing;
    }
    // Room for good is one look's choice, kept: the control it brought in is no longer under the strip, so no later look
    // asks whether a row around it could now make room instead. A page widened as it comes is first looked at before
    // its fonts have come (see firstFrame), its labels in wider letters than it will show them in: a header's two
    // buttons, 5px too wide in those to come in on their line with the bar padded, were run onto two lines for good,
    // one under the other, and stayed so once their own letters left room to spare; fitted afresh on the loaded page
    // (unfolded and folded again) the same header kept them side by side (his report, 12-08: "열었다 접으면 위에 박스가
    // 좌우 완벽함 근데 애초에 작은거에서 열면 위아래로 됨"). So what was given for good while the page or its fonts were
    // still coming is handed back at the look after they have come and decided anew there, as on a page fitted afresh,
    // the page held where it was; and before that, at the next look after the row's own styles have come, or more in it
    // (see asIs). What is given on a page that has come stays for good, as before, unless a wide picture comes into it
    // (see gotPicture).
    if (!ahead) for (const row of roomed.keys()) {
      if (row.isConnected && near(row.getBoundingClientRect()) && (gotPicture(row) || (early.has(row) && changedSince(row, early.get(row))))) anew.add(row);
    }
    const again = ahead ? [] : [...anew].filter((row) => roomed.has(row) && !opened(row) && !goesAlong(row, goneBy));
    const stood = again.length ? anchorNow() : null;
    for (const row of again) {
      if (row.isConnected) unsetProps(row, Object.keys(roomed.get(row)));
      unroom(row);
    }
    const had = new Set(roomed.keys());  // (what this look gives for good is not in it: see the end)
    if (!ahead) {
      for (const row of anew) if (!roomed.has(row)) anew.delete(row);  // (one with something open out of it waits for that to close)
      scanY = aheadY = scrollY;
      scanTops = new WeakMap();
      aheadTops = new WeakMap();
      holdTops = new WeakMap();
    }
    // A field shows all of itself, its frame as well where the page draws that on a box just around it rather than on the
    // field (a border round a sign-in form's field): that box comes inside whole.
    const frameOf = (el) => {
      const r = el.getBoundingClientRect();
      let frame = el;
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        const b = p.getBoundingClientRect();
        if (b.left < r.left - 4 || b.right > r.right + 4 || b.top < r.top - 4 || b.bottom > r.bottom + 4) break;
        const cs = getComputedStyle(p);
        if (parseFloat(cs.borderRightWidth) || parseFloat(cs.borderBottomWidth) || painted(cs.backgroundColor) || cs.boxShadow !== "none") frame = p;
      }
      if (frame !== el) fieldFrames.add(frame);
      return frame;
    };
    // One a box around it cuts off where it reaches under the strip, so that what shows of it is clear of the strip (see
    // shownAcross), is left as it is.
    const cutOff = (el, r = el.getBoundingClientRect()) => {
      const s = shownAcross(el, r);
      return (s.left > r.left + 0.5 || s.right < r.right - 0.5) && !(s.right - s.left >= 1 && hidden(s.left, s.right));
    };
    // It is pressed on the part that shows, if that is as wide as the smallest button (a big one half under the strip,
    // a grid's last column, is pressed beside it) or most of a small one; a wide one shows its end (a row's ›, a
    // team's logo) under the strip with the words.
    // (Not one that goes with the ends of the other rows of its list, see broughtIn: that comes in whole.)
    const mates = new Map();  // such an end -> its own row (item), and those it goes with (rows)
    const lostUnder = (el, r) => onScreen(r) && (el.matches(FIELD) || fieldFrames.has(el) || mates.has(el) ? hidden(r.left, r.right) : covered(r));
    const stuckControl = (el, r = el.getBoundingClientRect()) => lostUnder(el, r) && !cutOff(el, r);
    const asked = (el) => (!ahead || !pass.only || pass.only(el)) && !goesAlong(el, goneBy);  // (a pass over some boxes only: what is in those)
    const usable = (el, words = false) => asked(el) && !inFixed(el, boxes) && !carouselOf(el) && (shows(el) || (words && waitsThere(el))) && !cutOff(el);

    part("taken back");
    // What ended before the strip before the page's own style for it had come lies under it again once that has, where the
    // page holds it stronger than ours: Wikipedia's table of facts, its width marked !important, came in with its words
    // and went back under the strip for good half a second later. It is fitted anew. (Its room does nothing as it stands:
    // given back, nothing moves.)
    for (const [box, nodes] of insets) {
      if (!lineRoom.has(box) || !box.isConnected || !overruled(box, lineRoom.get(box))) continue;
      const b = box.getBoundingClientRect(), r = nodes.length ? textBox(nodes, box) : b;
      if (!r || !onScreen(b) || !hidden(r.left, r.right) || (ahead && !pass.clear(b)) || goesAlong(box, goneBy)) continue;
      trace(box, "room for good", box, "given back: the page's own style came over it");
      unsetProps(box, lineRoom.get(box));
      unroom(box);
    }
    // Words have their room for as wide as their box was then. IKEA's cards came one under another, across the page, and
    // stood in a row of narrow ones once its styles had come, the room of each title still in it: a card 166 wide showed
    // its name a letter or two a line (12-27). Such a box gives its room back and is fitted as it lies now, or, across
    // the page again later, in the frame it is so (see showing).
    // (As it is laid out, not as it is drawn: a page drawn smaller behind a sheet is as wide as it was. One past the
    // screen's side as well, a card still to be swiped in.)
    const resized = ahead ? [] : [...insets.keys()].filter((box) => box.isConnected && box.offsetWidth > 0 && Math.abs(box.offsetWidth - roomWide.get(box)) > 1 && near(box.getBoundingClientRect()) && !goesAlong(box, goneBy));
    const lay = resized.length ? anchorNow() : null;
    for (const box of resized) {
      trace(box, "room for good", box, "given back: its box is as wide no more");
      unsetProps(box, lineRoom.get(box));
      unroom(box);
    }
    // Players first, as they may get shorter. One under the strip ends before it for good once it is pressed or plays
    // (see waits), its picture a little narrower, as on a phone without the strip: its full screen and sound buttons
    // sit on its own edges where the script can't move them (see playerOf). Pictures that move run under the strip; one
    // in a fixed box goes with it. A component may lay one in its own open inside: a wiki's video is a picture with a
    // play button that turns into its frame there when pressed, under the strip until the next look.
    for (const el of ahead ? pass.players || [] : [document, ...shadows].flatMap((root) => [...root.querySelectorAll(MEDIA)])) {
      const player = inLayout(el) && !inWriting(el) && playerOf(el);
      if (!player || insets.has(player) || !usable(player)) continue;
      const pr = player.getBoundingClientRect();
      if (!playsAt(pr) || !onScreen(pr) || !hidden(pr.left, pr.right)) continue;
      const wide = staysWide(player);
      if (wide) { trace(player, "player", wide); continue; }
      // One laid over a box that keeps its shape (an embed filling a box as tall as a share of its width) narrows with
      // the boxes around it that hold nothing else, the outermost first, so that it keeps its shape too; failing that,
      // on its own.
      const tries = [player];
      if (getComputedStyle(player).position === "absolute") {
        for (let p = up(player), i = 0; p && p !== document.body && i < 4; p = up(p), i++) {
          const q = p.getBoundingClientRect();
          if (/^table/.test(getComputedStyle(p).display) || [q.left - pr.left, q.right - pr.right, q.top - pr.top, q.bottom - pr.bottom].some((d) => Math.abs(d) > 1)) break;
          tries.unshift(p);
        }
      }
      for (const box of tries) {
        if (framed(box)) continue;  // (its sides are the frame's, see frame)
        const r = box.getBoundingClientRect(), R = toRight(r);  // (beside another window, toward the strip it reaches past)
        const cs = getComputedStyle(box);
        const extra = besides(cs);
        const end = hi - margin(r);
        const props = { "max-width": `${(R ? end - r.left : r.right - lo - margin(r)) - extra}px` };
        if (!R) props["margin-left"] = "auto";  // (held to a narrower width, it keeps to the far edge)
        // (One placed against the right edge of its box keeps its left edge instead, as does one its box centers.)
        else if (cs.position === "absolute") Object.assign(props, { left: `${box.offsetLeft - (parseFloat(cs.marginLeft) || 0)}px`, right: "auto" });
        else if (!/^inline/.test(cs.display)) props["margin-left"] = cs.marginLeft;
        const around = [];  // the boxes around it, where they started
        for (let p = up(box), i = 0; R && p && p !== document.body && i < 8; p = up(p), i++) around.push([p, p.getBoundingClientRect().left]);
        for (const [p, v] of Object.entries(props)) setProp(box, p, v);
        let a = box.getBoundingClientRect(), held = null;
        if (R && a.right > hi + 0.5 && a.left > r.left + 0.5) {
          // A box around it that narrows with it and is centered in its own came in with it (a wiki's table holding a
          // video): that box keeps its left edge instead.
          let moved = null;
          for (const [p, left] of around) { if (p.getBoundingClientRect().left > left + 0.5) moved = p; else break; }
          if (moved && !/^inline/.test(getComputedStyle(moved).display)) {
            held = moved;
            setProp(held, "margin-left", `${parseFloat(getComputedStyle(held).marginLeft) - (held.getBoundingClientRect().left - around.find(([p]) => p === held)[1])}px`);
            a = box.getBoundingClientRect();
            if (a.right > hi + 0.5 || Math.abs(a.left - r.left) > 0.5) { unsetProps(held, ["margin-left"]); held = null; a = box.getBoundingClientRect(); }
          }
        }
        if (R && !held && a.right > hi + 0.5 && a.left > r.left + 0.5) {
          // Laid in a centered line, it narrows from both sides: narrower by twice what still lies under the strip.
          const w = parseFloat(props["max-width"]) - 2 * (a.right - end);
          if (w >= 120) { props["max-width"] = `${w}px`; setProp(box, "max-width", props["max-width"]); a = box.getBoundingClientRect(); }
        }
        // (It stays within where it was, only ending before the strip.)
        if (R ? a.right <= hi + 0.5 && a.left >= r.left - 0.5 : a.left >= lo - 0.5 && Math.abs(a.right - r.right) < 1) {
          insets.set(box, []);
          if (!held) lineRoom.set(box, Object.keys(props));
          trace(box, "player");
          break;
        } else {
          unsetProps(box, Object.keys(props));
          if (held) unsetProps(held, ["margin-left"]);
          trace(box, "player", "would not narrow");
        }
      }
    }

    fitWriting(band, usable, pass);

    part("players");
    // Text first (see fitLines).
    const { single, multi, giveRoom } = fitLines(band, (el) => usable(el, true), pass);
    keepAnchor(lay);
    for (const box of resized) if (!insets.has(box)) watchFor(box, () => { const r = box.getBoundingClientRect(); return !!strip && r.width >= 1 && reach(clearBand()).hidden(r.left, r.right); });
    part("words");

    // Read everything first and write afterwards, so the page lays out a few times per look, not once per item.
    // linked: words around a link under the strip; tabled: what is under the strip in a table; partly: what reaches
    // under it and is pressed on the part that shows, no taller than a row; further: what is under it further on than
    // this look goes
    const stuck = new Set(), carousels = new Set(), linked = new Map(), tabled = [], partly = [], further = [];
    // A link to the page a wider one in its row opens (a list's comment count beside its title, or its picture): the
    // wider one gets the reader there. Links that only act on this page (#, a script's) don't count.
    const here = location.origin + location.pathname + location.search;
    const pageOf = (a) => {
      try {
        const u = new URL(a.href), k = u.origin + u.pathname + u.search;
        return /^https?:$/.test(u.protocol) && k !== here ? k : null;
      } catch (e) { return null; }
    };
    const sideDoor = (el) => {
      const k = el.localName === "a" && pageOf(el);
      if (!k) return false;
      const w = el.getBoundingClientRect().width;
      // (Its row: the nearest box around it that holds another link.)
      for (let e = el.parentElement, i = 0; e && e !== document.body && i < 4; e = e.parentElement, i++) {
        const others = [...e.querySelectorAll("a[href]")].filter((a) => !a.contains(el) && !el.contains(a));
        if (others.length) return others.some((a) => pageOf(a) === k && a.getBoundingClientRect().width >= 2 * w && !stuckControl(a));
      }
      return false;
    };
    if (!ahead) unseen = new Set();  // (a pass adds those it finds to the look's, which it would otherwise lose track of)
    for (const el of [...among(ahead && pass.around, CONTROL), ...iconButtons(band, ahead && pass.around)]) {
      if (writing && writingAt(el)) continue;  // (seen to, see fitWriting)
      // One hidden for now is only kept in mind.
      if (!shows(el)) {
        const r = inLayout(el) && el.getBoundingClientRect();
        if (r && lostUnder(el, r) && asked(el) && !(ahead && !pass.clear(r))) { unseen.add(el); trace(el, "hidden"); }
        continue;
      }
      // Most are clear of the strip: that is the quickest thing to look at.
      const r = el.getBoundingClientRect();
      if (!stuckControl(el, r)) {
        if (r.width >= 1 && r.width < hi - lo && r.height <= 64 && hidden(r.left, r.right)) { if (onScreen(r)) partly.push(el); else if (!near(r) && covered(r)) further.push(el); }
        continue;
      }
      if (!asked(el) || (ahead && !pass.clear(r))) continue;
      // One inside another stuck one moves with it. Inside one that shows (a card that is a link), a button of its own
      // on its edge (a "more" over its clamped lines, a bookmark) is pressed on its own; a link in it (a list row's
      // nickname) stays with it, as the small words at the end of a row do. In a region the keyboard reaches (see
      // PRESSED), a link is pressed on its own too: OpenStreetMap's map buttons, links in its map, stayed under the strip
      // on the folded screen, all but the one that said it was a button.
      const outer = el.parentElement && el.parentElement.closest(CONTROL);
      if (outer && (stuckControl(outer) || (!el.matches(ACTS) && el.parentElement.closest(PRESSED)))) { trace(el, "inside", outer); continue; }
      if (inText(el) || inFixed(el, boxes)) {
        trace(el, inText(el) ? "in text" : "in a fixed box");
        // A link in a sentence comes in with its lines: on the right, the words around it are given room after all.
        if (right && inText(el)) {
          if (el.closest("table")) tabled.push(el);
          for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) {
            const nodes = multi.get(e) || single.get(e);
            if (nodes) { linked.set(e, nodes); break; }
          }
        }
        continue;
      }
      if (sideDoor(el)) { trace(el, "side door"); continue; }
      const c = carouselOf(el) || scrollerBeside(el) || rowScroller(el, lo, hi);
      if (c) carousels.add(c);
      if (c) trace(el, "carousel", c, inSlides(el, c) ? "swiped" : "its button");
      if (!c || !inSlides(el, c)) {
        stuck.add(el.matches(FIELD) ? frameOf(el) : el);
        if (right && el.closest("table")) tabled.push(el);
      }
    }
    // A table in a column of words ends where they do, as the pictures there do (see fitLines): the last column of an
    // actor's films on namu.wiki ("cameo", "documentary") lay under the strip, its words neither read nor swiped out,
    // while the next table, with a link there, had come in, so that one article ended at two places (his recording,
    // 12-26: "나무위키 뭔가 이상한디"). One too wide for its box slides in it, and has its last column brought out so.
    const whole = new Set();
    if (right && !wideText()) {
      const words = columnsOf();
      const sides = words.size ? [...words.values()].flat() : [];
      for (const t of sides.length ? document.querySelectorAll("table") : []) {
        if (!inLayout(t) || (writing && inWriting(t))) continue;
        const r = t.getBoundingClientRect(), c = carouselOf(t), b = c ? c.getBoundingClientRect() : r;
        if (insets.has(t) || !asked(t) || !onScreen(r) || !hidden(b.left, b.right) || (ahead && !pass.clear(b)) || t.parentElement.closest("table")) continue;
        if (!sides.some((q) => b.left >= q.left - 1 && b.right <= q.right + 1 && b.width >= (q.right - q.left) / 2) || inFixed(t, boxes) || !shows(t) || sideBySide(t)) continue;
        if (c) carousels.add(c); else { whole.add(t); tabled.push(t); }
      }
    }
    // A table keeps its cells in their columns: one with a place to press under the strip comes inside whole, laid out
    // as on a phone without the strip, its words wrapping onto more lines and its pictures smaller if they must (a
    // wiki's table of a tournament's rounds, the last one under the strip). A cell given room squeezes the ones beside
    // it, and one slid over lands on the next one and takes its taps.
    const out = (el) => { if (!whole.has(el)) return stuckControl(el); const r = el.getBoundingClientRect(); return hidden(r.left, r.right); };
    if (tabled.length || linked.size) {
      const at = anchorNow(), seenTables = new Set(), tablesIn = new Set();
      // One too wide to come in that is laid in a box scrolling sideways (a wiki's) slides in it instead, with room past
      // its end as a carousel has, and the reader swipes its last column out from under the strip. (Ended before the
      // strip, the box cut that column off in the middle: his screenshot, 12-27.)
      const slide = (t, el) => {
        for (let s = t.parentElement, i = 0; s && s !== document.body && i < 3; s = s.parentElement, i++) {
          const cs = getComputedStyle(s);
          if (!/auto|scroll/.test(cs.overflowX)) continue;
          const b = s.getBoundingClientRect(), px = need(b);
          // (A box for the table, not one a whole page or article scrolls in.)
          if (px < 1 || b.width - px < b.width / 2 || b.height > t.getBoundingClientRect().height + 40) return false;
          trace(el, "table", s, "slides");
          carousels.add(s);
          return true;
        }
        return false;
      };
      for (const el of tabled) {
        if (!out(el)) continue;  // its table came in already
        let outer = null;  // the outermost one reaching under the strip
        for (let t = el.closest("table"); t && !insets.has(t); t = t.parentElement && t.parentElement.closest("table")) {
          if (seenTables.has(t)) continue;
          seenTables.add(t);
          if (!usable(t)) break;
          const b = t.getBoundingClientRect(), cs = getComputedStyle(t), px = need(b);
          if (b.right <= hi + 0.5 || b.width - px < b.width / 2) continue;  // (one around it may)
          outer = t;
          const extra = besides(cs);
          const block = !/^inline/.test(cs.display), was = parseFloat(cs.marginLeft) || 0;
          const props = { "max-width": `${b.width - px - extra}px` };
          if (block) props["margin-left"] = `${was}px`;  // (a centered one keeps its left edge)
          const seen = marks(t, b.top, b.bottom);
          for (const [p, v] of Object.entries(props)) setProp(t, p, v, "");
          let a = t.getBoundingClientRect();
          // One that can't be that narrow (pictures side by side) and stands away from the left of the box it is in (a
          // centered one) goes over to the left as well, as far as that box lets it.
          if (block && a.right > b.right - px + 0.5) {
            const hb = t.parentElement.getBoundingClientRect(), hs = getComputedStyle(t.parentElement);
            const left = Math.max(hb.left + (parseFloat(hs.borderLeftWidth) || 0) + (parseFloat(hs.paddingLeft) || 0), a.left - (a.right - (b.right - px)));
            if (left < a.left - 0.5) { props["margin-left"] = `${Math.round((was - (a.left - left)) * 100) / 100}px`; setProp(t, "margin-left", props["margin-left"], ""); a = t.getBoundingClientRect(); }
          }
          const now = seen && marks(t, a.top, a.bottom), lost = !!(now && gone(seen, now));
          const inside = a.right <= hi + 0.5 && a.left <= b.left + 0.5;
          trace(el, "table", t, !inside ? "can't narrow" : lost ? "gone from sight" : out(el) ? "still stuck" : "in");
          if (inside && !lost && !out(el)) { insets.set(t, []); lineRoom.set(t, Object.keys(props)); tablesIn.add(t); outer = null; break; }
          unsetProps(t, Object.keys(props));
        }
        if (outer && slide(outer, el)) tablesIn.add(outer);
      }
      for (const [block, nodes] of linked) if (![...tablesIn].some((t) => t.contains(block))) giveRoom(block, nodes, true);
      if (!ahead) keepAnchor(at);
    }
    // The ends of rows that come in with those of the others (see broughtIn): what is pressed, and in a row that has
    // nothing there to press, a word or two or an icon. (Not in a table: it comes in whole, its columns as they are.)
    const endOf = (r) => (toRight(r) ? r.right : r.left), seenEnds = new Map();
    const goAlong = (el, { item, place, rows }) => {
      const r = el.getBoundingClientRect();
      if (stuck.has(el) || mates.has(el) || !onScreen(r) || !hidden(r.left, r.right) || (ahead && !pass.clear(r)) || !usable(el)) return;
      if (place.apart === undefined) place.apart = !!(el.closest("table") || scrollerBeside(el) || rowScroller(el, lo, hi));  // (as the others there are)
      if (place.apart) return;
      trace(el, "goes along", item, rows.length);
      mates.set(el, { item, rows });
    };
    for (const el of partly) {
      const by = broughtIn(el, { covered, hidden, toRight }, seenEnds, sideDoor);
      if (by && !el.parentElement.closest(CONTROL) && !inText(el) && !sideDoor(el)) goAlong(el, by);
    }
    let last = null;  // (one of many alike in one list is enough to go by)
    for (const el of wideText() ? [] : [...stuck, ...(ahead ? movers : kept).map((m) => m.of), ...further]) {
      if (!el || !el.isConnected || (last && !stuck.has(el) && el.className === last.el.className && last.list.contains(el))) continue;
      const r = el.getBoundingClientRect(), under = hidden(r.left, r.right), line = under ? endOf(r) : cameFrom.get(el);
      const { item, place } = (line !== undefined && rowEnds(el, under ? toRight(r) : right, seenEnds)) || {};
      if (!item) continue;
      last = { el, list: item.parentElement };
      if (place.words === Math.round(line)) continue;
      place.words = Math.round(line);
      for (const { row, at } of place.ends) {
        const q = at.getBoundingClientRect();
        if (!onScreen(q) || Math.abs(endOf(q) - line) > 1 || q.width >= (hi - lo) / 2 || q.height > 64 || at.closest(CONTROL) || at.querySelector(CONTROL)) continue;
        if (/\S/.test(at.textContent) || at.matches("svg, img") || at.querySelector("svg, img")) goAlong(at, { item: row, place, rows: [item] });
      }
    }
    const items = [...stuck, ...mates.keys()].sort(before), matesLast = (a, b) => mates.has(a) - mates.has(b);
    const cameAt = new Map(items.map((el) => [el, endOf(el.getBoundingClientRect())]));
    // (Such an end has room made for it in its own row only, and nothing there gives way that didn't for the others'.)
    const within = (el, row) => !mates.has(el) || (row !== el && mates.get(el).item.contains(row));
    const asOthers = (el, did) => !mates.has(el) || mates.get(el).rows.some(did);
    const gaveForGood = (row) => [...roomed.keys()].some((box) => row.contains(box));
    part("found");
    // Not stuck any more once a row made room for it, or once it rides in a carousel (a row of tabs that ended before the
    // strip now slides them): it is swiped out from under the strip.
    const stillStuck = (el) => {
      const c = carouselOf(el) || rowScroller(el, lo, hi);
      if (c && inSlides(el, c)) return false;
      return stuckControl(el);
    };
    // The end of something that faces the strip, to see whether making room moved it (beside another window, that of
    // the strip it reached past, `R`).
    const edge = (el, R = right) => { const r = el.getBoundingClientRect(); return R ? r.right : r.left; };
    // Running text inside a row, which must not re-wrap when the row makes room for a control: all of it on the right,
    // given room already on the left. Text held to a few lines may, keeping its height: a "more" laid over the end of
    // its last line comes in with its lines rather than off them.
    const running = right ? new Map([...multi, ...insets]) : insets;
    // (Once it was given room of its own, it keeps its lines as they are.)
    const wrapped = (row) => blocksIn(row, running).map(([b, n]) => [b, n, textBox(n, b), heldText(b) && !insets.has(b) ? b.getBoundingClientRect().height : 0]);
    const sameText = (t, u) => (!t && !u) || (t && u && t.lines === u.lines && Math.abs(t.left - u.left) < 1 && Math.abs(t.right - u.right) < 1);
    const unchanged = ([b, n, t, held]) => (held ? Math.abs(b.getBoundingClientRect().height - held) < 1 : sameText(textBox(n, b), t));
    // Padding a row takes on the strip's side narrows what it holds: a box painting a color of its own that ran on under
    // the strip ends before it, and what lies behind shows there beside it. DC's comments, white and pale blue rows on
    // its gray, ended before the strip for good to bring their delete buttons in, the gray under the strip beside them
    // (his screenshot and recording, 11-03). The boxes to watch: those the control sits in inside the row and the row's
    // items, painted in a color other than what shows around the row, reaching under the strip; then, whether the room
    // ended one of them before it. Such room waits for the control to slide over instead, and is taken only if it can't
    // (see cutting). (A row that ends before the strip as a whole carries the colors at its end on under it, see
    // narrowRoom.) So does a row of pictures or cards that slides sideways above or below the control: Naver's search
    // lists its restaurants each with a row of photos under its name, and room in all of the entry for the star beside
    // the name ended the photos at the strip. And one the control lies on a wide picture of, a banner's pager: room
    // around Danawa's banner ended it at the strip three seconds after it came, its pictures as wide as its script had
    // set them at the look (see shrunk) and set narrower by it after.
    const colorsOf = (el, row, seen) => {
      let ground = "rgb(255, 255, 255)";
      for (let a = row; a; a = a.parentElement) { const c = getComputedStyle(a).backgroundColor; if (painted(c)) { ground = c; break; } }
      const out = [], take = (b) => {
        const q = b.getBoundingClientRect(), c = getComputedStyle(b).backgroundColor;
        if (painted(c) && c !== ground && onScreen(q) && hidden(q.left, q.right)) out.push(b);
      };
      for (let a = el.parentElement; a && a !== row; a = a.parentElement) take(a);
      for (const c of [...row.children].slice(0, 200)) if (!c.contains(el)) take(c);
      const at = el.getBoundingClientRect(), slid = new Set();
      for (const m of seen) {
        const on = m.picture && m.q.width > third() && covers(m.q, at);
        if (!hidden(m.q.left, m.q.right) || (!on && m.q.bottom > at.top && m.q.top < at.bottom)) continue;
        const c = carouselOf(m.node.nodeType === Node.ELEMENT_NODE ? m.node : m.node.parentElement);
        if (!c || slid.has(c) || c === row || !row.contains(c)) continue;
        slid.add(c);
        const q = c.getBoundingClientRect();
        if (hidden(q.left, q.right) && (on || q.bottom <= at.top || q.top >= at.bottom)) out.push(c);
      }
      return out;
    };
    const cutShort = (colors) => colors.some((b) => { const q = b.getBoundingClientRect(); return !hidden(q.left, q.right); });

    // The nearest row that can make room does, if that moves the thing in and leaves the row's own box as it was (no
    // extra line, no growing past its edge), its running text as it was, and nothing in it squeezed on top of anything
    // else (words of a tab bar running into each other).
    const pads = kept.filter((m) => !m.over), padded = new Set([...open, ...pads.filter((m) => !m.by).map((m) => m.el)]);
    const lossy = new Map();  // a control -> room that would hide some of its row
    const cutting = new Map();  // a control -> room that would only end some of its row's colors before the strip
    for (const el of items) {
      if (!stillStuck(el)) continue;  // a row made room for it already
      const parts = drawnOn(el);
      for (const row of rowsOf(el, lo, hi)) {
        if (padded.has(row)) break;
        if (!within(el, row)) continue;
        const b = row.getBoundingClientRect(), R = toRight(el.getBoundingClientRect());
        const was = edge(el, R), seen = marks(row, b.top, b.bottom, el);
        if (!seen) { trace(el, "pad", row, "too much to read"); continue; }
        const kept = wrapped(row);  // (measured only for a row that is read)
        // (With what of it to press the page laid out past its end, first: a button beside a field, placed against the
        // field's end from outside it. With room for the row itself alone, that one went as far over, and stayed under.)
        const past = both ? [] : items.filter((e) => row.contains(e) && stillStuck(e)).map((e) => e.getBoundingClientRect()).filter((q) => (right ? q.right > b.right + 1 : q.left < b.left - 1) && q.top < b.bottom && q.bottom > b.top);
        const px = need(b), most = past.length ? need({ left: Math.min(b.left, ...past.map((q) => q.left)), right: Math.max(b.right, ...past.map((q) => q.right)) }) : px;
        // Padding first. Where that moves nothing, squeezes its parts onto each other (a logo onto a link placed beside
        // it) or leaves behind what is drawn on the control (see drawnOn), the row ends before the strip as a whole
        // instead, the parts placed against it coming along: then one a few lines tall too, if it holds no photo but
        // the control.
        // (Words held to a few lines take new places under what is laid over their end: those are left out. A row that
        // holds its own words so ends before the strip as a whole first, as in fitLines: the "more" over their end is
        // placed by the row's edge, and room inside it would leave that behind, on words that can't make way for it.)
        const held = kept.filter(([, , , h]) => h).map(([bl]) => bl), tall = held.length > 0 && seen.every((m) => m.kind !== "photo");
        const loose = (list) => list && list.filter((m) => !held.some((bl) => bl.contains(m.node)));
        const colors = colorsOf(el, row, seen);
        let done = false, behind = false;
        for (const [narrow, n] of (most > px + 1 ? [most, px] : [px]).flatMap((n) => (held.includes(row) ? [true, false] : [false, true]).map((how) => [how, n]))) {
          const tallToo = tall || (behind && seen.every((m) => m.kind !== "photo" || el.contains(m.node)));
          const room = makeRoom(row, n, true, false, narrow, tallToo);
          if (!room) { trace(el, "pad", row, narrow ? "can't narrow" : "row would change"); continue; }
          const now = marks(row, b.top, b.bottom, el);
          const moved = Math.abs(edge(el, R) - was) > 0.5, same = kept.every(unchanged), alone = !narrow && !!now && onlyLaidOver(row, seen, now, items), cut = !narrow && cutShort(colors) || alone;
          const fresh = now && worse(overlaps(loose(seen), null, true), overlaps(loose(now), null, true)), split = now && broken(loose(seen), loose(now)), small = now && shrunk(seen, now);
          const lost = now && gone(loose(seen), loose(now)), left = apart(el, parts);
          if (left) behind = true;
          const part = mates.has(el) && stillStuck(el);
          trace(el, "pad", row, narrow ? "narrowed" : "padded", moved ? "moved" : "not moved", part ? "not all of it in" : "", same ? "" : "text rewrapped", split ? "words broken" : "", small ? "picture shrunk or moved" : "", lost ? "gone from sight" : "", left ? "drawn apart" : "", alone ? "only what is laid over it" : cut ? "colors cut short" : "", now && (fresh ? "new overlap" : "no new overlap"), dbg && dbg.trace && now && fresh ? newPairs(seen, now, null, true) : "");
          if (moved && !part && same && now && !fresh && !split && !small && !lost && !left && !cut) {
            pads.push({ el: row, ...room, of: el });
            padded.add(row);
            done = true;
            break;
          }
          if (cut && moved && !part && same && now && !fresh && !split && !small && !lost && !left && !cutting.has(el)) cutting.set(el, { row, props: room.props });
          if (moved && !part && same && now && !fresh && !split && !small && !left && !lossy.has(el)) lossy.set(el, { row, again: () => makeRoom(row, need(row.getBoundingClientRect()), true, false, narrow, tallToo) });
          unsetProps(row, Object.keys(room.props));
        }
        if (done) break;
      }
    }

    // Items of one list look alike (a notification list's cards): where room in some brings their controls in while the
    // controls of others still lie under the strip (room there would re-wrap or hide some of their words), those give
    // their room back and all of them slide their controls over, below, rather than every other card ending before the
    // strip. One that then can't slide over takes its room again. (One that only goes along with the ends of the others
    // slides over with them, but has none of them do so.)
    part("rows");
    const lists = new Map();  // a list -> its items here with their controls, whether room brought some in, whether some are out
    for (const el of items) {
      const item = itemOf(el);
      if (!item) continue;
      const list = lists.get(item.parentElement) || { els: [], roomy: false, out: false };
      list.els.push([el, item]);
      lists.set(item.parentElement, list);
      if (mates.has(el)) continue;
      if (stillStuck(el)) list.out = true;
      else if (pads.some((m) => item.contains(m.el) && m.el.contains(el))) list.roomy = true;
    }
    const alike = new Map();  // a control that slides over with the rest of its list -> the room its item gave back
    for (const { els, roomy, out } of lists.values()) {
      if (!roomy || !out) continue;
      for (const [el, item] of els) {
        const i = pads.findIndex((m) => item.contains(m.el) && m.el.contains(el));
        alike.set(el, i < 0 ? null : pads[i]);
        if (i < 0) continue;
        trace(el, "pad", pads[i].el, "given back: others of its list slide over");
        unsetProps(pads[i].el, Object.keys(pads[i].props));
        padded.delete(pads[i].el);
        pads.splice(i, 1);
      }
    }

    // A control no row can make room for without growing taller gets room for good from the nearest box around it
    // that can give it, its lines wrapping onto more lines if they must (a grid of buttons with one fewer to a row), as
    // running text does: controls stay inside at every height, so this changes the page once, not while scrolling.
    // Running text level with it makes way too, its lines wrapping as they would on a narrower screen (a comment beside
    // its buttons: Naver Cafe's longer ones kept them under the strip); running text above or below it keeps its lines.
    // Words level with the control that room for it would squeeze into a column much narrower than they had: onto two
    // more lines at least, and twice as many or in under three fifths of the width. GitHub's chart cards lie two side
    // by side, each with its title beside its buttons: room for the buttons of the one under the strip squeezed its
    // title from two lines to five, a word to a line (his recording, 11-03: "저 버튼이 저렇게까지 ui를 해칠이유가 없기도
    // 해서"). A comment beside its buttons, a few lines longer in a column still most as wide, is not. (A line of words
    // is one mark of them, see marks.)
    const squeezed = (before, after, c) => {
      const lines = (list) => {
        const n = new Map();
        for (const m of list) if (m.kind === "text") { const s = n.get(m.node) || { lines: 0, width: 0 }; s.lines++; s.width = Math.max(s.width, m.q.width); n.set(m.node, s); }
        return n;
      };
      const was = lines(before), now = lines(after);
      const level = new Set(before.filter((m) => m.kind === "text" && Math.min(m.q.bottom, c.bottom) - Math.max(m.q.top, c.top) > 0).map((m) => m.node));
      return [...level].some((n) => {
        const a = was.get(n), b = now.get(n);
        return !!b && b.lines >= a.lines + 2 && (b.lines >= 2 * a.lines || b.width < 0.6 * a.width);
      });
    };
    const forGood = (el) => {
      const parts = drawnOn(el), c = el.getBoundingClientRect();
      const level = ([bl]) => { const q = bl.getBoundingClientRect(); return Math.min(q.bottom, c.bottom) - Math.max(q.top, c.top) > 0; };
      let tight = null;  // room that brings it in but squeezes the words level with it, taken if nothing better does
      // A small box laid over the page goes over whole, as it is, rather than run onto more lines over what it lies on
      // (the credit at the foot of a map, its words on one line with a link): such room is for one that can't.
      let over = el;
      while (over && over !== document.body && getComputedStyle(over).position !== "absolute") over = over.parentElement;
      if (over) { const q = over.getBoundingClientRect(); if (over === document.body || q.height > 160 || q.width > hi - lo) over = null; }
      // Buttons on one line with it that end up on another (a header's three icons one under another, the header twice as
      // tall): that room is for one that can't slide over with them as they are. (Costco's stood so at one look and side
      // by side at the next, 12-27.)
      const beside = (list, q) => new Set(list.filter((m) => m.kind === "tap" && !m.node.contains(el) && !el.contains(m.node) &&
        Math.min(m.q.bottom, q.bottom) - Math.max(m.q.top, q.top) > 0.5 * Math.min(m.q.height, q.height)).map((m) => m.node));
      for (const row of rowsOf(el, lo, hi, windowHeight())) {
        if (padded.has(row)) break;
        if (!within(el, row)) continue;
        const b = row.getBoundingClientRect();
        const seen = marks(row, b.top, b.bottom, el);
        if (!seen) continue;
        const kept = wrapped(row).filter((k) => !level(k));
        const colors = colorsOf(el, row, seen);
        // Room alone first. A row laid out on one line by flex may run onto more lines instead: a row of buttons (page
        // numbers up to "next") onto a second one where room alone leaves the last under the strip, and buttons beside
        // words (a card's title) onto a line of their own under them where room alone would squeeze the words or break
        // them, which keep their width. (A box around it may then do better still.)
        // (Not one that ran past its own end in the page's layout already: on one line there, it is meant to stay on one.)
        const rs = getComputedStyle(row), runs = /flex/.test(rs.display) && rs.flexWrap === "nowrap" && !/column/.test(rs.flexDirection) && row.scrollWidth <= row.clientWidth + 1;
        // Run on, the row needs only as much room as keeps what stays on its line where it ends now, clear of the
        // strip: the buttons go under it. (The room it gives a control beside it keeps that one off the strip's edge.)
        const rest = runs ? kidsOf(row).filter((k) => k.nodeType === Node.ELEMENT_NODE && !k.contains(el)).map((k) => k.getBoundingClientRect().right) : [];
        const end = Math.max(...rest), inner = b.right - (parseFloat(rs.borderRightWidth) || 0) - (parseFloat(rs.paddingRight) || 0);
        const runRoom = right && rest.length && end <= hi + 0.5 ? Math.max(0, inner - end) : need(b);
        // What is placed against the row's own end stays there whatever room its padding makes. The row gives up its end
        // whole then (see narrowRoom), its color going on to the edge, as the last thing for a control that can't slide
        // over: Google's line with the place it searched from, "Choose area" on its end where its menu button
        // would land. Room in the box around the line brought that button in before, and ended the line at the strip,
        // the page's own color showing beside it (his screenshot, 12-22: "저기 빈곳 보이지?"). (Not a row that is a
        // picture itself, or holds one that runs on under the strip: Ruliweb's row of pictures would end there for the
        // arrow at its end.)
        const drawn = rs.backgroundImage !== "none" || seen.some((m) => m.picture && m.kind === "photo" && hidden(m.q.left, m.q.right));
        let laid = false;
        for (const way of [...(runs ? ["", "run"] : [""]), "end"]) {
          const run = way === "run";
          if (way === "end" && (!laid || drawn)) continue;
          if (run) setProp(row, "flex-wrap", "wrap", "");
          const room = makeRoom(row, run ? runRoom : need(b), false, false, way === "end", way === "end" ? Infinity : false);
          if (!room) {
            if (run) unsetProps(row, ["flex-wrap"]);
            trace(el, "room for good", row, run ? "would not run on" : way ? "can't end" : "row would change");
            continue;
          }
          if (run) room.props["flex-wrap"] = "wrap";
          const a = row.getBoundingClientRect(), now = marks(row, a.top, a.bottom, el), left = apart(el, parts);
          const alone = !way && !!now && onlyLaidOver(row, seen, now, items), grows = !!over && over.contains(row) && a.height > b.height + 1, cut = cutShort(colors) || alone || grows;
          const stuck = stillStuck(el), narrow = !!now && squeezed(seen, now, c), split = !!now && broken(seen, now);
          const by = now && beside(now, el.getBoundingClientRect()), parted = !!now && [...beside(seen, c)].some((n) => !by.has(n));
          trace(el, "room for good", row, run ? "run onto more lines" : way ? "ended" : "", stuck ? "still stuck" : "in", kept.every(unchanged) ? "" : "text rewrapped", narrow ? "words squeezed" : "",
            split ? "words broken" : "", now && shrunk(seen, now) ? "picture shrunk or moved" : "", now && gone(seen, now) ? "gone from sight" : "", left ? "drawn apart" : "", alone ? "only what is laid over it" : grows ? "laid over, and taller" : cut ? "colors cut short" : "", parted ? "buttons parted" : "",
            now ? (worse(overlaps(seen, null, true), overlaps(now, null, true)) ? "new overlap" : "no new overlap") : "too much to read");
          const fits = !stuck && !left && kept.every(unchanged) && now && !split && !shrunk(seen, now) && !gone(seen, now) && !worse(overlaps(seen, null, true), overlaps(now, null, true));
          if (way === "end") {
            if (fits && !narrow) cutting.set(el, { row, props: room.props, gap: room.gap, good: true, ended: true });
            unsetProps(row, Object.keys(room.props));
            continue;
          }
          laid = laid || (!run && stuck);
          if (fits && !cut && !narrow && !parted) {
            roomFor(row, room.props, undefined, el);
            return true;
          }
          if (fits && !cut && !parted && !tight) tight = { row, props: room.props };
          if (fits && !cutting.has(el)) cutting.set(el, { row, props: room.props, good: true });
          unsetProps(row, Object.keys(room.props));
          if (!stuck && !narrow && !split) break;  // (in, the words whole and about as wide as they were: running on is no help)
        }
      }
      if (!tight || (cutting.get(el) || {}).ended || mates.has(el)) return false;
      for (const [p, v] of Object.entries(tight.props)) setProp(tight.row, p, v, "");
      trace(el, "room for good", tight.row, "words squeezed, taken: nothing better");
      roomFor(tight.row, tight.props, undefined, el);
      return true;
    };
    part("lists");
    let held = anchorNow(), grew = false;
    for (const el of [...items].sort(matesLast)) if (stillStuck(el) && !alike.has(el) && asOthers(el, gaveForGood) && forGood(el)) grew = true;
    if (!ahead && (grew || stood)) keepAnchor(stood || held);
    part("for good");

    // What still sits under the strip slides over with its group, so icons that sit together keep their places.
    const groups = new Set(items.filter(stillStuck).map((el) => groupOf(el, lo, hi, full)));
    const slideOf = (r) => (r.right > hi ? hi - r.right - margin(r) : r.left < lo ? lo - r.left + margin(r) : 0);
    // Groups side by side on one line in one box, with no narrow box of their own around them, slide over as far as the
    // one of them that goes furthest, so they keep their places beside each other as well: Inven's power and menu icons,
    // placed one by one against the end of its dark header, each slid only as far as it had to, the menu onto the power
    // button, and stayed under the strip once the header no longer ended before the strip to bring them in (11-03, see
    // colorsOf).
    // A group lying partly past the screen's end lies in a panel slid out of sight (a carousel's slide beside the one
    // shown, a menu kept off the screen): slid over, it would come into sight over what the screen shows. It keeps its
    // place, and doesn't set how far the ones beside it go. (Inven's search box, on the slide swiped away beside
    // another window, slid on onto the slide shown with its button: 11-03, before the slide was cut off at the middle,
    // see cutAtMiddle.)
    const away = (r) => r.left < min - 0.5 || r.right > max + 0.5;
    const together = new Map();  // a group -> how far it slides with those beside it
    const placed = [...groups].map((g) => { const r = g.getBoundingClientRect(); return { g, r, dx: slideOf(r) }; }).filter((p) => !away(p.r));
    for (const { g, r } of placed) if (!cameAt.has(g)) cameAt.set(g, endOf(r));
    const beside = (a, b) => a.g.parentElement === b.g.parentElement && Math.abs(a.dx) >= 0.5 && Math.sign(a.dx) === Math.sign(b.dx) &&
      Math.max(a.r.left, b.r.left) - Math.min(a.r.right, b.r.right) < pt(TAP) &&
      Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top) >= 0.6 * Math.min(a.r.height, b.r.height);
    const runs = new Map(placed.map((p) => [p, [p]]));
    for (const a of placed) for (const b of placed) {
      if (runs.get(a) === runs.get(b) || !beside(a, b)) continue;
      const run = [...runs.get(a), ...runs.get(b)];
      for (const p of run) runs.set(p, run);
    }
    for (const run of new Set(runs.values())) {
      if (run.length < 2) continue;
      const far = run.reduce((f, p) => (Math.abs(p.dx) > Math.abs(f) ? p.dx : f), 0);
      for (const p of run) together.set(p.g, far);
    }
    // A group may only land where it covers nothing it did not cover before: no title under an icon, no tab on top of
    // the next tab, no card of a carousel on top of the one beside it. Where it would, the row around it may slide
    // over whole instead; otherwise it keeps its place. Each one is checked with those before it in place.
    const shifts = kept.filter((m) => m.over), tried = new Set([...open, ...shifts.map((m) => m.el)]);
    const shiftOf = (g, cs, dx) => {
      // One the page moves itself by its translate (a sheet's close button eased in, at 0px once in), placed apart
      // from the rest, moves by whichever of its margins moves it, which leaves that alone (see nudge). Null if neither.
      if (cs.translate !== "none") {
        const was = g.getBoundingClientRect().left;
        for (const [p, sign] of [["margin-left", 1], ["margin-right", -1]]) {
          const props = { [p]: `${(parseFloat(cs.getPropertyValue(p)) || 0) + sign * dx}px` };
          setProp(g, p, props[p], "");
          const moved = Math.abs(g.getBoundingClientRect().left - (was + dx)) < 1;
          unsetProps(g, [p]);
          if (moved) return { props };
        }
        return null;
      }
      // Text-level elements ignore translate, so they are offset in place instead.
      if (cs.display !== "inline") return { props: { translate: `${dx}px 0px` } };
      if (cs.position === "static") return { props: { position: "relative", left: `${dx}px` } };
      return { props: { left: `${(parseFloat(cs.left) || 0) + dx}px` } };
    };
    // A box takes the taps where it lies, words on it or not: one slid over may not lie on a good part of a place to
    // press that it didn't lie on before (a table's cell slid onto the next one took the taps of that one's link).
    const liesOn = (els, list) => list.filter((m) => m.kind === "tap" && !els.some((e) => e.contains(m.node) || m.node.contains(e)) &&
      els.some((e) => [...e.getClientRects()].some((q) => Math.max(0, Math.min(q.right, m.q.right) - Math.max(q.left, m.q.left)) *
        Math.max(0, Math.min(q.bottom, m.q.bottom) - Math.max(q.top, m.q.top)) > 0.25 * m.q.width * m.q.height)));
    for (const g0 of groups) {
      if ([...groups].some((o) => o !== g0 && o.contains(g0))) continue;
      // (A table's cell keeps its column: it doesn't slide, and what slides inside one stays in it.)
      const cell = g0.closest("td, th"), cellBox = cell && cell.getBoundingClientRect();
      const own = items.filter((el) => g0.contains(el)), alone = own.length > 0 && own.every((el) => mates.has(el)) && mates.get(own[0]).item;
      for (let g = g0, steps = 0; g && g !== document.body && steps < 4 && !tried.has(g); g = g.parentElement, steps++) {
        if (cell && g.contains(cell)) { trace(g0, "shift", g, "a table's cell"); break; }
        if (alone && !alone.contains(g)) { trace(g0, "shift", g, "more than its row"); break; }
        tried.add(g);
        const cs = getComputedStyle(g);
        // (One the page moves itself by its translate keeps its place among the rest, which its margins would move too.)
        if (cs.translate !== "none" && !/absolute|fixed/.test(cs.position)) { trace(g0, "shift", g, "page moves it"); break; }
        const r = g.getBoundingClientRect();
        // (A carousel's tall side arrow is narrow, and placed by itself: it moves like any button.)
        if (r.height > 160 && !(r.width <= 64 && /absolute|fixed/.test(cs.position))) { trace(g0, "shift", g, "too tall"); break; }
        if (away(r)) { trace(g0, "shift", g, "past the screen's end"); break; }
        const dx = g === g0 && together.has(g0) ? together.get(g0) : slideOf(r);
        if (Math.abs(dx) < 0.5) break;
        // too wide to fit beside the strip: it keeps its place
        if (r.left + dx < lo - 0.5 || r.right + dx > hi + 0.5) { trace(g0, "shift", g, "too wide"); break; }
        const clip = clipOf(g);  // nor may it slide out of a card that would cut it off
        if (clip && (r.left + dx < clip.left - 0.5 || r.right + dx > clip.right + 0.5)) { trace(g0, "shift", g, "clipped"); break; }
        const card = cardOf(g);  // or out of the one drawn around it
        if (card && (r.left + dx < card.left - 0.5 || r.right + dx > card.right + 0.5)) { trace(g0, "shift", g, "out of its card"); break; }
        if (cell && (r.left + dx < cellBox.left - 0.5 || r.right + dx > cellBox.right + 0.5)) { trace(g0, "shift", g, "out of its cell"); break; }
        // What it might land on: the nearest box around it that spans the way it would go, and all of its height (an
        // icon that hangs below its row reaches the next one). Not words around it: their box takes in all the lines
        // they run over, not the place it would land (a list's next item beside it on its line).
        let scope = g.parentElement;
        for (; scope && scope !== document.body; scope = scope.parentElement) {
          if (/^(inline|contents)$/.test(getComputedStyle(scope).display)) continue;
          const b = scope.getBoundingClientRect();
          if (b.left <= Math.min(r.left, r.left + dx) + 1 && b.right >= Math.max(r.right, r.right + dx) - 1 && b.top <= r.top + 1 && b.bottom >= r.bottom - 1) break;
        }
        const of = items.find((i) => g0.contains(i)), seen = marks(scope || document.body, r.top, r.bottom, of);
        if (!seen) { trace(g0, "shift", g, "too much to read", scope); break; }
        // One laid over the end of words (a "more" on the last line of text held to a few lines) hides them on purpose:
        // slid over alone, it would leave them showing and lie on others, so the words it then lies on make way too.
        const laid = seen.some((m) => m.kind === "text" && !g.contains(m.node) && seen.some((i) => g.contains(i.node) && i.kind !== "tap" && covers(i.q, m.q)));
        const under = liesOn([g], seen);
        // (What is drawn on its controls comes along, not left behind nor placed anew in it, see drawnOn.)
        const drawn = items.filter((i) => g.contains(i)).map((i) => [i, drawnOn(i)]);
        const shift = shiftOf(g, cs, dx);
        if (!shift) { trace(g0, "shift", g, "page moves it"); break; }
        for (const [p, v] of Object.entries(shift.props)) setProp(g, p, v, "");
        let now = marks(scope || document.body, r.top, r.bottom, of);
        // Buttons it lands on beside it on its line, its size or a little bigger (a carousel's page count beside its
        // pause button), come along by as much: they keep their places beside each other, and none ends on another.
        const along = [];
        const unit = { contains: (n) => g.contains(n) || along.some((a) => a.el.contains(n)) };
        if (now && worse(overlaps(seen, unit), overlaps(now, unit))) {
          const q = g.getBoundingClientRect(), sb = (scope || document.body).getBoundingClientRect();
          for (const m of now) {
            if (m.kind !== "tap" || unit.contains(m.node) || m.node.contains(g)) continue;
            const p = m.node, pr = m.q, ps = getComputedStyle(p);
            if (pr.width > 3 * Math.max(q.width, pt(TAP)) || pr.height > 2 * q.height + 8 || ps.translate !== "none" || !covers(q, pr)) continue;
            if (Math.min(pr.bottom, q.bottom) - Math.max(pr.top, q.top) < 0.6 * Math.min(pr.height, q.height)) continue;  // not on its line
            // (Nor one it only lands on, apart from it before: Inven's ▲ took the last of the links in a line of its footer
            // along with it, onto the next. But two laid over the same box, a picture's or a card's, keep their places in
            // it beside each other, however far apart: neither is in a line of the page's.)
            if (Math.max(r.left - pr.right, pr.left - r.right) > pt(TAP) / 2 && !(cs.position === "absolute" && ps.position === "absolute" && p.offsetParent === g.offsetParent)) continue;
            if (pr.left + dx < Math.max(lo, sb.left) - 0.5 || pr.right + dx > Math.min(hi, sb.right) + 0.5) continue;
            const s = shiftOf(p, ps, dx);
            for (const [k, v] of Object.entries(s.props)) setProp(p, k, v, "");
            along.push({ el: p, ...s, with: g });
          }
          if (along.length) now = marks(scope || document.body, r.top, r.bottom, of);
        }
        // Words it lands on may make way, as a title does for an icon beside it: the nearest box around them that
        // can end before the icon does so, if that keeps its height (a title cut short rather than wrapped onto
        // another line).
        const made = [];
        if (now && (laid || worse(overlaps(seen, unit), overlaps(now, unit)))) {
          // (What of it covers them: its words and icons, and its box where that is drawn, as a button's square around
          // its ▲ is.)
          const boxed = painted(cs.backgroundColor) || cs.backgroundImage !== "none" ||
            ["Top", "Right", "Bottom", "Left"].some((k) => parseFloat(cs[`border${k}Width`]) > 0 && painted(cs[`border${k}Color`]));
          const inside = [...now.filter((m) => unit.contains(m.node) && m.kind !== "tap"), ...(boxed ? [{ q: g.getBoundingClientRect() }] : [])];
          const R = both ? dx < 0 : right;  // (beside another window, it came in from the strip it slid away from)
          const edgeOf = R ? Math.min(...inside.map((m) => m.q.left)) - 4 : Math.max(...inside.map((m) => m.q.right)) + 4;
          for (const m of now) {
            if (m.node.nodeType !== Node.TEXT_NODE || unit.contains(m.node) || made.includes(null)) continue;
            const hit = () => {
              const rg = document.createRange();
              rg.selectNodeContents(m.node);
              return [...rg.getClientRects()].some((q) => q.width > 2 && q.height > 2 && inside.some((i) => covers(i.q, q)));
            };
            if (!hit()) continue;  // a box that made way already moved it
            let done = false;
            // Centered words make way all together: the outermost box around them that centers its lines (no taller
            // than half the window, nor holding what slides) gives up twice what they reach past the place, for half of
            // that moves them, and its lines stay centered on one another (Inven's footer, its links centered in lines
            // across the page, its ▲ under the strip at their end: his request, 11-03).
            let c = null;
            for (let b = m.node.parentElement; b && b !== document.body && !b.contains(g) && !along.some((a) => b.contains(a.el)); b = b.parentElement) {
              const bs = getComputedStyle(b);
              if (/^(inline|contents)$/.test(bs.display)) continue;
              if (!centers(bs) || b.getBoundingClientRect().height > windowHeight() / 2) break;
              c = b;
            }
            if (c) {
              const rg = document.createRange();
              rg.selectNodeContents(m.node);
              const qs = [...rg.getClientRects()].filter((q) => inside.some((i) => covers(i.q, q)));
              const px = Math.ceil(2 * (R ? Math.max(...qs.map((q) => q.right)) - edgeOf : edgeOf - Math.min(...qs.map((q) => q.left))));
              const room = px >= 1 && px <= strip.gap + pt(TAP) && makeRoom(c, px, true, false, false, false, R ? "right" : "left");
              if (room && !hit()) { made.push({ el: c, ...room }); done = true; }
              else if (room) unsetProps(c, Object.keys(room.props));
            }
            for (let b = m.node.parentElement, tries = 0; b && b !== document.body && !b.contains(g) && !along.some((a) => b.contains(a.el)) && tries < 4 && !done; b = b.parentElement) {
              const bs = getComputedStyle(b);
              if (/^(inline|contents)$/.test(bs.display)) continue;
              tries++;
              const box = b.getBoundingClientRect();
              const px = R ? box.right - (parseFloat(bs.borderRightWidth) || 0) - (parseFloat(bs.paddingRight) || 0) - edgeOf
                : edgeOf - box.left - (parseFloat(bs.borderLeftWidth) || 0) - (parseFloat(bs.paddingLeft) || 0);
              if (px < 1 || px > strip.gap + pt(TAP)) continue;
              const room = makeRoom(b, px, true, tries === 1 && textOnly(b), false, false, R ? "right" : "left");  // the words' own line may be cut
              if (!room) continue;
              if (hit()) { unsetProps(b, Object.keys(room.props)); continue; }
              made.push({ el: b, ...room });
              done = true;
            }
            if (!done) made.push(null);
          }
          now = made.includes(null) ? null : marks(scope || document.body, r.top, r.bottom, of);
        }
        let takes = now ? liesOn([g, ...along.map((a) => a.el)], now).filter((m) => !under.some((u) => u.node === m.node)) : [];
        const left = drawn.some(([i, parts]) => apart(i, parts));
        // A control at the end of a field (a search bar's button laid over the field's end) would take the field's taps
        // if it slid in alone. The field gives up its end, and the control lands on that new end, clear of the strip.
        // (Naver's AI search button stayed under the strip: sliding it took the search field's taps, 12-19.) Not for
        // another field: two side by side each make their own room, and the row is then given its room once (see
        // forGood). A comment form as DC's had its nickname field give up its end to the password field slid in beside
        // it, the form's room then laid the two over each other and was refused, and the comment box under them stayed
        // under the strip (test/forgood.mjs, since 2.0.23).
        const gave = [];
        const holdsField = (u) => u.matches?.(FIELD) || !!u.querySelector?.(FIELD);
        if (now && takes.length && !left && takes.every((m) => m.node.matches?.(FIELD)) && ![g, ...along.map((a) => a.el)].some(holdsField)) {
          const q = g.getBoundingClientRect(), R = both ? dx < 0 : right;
          let ok = true;
          for (const m of takes) {
            const field = m.node, fr = field.getBoundingClientRect();
            if (Math.min(fr.bottom, q.bottom) - Math.max(fr.top, q.top) < 0.6 * Math.min(fr.height, q.height)) { ok = false; break; }
            const px = Math.ceil(R ? fr.right - (q.left - 4) : (q.right + 4) - fr.left);
            if (px < 1 || fr.width - px < Math.max(pt(TAP) * 2, 80)) { ok = false; break; }
            const room = makeRoom(field, px, true, false, true, true, R ? "right" : "left");
            if (room) { gave.push({ el: field, ...room }); continue; }
            if (!narrowed(field, fr, px, R ? "right" : "left")) { ok = false; break; }
            // (The mark each word was tried with, so the placement puts the field back where the trial checked it.)
            const props = { "max-width": field.style.getPropertyValue("max-width"), "margin-left": field.style.getPropertyValue("margin-left") };
            const held = {};
            for (const p of Object.keys(props)) held[p] = field.style.getPropertyPriority(p);
            gave.push({ el: field, props, held });
          }
          if (ok && gave.length) {
            now = marks(scope || document.body, r.top, r.bottom, of);
            takes = now ? liesOn([g, ...along.map((a) => a.el)], now).filter((m) => !under.some((u) => u.node === m.node)) : [];
          } else ok = false;
          if (!ok || !now || takes.length || worse(overlaps(seen, unit), overlaps(now, unit))) {
            for (const m of gave) unsetProps(m.el, Object.keys(m.props));
            gave.length = 0;
            now = marks(scope || document.body, r.top, r.bottom, of);
            takes = now ? liesOn([g, ...along.map((a) => a.el)], now).filter((m) => !under.some((u) => u.node === m.node)) : [];
          }
        }
        trace(g0, "shift", g, now ? (worse(overlaps(seen, unit), overlaps(now, unit)) ? "new overlap" : "no new overlap") : "words would not make way", scope, along.length ? "along " + along.length : "",
          now && now.filter((m) => !unit.contains(m.node) && now.some((i) => unit.contains(i.node) && covers(i.q, m.q))).map((m) => m.kind + ":" + (m.node.nodeType === 3 ? m.node.data.trim().slice(0, 20) : m.node.localName + "." + String(m.node.className).slice(0, 20))),
          takes.length ? "takes the taps of " + takes.map((m) => m.node.localName + "." + String(m.node.className).slice(0, 20)).join(", ") : "", left ? "drawn apart" : "");
        if (now && !takes.length && !left && !worse(overlaps(seen, unit), overlaps(now, unit)) && !broken(seen, now)) {
          shifts.push({ el: g, ...shift, of: g0 }, ...along);
          for (const m of made) pads.push({ ...m, by: g });  // they make way for it
          for (const m of gave) pads.push({ ...m, by: g });
          break;
        }
        for (const m of made) if (m) unsetProps(m.el, Object.keys(m.props));
        for (const m of gave) unsetProps(m.el, Object.keys(m.props));
        for (const a of along) unsetProps(a.el, Object.keys(a.props));
        unsetProps(g, Object.keys(shift.props));
      }
    }
    part("slides");
    // (One of a list that could not slide over after all takes its room again; one that had none gets room for good, as
    // one of no list does: the reply among Naver Cafe's comments whose words ran on to its buttons.)
    held = anchorNow();
    grew = false;
    for (const [el, pad] of alike) {
      if (!stillStuck(el)) continue;
      if (!pad) { if (asOthers(el, gaveForGood) && forGood(el)) grew = true; continue; }
      if (padded.has(pad.el)) continue;
      putPad(pad);
      trace(el, "pad", pad.el, "taken again: it can't slide over");
      pads.push(pad);
      padded.add(pad.el);
    }
    if (!ahead && grew) keepAnchor(held);
    // Room that ends some of its row's colors before the strip (see colorsOf), or that parts the buttons on its line, is
    // taken after all for a control that could not slide over: it can be pressed, the colors ending as they did before
    // they were watched, a row of page numbers going on to a second line. What slid over inside
    // that room gives its place back, the room bringing it in as well (it would move twice), or the room isn't taken.
    held = anchorNow();
    grew = false;
    const gaveUp = (row) => gaveForGood(row) || pads.some((m) => m.poor && row.contains(m.el));
    for (const [el, { row, props, gap, good, ended }] of [...cutting].sort(([a], [b]) => matesLast(a, b))) {
      if (!stillStuck(el) || padded.has(row) || insets.has(row) || !asOthers(el, gaveUp)) continue;
      const inner = shifts.filter((s) => row.contains(s.el)), made = pads.filter((m) => m.by && inner.some((s) => s.el === m.by));
      for (const s of [...inner, ...made]) unsetProps(s.el, Object.keys(s.props));
      for (const [p, v] of Object.entries(props)) setProp(row, p, v, "");
      if (stillStuck(el) || inner.some((s) => [s.el, ...s.el.querySelectorAll(CONTROL)].some((c) => c.matches(CONTROL) && stuckControl(c)))) {
        unsetProps(row, Object.keys(props));
        for (const s of [...inner, ...made]) putPad(s);
        continue;
      }
      for (const s of [...inner, ...made]) { const list = s.by ? pads : shifts; list.splice(list.indexOf(s), 1); }
      trace(el, good ? "room for good" : "pad", row, ended ? "ended, taken: it can't slide over" : "colors cut short or buttons parted, taken: it can't slide over");
      if (good) { roomFor(row, props, gap, el); grew = true; }
      else { pads.push({ el: row, props, of: el, poor: true }); padded.add(row); }
    }
    if (!ahead && grew) keepAnchor(held);
    // Room that hides some of its row (see gone) is the last resort, for a control nothing else brought in: the page
    // itself hides those on a phone that narrow, and the control can be pressed.
    for (const [el, { row, again }] of [...lossy].sort(([a], [b]) => matesLast(a, b))) {
      if (!stillStuck(el) || padded.has(row) || !asOthers(el, gaveUp)) continue;
      const room = again();
      if (!room) continue;
      trace(el, "pad", row, "hiding some of it: nothing else brings it in");
      pads.push({ el: row, ...room, of: el, poor: true });
      padded.add(row);
    }
    // Room is made once on the way in from the strip. A row that made room for one control may lie inside a box that
    // made room for another after it (Apple's nav bar: its list of links padded for the bag, then the bar holding the
    // list ended before the strip for the menu button laid against the bar's end), and what is in the row then moves
    // twice, by its own room and the box's: the search and bag buttons landed a strip's width short of the menu button
    // (his recording, 11-02). So do the rows that made room and the groups that slid over inside a box given room for
    // good at this look, as the last thing for a control nothing else brought in: DC's comment form narrowed its
    // password field and slid its submit button over for themselves, then ended before the strip for good for its
    // comment box, too wide for either, and the two stood a strip's width short of where the form's room alone put them
    // until the next look did so a second later (his recording, 12-09: "그 마지막으로 깔끔하게 된게 맞는거임 중간에
    // 줄어들어있는게 이상한거"). Such a row gives its room back, and such a group its place, if what it brought in stays
    // in with the box's room alone, its words as they were, and nothing in it lands on anything else or goes.
    const grown = [...roomed.keys()].filter((row) => !had.has(row));
    const around = (el) => {
      const o = pads.find((p) => !p.by && p.el !== el && p.el.contains(el));
      return o ? o.el : grown.find((row) => row !== el && roomed.has(row) && row.contains(el)) || null;
    };
    const asBefore = (m, box) => stays.has(m.el) && stays.has(box);  // (weighed as the two were put in place)
    // (In a pass, too, what stands already inside a row it gives room: a field with room for the button that clears it
    // had room twice as a "cancel" came in beside it, that button a strip's width too far in until the next look.)
    const stands = new Set(ahead ? movers.filter((m) => m.el.isConnected && around(m.el)) : []);
    for (const m of [...pads, ...[...stands].filter((m) => !m.over)]) {
      if (m.by || !around(m.el) || asBefore(m, around(m.el))) continue;
      const b = m.el.getBoundingClientRect(), seen = marks(m.el, b.top, b.bottom, m.of);
      if (!seen) continue;
      const kept = wrapped(m.el), out = stands.has(m) ? stuckControl : stillStuck;
      const inside = (stands.has(m) ? [...m.el.querySelectorAll(CONTROL)] : items.filter((el) => m.el.contains(el) || el.contains(m.el))).filter((el) => !out(el));
      unsetProps(m.el, Object.keys(m.props));
      const a = m.el.getBoundingClientRect(), now = marks(m.el, a.top, a.bottom, m.of);
      const back = !!now && inside.every((el) => !out(el)) && kept.every(unchanged) && !worse(overlaps(seen, null, true), overlaps(now, null, true)) &&
        !broken(seen, now) && !shrunk(seen, now) && !gone(seen, now);
      trace(m.el, "pad", m.el, back ? "given back: a box around it made room" : "kept: a box around it made room, not enough");
      if (back) { const list = stands.has(m) ? movers : pads; list.splice(list.indexOf(m), 1); padded.delete(m.el); continue; }
      putPad(m);
    }
    // So does a row given room for good at an earlier look, while the box around it was no row to make room: Apple's
    // list of links stood tall under the search opened over the bar, its bag button still fading out, and once the bar
    // was a row again the buttons moved twice for good. (Only if it stays as tall: the page around it would move.)
    for (const [row, props] of [...roomed]) {
      if (!row.isConnected) { unroom(row); continue; }
      if (!pads.some((o) => !o.by && o.el !== row && o.el.contains(row) && !(stays.has(o.el) && had.has(row)))) continue;
      const b = row.getBoundingClientRect(), seen = marks(row, b.top, b.bottom);
      if (!seen) continue;
      const kept = wrapped(row);
      const inside = [...row.querySelectorAll(CONTROL)].filter((el) => !stuckControl(el));
      unsetProps(row, Object.keys(props));
      const a = row.getBoundingClientRect(), now = marks(row, a.top, a.bottom);
      const back = !!now && Math.abs(a.height - b.height) < 1 && inside.every((el) => !stuckControl(el)) && kept.every(unchanged) &&
        !worse(overlaps(seen, null, true), overlaps(now, null, true)) && !broken(seen, now) && !shrunk(seen, now) && !gone(seen, now);
      trace(row, "room for good", row, back ? "given back: a box around it made room" : "kept: a box around it made room, not enough");
      if (back) { unroom(row); continue; }
      for (const [p, v] of Object.entries(props)) setProp(row, p, v, "");
    }
    // (A group goes back with the buttons that came along with it and the words that made way for it.)
    for (const s of [...shifts, ...[...stands].filter((m) => m.over)]) {
      const stood = stands.has(s), [over, rowsBy] = stood ? [movers, movers] : [shifts, pads], out = stood ? stuckControl : stillStuck;
      const box = !s.with && over.includes(s) && around(s.el);
      if (!box || asBefore(s, box)) continue;
      const mine = [s, ...over.filter((o) => o.over !== false && o.with === s.el)], made = rowsBy.filter((m) => m.by === s.el);
      const r = s.el.getBoundingClientRect(), seen = marks(box, r.top, r.bottom, s.el);
      if (!seen) continue;
      const inside = (stood ? mine.flatMap((o) => [...(o.el.matches(CONTROL) ? [o.el] : []), ...o.el.querySelectorAll(CONTROL)]) : items.filter((el) => mine.some((o) => o.el.contains(el)))).filter((el) => !out(el));
      for (const o of [...mine, ...made]) unsetProps(o.el, Object.keys(o.props));
      const now = marks(box, r.top, r.bottom, s.el);
      const back = !!now && inside.every((el) => !out(el)) && !worse(overlaps(seen, null, true), overlaps(now, null, true)) && !broken(seen, now) && !gone(seen, now);
      trace(s.el, "shift", s.el, back ? "given back: a box around it made room" : "kept: a box around it made room, not enough");
      if (back) {
        for (const o of mine) over.splice(over.indexOf(o), 1);
        for (const m of made) rowsBy.splice(rowsBy.indexOf(m), 1);
        continue;
      }
      for (const o of [...mine, ...made]) putPad(o);
    }
    // (What stays is left on, but where it holds a carousel.)
    const off = new Set(), slidesIn = [...carousels, ...ends.keys()];
    const takeOff = (m) => { if (!off.has(m)) { off.add(m); unsetProps(m.el, Object.keys(m.props)); } };
    for (const m of shifts) if (!stays.has(m.el) || slidesIn.some((c) => m.el.contains(c))) takeOff(m);

    // A carousel gets room past the strip at its far end, so its last ones can be swiped fully inside, and one that
    // snaps lines things up with the clear part of the screen rather than its edge. One in a bar that now ends before
    // the strip for good needs none. The room follows where the carousel lies: given for where it no longer lies, it is
    // taken back at the next look; and none is given while it lies past the screen's ends (slid away with a panel of the
    // page, or laid out before the page settled), its ends not where they will be. (Naver's home gave its row of
    // services room at its start while the row lay past the screen's left end, its panel sliding in, and the row kept a
    // strip's width of space before its first link.)
    for (const m of pads) if (m.by && (!stays.has(m.el) || slidesIn.some((c) => m.el.contains(c)))) takeOff(m);
    // (Beside another window, at either end that lies under a strip.)
    const endsOf = (b) => (both ? [true, false] : [right]).map((R) => [R, Math.min(strip.gap, R ? b.right - hi : lo - b.left)]).filter(([, px]) => px >= 1);
    for (const [c, { want, props }] of ahead ? [] : [...ends]) {
      // (One taken out of the page gives its room back too: put in again with it, as a page that keeps its panels
      // does, it was given the room once more on top of that, a strip's width wider each time.)
      if (!c.isConnected) { unsetProps(c, props); ends.delete(c); continue; }
      const b = c.getBoundingClientRect(), now = endsOf(b);
      if (framed(c) || away(b) || goesAlong(c, goneBy) || (now.length === want.length && now.every(([R, px], i) => want[i][0] === R && Math.abs(want[i][1] - px) < 1))) continue;
      unsetProps(c, props);
      ends.delete(c);
    }
    for (const c of carousels) {
      if (ends.has(c) || insets.has(c)) continue;  // (room it was given for good lets its last ones in already)
      const b = c.getBoundingClientRect();
      if (away(b)) continue;
      const want = endsOf(b), props = [];
      for (const [R, px] of want) {
        const made = makeRoom(c, px, true, false, false, false, R ? "right" : "left");
        if (!made) continue;
        const snap = R ? "scroll-padding-right" : "scroll-padding-left";
        setProp(c, snap, `${(parseFloat(getComputedStyle(c).getPropertyValue(snap)) || 0) + px}px`, "");
        props.push(...Object.keys(made.props), snap);
      }
      if (props.length) ends.set(c, { want, props });
    }

    part("taken again");
    // Back to the page's own layout, then in place for good. A group that slides over carries the rows inside it along,
    // so those no longer make room as well (they would move twice).
    const rows = pads.filter((m) => !shifts.some((s) => s.el.contains(m.el)));
    for (const m of pads) if (!stays.has(m.el) || !rows.includes(m)) takeOff(m);
    for (const m of [...rows, ...shifts]) {
      if (!stays.has(m.el) || off.has(m)) putPad(m);
      movers.push({ el: m.el, props: m.props, held: m.held, row: rows.includes(m) && !m.by, of: m.of, over: shifts.includes(m), with: m.with, by: m.by, poor: m.poor, colors: m.colors, heldStill: bodyFixed() });
    }
    // What lies in a group, or is laid apart in a row and hangs out of it, comes in with it as that is put in place. Its
    // words, pictures and player were measured before that, and given room of their own where they lay under the strip:
    // those that are clear of it without that now give it back, or they would stand a strip's width too far in.
    const justPlaced = new Set([...[...rows, ...shifts].map((m) => m.el).filter((el) => !stays.has(el)), ...[...roomed.keys()].filter((row) => !had.has(row))]);
    held = justPlaced.size ? anchorNow() : null;
    grew = false;
    for (const el of justPlaced) for (const [box] of blocksIn(el, insets)) {
      if (box === el || !lineRoom.has(box)) continue;
      let along = shifts.some((m) => m.el === el);
      for (let p = box; p !== el && !along; p = p.parentElement) along = /absolute|fixed/.test(getComputedStyle(p).position);
      const r = box.getBoundingClientRect(), names = lineRoom.get(box);
      if (!along || hidden(r.left, r.right)) continue;
      const room = names.map((p) => [p, box.style.getPropertyValue(p), box.style.getPropertyPriority(p)]);
      unsetProps(box, names);
      const q = box.getBoundingClientRect(), back = !hidden(q.left, q.right);
      trace(box, "room for good", box, back ? "given back: it came in with a box around it" : "kept: it came in with a box around it, not enough");
      if (back) { unroom(box); grew = true; }
      else for (const [p, v, mark] of room) setProp(box, p, v, mark);
    }
    if (!ahead && grew) keepAnchor(held);
    for (const el of justPlaced) {
      if (hanging(el)) hung.add(el);
      else hung.delete(el);
    }
    // What opens out of those rows and groups, or out of a bar ended at the strip (see fitOuts).
    if (!ahead && !both) {
      const found = new Set(), walked = new Set();
      for (const box of outs.keys()) if (!box.isConnected) outs.delete(box); else if (!goesAlong(box, goneBy)) found.add(box);
      outsRows = new Set([...movers.map((m) => m.el), ...roomed.keys(), ...[...bars].filter((b) => !pages.has(b))].filter((row) => row.isConnected && fixed.has(row) && near(row.getBoundingClientRect()) && !goesAlong(row, goneBy)));
      for (const row of outsRows) for (const box of apartIn(row, walked)) found.add(box);
      outsSeen.clear();
      fitOuts(watchOuts(found), true);
    }
    // (What each is like with all of the look's changes in place, see asIs. A pass leaves what the look before it noted.)
    for (const [row, was] of early) if (was.colors === undefined) early.set(row, asIs(row, was.of));
    const yards = new Map();
    for (const m of movers) {
      if (!ahead || m.colors === undefined) m.colors = m.row && m.of && coming() ? colorsIn(m.of, m.el) : undefined;
      if (!m.lay) m.lay = layOf(m, yards);
    }
    for (const [el, at] of cameAt) { const r = el.getBoundingClientRect(); if (!hidden(r.left, r.right)) cameFrom.set(el, at); }
    if (!ahead) leftUnder = new Map([...[...leftUnder].filter(([el]) => el.isConnected && goesAlong(el, goneBy)), ...[...underNow()].filter(([el]) => !goesAlong(el, goneBy))]);
    part("placed");
    if (parts) dbg.parts.push([Math.round(scrollY), ahead ? "pass" : "look", items.length, parts.ms]);
  }

  // ---------- what opens out of a row ----------

  // A list or a window opened out of a row that has room, or of a group that went over, is laid against the end of it
  // or of a button in it, and goes over with it. One nearly as wide as the screen then ran past the screen's other end.
  // Google's home opens the reader's account in a window 424 wide, or as wide as the screen less 8 where that is less.
  // Safari counts the part shown there (382), and the window opened 374 wide, all of it beside the strip; then a look
  // had it count the whole screen, as the page's other sizes do (see wholeScreen), and it stood 424 wide, its left end
  // and the reader's picture on it 46 past the screen's edge (his recording, 12-26: "저 프로필은 문제있음"). So what our
  // room sent past that edge is laid out in the part shown, as what is on a bar ended at the strip is (see clearBar):
  // its own limits count that part, as Safari has them. One that has none, or isn't in by them, goes back toward the
  // strip where there is room for all of it, or is no wider than what shows. What the page laid past the edge itself
  // stays there, and so does one whose words or pictures would stick out of it, as it stands in Safari without us. All
  // of this as a look ends, for one that doesn't show yet too, and in the frame such a box comes in, shows, moves or
  // grows in.
  const outs = new Map();           // box -> { of, props }: what of ours was on the boxes around it then, and what it was given
  let outsRows = new Set();         // the rows, groups and bars the last look went through for them
  const outsSeen = new Set();       // the boxes found there, and since
  const outsFolded = new WeakSet(); // of those, the ones not laid out yet: what is laid apart in them is found as they show
  let outsWatched = new WeakSet();  // the boxes whose size is watched
  const pagesOwn = new WeakMap();   // box -> where it lay, past the edge without us as well
  const outsTried = new WeakMap();  // box -> when it was lately seen to outside a look
  const oursAround = (el) => { const out = []; for (let a = up(el); a && a !== document.body; a = up(a)) if (fixed.has(a)) out.push(a); return out; };
  // What is laid apart in a box, or is that box (one still narrow may grow: a search field, as it is tapped); and what
  // isn't laid out yet, whole, not gone through (a page's menus, a thousand links folded away in its header). (Not a
  // picture: held narrower it would only be squeezed.)
  const isApart = (e) => getComputedStyle(e).position === "absolute" && !e.matches("img, picture, video, canvas");
  function apartIn(el, walked = new Set()) {
    const out = [], most = walked.size + 3000;
    const walk = (e) => {
      if (e.offsetWidth === undefined || walked.has(e) || walked.size > most) return;  // (a drawing has none)
      walked.add(e);
      if (!e.offsetWidth && !e.getClientRects().length && getComputedStyle(e).display !== "contents") { outsFolded.add(e); out.push(e); return; }
      if (isApart(e)) out.push(e);
      if (writes(e)) return;
      for (const root of e.shadowRoot ? [e.shadowRoot, e] : [e]) for (let c = root.firstElementChild; c; c = c.nextElementSibling) walk(c);
    };
    walk(el);
    return out;
  }
  // Where a box would lie without what of ours is on these boxes around it.
  function withoutOurs(around, box) {
    const was = around.map((a) => [a, Object.entries(fixed.get(a)).map(([p, [value, priority]]) => [p, value, priority, a.style.getPropertyValue(p), a.style.getPropertyPriority(p)])]);
    const put = (a, p, value, priority) => { if (value) a.style.setProperty(p, value, priority); else a.style.removeProperty(p); };
    for (const [a, list] of was) { freeze(a); for (const [p, value, priority] of list) put(a, p, value, priority); }
    const r = box.getBoundingClientRect();
    for (const [a, list] of was) for (const [p, , , value, priority] of list) put(a, p, value, priority);
    return r;
  }
  function fitOuts(boxes, look = false) {
    const { lo, hi } = clearBand(), right = strip.side === "right", wide = hi - lo, seen = new Set();
    // How far one runs past the screen's other end, and how far it ends from the strip.
    const past = (r) => (right ? lo - r.left : r.right - hi), free = (r) => (right ? hi - r.right : r.left - lo);
    const see = (box) => {
      if (seen.has(box)) return;
      seen.add(box);
      const was = outs.get(box);
      let r = box.getBoundingClientRect();
      if (!was && (r.width <= third() || past(r) <= 0.5)) return;  // (as wide as a list or a window)
      const around = oursAround(box), of = around.map((a) => Object.entries(fixed.get(a)).map(([p, [, , ours]]) => p + ours).join()).join();
      if (was) {
        if (around.length && was.of === of && past(r) <= 0.5) return;  // (in, and nothing around it changed)
        outs.delete(box);
        quiet(box, () => unsetProps(box, was.props));
        r = box.getBoundingClientRect();
      }
      // (One that reaches under the strip as well lies across the page, a color behind it.)
      if (!around.length || r.width <= third() || past(r) <= 0.5 || free(r) < -0.5) return;
      // What is laid apart in a window comes in with it, the window first, or stays with it.
      const outer = [];
      for (let a = up(box); a !== around[around.length - 1]; a = up(a)) if (a.offsetWidth > third() && isApart(a)) outer.unshift(a);
      if (outer.length) {
        watchOuts(outer);
        for (const o of outer) see(o);
        r = box.getBoundingClientRect();
        if (past(r) <= 0.5 || outer.some((o) => past(o.getBoundingClientRect()) > 0.5)) return;
      }
      const at = [Math.round(r.left), Math.round(r.right), of].join();
      if (pagesOwn.get(box) === at) return;
      // (One the page moves in every frame, or takes ours off again each time, is the page's until the next look.)
      if (!look) {
        const now = performance.now(), lately = (outsTried.get(box) || []).filter((t) => now - t < 1000);
        if (lately.length >= 5) return;
        outsTried.set(box, [...lately, now]);
      }
      if (carouselOf(box)) return;
      const kept = -past(withoutOurs(around, box));  // (what the page has it keep from that end)
      if (kept < -0.5) { pagesOwn.set(box, at); return; }
      const props = quiet(box, (cs) => hold(box, r, cs, kept));
      if (props) outs.set(box, { of, props });
    };
    // (A window that rolls open as it is brought in goes on doing so: only a transition of what is set here is held.)
    const quiet = (box, fn) => {
      const cs = getComputedStyle(box), was = frozen;
      if (!/all|width|translate|margin/.test(cs.transitionProperty) || !/[1-9]/.test(cs.transitionDuration)) frozen = null;
      try { return fn(cs); } finally { frozen = was; }
    };
    // What brings one in, tried in turn: what it was given, or null.
    const hold = (box, r, cs, kept) => {
      const had = new Set(Object.keys(fixed.get(box) || {})), sticksOut = () => box.scrollWidth - box.clientWidth, stuck = sticksOut();
      const given = () => Object.keys(fixed.get(box) || {}).filter((p) => !had.has(p));
      const put = (p, value) => { if (!had.has(p)) setProp(box, p, value); return box.getBoundingClientRect(); };
      let a = put("--duowide-vw", `${wide / 100}px`), coming = false;
      if (a.width > r.width - 0.5) { unsetProps(box, given()); a = r; }
      if (past(a) > 0.5) {
        const keep = Math.max(0, Math.min(8, a.width > wide ? free(a) : Math.min(kept, (wide - a.width) / 2)));
        if (a.width > wide) a = put("max-width", `${wide - 2 * keep - besides(cs)}px`);
        if (a.width > wide + 0.5) a = put("min-width", "0px");
        coming = onTheirWay().some((e) => e.contains(box));  // (where it ends up can't be read until it is there)
        if (past(a) > 0.5 && !coming && !had.has("translate")) {
          nudge(box, right ? lo + keep - a.left : hi - keep - a.right);
          a = box.getBoundingClientRect();
        }
      }
      const props = past(a) <= 0.5 && free(a) >= -0.5 && sticksOut() <= stuck + 1 ? given() : null;
      if (!props) unsetProps(box, given());
      if (!props && coming) refixAllSoon();
      if (dbg && dbg.trace) dbg.trace.push([box, "opened out", props ? "in: " + props.join(" ") : coming ? "on its way" : "would not come in"]);
      return props;
    };
    for (const box of boxes) see(box);
  }
  function watchOuts(boxes) {
    for (const box of boxes) {
      outsSeen.add(box);
      if (!outsWatched.has(box)) { outsWatched.add(box); outSizes.observe(box); }
    }
    return boxes;
  }
  // What is to be seen to in a box found: itself, laid apart; or, folded away until now, what is laid apart in it.
  const outsOf = (box) => {
    if (!outsFolded.has(box)) return isApart(box) ? [box] : [];
    if (!box.getClientRects().length) return [];
    outsFolded.delete(box);
    return apartIn(box);
  };
  // Outside a look, in the frame at hand. (Its sizes in vw count the whole screen from the first frame on, as they
  // would from the next look on.)
  function fitOutsNow(boxes) {
    if (!boxes.length || !strip || strip.side === "both" || !document.body || passing()) return;
    frozen = new Map();
    try {
      for (const box of boxes) wholeWidth(box.style);
      fitOuts(watchOuts(boxes));
    } finally { thaw(); }
    if (changes) changes.takeRecords();  // its own restyling
  }
  const outSizes = new ResizeObserver((entries) => {
    awaited++;
    requestAnimationFrame(() => { awaited--; });
    fitOutsNow([...new Set(entries.flatMap(({ target }) => (target.isConnected ? outsOf(target) : [])))]);
  });
  // What comes into a box with ours on it, or on one around it; and what was found, as the page changes anything on it
  // or on a box around it (a menu kept past the page's edge, or folded away in a box of no size, until a class opens it).
  const outsNew = new Set(), outsAnew = new Set();
  let outsFrame = false;
  function newOuts(records) {
    if (strip.side === "both") return;
    const rows = [...outsRows];
    let last = null, inOurs = false;
    for (const rec of records) {
      const t = rec.target;
      if (rec.type === "attributes") {
        if (outsSeen.size && !outsAnew.has(t) && rows.some((row) => row.contains(t) || t.contains(row))) outsAnew.add(t);
        continue;
      }
      if (!rec.addedNodes.length) continue;
      if (t !== last) { last = t; inOurs = fixed.has(t) || oursAround(t).length > 0; }
      if (inOurs) for (const n of rec.addedNodes) if (n.nodeType === Node.ELEMENT_NODE && !n.hasAttribute(MARK)) { outsNew.add(n); outsRows.add(t); }
    }
    if (outsFrame || !(outsNew.size + outsAnew.size)) return;
    outsFrame = true;
    beforeDrawn(() => {
      outsFrame = false;
      const came = [...outsNew].filter((n) => n.isConnected), anew = [...outsAnew], walked = new Set();
      outsNew.clear();
      outsAnew.clear();
      if (!strip || strip.side === "both" || !document.body || passing()) return;
      const found = anew.length ? [...outsSeen].filter((box) => anew.some((t) => t.contains(box))) : [];
      fitOutsNow([...new Set([...came.flatMap((n) => apartIn(n, walked)), ...found.flatMap(outsOf)])]);
    });
  }

  // ---------- watching ----------

  let changes = null;        // watches the page for new parts and switched classes
  let refixTimer = 0, fullTimer = 0, lastScroll = -Infinity, movedAt = -Infinity, lastFull = -Infinity, touching = false, touchedAt = -Infinity;  // (movedAt: when the page last moved, other than by its own jump or our hold, see watch)
  const refixSoon = (ms = 250) => { clearTimeout(refixTimer); refixTimer = setTimeout(() => refix(false), ms); };
  // Looking the page over lays it out a few times, which would hitch a scroll in motion: it waits until the page is
  // still and no finger is on it. A page that keeps changing (tickers, live scores) gets looked at once a second at
  // most, and once in a while rather than never. The first look comes as soon as the page is still: an article's
  // lines given room only a second after it showed would be seen to re-wrap.
  // Nor while something is typed: a search's suggestions, put in anew with each letter, had the page behind them looked
  // over once a second, the letters waiting a tenth of a second or more each time (his recording, 12-27, of Google's
  // search). It waits for him to stop a moment; what comes in meanwhile is put in place as it does.
  let typedAt = -Infinity;  // when something was last typed
  function refixAllSoon(ms = 300) {
    if (fullTimer) return;
    fullTimer = setTimeout(function run() {
      const now = performance.now();
      const wait = Math.max(touching ? 250 : 250 - (now - lastScroll), lastFull + 1000 - now, typedAt + 700 - now);
      if (wait > 0) { fullTimer = setTimeout(run, wait); return; }
      fullTimer = 0;
      refix(true);
    }, ms);
  }

  // Words fitted outside a look: not those in a bar (fitted with it at the look; a fixed box that is the page itself is
  // the page), in a carousel or hidden.
  const wordsIn = (el) => {
    for (let e = el; e && e !== document.body; e = e.parentElement) if (!pages.has(e) && getComputedStyle(e).position === "fixed") return false;
    return !carouselOf(el) && (shows(el) || waitsThere(el));
  };
  const shows = (el) => !(el.checkVisibility && !el.checkVisibility({ visibilityProperty: true }));
  // Whether one hidden for now (visibility) holds its place among the rest: its words are given their room there already,
  // as those of one faded out are. A page may keep a part hidden until its script has come (Microsoft's, a box of its
  // own kind until that is known), or a tab's page until it is pressed, and nothing tells of its showing: its words ran
  // on under the strip and wrapped anew at the next look, up to a second later (12-27). So does one rolled up besides
  // (see rolledUp).
  const waitsThere = (el) => {
    if (!el.checkVisibility()) return false;  // (not laid out at all)
    for (let e = el; e && e !== document.body; e = up(e)) {
      if (/absolute|fixed/.test(getComputedStyle(e).position)) return false;
    }
    return true;
  };
  // How far a box's own style moves it sideways, and how much larger it draws it; and whether one moved by that much
  // would lie within the screen without.
  const overBy = (e, cs, w) => {
    const [part, px] = (cs.translate && lengthPercent(cs.translate.split(/\s+(?![^(]*\))/)[0])) || [0, 0], m = new DOMMatrixReadOnly(cs.transform);
    return [m.e + part * w + px, m.a * (parseFloat(cs.scale) || 1)];
  };
  const fromPlace = (r, x) => Math.abs(x) > 12 && r.left - x > -1 && r.right - x < strip.full + 1;
  // A box on its way somewhere (a tab's page sliding in as it shows, a card drawn up to its size): where what it holds
  // ends up can't be read until it is there, and room is for good. Not one that only rises or fades into place, or is
  // off by less than what words keep from the strip; nor one put in its place by a shift of its own (left: 50%, and
  // half of itself back), without which it would lie past the page's edge; nor what moves on and on, as a ticker does.
  const offPlace = (e) => {
    const r = e.getBoundingClientRect(), w = e.offsetWidth || r.width, [x, scale] = overBy(e, getComputedStyle(e), w);
    return fromPlace(r, x) || Math.abs(scale - 1) * w / 2 > 12;
  };
  // The page, or a wide part of it, gone over past a side of the screen as a whole, a menu opened beside it: each such
  // box with how far. What it shows elsewhere goes with it as it lies, and is decided once it is back: looked at there,
  // the page's buttons lost their room and its lines ran on as the menu opened, and got it back as it closed (12-27).
  // Not what the page keeps beside itself and so brings in, a menu laid out past its edge: that is there to be used. (By
  // more than a button's width: a row laid a little past the edge for good is no such page.)
  function goneOver() {
    const out = [];
    let level = [document.body];
    for (let depth = 0; depth < 6 && level.length; depth++) {
      const next = [];
      for (const e of level) {
        if (!inLayout(e) || !(e.offsetWidth >= strip.full / 2)) continue;
        const cs = getComputedStyle(e), laid = cs.position === "relative" ? parseFloat(cs.left) || 0 : 0;
        if (laid || cs.transform !== "none" || (cs.translate && cs.translate !== "none")) {
          const r = e.getBoundingClientRect(), x = overBy(e, cs, e.offsetWidth)[0] + laid;
          if (Math.abs(x) > pt(TAP) && fromPlace(r, x) && (r.left < -12 || r.right > strip.full + 12)) { out.push([e, x]); continue; }
        }
        if (next.length < 60) next.push(...e.children);
      }
      level = next;
    }
    return out;
  }
  const goesAlong = (el, goneBy) => goneBy.some(([box, x]) => { if (!box.contains(el)) return false; const r = el.getBoundingClientRect(); return r.right - x > 0 && r.left - x < strip.full; });
  function onTheirWay() {
    return document.getAnimations().filter((a) => {
      if (a.playState !== "running" || !a.effect || !a.effect.target || a.effect.pseudoElement) return false;
      const t = a.effect.getComputedTiming();
      return t.endTime - (t.localTime || 0) < 3000 && (offPlace(a.effect.target) || a.effect.getKeyframes().some((k) => Object.keys(k).some((p) => /width|left|right/i.test(p))));
    }).map((a) => a.effect.target);
  }
  // Set aside in the frame it comes in or shows in, for the page to slide it into place from there.
  const setAside = (n) => n.nodeType === Node.ELEMENT_NODE && [n, ...[...n.children].slice(0, 20)].some(offPlace);
  // A finger on the page, or the page still gliding.
  const moving = () => touching || performance.now() - lastScroll < 250;
  // A control the last look found hidden under the strip, shown again as the page changes, has the page looked over at
  // once, before Safari draws it: what the page showed in its place meanwhile had room of its own, or none. (Not as a
  // transition of its style starts: Apple's bar was then still half its menu, and the look gave its buttons room that
  // left the menu button under the strip for a second.)
  function seenAgain() {
    if (!strip || !unseen.size || ![...unseen].some((el) => el.isConnected && !(el.checkVisibility && !el.checkVisibility({ visibilityProperty: true })))) return;
    if (moving() || performance.now() - typedAt < 700) refixAllSoon(); else refix(true);  // (put in place by themselves then, see fitStuck)
  }
  // How far down the window what shows ends, and a little more: Safari's bars, laid over the page, may grow back or
  // shrink away as it scrolls. (And how far up it starts, less as much.)
  const belowShown = () => Math.max(windowHeight(), window.visualViewport ? visualViewport.offsetTop + visualViewport.height : 0) + windowHeight() / 4;
  const aboveShown = () => Math.min(0, window.visualViewport ? visualViewport.offsetTop : 0) - windowHeight() / 4;
  // A pass of the look's over part of the page that does not show, past `edge` (a height in the window): below it going
  // down, above it going up; its controls over `span`, its lines of words over `words`. What reaches past `edge` into
  // what shows is left as it is.
  const pastShown = (up, edge, span, words = span) => ({ up, edge, span, words, clear: (r, slack = 0) => (up ? r.bottom <= edge + slack : r.top >= edge - slack) });
  const belowPass = (below = belowShown()) => pastShown(false, below, [below, below + 3 * windowHeight()], [below, 6 * windowHeight()]);

  // A page scrolled on past the screens the last look covered brought its words up under the strip, and they came in
  // only once it stopped: a long glide down an article, its paragraphs running past the strip for seconds (his GitHub
  // page, 11-02). Going down, the lines a few screens on are fitted as it goes, a couple of screens at a time, all of
  // them below what shows, so nothing that shows changes while the page moves. Not going up: room given above what
  // shows pushes it down, and holding it where it was takes a scroll, which a glide would lose ground to. Above, the
  // page is put in place while it stands still instead (see moveAbove).
  let aheadFrame = 0;
  function fitAhead() {
    if (aheadFrame) return;
    aheadFrame = requestAnimationFrame(() => {
      aheadFrame = 0;
      if (!strip || !document.body || passing()) return;
      frozen = new Map();
      try { fitLines(clearBand(), wordsIn, belowPass()); } finally { thaw(); }
      if (changes) changes.takeRecords();  // its own restyling
    });
  }

  // Going down, the controls a few screens on are put in place as the page goes too, as the words are, so that they come
  // into view where they will stay: a comment's column of buttons stood under the strip as the comments scrolled up into
  // view, then over the words beside it, and slid in only once the glide had ended and the look came (his word, 12-08:
  // "느린게 그 하트랑 그게 옮겨지는게 느리단거"). Only what lies below the part shown, and what is in place already stays
  // as it is; the page isn't scrolled. A pass that would change anything that shows, or touch a box that starts above
  // what shows, is put back whole: the look does that part once the page stops. A frame after the words' pass, and not
  // on a page whose look takes long, which would hitch the glide (Naver's home, a quarter of a second).
  let movesFrame = 0, lookMs = 0;
  function moveAhead() {
    if (movesFrame || lookMs > 80) return;
    movesFrame = requestAnimationFrame(() => {
      movesFrame = requestAnimationFrame(() => {
        movesFrame = 0;
        // A full look can finish while the two frames are pending. Use its current cost before measuring boxes.
        if (lookMs > 80 || !strip || strip.side === "both" || !document.body || passing()) return;
        const t0 = performance.now(), y = scrollY, pass = belowPass(), shown = shownBoxes();
        const { kept, why, boxes } = tryPass(pass, (touched) => {
          const above = touched.find((el) => !pass.clear(el.getBoundingClientRect(), 0.5));
          const moved = above ? null : shown.find(([el, q]) => !sameBox(el, q, pass));
          return above ? "touched above " + nameOf(above) : moved ? "moved " + nameOf(moved[0]) : "";
        });
        if (kept) lookedOver(y + pass.span[0], y + pass.span[1]);
        if (dbg && dbg.ahead) dbg.ahead.push([Math.round(scrollY), Math.round(pass.edge), kept, boxes, why, Math.round(performance.now() - t0)]);  // tests: what each pass kept, why not, how long
      });
    });
  }

  // Above the screens a look covered, the page is put in place while it stands still, a few screens at a time from
  // there up to its top, each time held where it was in the same frame, as a look holds it (see keepAnchor): opened
  // partway down (a link to one comment, Safari loading a page again where it had been read) and then scrolled back up
  // past those screens, a page brought its comments' buttons up under the strip, and they slid in only once it had
  // stopped and the next look came (12-09, his word on putting them in place going up as well: "해놓는게 맞을듯?"). A
  // pass that would change what shows, other than by what grows above it, is put back whole, the page where it was,
  // and left to the look; none runs while a finger is on the page or it moves.
  // They come one after another, half the time left free between them: begun only half a second after the page's last
  // scroll, its own jump to where it opened too, and half a second apart as each held the page by a scroll, they came
  // too late for a reader who goes up at once (an actor's page on namu.wiki, opened at its section 6.1 with 27 screens
  // above: lines and tables there stood under the strip until each flick had ended; his recording, 12-26: "나무위키 뭔가
  // 이상한디").
  // What has been looked over around where the page was last looked at, in the page's own heights: the screens the look
  // covered, those above them put in place since and those below put in place on the way down. A look away from that
  // starts it over (a page taken far at once: its scroll bar dragged, a link within it followed), and so does another
  // page put in this one's place (its address another, or nothing there any more of what showed as this was noted).
  // What has come in above since moves it down with the rest of the page.
  let lookedTop = Infinity, lookedBottom = -Infinity, lookedAt = "", lookedBy = [], aboveTimer = 0, aboveMs = 0;
  const address = () => location.pathname + location.search;
  // Whether a box scrolls with the page, none around it fixed or stuck in view.
  const withPage = (el) => { for (let e = el; e && e !== document.body; e = up(e)) if (/fixed|sticky/.test(getComputedStyle(e).position)) return false; return true; };
  function noteLooked() {
    lookedAt = address();
    lookedBy = [];
    const { lo, hi } = clearBand();
    for (const at of [0.2, 0.4, 0.6, 0.8]) {
      const el = document.elementFromPoint((lo + hi) / 2, windowHeight() * at);
      if (el && el !== document.body && el !== document.documentElement && withPage(el)) lookedBy.push([el, el.getBoundingClientRect().top + scrollY]);
    }
  }
  function keepLooked() {
    const by = lookedBy.find(([el]) => el.isConnected && el.getClientRects().length), d = by ? by[0].getBoundingClientRect().top + scrollY - by[1] : 0;
    if (address() !== lookedAt || (lookedBy.length && !by)) { lookedTop = Infinity; lookedBottom = -Infinity; }
    else if (Math.abs(d) >= 1) { lookedTop += d; lookedBottom += d; }
    noteLooked();
  }
  function lookedOver(top, bottom) {
    top = Math.max(0, top);
    if (bottom < lookedTop - 1 || top > lookedBottom + 1) { [lookedTop, lookedBottom] = [top, bottom]; aboveMs = 0; }
    else [lookedTop, lookedBottom] = [Math.min(lookedTop, top), Math.max(lookedBottom, bottom)];
    noteLooked();
  }
  function moveAboveSoon(ms = 100) {
    clearTimeout(aboveTimer);
    aboveTimer = setTimeout(moveAbove, ms);
  }
  // (`long`: how many milliseconds of it may run at once, see land.)
  function moveAbove(long = 0) {
    clearTimeout(aboveTimer);
    aboveTimer = 0;
    if (!strip || strip.side !== "right" || !document.body || passing()) return;
    // (A page whose looks take long is left to them, and so is one whose last pass did: a finger coming down would wait
    // for it. A page's first look may take long and its later ones not.)
    if (lookMs > 200 || (lookMs > 80 && aboveMs > 80)) return;
    // (Still a while: a glide whose scrolls the page heard late, its thread busy, would lose ground to the scroll that
    // holds the page. Not after a jump of the page's own, or a hold of ours: see watch.)
    const still = performance.now() - movedAt;
    if (touching || still < 500) { moveAboveSoon(touching ? 250 : 500 - still); return; }
    if (movesFrame || aheadFrame) { moveAboveSoon(50); return; }
    if (keyboardUp() || revealing()) { moveAboveSoon(1000); return; }  // (Safari scrolls a field taking the keyboard into view: see revealing)
    const until = performance.now() + long;
    do if (!passAbove()) return; while (performance.now() < until);
    moveAboveSoon(Math.max(16, aboveMs));
  }
  // One of them: whether there is more above it.
  function passAbove() {
    keepLooked();
    const H = windowHeight(), edge = aboveShown(), top = lookedTop - scrollY;
    if (lookedTop <= 0 || top > edge) return false;  // (just above what shows, it waits for the look)
    // (Held by a box that starts in what shows and scrolls with the page: all that shows moves down with it.)
    const shown = shownBoxes(), held = shown.find(([el, q]) => q.top >= 0 && q.height >= 1 && withPage(el));
    if (!held) return false;
    const t0 = performance.now(), y = scrollY, pass = pastShown(true, edge, [top - 3 * H, Math.min(top + H / 2, edge)]);
    const { kept, why, boxes } = tryPass(pass, (touched) => {
      keepAnchor({ el: held[0], top: held[1].top });
      const off = held[0].getBoundingClientRect().top - held[1].top;  // (what a hold in whole points leaves, see keepAnchor)
      const below = touched.find((el) => !pass.clear(el.getBoundingClientRect(), 0.5 + Math.abs(off)));
      const moved = below ? null : Math.abs(off) > 0.75 ? held : shown.find(([el, q]) => !sameBox(el, q, pass, off));
      return below ? "touched below " + nameOf(below) : moved ? "moved " + nameOf(moved[0]) : "";
    });
    const d = scrollY - y;
    if (!kept) { if (d) { scrollTo({ left: wide ? scrollX : pinX(), top: y, behavior: "instant" }); seenY += scrollY - y - d; } }
    else if (d) { scanY += d; aheadY += d; holdY += d; lookedBottom += d; }  // (as far down as the page they stand for)
    lookedTop = Math.max(0, y + pass.span[0]);  // (a pass put back leaves those screens to the look)
    noteLooked();
    aboveMs = performance.now() - t0;
    if (dbg && dbg.above) dbg.above.push([Math.round(y), Math.round(pass.span[0]), kept, boxes, why, Math.round(aboveMs), Math.round(d), Math.round(t0)]);  // tests: what each pass kept, why not, how long, how far the page was held, when
    return lookedTop > 0;
  }

  // A page sent further than its window is tall in one step, to a part no look has covered, shows there what nobody has
  // seen yet: the place its address names, once the page has come (it is drawn at its top first); where it had been
  // read, as Safari loads it again; a part a link in it goes to. That is put in place before Safari draws it, from the
  // window's top down, with nothing scrolled, so that a finger or a glide would go on. Left to the look, which waits
  // for a page to stand still, its words ran on under the strip for half a second and then all wrapped anew (his
  // recording, 12-26, see moveAbove). What lies across the window's top and above it, where making room takes holding
  // the page, is looked over once the page has stood there for two frames (`rests`: no finger can have sent it, nor can
  // a glide be under way; see watch). On a page only just opened, no finger on it yet, all of that is done in the same
  // frame, and what is above for a sixth of a second of it: namu.wiki's scripts then kept the page busy for the next
  // third of a second, in which he had begun to scroll up. (One sent on and on, as a script slides it a long way, is
  // put in place in some of those frames, half of the time left to it. Beside another window, the words alone, as on the
  // way down.)
  const unlooked = () => { keepLooked(); return Math.max(0, scrollY + aboveShown()) < lookedTop - 1 || scrollY + belowShown() > lookedBottom + 1; };
  let landed = -Infinity, landMs = 0;  // when the last of it ended, how long it took
  function land(rests) {
    aheadY = scrollY;
    if (!document.body || passing()) return;
    if (performance.now() - landed < landMs) { refixAllSoon(0); return; }
    const t0 = performance.now(), H = windowHeight(), here = pastShown(false, 0, [0, 3 * H], [0, 6 * H]);
    frozen = new Map();
    try {
      if (lookMs > 80 || strip.side === "both") fitLines(clearBand(), wordsIn, here);
      else scanMovers(clearBand(), new Set([...bars].filter((b) => b.isConnected && !pages.has(b))), here);
    } finally { thaw(); }
    if (changes) changes.takeRecords();  // its own restyling
    if (dbg && dbg.land) dbg.land.push([Math.round(scrollY), rests, Math.round(performance.now() - t0), Math.round(t0)]);  // tests: where the page was sent, how long that took, when
    const look = () => {
      if (performance.now() - lastFull < 3 * lookMs) { refixAllSoon(0); return false; }
      refix(true);
      return true;
    };
    if (!rests) refixAllSoon(0);
    else if (touchedAt === -Infinity) { if (look()) moveAbove(160); }
    else {
      const y = scrollY, was = slid;
      setTimeout(() => { if (scrollY !== y || slid !== was || touching || passing()) refixAllSoon(0); else look(); }, 34);
    }
    landed = performance.now();
    landMs = landed - t0;
  }

  // A pass, kept only if `check`, given the boxes it left restyled, finds nothing wrong once it has run (it says what is):
  // otherwise each style it set and the look's records are put back as they were. (Room tried on a box and taken back is
  // no change: counted as one, a button put in over a picture, in place by itself, was put back under the strip.)
  // What was right close around those boxes, and went along with what it did there, is right as it lies then: taken for
  // something the page had moved, it was decided anew at the next look, and a shop's search field, with the button beside
  // it that takes a picture, went from beside the strip back under it a second after it had been pressed (12-27).
  function tryPass(pass, check, first = null) {
    const yards = (pass.around || []).map(yardOf), near = new Map();
    const lay = yards.length ? movers.filter((m) => m.el.isConnected && yards.some((y) => y.contains(m.el) || m.el.contains(y)) && asItLay(m, near)) : [];
    const was = { insets: new Map(insets), roomed: new Map(roomed), early: new Map(early), shades: new Map(shades), ends: new Map(ends), movers: movers.slice() };
    frozen = new Map();
    journal = new Map();
    let why = "failed", notes = null;
    try {
      if (first) first();
      scanMovers(clearBand(), new Set([...bars].filter((b) => b.isConnected && !pages.has(b))), pass);
      why = check([...journal].filter(([el, m]) => el.isConnected && [...m].some(([p, [value, priority]]) => styleOf(el, p) !== value + "!" + priority)).map(([el]) => el));
    } finally {
      notes = journal;
      journal = null;
      if (why) putBack(notes, was);
      thaw();
    }
    if (changes) changes.takeRecords();  // its own restyling
    if (!why) for (const m of lay) m.lay = layOf(m);
    return { kept: !why, why, boxes: notes.size };
  }
  // What shows: the boxes on top at a grid of points across the part shown, with two of the boxes around each, and where.
  function shownBoxes() {
    const out = new Map(), { lo, hi } = clearBand(), bottom = windowHeight();
    for (let y = 4; y < bottom; y += Math.max(24, bottom / 14)) {
      for (let x = lo + 4; x < hi; x += Math.max(24, (hi - lo) / 7)) {
        for (let e = document.elementFromPoint(x, y), i = 0; e && e !== document.body && e !== document.documentElement && i < 3; e = e.parentElement, i++) {
          if (!out.has(e)) out.set(e, e.getBoundingClientRect());
        }
      }
    }
    return [...out];
  }
  const nameOf = (e) => e.localName + (typeof e.className === "string" && e.className.trim() ? "." + e.className.trim().split(/\s+/).slice(0, 2).join(".") : "");
  // Whether a box that showed before a pass is where it was, as large. (One running on from what shows into the part the
  // pass went over, an article around the comments, may grow there: its part that shows stays. One around a bar fixed in
  // view, itself far off at the page's top (Clien's header, 12-09), shows neither before nor after: held over what grew
  // above, it moved with the page, and that put the pass back.)
  // (`off`: how much lower or higher the page then stands than it did, half a point at most: see keepAnchor. What is
  // fixed on the screen stands where it was.)
  const sameBox = (el, q, pass, off = 0) => {
    if (!el.isConnected) return false;
    const r = el.getBoundingClientRect(), tall = Math.abs(r.height - q.height) < 0.5;
    const shows = (b) => b.bottom > aboveShown() && b.top < belowShown();
    if (!shows(q) && !shows(r)) return true;
    if (Math.abs(r.left - q.left) >= 0.5 || Math.abs(r.width - q.width) >= 0.5) return false;
    return pass.up ? [0, off].some((d) => Math.abs(r.bottom - q.bottom - d) < 0.5) && (tall || (q.top <= pass.edge && r.top <= pass.edge))
      : Math.abs(r.top - q.top) < 0.5 && (tall || (q.bottom >= pass.edge && r.bottom >= pass.edge));
  };
  // Back to how it all was before the pass: each box's styles and what we keep of them, and the look's records.
  function putBack(notes, was) {
    for (const [el, m] of notes) {
      let saved = fixed.get(el);
      for (const [prop, [value, priority, entry]] of m) {
        if (value) el.style.setProperty(prop, value, priority);
        else el.style.removeProperty(prop);
        if (entry) { if (!saved) fixed.set(el, (saved = {})); saved[prop] = entry; }
        else if (saved) delete saved[prop];
      }
      if (saved && !Object.keys(saved).length) fixed.delete(el);
    }
    for (const k of shades.keys()) if (!was.shades.has(k)) shadeSizes.unobserve(k);
    for (const k of was.shades.keys()) if (!shades.has(k)) shadeSizes.observe(k);
    for (const [map, old] of [[insets, was.insets], [roomed, was.roomed], [shades, was.shades], [ends, was.ends]]) { map.clear(); for (const [k, v] of old) map.set(k, v); }
    early.clear();
    for (const [k, v] of was.early) early.set(k, v);
    movers = was.movers;
  }

  // Runs `fn` before the next frame is drawn: in its animation frames or, asked for in one of the page's own, whose
  // frame ours would miss, once that frame is laid out, as a box newly watched is told its size then. (Musinsa's home
  // puts its banner in so: its pager lay under the strip for a third of a second, the page's script at work until the
  // next frame.) What can't be told in the same frame any more waits for the next: the page's own height once `fn` has
  // changed it, or `fn` when asked for as the page is told of a size. Safari has the page hear of that as an error, which
  // it isn't: it doesn't.
  let awaited = 0;  // how many of these are still to come, or came in this frame
  addEventListener("error", (e) => { if (awaited && /^ResizeObserver loop/.test(e.message)) { e.stopImmediatePropagation(); e.preventDefault(); } }, true);
  let midFrame = false;  // in a frame laid out already, as what shows in it is fitted (see showing)
  function beforeDrawn(fn) {
    if (midFrame) { fn(); return; }
    const run = (laidOut) => {
      cancelAnimationFrame(frame);
      laid.disconnect();
      if (laidOut) requestAnimationFrame(() => { awaited--; });
      else awaited--;
      fn();
    };
    const laid = new ResizeObserver(() => run(true)), frame = requestAnimationFrame(() => run(false));
    awaited++;
    if (document.documentElement) laid.observe(document.documentElement);
  }

  // What a page keeps folded away (the rest of a shop's description, under its button; the answer to a question; a
  // tab's other pages) isn't laid out, so no look can fit it, and a picture still to come doesn't say yet whether it
  // fills its box. Shown, they ran on under the strip until the next look, up to a second later, and then all of it
  // moved over at once (his word, 12-24, of a shop's page as its description is unfolded: "왜 옆으로 옮겨지먀"). So the
  // looks have those boxes watched, whichever way the page comes to show them (a class on them or on a box around them,
  // `hidden`, a sheet's own rule), and what shows is fitted in the frame it shows in, laid out and not yet drawn, as
  // what comes in is (see fitLinesSoon), when it runs on under the strip: pictures over it that end where its words do
  // come in with it. While the page moves, only what shows, the page not scrolled.
  let unshown = new WeakMap();  // box -> whether it shows by now what it is watched for
  // Not laid out: taken out, in a closed <details>, or there with what it holds skipped (hidden="until-found").
  function foldedAway(box, r = null) {
    if (inClosed(box)) return true;  // (before it is measured, see inLayout)
    if (!r) r = box.getBoundingClientRect();
    if ((r.width >= 1 || r.height >= 1) && !box.hasAttribute("hidden")) return false;
    const cs = getComputedStyle(box);
    return cs.display === "none" || folds(cs);
  }
  const watchFor = (box, shows) => { if (!unshown.has(box)) { unshown.set(box, shows); showing.observe(box); } };
  const showing = new ResizeObserver((entries) => {
    const now = entries.map((e) => e.target).filter((box) => unshown.has(box) && unshown.get(box)(box));
    for (const box of now) { unshown.delete(box); showing.unobserve(box); }
    if (!now.length || !strip || !document.body || passing()) return;
    awaited++;
    requestAnimationFrame(() => { awaited--; });
    midFrame = true;
    try {
      const off = new Set(now.filter(setAside)), way = onTheirWay();
      frozen = new Map();
      try {
        if (strip.side === "both") { frameIn(now); edgesIn(now); }  // (into the middle first, as what comes in, see fitLinesSoon)
        const band = clearBand(), { hidden, near } = reach(band);
        if (now.some((e) => e.localName === "img" && [...bars].some((bar) => !pages.has(bar) && bar.contains(e)))) refixBars(band, false);  // (a bar may cut it off, see cutsPicture)
        loosenPage(now);
        cameToRead(now, band, true);
        const under = new Set(now.filter((box) => { const r = box.getBoundingClientRect(); return !off.has(box) && near(r) && hidden(r.left, r.right); }));
        const inside = (el, boxes) => { for (let e = el; e; e = e.parentElement) if (boxes.has(e)) return true; return false; };
        const news = new Set(now);
        if (under.size && moving()) fitLines(band, (el) => inside(el, under) && wordsIn(el), null, null);
        else if (under.size) fitLines(band, (el) => wordsIn(el) && !inside(el, off), null, () => anchorNow((el) => !inside(el, news)));
      } finally { thaw(); }
      if (changes) changes.takeRecords();  // its own restyling
      const there = now.filter((box) => !off.has(box) && !way.some((e) => e.contains(box) || box.contains(e)));
      if (there.length < now.length) refixAllSoon();  // (once they are there)
      lookAtNew(there);
    } finally { midFrame = false; }
  });

  // Words that come in run under the strip until that look, and would be seen to re-wrap once it comes (an article
  // shown wide for a moment, then fitted): the lines among them that are read from line to line get their room in the
  // frame they come in, before Safari draws them. Only the words; the rest waits for the look. Only when something that
  // came in reaches under the strip near the screen: a ticker clear of it costs nothing. While the page moves, only
  // those below what shows, up to the screens it fits ahead (see fitAhead), a feed's next posts coming in as it scrolls,
  // and what starts on the screen: only what follows it moves, as it does with what came in.
  // Beside another window, what came in or changed takes its place in the middle in that frame first, scrolling or not
  // (a feed's next posts come in as it scrolls), see frameIn.
  let linesFrame = false;
  const fresh = new Set();    // what came in since the last frame
  const changed = new Set();  // and what changed, beside another window
  function fitLinesSoon(nodes, also = []) {
    for (const n of nodes) if (n.nodeType === Node.TEXT_NODE || (n.nodeType === Node.ELEMENT_NODE && !n.hasAttribute(MARK))) fresh.add(n);
    if (strip && strip.side === "both") for (const n of also) if (n.nodeType === Node.ELEMENT_NODE && !n.hasAttribute(MARK)) changed.add(n);
    if (linesFrame || (!fresh.size && !changed.size)) return;
    linesFrame = true;
    beforeDrawn(() => {
      linesFrame = false;
      const came = [...fresh], moved = [...changed];
      fresh.clear();
      changed.clear();
      if (dbg && dbg.lines) dbg.lines.push([Math.round(performance.now()), came.length, !!strip, !!document.body, strip ? passing() : null]);  // tests: when it ran
      if (!strip || !document.body || passing()) return;
      if (strip.side === "both") {
        frozen = new Map();
        try { frameIn(came, moved); edgesIn([...came, ...moved]); } finally { thaw(); }
        if (changes) changes.takeRecords();  // its own restyling
      }
      if (!came.length) return;
      const band = clearBand(), below = moving() ? belowShown() : null;
      const reaches = (n) => {
        const e = n.nodeType === Node.ELEMENT_NODE ? n : n.parentElement;
        if (!e || !e.isConnected) return false;
        const r = e.getBoundingClientRect();
        const past = strip.side === "both" ? r.right > band.hi + 1 || r.left < band.lo - 1 : strip.side === "right" ? r.right > band.hi + 1 : r.left < band.lo - 1;
        return past && (below === null ? r.bottom > -windowHeight() && r.top < 2 * windowHeight() : (r.bottom > below || r.top > -1) && r.top < 6 * windowHeight());
      };
      frozen = new Map();
      try {
        loosenPage(came);
        cameToRead(came, band);
        const under = came.filter(reaches), off = under.filter(setAside), goneBy = goneOver(), usable = (el) => wordsIn(el) && !off.some((n) => n.contains(el)) && !goesAlong(el, goneBy);
        if (under.length && below === null) fitLines(band, usable, null, () => anchorNow((el) => !came.some((n) => n.contains(el))), true);
        else if (under.length) {
          const lies = new Map(under.map((n) => (n.nodeType === Node.ELEMENT_NODE ? n : n.parentElement)).map((e) => [e, e.getBoundingClientRect()]));
          const here = [...lies.keys()].filter((e) => lies.get(e).top > -1 && lies.get(e).top < below);
          // (And a box of pictures that starts there, its place kept until they came: Target's rows of round pictures, below
          // words that had their room, stood on under the strip until the page had come to rest, 12-27.)
          const filled = new Set(), seen = new Set();
          for (const e of lies.keys()) if (e.matches(PICTURE) || e.querySelector(PICTURE)) for (let a = up(e), i = 0; a && a !== document.body && i < 10; a = up(a), i++) {
            const q = a.getBoundingClientRect();
            if (seen.has(a) || q.top <= -1 || q.height > 2 * windowHeight()) break;
            seen.add(a);
            if (q.top < below && pictured(a, q)) filled.add(a);
          }
          if (here.length || filled.size) fitLines(band, (el) => usable(el) && (filled.has(el) || here.some((e) => e.contains(el))), null, null, true);
          if ([...lies.values()].some((r) => r.bottom > below)) fitLines(band, usable, belowPass(below), null, true);
        }
      } finally { thaw(); }
      if (changes) changes.takeRecords();  // its own restyling
    });
  }

  // Words that a class or a style has sent under the strip, with nothing put in: looked for in some boxes, or all over the
  // page, and fitted as those that come in are, if they lie there otherwise than they did as last seen.
  const wordsAt = new WeakMap();  // a box of words under the strip -> where they lay
  function seeWords(around) {
    const { onScreen, hidden } = reach(clearBand(), [-windowHeight(), 2 * windowHeight()]), range = document.createRange(), found = [];
    let n = 0;
    for (const box of around || [document.body]) {
      const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
      for (let t = walker.nextNode(); t && n < 4000; t = walker.nextNode()) {
        const e = t.parentElement;
        if (!/\S/.test(t.data) || !inLayout(e)) continue;
        n++;
        const q = e.getBoundingClientRect();
        if (!onScreen(q) || !hidden(q.left, q.right)) continue;
        range.selectNodeContents(t);
        const r = range.getBoundingClientRect(), at = [r.left, r.right].map(Math.round).join();
        if (!hidden(r.left, r.right) || wordsAt.get(e) === at) continue;
        wordsAt.set(e, at);
        found.push(t);
      }
    }
    if (found.length) fitLinesSoon(found);
  }

  // What comes in once the page has been looked at has it looked over in the frame it comes in, before Safari draws it,
  // when it is still and the strip covers something of it that a look brings in: a place to press, a field, an icon in a
  // bar that stays as the page scrolls, anything in one fixed on the screen. Inven's home drew its loading screen first
  // and its menu of games 1.8 seconds later, its last column under the strip for a third of a second, until the look (his
  // recording, 11-03: "인벤 오른쪽 위 딜레이"). Not for what is swiped out from under the strip: the empty tabs Google draws
  // first, in the row its tabs slide in, took the one such look a second there was then, and the menu buttons of what
  // came 0.2 seconds after them stood under the strip for half a second more. So too when a style that came late has
  // colored a box that room made without it ends at the strip (see asIs).
  // These looks may take a tenth of the time, after 150 milliseconds of it at once, and so may what is found out for them:
  // a page comes in parts (Google's bar, its line with the place, its results), but one that keeps putting boxes in, its
  // ticker or its ads, isn't looked over in every frame. A look that leaves all it was for where that was counts for
  // twice as much as the one before it: the next cards of a row that runs on under the strip.
  // What came in is first put in place by itself, the rest of the page left as it stands, which takes a tenth of a look's
  // time or less: a list of suggestions put in anew with each letter had the whole page looked over each time, until
  // that tenth was used up, and from then on its arrows stood under the strip and came in later. Only what that leaves
  // under the strip has the page looked over, and not while he types.
  // While the page moves, so is what comes in below the window, two of it on: no look comes before it is there. (Reddit
  // puts the ⋯ of each post in as the post nears the window: it came up under the strip and stayed there, 12-27.)
  const PLACED = `${CONTROL}, svg, img, [contenteditable], ${MEDIA}`;
  const soonThere = () => [0, (moving() ? 3 : 1) * windowHeight()];
  // Going up, what comes in above the window is put in place as it does, its words too: a list that keeps only what is
  // near the window puts its rows back in as the reader comes to them, and they came down under the strip, to move in
  // once the page stood still (Musinsa's home, 12-27). Only if that leaves what shows where it was, or brings it back
  // there: such a list keeps as much room for a row as the row took when it last showed, in place.
  let upward = false, stands = null;  // whether the page last went up; something that shows, and how far down the page it lies, as it last did
  const boxTops = new WeakMap();      // a box that scrolls a page of its own -> its scrollTop as last told
  const strays = () => (stands && stands.el.isConnected ? Math.abs(stands.el.getBoundingClientRect().top + scrollY - stands.y) : null);
  // What comes in while the page stands still is put in place where it shows, and what lies below that waits for the look,
  // which comes once the page stands still for a moment. A reader who goes on at once had it come up under the strip, and
  // move in as the page stopped: it is gone through as he nears it (a list put into what a page opens over itself too).
  let cameSince = false, neared = 0;  // whether something came in since the last look; how far the page went down since it was gone through
  function nearing(by) {
    if (!cameSince || by <= 0) return;
    neared += by;
    if (neared > 1.5 * windowHeight()) { neared = 0; seeBars(); }
  }
  const cameIn = new Set();
  let cameFrame = false, cameSpent = 0, cameAt = 0, looksSpent = 0, looksVain = 0;
  function lookAtNew(nodes) {
    for (const n of nodes) if (n.nodeType === Node.ELEMENT_NODE && !n.hasAttribute(MARK)) cameIn.add(n);
    if (cameFrame || !cameIn.size) return;
    cameFrame = true;
    beforeDrawn(() => {
      cameFrame = false;
      const t0 = performance.now(), came = [...cameIn].filter((n) => n.isConnected && !cameIn.has(n.parentElement));  // (looked through with the box it came in)
      cameIn.clear();
      cameSpent = Math.max(0, cameSpent - (t0 - cameAt) / 10);
      looksSpent = Math.max(0, looksSpent - (t0 - cameAt) / 10);
      cameAt = t0;
      if (!strip || !document.body || passing() || cameSpent > 150) return;
      if (barsFrame) checkBars();  // (what came in over the page, or into a bar, is in with that)
      if (strip) atRest(null, clearBand(), () => fitNew(came, t0));
    });
  }
  function fitNew(came, t0) {
    const band = clearBand(), to = reach(band, soonThere()), { onScreen, hidden, covered } = to, half = (band.hi - band.lo) / 2, goneBy = goneOver(), seenEnds = new Map();
    const inBar = (e, how) => { for (let a = e; a && a !== document.body; a = up(a)) if (!pages.has(a) && getComputedStyle(a).position === how) return true; return false; };
    const under = (e) => {
      const q = e.getBoundingClientRect();
      if (!e.isConnected || !onScreen(q) || !hidden(q.left, q.right) || (e.checkVisibility && !e.checkVisibility({ visibilityProperty: true })) || goesAlong(e, goneBy)) return false;
      if (e.matches(FIELD) || writes(e) || (e.matches(CONTROL) && !inText(e) && (covered(q) || (q.width < 2 * half && q.height <= 64 && broughtIn(e, to, seenEnds))))) return true;
      if (e.matches(MEDIA)) return playsAt(q) && !insets.has(e) && !!playerOf(e) && !staysWide(e) && !inBar(e, "fixed");
      // (A bar fixed on the screen is fitted whole, see clearBar; an icon goes as a button in one that sticks, see iconButtons.)
      return q.width < half && (inBar(e, "fixed") || (e.matches("svg, img") && q.width <= ICON && q.height <= ICON && !e.closest(CONTROL) && inBar(e, "sticky")));
    };
    const swiped = (e) => { const c = carouselOf(e) || scrollerBeside(e) || rowScroller(e, band.lo, band.hi); return !!c && inSlides(e, c); };
    const found = [];
    for (const n of came) for (const e of [n, ...n.querySelectorAll(inBar(n, "fixed") ? "*" : PLACED)]) if (found.length < 40 && under(e) && !swiped(e)) found.push(e);
    const above = upward && moving() ? came.filter((n) => { const r = n.getBoundingClientRect(); return r.height >= 1 && r.bottom <= 0 && r.top > -3 * windowHeight() && hidden(r.left, r.right); }) : [];
    if (above.length) placeNew(above, above, () => false);
    // (A row on the screen whose colors are no longer those its room was made for.)
    const colored = (row, of, was) => was !== undefined && row.isConnected && onScreen(row.getBoundingClientRect()) && colorsIn(of, row) !== was;
    const recolored = () => [...early].some(([row, was]) => colored(row, was.of, was.colors)) || movers.some((m) => colored(m.el, m.of, m.colors));
    const again = recolored(), due = again || found.length > 0, may = !moving() && t0 - typedAt > 700 && looksSpent <= 150;
    const placed = due && !(again && may) && found.length > 0 && placeNew([...came, ...found.filter((e) => e.matches(MEDIA)).map(yardOf)], found, under), t1 = performance.now();
    cameSpent += t1 - t0;
    if (!due || placed || !may) return;
    refix(true);
    looksSpent += (performance.now() - t1) * 2 ** looksVain;
    looksVain = (found.length ? found.every(under) : recolored()) ? Math.min(looksVain + 1, 5) : 0;
  }

  // Puts in place by itself what lies under the strip (`found`) in some boxes (`around`: what came in, or what is close
  // around something that was switched): true once none of it does. A row around it that has room already, made for what
  // it held before, is decided anew with it, unless it lies apart from that row (a list hanging from a search form that
  // has room for its button); and where that leaves it under the strip, all else in those boxes that has room, too (a
  // field ended by itself, with the button that clears it hidden at the end it had, until something is typed). A pass
  // that restyles anything but those boxes, and the rows they lie in with what is in those, is put back whole.
  function placeNew(around, found, under) {
    const rowsNow = new Set([...roomed.keys(), ...movers.map((m) => m.el)]), roomy = new Set();
    const rootOf = (n) => {
      let root = n;
      for (let e = n; e && e !== document.body; e = up(e)) {
        if (rowsNow.has(e)) { root = n.contains(e) ? n : e; roomy.add(e); }
        if (/absolute|fixed/.test(getComputedStyle(e).position)) break;
      }
      return root;
    };
    let roots = [...new Set(around.filter((n) => found.some((e) => n.contains(e))).map(rootOf))];
    roots = roots.filter((n) => !roots.some((o) => o !== n && o.contains(n)));
    if (!roots.length) return false;
    const inRoots = (e) => roots.some((n) => n.contains(e)), holds = (e) => roomy.has(e) || found.some((f) => e.contains(f));
    const redo = (which) => {
      const units = new Set(movers.filter((m) => inRoots(m.el) && which(m.el)).map(unitOf)), back = movers.filter((m) => units.has(unitOf(m)));
      for (const m of back) unsetProps(m.el, Object.keys(m.props));
      movers = movers.filter((m) => !back.includes(m));
      for (const row of [...roomed.keys()]) if (inRoots(row) && which(row)) { unsetProps(row, Object.keys(roomed.get(row))); unroom(row); }
    };
    // (As far as what was found reaches, too: a header no taller than nothing, its rows placed out of it.)
    const H = windowHeight(), over = [...roots, ...found], rects = over.map((n) => n.getBoundingClientRect());
    const top = Math.max(-3 * H, Math.min(...rects.map((r) => r.top))) - 1, bottom = Math.min(3 * H, Math.max(...over.map((n, i) => bottomOf(n, rects[i])))) + 1;
    const above = bottom <= 2, off = above ? strays() : 0, tall = above ? roots.map((n) => n.getBoundingClientRect().height) : [];
    const moves = () => above && (off === null ? roots.some((n, i) => Math.abs(n.getBoundingClientRect().height - tall[i]) > 0.5) : strays() > off + 0.5);
    const end = bottom + (bottom - top) * 0.4 + 60;  // (its words, given room, take more lines, and push what follows them down)
    const pass = { up: false, edge: top, span: [top, end], words: [top, end], clear: (q, slack = 0) => q.top >= top - slack && q.bottom <= end + slack, only: inRoots, around: roots, players: found.filter((e) => e.matches(MEDIA)) };
    const goes = (which) => tryPass(pass, (touched) => (touched.some((e) => !inRoots(e) && !touched.some((t) => t.contains(e) && roots.some((n) => t.contains(n)))) ? "touched around" : found.every(under) ? "left under" : moves() ? "moved what shows" : ""), () => redo(which)).kept && !found.some(under);
    return goes(holds) || (found.some(under) && [...movers.map((m) => m.el), ...roomed.keys()].some((e) => inRoots(e) && !holds(e)) && goes(() => true));
  }

  // A row whose button is taken out, or no longer laid out, takes its room back in the frame it goes in, as the page has
  // what is beside the button do. It kept it until the next look, which nothing called for, and moved then. (One that is
  // only hidden holds its place in the row, and so the row its room.)
  const givenUp = new WeakSet();
  let freeFrame = false;
  function freeSoon() {
    if (freeFrame || !movers.length) return;
    freeFrame = true;
    beforeDrawn(() => {
      freeFrame = false;
      if (!strip || !document.body || passing()) return;
      const without = movers.filter((m) => m.of && !givenUp.has(m) && !inLayout(m.of) && inLayout(m.el));
      if (!without.length) return;
      for (const m of without) givenUp.add(m);
      const rows = [...new Set(without.map((m) => m.el))];
      if (rows.some((row) => row.getBoundingClientRect().bottom <= 0) || !atRest(null, clearBand(), () => placeNew(rows, rows, () => false))) refixAllSoon();
    });
  }

  // A small box fixed on the screen that shows under the strip (a "back to top" button put in, or switched on, once the
  // page has scrolled) comes out from under it in the frame it shows in. It waited for the page to stop and then jumped
  // over: on Naver Sports for as long as he went on flicking, on Safari's own buttons (his recording, 11-03 21:50). Moved
  // over, it lays nothing else in the page out anew and the page isn't scrolled, so a finger or a glide goes on.
  const floats = new Set();
  const FLOAT_ROOT_LIMIT = 20;
  let floatFrame = false;
  function fitFloats(added, records = []) {
    // The immediate pass already considers only the first 20 distinct roots, added nodes first.
    // Stop before building an attribute-target list if the added nodes filled the batch.
    if (floats.size >= FLOAT_ROOT_LIMIT) return;
    const queue = (n) => {
      if (n.nodeType === Node.ELEMENT_NODE && !n.hasAttribute(MARK)) floats.add(n);
      return floats.size === FLOAT_ROOT_LIMIT;
    };
    for (const n of added) if (queue(n)) break;
    if (floats.size < FLOAT_ROOT_LIMIT) {
      for (const rec of records) if (rec.type === "attributes" && queue(rec.target)) break;
    }
    if (floatFrame || !floats.size) return;
    floatFrame = true;
    beforeDrawn(() => {
      floatFrame = false;
      const seen = [...floats];
      floats.clear();
      if (!strip || !document.body || passing()) return;
      const band = clearBand(), height = windowHeight(), half = (band.hi - band.lo) / 2;
      const right = strip.side !== "left", left = strip.side !== "right";
      const under = (q) => q.width >= 1 && q.height >= 1 && q.width < half && q.bottom > 0 && q.top < height && ((right && q.right > band.hi + 1) || (left && q.left < band.lo - 1));
      const found = new Set();
      for (const e of seen) {
        // (A button in a box or two, not a feed's next posts or the page around it.)
        if (!e.isConnected) continue;
        const rootRect = e.getBoundingClientRect();
        if (rootRect.height > height / 2 || e.getElementsByTagName("*").length > 12) continue;
        for (const c of [e, ...e.querySelectorAll("*")]) {
          if (under(c === e ? rootRect : c.getBoundingClientRect()) && getComputedStyle(c).position === "fixed") { found.add(c); break; }
        }
      }
      if (!found.size) return;
      frozen = new Map();
      wipeSeen = new Set();
      backedOff = new Set();
      try { for (const c of found) clearBar(c, band); } finally { thaw(); }
      if (changes) changes.takeRecords();  // its own restyling
    });
  }

  function watch() {
    // A bar or notice that was there all along may show by a switched class or style (a cookie notice fading in, a
    // "back to top" button once the page has scrolled): the bars are fitted again shortly after, not while a finger or
    // a scroll is moving the page, and no more than every so often on a page that keeps changing (a rolling banner).
    // The script's own restyling is not counted (see refix).
    // Then too is found what a class has sent under the strip from further off, or in one of so many changes that they
    // were not gone into any more, and words, which wait for that.
    let shown = 0;
    const restyled = new Set();
    const fitShown = () => {
      if (touching || performance.now() - lastScroll < 250) { shown = setTimeout(fitShown, 300); return; }
      shown = 0;
      refix(false);
      seeBars();
      if (strip && !passing()) seeWords(rowsAround(restyled));
      restyled.clear();
    };
    const whenChanged = (records) => {
      // (Not the scroll bar we draw, moved as the page scrolls.)
      // (Nor our box at the strip's edge going into the top layer and out, see topEdge.)
      // (Nor an attribute written with the value it had: Samsung's countdown sets its class to the same name every second.)
      records = records.filter((rec) => rec.target !== bar && !(rec.type === "childList" && [...rec.addedNodes, ...rec.removedNodes].every((n) => n === bar)) &&
        !(rec.type === "attributes" && rec.target.nodeType === 1 && (rec.target.getAttribute(MARK) === "edge" || rec.oldValue === rec.target.getAttribute(rec.attributeName))));
      seekWriting();
      if (writing) records = records.filter((rec) => { const h = writingAt(rec.target.nodeType === Node.ELEMENT_NODE ? rec.target : null); return !h || (h === rec.target && rec.type === "attributes"); });
      if (!records.length) return;
      if (records.some((rec) => [...rec.addedNodes, ...rec.removedNodes].some((n) => n.nodeName === "META"))) consider();
      if (!strip) return;
      edgeTaken();
      if (records.some((rec) => rec.target === document.body && (rec.attributeName === "style" || rec.attributeName === "class"))) holdBody();
      holdChanged(records);
      const rewritten = records.filter((rec) => rec.attributeName === "style" && keepers.has(rec.target) && taken(rec.target).length).map((rec) => rec.target);
      if (rewritten.length) {  // (see rehold)
        const now = performance.now();
        reheld = reheld.filter((t) => now - t < 1000).concat(now);
        if (reheld.length <= 5) { for (const k of new Set(rewritten)) if (keepers.has(k)) rehold(k); changes.takeRecords(); }  // (its own restyling)
      }
      // A dialog the page shows over the page (its open attribute set as it goes in) has ours go in after it, in the
      // same task (see topEdge).
      const dialogs = records.filter((rec) => rec.attributeName === "open" && rec.target.localName === "dialog");
      if (dialogs.length) {
        for (const rec of dialogs) if (rec.target.hasAttribute("open")) lifted.delete(rec.target);
        topEdge();
      }
      if (records.some((rec) => [...rec.addedNodes].some((n) => n.nodeName === "STYLE") || [...rec.removedNodes].some((n) => /^(STYLE|LINK)$/.test(n.nodeName)))) wholeScreen();
      newWidths(records);  // (first: what comes in is put in place by the size it then has)
      seenAgain();
      if (!strip) return;  // (let go by that look, see pin)
      // Words alone bring no new boxes, bars or players to look over (a clock's digits written anew every second had the
      // whole page looked over every second): their lines are fitted as they come (see fitLinesSoon).
      const added = records.flatMap((rec) => [...rec.addedNodes]);
      fitFloats(added, records);
      const boxes = added.filter((n) => n.nodeType === Node.ELEMENT_NODE);
      if (boxes.length) {
        // (What comes into a bar or a layer that ends before the strip is in with it, and calls for no look over the page.)
        const inBar = (n) => { for (let e = up(n); e && e !== document.body; e = up(e)) if (bars.has(e) && !pages.has(e)) return !/^(style|link)$/.test(n.localName); return false; };
        const open = boxes.filter((n) => n.isConnected && !inBar(n));
        if (open.length) { lookAtNew(open); refixAllSoon(); cameSince = true; if (!moving()) neared = Infinity; }
      }
      if (records.some((rec) => rec.removedNodes.length || rec.type === "attributes")) freeSoon();
      // (Fixed boxes put in, or switched on or off by any of this.)
      seeBars(records.filter((rec) => rec.type === "attributes" && !rec.target.ownerSVGElement).map((rec) => [rec.target, rec.attributeName]),
        boxes.filter((n) => n.parentElement && !/^(script|link|meta|template|noscript)$/.test(n.localName)));
      if (added.length) fitLinesSoon(added);
      newOuts(records);
      // (A box shown or restyled, see frameIn; and one keeping the room for what is taken out of it, see freed.)
      if (strip.side === "both") {
        const keeperOf = (e) => { while (e && !keepers.has(e)) e = e.parentElement; return e; };
        const left = records.filter((rec) => rec.type === "childList" && rec.removedNodes.length).map((rec) => keeperOf(rec.target)).filter((k) => k && blockers.has(k));
        fitLinesSoon([], records.filter((rec) => rec.type === "attributes").map((rec) => rec.target).concat(left));
      }
      if (!records.some((rec) => rec.type === "attributes")) return;
      lookAtNew(records.filter((rec) => rec.type === "attributes" && /^(link|style)$/.test(rec.target.localName)).map((rec) => rec.target));  // (a sheet switched on, see asIs)
      repaintSoon();
      for (const rec of records) if (rec.type === "attributes" && restyled.size < 200) restyled.add(rec.target);
      if (!shown) shown = setTimeout(fitShown, Math.max(600, wholeMs * 60));
    };
    changes = new MutationObserver(whenChanged);
    changes.observe(document.documentElement || document, { childList: true, subtree: true, attributes: true, attributeOldValue: true });
    document.addEventListener("load", (e) => { if (strip && e.target.localName === "link") { lookAtNew([e.target]); refixAllSoon(); } }, true);  // (a sheet that has come)
    // Laid out wider, the page is held in place from the first frame Safari draws it in: one held scrolled by the strip's
    // width (on the left, or beside another window) showed a frame unscrolled, its middle a strip's width off.
    new ResizeObserver(() => { if (strip) pin(); }).observe(document.documentElement);
    addEventListener("resize", () => {
      if (telling) return;  // (ours, see scriptWidth)
      noteShape();
      if (orig === null) { consider(); return; }
      if (passing()) return;
      // Safari's bars growing or shrinking changes only the height: the tag follows it and the bars are fitted again,
      // and the text and rows that were given room keep it.
      const s = detect();
      if (s && strip && !refit(s)) { consider(); refixSoon(300); return; }
      // Turning or folding the phone moves or removes the strip: start again from the page's own layout.
      unfix(); consider(); if (strip) settle();
    });
    addEventListener("scroll", (e) => {
      if (!strip) return;
      const el = e.target;
      // (Told of a scroll of ours that held the page, or put it back: the page isn't moving, see keepAnchor and pin.)
      // (Nor is it as a script sets a row of cards to one of them, or moves it on: only a finger, or a glide it set off.)
      const at = performance.now();
      if (el === document ? scrollY !== seenY || scrollX !== seenX : touching || at - touchedAt < 1000 || at - lastScroll < 250) lastScroll = at;
      repaintSoon();
      if (el === document) {
        if (aside()) return;  // (before Safari draws it widened there)
        scrolledBar();
        const stood = performance.now() - slid;  // (how long the page had stood still)
        slid = performance.now();
        if (lined && performance.now() > lining && Math.abs(scrollX - lined.x) > 0.5) lined = null;  // (moved on since)
        // Sent sideways by the strip's width in one step, off where it is held, with no finger on the page: Safari puts a
        // page it has just loaded at its left edge as it first draws it, and a page's script scrolls to its top-left; no
        // finger moves it that far at once. It is put back at once, for the next frame: beside another window, each post
        // Naver Cafe opened showed its middle a strip's width off for 0.18 seconds until then, and so did Samsung's page
        // as it loaded again. (Not while a field takes the keyboard: Safari scrolls that into view, see revealing.)
        // Sent part of the way in one step, still before it and still a frame after, it is put back then too: a finger the
        // page never saw goes on moving it, and so does a glide. Amazon, loaded again on the folded screen, came 42 over
        // with no finger on it, the middle of its 466 in the middle of the 382 shown, and stayed there 0.16 seconds until
        // put back once still (his recording, 11-03 20:06). That is where WebKit puts a page loaded again once its
        // window has changed size, by the middle of the part it showed as a share of the page's width (it had been held
        // past the strip beside another window, its middle in the middle), and where a script scrolling something in
        // the page's middle to the middle would.
        const step = Math.abs(scrollX - seenX), jumped = step >= strip.gap - 1, frames = Math.max(stood, 8) / 16.7, across = step / frames, rise = Math.abs(scrollY - seenY) / frames;  // (points a 60th of a second, for screens drawn faster)
        const far = Math.abs(scrollX - pinX()), went = scrollY - seenY;
        seenX = scrollX;
        seenY = scrollY;
        nearing(went);
        if (went) {
          upward = went < 0;
          const at = upward && anchorNow();
          stands = at ? { el: at.el, y: at.top + scrollY } : null;
        }
        // Sent further than the window is tall in one step, with no finger on the page nor a glide it could be on (it had
        // stood half a second, or the last touch of it was a tap, which stops one): a jump of its own, there at once.
        const sent = Math.abs(went) >= windowHeight(), rests = !touching && (slid - movedAt >= 500 || touchedAt > slidAt);
        if (went && !(sent && rests)) movedAt = slid;
        if (across > pt(8)) swept = performance.now();
        // Put back, it reads as where it was for a frame or so: what Safari sent before it heard. That is no finger (taken
        // for one, it left the page a strip's width off through the next slide's whole glide: 0.8 and 1.7 seconds, his
        // recording, 11-04 02:25). Still back where it was after that, a finger the page never heard of is on it, and
        // each put-back only shakes the page from side to side: it is left to the finger for a while, longer each time
        // running, or until the page glides, the finger gone. (A touch on a page gliding, see pin.) Within a fifth of a
        // second, not a dozen frames: they lasted twice as long on his phone, drawing thirty a second, and each next
        // stroke of a finger was taken for one that pushed back. The page stood 1.3 and 2 seconds a strip's width off as
        // it glided (his recording, 12-30).
        const echo = backed.frames < 2, glides = gliding(slid, scrollY, scrollX) || slid - liftedAt < 400;
        if (stood >= 150 || glides) shoved = shovedUntil = 0;
        if (!echo && !glides && slid - backed.at <= 200 && far >= Math.max(backed.by / 2, pt(8))) { backed.at = -Infinity; shovedUntil = slid + 250 * 2 ** Math.min(shoved++, 3); }
        const off = !touching && !revealing() && !echo && performance.now() >= shovedUntil && far > 0.5 && !passing();
        if (jumped && off) pin(false, true);
        else if (off && step >= pt(8) && stood >= 100) {
          const was = slid;
          requestAnimationFrame(() => requestAnimationFrame(() => { if (slid === was && !touching && !revealing() && !passing()) pin(false, true); }));
        }
        // Gliding on sideways as well, a page slid the way it has room to go would not stop until the glide does, in a
        // second or two, and by then it may have the whole strip's width blank past its end (see pin, The Verge again).
        // Put back as it glides, it keeps gliding up and down, and on sideways from there: so, a few points off at most,
        // as often as it takes. Not while it goes sideways faster, as under a finger, nor so often while it goes up or
        // down fast: WebKit puts it where the page last knew it to be, up or down too, and each time it loses some of
        // the glide (17 points, gliding 11 a frame, in that recording). A good way off, as a finger pushes it fast that
        // far and on to the page's end, it waits for that finger to lift, until the page glides by itself (a quarter of a
        // second at most: how it goes may not tell). On its way to that end and there within about as long, it is left to
        // get there, where Safari stops it: put back before, even a point short of it, it goes on from there, again and
        // again. A page still after its slide is put back once still, by the timer below. (Slid to a field taking the
        // keyboard: once Safari's slide is over, gliding back, see revealing.)
        else if (off && !wide && !zoomed() && across <= pt(8) && far >= pt(rise <= pt(6) ? 3 : 24)) {
          const onItsWay = across > pt(0.5) && far + 12 * sideSpeed() >= strip.gap - 1;
          if (far < pt(24) || ((glides || performance.now() - swept >= 250) && !onItsWay)) pin(false, true);
        }
        clearTimeout(pinTimer);
        const glide = revealing();
        pinTimer = setTimeout(() => pin(glide), glide ? 300 : 150);
        // A few screens on, look for the next ones once it stops. Going down, the lines further on are fitted as it goes
        // (see fitAhead). Sent far in one step, the page is put in place where it came to before it is drawn (see land).
        if (sent && unlooked()) land(rests);
        else if (Math.abs(scrollY - scanY) > 2 * windowHeight()) refixAllSoon(0);
        if (scrollY - aheadY > 2 * windowHeight()) { aheadY = scrollY; fitAhead(); moveAhead(); }
        if (Math.abs(scrollY - holdY) > 2 * windowHeight()) { holdSoon(scrollY > holdY); holdY = scrollY; }  // (either way)
        refixSoon(300);
        return;
      }
      if (el instanceof Element && el.scrollWidth > el.clientWidth + 1) rowScrolled(el);  // (sideways: by the reader or the page, see rowScrolled)
      // A box that scrolls a page of its own up and down (see isPage) brings its next ones the same way.
      if (!(el instanceof Element) || el.scrollHeight <= el.clientHeight + 1 || el.clientHeight < windowHeight() / 2) return;
      if (boxTops.has(el) && boxTops.get(el) !== el.scrollTop) { upward = el.scrollTop < boxTops.get(el); stands = null; }
      nearing(el.scrollTop - (boxTops.get(el) || 0));
      boxTops.set(el, el.scrollTop);
      if (!scanTops.has(el)) scanTops.set(el, el.scrollTop);
      else if (Math.abs(el.scrollTop - scanTops.get(el)) > 2 * windowHeight()) { scanTops.set(el, el.scrollTop); refixAllSoon(0); }
      if (!aheadTops.has(el)) aheadTops.set(el, el.scrollTop);
      else if (el.scrollTop - aheadTops.get(el) > 2 * windowHeight()) { aheadTops.set(el, el.scrollTop); fitAhead(); }
      if (!holdTops.has(el)) holdTops.set(el, el.scrollTop);
      else if (Math.abs(el.scrollTop - holdTops.get(el)) > 2 * windowHeight()) { const down = el.scrollTop > holdTops.get(el); holdTops.set(el, el.scrollTop); holdSoon(down); }
      refixSoon(300);
    }, { passive: true, capture: true });  // (a box's own scrolling reaches the window only on the way down)
    // A page that slides itself sideways (chatgpt.com closing its menu) is put in line as soon as it has stopped (see
    // line): a frame after scrollend, its own trip a frame later still; not once more as that trip ends. Put back out of
    // line by Safari all the same, it is put in line again at once.
    document.addEventListener("scrollend", (e) => {
      if (!strip || e.target !== document || performance.now() <= lining || zoomed() || !widePage()) return;
      const was = slid;
      requestAnimationFrame(() => { if (slid === was) line(true); });
    });
    if (window.visualViewport) visualViewport.addEventListener("scroll", () => {
      if (strip && lined && !trip && performance.now() < lining && Math.abs(scrollX - lined.x) < 0.5) line(true);
    });
    for (const type of ["transitionstart", "animationstart"]) addEventListener(type, (e) => {
      if (!strip) return;
      if (e.composedPath().some((n) => painting.has(n))) repaintSoon(100);
      if (walkedBars.has(e.target)) seeBars([[e.target, "state"]]);  // (one that comes in by its state alone: pressed, or holding what is in focus)
    }, { passive: true, capture: true });
    for (const type of ["focusin", "focusout"]) addEventListener(type, () => { if (strip) seeBars(); }, { passive: true, capture: true });
    for (const type of ["transitionend", "animationend"]) addEventListener(type, (e) => { if (strip && e.target !== bar) repaintSoon(); }, { passive: true, capture: true });
    // A popover the page shows (and a dialog, where the browser tells it beforehand) has ours go in after it in the frame
    // it is drawn in; one the browser tells of only once it shows, at once (see topEdge).
    const theirs = (e) => strip && e.target instanceof Element && !e.target.hasAttribute(MARK);
    addEventListener("beforetoggle", (e) => {
      if (!theirs(e)) return;
      if (e.newState === "open") lifted.delete(e.target);
      requestAnimationFrame(() => topEdge());
      seeBars();
    }, true);
    addEventListener("toggle", (e) => { if (theirs(e)) { topEdge(true); seeBars(); } }, true);
    // A frame asks whether to hold itself as its page starts, and tells whether that page holds a video (see waits).
    addEventListener("message", (e) => {
      if (!e.source || typeof e.data !== "string") return;
      if (e.data === "duowide:ask") { e.source.postMessage(framesHeld ? "duowide:hold" : "duowide:free", "*"); frameSaid.set(e.source, "page"); return; }
      const told = /^duowide:(video|plain|used)$/.exec(e.data);
      if (!told || frameSaid.get(e.source) === "used") return;
      frameSaid.set(e.source, told[1]);
      if (!strip || told[1] === "video") return;
      const frame = [document, ...shadows].flatMap((root) => [...root.querySelectorAll("iframe, frame")]).find((f) => f.contentWindow === e.source);
      if (frame) lookAtNew([frame]);
      refixAllSoon(told[1] === "used" ? 0 : 300);
    });
    for (const type of ["load", "play"]) document.addEventListener(type, noteMedia, true);
    document.addEventListener("load", (e) => { if (/^i?frame$/.test(e.target.localName)) requestAnimationFrame(() => { if (strip && framesHeld && !passing()) holdInFrame(e.target); }); }, true);
    document.addEventListener("load", (e) => {
      if (!strip || strip.side !== "both" || e.target.localName !== "img" || passing()) return;
      frozen = new Map();
      try { edgesIn([e.target]); } finally { thaw(); }
      if (changes) changes.takeRecords();  // its own restyling
    }, true);
    for (const type of ["transitionend", "animationend"]) document.addEventListener(type, (e) => {
      if (!strip || strip.side !== "both" || !edged.size || !(e.target instanceof Element) || passing()) return;
      frozen = new Map();
      try { edgesIn([e.target]); } finally { thaw(); }
      if (changes) changes.takeRecords();
    }, true);
    // A style sheet that comes in may size things in vw (see wholeScreen).
    document.addEventListener("load", (e) => { if (strip && e.target instanceof Element && e.target.localName === "link") wholeScreen(); }, true);
    addEventListener("touchstart", (e) => {
      touching = true;
      touchedAt = performance.now();
      fingerAt = e.touches.length === 1 ? [e.touches[0].clientX, e.touches[0].clientY] : null;
      holdUnder(e.composedPath());
    }, { passive: true, capture: true });
    // (A finger sliding, past where a tap still stays a tap, or more than one: see rowScrolled.)
    addEventListener("touchmove", (e) => {
      if (fingerAt && e.touches.length === 1 && Math.hypot(e.touches[0].clientX - fingerAt[0], e.touches[0].clientY - fingerAt[1]) <= pt(6)) return;
      slidAt = performance.now();
      slidOn = e.target;
    }, { passive: true, capture: true });
    // touch-action (see pin) keeps Safari from sliding the page sideways, but a sideways swipe that drifts up or down a
    // little still scrolls the page by that much: a carousel the page slides itself crept the page up or down with
    // every swipe. A swipe on one that starts out sideways moves the page not at all; the carousel keeps getting the
    // touches. Safari waits for that only on such a carousel, and on a row scrolled here (see waitOn). On a page that
    // has it wait by a listener of its own, a flick may be let go of before the hold tells, and slide the page (see
    // waitOn; his GitHub page's table, 11-02, all of the page waited for by this script then, measured on the phone with
    // test/debug-touch.py: the table, the box round the README and the page all pan-y pinch-zoom, and the page 72 points
    // sideways 93 ms into a drag that went 21 points across in 11). There, in a box that scrolls by itself and on a page
    // that may be gliding, a swipe that starts out plainly sideways, twice as far across as up or down, is held too.
    // Nothing else is held back: once a touch is, Safari does nothing more with it, so a pinch whose first finger moved
    // before the second came down zoomed nothing, and a swipe from the page's edge went neither back nor forward. There
    // too, left alone: whatever the browser scrolls sideways itself under the finger and still can (a row held is
    // scrolled here instead, below), fields, players, a press held before moving (selecting text), a swipe while text is
    // selected (its handles), two fingers, a page zoomed in or wider than the screen, and a swipe from either edge of
    // the page.
    let swipe = null;
    const EDGE = 32, GLIDE = 500;  // (GLIDE: since the page's last scroll, milliseconds, that it may still be gliding, too slowly to tell)
    const nearEdge = (x) => { const { lo, hi } = clearBand(); return x < lo + pt(EDGE) || x > hi - pt(EDGE); };
    const sideways = (path, dx) => path.some((n) => {
      if (!(n instanceof Element) || n === document.documentElement || n === document.body) return false;
      if (n.matches("input, textarea, select, [contenteditable], video, audio")) return true;
      if (n.scrollWidth <= n.clientWidth + 1 || !/auto|scroll/.test(getComputedStyle(n).overflowX)) return false;
      return dx < 0 ? n.scrollLeft < n.scrollWidth - n.clientWidth - 1 : n.scrollLeft > 0;
    });
    const inScroller = (path) => path.some((n) => {
      if (!(n instanceof Element) || n === document.documentElement) return false;
      const cs = getComputedStyle(n);
      return /auto|scroll/.test(cs.overflowX + cs.overflowY);
    });
    // A row held from the browser's own sideways scrolling (see holdBoxes) is scrolled here, as the browser would: a
    // swipe on it more across than up or down moves it under the finger, and let go, it glides on, slowing as Safari's
    // own scrolling does, and comes to rest where it snaps, if it snaps (scroll-snap, its cards taken in the middle by
    // the scroll padding it has there: see holdAll). The innermost row under the finger that can still go its way goes;
    // one that can't goes nowhere, and neither does the page, as in the browser's (see contain). Left as the browser
    // has it: a swipe in from either end of the middle (beside another window, either may be the window's edge, where
    // Safari takes it to go back or forward), on a field or a player, held by the page's own script, or on text being
    // selected in the row (its handles). A touch on a row gliding stops it, as it stops the browser's, and there too a
    // tap that does only that is no click (else it opens the card it stopped on) and lets the row come to rest. A touch
    // elsewhere leaves it gliding.
    const KEEPS = "input, textarea, select, [contenteditable], video, audio";  // (fields and players: their touches their own)
    const RATE = Math.log(0.998);  // how a glide slows, a millisecond at a time (UIScrollView's normal deceleration)
    let drag = null;           // { row, snap, x, left, moves }: a row a finger scrolls
    const glides = new Map();  // rows let go, gliding on: row -> { snap, frame } (frame 0: stopped by a touch)
    let stopping = null, stopTap = null;  // a row a touch came down on and stopped, while it stays a tap; once it lifted
    const heldRowsIn = (path) => path.filter((n) => rowsHeld.has(n) && n.isConnected && n.scrollWidth > n.clientWidth + 1);
    const rangeOf = (row) => { const max = row.scrollWidth - row.clientWidth; return getComputedStyle(row).direction === "rtl" ? [-max, 0] : [0, max]; };
    // (Its own snapping, off while it moves here: the browser would snap each step to the nearest card.)
    const snapOf = (row) => { const t = getComputedStyle(row).scrollSnapType; return /^(x|inline|both)\b/.test(t) ? t : ""; };
    const hold = (row, snap) => { if (snap) setProp(row, "scroll-snap-type", "none"); };
    const rest = (row, snap) => { if (snap) unsetProps(row, ["scroll-snap-type"]); };
    // Where a row that snaps comes to rest, for a glide that would end at `at` going `way` (-1, 0, 1): the snap position
    // nearest it that way, as the cards' scroll-snap-align and margins and the row's scroll padding place them.
    function snapNear(row, snap, at, way) {
      const cs = getComputedStyle(row), r = row.getBoundingClientRect(), [lo, hi] = rangeOf(row), s = row.scrollLeft, rtl = cs.direction === "rtl";
      const left = r.left + row.clientLeft + (parseFloat(cs.scrollPaddingLeft) || 0), right = r.left + row.clientLeft + row.clientWidth - (parseFloat(cs.scrollPaddingRight) || 0);
      const spots = [];
      const look = (p, depth) => {
        for (const c of p.children) {
          const ccs = getComputedStyle(c);
          if (ccs.display === "none") continue;
          const align = ccs.scrollSnapAlign.split(/\s+/).pop();
          if (align !== "none") {
            const q = c.getBoundingClientRect(), a = q.left - (parseFloat(ccs.scrollMarginLeft) || 0), b = q.right + (parseFloat(ccs.scrollMarginRight) || 0);
            const d = align === (rtl ? "end" : "start") ? a - left : align === (rtl ? "start" : "end") ? b - right : (a + b - left - right) / 2;
            spots.push(Math.min(hi, Math.max(lo, s + d)));
          }
          if (depth < 3 && !/auto|scroll|hidden|clip/.test(ccs.overflowX)) look(c, depth + 1);
        }
      };
      look(row, 1);
      const ahead = way ? spots.filter((v) => (v - s) * way > -0.5) : spots, pool = ahead.length ? ahead : spots;
      let best = null;
      for (const v of pool) if (best === null || Math.abs(v - at) < Math.abs(best - at)) best = v;
      return best !== null && (/mandatory/.test(snap) || Math.abs(best - at) <= row.clientWidth / 3) ? best : null;
    }
    // Let go at v (points a millisecond along scrollLeft): glides on as Safari's would, or to where it snaps.
    function glideOn(row, snap, v) {
      const [lo, hi] = rangeOf(row), from = row.scrollLeft, end = Math.min(hi, Math.max(lo, from - v / RATE));
      const to = snap ? snapNear(row, snap, end, Math.abs(v) > 0.2 ? Math.sign(v) : 0) : null;
      const was = glides.get(row);
      if (was) { cancelAnimationFrame(was.frame); glides.delete(row); }
      if (to === null ? Math.abs(v) < 0.02 : Math.abs(to - from) < 0.5) { if (to !== null) row.scrollTo({ left: to, behavior: "instant" }); rest(row, snap); return; }
      // (To where it snaps: as fast as it was let go, slowing all the way there, in no more than a second or so.)
      const span = to === null ? 0 : (to - from) * v > 0 ? Math.max(250, Math.min(1200, (3 * (to - from)) / v)) : 300, t0 = performance.now();
      const glide = { snap, frame: 0 };
      const step = (now) => {
        if (glides.get(row) !== glide) return;
        const t = Math.max(0, now - t0);
        let p, done;
        if (to !== null) { done = t >= span; p = done ? to : to - (to - from) * (1 - t / span) ** 3; }
        else { p = from + (v * (Math.exp(RATE * t) - 1)) / RATE; done = Math.abs(v * Math.exp(RATE * t)) < 0.02 || p <= lo || p >= hi; }
        if (!row.isConnected) done = true;
        else row.scrollTo({ left: Math.min(hi, Math.max(lo, p)), behavior: "instant" });
        slidAt = performance.now();  // (the reader's: see rowScrolled)
        if (!done) { glide.frame = requestAnimationFrame(step); return; }
        glides.delete(row);
        rest(row, snap);
      };
      glide.frame = requestAnimationFrame(step);
      glides.set(row, glide);
    }
    // Rows a touch stopped gliding, the touch gone without scrolling them: they come to rest where they snap.
    function comeToRest(but = null) {
      for (const [row, { snap, frame }] of [...glides]) if (!frame && row !== but) glideOn(row, snap, 0);
    }
    function startDrag(e) {
      const x = e.touches[0].clientX, dx = x - swipe.x;
      const row = swipe.rows.find((r) => { const [lo, hi] = rangeOf(r); return dx < 0 ? r.scrollLeft < hi - 0.5 : r.scrollLeft > lo + 0.5; }) || swipe.rows[0];
      const glide = glides.get(row);
      comeToRest(row);
      let snap;
      if (glide) { cancelAnimationFrame(glide.frame); glides.delete(row); snap = glide.snap; }
      else { snap = snapOf(row); hold(row, snap); }
      drag = { row, snap, x, left: row.scrollLeft, moves: [[e.timeStamp, x]] };
    }
    function moveDrag(e) {
      const x = e.touches[0].clientX, [lo, hi] = rangeOf(drag.row);
      drag.row.scrollTo({ left: Math.min(hi, Math.max(lo, drag.left - (x - drag.x))), behavior: "instant" });
      drag.moves.push([e.timeStamp, x]);
      while (drag.moves.length > 2 && e.timeStamp - drag.moves[0][0] > 100) drag.moves.shift();
    }
    // (How fast the finger went over its last tenth of a second, if it was still going as it lifted.)
    function endDrag(e, still = false) {
      const { row, snap, moves } = drag, [t1, x1] = moves[moves.length - 1], [t0, x0] = moves[0];
      drag = null;
      const v = !still && t1 - t0 >= 8 && e.timeStamp - t1 < 60 ? -(x1 - x0) / (t1 - t0) : 0;
      glideOn(row, snap, Math.max(-6, Math.min(6, v)));
    }
    const selectedIn = (row) => { const sel = getSelection(); return !!sel && !sel.isCollapsed && sel.rangeCount > 0 && sel.getRangeAt(0).intersectsNode(row); };
    let lent = null, heard = null;  // a box that hears this touch's moves for as long as it lasts; the last move heard
    const giveBack = () => { if (lent) lent.removeEventListener("touchmove", onSwipe); lent = heard = null; };
    // Whether the page itself had Safari wait, the last touch: its first move could be stopped where no box of ours has
    // it wait. (Only that tells: a touch as it comes down reads as one that can't be stopped, with nothing listening for
    // that that may.)
    let waitedThere = false;
    addEventListener("touchstart", (e) => {
      swipe = null;
      stopping = null;
      giveBack();
      if (drag) endDrag(e, true);  // (a second finger)
      const path = e.composedPath();
      for (const [row, glide] of glides) {
        if (!glide.frame || !path.includes(row)) continue;
        cancelAnimationFrame(glide.frame);
        glide.frame = 0;
        if (e.touches.length === 1) stopping = { row, x: e.touches[0].clientX, y: e.touches[0].clientY };
      }
      if (!strip || wide || e.touches.length !== 1 || zoomed()) return;
      if (!(e.target instanceof Element)) return;
      const x = e.touches[0].clientX;
      const rows = path.some((n) => n instanceof Element && n.matches(KEEPS)) ? [] : heldRowsIn(path).filter((r) => !selectedIn(r));
      const { lo, hi } = clearBand(), edge = nearEdge(x) ? (x < (lo + hi) / 2 ? -1 : 1) : 0;
      if (!rows.length && (edge || getSelection()?.isCollapsed === false)) return;
      const across = rows.length ? 1 : carouselOf(e.target) ? 1 : inScroller(path) || performance.now() - slid < GLIDE ? 2 : 0;
      if (across) swipe = { x, y: e.touches[0].clientY, at: e.timeStamp, way: "", path, across, rows, edge };
      if (across === 2 && waitedThere) { lent = e.target; lent.addEventListener("touchmove", onSwipe, { passive: false }); }
    }, { passive: true, capture: true });
    // (Heard at the box Safari waits on, which alone may stop it, or else at the window.)
    onSwipe = (e) => {
      if (e === heard) return;
      if (!heard && (lent || e.currentTarget === window)) waitedThere = e.cancelable;
      heard = e;
      if (stopping && (e.touches.length !== 1 || Math.hypot(e.touches[0].clientX - stopping.x, e.touches[0].clientY - stopping.y) > pt(6))) stopping = null;
      if (drag && e.touches.length !== 1) endDrag(e, true);
      if (!swipe || e.touches.length !== 1) { swipe = null; return; }
      if (!swipe.way) {
        // (Far enough that a second finger landing for a pinch has come down, and short of where Safari starts to
        // scroll.)
        const dx = e.touches[0].clientX - swipe.x, dy = e.touches[0].clientY - swipe.y;
        if (Math.max(Math.abs(dx), Math.abs(dy)) < pt(6)) return;
        if (swipe.rows.length) {
          swipe.way = Math.abs(dx) > Math.abs(dy) && Math.sign(dx) !== -swipe.edge && !e.defaultPrevented && !swipe.rows.some(selectedIn) ? "x" : "y";
          if (swipe.way === "x") startDrag(e);
        } else swipe.way = Math.abs(dx) > swipe.across * Math.abs(dy) && e.timeStamp - swipe.at < 400 && !sideways(swipe.path, dx) ? "x" : "y";
      }
      if (swipe.way === "x" && e.cancelable && e.currentTarget !== window) e.preventDefault();
      if (drag) moveDrag(e);
    };
    addEventListener("touchmove", onSwipe, { passive: true });
    for (const type of ["touchend", "touchcancel"]) {
      addEventListener(type, (e) => {
        if (e.touches.length) return;
        giveBack();
        stopTap = stopping && type === "touchend" ? { row: stopping.row, at: performance.now() } : null;
        stopping = null;
        if (drag) endDrag(e, type === "touchcancel");
        else comeToRest();
      }, { passive: true, capture: true });
    }
    // (Its click comes as it lifts, or a few tenths of a second on where a double tap may zoom: see steer.)
    addEventListener("click", (e) => {
      if (!stopTap || !e.isTrusted || performance.now() - stopTap.at > 800 || !e.composedPath().includes(stopTap.row)) return;
      stopTap = null;
      e.preventDefault();
      e.stopImmediatePropagation();
    }, true);
    // A swipe may have slid a carousel the page's script moves: look again once it settles.
    for (const type of ["touchend", "touchcancel"]) {
      addEventListener(type, (e) => {
        touching = e.touches.length > 0;
        if (!touching && slidAt >= touchedAt) {
          slidAt = performance.now();  // (lifted from sliding: its glide)
          if (lastScroll < touchedAt) liftedAt = slidAt;  // (all of it still to come: see gliding)
        }
        if (strip && !touching) { liftBar(); pin(false, true); refixAllSoon(400); }
      }, { passive: true, capture: true });
    }
    // Taps open menus and drawers by switching a class, which adds no nodes.
    addEventListener("click", (e) => {
      if (!strip) return;
      lastPressed = { el: (e.target.closest && e.target.closest(CONTROL)) || e.target, at: performance.now() };
      seeBars();
      refixSoon(350);
      refixAllSoon(900);
    }, true);
    document.addEventListener("DOMContentLoaded", () => { consider(); if (strip) settle(); });
    // (Room given for good as the page came is decided anew now that it has, and as its fonts come: see scanMovers.)
    const come = () => { for (const row of early.keys()) anew.add(row); early.clear(); };
    addEventListener("load", () => { consider(); if (strip) { come(); settle(); } });
    // A page Safari loaded ahead while its address was typed, or kept from before, shows without loading again and may
    // have been laid out at another size: it is looked at again when it shows. Web fonts that arrive after the page was
    // looked over change how wide its words are. A page that slept while hidden is widened again (see sleep).
    const shows = () => { if (document.visibilityState !== "visible") return; asleep = false; if (strip && !byReader && zoomed()) unzoom(); consider(); if (strip) settle(); };
    // (A finger still down as Safari went to the background is never seen to lift: the page would stay where it slid.)
    document.addEventListener("visibilitychange", () => { touching = false; barUntil = 0; if (document.visibilityState === "hidden" && !takenBack()) sleep(); });
    document.addEventListener("visibilitychange", shows);
    addEventListener("pageshow", shows);
    document.addEventListener("prerenderingchange", shows);
    if (document.fonts) document.fonts.addEventListener("loadingdone", () => {
      if (!strip) return;
      come();
      // (A row to decide anew is, in the frame that shows the new letters, unless a finger is on the page.)
      if (anew.size && !moving()) refix(true);
      else refixAllSoon(300);
    });
    // Zooming in lets the page pan sideways again, and zooming back out holds it. Back at its own scale, the page is
    // looked at again, as what changed while it was zoomed into was left alone (see passing). The reader zooms with a
    // finger on the page or just off it (a double tap); a page that shows zoomed from the start was brought back so
    // (see sleep). Safari's page zoom moving to another step can look like a zoom for a moment, the scale changed
    // before the part shown, and is no reader's.
    let zoomedIn = zoomed();
    if (zoomedIn) scaled = byReader = true;
    if (window.visualViewport) visualViewport.addEventListener("resize", () => {
      noteShape();
      // The keyboard coming up for a field focused for a tap, or going down (see steer).
      if (keyboardUp()) reveal();
      else leaveRoom();
      if (strip) {
        pin();
        // Shown at another scale of Safari's own, no pinch: a window beside another that Safari settles after the page
        // was widened for the scale it showed first (see heldStill), or the page zoom set to another step. Nothing else
        // may tell of it: WebKit tells the window of a resize as the size it lays the window out for changes (the tag's
        // width stays), and 100vw that follows the part shown reads no pinch either. In the lab, played so, a page zoomed
        // to 85% stayed widened for 0.85 once Safari showed it at 0.65, narrower than the window. It is fitted to the
        // scale it is shown at now.
        if (strip && !zoomed() && Math.abs(scales().zoom / strip.zoom - 1) > 0.01) consider();  // (still widened: pin may let the page go)
      }
      // (Not widened yet, it is asked again: Safari may settle the part it shows after the window's last resize, and the
      // page stayed as it was until something else asked, a scroll.)
      else if (orig === null && !zoomed()) consider();
      if (zoomed() === zoomedIn) return;
      zoomedIn = !zoomedIn;
      byReader = zoomedIn && (touching || performance.now() - touchedAt < 1500);
      if (!zoomedIn) { consider(); if (strip) settle(); }
      else if (byReader) scaled = true;
      else if (strip && strip.side === "both") { zoomedIn = false; afresh(); }  // (Safari settling a window beside another after all, see heldStill)
      else if (strip) unzoom();  // (WebKit's, see unzoom)
    });
    for (const type of ["beforeinput", "input", "compositionupdate"]) addEventListener(type, (e) => { if (e.isTrusted) typedAt = performance.now(); }, { passive: true, capture: true });
    // Safari slides the page to a field that takes the keyboard (see revealing); it glides back once that is over.
    addEventListener("focusin", (e) => {
      // (One to write in that came to be so only now is ended before the strip before Safari looks where its caret is.)
      const at = e.composedPath()[0], host = strip && !passing() && at instanceof Element && writingAt(at);
      if (host) {
        const theirs = changes.takeRecords();  // (what the page has done just before, gone into right after)
        seekWriting();
        frozen = new Map();
        try { fitWriting(clearBand(), wordsIn, null, [host]); } finally { thaw(); }
        changes.takeRecords();  // its own restyling
        if (theirs.length) queueMicrotask(() => whenChanged(theirs));
      }
      // (In a page's own shadow tree, the field itself: the window hears only of the component it is in.)
      if (!strip || !takesKeys(e.composedPath()[0]) || !(touching || performance.now() - touchedAt < 1000 || keyboardUp())) return;
      focusedAt = performance.now();
      setTimeout(() => pin(true), 700);  // (should no scroll of the page's tell of it)
    });
    // A tap on a field, focused again as its mouseup comes where Safari would slide the page to it, and after the
    // page's own handlers of its click (see steer); with another field in focus, first as its mousedown ends (see
    // steerDown). Its touches after the page's own listeners: a page that takes the touch for itself (preventDefault)
    // is left to. So is a finger that came down on a page still scrolling: Safari only stops it there, and focuses
    // nothing.
    let tap = null;
    addEventListener("touchstart", (e) => {
      const target = e.composedPath()[0];  // (in a page's own shadow tree, the field itself)
      tap = strip && e.touches.length === 1 && !e.defaultPrevented && performance.now() - lastScroll > 120 ? { x: e.touches[0].clientX, y: e.touches[0].clientY, at: e.timeStamp, target, was: deepActive(), keys: keyboardUp() } : null;
    }, { passive: true });
    addEventListener("touchmove", (e) => {
      if (tap && (e.touches.length !== 1 || Math.hypot(e.touches[0].clientX - tap.x, e.touches[0].clientY - tap.y) > pt(10))) tap = null;
    }, { passive: true, capture: true });
    addEventListener("touchcancel", () => { tap = null; }, { passive: true, capture: true });
    addEventListener("touchend", (e) => {
      const t = tap;
      tap = null;
      tapUp = t && !e.touches.length && !e.defaultPrevented && e.timeStamp - t.at < 500 ? { ...t, end: performance.now() } : null;
      if (tapUp) tapped = tapUp;
    }, { passive: true });
    addEventListener("mousedown", steerDown);
    addEventListener("mouseup", steer, true);
    addEventListener("click", (e) => { steer(e); tapUp = null; });
    addEventListener("focusin", steerFocused);
    // Left for something that takes no keyboard, with no resize to tell the keyboard went (one on its own): the room
    // below the page goes all the same.
    addEventListener("focusout", (e) => {
      if (!steered || e.composedPath()[0] !== steered.field) return;  // (the field itself, as above)
      steered = null;
      if (!takesKeys(e.relatedTarget)) setTimeout(() => { if (!keyboardUp() && !takesKeys(deepActive())) leaveRoom(); }, 700);
    });
  }

  // Userscripts runs this script only once its extension has asked its app for the page's scripts (read from their
  // folder for every page), and Safari may draw the page at its own width before then: Clien's posts showed their dark
  // header ending before the strip, white under it, for 0.1 to 1 second after they came (his recording, 11-03). The
  // script then waited for the store as well before it looked at the page. It looks at once now: only a page turned
  // sideways waits for what the store keeps (see detect).
  function start() {
    stripKept = store.get("stripPhone", false).then((v) => v === true, () => false);
    stripKept.then((kept) => { if (kept && !stripPhone) { stripPhone = true; consider(); } });
    const begin = () => { wholeScreen(); watch(); tuckWatch(); shapeSeen = shapeNow(); consider(); };  // (our sheet first: it gives 100vw to read)
    if (!document.documentElement) {
      new MutationObserver((_, obs) => { if (document.documentElement) { obs.disconnect(); begin(); } }).observe(document, { childList: true });
    } else begin();
  }

  if (dbg) dbg.refix = () => refix(true);
  if (dbg) dbg.showBar = () => showBar();  // (tests: the scroll bar as a reader's scroll shows it, see test/strip-color.swift)
  if (dbg) dbg.state = () => ({ orig, ours, own: !!own, strip, stripPhone, yielded, scaled, asleep, rewrites: rewrites.length, others: others.size, edge: !!(edge && edge.isConnected), edgeOver: lifted.size, bar: document.documentElement.hasAttribute(BAR), fixed: fixed.size, movers: movers.length, insets: insets.size, content: meta?.getAttribute("content") || null,
    keepers: keepers.size, handed: handed.size, framed: document.documentElement.hasAttribute(FRAME), unframed, shift, moved: moved.size, standIns: standIns.size });
  if (dbg) dbg.keepers = () => [...keepers].map((e) => e.id || e.localName + (typeof e.className === "string" && e.className ? "." + e.className.trim().split(/\s+/)[0] : ""));
  if (dbg) dbg.gone = () => [...new Set([...fixed.keys(), ...insets.keys()])].filter((e) => !e.isConnected).length;  // tests: what is kept for boxes the page has taken out
  if (dbg) dbg.movers = () => movers.map((m) => ({ el: m.el.id || m.el.localName, cls: String(m.el.className).slice(0, 40), text: (m.el.textContent || "").trim().slice(0, 30), props: m.props }));
  if (dbg) dbg.reading = () => [...reading].map(([e, own]) => ({ el: nameOf(e), px: own.px, how: (lineRoom.get(e) || []).join(" "), out: [...own.out.keys()].map(nameOf), apart: [...own.apart].map(nameOf) }));
  if (dbg) dbg.insets = () => [...insets.keys()].map((e) => ({ el: e.id || e.localName, cls: String(e.className).slice(0, 40), text: (e.textContent || "").trim().replace(/\s+/g, " ").slice(0, 30) }));
  start();
})();
