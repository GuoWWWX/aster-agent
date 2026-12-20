const MERMAID_EDGE_LABEL_FONT_SIZE = 12;

type ClusterBox = {
  rect: SVGRectElement;
  bounds: DOMRect;
  left: number;
  right: number;
  parent: ClusterBox | undefined;
};

type EdgeLayoutInfo = {
  label: SVGGElement;
  matrix: DOMMatrix;
  parentMatrix: DOMMatrix;
  anchorX: number;
  anchorY: number;
  anchor: DOMPoint;
  rise: number;
  card: ClusterBox | undefined;
};

function layoutMermaidClusterTitles(root: SVGSVGElement): void {
  const clusters = [...root.querySelectorAll<SVGGElement>("g.cluster")].map((group) => ({
    group,
    rect: group.querySelector<SVGRectElement>(":scope > rect"),
    label: group.querySelector<SVGGElement>(":scope > .cluster-label"),
  })).filter((item): item is { group: SVGGElement; rect: SVGRectElement; label: SVGGElement } => (
    item.rect !== null && item.label !== null
  ));

  if (clusters.length === 0) return;

  const content = [...root.querySelectorAll(".node, g.edgeLabel")].map((item) => item.getBoundingClientRect());
  const inside = (a: DOMRect, b: DOMRect): boolean => (
    a.left >= b.left - 1 && a.right <= b.right + 1 && a.top >= b.top - 1 && a.bottom <= b.bottom + 1
  );

  for (let i = 0; i < clusters.length; i += 1) {
    for (let j = i + 1; j < clusters.length; j += 1) {
      let first = clusters[i];
      let second = clusters[j];
      if (first === undefined || second === undefined) continue;
      let a = first.rect.getBoundingClientRect();
      let b = second.rect.getBoundingClientRect();
      if (
        a.width <= 0
        || b.width <= 0
        || inside(a, b)
        || inside(b, a)
        || Math.min(a.bottom, b.bottom) <= Math.max(a.top, b.top)
        || Math.min(a.right, b.right) <= Math.max(a.left, b.left)
      ) {
        continue;
      }
      if (Math.abs((a.left + a.right) - (b.left + b.right)) < Math.abs((a.top + a.bottom) - (b.top + b.bottom))) continue;
      if (a.left > b.left) {
        [first, second] = [second, first];
        [a, b] = [b, a];
      }
      const middle = (a.right + b.left) / 2;
      const right = middle - 8;
      const left = middle + 8;
      if (
        content.some((box) => inside(box, a) && box.right > right - 4)
        || content.some((box) => inside(box, b) && box.left < left + 4)
      ) {
        continue;
      }
      const aAttrW = Number(first.rect.getAttribute("width"));
      const bAttrW = Number(second.rect.getAttribute("width"));
      const aScale = aAttrW > 0 ? a.width / aAttrW : 0;
      const bScale = bAttrW > 0 ? b.width / bAttrW : 0;
      if (!Number.isFinite(aScale) || aScale <= 0 || !Number.isFinite(bScale) || bScale <= 0) continue;
      first.rect.setAttribute("width", String((right - a.left) / aScale));
      second.rect.setAttribute("x", String(Number(second.rect.getAttribute("x")) + (left - b.left) / bScale));
      second.rect.setAttribute("width", String((b.right - left) / bScale));
    }
  }

  for (const { rect, label } of clusters) {
    const foreign = label.querySelector<SVGForeignObjectElement>("foreignObject");
    if (foreign === null) continue;
    const available = Math.max(24, Number(rect.getAttribute("width")) - 24);
    if (!Number.isFinite(available) || Number(foreign.getAttribute("width")) <= available + 0.5) continue;
    foreign.setAttribute("width", String(available));
    for (const element of foreign.querySelectorAll<HTMLElement>("div, .nodeLabel")) {
      element.style.setProperty("display", "block");
      element.style.setProperty("width", "100%");
      element.style.setProperty("max-width", "100%");
      element.style.setProperty("white-space", "normal", "important");
      element.style.setProperty("overflow-wrap", "anywhere");
    }
    const height = Math.ceil(foreign.firstElementChild?.scrollHeight || Number(foreign.getAttribute("height")));
    foreign.setAttribute("height", String(height));
    const bounds = rect.getBoundingClientRect();
    const rectWidth = Number(rect.getAttribute("width"));
    const scale = rectWidth > 0 && bounds.width > 0 ? bounds.width / rectWidth : 1;
    const nodes = content.filter((box) => box.width > 0 && inside(box, bounds));
    const firstNode = nodes.length > 0 ? Math.min(bounds.bottom, ...nodes.map((box) => box.top)) : bounds.bottom;
    const extra = Math.max(0, height + 16 - (firstNode - bounds.top) / scale);
    const y = Number(rect.getAttribute("y")) - extra;
    if (extra > 0) {
      rect.setAttribute("y", String(y));
      rect.setAttribute("height", String(Number(rect.getAttribute("height")) + extra));
    }
    label.setAttribute("transform", `translate(${Number(rect.getAttribute("x")) + 12}, ${y + 8})`);
  }
}

