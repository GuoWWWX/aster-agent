import { generateKeyPairSync, createSign } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { DEFAULT_LOCAL_BROWSER_CDP_CONFIG, type LocalBrowserCdpPluginConfig } from "@agent/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  discoverInstalledBrowsers,
  selectBrowserExecutable,
} from "./browser-discovery.js";
import { fetchCdpVersion, validateCdpHttpEndpoint, type WebSocketLike } from "./cdp-client.js";
import {
  ExternalBrowserController,
  ExternalBrowserError,
  type ExternalBrowserSpawnProcess,
  normalizeExternalBrowserUrl,
} from "./external-browser-controller.js";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()?.();
  }
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { force: true, recursive: true }).catch(() => undefined)),
  );
  vi.restoreAllMocks();
});

function createSelfSignedLocalhostCert(): { cert: string; key: string } {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const spki = publicKey.export({ format: "der", type: "spki" }) as Buffer;

  const derLen = (len: number): Buffer => {
    if (len < 0x80) return Buffer.from([len]);
    const bytes: number[] = [];
    let n = len;
    while (n > 0) { bytes.unshift(n & 0xff); n >>= 8; }
    return Buffer.from([0x80 | bytes.length, ...bytes]);
  };
  const tlv = (tag: number, ...parts: Buffer[]): Buffer => {
    const body = Buffer.concat(parts);
    return Buffer.concat([Buffer.from([tag]), derLen(body.length), body]);
  };
  const oid = (bytes: number[]): Buffer => tlv(0x06, Buffer.from(bytes));
  const intBuf = (val: Buffer): Buffer => {
    const trimmed = val[0]! & 0x80 ? Buffer.concat([Buffer.from([0]), val]) : val;
    return tlv(0x02, trimmed);
  };
  const utf8 = (s: string): Buffer => tlv(0x0c, Buffer.from(s, "utf8"));
  const utcTime = (d: Date): Buffer => {
    const pad = (n: number) => String(n).padStart(2, "0");
    const yy = String(d.getUTCFullYear() % 100).padStart(2, "0");
    return tlv(0x17, Buffer.from(`${yy}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`, "ascii"));
  };

  const sha256WithRsaOid = Buffer.concat([oid([0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b]), tlv(0x05)]);
  const algId = tlv(0x30, sha256WithRsaOid);
  const commonName = tlv(0x30, tlv(0x31, tlv(0x30, oid([0x55, 0x04, 0x03]), utf8("localhost"))));
  const validity = tlv(0x30, utcTime(new Date(Date.now() - 60_000)), utcTime(new Date(Date.now() + 86_400_000)));
  // SAN extension: DNS:localhost (0x82) and IP:127.0.0.1 (0x87)
  const sanSeq = tlv(0x30, tlv(0x82, Buffer.from("localhost", "ascii")), tlv(0x87, Buffer.from([127, 0, 0, 1])));
  const sanExt = tlv(0x30, oid([0x55, 0x1d, 0x11]), tlv(0x04, sanSeq));
  const exts = tlv(0xa3, tlv(0x30, sanExt));

  const tbs = tlv(
    0x30,
    tlv(0xa0, intBuf(Buffer.from([2]))), // v3
    intBuf(Buffer.from([0x01, 0x02, 0x03, 0x04])),
    algId,
    commonName,
    validity,
    commonName,
    spki,
    exts,
  );
  const signer = createSign("SHA256");
  signer.update(tbs);
  const sig = signer.sign(privateKey);
  const certDer = tlv(0x30, tbs, algId, tlv(0x03, Buffer.concat([Buffer.from([0]), sig])));
  const b64 = certDer.toString("base64").match(/.{1,64}/gu)!.join("\n");
  return {
    cert: `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----\n`,
    key: privateKey.export({ format: "pem", type: "pkcs8" }),
  };
}

class FakeCdpWebSocket implements WebSocketLike {
  public readyState = 1;
  public readonly sent: Array<{ id: number; method: string; params?: Record<string, unknown>; sessionId?: string }> = [];
  public closed = false;
  private readonly listeners = new Map<string, Set<(event: unknown) => void>>();

  public constructor(
    private readonly onSend: (
      msg: { id: number; method: string; params?: Record<string, unknown>; sessionId?: string },
      emit: (payload: unknown) => void,
    ) => unknown,
  ) {}

