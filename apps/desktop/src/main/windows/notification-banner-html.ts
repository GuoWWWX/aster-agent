/** Only static application markup travels in the data URL. The isolated preload sets textContent. */
export const notificationBannerHtml = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Aster</title>
<style>
  :root { color-scheme: light dark; }
  :root[data-theme=dark] { color-scheme: dark; }
  :root[data-theme=light] { color-scheme: light; }
  * { box-sizing: border-box; }
  [hidden] { display: none !important; }
  body {
    --surface: light-dark(#fdfdfe, #212125);
    --field: light-dark(#f1f2f5, #303035);
    --border: light-dark(#d7d9e0, #46464d);
    --fg: light-dark(#191a20, #f1f1f4);
    --secondary: light-dark(#525662, #c3c4cc);
    --muted: light-dark(#626673, #a5a6b1);
    --accent: light-dark(#265bca, #97baff);
    margin: 0; padding: 9px; background: transparent; color: var(--fg);
    font: 13px/1.45 "Segoe UI Variable", "Microsoft YaHei UI", sans-serif;
    -webkit-font-smoothing: antialiased; user-select: none; overflow: hidden;
  }
  article {
    background: var(--surface); border: 1px solid var(--border); border-radius: 13px;
    padding: 11px 14px 13px; box-shadow: 0 3px 9px #0002;
  }
  header, .brand, #choices, #reply, #details { display: flex; align-items: center; }
  header { height: 22px; gap: 9px; margin-bottom: 6px; }
  .brand { font-size: 12px; color: var(--secondary); font-weight: 600; gap: 6px; }
  .brand img { width: 16px; height: 16px; object-fit: contain; }
  #badge { flex: 1; color: var(--muted); font-size: 11.5px; }
  article[data-tone=approval] #badge { color: light-dark(#93550d, #efbc71); }
  article[data-tone=question] #badge { color: var(--accent); }
  button, input { color: inherit; font: inherit; padding: 0; border: 0; background: none; }
  button { cursor: pointer; }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  #close { display: grid; place-items: center; color: var(--muted); width: 24px; height: 24px; border-radius: 6px; }
  #close:hover { background: var(--field); color: var(--fg); }
  #content { display: block; width: 100%; text-align: start; border-radius: 4px; }
  #title { display: block; font-size: 14px; line-height: 20px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  #summary { display: -webkit-box; margin-top: 3px; font-size: 12.5px; line-height: 18px; color: var(--secondary);
    -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
  article:not([data-tone=result]) #summary { -webkit-line-clamp: 3; }
  #content:hover #title { color: var(--accent); }
  #details { font-size: 12px; line-height: 20px; color: var(--accent); margin-top: 7px; gap: 3px; font-weight: 600; }
  #choices { gap: 6px; margin-top: 10px; flex-wrap: wrap; }
  #choices button { min-height: 28px; padding: 4px 11px; border: 1px solid var(--border); border-radius: 7px; font-size: 12px; background: var(--field); white-space: normal; overflow-wrap: anywhere; }
  #choices button:hover { border-color: var(--accent); color: var(--accent); }
  article[data-tone=approval] #choices { position: relative; justify-content: flex-end; gap: 6px; margin-top: 6px; }
  #choices button[data-icon] {
    display: inline-flex; align-items: center; justify-content: center; flex: none; width: 30px; height: 30px;
    padding: 0; color: var(--secondary); background: var(--field); border: none;
  }
  #choices button[data-icon=deny] { color: light-dark(#af3038, #f09a9f); }
  #choices button[data-icon=approve] { color: var(--accent); background: color-mix(in srgb, var(--accent) 13%, var(--surface)); }
  #choices button[data-icon] svg {
    width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 2;
    stroke-linecap: round; stroke-linejoin: round;
  }
  #choices button[data-icon]:is(:hover,:focus-visible) { background: color-mix(in srgb, currentColor 21%, var(--surface)); }
  #choices button[data-icon]:hover::before,
  #choices:not(:has(button:hover)) button[data-icon]:focus-visible::before {
    content: attr(aria-label); position: absolute; inset: 0 auto 0 0; display: flex; align-items: center;
    color: var(--secondary); pointer-events: none; font-size: 12px;
  }
  #reply { margin-top: 10px; height: 31px; gap: 5px; border-radius: 8px; background: var(--field); padding: 3px; border: 1px solid transparent; }
  #reply:focus-within { border-color: var(--accent); }
  #input { padding-left: 6px; min-width: 0; flex: 1; font-size: 12px; outline: none; user-select: text; }
  #input::placeholder { color: var(--muted); }
  #send { flex: none; height: 23px; border-radius: 5px; padding: 0 9px; font-size: 12px; color: white; background: #2765d8; font-weight: 600; }
  #send:hover:not(:disabled) { background: #2454b9; }
  #send:disabled { color: var(--muted); background: color-mix(in srgb, var(--fg) 6%, transparent); cursor: default; }
</style>
</head>
<body>
<article>
  <header>
    <span class="brand"><img id="logo" alt="">Aster</span>
    <span id="badge"></span>
    <button id="close" aria-label="关闭通知" title="关闭">
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="m3 3 10 10M13 3 3 13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
    </button>
  </header>
  <button id="content" title="打开对话">
    <span id="title"></span>
    <span id="summary"></span>
    <span id="details" hidden><span id="link"></span><svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M5.5 3 11 8l-5.5 5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg></span>
  </button>
  <div id="choices" hidden></div>
  <div id="reply" hidden><input id="input" maxlength="8000" autocomplete="off" aria-label="输入内容"><button id="send" disabled>发送</button></div>
</article>
</body>
</html>`;
