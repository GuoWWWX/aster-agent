type ProseStreamState = {
  prefixHtml: string;
  trailingText: string;
};

const MAX_STREAM_CHUNK_SPANS = 12;
const PROSE_TAGS = new Set(["P", "LI", "H1", "H2", "H3", "H4", "H5", "H6"]);
const PROTECTED_INLINE_SELECTOR = "[data-message-reference], [data-artifact-reference], input";
const NESTED_BLOCK_SELECTOR =
  "p, ul, ol, blockquote, pre, table, hr, figure, aside, details, .agent-markdown__code-block, .agent-markdown__table-scroll, .agent-markdown__mermaid";

const canonicalOuterHtml = new WeakMap<Element, string>();
const proseStreamState = new WeakMap<Element, ProseStreamState>();

function isStreamChunkSpan(node: Node | null): node is HTMLSpanElement {
  return node !== null
    && node.nodeType === Node.ELEMENT_NODE
    && (node as Element).tagName === "SPAN"
    && (node as Element).classList.contains("agent-markdown__stream-chunk");
}

function isProtectedProseElement(element: Element): boolean {
  if (element.querySelector(PROTECTED_INLINE_SELECTOR) !== null) {
    return true;
  }
  return element.tagName === "LI" && element.querySelector(NESTED_BLOCK_SELECTOR) !== null;
}

function isSimpleProseElement(element: Element): boolean {
  return PROSE_TAGS.has(element.tagName) && !isProtectedProseElement(element);
}

function isNestedBlockListItem(element: Element): boolean {
  return element.tagName === "LI" && element.querySelector(NESTED_BLOCK_SELECTOR) !== null;
}

function extractProseState(element: Element): ProseStreamState {
  const nodes = [...element.childNodes];
  let trailingStart = nodes.length;
  while (trailingStart > 0 && nodes[trailingStart - 1]!.nodeType === Node.TEXT_NODE) {
    trailingStart -= 1;
  }

  let prefixHtml = "";
  if (trailingStart > 0) {
    const scratch = element.ownerDocument.createElement("div");
    for (let index = 0; index < trailingStart; index += 1) {
      scratch.appendChild(nodes[index]!.cloneNode(true));
    }
    prefixHtml = scratch.innerHTML;
  }

  let trailingText = "";
  for (let index = trailingStart; index < nodes.length; index += 1) {
    trailingText += nodes[index]!.textContent ?? "";
  }

  return { prefixHtml, trailingText };
}

function recordCanonicalSubtree(root: Element): void {
  canonicalOuterHtml.set(root, root.outerHTML);
  if (isSimpleProseElement(root)) {
    proseStreamState.set(root, extractProseState(root));
  }
  // Only these children participate in recursive reconciliation. In particular,
  // never serialize thousands of individual syntax tokens on a code-block mount.
  if (root.matches("ul, ol, blockquote") || isNestedBlockListItem(root)) {
    for (const child of root.children) recordCanonicalSubtree(child);
  } else if (root.classList.contains("agent-markdown__table-block")) {
    const toolbar = root.firstElementChild;
    if (toolbar) canonicalOuterHtml.set(toolbar, toolbar.outerHTML);
    for (const row of root.querySelectorAll(":scope > .agent-markdown__table-scroll > table > tbody > tr")) {
      canonicalOuterHtml.set(row, row.outerHTML);
    }
  }
}

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

// Spread one IPC burst across a few paints without delaying delivery, parsing
// Markdown again, or scheduling a React update per character.
function appendStreamText(element: Element, text: string): void {
  const parts = text.length < 6 || text.length > 512 ? 1 : text.length < 12 ? 2 : 3;
  const segments = parts > 1 ? graphemes.segment(text) : null;
  let start = 0;
  for (let i = 1; i <= parts; i++) {
    const end = i === parts ? text.length : segments?.containing(Math.floor(text.length * i / parts))?.index ?? text.length;
    if (end <= start) continue;
    const span = element.ownerDocument.createElement("span");
    span.className = "agent-markdown__stream-chunk";
    if (start) span.style.animationDelay = (i - 1) * 16 + "ms";
    span.textContent = text.slice(start, end);
    element.appendChild(span);
    start = end;
  }
  coalesceOverflowStreamChunks(element);
}

function coalesceOverflowStreamChunks(element: Element): void {
  const trailingChunks: HTMLSpanElement[] = [];
  let cursor = element.lastChild;
  while (isStreamChunkSpan(cursor)) {
    trailingChunks.unshift(cursor);
    cursor = cursor.previousSibling;
  }
  if (trailingChunks.length <= MAX_STREAM_CHUNK_SPANS) {
    return;
  }

  const overflowCount = trailingChunks.length - MAX_STREAM_CHUNK_SPANS;
  const overflow = trailingChunks.slice(0, overflowCount);
  const overflowText = overflow.map((span) => span.textContent ?? "").join("");
  const firstOverflow = overflow[0]!;
  const beforeOverflow = firstOverflow.previousSibling;

  if (beforeOverflow !== null && beforeOverflow.nodeType === Node.TEXT_NODE) {
    (beforeOverflow as Text).data += overflowText;
  } else {
    element.insertBefore(element.ownerDocument.createTextNode(overflowText), firstOverflow);
  }

  for (const span of overflow) {
    span.remove();
  }
}