function wrapSvgEdgeRows(label: SVGGElement, width: number): void {
  if (typeof Intl === "undefined" || typeof Intl.Segmenter !== "function") return;
  const segmenter = new Intl.Segmenter(undefined, { granularity: "word" });
  const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  const wrapped = new Set<SVGTextElement>();

  for (const row of label.querySelectorAll<SVGTSpanElement>("text > tspan.row")) {
    const text = row.textContent;
    if (text === null || text.length === 0 || row.getBoundingClientRect().width <= width + 0.5) continue;
    const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    const nodes: Array<{ node: Text; start: number }> = [];
    let end = 0;
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      if (node.length === 0) continue;
      nodes.push({ node, start: end });
      end += node.length;
    }
    if (nodes.length === 0) continue;

    const range = document.createRange();
    const select = (startOffset: number, endOffset: number): Range => {
      const first = nodes.findLast((item) => item.start <= startOffset) ?? nodes[0]!;
      const last = nodes.findLast((item) => item.start < endOffset) ?? first;
      range.setStart(first.node, Math.max(0, startOffset - first.start));
      range.setEnd(last.node, Math.max(0, endOffset - last.start));
      return range;
    };
    const copyLine = (startOffset: number, endOffset: number): Node => {
      select(startOffset, endOffset);
      const line = row.cloneNode(false);
      let content: Node = range.cloneContents();
      let parent: Node | null = range.commonAncestorContainer;
      if (parent.nodeType === Node.TEXT_NODE) parent = parent.parentElement;
      while (parent !== null && parent !== row) {
        const styled = parent.cloneNode(false);
        if (styled instanceof Element) {
          styled.append(content);
          content = styled;
        }
        parent = parent.parentElement;
      }
      if (line instanceof Element) line.append(content);
      return line;
    };

    const ends = [...segmenter.segment(text)].flatMap(({ index, segment }) => {
      const segmentEnd = index + segment.length;
      if (select(index, segmentEnd).getBoundingClientRect().width <= width) return [segmentEnd];
      return [...graphemes.segment(segment)].map((part) => index + part.index + part.segment.length);
    });
    const lines: Node[] = [];
    let startOffset = 0;
    let previous = 0;
    for (const candidateEnd of ends) {
      if (previous > startOffset && select(startOffset, candidateEnd).getBoundingClientRect().width > width) {
        lines.push(copyLine(startOffset, previous));
        startOffset = previous;
      }
      previous = candidateEnd;
    }
    lines.push(copyLine(startOffset, text.length));
    if (lines.length < 2) continue;
    if (row.parentElement instanceof SVGTextElement) {
      wrapped.add(row.parentElement);
    }
    row.replaceWith(...lines);
  }

  for (const text of wrapped) {
    const lineHeight = (parseFloat(getComputedStyle(text).fontSize) || MERMAID_EDGE_LABEL_FONT_SIZE) * 1.35;
    [...text.querySelectorAll(":scope > tspan.row")].forEach((row, index) => {
      row.setAttribute("y", String(index * lineHeight));
      row.removeAttribute("dy");
    });
  }
}

function widenMermaidCards(cards: readonly ClusterBox[], gap: number): SVGRectElement[] {
  const widened: SVGRectElement[] = [];
  for (const card of cards) {
    const { rect, bounds, left, right, parent } = card;
    if (bounds.left - left < 0.01 && right - bounds.right < 0.01) continue;
    const rectWidth = Number(rect.getAttribute("width"));
    const scale = rectWidth > 0 ? bounds.width / rectWidth : 0;
    if (!Number.isFinite(scale) || scale <= 0) continue;
    rect.setAttribute("x", String(Number(rect.getAttribute("x")) + (left - bounds.left) / scale));
    rect.setAttribute("width", String((right - left) / scale));
    widened.push(rect);
    const title = rect.parentElement?.querySelector<SVGGElement>(":scope > .cluster-label");
    const position = title?.transform?.baseVal?.consolidate()?.matrix;
    if (title !== null && title !== undefined && position !== undefined) {
      const shift = (left + right - bounds.left - bounds.right) / (2 * scale);
      title.setAttribute("transform", `translate(${position.e + shift}, ${position.f})`);
    }
    if (parent !== undefined) {
      parent.left = Math.min(parent.left, left - gap * scale);
      parent.right = Math.max(parent.right, right + gap * scale);
    }
  }
  return widened;
}

