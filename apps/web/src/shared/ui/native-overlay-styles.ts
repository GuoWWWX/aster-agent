/** Keep loaded sheets in place so focus/scroll-lock changes do not reload the entire theme. */
export function mirrorOverlayStyles(source: Document, target: Document): () => void {
  const selector = 'style, link[rel="stylesheet"]';
  const copies = new Map<Element, Node>();
  const marker = target.createComment("shared workbench styles");
  target.head.append(marker);

  const synchronize = (records: MutationRecord[] = []): void => {
    const styles = [...source.head.querySelectorAll(selector)];
    const dirty = new Set<Element>();
    for (const record of records) {
      const element = record.target.nodeType === Node.ELEMENT_NODE
        ? record.target as Element : record.target.parentElement;
      const style = element?.closest(selector);
      if (style !== null && style !== undefined) dirty.add(style);
    }
    for (const [style, copy] of copies) {
      if (!styles.includes(style)) { copy.parentNode?.removeChild(copy); copies.delete(style); }
    }
    let previous: Node = marker;
    for (const style of styles) {
      let copy = copies.get(style);
      if (copy === undefined || dirty.has(style)) {
        const next = style.cloneNode(true);
        copy?.parentNode?.replaceChild(next, copy);
        copies.set(style, next);
        copy = next;
      }
      if (previous.nextSibling !== copy) target.head.insertBefore(copy, previous.nextSibling);
      previous = copy;
    }
  };
  const observer = new MutationObserver(synchronize);
  observer.observe(source.head, { childList: true, subtree: true, attributes: true, characterData: true });
  synchronize();
  return () => {
    observer.disconnect();
    for (const copy of copies.values()) copy.parentNode?.removeChild(copy);
    copies.clear();
    marker.remove();
  };
}
