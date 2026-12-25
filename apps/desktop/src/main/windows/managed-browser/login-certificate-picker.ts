import { BrowserWindow, type Certificate } from "electron";
import { X509Certificate } from "node:crypto";

function clean(text: string) {
  return text.replace(/[\p{Cc}\p{Cf}]/gu, " ").trim().slice(0, 250);
}

function identity(c: Certificate) {
  return {
    name: clean(c.subjectName || c.subject?.commonName || "未命名证书"),
    issuer: clean(c.issuerName || c.issuer?.commonName || "未知颁发者"),
    serial: clean(c.serialNumber),
    fingerprint: new X509Certificate(c.data).fingerprint256,
    dates: [c.validStart, c.validExpiry].map(v => new Date(v * 1000).toISOString().slice(0, 10)).join(" 至 "),
  };
}

export const loginCertificateHtml = `<!doctype html><html lang="zh-CN"><head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>选择用于身份验证的证书</title>
<style>
:root { color-scheme:light dark; --bg:#fff; --fg:#182130; --dim:#526076; --border:#d0d8e4; --accent:#175cd3; --active:#edf4ff; --ink:white }
@media(prefers-color-scheme:dark){:root{--bg:#202125;--fg:#f3f4f7;--dim:#b2bac9;--border:#454852;--accent:#a3c6ff;--active:#29364c;--ink:#102443}}
*{box-sizing:border-box}
body{height:100vh;margin:0;padding:22px;display:flex;flex-direction:column;gap:14px;background:var(--bg);color:var(--fg);font:14px/1.5 system-ui,"Microsoft YaHei UI",sans-serif}
header,footer,button,label{display:flex;align-items:center}
header{justify-content:space-between;-webkit-app-region:drag}
h1{font-size:19px;font-weight:600;margin:0}
button{cursor:pointer;-webkit-app-region:no-drag;font:inherit;padding:6px 16px;border:1px solid var(--border);border-radius:8px;background:transparent;color:inherit;justify-content:center}
button:focus-visible,label:has(input:focus-visible){outline:2px solid var(--accent);outline-offset:1px}
button:hover,label:hover{background:color-mix(in srgb,var(--fg) 6%,transparent)}
#close{width:30px;height:30px;border:0;padding:0;font-size:21px}
p{margin:0;color:var(--dim);overflow-wrap:anywhere}
strong{color:var(--fg);font-weight:600}
#list{flex:1;min-height:88px;padding:6px;border:1px solid var(--border);border-radius:10px;overflow:auto}
label{gap:12px;border-radius:6px;border:1px solid transparent;cursor:pointer;padding:10px 12px}
label:has(input:checked){background:var(--active);border-color:var(--accent)}
label span{display:grid;gap:2px;min-width:0;overflow-wrap:anywhere}
small{color:var(--dim);font-size:13px}input{margin:0;flex:none;width:16px;height:16px;accent-color:var(--accent)}
aside{font-size:13px;overflow:auto;max-height:128px;overflow-wrap:anywhere;color:var(--dim)}
code{display:block;user-select:all;color:var(--fg);font:12px/1.5 Consolas,monospace}
footer{gap:10px}#details{margin-right:auto;border:none;padding:6px 2px;color:var(--accent)}
#ok{color:var(--ink);background:var(--accent);border-color:transparent;font-weight:600}
</style></head><body>
<header><h1>选择用于身份验证的证书</h1><button id="close" aria-label="关闭">×</button></header>
<p>站点 <strong id="host"></strong> 请求使用你的证书验证身份。</p>
<div id="list" role="radiogroup" aria-label="可用证书"></div>
<aside hidden id="info"><div id="dates"></div>SHA-256 指纹<code id="fingerprint"></code></aside>
<footer><button id="details" aria-expanded="false" aria-controls="info">证书信息</button><button id="ok">确定</button><button id="cancel">取消</button></footer>
</body></html>`;

// This code runs only in the sandboxed Aster modal. Certificate fields are plain text.
export function loginCertificateScript(host: string, certificates: readonly Certificate[]) {
  const data = JSON.stringify({ host, entries: certificates.map(identity) });
  return `new Promise(resolve => {
    const { host, entries } = ${data};
    const byId = id => document.getElementById(id);
    const list = byId("list");
    byId("host").textContent = host;
    let index = 0;
    function update(i) {
      index = i;
      byId("dates").textContent = "有效期 " + entries[i].dates;
      byId("fingerprint").textContent = entries[i].fingerprint;
    }
    entries.forEach((c,i) => {
      const label = document.createElement("label");
      const radio = document.createElement("input");
      radio.type = "radio"; radio.name = "identity"; radio.checked = i === 0;
      radio.onchange = () => update(i);
      const text = document.createElement("span");
      for (const [tag, value] of [["strong",c.name],["small",c.issuer],["small","序列号 " + c.serial]]) {
        const line = document.createElement(tag); line.textContent = value; text.append(line);
      }
      label.append(radio,text); list.append(label);
    });
    update(0);
    byId("details").onclick = () => {
      const info = byId("info"); info.hidden = !info.hidden;
      byId("details").setAttribute("aria-expanded",String(!info.hidden));
      list.querySelector("input:checked").scrollIntoView({block:"nearest"});
    };
    byId("ok").onclick = () => resolve(index);
    byId("cancel").onclick = byId("close").onclick = () => resolve(-1);
    document.onkeydown = e => { if(e.key === "Escape") resolve(-1); };
  })`;
}

export async function selectLoginCertificate(
  owner: BrowserWindow, url: string, certificates: readonly Certificate[], signal: AbortSignal,
): Promise<Certificate | undefined> {
  const site = URL.parse(url);
  if (site?.protocol !== "https:" || !certificates.length || signal.aborted || owner.isDestroyed()) return;
  const win = new BrowserWindow({
    parent: owner, modal: true, show: false, frame: false, title: "选择用于身份验证的证书",
    width: 510, height: 436, minWidth: 365, minHeight: 385, skipTaskbar: true, minimizable: false,
    maximizable: false, fullscreenable: false, webPreferences: {
      sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: false,
    },
  });
  const close = () => { if (!win.isDestroyed()) win.destroy(); };
  signal.addEventListener("abort", close, { once: true });
  try {
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", event => event.preventDefault());
    const cancelled = new Promise<undefined>(resolve => win.once("closed", () => resolve(undefined)));
    await win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(loginCertificateHtml));
    if (signal.aborted || win.isDestroyed()) return;
    const selection = win.webContents.executeJavaScript(loginCertificateScript(site.host, certificates));
    win.show();
    const index: unknown = await Promise.race([selection, cancelled]);
    if (!signal.aborted && !owner.isDestroyed() && typeof index === "number" && Number.isInteger(index)) return certificates[index];
  } finally {
    signal.removeEventListener("abort", close);
    close();
  }
}
