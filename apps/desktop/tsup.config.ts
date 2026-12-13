import { defineConfig } from "tsup";

export default defineConfig({
  entry: {
    "main/index": "src/main/bootstrap/index.ts",
    "main/storage/thread-log-reader-worker": "src/main/storage/thread-log-reader-worker.ts",
    "main/storage/checkpoint-storage-worker": "src/main/storage/checkpoint-storage-worker.ts",
    "main/diagnostics/main-thread-monitor-worker": "src/main/diagnostics/main-thread-monitor-worker.ts",
    "main/agent-server": "src/main/agent-server/agent-server-process.ts",
    "main/voice-worker": "src/main/voice/voice-worker.ts",
    "preload/index": "src/preload/index.ts",
    "preload/browser-passwords": "src/preload/browser-passwords.ts",
    "preload/native-overlay": "src/preload/native-overlay.ts",
    "preload/virtual-display-preview": "src/preload/virtual-display-preview.ts",
    "preload/notification-banner": "src/preload/notification-banner.ts",
    "preload/voice-floating": "src/preload/voice-floating.ts"
  },
  clean: true,
  dts: false,
  external: ["electron", "node:sqlite", "sherpa-onnx-node", "exceljs", "docx", "pptxgenjs"],
  format: ["cjs"],
  loader: {
    ".cs": "text",
    ".md": "text",
    ".ps1": "text"
  },
  minify: false,
  noExternal: [/^@agent\/protocol(?:\/.*)?$/, "@agent/core", "zod", "jose", "yaml"],
  outDir: "dist",
  outExtension: () => ({
    js: ".cjs"
  }),
  platform: "node",
  shims: true,
  // Prefix-only builtins such as node:sqlite cannot be resolved as bare packages.
  removeNodeProtocol: false,
  sourcemap: true,
  splitting: false,
  target: "node22"
});
