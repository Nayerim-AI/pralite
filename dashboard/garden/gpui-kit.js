// Pralite × Code Garden: a small DOM stand-in for the parts of Herdr's `gpui-kit` builder API
// that the Code Garden sprites use, so plant.js / sky.js / scenes.js run in the browser unchanged.
//
// A builder records styles, children, loops and transitions; `mount(node)` turns it into DOM.
// - numbers are pixels
// - `.loop(prop, { from, to, period, easing })` becomes an infinite, alternating Web Animation
// - `.transition(prop, { duration, delay, easing })` is recorded; `playTransitions()` animates
//   between two builds of the same tree (matched by `.id()`), which is how scenes move.
// Unknown methods are accepted and ignored, so layout-only calls never break a sprite.

const PX_PROPS = new Set(["left", "top", "right", "bottom", "width", "height", "minWidth", "maxWidth", "minHeight", "gap",
  "paddingLeft", "paddingRight", "paddingTop", "paddingBottom", "marginLeft", "marginRight", "marginTop", "marginBottom",
  "borderRadius", "fontSize", "borderWidth", "borderTopWidth"]);
const LOOP_PROP = { left: "left", top: "top", opacity: "opacity", right: "right", bottom: "bottom" };

const cssValue = (prop, v) => (typeof v === "number" && PX_PROPS.has(prop) ? `${v}px` : String(v));

class Node {
  constructor(tag = "div") {
    this.tag = tag;
    this.style = {};
    this.kids = [];
    this.loops = [];
    this.trans = [];
    this.attrs = {};
    this.handlers = {};
    this.hoverStyle = null;
  }
  set(prop, v) { this.style[prop] = v; return this; }
  // position
  absolute() { return this.set("position", "absolute"); }
  relative() { return this.set("position", "relative"); }
  left(v) { return this.set("left", v); }
  top(v) { return this.set("top", v); }
  right(v) { return this.set("right", v); }
  bottom(v) { return this.set("bottom", v); }
  z(v) { return this.set("zIndex", v); }
  // size
  w(v) { return this.set("width", v); }
  h(v) { return this.set("height", v); }
  size(v) { return this.set("width", v).set("height", v); }
  size_full() { return this.set("width", "100%").set("height", "100%"); }
  w_full() { return this.set("width", "100%"); }
  h_full() { return this.set("height", "100%"); }
  min_w(v) { return this.set("minWidth", v); }
  max_w(v) { return this.set("maxWidth", v); }
  // flex
  flex() { return this.set("display", "flex"); }
  flex_none() { return this.set("flex", "none"); }
  flex_1() { return this.set("flex", "1 1 0%"); }
  items_center() { return this.set("alignItems", "center"); }
  items_end() { return this.set("alignItems", "flex-end"); }
  justify_center() { return this.set("justifyContent", "center"); }
  justify_between() { return this.set("justifyContent", "space-between"); }
  gap(v) { return this.set("gap", v); }
  // spacing
  p(v) { return this.set("padding", `${v}px`); }
  px(v) { return this.set("paddingLeft", v).set("paddingRight", v); }
  py(v) { return this.set("paddingTop", v).set("paddingBottom", v); }
  pl(v) { return this.set("paddingLeft", v); }
  pr(v) { return this.set("paddingRight", v); }
  pb(v) { return this.set("paddingBottom", v); }
  mx(v) { return this.set("marginLeft", v).set("marginRight", v); }
  mb(v) { return this.set("marginBottom", v); }
  // look
  bg(c) { return this.set("background", c); }
  opacity(v) { return this.set("opacity", v); }
  overflow_hidden() { return this.set("overflow", "hidden"); }
  rounded(v) { return this.set("borderRadius", v); }
  rounded_full() { return this.set("borderRadius", "9999px"); }
  border(v) { return this.set("borderWidth", v).set("borderStyle", "solid"); }
  border_t(v) { return this.set("borderTopWidth", v).set("borderTopStyle", "solid"); }
  border_color(c) { return this.set("borderColor", c); }
  text_color(c) { return this.set("color", c); }
  text_size(v) { return this.set("fontSize", v); }
  text_center() { return this.set("textAlign", "center"); }
  font_semibold() { return this.set("fontWeight", "600"); }
  truncate() { return this.set("overflow", "hidden").set("textOverflow", "ellipsis").set("whiteSpace", "nowrap"); }
  cursor_pointer() { return this.set("cursor", "pointer"); }
  // behaviour
  id(v) { this.nodeId = String(v); return this; }
  tooltip(t) { this.attrs.title = t; return this; }
  when(cond, fn) { return cond ? fn(this) ?? this : this; }
  on_click(fn) { this.handlers.click = fn; return this; }
  hover(fn) { const probe = tolerant(new Node()); fn(probe); this.hoverStyle = probe.style; return this; }
  // tree
  child(c) { if (c !== null && c !== undefined && c !== false) this.kids.push(c); return this; }
  children(list) { for (const c of list ?? []) this.child(c); return this; }
  // motion
  loop(prop, o) { this.loops.push({ prop, ...o }); return this; }
  transition(prop, o) { this.trans.push({ prop, ...o }); return this; }
}

