const visibleSurfaces = new Set<string>();
const listeners = new Set<() => void>();

function emitSurfaceChange(): void {
  for (const listener of [...listeners]) {
    listener();
  }
}

/** Record whether a managed browser surface currently occupies visible layout space. */
export function setNativeBrowserSurfaceVisible(sessionId: string, visible: boolean): void {
  const alreadyVisible = visibleSurfaces.has(sessionId);
  if (visible === alreadyVisible) return;
  if (visible) visibleSurfaces.add(sessionId);
  else visibleSurfaces.delete(sessionId);
  emitSurfaceChange();
}

/** Return true while at least one native browser surface is visible. */
export function hasVisibleNativeBrowserSurface(): boolean {
  return visibleSurfaces.size > 0;
}

/** Subscribe to visibility transitions across native browser surfaces. */
export function subscribeNativeBrowserSurface(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Clear tracked native browser surfaces and listeners between unit tests. */
export function resetNativeBrowserSurfacesForTest(): void {
  visibleSurfaces.clear();
  listeners.clear();
}
