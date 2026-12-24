/** Runs in the sandbox, before the authored scripts. Keep the last paint and
 * interaction state while a frame is parked. Never pause the system browser. */
export const previewPlaybackScript = `
    const requestFrame = window.requestAnimationFrame?.bind(window);
    const cancelFrame = window.cancelAnimationFrame?.bind(window);
    const held = new Map(), pausedAnimations = [], pausedSvg = [];
    let paused = false;
    if (requestFrame && cancelFrame) {
      // Use the browser's handles and timing. Cancel still works between
      // parking a callback and the first frame after it has been rescheduled.
      window.requestAnimationFrame = callback => {
        if (typeof callback !== 'function') return requestFrame(callback);
        const handle = requestFrame(time => {
          if (paused) held.set(handle, { callback, scheduled: null });
          else callback.call(window, time);
        });
        return handle;
      };
      window.cancelAnimationFrame = handle => {
        const entry = held.get(handle);
        if (entry) held.delete(handle);
        cancelFrame(entry?.scheduled ?? handle);
      };
    }
    function setPlayback(active) {
      if (paused === !active) return;
      paused = !active;
      if (paused) {
        for (const animation of document.getAnimations()) {
          if (animation.playState !== 'running') continue;
          animation.pause();
          pausedAnimations.push(animation);
        }
        for (const svg of document.querySelectorAll('svg')) {
          if (!svg.ownerSVGElement && !svg.animationsPaused()) {
            svg.pauseAnimations();
            pausedSvg.push(svg);
          }
        }
        return;
      }
      for (const animation of pausedAnimations.splice(0)) {
        if (animation.playState === 'paused') animation.play();
      }
      for (const svg of pausedSvg.splice(0)) if (svg.isConnected) svg.unpauseAnimations();
      for (const [handle, entry] of held) {
        if (entry.scheduled !== null) continue;
        entry.scheduled = requestFrame(time => {
          entry.scheduled = null;
          if (paused || !held.delete(handle)) return;
          entry.callback.call(window, time);
        });
      }
    }
`;