  public addEventListener(type: "open" | "close" | "error" | "message", listener: (event: unknown) => void): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }

  public removeEventListener(type: "open" | "close" | "error" | "message", listener: (event: unknown) => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  public send(raw: string): void {
    const parsed = JSON.parse(raw) as { id: number; method: string; params?: Record<string, unknown>; sessionId?: string };
    this.sent.push(parsed);
    const emit = (payload: unknown): void => {
      for (const fn of this.listeners.get("message") ?? []) {
        fn({ data: JSON.stringify(payload) });
      }
    };
    const result = this.onSend(parsed, emit);
    queueMicrotask(() => {
      emit({ id: parsed.id, result: result ?? {} });
    });
  }

  public close(): void {
    this.closed = true;
    this.readyState = 3;
    for (const fn of this.listeners.get("close") ?? []) fn({});
  }
}

describe("external-browser-controller", () => {
  it("waits for a new same-origin document in the existing Chrome tab without interacting with the warning", async () => {
    const url = "https://gateway.example:8889/";
    let reads = 0;
    const socket = new FakeCdpWebSocket((msg) => {
      if (msg.method === "Target.createTarget") return { targetId: "GATEWAY" };
      if (msg.method === "Target.attachToTarget") return { sessionId: "gateway-session" };
      if (msg.method === "Page.navigate") return { loaderId: "failed", errorText: "net::ERR_CERT_AUTHORITY_INVALID" };
      if (msg.method === "Page.getFrameTree") {
        reads++;
        const frame = reads === 1 ? { url: "chrome-error://chromewebdata/", unreachableUrl: url, loaderId: "failed" }
          : { url, loaderId: reads === 2 ? "failed" : "good", securityOrigin: new URL(url).origin };
        return { frameTree: { frame } };
      }
      if (msg.method === "Runtime.evaluate") return { result: { value: { title: "Sign in", url } } };
      return {};
    });
    const controller = new ExternalBrowserController({
      cdpDeps: {
        createWebSocket: () => socket, fetchImpl: () => Promise.resolve(new Response(JSON.stringify({
          Browser: "Chrome/136", webSocketDebuggerUrl: "ws://127.0.0.1:9222/devtools/browser/qa",
        }))),
      },
      getConfig: () => ({ ...DEFAULT_LOCAL_BROWSER_CDP_CONFIG, connectionMode: "cdp_endpoint", ignoreCertificateErrors: false }),
      profilesRootPath: "unused",
    });
    const update = vi.fn();
    const wait = { conversationId: "c1", update };
    const result = await controller.open({ url }, undefined, wait);
    expect(result).toMatchObject({ browserId: "ext:GATEWAY", title: "Sign in", url });
    expect(update).toHaveBeenCalledWith("gateway.example:8889", "certificate");
    expect(update).toHaveBeenLastCalledWith("gateway.example:8889", "done");
    expect(reads).toBe(4);
    for (const method of ["Target.createTarget", "Target.attachToTarget", "Page.navigate"]) {
      expect(socket.sent.filter(item => item.method === method)).toHaveLength(1);
    }
    expect(socket.sent.filter(item => item.method === "Page.getFrameTree").every(item => item.sessionId === "gateway-session")).toBe(true);
    expect(socket.sent.some(item => item.method.startsWith("Input.") || item.params?.ignore === true)).toBe(false);
    controller.disconnect();
  });
  it("discovers installed browsers cleanly, prioritizes target preference, and reports missing browsers", async () => {
    const existing = new Set([
      "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
      "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
      "D:\\Tools\\PortableChrome\\chrome.exe",
    ]);
    const deps = {
      env: { ProgramFiles: "C:\\Program Files", "ProgramFiles(x86)": "C:\\Program Files (x86)", LOCALAPPDATA: "C:\\Users\\demo\\AppData\\Local" },
      fs: { existsSync: (p: string) => existing.has(p) },
      platform: "win32" as const,
    };

    const all = discoverInstalledBrowsers({ customExecutablePath: "D:\\Tools\\PortableChrome\\chrome.exe", ...deps });
    expect(all.map((b) => b.id)).toEqual(["custom", "edge", "chrome"]);

    expect(selectBrowserExecutable(DEFAULT_LOCAL_BROWSER_CDP_CONFIG, undefined, deps)?.id).toBe("edge");
    expect(selectBrowserExecutable({ ...DEFAULT_LOCAL_BROWSER_CDP_CONFIG, browserTarget: "chrome" }, undefined, deps)?.id).toBe("chrome");
    expect(selectBrowserExecutable(DEFAULT_LOCAL_BROWSER_CDP_CONFIG, "chrome", deps)?.id).toBe("chrome");
    expect(selectBrowserExecutable({ ...DEFAULT_LOCAL_BROWSER_CDP_CONFIG, browserTarget: "brave" }, undefined, deps)).toBeNull();

    const noneController = new ExternalBrowserController({
      discoveryDeps: { env: {}, fs: { existsSync: () => false }, platform: "win32" },
      getConfig: () => DEFAULT_LOCAL_BROWSER_CDP_CONFIG,
      profilesRootPath: "C:\\unused",
    });
    await expect(noneController.open({ url: "https://example.com" })).rejects.toMatchObject({
      code: "EXTERNAL_BROWSER_NOT_FOUND",
    });
  });

  it("validates URLs, enforces loopback CDP endpoints, connects over cdp_endpoint, and preserves window on disconnect", async () => {
    expect(normalizeExternalBrowserUrl("example.com")).toBe("https://example.com/");
    expect(() => normalizeExternalBrowserUrl("javascript:alert(1)")).toThrow(ExternalBrowserError);
    expect(() => normalizeExternalBrowserUrl("file:///C:/secret.txt")).toThrow(ExternalBrowserError);
    expect(() => normalizeExternalBrowserUrl("https://user:pass@example.com")).toThrow(ExternalBrowserError);

    expect(validateCdpHttpEndpoint("http://127.0.0.1:9222").origin).toBe("http://127.0.0.1:9222");
    expect(() => validateCdpHttpEndpoint("http://192.168.1.20:9222")).toThrow("loopback");
    expect(() => validateCdpHttpEndpoint("http://user:pw@127.0.0.1:9222")).toThrow("凭据");

    const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(
      new Response(JSON.stringify({
        Browser: "Chrome/136.0.0.0",
        webSocketDebuggerUrl: "ws://127.0.0.1:9222/devtools/browser/test-id",
      }), { status: 200 }),
    ));
    const version = await fetchCdpVersion("http://127.0.0.1:9222", undefined, fetchMock);
    expect(version.browser).toBe("Chrome/136.0.0.0");

    let socketRef: FakeCdpWebSocket | undefined;
    const controller = new ExternalBrowserController({
      cdpDeps: {
        createWebSocket: () => {
          socketRef = new FakeCdpWebSocket((msg, emit) => {
            if (msg.method === "Target.createTarget") return { targetId: "T-100" };
            if (msg.method === "Target.attachToTarget") return { sessionId: "S-100" };
            if (msg.method === "Page.navigate") {
              queueMicrotask(() => emit({ method: "Page.loadEventFired", sessionId: "S-100" }));
              return { frameId: "F-1" };
            }
            if (msg.method === "Runtime.evaluate") {
              return { result: { value: { title: "Example", url: "https://example.com/" } } };
            }
            return {};
          });
          return socketRef;
        },
        fetchImpl: fetchMock,
      },
      getConfig: (): LocalBrowserCdpPluginConfig => ({
        ...DEFAULT_LOCAL_BROWSER_CDP_CONFIG,
        connectionMode: "cdp_endpoint",
        ignoreCertificateErrors: true,
        keepOpenOnFinish: true,
      }),
      profilesRootPath: "C:\\unused",
    });

    const opened = await controller.open({ url: "https://example.com" });
    expect(opened).toMatchObject({
      browserId: "ext:T-100",
      browserName: "Chrome/136.0.0.0",
      surface: "external_cdp",
      url: "https://example.com/",
    });
    expect(socketRef?.sent.some((cmd) => cmd.method === "Security.setIgnoreCertificateErrors" && cmd.params?.ignore === true)).toBe(true);

    controller.disconnect();
    const reads = fetchMock.mock.calls.length;
    await expect(controller.captureLinkedPage(opened.browserId)).rejects.toThrow("原浏览器标签已断开");
    expect(fetchMock).toHaveBeenCalledTimes(reads);
    expect(socketRef?.closed).toBe(true);
    expect(socketRef?.sent.some((cmd) => cmd.method === "Browser.close")).toBe(false);
  });

  it("re-attaches to a live managed DevToolsActivePort without respawning", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aster-ext-reattach-"));
    tempDirs.push(dir);
    const edgeProfile = path.join(dir, "edge");
    await mkdir(edgeProfile, { recursive: true });
    await writeFile(path.join(edgeProfile, "DevToolsActivePort"), "9444\n/devtools/browser/reattach-1\n", "utf8");

    const spawnSpy = vi.fn<ExternalBrowserSpawnProcess>();
    let wsUrlSeen = "";
    const controller = new ExternalBrowserController({
      cdpDeps: {
        createWebSocket: (url) => {
          wsUrlSeen = url;
          return new FakeCdpWebSocket((msg) => {
            if (msg.method === "Target.getTargets") {
              return { targetInfos: [{ targetId: "TAB-7", title: "Portal", type: "page", url: "https://portal.local/" }] };
            }
            return {};
          });
        },
      },
      discoveryDeps: {
        fs: { existsSync: (p) => p.toLowerCase().endsWith("msedge.exe") },
        platform: "win32",
      },
      getConfig: () => DEFAULT_LOCAL_BROWSER_CDP_CONFIG,
      profilesRootPath: dir,
      spawnProcess: spawnSpy,
    });

    const listed = await controller.listTabs();
    expect(wsUrlSeen).toBe("ws://127.0.0.1:9444/devtools/browser/reattach-1");
    expect(spawnSpy).not.toHaveBeenCalled();
    expect(listed.connected).toBe(true);
    expect(listed.tabs).toEqual([
      expect.objectContaining({ browserId: "ext:TAB-7", surface: "external_cdp", title: "Portal" }),
    ]);
    controller.disconnect();
  });

  it("cancels a pending Chrome approval only after the last caller aborts", async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), "aster-approval-"));
    tempDirs.push(home);
    const profile = path.join(home, "Google", "Chrome", "User Data");
    await mkdir(profile, { recursive: true });
    await writeFile(path.join(profile, "DevToolsActivePort"), "9222\n/devtools/browser/test-session\n");
    const socket = new FakeCdpWebSocket(() => ({}));
    socket.readyState = 0;
    const createWebSocket = vi.fn(() => socket);
    const controller = new ExternalBrowserController({
      cdpDeps: { createWebSocket }, profilesRootPath: home,
      discoveryDeps: { env: { LOCALAPPDATA: home }, platform: "win32" },
      getConfig: () => ({ ...DEFAULT_LOCAL_BROWSER_CDP_CONFIG, browserTarget: "chrome", connectionMode: "cdp_endpoint" }),
    });
    const callers = [new AbortController(), new AbortController()] as const;
    const attempts = callers.map(caller => controller.open({ url: "https://qa.test/" }, caller.signal));
    await vi.waitFor(() => expect(createWebSocket).toHaveBeenCalledOnce());
    callers[0].abort();
    await expect(attempts[0]).rejects.toThrow();
    expect(socket.closed).toBe(false);
    callers[1].abort();
    await expect(attempts[1]).rejects.toThrow();
    expect(socket.closed).toBe(true);
  });

  it("attaches only to the selected running Chrome, retains its certificate policy and drops stale connections", async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), "aster-current-chrome-"));
    tempDirs.push(home);
    const profile = path.join(home, "Google", "Chrome", "User Data");
    await mkdir(profile, { recursive: true });
    await writeFile(path.join(profile, "DevToolsActivePort"), "9222\r\n/devtools/browser/live-session\r\n");
    let config: LocalBrowserCdpPluginConfig = { ...DEFAULT_LOCAL_BROWSER_CDP_CONFIG, browserTarget: "chrome", connectionMode: "cdp_endpoint" };
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.resolve(new Response("", { status: 404 })));
    const spawnProcess = vi.fn<ExternalBrowserSpawnProcess>(() => { throw new Error("Unexpected browser launch"); });
    const socket = new FakeCdpWebSocket((msg, emit) => {
      if (msg.method === "Browser.getVersion") return { product: "Chrome/151.0" };
      if (msg.method === "Target.createTarget") return { targetId: "QA-ONE" };
      if (msg.method === "Target.attachToTarget") return { sessionId: "S-1" };
      if (msg.method === "Page.navigate") queueMicrotask(() => emit({ method: "Page.loadEventFired", sessionId: "S-1" }));
      if (msg.method === "Runtime.evaluate") return { result: { value: { title: "QA", url: "https://qa.test/" } } };
      return {};
    });
    const createWebSocket = vi.fn<(url: string) => FakeCdpWebSocket>(() => socket);
    const controller = new ExternalBrowserController({
      cdpDeps: { createWebSocket, fetchImpl },
      discoveryDeps: { env: { LOCALAPPDATA: home }, platform: "win32" },
      profilesRootPath: home, getConfig: () => config, spawnProcess,
    });
    expect(controller.getStatus().connectionKind).toBeNull();
    await expect(controller.open({ url: "https://qa.test/" })).resolves.toMatchObject({ browserId: "ext:QA-ONE", browserName: "Google Chrome" });
    await expect(controller.open({ url: "https://qa.test/second" })).resolves.toMatchObject({ browserName: "Google Chrome" });
    expect(createWebSocket).toHaveBeenCalledExactlyOnceWith("ws://127.0.0.1:9222/devtools/browser/live-session");
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(controller.getStatus()).toMatchObject({ connectionKind: "current_chrome", connected: true, ignoreCertificateErrors: false });
    expect(socket.sent.some(msg => msg.method === "Security.setIgnoreCertificateErrors" || msg.method === "Target.getTargets")).toBe(false);
    config = { ...config, customExecutablePath: "D:/Other/Chrome.exe", keepOpenOnFinish: false };
    expect(controller.getStatus().connectionKind).toBe("current_chrome");
    expect(socket.closed).toBe(false);
    await expect(controller.captureLinkedPage("ext:unknown")).rejects.toThrow();
    expect(createWebSocket).toHaveBeenCalledTimes(1);
    config = { ...config, cdpEndpointUrl: "http://127.0.0.1:9321" };
    expect(controller.getStatus().connected).toBe(false);
    expect(socket.closed).toBe(true);
    await expect(controller.open({ url: "https://qa.test/" })).rejects.toMatchObject({ code: "EXTERNAL_BROWSER_CDP_UNREACHABLE" });
    expect(createWebSocket).toHaveBeenCalledTimes(1);
    expect(spawnProcess).not.toHaveBeenCalled();
    expect(socket.sent.some(msg => msg.method === "Browser.close")).toBe(false);
  });

  it.runIf(process.platform === "win32" && discoverInstalledBrowsers().length > 0)(
    "controls an actual installed Chromium browser via CDP and bypasses untrusted self-signed HTTPS",
    async () => {
      const certs = createSelfSignedLocalhostCert();
      const server = https.createServer({ cert: certs.cert, key: certs.key }, (_req, res) => {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(`<!doctype html><html><head><title>SelfSigned CDP Demo</title>
          <link rel="icon" href="/site.ico"></head><body>
          <input id="q" aria-label="输入名称" type="text" />
          <button id="go" type="button" onclick="document.getElementById('out').textContent='Submitted:' + document.getElementById('q').value">提交</button>
          <div id="out">Waiting</div>
          <div id="icons"></div>
          <script>
            const siteIcon = document.querySelector('link[rel="icon"]');
            const report = () => {
              const icons = document.querySelectorAll('link[rel="icon"]');
              const pointer = [...icons].some(icon => icon.href.startsWith('data:image/svg+xml,'));
              document.querySelector('#icons').textContent = [icons.length, pointer, siteIcon.isConnected,
                siteIcon.getAttribute('href')].join('|');
            };
            new MutationObserver(report).observe(document.head, { childList: true });
            report();
          </script>
        </body></html>`);
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
      cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
      const addr = server.address();
      if (addr === null || typeof addr === "string") throw new Error("Expected TCP server address");
      const httpsUrl = `https://localhost:${addr.port}/`;

      const profilesDir = await mkdtemp(path.join(os.tmpdir(), "aster-live-cdp-"));
      tempDirs.push(profilesDir);
      const controller = new ExternalBrowserController({
        getConfig: () => ({
          ...DEFAULT_LOCAL_BROWSER_CDP_CONFIG,
          ignoreCertificateErrors: true,
          keepOpenOnFinish: true,
        }),
        headless: true,
        profilesRootPath: profilesDir,
      });
      cleanups.push(() => controller.closeManagedBrowserForTest());

      const opened = await controller.open({ url: httpsUrl });
      expect(opened.browserId).toMatch(/^ext:/u);
      expect(opened.title).toBe("SelfSigned CDP Demo");

      const firstObs = await controller.observe(opened.browserId);
      expect(firstObs.observation.title).toBe("SelfSigned CDP Demo");
      expect(firstObs.observation.text).toContain("1|false|true|/site.ico");
      expect(firstObs.snapshot.data.length).toBeGreaterThan(100);
      const inputEl = firstObs.observation.elements.find((el) => el.tagName === "input");
      const buttonEl = firstObs.observation.elements.find((el) => el.tagName === "button");
      expect(inputEl).toBeDefined();
      expect(buttonEl).toBeDefined();

      await controller.fill(opened.browserId, inputEl!.id, "Aster CDP Works");
      await controller.click(opened.browserId, { button: "left", clickCount: 1, elementId: buttonEl!.id });

      const afterObs = await controller.observe(opened.browserId);
      expect(afterObs.observation.text).toContain("Submitted:Aster CDP Works");
      expect(afterObs.observation.text).toContain("2|true|true|/site.ico");

      const next = await controller.open({ url: httpsUrl + "?second" });
      await controller.pressKey(next.browserId, "Tab", []);
      await expect.poll(async () => (await controller.observeDom(next.browserId)).text,
        { timeout: 1500 }).toContain("2|true|true|/site.ico");
      expect((await controller.observeDom(opened.browserId)).text).toContain("1|false|true|/site.ico");
      await expect.poll(async () => (await controller.observeDom(next.browserId)).text,
        { timeout: 6000, interval: 200 }).toContain("1|false|true|/site.ico");
    },
    35_000,
  );

  it("deduplicates concurrent CDP connects and per-target attaches across parallel reads", async () => {
    const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(
      new Response(JSON.stringify({
        Browser: "Chrome/136.0.0.0",
        webSocketDebuggerUrl: "ws://127.0.0.1:9222/devtools/browser/concurrent-id",
      }), { status: 200 }),
    ));
    let wsCount = 0;
    const attachCounts = new Map<string, number>();
    const createWebSocket = vi.fn(() => {
      wsCount += 1;
      return new FakeCdpWebSocket((msg) => {
        if (msg.method === "Target.attachToTarget") {
          const tid = String(msg.params?.targetId);
          attachCounts.set(tid, (attachCounts.get(tid) ?? 0) + 1);
          return { sessionId: `S-${tid}` };
        }
        if (msg.method === "Runtime.evaluate") {
          const expr = typeof msg.params?.expression === "string" ? msg.params.expression : "";
          if (expr.startsWith("({ height:")) return { result: { value: { width: 1280, height: 800 } } };
          return {
            result: {
              value: {
                elements: [],
                text: `Body for ${msg.sessionId}`,
                textTruncated: false,
                title: `Title ${msg.sessionId}`,
                url: `https://example.test/${msg.sessionId}`,
                viewport: { width: 1280, height: 800 },
              },
            },
          };
        }
        if (msg.method === "Page.captureScreenshot") {
          return { data: "aGVsbG8=" };
        }
        return {};
      });
    });

    const controller = new ExternalBrowserController({
      cdpDeps: { createWebSocket, fetchImpl: fetchMock },
      getConfig: () => ({ ...DEFAULT_LOCAL_BROWSER_CDP_CONFIG, connectionMode: "cdp_endpoint" }),
      profilesRootPath: "C:\\unused",
    });

    const [obs1, shot1, obs2] = await Promise.all([
      controller.observe("ext:T-1"),
      controller.screenshot("ext:T-1"),
      controller.observe("ext:T-2"),
    ]);

    expect(wsCount).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(attachCounts.get("T-1")).toBe(1);
    expect(attachCounts.get("T-2")).toBe(1);
    expect(obs1.observation.title).toBe("Title S-T-1");
    expect(shot1.data).toBe("aGVsbG8=");
    expect(obs2.observation.title).toBe("Title S-T-2");
    controller.disconnect();
  });
});
