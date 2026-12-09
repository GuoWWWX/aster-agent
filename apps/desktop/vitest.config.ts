import { fileURLToPath, URL } from "node:url";

import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [{
    enforce: "pre",
    name: "raw-markdown",
    transform(source, id) {
      if (!id.endsWith(".md") && !id.endsWith(".ps1") && !id.endsWith(".cs")) return null;
      return {
        code: `export default ${JSON.stringify(source)};`,
        map: null,
      };
    },
  }],
  resolve: {
    alias: [
      {
        find: "@agent/protocol/browser",
        replacement: fileURLToPath(new URL("../../packages/protocol/src/workspace/browser.ts", import.meta.url)),
      },
      {
        find: "@agent/protocol/native-overlay",
        replacement: fileURLToPath(new URL("../../packages/protocol/src/workspace/native-overlay.ts", import.meta.url)),
      },
      {
        find: "@agent/protocol/preload",
        replacement: fileURLToPath(new URL("../../packages/protocol/src/preload.ts", import.meta.url)),
      },
      {
        find: /^@agent\/protocol$/,
        replacement: fileURLToPath(new URL("../../packages/protocol/src/index.ts", import.meta.url)),
      },
      {
        find: /^@agent\/core$/,
        replacement: fileURLToPath(new URL("../../packages/core/src/index.ts", import.meta.url)),
      },
    ],
  },
});
