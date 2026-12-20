// A fully offscreen sandbox frame may have no compositor surface when the
// scroll position jumps back. Bound retention to one inline page per transcript.
const surfaces = new WeakMap<HTMLElement, { frames: Set<HTMLIFrameElement>; observer: ResizeObserver }>();

export function retainScrollSurface(frame: HTMLIFrameElement): (() => void) | undefined {
  const stage = frame.closest<HTMLElement>(".conversation-workspace__messages-stage");
  if (!stage || typeof ResizeObserver === "undefined") return;
  let state = surfaces.get(stage);
  if (!state) {
    const observer = new ResizeObserver(entries => {
      const extent = entries[0]?.contentRect.height;
      if (!extent) return;
      // Bucket the backwards travel so streaming extra lines rarely changes CSS.
      const travel = Math.ceil(extent / 2048) * 2048 + "px";
      if (stage.style.getPropertyValue("--preview-travel") !== travel) {
        stage.style.setProperty("--preview-travel", travel);
      }
    });
    observer.observe(stage);
    state = { frames: new Set(), observer };
    surfaces.set(stage, state);
  }
  const { frames, observer } = state;
  function selectLast() {
    let latest: HTMLIFrameElement | undefined;
    for (const entry of frames) {
      if (!latest || (latest.compareDocumentPosition(entry) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0) latest = entry;
    }
    for (const entry of frames) entry.closest("section")?.toggleAttribute("data-preview-retained", entry === latest);
  }
  const section = frame.closest("section");
  frames.add(frame);
  selectLast();
  return () => {
    frames.delete(frame);
    section?.removeAttribute("data-preview-retained");
    if (frames.size) selectLast();
    else {
      observer.disconnect();
      surfaces.delete(stage);
      stage.style.removeProperty("--preview-travel");
    }
  };
}
