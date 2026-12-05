import eslint from "@eslint/js";
import importPlugin from "eslint-plugin-import";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

const webRestrictedImports = [
  {
    name: "electron",
    message: "Web code must use AgentClient and cannot import Electron."
  },
  {
    name: "better-sqlite3",
    message: "Web code must not access SQLite."
  },
  {
    name: "@tauri-apps/api",
    message: "Web code must use AgentClient and cannot import Tauri."
  }
];

const webRestrictedPatterns = [
  {
    group: ["node:*"],
    message: "Web code must use AgentClient and cannot import Node.js APIs."
  },
  {
    group: ["@tauri-apps/api/*"],
    message: "Web code must use AgentClient and cannot import Tauri."
  },
  {
    group: ["@radix-ui/*"],
    message: "Web code must use @agent/ui Base UI components, not @radix-ui."
  },
  {
    group: ["../../packages/ui/src/*", "../../../packages/ui/src/*"],
    message: "Import UI components from @agent/ui instead of deep relative paths."
  }
];

const uiRestrictedImports = [
  ...webRestrictedImports,
  {
    name: "@agent/protocol",
    message: "Shared UI primitives must stay business- and protocol-agnostic."
  }
];

const uiRestrictedPatterns = [
  {
    group: ["node:*"],
    message: "Shared UI primitives cannot import Node.js APIs."
  },
  {
    group: ["@tauri-apps/api/*", "@radix-ui/*"],
    message: "Shared UI primitives must not depend on Tauri or @radix-ui."
  },
  {
    group: ["apps/*", "../../apps/*", "../../../apps/*"],
    message: "packages/ui cannot depend on apps/*."
  }
];

const webSharedUiRestrictedPatterns = [
  ...webRestrictedPatterns,
  {
    group: ["../../features/*", "../features/*", "@/features/*"],
    message: "apps/web/src/shared/ui cannot import domain features."
  }
];

const desktopModelRestrictedPatterns = [
  {
    group: ["../storage/*", "../agent/*", "../tools/*", "../tasks/*"],
    message: "Model adapters must depend on neutral contracts, not runtime or storage modules."
  }
];

const desktopStorageRestrictedPatterns = [
  {
    group: ["../agent/*", "../tools/*", "../tasks/*"],
    message: "Storage must not depend on Agent Runtime or tool orchestration."
  }
];

export default tseslint.config(
  {
    ignores: [
      "**/dist/**",
      "**/node_modules/**",
      "**/coverage/**",
      "**/playwright-report/**",
      "**/test-results/**"
    ]
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  reactHooks.configs.flat.recommended,
  {
    files: ["scripts/*.mjs", "electron-builder.config.cjs"],
    ...tseslint.configs.disableTypeChecked,
    languageOptions: {
      globals: {
        process: "readonly", console: "readonly", setTimeout: "readonly", clearTimeout: "readonly",
        URL: "readonly", AbortSignal: "readonly", AbortController: "readonly", fetch: "readonly", Response: "readonly",
        require: "readonly", __dirname: "readonly", module: "readonly"
      }
    }
  },
  {
    files: ["electron-builder.config.cjs"],
    rules: { "@typescript-eslint/no-require-imports": "off" }
  },
  {
    files: ["**/*.{ts,tsx,mts,cts}"],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname
      }
    },
    plugins: {
      import: importPlugin
    },
    rules: {
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
      "@typescript-eslint/no-explicit-any": "error",
      "import/no-cycle": "error"
    }
  },
  {
    files: ["apps/desktop/src/main/model/**/*.{ts,mts,cts}"],
    rules: {
      "no-restricted-imports": ["error", { patterns: desktopModelRestrictedPatterns }]
    }
  },
  {
    files: ["apps/desktop/src/main/storage/**/*.{ts,mts,cts}"],
    rules: {
      "no-restricted-imports": ["error", { patterns: desktopStorageRestrictedPatterns }]
    }
  },
  {
    files: ["packages/ui/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: uiRestrictedImports,
          patterns: uiRestrictedPatterns
        }
      ]
    }
  },
  {
    files: ["apps/web/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: webRestrictedImports,
          patterns: webRestrictedPatterns
        }
      ]
    }
  },
  {
    files: ["apps/web/src/shared/ui/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: webRestrictedImports,
          patterns: webSharedUiRestrictedPatterns
        }
      ]
    }
  }
);