function patchProseElement(existingEl: Element, nextEl: Element): void {
  const prevState = proseStreamState.get(existingEl);
  const nextState = extractProseState(nextEl);

  if (
    prevState !== undefined
    && prevState.prefixHtml === nextState.prefixHtml
    && nextState.trailingText.startsWith(prevState.trailingText)
  ) {
    const delta = nextState.trailingText.slice(prevState.trailingText.length);
    if (delta.length > 0) {
      appendStreamText(existingEl, delta);
    }
    proseStreamState.set(existingEl, nextState);
    return;
  }

  const prevFullText = existingEl.textContent ?? "";
  const nextFullText = nextEl.textContent ?? "";
  existingEl.replaceChildren(...nextEl.childNodes);

  if (prevState !== undefined) {
    const lastChild = existingEl.lastChild;
    if (lastChild !== null && lastChild.nodeType === Node.TEXT_NODE && nextState.trailingText.length > 0) {
      const trailingNode = lastChild as Text;
      const addedChars = nextFullText.length - prevFullText.length;
      // Closing a Markdown delimiter can reinterpret earlier text. Never
      // fade the old sentence again when it becomes bold or a link.
      if (addedChars > 0 && nextFullText.startsWith(prevFullText)) {
        const length = Math.min(addedChars, trailingNode.length);
        const addedTail = trailingNode.data.slice(-length);
        trailingNode.deleteData(trailingNode.length - length, length);
        appendStreamText(existingEl, addedTail);
      }
    } else if (lastChild !== null && lastChild.nodeType === Node.ELEMENT_NODE
      && nextFullText.startsWith(prevFullText) && nextFullText.length > prevFullText.length) {
      (lastChild as Element).setAttribute("data-stream-inline-enter", "true");
    }
  }

  proseStreamState.set(existingEl, nextState);
}

function syncCodeBlock(existingEl: Element, nextEl: Element): boolean {
  if (
    !existingEl.classList.contains("agent-markdown__code-block")
    || !nextEl.classList.contains("agent-markdown__code-block")
    || existingEl.getAttribute("data-language") !== nextEl.getAttribute("data-language")
  ) {
    return false;
  }
  const currentSource = existingEl.querySelector<HTMLTemplateElement>("template");
  const incomingSource = nextEl.querySelector<HTMLTemplateElement>("template");
  if (currentSource || incomingSource) {
    // The template owns the exact copyable text. Leave React's adjacent editor
    // mount intact. A fence closing into a live preview still replaces the card.
    if (!currentSource?.hasAttribute("data-code-source") || !incomingSource?.hasAttribute("data-code-source")) return false;
    currentSource.replaceWith(incomingSource);
    return true;
  }
  const existingCode = existingEl.querySelector("pre > code");
  const nextCode = nextEl.querySelector("pre > code");
  if (existingCode === null || nextCode === null) {
    return false;
  }

  const nextHeaderLabel = nextEl.querySelector(".agent-markdown__code-header > span")?.textContent ?? null;
  const existingHeaderLabel = existingEl.querySelector(".agent-markdown__code-header > span");
  if (
    existingHeaderLabel !== null
    && nextHeaderLabel !== null
    && existingHeaderLabel.textContent !== nextHeaderLabel
  ) {
    existingHeaderLabel.textContent = nextHeaderLabel;
  }
  // Highlighting can change earlier tokens (e.g. a closing string). Compare
  // the actual parsed nodes, then move only the changed suffix into place.
  let current = existingCode.firstChild;
  let incoming = nextCode.firstChild;
  while (current && incoming && current.isEqualNode(incoming)) {
    current = current.nextSibling;
    incoming = incoming.nextSibling;
  }
  while (current) {
    const obsolete = current;
    current = current.nextSibling;
    obsolete.remove();
  }
  while (incoming) {
    const added = incoming;
    incoming = incoming.nextSibling;
    existingCode.appendChild(added);
  }
  return true;
}

function syncTableBlock(existing: Element, next: Element): boolean {
  // The renderer wraps both the toolbar and scroller. Reconciling only a
  // top-level scroller would replace the entire table for every new row.
  if (!existing.classList.contains("agent-markdown__table-block")
    || !next.classList.contains("agent-markdown__table-block")) return false;
  const tableSelector = ":scope > .agent-markdown__table-scroll > table";
  const current = existing.querySelector<HTMLTableElement>(tableSelector);
  const incoming = next.querySelector<HTMLTableElement>(tableSelector);
  const body = current?.tBodies[0];
  const rows = incoming?.tBodies[0];
  if (!current || !incoming || !body || !rows) return false;

  // A late caption, header or theme change requires the normal full patch.
  const toolbar = existing.firstElementChild;
  if (!toolbar || canonicalOuterHtml.get(toolbar) !== next.firstElementChild?.outerHTML
    || current.caption?.outerHTML !== incoming.caption?.outerHTML
    || current.tHead?.outerHTML !== incoming.tHead?.outerHTML) return false;
  reconcileElementList(body, [...rows.children]);
  return true;
}

