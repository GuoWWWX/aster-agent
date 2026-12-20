/** Self-contained HTML document for the always-on-top desktop voice floating window. */
export function renderVoiceFloatingHtml(): string {
  return `<!doctype html>
<html lang="zh-CN" data-theme="dark">
<head>
<meta charset="utf-8" />
<style>
  :root {
    --vf-fg: #f4f4f6;
    --vf-muted: #cbd5e1;
    --vf-accent: #60a5fa;
    --vf-accent-strong: #3b82f6;
    --vf-accent-glow: rgba(59, 130, 246, 0.45);
    --vf-speaking: #34d399;
    --vf-speaking-strong: #10b981;
    --vf-speaking-glow: rgba(16, 185, 129, 0.45);
    --vf-wave-idle: rgba(96, 165, 250, 0.78);
    --vf-wave-muted: rgba(148, 163, 184, 0.75);
    --vf-wave-hover-bg: rgba(15, 23, 42, 0.24);
    --vf-btn-bg: rgba(24, 24, 28, 0.82);
    --vf-btn-hover-bg: rgba(39, 39, 46, 0.94);
    --vf-btn-border: rgba(255, 255, 255, 0.16);
    --vf-btn-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
    --vf-btn-muted-bg: rgba(59, 130, 246, 0.24);
    --vf-btn-muted-border: rgba(96, 165, 250, 0.55);
    --vf-btn-muted-fg: #93c5fd;
    --vf-btn-hangup-bg: rgba(239, 68, 68, 0.22);
    --vf-btn-hangup-border: rgba(248, 113, 113, 0.45);
    --vf-btn-hangup-fg: #f87171;
    --vf-btn-hangup-hover-bg: rgba(220, 38, 38, 0.92);
    --vf-btn-hangup-hover-border: rgba(248, 113, 113, 0.65);
    --vf-btn-hangup-hover-fg: #ffffff;
    --vf-caption-bg: rgba(24, 24, 28, 0.78);
    --vf-caption-border: rgba(255, 255, 255, 0.12);
    --vf-caption-shadow: 0 4px 12px rgba(0, 0, 0, 0.28);
  }
  html[data-theme="light"] {
    --vf-fg: #0f172a;
    --vf-muted: #475569;
    --vf-accent: #2563eb;
    --vf-accent-strong: #1d4ed8;
    --vf-accent-glow: rgba(37, 99, 235, 0.32);
    --vf-speaking: #059669;
    --vf-speaking-strong: #047857;
    --vf-speaking-glow: rgba(5, 150, 105, 0.32);
    --vf-wave-idle: rgba(37, 99, 235, 0.72);
    --vf-wave-muted: rgba(100, 116, 139, 0.65);
    --vf-wave-hover-bg: rgba(255, 255, 255, 0.34);
    --vf-btn-bg: rgba(255, 255, 255, 0.88);
    --vf-btn-hover-bg: rgba(255, 255, 255, 0.98);
    --vf-btn-border: rgba(15, 23, 42, 0.12);
    --vf-btn-shadow: 0 4px 12px rgba(15, 23, 42, 0.14);
    --vf-btn-muted-bg: rgba(37, 99, 235, 0.14);
    --vf-btn-muted-border: rgba(37, 99, 235, 0.4);
    --vf-btn-muted-fg: #1d4ed8;
    --vf-btn-hangup-bg: rgba(239, 68, 68, 0.12);
    --vf-btn-hangup-border: rgba(220, 38, 38, 0.34);
    --vf-btn-hangup-fg: #dc2626;
    --vf-btn-hangup-hover-bg: #dc2626;
    --vf-btn-hangup-hover-border: #dc2626;
    --vf-btn-hangup-hover-fg: #ffffff;
    --vf-caption-bg: rgba(255, 255, 255, 0.86);
    --vf-caption-border: rgba(15, 23, 42, 0.1);
    --vf-caption-shadow: 0 4px 12px rgba(15, 23, 42, 0.12);
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 100%;
    height: 100%;
    background: transparent;
    overflow: hidden;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
    user-select: none;
  }
  body { padding: 8px 14px 10px; }
  .floating-stack {
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: flex-start;
    gap: 5px;
    background: transparent;
  }
  .wave-row {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 24px;
    padding: 2px 10px;
    border-radius: 999px;
    background: rgba(15, 23, 42, 0.015);
    transition: background-color 160ms ease;
    cursor: grab;
    -webkit-app-region: drag;
  }
  .wave-row:hover { background: var(--vf-wave-hover-bg); }
  .waveform {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 3px;
    height: 18px;
    filter: drop-shadow(0 2px 6px rgba(0, 0, 0, 0.28));
  }
  .wf-bar {
    width: 2.5px;
    height: 22%;
    border-radius: 999px;
    background: var(--vf-wave-idle);
    transform-origin: center;
    transition: height 75ms ease, background 140ms ease, opacity 140ms ease, box-shadow 140ms ease;
  }
  .waveform.is-idle .wf-bar {
    background: linear-gradient(180deg, var(--vf-accent), var(--vf-accent-strong));
    opacity: 0.78;
    animation: wfBreathe 2.1s ease-in-out infinite;
  }
  .waveform.is-active .wf-bar {
    background: linear-gradient(180deg, var(--vf-accent), var(--vf-accent-strong));
    box-shadow: 0 0 8px var(--vf-accent-glow);
    opacity: 1;
  }
  .waveform.is-active.is-speaking .wf-bar {
    background: linear-gradient(180deg, var(--vf-speaking), var(--vf-speaking-strong));
    box-shadow: 0 0 8px var(--vf-speaking-glow);
  }
  .waveform.is-pulse .wf-bar {
    background: linear-gradient(180deg, var(--vf-accent), var(--vf-accent-strong));
    box-shadow: 0 0 6px var(--vf-accent-glow);
    opacity: 0.92;
    animation: wfPulse 1s ease-in-out infinite;
  }
  .waveform.is-muted .wf-bar {
    background: var(--vf-wave-muted);
    box-shadow: none;
    opacity: 0.72;
  }
  @keyframes wfBreathe {
    0%, 100% { transform: scaleY(0.85); opacity: 0.62; }
    50% { transform: scaleY(1.22); opacity: 0.95; }
  }
  @keyframes wfPulse {
    0%, 100% { transform: scaleY(0.58); opacity: 0.52; }
    50% { transform: scaleY(1.28); opacity: 1; }
  }
  .controls-row {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 7px;
    -webkit-app-region: no-drag;
  }
  .btn {
    width: 22px;
    height: 22px;
    border-radius: 999px;
    border: 1px solid var(--vf-btn-border);
    background: var(--vf-btn-bg);
    background-clip: padding-box;
    color: var(--vf-fg);
    box-shadow: var(--vf-btn-shadow);
    backdrop-filter: blur(14px);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease, transform 120ms ease;
  }
  .btn:hover { background: var(--vf-btn-hover-bg); transform: translateY(-1px); }
  .btn:active { transform: translateY(0); }
  .btn.is-muted-active {
    background: var(--vf-btn-muted-bg);
    border-color: var(--vf-btn-muted-border);
    color: var(--vf-btn-muted-fg);
  }
  .btn.btn-hangup {
    background: var(--vf-btn-hangup-bg);
    border-color: var(--vf-btn-hangup-border);
    color: var(--vf-btn-hangup-fg);
  }
  .btn.btn-hangup:hover {
    background: var(--vf-btn-hangup-hover-bg);
    border-color: var(--vf-btn-hangup-hover-border);
    color: var(--vf-btn-hangup-hover-fg);
  }
  .hidden { display: none !important; }
  .subtitle-row {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: fit-content;
    max-width: 100%;
    min-width: 0;
    height: 22px;
    padding: 0 8px;
    border-radius: 8px;
    border: 1px solid var(--vf-caption-border);
    background: var(--vf-caption-bg);
    box-shadow: var(--vf-caption-shadow);
    backdrop-filter: blur(16px);
    overflow: hidden;
    cursor: grab;
    -webkit-app-region: drag;
  }
  .subtitle-viewport {
    display: flex;
    align-items: center;
    justify-content: center;
    flex: 0 1 auto;
    min-width: 0;
    max-width: 100%;
    overflow: hidden;
    white-space: nowrap;
  }
  .subtitle-viewport.is-overflowing {
    justify-content: flex-end;
    -webkit-mask-image: linear-gradient(90deg, transparent 0, #000 14px, #000 100%);
    mask-image: linear-gradient(90deg, transparent 0, #000 14px, #000 100%);
  }
  .subtitle-text {
    display: inline-block;
    flex: 0 0 auto;
    font-size: 10.5px;
    line-height: 14px;
    color: var(--vf-muted);
    white-space: nowrap;
  }
  .subtitle-text.is-live { color: var(--vf-fg); font-weight: 500; }
  @media (prefers-reduced-motion: reduce) {
    .wf-bar,
    .btn,
    .wave-row {
      animation: none !important;
      transition: none !important;
    }
  }
</style>
</head>
<body>
  <div class="floating-stack">
    <div class="wave-row">
      <div id="waveform" class="waveform is-idle" aria-label="语音波动"></div>
    </div>
    <div class="controls-row">
      <button id="muteBtn" class="btn" type="button" title="静音麦克风" aria-label="静音麦克风"></button>
      <button id="interruptBtn" class="btn hidden" type="button" title="打断播报" aria-label="打断播报"></button>
      <button id="focusBtn" class="btn" type="button" title="回到软件" aria-label="回到软件"></button>
      <button id="hangUpBtn" class="btn btn-hangup" type="button" title="挂断语音通话" aria-label="挂断语音通话"></button>
    </div>
    <div class="subtitle-row">
      <div id="subtitleViewport" class="subtitle-viewport">
        <span id="subtitle" class="subtitle-text">正在聆听</span>
      </div>
    </div>
  </div>
<script>
(() => {
  const BAR_COUNT = 12;
  const REST_CURVE = [22, 28, 36, 44, 38, 48, 48, 38, 44, 36, 28, 22];
  const MUTED_CURVE = [20, 22, 24, 24, 26, 26, 26, 26, 24, 24, 22, 20];
  const MIC_SVG = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" x2="12" y1="19" y2="22"/></svg>';
  const MIC_OFF_SVG = '<svg width="11" height="11" viewBox="-1.5 -1.5 27 27" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><line x1="2" x2="22" y1="2" y2="22"/><path d="M18.89 13.23A7.12 7.12 0 0 0 19 12v-2"/><path d="M5 10v2a7 7 0 0 0 12 5"/><path d="M15 9.34V5a3 3 0 0 0-5.68-1.33"/><path d="M9 9v3a3 3 0 0 0 5.12 2.12"/><line x1="12" x2="12" y1="19" y2="22"/></svg>';
  const VOLUME_X_SVG = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="22" x2="16" y1="9" y2="15"/><line x1="16" x2="22" y1="9" y2="15"/></svg>';
  const MAXIMIZE_SVG = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" x2="14" y1="3" y2="10"/><line x1="3" x2="10" y1="21" y2="14"/></svg>';
  const PHONE_OFF_SVG = '<svg width="11" height="11" viewBox="-1.5 -1.5 27 27" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7 2 2 0 0 1 1.72 2v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-3.33-2.67m-2.67-3.34a19.79 19.79 0 0 1-3.07-8.63A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91"/><line x1="22" x2="2" y1="2" y2="22"/></svg>';

  const waveform = document.getElementById("waveform");
  const muteBtn = document.getElementById("muteBtn");
  const interruptBtn = document.getElementById("interruptBtn");
  const focusBtn = document.getElementById("focusBtn");
  const hangUpBtn = document.getElementById("hangUpBtn");
  const subtitleViewport = document.getElementById("subtitleViewport");
  const subtitleEl = document.getElementById("subtitle");
  let activeStartedAtMs = null;
  let lastPhaseText = "正在聆听";
  let hasLiveSubtitle = false;

  function syncSubtitleOverflow() {
    if (!subtitleViewport) return;
    const isOverflowing = subtitleEl.scrollWidth > subtitleViewport.clientWidth + 1;
    subtitleViewport.classList.toggle("is-overflowing", isOverflowing);
  }

  function formatDuration() {
    if (!activeStartedAtMs || !Number.isFinite(activeStartedAtMs)) return "";
    const elapsedSec = Math.max(0, Math.floor((Date.now() - activeStartedAtMs) / 1000));
    const mins = String(Math.floor(elapsedSec / 60)).padStart(2, "0");
    const secs = String(elapsedSec % 60).padStart(2, "0");
    return mins + ":" + secs;
  }

  function refreshIdleSubtitle() {
    if (hasLiveSubtitle) return;
    const duration = formatDuration();
    subtitleEl.textContent = duration ? lastPhaseText + " · " + duration : lastPhaseText;
    syncSubtitleOverflow();
  }
  window.addEventListener("resize", syncSubtitleOverflow);
  setInterval(refreshIdleSubtitle, 1000);

  muteBtn.innerHTML = MIC_SVG;
  interruptBtn.innerHTML = VOLUME_X_SVG;
  focusBtn.innerHTML = MAXIMIZE_SVG;
  hangUpBtn.innerHTML = PHONE_OFF_SVG;

  const bars = [];
  for (let i = 0; i < BAR_COUNT; i += 1) {
    const bar = document.createElement("span");
    bar.className = "wf-bar";
    bar.style.animationDelay = (i * 70) + "ms";
    waveform.appendChild(bar);
    bars.push(bar);
  }

  function send(action) {
    window.voiceFloatingBridge && window.voiceFloatingBridge.sendAction(action);
  }
  muteBtn.addEventListener("click", () => send("toggle_mute"));
  interruptBtn.addEventListener("click", () => send("interrupt"));
  focusBtn.addEventListener("click", () => send("focus_main"));
  hangUpBtn.addEventListener("click", () => send("hang_up"));

  function phaseLabel(state) {
    if (state.isStarting || state.phase === "starting") return "正在启动…";
    if (state.isMuted) return "已静音";
    if (state.phase === "speaking" || state.isSpeaking) return "正在播报";
    if (state.phase === "thinking") return "思考中…";
    if (state.isTranscribing) return "识别中…";
    if (state.isUserSpeaking) return "正在说话…";
    return "正在聆听";
  }

  function applyState(state) {
    if (!state || typeof state !== "object") return;
    document.documentElement.dataset.theme = state.themeMode === "light" ? "light" : "dark";
    const isMuted = Boolean(state.isMuted);
    const isStarting = Boolean(state.isStarting || state.phase === "starting");
    const isSpeaking = Boolean(state.isSpeaking || state.phase === "speaking");
    const isBusy = isStarting || Boolean(state.isTranscribing) || state.phase === "thinking";

    lastPhaseText = phaseLabel(state);
    activeStartedAtMs = typeof state.startedAtMs === "number" ? state.startedAtMs : null;

    muteBtn.classList.toggle("is-muted-active", isMuted);
    muteBtn.innerHTML = isMuted ? MIC_OFF_SVG : MIC_SVG;
    muteBtn.title = isMuted ? "取消静音" : "静音麦克风";
    muteBtn.setAttribute("aria-label", muteBtn.title);
    interruptBtn.classList.toggle("hidden", !state.isSpeaking);

    const activeWave = !isMuted && !isStarting && (isSpeaking || Boolean(state.isUserSpeaking) || Number(state.level || 0) > 0.015);
    const pulseWave = !isMuted && !activeWave && isBusy;
    const idleWave = !isMuted && !activeWave && !pulseWave;

    waveform.classList.toggle("is-muted", isMuted);
    waveform.classList.toggle("is-active", activeWave);
    waveform.classList.toggle("is-speaking", !isMuted && isSpeaking);
    waveform.classList.toggle("is-pulse", pulseWave);
    waveform.classList.toggle("is-idle", idleWave);

    const history = Array.isArray(state.levelHistory) && state.levelHistory.length > 0
      ? state.levelHistory.slice(-BAR_COUNT)
      : null;
    for (let i = 0; i < BAR_COUNT; i += 1) {
      const sampleIndex = history ? i - (BAR_COUNT - history.length) : -1;
      const sample = history
        ? (sampleIndex >= 0 ? Number(history[sampleIndex] || 0) : 0)
        : Number(state.level || 0);
      const envelope = 0.55 + 0.45 * Math.sin((i / (BAR_COUNT - 1)) * Math.PI);
      const normalized = Math.min(1, Math.max(0, sample) * 5.2);
      const height = activeWave
        ? Math.round(18 + normalized * envelope * 82)
        : pulseWave
          ? Math.round(30 + envelope * 38)
          : isMuted
            ? MUTED_CURVE[i]
            : REST_CURVE[i];
      bars[i].style.height = height + "%";
    }

    const rawSubtitle = typeof state.subtitle === "string" ? state.subtitle.replace(/\\s+/g, " ").trim() : "";
    if (rawSubtitle.length > 0) {
      hasLiveSubtitle = true;
      subtitleEl.classList.add("is-live");
      subtitleEl.textContent = state.subtitleRole === "user" ? "我：" + rawSubtitle : rawSubtitle;
      syncSubtitleOverflow();
    } else {
      hasLiveSubtitle = false;
      subtitleEl.classList.remove("is-live");
      refreshIdleSubtitle();
    }
    requestAnimationFrame(syncSubtitleOverflow);
  }

  window.voiceFloatingBridge && window.voiceFloatingBridge.onState(applyState);
})();
</script>
</body>
</html>`;
}
