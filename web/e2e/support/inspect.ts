/**
 * What the screen checks read from the page. It runs inside the browser, so it can't import anything: every helper
 * it needs is defined inside `inspectPage`.
 *
 * Layout rules (Junie categories "Layout overflow, clipping or overlap at some screen sizes" and on-map overlap):
 * - page-scroll: the page itself scrolls sideways.
 * - off-screen: text or a control sits past the left or right edge of the window, and nothing can scroll it into view.
 * - clipped-text: text runs past a box that cuts it off, and the box doesn't end it with an ellipsis or scroll.
 * - overlapping-text: two pieces of text are drawn on top of each other (text spilling out of its box into the next).
 * - broken-word: a word is split across two lines because its box is narrower than the word.
 * - overlap: two controls cover each other, so one of them can't be pointed at.
 * - squeezed-map: the review's map is too small to read or draw on.
 * - sideways-scroll: a box scrolls sideways without being built to (`data-scrolls-sideways`), hiding part of it.
 *
 * Wording rules (Junie category "Jargon or raw codes in the product UI"): see `wordingRules` in `wording.ts`, which the
 * test passes in, so this file only collects the text a coach can see or hear.
 */

export interface Problem {
  rule: "page-scroll" | "off-screen" | "clipped-text" | "overlapping-text" | "broken-word" | "overlap" | "squeezed-map" | "sideways-scroll";
  where: string;
  detail: string;
}

export interface PageReading {
  problems: Problem[];
  /** Every piece of text a coach can see or a screen reader says, with where it is. */
  texts: { where: string; text: string }[];
}