// Accept any other gpui-kit call as a no-op so a sprite never throws on a layout-only method.
const tolerant = (node) =>
  new Proxy(node, {
    get(target, key, recv) {
      if (key in target) {
        const v = Reflect.get(target, key, recv);
        return typeof v === "function" ? (...a) => v.apply(recv, a) : v;
      }
      if (typeof key === "symbol") return undefined;
      return () => recv;
    },
  });

export const div = () => tolerant(new Node("div"));
export const svg = () => tolerant(new Node("span"));
export const image = () => tolerant(new Node("span"));
export class View {}

const unwrap = (n) => n; // Proxy forwards property reads to the Node.

/** Builds DOM for a builder tree. `ids` collects nodes that carry an id (for transitions). */
export function mount(node, ids = new Map()) {
  if (typeof node === "string" || typeof node === "number") return document.createTextNode(String(node));
  const n = unwrap(node);
  const el = document.createElement(n.tag);
  for (const [k, v] of Object.entries(n.style)) el.style[k] = cssValue(k, v);
  for (const [k, v] of Object.entries(n.attrs)) el.setAttribute(k, v);
  if (n.handlers.click) el.addEventListener("click", (ev) => n.handlers.click(ev, { stop_propagation: () => ev.stopPropagation() }));
  if (n.hoverStyle) {
    const base = {};
    for (const k of Object.keys(n.hoverStyle)) base[k] = el.style[k];
    el.addEventListener("mouseenter", () => { for (const [k, v] of Object.entries(n.hoverStyle)) el.style[k] = cssValue(k, v); });
    el.addEventListener("mouseleave", () => { for (const [k, v] of Object.entries(base)) el.style[k] = v; });
  }
  for (const c of n.kids) el.appendChild(mount(c, ids));
  for (const l of n.loops) {
    const prop = LOOP_PROP[l.prop];
    if (!prop || !el.animate) continue;
    const v = (x) => (prop === "opacity" ? String(x) : `${x}px`);
    el.animate([{ [prop]: v(l.from) }, { [prop]: v(l.to) }], {
      duration: Math.max(60, l.period ?? 1000),
      iterations: Infinity,
      direction: "alternate",
      easing: l.easing ?? "ease-in-out",
    });
  }
  if (n.nodeId) ids.set(n.nodeId, { el, node: n });
  return el;
}

/**
 * Animates each id'd node with a recorded transition from its value in `before` to its value in `after`
 * (two builds of the same tree). The element in `afterIds` keeps the final value.
 */
export function playTransitions(beforeIds, afterIds) {
  for (const [id, { el, node }] of afterIds) {
    const prev = beforeIds.get(id)?.node;
    if (!prev || !el.animate) continue;
    for (const t of node.trans) {
      const from = prev.style[t.prop];
      const to = node.style[t.prop];
      if (from === undefined || to === undefined || from === to) continue;
      el.animate([{ [t.prop]: cssValue(t.prop, from) }, { [t.prop]: cssValue(t.prop, to) }], {
        duration: Math.max(1, t.duration ?? 300),
        delay: t.delay ?? 0,
        easing: t.easing ?? "linear",
        fill: "backwards",
      });
    }
  }
}
