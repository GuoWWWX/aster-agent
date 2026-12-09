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
  for (const descendant of root.querySelectorAll("*")) {
    canonicalOuterHtml.set(descendant, descendant.outerHTML);
    if (isSimpleProseElement(descendant)) {
      proseStreamState.set(descendant, extractProseState(descendant));
    }
  }
}

function createStreamChunkSpan(doc: Document, text: string): HTMLSpanElement {
  const span = doc.createElement("span");
  span.className = "agent-markdown__stream-chunk";
  span.textContent = text;
  return span;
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
  const doc = existingEl.ownerDocument;

  if (
    prevState !== undefined
    && prevState.prefixHtml === nextState.prefixHtml
    && nextState.trailingText.startsWith(prevState.trailingText)
  ) {
    const delta = nextState.trailingText.slice(prevState.trailingText.length);
    if (delta.length > 0) {
      existingEl.appendChild(createStreamChunkSpan(doc, delta));
      coalesceOverflowStreamChunks(existingEl);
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
      if (addedChars > 0 && addedChars < nextState.trailingText.length && nextFullText.startsWith(prevFullText)) {
        const stablePrefix = trailingNode.data.slice(0, trailingNode.data.length - addedChars);
        const addedTail = trailingNode.data.slice(trailingNode.data.length - addedChars);
        trailingNode.data = stablePrefix;
        existingEl.appendChild(createStreamChunkSpan(doc, addedTail));
      } else {
        trailingNode.replaceWith(createStreamChunkSpan(doc, trailingNode.data));
      }
    } else if (lastChild !== null && lastChild.nodeType === Node.ELEMENT_NODE) {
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
  if (existingEl.querySelector("template") !== null || nextEl.querySelector("template") !== null) {
    return false;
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
  if (existingCode.innerHTML !== nextCode.innerHTML) {
    existingCode.innerHTML = nextCode.innerHTML;
  }
  return true;
}

function syncTableScroll(existingEl: Element, nextEl: Element): boolean {
  if (
    !existingEl.classList.contains("agent-markdown__table-scroll")
    || !nextEl.classList.contains("agent-markdown__table-scroll")
  ) {
    return false;
  }
  const existingTable = existingEl.querySelector(":scope > table");
  const nextTable = nextEl.querySelector(":scope > table");
  const existingTbody = existingTable?.querySelector(":scope > tbody") ?? null;
  const nextTbody = nextTable?.querySelector(":scope > tbody") ?? null;
  if (existingTable === null || nextTable === null || existingTbody === null || nextTbody === null) {
    return false;
  }

  const existingThead = existingTable.querySelector(":scope > thead");
  const nextThead = nextTable.querySelector(":scope > thead");
  if (nextThead !== null) {
    const nextTheadHtml = nextThead.outerHTML;
    if (existingThead === null) {
      recordCanonicalSubtree(nextThead);
      existingTable.insertBefore(nextThead, existingTbody);
      canonicalOuterHtml.set(nextThead, nextTheadHtml);
    } else if (canonicalOuterHtml.get(existingThead) !== nextTheadHtml) {
      recordCanonicalSubtree(nextThead);
      existingThead.replaceWith(nextThead);
      canonicalOuterHtml.set(nextThead, nextTheadHtml);
    }
  } else if (existingThead !== null) {
    existingThead.remove();
  }

  reconcileElementList(existingTbody, [...nextTbody.children]);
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

function reconcileElementList(parent: Element, nextElements: Element[]): void {
  const existingCount = parent.children.length;
  let firstDiffIndex = 0;

  while (firstDiffIndex < existingCount && firstDiffIndex < nextElements.length) {
    const existingEl = parent.children[firstDiffIndex]!;
    const nextEl = nextElements[firstDiffIndex]!;
    if (canonicalOuterHtml.get(existingEl) !== nextEl.outerHTML) {
      break;
    }
    firstDiffIndex += 1;
  }

  while (parent.children.length > nextElements.length) {
    parent.lastElementChild?.remove();
  }

  for (let index = firstDiffIndex; index < nextElements.length; index += 1) {
    const nextEl = nextElements[index]!;
    const nextOuterHtml = nextEl.outerHTML;

    if (index >= parent.children.length) {
      appendEnteringBlock(parent, nextEl);
      continue;
    }

    const existingEl = parent.children[index]!;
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

    if (syncTableScroll(existingEl, nextEl)) {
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
  const template = host.ownerDocument.createElement("template");
  template.innerHTML = nextHtml;

  for (const node of template.content.childNodes) {
    if (node.nodeType !== Node.ELEMENT_NODE && (node.textContent ?? "").trim().length > 0) {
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

  reconcileElementList(host, nextElements);
}
