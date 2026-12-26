/** Generates standalone HTML for the AI Virtual Display Picture-in-Picture preview window. */
export function renderVirtualDisplayPreviewHtml(): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>AI 虚拟副屏实时预览</title>
<style>
  * { box-sizing: border-box; user-select: none; }
  html, body {
    margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden;
    background: #0b101b; color: #e2e8f0;
    font-family: "Microsoft YaHei UI", "Segoe UI", system-ui, sans-serif;
  }
  .shell {
    display: flex; flex-direction: column; width: 100%; height: 100%;
    border: 1px solid rgba(96, 165, 250, 0.35); border-radius: 10px;
    overflow: hidden; background: #090d16;
  }
  .header {
    height: 36px; flex-shrink: 0; display: flex; align-items: center; justify-content: space-between;
    padding: 0 10px 0 12px; gap: 8px;
    background: rgba(15, 23, 42, 0.94); border-bottom: 1px solid rgba(148, 163, 184, 0.16);
    -webkit-app-region: drag;
  }
  .title-group { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .live-dot {
    width: 8px; height: 8px; border-radius: 999px; background: #22c55e; flex-shrink: 0;
    box-shadow: 0 0 8px rgba(34, 197, 94, 0.8);
  }
  .title { font-size: 12px; font-weight: 600; white-space: nowrap; color: #f8fafc; }
  .meta {
    font-size: 11px; color: #94a3b8; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  .actions { display: flex; align-items: center; gap: 6px; -webkit-app-region: no-drag; flex-shrink: 0; }
  .btn {
    height: 24px; padding: 0 9px; border-radius: 6px; border: 1px solid rgba(148, 163, 184, 0.25);
    background: rgba(30, 41, 59, 0.85); color: #e2e8f0; font-size: 11px; cursor: pointer;
    display: inline-flex; align-items: center; gap: 4px; transition: background 120ms ease, border-color 120ms ease;
  }
  .btn:hover { background: rgba(51, 65, 85, 0.95); border-color: rgba(148, 163, 184, 0.45); }
  .btn-danger { border-color: rgba(239, 68, 68, 0.42); color: #fca5a5; background: rgba(127, 29, 29, 0.32); }
  .btn-danger:hover { background: rgba(185, 28, 28, 0.55); color: #ffffff; }
  .btn-close { width: 24px; padding: 0; justify-content: center; font-size: 14px; line-height: 1; }
  .stage {
    position: relative; flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center;
    background: radial-gradient(circle at center, #11192b 0%, #070b13 100%); overflow: hidden;
  }
  video, img.fallback {
    width: 100%; height: 100%; object-fit: contain; display: block; pointer-events: none;
  }
  img.fallback { display: none; }
  .placeholder {
    position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
    font-size: 12px; color: #94a3b8; pointer-events: none;
  }
  .cursor-layer {
    position: absolute; inset: 0; pointer-events: none; overflow: hidden;
  }
  .ai-cursor {
    position: absolute; top: 0; left: 0; opacity: 0; pointer-events: none;
    transition: transform 110ms cubic-bezier(0.22, 1, 0.36, 1), opacity 160ms ease;
    will-change: transform, opacity;
  }
  .ai-cursor[data-visible="1"] { opacity: 1; }
  .ai-badge {
    position: absolute; left: 14px; top: 13px; padding: 2px 7px; border-radius: 5px;
    background: rgba(15, 23, 42, 0.92); border: 1px solid rgba(96, 165, 250, 0.78);
    color: #ffffff; font-size: 10px; font-weight: 600; white-space: nowrap;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.4);
  }
  .ripple {
    position: absolute; left: 0; top: 0; width: 26px; height: 26px; border-radius: 999px;
    border: 2px solid #3b82f6; background: rgba(59, 130, 246, 0.16);
    transform: translate(-50%, -50%) scale(0.25); opacity: 0; pointer-events: none;
  }
  .ripple.pulse { animation: pip-ripple 420ms cubic-bezier(0.16, 1, 0.3, 1) forwards; }
  @keyframes pip-ripple {
    0% { transform: translate(-50%, -50%) scale(0.25); opacity: 0.95; }
    100% { transform: translate(-50%, -50%) scale(1.6); opacity: 0; }
  }
</style>
</head>
<body>
<div class="shell">
  <div class="header">
    <div class="title-group">
      <span class="live-dot"></span>
      <span class="title">AI 虚拟副屏</span>
      <span id="meta" class="meta">准备中…</span>
    </div>
    <div class="actions">
      <button id="btn-return" class="btn" type="button" title="将虚拟副屏上的窗口拉回主屏幕">拉回主屏</button>
      <button id="btn-stop" class="btn btn-danger" type="button" title="断开副屏并停止所有对话的电脑控制">断开副屏</button>
      <button id="btn-close" class="btn btn-close" type="button" aria-label="关闭预览窗口">×</button>
    </div>
  </div>
  <div id="stage" class="stage">
    <video id="stream" autoplay muted playsinline></video>
    <img id="fallback" class="fallback" alt="AI 虚拟副屏画面" />
    <div id="placeholder" class="placeholder">正在连接虚拟副屏画面…</div>
    <div id="cursor-layer" class="cursor-layer"></div>
  </div>
</div>
<script>
(() => {
  const bridge = window.virtualDisplayPreviewBridge;
  if (!bridge) return;
  const video = document.getElementById("stream");
  const fallbackImg = document.getElementById("fallback");
  const placeholder = document.getElementById("placeholder");
  const meta = document.getElementById("meta");
  const stage = document.getElementById("stage");
  const cursorLayer = document.getElementById("cursor-layer");
  const cursors = new Map();
  let currentSourceId = null;
  let activeStream = null;
  let previousFrame = null;
  let idle = false;
  let readGeneration = 0;
  let currentState = null;

  const ROUNDED_TRIANGLE_CURSOR_PATH = "M4.3 3.3 L14.3 11.1 C16.4 12.7 16.0 14.8 13.7 15.2 C10.8 14.9 8.3 15.9 6.5 18.3 C4.7 19.7 3.0 19.1 2.9 16.7 L2.2 4.5 C2.1 2.4 2.8 2.2 4.3 3.3 Z";

  const STYLE_PRESETS = {
    cobalt_classic: {
      fill: "#2563eb",
      border: "rgba(96, 165, 250, 0.85)",
      ripple: "#3b82f6",
      path: ROUNDED_TRIANGLE_CURSOR_PATH
    },
    emerald_chevron: {
      fill: "#059669",
      border: "rgba(52, 211, 153, 0.85)",
      ripple: "#10b981",
      path: ROUNDED_TRIANGLE_CURSOR_PATH
    },
    violet_spark: {
      fill: "#7c3aed",
      border: "rgba(167, 139, 250, 0.85)",
      ripple: "#8b5cf6",
      path: ROUNDED_TRIANGLE_CURSOR_PATH
    },
    amber_beacon: {
      fill: "#d97706",
      border: "rgba(251, 191, 36, 0.85)",
      ripple: "#f59e0b",
      path: ROUNDED_TRIANGLE_CURSOR_PATH
    },
    rose_target: {
      fill: "#e11d48",
      border: "rgba(251, 113, 133, 0.85)",
      ripple: "#f43f5e",
      path: ROUNDED_TRIANGLE_CURSOR_PATH
    },
    cyan_orbit: {
      fill: "#0891b2",
      border: "rgba(34, 211, 238, 0.85)",
      ripple: "#06b6d4",
      path: ROUNDED_TRIANGLE_CURSOR_PATH
    }
  };

  function getOrCreateCursor(cursorId) {
    const id = cursorId || "default";
    const existing = cursors.get(id);
    if (existing) return existing;
    const root = document.createElement("div");
    root.className = "ai-cursor";
    root.dataset.visible = "0";
    const ripple = document.createElement("div");
    ripple.className = "ripple";
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("width", "20");
    svg.setAttribute("height", "22");
    svg.setAttribute("viewBox", "0 0 20 22");
    svg.style.display = "block";
    svg.style.filter = "drop-shadow(0 1px 3px rgba(0,0,0,0.6))";
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("stroke", "#ffffff");
    path.setAttribute("stroke-width", "2.1");
    path.setAttribute("stroke-linejoin", "round");
    path.setAttribute("stroke-linecap", "round");
    svg.appendChild(path);
    const badge = document.createElement("div");
    badge.className = "ai-badge";
    root.appendChild(ripple);
    root.appendChild(svg);
    root.appendChild(badge);
    cursorLayer.appendChild(root);
    const entry = { root, ripple, path, badge };
    cursors.set(id, entry);
    return entry;
  }

  function clearAllCursors() {
    for (const entry of cursors.values()) {
      entry.root.remove();
    }
    cursors.clear();
  }

  function stopStream() {
    previousFrame = null;
    if (activeStream) {
      for (const t of activeStream.getTracks()) t.stop();
      activeStream = null;
    }
    video.srcObject = null;
  }

  async function startCapture(sourceId) {
    idle = false;
    if (!sourceId) return;
    if (sourceId === currentSourceId) {
      if (activeStream && !video.srcObject) video.srcObject = activeStream;
      return;
    }
    currentSourceId = sourceId;
    stopStream();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          mandatory: {
            chromeMediaSource: "desktop",
            chromeMediaSourceId: sourceId,
            maxFrameRate: 30
          }
        }
      });
      if (currentSourceId !== sourceId) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      activeStream = stream;
      stream.getVideoTracks()[0].addEventListener("ended", () => {
        if (stream === activeStream) { currentSourceId = null; stopStream(); bridge.reportStreamStatus(false); }
      });
      if (!idle) video.srcObject = stream;
      video.style.display = "block";
      fallbackImg.style.display = "none";
      placeholder.style.display = "none";
      bridge.reportStreamStatus(true);
    } catch {
      if (sourceId === currentSourceId) {
        currentSourceId = null;
        bridge.reportStreamStatus(false);
      }
    }
  }

  // Reuse the isolated preview video. Only encode on demand, with at most one frame in flight.
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { alpha: false });
  function equalBytes(left, right) {
    if (left.length !== right.length) return false;
    for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return false;
    return true;
  }

  bridge.onReadFrame(async ({ id, sourceId, full, lastFrameKey }) => {
    try {
      const generation = readGeneration;
      await startCapture(sourceId);
      if (generation !== readGeneration) return;
      if (activeStream && video.readyState < 2) {
        await new Promise(resolve => {
          const finish = () => {
            video.removeEventListener("loadeddata", finish);
            clearTimeout(timer);
            resolve();
          };
          const timer = setTimeout(finish, 250);
          video.addEventListener("loadeddata", finish);
        });
      }
      if (generation !== readGeneration) return;
      if (!context || currentSourceId !== sourceId || !activeStream || video.readyState < 2
          || !video.videoWidth || !video.videoHeight) return bridge.frameReady(id, null);
      const scale = Math.min(1, (full ? 1920 : 880) / video.videoWidth);
      const width = Math.round(video.videoWidth * scale);
      const height = Math.round(video.videoHeight * scale);
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      const source = activeStream;
      const sample = video.getVideoPlaybackQuality().totalVideoFrames;
      const prior = previousFrame;
      const canReuse = prior && prior.id === lastFrameKey && prior.width === width && prior.height === height;
      // A stopped playback counter must never freeze the preview indefinitely.
      if (canReuse && sample > 0 && sample === prior.sample && performance.now() - prior.time < 250) {
        return bridge.frameReady(id, prior.id);
      }
      context.drawImage(video, 0, 0, width, height);
      // Chromium can defer toBlob until an idle task (~1s) after a hidden video resumes.
      // Only the first full frame uses the isolated capture renderer's synchronous path.
      let bytes;
      if (full && !prior && !currentState && typeof Uint8Array.fromBase64 === "function") {
        const url = canvas.toDataURL("image/jpeg", 0.88);
        bytes = Uint8Array.fromBase64(url.slice(url.indexOf(",") + 1));
      } else {
        const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", full ? 0.88 : 0.84));
        bytes = blob && new Uint8Array(await blob.arrayBuffer());
      }
      if (generation !== readGeneration) return;
      if (!bytes || source !== activeStream || sourceId !== currentSourceId) return bridge.frameReady(id, null);
      if (canReuse && equalBytes(prior.bytes, bytes)) {
        prior.sample = sample;
        prior.time = performance.now();
        return bridge.frameReady(id, prior.id);
      }
      previousFrame = { id, width, height, sample, bytes, time: performance.now() };
      bridge.frameReady(id, bytes);
    } catch { bridge.frameReady(id, null); }
  });

  function updateCursorPosition(cursor) {
    if (!cursor) return;
    const id = cursor.cursorId || "default";
    if (!cursor.visible) {
      const existing = cursors.get(id);
      if (existing) {
        existing.root.remove();
        cursors.delete(id);
      }
      return;
    }
    if (!currentState) return;
    const pb = currentState.physicalBounds;
    if (!pb || pb.width <= 0 || pb.height <= 0) return;
    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const mediaW = video.videoWidth > 0 ? video.videoWidth : pb.width;
    const mediaH = video.videoHeight > 0 ? video.videoHeight : pb.height;
    const scale = Math.min(rect.width / mediaW, rect.height / mediaH);
    const drawW = mediaW * scale;
    const drawH = mediaH * scale;
    const offsetX = (rect.width - drawW) / 2;
    const offsetY = (rect.height - drawH) / 2;
    const normX = Math.max(0, Math.min(1, (cursor.screenX - pb.x) / pb.width));
    const normY = Math.max(0, Math.min(1, (cursor.screenY - pb.y) / pb.height));
    const px = offsetX + normX * drawW;
    const py = offsetY + normY * drawH;
    const preset = STYLE_PRESETS[cursor.style || "cobalt_classic"] || STYLE_PRESETS.cobalt_classic;
    const entry = getOrCreateCursor(id);
    entry.path.setAttribute("d", preset.path);
    entry.path.setAttribute("fill", preset.fill);
    entry.badge.style.borderColor = preset.border;
    entry.ripple.style.borderColor = preset.ripple;
    entry.root.style.transform = "translate3d(" + px.toFixed(1) + "px," + py.toFixed(1) + "px,0)";
    entry.root.dataset.visible = "1";
    const owner = (cursor.ownerTag && cursor.ownerTag.trim()) ? cursor.ownerTag.trim() : "Aster AI";
    entry.badge.textContent = cursor.label ? owner + " · " + cursor.label : owner;
    if (cursor.pulse) {
      entry.ripple.className = "ripple";
      void entry.ripple.offsetWidth;
      entry.ripple.classList.add("pulse");
    }
  }

  bridge.onState((state) => {
    currentState = state;
    if (!state) {
      // Preserve only the negotiated stream. No playback, canvas pixels or cached JPEG while idle.
      idle = true;
      readGeneration++;
      video.srcObject = null;
      previousFrame = null;
      canvas.width = 0;
      clearAllCursors();
      return;
    }
    const res = state.physicalBounds ? (state.physicalBounds.width + "×" + state.physicalBounds.height) : "";
    const countText = state.relocatedWindowCount > 0 ? (" · " + state.relocatedWindowCount + " 个窗口运行中") : "";
    const srcText = state.source === "secondary_monitor"
      ? "物理/扩展副屏"
      : (state.backendLabel || "虚拟副屏");
    meta.textContent = [srcText, res].filter(Boolean).join(" · ") + countText;
    if (state.sourceId) void startCapture(state.sourceId);
  });

  bridge.onCursor((cursor) => updateCursorPosition(cursor));

  bridge.onFallbackFrame((frame) => {
    if (!frame || !frame.dataUrl) return;
    if (!activeStream) {
      fallbackImg.src = frame.dataUrl;
      fallbackImg.style.display = "block";
      video.style.display = "none";
      placeholder.style.display = "none";
    }
  });

  document.getElementById("btn-return").addEventListener("click", () => bridge.sendAction("return_windows"));
  document.getElementById("btn-stop").addEventListener("click", () => bridge.sendAction("stop"));
  document.getElementById("btn-close").addEventListener("click", () => bridge.sendAction("close"));
  window.addEventListener("beforeunload", stopStream);
})();
</script>
</body>
</html>`;
}