/** 修正子图标题折行、连线标签定位、卡片宽度及序列图/便签的紧凑排布。 */
export function layoutMermaidLabels(root: SVGSVGElement): void {
  try {
    layoutMermaidClusterTitles(root);
    const gap = 8;
    const textRows = (label: Element): DOMRect[] => {
      const rows: DOMRect[] = [];
      for (const foreign of label.querySelectorAll("foreignObject")) {
        const walker = document.createTreeWalker(foreign, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          if (!walker.currentNode.textContent?.trim()) continue;
          const range = document.createRange();
          range.selectNodeContents(walker.currentNode);
          rows.push(...range.getClientRects());
        }
      }
      for (const text of label.querySelectorAll("text")) {
        const spans = text.querySelectorAll("tspan.row");
        rows.push(...(spans.length > 0 ? [...spans] : [text]).map((row) => row.getBoundingClientRect()));
      }
      return rows.filter((row) => row.width > 0 && row.height > 0);
    };

    const paths = new Map<string, SVGPathElement>(
      [...root.querySelectorAll<SVGPathElement>("path.flowchart-link[data-id]")]
        .map((path) => [path.getAttribute("data-id") ?? "", path] as const)
        .filter(([id]) => id.length > 0),
    );

    const cards: ClusterBox[] = [...root.querySelectorAll<SVGRectElement>("g.cluster > rect")].map((rect) => {
      const bounds = rect.getBoundingClientRect();
      return { rect, bounds, left: bounds.left, right: bounds.right, parent: undefined };
    }).sort((a, b) => a.bounds.width * a.bounds.height - b.bounds.width * b.bounds.height);

    const contains = (outer: DOMRect, inner: DOMRect): boolean => (
      outer.width > 0
      && inner.left >= outer.left - 1
      && inner.right <= outer.right + 1
      && inner.top >= outer.top - 1
      && inner.bottom <= outer.bottom + 1
    );
    cards.forEach((card, index) => {
      card.parent = cards.slice(index + 1).find((other) => contains(other.bounds, card.bounds));
    });

    const edges: EdgeLayoutInfo[] = [];
    if (typeof DOMMatrix === "function" && typeof DOMPoint === "function") {
      for (const label of root.querySelectorAll<SVGGElement>("g.edgeLabel")) {
        const id = label.querySelector("g.label[data-id]")?.getAttribute("data-id") ?? "";
        const path = paths.get(id);
        const parentElement = label.parentElement;
        if (
          path === undefined
          || !(parentElement instanceof SVGGraphicsElement)
          || typeof parentElement.getScreenCTM !== "function"
          || typeof path.getScreenCTM !== "function"
          || typeof path.getTotalLength !== "function"
        ) {
          continue;
        }
        const parentMatrix = parentElement.getScreenCTM();
        const pathMatrix = path.getScreenCTM();
        if (parentMatrix === null || pathMatrix === null) continue;
        const matrix = label.transform?.baseVal?.consolidate()?.matrix ?? new DOMMatrix();
        if (!label.hasAttribute("data-mk-edge-anchor")) {
          const origin = new DOMPoint(matrix.e, matrix.f).matrixTransform(parentMatrix);
          const length = path.getTotalLength();
          const start = path.getPointAtLength(0);
          const next = path.getPointAtLength(Math.min(12, length));
          const rise = Math.abs(next.y - start.y) > Math.abs(next.x - start.x) ? 24 : 0;
          let nearest = origin;
          let distance = Infinity;
          for (let i = 0; i <= 160; i += 1) {
            const point = path.getPointAtLength((length * i) / 160).matrixTransform(pathMatrix);
            const delta = Math.hypot(point.x - origin.x, point.y - origin.y);
            if (delta < distance) {
              nearest = point;
              distance = delta;
            }
          }
          const anchor = nearest.matrixTransform(parentMatrix.inverse());
          label.setAttribute("data-mk-edge-anchor", `${anchor.x} ${anchor.y}`);
          label.setAttribute("data-mk-edge-rise", String(rise));
        }
        const anchorParts = (label.getAttribute("data-mk-edge-anchor") ?? "").split(" ").map(Number);
        const anchorX = anchorParts[0] ?? 0;
        const anchorY = anchorParts[1] ?? 0;
        const rise = Number(label.getAttribute("data-mk-edge-rise") ?? 0);
        const anchor = new DOMPoint(anchorX, anchorY - rise).matrixTransform(parentMatrix);
        const pathBounds = path.getBoundingClientRect();
        const card = cards.find(({ bounds }) => contains(bounds, pathBounds));
        edges.push({ label, matrix, parentMatrix, anchorX, anchorY, anchor, rise, card });
      }

      for (const { label, matrix, parentMatrix, anchorX, anchorY, anchor, rise, card } of edges) {
        let rows = textRows(label);
        const inverse = parentMatrix.inverse();
        if (card !== undefined && rows.length > 0) {
          const scale = Math.hypot(parentMatrix.a, parentMatrix.b) || 1;
          const padding = gap * scale;
          let left = card.bounds.left + padding;
          let right = card.bounds.right - padding;
          let halfWidth = Infinity;

          for (const other of edges) {
            if (other.card !== card || Math.abs(other.anchor.y - anchor.y) > 2 * MERMAID_EDGE_LABEL_FONT_SIZE * scale) continue;
            const distance = other.anchor.x - anchor.x;
            if (distance < -padding) left = Math.max(left, anchor.x + distance / 2 + padding / 2);
            if (distance > padding) right = Math.min(right, anchor.x + distance / 2 - padding / 2);
            if (Math.abs(distance) > padding) halfWidth = Math.min(halfWidth, (Math.abs(distance) - padding) / 2);
          }

          let inset = padding;
          for (let container: ClusterBox | undefined = card; container !== undefined; container = container.parent) {
            const bounds = container.bounds;
            for (const sibling of cards) {
              if (sibling === container || sibling.parent !== container.parent) continue;
              const other = sibling.bounds;
              if (other.bottom <= bounds.top || other.top >= bounds.bottom) continue;
              if (other.right <= bounds.left) {
                const limit = (other.right + bounds.left + padding) / 2;
                halfWidth = Math.min(halfWidth, anchor.x - limit - inset);
              } else if (other.left >= bounds.right) {
                const limit = (other.left + bounds.right - padding) / 2;
                halfWidth = Math.min(halfWidth, limit - anchor.x - inset);
              }
            }
            inset += padding;
          }

          const available = Math.min(right - left, 2 * halfWidth);
          const textWidth = (): number => Math.max(...rows.map((row) => row.right)) - Math.min(...rows.map((row) => row.left));
          if (available >= 2 * MERMAID_EDGE_LABEL_FONT_SIZE * scale) {
            if (textWidth() > available + 0.5) {
              const foreign = label.querySelector<SVGForeignObjectElement>("foreignObject");
              const box = foreign?.firstElementChild;
              if (foreign !== null && box instanceof HTMLElement) {
                foreign.setAttribute("width", String(available / scale));
                box.style.setProperty("display", "block");
                box.style.setProperty("width", "100%");
                box.style.setProperty("max-width", "100%", "important");
                foreign.setAttribute("height", String(Math.ceil(box.scrollHeight)));
              } else {
                wrapSvgEdgeRows(label, available);
              }
              rows = textRows(label);
            }
            if (rows.length > 0) {
              const extent = textWidth() / 2 + padding;
              card.left = Math.min(card.left, anchor.x - extent);
              card.right = Math.max(card.right, anchor.x + extent);
            }
          }
        }

        if (rows.length > 0) {
          const x = (Math.min(...rows.map((row) => row.left)) + Math.max(...rows.map((row) => row.right))) / 2;
          const bottom = Math.max(...rows.map((row) => row.bottom));
          const y = (Math.min(...rows.map((row) => row.top)) + bottom) / 2;
          const center = new DOMPoint(x, y).matrixTransform(inverse);
          const offset = rise > 0 ? rise : Math.abs(new DOMPoint(x, bottom).matrixTransform(inverse).y - center.y) + 4;
          const dx = anchorX - center.x;
          const dy = anchorY - center.y - offset;
          if (Math.abs(dx) > 0.01) matrix.e += dx;
          if (Math.abs(dy) > 0.01) matrix.f += dy;
        } else {
          matrix.e = anchorX;
          matrix.f = anchorY - (rise > 0 ? rise : 12);
        }
        label.setAttribute("transform", `matrix(${matrix.a},${matrix.b},${matrix.c},${matrix.d},${matrix.e},${matrix.f})`);
        label.setAttribute("data-mk-edge-raised", "");
      }
    }

    const widenedCards = widenMermaidCards(cards, gap);

    if (typeof DOMPoint === "function") {
      for (const line of root.querySelectorAll<SVGLineElement>('line[data-et="message"]')) {
        const texts: SVGGraphicsElement[] = [];
        let previous = line.previousElementSibling;
        while (previous !== null && previous.matches("text.messageText, foreignObject[data-mk-rich-processed]")) {
          if (previous instanceof SVGGraphicsElement) texts.push(previous);
          previous = previous.previousElementSibling;
        }
        const parentElement = line.parentElement;
        if (texts.length === 0 || !(parentElement instanceof SVGGraphicsElement) || typeof parentElement.getScreenCTM !== "function") {
          continue;
        }
        const parentMatrix = parentElement.getScreenCTM();
        if (parentMatrix === null) continue;
        const bottom = Math.max(...texts.map((text) => text.getBoundingClientRect().bottom));
        const dy = line.getBoundingClientRect().top - 3 * Math.abs(parentMatrix.d) - bottom;
        const inverse = parentMatrix.inverse();
        const offset = new DOMPoint(0, dy).matrixTransform(inverse).y - new DOMPoint(0, 0).matrixTransform(inverse).y;
        if (Math.abs(offset) < 0.01) continue;
        for (const text of texts) {
          const matrix = text.transform?.baseVal?.consolidate()?.matrix ?? new DOMMatrix();
          matrix.f += offset;
          text.setAttribute("transform", `matrix(${matrix.a},${matrix.b},${matrix.c},${matrix.d},${matrix.e},${matrix.f})`);
        }
      }
    }

    const notes = [...root.querySelectorAll<SVGRectElement>('g[data-et="note"] > rect.note')];
    for (const rect of notes) {
      const texts = [...(rect.parentElement?.querySelectorAll<SVGGraphicsElement>(".noteText, foreignObject[data-mk-rich-processed]") ?? [])];
      if (texts.length === 0) continue;
      const bounds = texts
        .filter((text) => typeof text.getBBox === "function")
        .map((text) => text.getBBox());
      if (bounds.length === 0) continue;
      const x = Number(rect.getAttribute("x"));
      const y = Number(rect.getAttribute("y"));
      const left = Math.min(x, ...bounds.map((box) => box.x - gap));
      const top = Math.min(y, ...bounds.map((box) => box.y - gap));
      const right = Math.max(x + Number(rect.getAttribute("width")), ...bounds.map((box) => box.x + box.width + gap));
      const bottom = Math.max(y + Number(rect.getAttribute("height")), ...bounds.map((box) => box.y + box.height + gap));
      rect.setAttribute("x", String(left));
      rect.setAttribute("y", String(top));
      rect.setAttribute("width", String(right - left));
      rect.setAttribute("height", String(bottom - top));
    }

    const boundedLabels: SVGGraphicsElement[] = [
      ...notes,
      ...root.querySelectorAll<SVGGElement>("g.edgeLabel"),
      ...widenedCards,
    ];
    if (
      boundedLabels.length > 0
      && typeof DOMPoint === "function"
      && typeof root.getCTM === "function"
      && root.viewBox?.baseVal !== undefined
      && root.viewBox.baseVal.width > 0
    ) {
      const rootMatrix = root.getCTM();
      if (rootMatrix !== null) {
        const view = root.viewBox.baseVal;
        let left = view.x;
        let top = view.y;
        let right = view.x + view.width;
        let bottom = view.y + view.height;
        const inverse = rootMatrix.inverse();
        for (const element of boundedLabels) {
          if (typeof element.getCTM !== "function" || typeof element.getBBox !== "function") continue;
          const matrix = element.getCTM();
          if (matrix === null) continue;
          const transform = inverse.multiply(matrix);
          const box = element.getBBox();
          const corners = [
            new DOMPoint(box.x, box.y),
            new DOMPoint(box.x + box.width, box.y),
            new DOMPoint(box.x, box.y + box.height),
            new DOMPoint(box.x + box.width, box.y + box.height),
          ].map((point) => point.matrixTransform(transform));
          left = Math.min(left, ...corners.map((point) => point.x - gap));
          top = Math.min(top, ...corners.map((point) => point.y - gap));
          right = Math.max(right, ...corners.map((point) => point.x + gap));
          bottom = Math.max(bottom, ...corners.map((point) => point.y + gap));
        }
        if (left !== view.x || top !== view.y || right !== view.x + view.width || bottom !== view.y + view.height) {
          root.setAttribute("viewBox", `${left} ${top} ${right - left} ${bottom - top}`);
        }
      }
    }
  } catch {
    // 非浏览器完整 SVG 排版宿主（如 JSDOM 单测）缺少几何测算接口时优雅降级。
  }
}
