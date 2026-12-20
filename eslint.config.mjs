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

const clientRestrictedImports = [
  ...webRestrictedImports,
  {
    name: "react",
    message: "packages/client must stay UI-framework-agnostic."
  },
  {
    name: "react-dom",
    message: "packages/client must stay UI-framework-agnostic."
  }
];

const clientRestrictedPatterns = [
  {
    group: ["node:*"],
    message: "packages/client must work in browsers, mobile WebViews, and CLI runtimes without Node.js builtins."
  },
  {
    group: ["@tauri-apps/api/*", "apps/*", "../../apps/*", "../../../apps/*"],
    message: "packages/client cannot depend on Tauri or apps/*."
  }
];

const markdownRestrictedImports = [
  ...clientRestrictedImports,
  {
    name: "@agent/protocol",
    message: "packages/markdown must remain a standalone Markdown/math/outline package."
  }
];

const markdownRestrictedPatterns = [
  {
    group: ["node:*"],
    message: "packages/markdown runtime source cannot import Node.js APIs."
  },
  {
    group: ["@tauri-apps/api/*", "apps/*", "../../apps/*", "../../../apps/*"],
    message: "packages/markdown cannot depend on Tauri or apps/*."
  }
];

const coreRestrictedImports = [
  ...webRestrictedImports,
  {
    name: "react",
    message: "packages/core must remain UI-agnostic Node.js backend code."
  },
  {
    name: "react-dom",
    message: "packages/core must remain UI-agnostic Node.js backend code."
  }
];

const coreRestrictedPatterns = [
  {
    group: ["@tauri-apps/api/*", "apps/*", "../../apps/*", "../../../apps/*"],
    message: "packages/core cannot depend on Tauri or apps/*."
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
    group: [
      "../storage/*", "../../storage/*",
      "../agent/*", "../../agent/*",
      "../tools/*", "../../tools/*",
      "../tasks/*", "../../tasks/*"
    ],
    message: "Model adapters must depend on neutral contracts, not runtime or storage modules."
  }
];

const desktopStorageRestrictedPatterns = [
  {
    group: [
      "../agent/*", "../../agent/*",
      "../tools/*", "../../tools/*",
      "../tasks/*", "../../tasks/*"
    ],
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
      "import/no-cycle": ["error", { ignoreExternal: true, maxDepth: 4 }]
    }
  },
  {
    files: ["apps/desktop/**/*.{ts,tsx,mts,cts}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "../packages/*",
                "../../packages/*",
                "../../../packages/*",
                "../../../../packages/*",
                "../../../../../packages/*"
              ],
              message: "Import workspace packages by package name or subpath (e.g. @agent/protocol/preload), never via relative paths."
            }
          ]
        }
      ]
    }
  },
  {
    files: ["packages/protocol/src/preload.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "yaml",
              message: "Sandboxed preload exports must not depend on YAML parsers."
            },
            {
              name: "./settings/skill-document.js",
              message: "Sandboxed preload exports must not pull YAML-backed skill-document schemas."
            }
          ]
        }
      ]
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
    files: ["packages/client/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: clientRestrictedImports,
          patterns: clientRestrictedPatterns
        }
      ]
    }
  },
  {
    files: ["packages/markdown/src/**/*.ts"],
    ignores: ["packages/markdown/src/**/*.test.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: markdownRestrictedImports,
          patterns: markdownRestrictedPatterns
        }
      ]
    }
  },
  {
    files: ["packages/core/**/*.{ts,mts,cts}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: coreRestrictedImports,
          patterns: coreRestrictedPatterns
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