export function inspectPage(): PageReading {
  // Half a pixel of rounding happens everywhere; one more keeps subpixel layouts from failing.
  const slack = 1.5;
  const viewportWidth = document.documentElement.clientWidth;
  const problems: Problem[] = [];
  const texts: { where: string; text: string }[] = [];

  function describe(element: Element): string {
    const parts: string[] = [];
    let node: Element | null = element;
    while (node && node !== document.body && parts.length < 4) {
      let part = node.tagName.toLowerCase();
      const label = node.getAttribute("aria-label");
      if (node.id) part += `#${node.id}`;
      const classes = [...node.classList].slice(0, 2);
      if (classes.length) part += `.${classes.join(".")}`;
      if (label) part += `[aria-label="${label.slice(0, 40)}"]`;
      parts.unshift(part);
      node = node.parentElement;
    }
    const text = (element as HTMLElement).innerText?.trim().replace(/\s+/g, " ").slice(0, 50);
    return `${parts.join(" > ")}${text ? ` ("${text}")` : ""}`;
  }

  function hidden(element: Element) {
    if (element.closest("[inert], [hidden]")) return true;
    if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true })) {
      return true;
    }
    return false;
  }

  // Visually hidden text (the usual `sr-only` pattern) is for screen readers and is meant to be clipped.
  function visuallyHidden(element: Element) {
    for (let node: Element | null = element; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.clip !== "auto" && style.clip !== "") return true;
      if (style.clipPath !== "none" && /inset\(50%|inset\(100%/.test(style.clipPath)) return true;
      const rect = node.getBoundingClientRect();
      if (style.position === "absolute" && rect.width <= 1 && rect.height <= 1) return true;
    }
    return false;
  }

  // Ornamental text, hidden from screen readers and from the pointer, such as the sign-in page's moving words: it is
  // meant to run off the edges and behind the panel. It is still checked for wording.
  const decoration = (element: Element) => {
    const hiddenFromReaders = element.closest("[aria-hidden=true]");
    return !!hiddenFromReaders && getComputedStyle(hiddenFromReaders).pointerEvents === "none";
  };

  const scrolls = (value: string) => value === "auto" || value === "scroll";
  const clips = (value: string) => value !== "visible";

  /** The parts of these boxes that are not cut off by an ancestor hiding or scrolling its overflow. */
  function visibleParts(element: Element, rects: DOMRect[]) {
    let parts = rects.map((rect) => new DOMRect(rect.x, rect.y, rect.width, rect.height));
    for (let node: Element | null = element; node && node !== document.documentElement; node = node.parentElement) {
      const style = getComputedStyle(node);
      const x = clips(style.overflowX);
      const y = clips(style.overflowY);
      if (!x && !y) continue;
      const box = node.getBoundingClientRect();
      parts = parts.map((rect) => {
        const left = x ? Math.max(rect.left, box.left) : rect.left;
        const right = x ? Math.min(rect.right, box.right) : rect.right;
        const top = y ? Math.max(rect.top, box.top) : rect.top;
        const bottom = y ? Math.min(rect.bottom, box.bottom) : rect.bottom;
        return new DOMRect(left, top, Math.max(0, right - left), Math.max(0, bottom - top));
      }).filter((rect) => rect.width > 0 && rect.height > 0);
    }
    return parts;
  }

  /** The nearest ancestor that lets the coach scroll along this axis, if any. */
  function scroller(element: Element, axis: "x" | "y") {
    for (let node = element.parentElement; node && node !== document.documentElement; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (scrolls(axis === "x" ? style.overflowX : style.overflowY)) return node;
    }
    return null;
  }

  // ---- Page-level sideways scroll -------------------------------------------------------------------------------
  const page = document.scrollingElement ?? document.documentElement;
  if (page.scrollWidth > page.clientWidth + slack) {
    problems.push({
      rule: "page-scroll",
      where: "page",
      detail: `The page is ${page.scrollWidth}px wide in a ${page.clientWidth}px window, so it scrolls sideways.`,
    });
  }

  // ---- A panel that scrolls sideways when it isn't meant to ----------------------------------------------------
  // A panel that scrolls up and down also scrolls sideways once something in it is too wide, and what is past its
  // edge stays hidden until the coach thinks to scroll sideways (PR #66: the Buy levels card). Boxes built to scroll
  // sideways (the tab row, the round chips, wide tables) say so with `data-scrolls-sideways`.
  for (const box of document.body.querySelectorAll("*")) {
    if (box.matches("textarea, input, select, [data-scrolls-sideways]") || hidden(box)) continue;
    const style = getComputedStyle(box);
    if (!scrolls(style.overflowX) || box.scrollWidth <= box.clientWidth + slack) continue;
    problems.push({
      rule: "sideways-scroll",
      where: describe(box),
      detail: `Its content is ${box.scrollWidth}px wide in a ${box.clientWidth}px box, so part of it is hidden until `
        + "the box is scrolled sideways.",
    });
  }

  // ---- The round map, squeezed by what is around it -------------------------------------------------------------
  // At 320px the map once shrank to 47px tall under its notes. It must keep room to be read and drawn on.
  for (const map of document.querySelectorAll(".review-map svg.map-board")) {
    if (hidden(map)) continue;
    const rect = map.getBoundingClientRect();
    const least = Math.min(200, viewportWidth - 40);
    if (rect.width < least || rect.height < least) {
      problems.push({
        rule: "squeezed-map",
        where: describe(map),
        detail: `The map is ${Math.round(rect.width)} x ${Math.round(rect.height)}px; it needs at least ${least}px each way.`,
      });
    }
  }

  // ---- Text ------------------------------------------------------------------------------------------------------
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const reported = new Set<Element>();
  interface TextRun { element: Element; text: string; rects: DOMRect[] }
  const runs: TextRun[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent?.trim();
    const parent = node.parentElement;
    if (!text || !parent || hidden(parent)) continue;
    if (parent.closest("script, style, noscript, template")) continue;
    texts.push({ where: describe(parent), text });
    if (visuallyHidden(parent) || decoration(parent)) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const rects = [...range.getClientRects()].filter((rect) => rect.width > 0 && rect.height > 0);
    if (!rects.length) continue;
    const shown = visibleParts(parent, rects);
    // Text the browser shortens with an ellipsis is drawn shorter than its box says, so its box can't be compared.
    const shortened = (() => {
      for (let box: Element | null = parent; box && box !== document.body; box = box.parentElement) {
        if (getComputedStyle(box).textOverflow === "ellipsis" && box.scrollWidth > box.clientWidth) return true;
      }
      return false;
    })();
    if (!shortened) runs.push({ element: parent, text, rects: shown });
    // SVG text is placed by the map's own layout: only its overlaps are checked.
    if (parent.closest("svg")) continue;
    const left = Math.min(...rects.map((rect) => rect.left));
    const right = Math.max(...rects.map((rect) => rect.right));
    const top = Math.min(...rects.map((rect) => rect.top));
    const bottom = Math.max(...rects.map((rect) => rect.bottom));

    // Past the window's edge, with nothing to scroll it into view. Only what isn't already cut off counts.
    const shownLeft = Math.min(...shown.map((rect) => rect.left));
    const shownRight = Math.max(...shown.map((rect) => rect.right));
    if (shown.length && (shownRight > viewportWidth + slack || shownLeft < -slack) && !scroller(parent, "x")
      && !reported.has(parent)) {
      reported.add(parent);
      problems.push({
        rule: "off-screen",
        where: describe(parent),
        detail: `Text runs from ${Math.round(shownLeft)}px to ${Math.round(shownRight)}px in a ${viewportWidth}px window.`,
      });
      continue;
    }

    // Cut off by an ancestor that hides overflow. Past a box that scrolls along an axis, the coach can scroll to the
    // text, so boxes further out don't cut it off along that axis.
    let ellipsis = false;
    let scrolledX = false;
    let scrolledY = false;
    for (let box: Element | null = parent; box && box !== document.body; box = box.parentElement) {
      const style = getComputedStyle(box);
      if (style.textOverflow === "ellipsis" || (style.webkitLineClamp && style.webkitLineClamp !== "none")) {
        ellipsis = true;
      }
      const clipX = !scrolledX && clips(style.overflowX) && !scrolls(style.overflowX);
      const clipY = !scrolledY && clips(style.overflowY) && !scrolls(style.overflowY);
      scrolledX ||= scrolls(style.overflowX);
      scrolledY ||= scrolls(style.overflowY);
      if (!clipX && !clipY) continue;
      const outer = box.getBoundingClientRect();
      const inner = {
        left: outer.left + box.clientLeft,
        right: outer.left + box.clientLeft + box.clientWidth,
        top: outer.top + box.clientTop,
        bottom: outer.top + box.clientTop + box.clientHeight,
      };
      const cutX = clipX && (right > inner.right + slack || left < inner.left - slack);
      const cutY = clipY && (bottom > inner.bottom + slack || top < inner.top - slack);
      // A box that hides overflow along an axis that some ancestor scrolls is fine: the coach can scroll to it.
      if ((cutX || cutY) && !ellipsis && !reported.has(box)) {
        reported.add(box);
        problems.push({
          rule: "clipped-text",
          where: describe(box),
          detail: `"${text.slice(0, 60)}" is cut off ${cutX ? "at the side" : "at the top or bottom"}: the text `
            + `runs ${cutX ? `${Math.round(left)}-${Math.round(right)}px across` : `${Math.round(top)}-${Math.round(bottom)}px down`}, `
            + `the box shows ${cutX ? `${Math.round(inner.left)}-${Math.round(inner.right)}px` : `${Math.round(inner.top)}-${Math.round(inner.bottom)}px`}.`,
        });
        break;
      }
    }
    if (ellipsis) continue;

    // A word broken across two lines ("Mo" / "ve") because its box is narrower than the word.
    if (rects.length > 1 && !reported.has(parent)) {
      const content = node.textContent ?? "";
      for (const match of content.matchAll(/\S+/g)) {
        const word = document.createRange();
        word.setStart(node, match.index);
        word.setEnd(node, match.index + match[0].length);
        const lines = new Set([...word.getClientRects()].filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top)));
        if (lines.size > 1) {
          reported.add(parent);
          problems.push({
            rule: "broken-word",
            where: describe(parent),
            detail: `"${match[0]}" is split across ${lines.size} lines because its box is ${Math.round(parent.getBoundingClientRect().width)}px wide.`,
          });
          break;
        }
      }
    }
  }

  // Text over text, in the same layer: two labels drawn on top of each other can't be read. Text in an overlay (a
  // dialog, a tooltip, a panel with its own background) covers what is under it on purpose, and the players on the map
  // move over its area names on purpose.
  function layer(element: Element): Element {
    for (let node: Element | null = element; node; node = node.parentElement) {
      if (node.matches("dialog, [role=dialog], [role=tooltip], [popover], body")) return node;
      const style = getComputedStyle(node);
      const opaque = style.backgroundColor !== "rgba(0, 0, 0, 0)" && style.backgroundColor !== "transparent";
      if (style.position === "fixed" || style.position === "sticky" || (style.position === "absolute" && opaque)) return node;
    }
    return document.body;
  }
  const onMap = (run: TextRun) => run.element.closest(".map-player, .map-board foreignObject");
  for (let i = 0; i < runs.length; i += 1) {
    for (let j = i + 1; j < runs.length; j += 1) {
      const a = runs[i];
      const b = runs[j];
      if (a.element === b.element) continue;
      const box = (x: TextRun) => x.rects.reduce((all, rect) => ({
        left: Math.min(all.left, rect.left), right: Math.max(all.right, rect.right),
        top: Math.min(all.top, rect.top), bottom: Math.max(all.bottom, rect.bottom),
      }), { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity });
      const outerA = box(a);
      const outerB = box(b);
      if (outerA.right <= outerB.left || outerB.right <= outerA.left || outerA.bottom <= outerB.top || outerB.bottom <= outerA.top) continue;
      // A text box is taller than its letters (room for accents and descenders), so only the middle of each line
      // counts: tight line spacing isn't an overlap, letters on letters is.
      const core = (rect: DOMRect) => ({ left: rect.left, right: rect.right, top: rect.top + rect.height * .2, bottom: rect.bottom - rect.height * .2 });
      const touching = a.rects.map(core).some((x) => b.rects.map(core).some((y) =>
        Math.min(x.right, y.right) - Math.max(x.left, y.left) > 2 && Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top) > 2));
      if (!touching) continue;
      if (layer(a.element) !== layer(b.element)) continue;
      const mapA = onMap(a);
      const mapB = onMap(b);
      // Faces sit on their exact places, so close players' faces, and the letters shown when there is no portrait,
      // overlap on purpose (docs/DECISIONS.md, "Faces on exact places").
      const face = (run: TextRun) => run.element.closest(".map-player");
      if (face(a) && face(b) && face(a) !== face(b)) continue;
      if ((mapA && !mapB && b.element.closest("svg")) || (mapB && !mapA && a.element.closest("svg"))) continue;
      if (reported.has(a.element) && reported.has(b.element)) continue;
      reported.add(a.element);
      reported.add(b.element);
      problems.push({
        rule: "overlapping-text",
        where: `${describe(a.element)} and ${describe(b.element)}`,
        detail: `"${a.text.slice(0, 40)}" and "${b.text.slice(0, 40)}" are drawn on top of each other.`,
      });
    }
  }

  // What a screen reader says that isn't in the text: labels, tooltips, placeholders and picture descriptions.
  for (const element of document.body.querySelectorAll("[aria-label], [title], [placeholder], img[alt], [aria-valuetext]")) {
    if (element.closest("[inert], [hidden], [aria-hidden=true]")) continue;
    for (const name of ["aria-label", "title", "placeholder", "alt", "aria-valuetext"]) {
      const value = element.getAttribute(name)?.trim();
      if (value) texts.push({ where: `${describe(element)} ${name}`, text: value });
    }
  }
  texts.push({ where: "page title", text: document.title });

  // ---- Controls --------------------------------------------------------------------------------------------------
  const selector = [
    "a[href]", "button", "input:not([type=hidden])", "select", "textarea", "summary",
    "[role=button]", "[role=tab]", "[role=radio]", "[role=slider]", "[role=checkbox]", "[role=switch]",
    "[role=menuitem]", "[role=option]", "[tabindex]:not([tabindex='-1'])",
  ].join(", ");
  // While a modal dialog is open, only its own controls can be used.
  const modals = [...document.querySelectorAll("dialog[open], [role=dialog][aria-modal=true]")]
    .filter((dialog) => !hidden(dialog));
  const scope = modals.at(-1) ?? document.body;
  // A pop-up that is not modal, such as the list of rounds, a round's buy card or the settings, covers what is under it on
  // purpose and closes on any click outside it. While it is open, the controls it covers don't count.
  const popUps = [...scope.querySelectorAll("[role=dialog]:not([aria-modal=true]), .round-buy-card")]
    .filter((popUp) => !hidden(popUp)).map((popUp) => ({ popUp, rect: popUp.getBoundingClientRect() }));
  const underPopUp = (element: Element, rect: DOMRect) => popUps.some((open) => !open.popUp.contains(element)
    && rect.left < open.rect.right && open.rect.left < rect.right && rect.top < open.rect.bottom && open.rect.top < rect.bottom);

  interface Control { element: Element; rect: { left: number; right: number; top: number; bottom: number } }
  const controls: Control[] = [];
  for (const element of scope.querySelectorAll(selector)) {
    if (hidden(element) || visuallyHidden(element) || (element as HTMLInputElement).disabled) continue;
    const rect = element.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1 || underPopUp(element, rect)) continue;
    // The part of the control that can be seen: anything outside a box that hides or scrolls overflow is cut off.
    const visible = { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
    for (let node = element.parentElement; node && node !== document.documentElement; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (!clips(style.overflowX) && !clips(style.overflowY)) continue;
      const box = node.getBoundingClientRect();
      if (clips(style.overflowX)) {
        visible.left = Math.max(visible.left, box.left);
        visible.right = Math.min(visible.right, box.right);
      }
      if (clips(style.overflowY)) {
        visible.top = Math.max(visible.top, box.top);
        visible.bottom = Math.min(visible.bottom, box.bottom);
      }
    }
    if (visible.right - visible.left < 1 || visible.bottom - visible.top < 1) continue;
    controls.push({ element, rect: visible });

    if ((visible.right > viewportWidth + slack || visible.left < -slack) && !scroller(element, "x")) {
      problems.push({
        rule: "off-screen",
        where: describe(element),
        detail: `The control runs from ${Math.round(visible.left)}px to ${Math.round(visible.right)}px in a `
          + `${viewportWidth}px window, so part of it can't be reached.`,
      });
    }
  }

  for (let i = 0; i < controls.length; i += 1) {
    for (let j = i + 1; j < controls.length; j += 1) {
      const a = controls[i];
      const b = controls[j];
      if (a.element.contains(b.element) || b.element.contains(a.element)) continue;
      // A label and the input it names are one control.
      const label = (x: Element, y: Element) => x instanceof HTMLLabelElement && x.control === y;
      if (label(a.element, b.element) || label(b.element, a.element)) continue;
      // Faces of players standing close overlap on purpose: each sits on its exact place, and the hovered or focused
      // one comes to the top (docs/DECISIONS.md, "Faces on exact places").
      const face = (control: Control) => control.element.matches(".map-player");
      if (face(a) && face(b)) continue;
      const width = Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left);
      const height = Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top);
      if (width <= 2 || height <= 2) continue;
      // A control drawn on top of a larger one, such as a button over the map's drawing area, is layered on
      // purpose: it is fine as long as the one on top is the one the pointer reaches.
      const inside = (inner: Control, outer: Control) => inner.rect.left >= outer.rect.left - slack
        && inner.rect.right <= outer.rect.right + slack && inner.rect.top >= outer.rect.top - slack
        && inner.rect.bottom <= outer.rect.bottom + slack;
      const onTop = (control: Control) => {
        const x = (control.rect.left + control.rect.right) / 2;
        const y = (control.rect.top + control.rect.bottom) / 2;
        if (x < 0 || y < 0 || x > viewportWidth || y > window.innerHeight) return true;
        const hit = document.elementFromPoint(x, y);
        // A face under another face is still on top of everything else.
        const facesOver = control.element.matches(".map-player") && !!hit?.closest(".map-player");
        return !!hit && (control.element === hit || control.element.contains(hit) || facesOver);
      };
      const area = (control: Control) => (control.rect.right - control.rect.left) * (control.rect.bottom - control.rect.top);
      const surface = (small: Control, large: Control) => area(large) >= 8 * area(small) && onTop(small);
      if ((inside(a, b) && onTop(a)) || (inside(b, a) && onTop(b)) || surface(a, b) || surface(b, a)) continue;
      problems.push({
        rule: "overlap",
        where: `${describe(a.element)} and ${describe(b.element)}`,
        detail: `The two controls overlap by ${Math.round(width)} x ${Math.round(height)}px, so one covers the other.`,
      });
    }
  }

  return { problems, texts };
}
