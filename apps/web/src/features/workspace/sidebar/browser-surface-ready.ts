/** A React state update alone does not give the Electron guest a drawable viewport. */
export function waitForBrowserSurface(sessionId: string): Promise<void> {
  return new Promise(resolve => {
    let frame = 0;
    let painted = false;
    const done = () => {
      window.clearTimeout(timer);
      window.cancelAnimationFrame(frame);
      resolve();
    };
    const timer = window.setTimeout(done, 1500);
    const check = () => {
      const guest = document.getElementById("aster-browser-" + sessionId);
      const visible = Boolean(guest?.hasAttribute("data-surface-active") && guest.clientWidth > 1 && guest.clientHeight > 1);
      if (visible && painted) { done(); return; }
      painted = visible;
      frame = window.requestAnimationFrame(check);
    };
    frame = window.requestAnimationFrame(check);
  });
}