function replaceWithEnteringBlock(existingEl: Element, nextEl: Element): void {
  recordCanonicalSubtree(nextEl);
  existingEl.replaceWith(nextEl);
  nextEl.setAttribute("data-stream-enter", "true");
}

function appendEnteringBlock(parent: Element, nextEl: Element): void {
  recordCanonicalSubtree(nextEl);
  parent.appendChild(nextEl);
  nextEl.setAttribute("data-stream-enter", "true");
}

function reconcileElementList(parent: Element, nextElements: Element[], offset = 0): void {
  const existingCount = parent.children.length - offset;
  let firstDiffIndex = 0;

  while (firstDiffIndex < existingCount && firstDiffIndex < nextElements.length) {
    const existingEl = parent.children[offset + firstDiffIndex]!;
    const nextEl = nextElements[firstDiffIndex]!;
    if (canonicalOuterHtml.get(existingEl) !== nextEl.outerHTML) {
      break;
    }
    firstDiffIndex += 1;
  }

  while (parent.children.length > offset + nextElements.length) {
    parent.lastElementChild?.remove();
  }

  for (let index = firstDiffIndex; index < nextElements.length; index += 1) {
    const nextEl = nextElements[index]!;
    const nextOuterHtml = nextEl.outerHTML;

    if (offset + index >= parent.children.length) {
      appendEnteringBlock(parent, nextEl);
      continue;
    }

    const existingEl = parent.children[offset + index]!;
    if (existingEl.tagName !== nextEl.tagName) {
      replaceWithEnteringBlock(existingEl, nextEl);
      continue;
    }

    if (
      existingEl.tagName === "UL"
      || existingEl.tagName === "OL"
      || existingEl.tagName === "BLOCKQUOTE"
    ) {
      if (existingEl.className !== nextEl.className) {
        existingEl.className = nextEl.className;
      }
      reconcileElementList(existingEl, [...nextEl.children]);
      canonicalOuterHtml.set(existingEl, nextOuterHtml);
      continue;
    }

    if (syncCodeBlock(existingEl, nextEl)) {
      canonicalOuterHtml.set(existingEl, nextOuterHtml);
      continue;
    }

    if (syncTableBlock(existingEl, nextEl)) {
      canonicalOuterHtml.set(existingEl, nextOuterHtml);
      continue;
    }

    if (
      isSimpleProseElement(existingEl)
      && isSimpleProseElement(nextEl)
      && existingEl.className === nextEl.className
    ) {
      patchProseElement(existingEl, nextEl);
      canonicalOuterHtml.set(existingEl, nextOuterHtml);
      continue;
    }

    if (
      isNestedBlockListItem(existingEl)
      && isNestedBlockListItem(nextEl)
      && existingEl.className === nextEl.className
    ) {
      reconcileElementList(existingEl, [...nextEl.children]);
      canonicalOuterHtml.set(existingEl, nextOuterHtml);
      continue;
    }

    replaceWithEnteringBlock(existingEl, nextEl);
  }
}

/**
 * Incrementally patches a streaming `.agent-markdown` host without tearing down completed blocks,
 * attaching CSS entrance markers only to newly appended blocks and text chunks.
 */
export function patchStreamingMarkdownHost(
  host: HTMLElement,
  nextHtml: string,
  options: { isInitial: boolean },
): void {
  // Match only complete top-level blocks. If late Markdown syntax changes
  // any prior block, parse and reconcile from the first mismatch as usual.
  let offset = 0;
  let start = 0;
  if (!options.isInitial) {
    for (const child of host.children) {
      const html = canonicalOuterHtml.get(child);
      if (!html || !nextHtml.startsWith(html, start)) break;
      start += html.length;
      while (nextHtml[start] === "\n") start++;
      offset++;
    }
  }
  const template = host.ownerDocument.createElement("template");
  template.innerHTML = nextHtml.slice(start);

  for (const node of template.content.childNodes) {
    if (node.nodeType !== Node.ELEMENT_NODE && (node.textContent ?? "").trim().length > 0) {
      if (offset) template.innerHTML = nextHtml;
      host.replaceChildren(...template.content.childNodes);
      return;
    }
  }

  const nextElements = [...template.content.children];
  if (options.isInitial) {
    host.replaceChildren();
    for (const nextEl of nextElements) {
      recordCanonicalSubtree(nextEl);
      host.appendChild(nextEl);
      nextEl.setAttribute("data-stream-initial", "true");
    }
    return;
  }

  reconcileElementList(host, nextElements, offset);
}
