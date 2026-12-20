import { existsSync } from "node:fs";
import path from "node:path";
import type { LocalBrowserCdpPluginConfig, LocalBrowserTarget } from "@agent/protocol";

export type DetectedBrowserKind = "edge" | "chrome" | "brave" | "custom";

export type DetectedLocalBrowser = {
  readonly id: DetectedBrowserKind;
  readonly name: string;
  readonly executablePath: string;
};

export type BrowserDiscoveryFs = {
  existsSync(targetPath: string): boolean;
};

export type BrowserDiscoveryDeps = {
  env?: NodeJS.ProcessEnv;
  fs?: BrowserDiscoveryFs;
  platform?: NodeJS.Platform;
};

type CandidateSpec = {
  readonly id: Exclude<DetectedBrowserKind, "custom">;
  readonly name: string;
  readonly paths: readonly string[];
};

function candidateSpecsForPlatform(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
): CandidateSpec[] {
  if (platform === "win32") {
    const pfX86 = env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)";
    const pf = env.ProgramFiles ?? "C:\\Program Files";
    const localAppData = env.LOCALAPPDATA ?? "";
    return [
      {
        id: "edge",
        name: "Microsoft Edge",
        paths: [
          path.win32.join(pfX86, "Microsoft", "Edge", "Application", "msedge.exe"),
          path.win32.join(pf, "Microsoft", "Edge", "Application", "msedge.exe"),
          ...(localAppData.length > 0
            ? [path.win32.join(localAppData, "Microsoft", "Edge", "Application", "msedge.exe")]
            : []),
        ],
      },
      {
        id: "chrome",
        name: "Google Chrome",
        paths: [
          path.win32.join(pf, "Google", "Chrome", "Application", "chrome.exe"),
          path.win32.join(pfX86, "Google", "Chrome", "Application", "chrome.exe"),
          ...(localAppData.length > 0
            ? [path.win32.join(localAppData, "Google", "Chrome", "Application", "chrome.exe")]
            : []),
        ],
      },
      {
        id: "brave",
        name: "Brave",
        paths: [
          path.win32.join(pf, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
          ...(localAppData.length > 0
            ? [path.win32.join(localAppData, "BraveSoftware", "Brave-Browser", "Application", "brave.exe")]
            : []),
        ],
      },
    ];
  }
  if (platform === "darwin") {
    return [
      {
        id: "edge",
        name: "Microsoft Edge",
        paths: ["/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"],
      },
      {
        id: "chrome",
        name: "Google Chrome",
        paths: ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"],
      },
      {
        id: "brave",
        name: "Brave",
        paths: ["/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"],
      },
    ];
  }
  return [
    {
      id: "edge",
      name: "Microsoft Edge",
      paths: ["/usr/bin/microsoft-edge", "/usr/bin/microsoft-edge-stable"],
    },
    {
      id: "chrome",
      name: "Google Chrome",
      paths: ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"],
    },
    {
      id: "brave",
      name: "Brave",
      paths: ["/usr/bin/brave-browser", "/usr/bin/brave"],
    },
  ];
}

function isValidCustomPath(raw: string | undefined, platform: NodeJS.Platform): string | null {
  if (raw === undefined) return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || /[\r\n\0]/u.test(trimmed)) return null;
  if (platform === "win32" && !/^[a-z]:\\.*\.exe$/iu.test(trimmed)) return null;
  return trimmed;
}

/** Discovers locally installed Chromium-family desktop browsers without throwing on missing paths. */
export function discoverInstalledBrowsers(options?: {
  customExecutablePath?: string;
} & BrowserDiscoveryDeps): DetectedLocalBrowser[] {
  const platform = options?.platform ?? process.platform;
  const env = options?.env ?? process.env;
  const fsApi = options?.fs ?? { existsSync };
  const found: DetectedLocalBrowser[] = [];
  const seen = new Set<string>();

  const record = (entry: DetectedLocalBrowser): void => {
    const key = platform === "win32" ? entry.executablePath.toLowerCase() : entry.executablePath;
    if (seen.has(key)) return;
    if (!fsApi.existsSync(entry.executablePath)) return;
    seen.add(key);
    found.push(entry);
  };

  const customPath = isValidCustomPath(options?.customExecutablePath, platform);
  if (customPath !== null) {
    record({
      id: "custom",
      name: "自定义 Chromium 浏览器",
      executablePath: customPath,
    });
  }

  for (const spec of candidateSpecsForPlatform(platform, env)) {
    for (const candidate of spec.paths) {
      record({ id: spec.id, name: spec.name, executablePath: candidate });
    }
  }

  return found;
}

/** Selects the best installed browser matching plugin settings and an optional per-call override. */
export function selectBrowserExecutable(
  config: LocalBrowserCdpPluginConfig,
  overrideTarget?: Exclude<LocalBrowserTarget, "custom">,
  deps?: BrowserDiscoveryDeps,
): DetectedLocalBrowser | null {
  const discovered = discoverInstalledBrowsers({
    customExecutablePath: config.customExecutablePath,
    ...deps,
  });
  if (discovered.length === 0) return null;

  if (overrideTarget !== undefined && overrideTarget !== "auto") {
    return discovered.find((browser) => browser.id === overrideTarget) ?? null;
  }
  if (config.browserTarget === "custom") {
    return discovered.find((browser) => browser.id === "custom") ?? null;
  }
  if (config.browserTarget !== "auto") {
    return discovered.find((browser) => browser.id === config.browserTarget) ?? null;
  }
  return discovered[0] ?? null;
}
