import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { unpackedExecutablePath as unpackedRipgrepPath } from "../apps/desktop/src/main/tools/bundled-executable-path.ts";

if (process.platform !== "win32" || process.arch !== "x64") throw new Error("Windows packaging must be verified on Windows x64.");
const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const desktopDirectory = path.join(repositoryRoot, "apps/desktop");
const packaged = process.argv.includes("--packaged");
const packageDirectory = packaged ? path.join(repositoryRoot, "release/win-unpacked/resources/app.asar") : desktopDirectory;
const electron = packaged ? path.join(repositoryRoot, "release/win-unpacked/Aster.exe")
  : createRequire(path.join(desktopDirectory, "package.json"))("electron");
// node-pty 1.1 uses Node-API prebuilds. Verify the actual Electron runtime before
// packaging those binaries instead of compiling them against the host Node ABI.
const result = spawnSync(electron, ["--eval", `
  (async () => {
  const appRequire = require("node:module").createRequire(${JSON.stringify(path.join(packageDirectory, "package.json"))});
  const pty = appRequire("node-pty");
  const resolveBinary = ${unpackedRipgrepPath.toString()};
  const rgPath = resolveBinary(appRequire("@vscode/ripgrep").rgPath);
  const rg = require("node:child_process").spawnSync(rgPath, ["--version"], {encoding:"utf8", windowsHide:true});
  if (rg.status !== 0) { console.error("Packaged ripgrep failed", rg.error); process.exit(1); }
  const previewCompiler = appRequire(resolveBinary(appRequire.resolve("esbuild")));
  const reactDirectory = require("node:path").dirname(resolveBinary(appRequire.resolve("react")));
  const compiled = previewCompiler.buildSync({ stdin: { contents: 'import {createElement} from "react";console.log(createElement("button",null,"preview"));', resolveDir: reactDirectory }, bundle: true, write: false, platform: "browser", define: { "process.env.NODE_ENV": '"production"' }, logLevel: "silent" });
  if (!compiled.outputFiles[0].text.includes("preview")) { console.error("Packaged preview compiler failed"); process.exit(1); }
  const sfc = appRequire("@vue/compiler-sfc");
  const component = sfc.parse('<script setup>import {ref} from "vue";const count=ref(0)</script><template><button @click="count++">{{count}}</button></template>').descriptor;
  const vueSource = sfc.compileScript(component, { id: "native-preview", inlineTemplate: true }).content;
  const vueRuntime = resolveBinary(appRequire.resolve("vue/dist/vue.runtime.esm-bundler.js"));
  const vueCompiled = previewCompiler.buildSync({ stdin: { contents: vueSource, resolveDir: require("node:path").dirname(vueRuntime) }, alias: { vue: vueRuntime }, bundle: true, write: false, platform: "browser", define: { "process.env.NODE_ENV": '"production"', __VUE_OPTIONS_API__: "true", __VUE_PROD_DEVTOOLS__: "false", __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: "false" }, logLevel: "silent" });
  if (!vueCompiled.outputFiles[0].text.includes("button")) { console.error("Packaged Vue preview compiler failed"); process.exit(1); }
  const renderer = ${packaged} ? require("node:fs").existsSync(${JSON.stringify(path.join(packageDirectory, "renderer/index.html"))}) : true;
  if (!renderer) { console.error("Packaged Renderer missing"); process.exit(1); }
  const readerDirectory = require("node:fs").mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "aster-reader-verify-"));
  const reader = new (require("node:worker_threads").Worker)(resolveBinary(${JSON.stringify(path.join(packageDirectory, "dist/main/storage/thread-log-reader-worker.cjs"))}));
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Conversation reader verification timed out")), 5000);
      reader.once("error", error => { clearTimeout(timer); reject(error); });
      reader.once("message", response => {
        clearTimeout(timer);
        if (response.requestId === 1 && response.ok && response.result?.kind === "index"
          && response.result.value?.timeline.entries.length === 0) resolve();
        else reject(new Error("Conversation reader returned an invalid snapshot"));
      });
      reader.postMessage({ kind: "index", requestId: 1, root: readerDirectory, conversationId: require("node:crypto").randomUUID() });
    });
  } finally {
    await reader.terminate();
    require("node:fs").rmSync(readerDirectory, { recursive: true, force: true });
  }
  let output = "";
  const timeout = setTimeout(() => { console.error("PTY verification timed out"); process.exit(1); }, 15000);
  const terminal = pty.spawn(process.env.ComSpec || "cmd.exe", ["/d", "/c", "echo ASTER_NATIVE_OK"], {
    cwd: process.cwd(), env: process.env, cols: 80, rows: 24,
  });
  terminal.onData(data => { output += data; });
  terminal.onExit(({exitCode}) => {
    clearTimeout(timeout);
    const ok = exitCode === 0 && output.includes("ASTER_NATIVE_OK");
    console.log(JSON.stringify({ electron: process.versions.electron, nodeApi: process.versions.napi, pty: ok, ripgrep: true, previewCompiler: true, vuePreview: true, conversationReader: true, renderer, packaged: ${packaged} }));
    process.exit(ok ? 0 : 1);
  });
  })().catch(error => { console.error(error); process.exit(1); });
`], {
  cwd: repositoryRoot,
  env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
  encoding: "utf8",
  timeout: 20000,
  windowsHide: true,
});
if (result.stdout) process.stdout.write(result.stdout);
if (result.stderr) process.stderr.write(result.stderr);
if (result.error) throw result.error;
if (result.status !== 0) throw new Error("Native/runtime verification failed; do not package incompatible binaries.");
