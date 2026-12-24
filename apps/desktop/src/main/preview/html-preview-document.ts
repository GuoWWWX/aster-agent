import { previewPlaybackScript } from "./preview-playback.js";
import { Tokenizer } from "parse5";
import { HTML_PREVIEW_MAX_HEIGHT } from "@agent/protocol";

/** Add a size reporter without rewriting the authored document or its source view. */
export function htmlPreviewDocument(source: string, id: string): string {
  const { offset, hasDoctype } = previewDocumentPrefix(source);
  const reporter = `<script data-aster-preview-resize>(() => {
    if (window.parent === window) return;
    const id = ${JSON.stringify(id)};
    const maxHeight = ${HTML_PREVIEW_MAX_HEIGHT};
    ${previewPlaybackScript}
    let timer = 0, lastHeight = 0, viewportHeight = innerHeight, viewportWidth = innerWidth, fittedOverflow = null, resizing = false, pendingMeasure = false;
    const schedule = () => {
      if (resizing) { pendingMeasure = true; clearTimeout(timer); timer = 0; return; }
      if (timer) return;
      timer = setTimeout(measure, 50);
    };
    function fitOverflow(height) {
      const root = document.documentElement;
      // A rounded iframe height or changing button glyph must not create a one-pixel scrollbar.
      if (height <= innerHeight + 1) {
        if (fittedOverflow === null) fittedOverflow = { value: root.style.getPropertyValue('overflow-y'), priority: root.style.getPropertyPriority('overflow-y') };
        root.style.setProperty('overflow-y', 'hidden', 'important');
      } else if (fittedOverflow !== null) {
        if (fittedOverflow.value) root.style.setProperty('overflow-y', fittedOverflow.value, fittedOverflow.priority);
        else root.style.removeProperty('overflow-y');
        fittedOverflow = null;
      }
    }
    function measure() {
      timer = 0;
      const body = document.body, root = document.documentElement;
      if (!body || innerWidth === 0 || root.getBoundingClientRect().width === 0) return;
      // Read the rendered page without temporarily shrinking it, which can clamp its scroll position.
      const rect = body.getBoundingClientRect(), bodyStyle = getComputedStyle(body), rootStyle = getComputedStyle(root);
      const number = value => parseFloat(value) || 0;
      // Avoid an extra white pixel from zoom-related floating-point noise.
      const flowHeight = Math.min(maxHeight, Math.max(1, Math.ceil(Math.max(body.scrollHeight, body.offsetHeight, rect.height)
        + Math.max(0, rect.top + scrollY) + number(bodyStyle.marginBottom) + number(rootStyle.marginBottom)
        + number(rootStyle.paddingBottom) + number(rootStyle.borderBottomWidth) - 0.001)));
      // Fixed and absolutely positioned scenes can fill the viewport without contributing
      // to body height. Never feed a 1px viewport back into a responsive animation.
      const viewportScene = flowHeight <= 1;
      const height = viewportScene ? Math.min(maxHeight, Math.max(240, Math.round(innerWidth * 0.7))) : flowHeight;
      root.toggleAttribute('data-aster-viewport', viewportScene);
      fitOverflow(height);
      if (height !== lastHeight) { lastHeight = height; window.parent.postMessage({ type: 'html-preview.resize', id, height }, '*'); }
    }
    function start() {
      // CSS trigger #2: iframe documents cannot inherit the workbench scrollbar pseudo-elements.
      const scrollbar = document.createElement('style');
      scrollbar.textContent = '@layer aster-preview-defaults { :where(:root) { color-scheme: light dark; scrollbar-gutter: stable; } :where(body) { display: flow-root; margin: 0; } }'
        + '@layer aster-preview-defaults { :root[data-aster-viewport] { scrollbar-gutter: auto; } }'
        + '* { scrollbar-width: thin; scrollbar-color: color-mix(in srgb, var(--app-muted-foreground, currentColor) 30%, transparent) transparent; }'
        + '*::-webkit-scrollbar { width: 10px; height: 10px; }'
        + '*::-webkit-scrollbar-track, *::-webkit-scrollbar-corner { background: transparent; }'
        + '*::-webkit-scrollbar-thumb { border: 2px solid transparent; border-radius: 999px; background: color-mix(in srgb, var(--app-muted-foreground, currentColor) 30%, transparent); background-clip: padding-box; }'
        + '*::-webkit-scrollbar-thumb:hover { background-color: color-mix(in srgb, var(--app-muted-foreground, currentColor) 58%, transparent); }'
        + '*::-webkit-scrollbar-thumb:active { background-color: color-mix(in srgb, var(--app-foreground, currentColor) 68%, transparent); }';
      // Contain child margins for natural measurement and avoid default margins overflowing 100vh.
      // Zero specificity and early placement let authored spacing and layout win.
      document.head.prepend(scrollbar);
      // Include root padding in viewport-sized boxes instead of adding it again.
      for (const node of [document.documentElement, document.body]) node.style.setProperty('box-sizing', 'border-box', 'important');
      const observer = new ResizeObserver(() => {
        if (viewportHeight !== innerHeight) { viewportHeight = innerHeight; return; }
        schedule();
      });
      observer.observe(document.body);
      new MutationObserver(records => {
        // SVG geometry changes on every animation frame. A change to the outer
        // layout is already covered by the body ResizeObserver.
        if (records.some(record => {
          if (record.target instanceof SVGElement && record.target.ownerSVGElement) return false;
          return record.type !== 'attributes' || record.attributeName !== 'style'
            || (record.target !== document.body && record.target !== document.documentElement);
        })) schedule();
      }).observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'style', 'width', 'height', 'hidden', 'open'] });
      window.addEventListener('resize', () => {
        // A change from 675 to 676px can make the host shrink the viewport to 520px
        // without changing the document box. Restore scrolling even in that case.
        if (lastHeight && !resizing) fitOverflow(lastHeight);
        if (viewportWidth !== innerWidth) { viewportWidth = innerWidth; schedule(); }
      });
      window.addEventListener('load', schedule, true);
      window.addEventListener('message', event => {
        if (event.source !== window.parent || event.data?.id !== id) return;
        if (event.data.type === 'html-preview.playback' && typeof event.data.active === 'boolean') {
          setPlayback(event.data.active);
        }
        if (event.data.type === 'html-preview.measure') schedule();
        if (event.data.type === 'html-preview.resizing') {
          resizing = event.data.active === true;
          if (!resizing && (pendingMeasure || event.data.measure === true)) {
            pendingMeasure = false;
            clearTimeout(timer);
            timer = 0;
            measure();
          }
        }
        if (event.data.type === 'html-preview.theme' && (event.data.theme === 'light' || event.data.theme === 'dark')) {
          const root = document.documentElement;
          root.style.colorScheme = event.data.theme;
          for (const [key, property] of [['foreground', '--app-foreground'], ['mutedForeground', '--app-muted-foreground']]) {
            if (typeof event.data[key] === 'string' && CSS.supports('color', event.data[key])) root.style.setProperty(property, event.data[key]);
          }
          schedule();
        }
      });
      document.fonts.ready.then(schedule);
      document.fonts.addEventListener('loadingdone', schedule);
      schedule();
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
    else start();
  })();</script>`;
  // Quirks mode reports body.scrollHeight as at least the iframe viewport height,
  // which prevents short fragments from shrinking below the initial frame size.
  return (hasDoctype ? "" : "<!doctype html>\n") + source.slice(0, offset) + reporter + source.slice(offset);
}

/** Only the document prefix determines the insertion point; do not parse the entire page on Main. */
function previewDocumentPrefix(source: string): { offset: number; hasDoctype: boolean } {
  let offset = 0, initial = true, stopped = false, hasDoctype = false;
  const stop = (): void => { stopped = true; tokenizer.pause(); };
  const tokenizer = new Tokenizer({ sourceCodeLocationInfo: true }, {
    onComment() {}, onWhitespaceCharacter() {}, onEof() {},
    onDoctype(token) {
      if (stopped) return;
      if (initial) { offset = token.location?.endOffset ?? 0; hasDoctype = true; }
      initial = false;
    },
    onStartTag(token) {
      if (stopped) return;
      initial = false;
      if (token.tagName === "html") return;
      if (token.tagName === "head") offset = token.location?.endOffset ?? offset;
      stop();
    },
    onEndTag(token) {
      initial = false;
      if (["head", "body", "html", "br"].includes(token.tagName)) stop();
    },
    onCharacter: stop, onNullCharacter: stop,
  });
  tokenizer.write(source, true);
  return { offset, hasDoctype };
}
