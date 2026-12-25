/**
 * The smallest thing that can stand in for JSX.
 *
 * There is no framework here and no build step: the browser loads these modules
 * as written. `h` builds real DOM nodes, and each screen keeps its own state in
 * a closure and mutates the few nodes that change. That is deliberate rather
 * than primitive — re-rendering a whole screen on every keystroke is what makes
 * a text field lose its caret, and this app has fields people type URLs into.
 */

/** Attributes that must be set as properties, not with setAttribute. */
const PROPS = new Set(["value", "checked", "disabled", "selected", "textContent"]);

export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (PROPS.has(k)) el[k] = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  add(el, kids);
  return el;
}

/** Namespaced sibling of `h`, for anything inside an <svg>. */
export function s(tag, props, ...kids) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    el.setAttribute(k, v === true ? "" : String(v));
  }
  add(el, kids);
  return el;
}

function add(el, kids) {
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false || kid === "") continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
}

/** Replace everything inside `el` with `kids`. */
export function fill(el, ...kids) {
  el.replaceChildren();
  add(el, kids);
  return el;
}

/** Mirrors React's `cond && <x/>` without putting `false` in the tree. */
export const when = (cond, make) => (cond ? make() : null);
