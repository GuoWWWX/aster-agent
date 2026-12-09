import { describe, expect, it } from "vitest";
import { pluginConfigFieldSchema } from "./plugin.js";
import {
  DEFAULT_LOCAL_BROWSER_CDP_CONFIG,
  LOCAL_BROWSER_CDP_CONFIG_SCHEMA,
  LOCAL_BROWSER_CDP_PLUGIN_ID,
  LOCAL_BROWSER_CDP_SKILL_ID,
  parseLocalBrowserCdpConfig,
} from "./local-browser-cdp-plugin.js";

describe("local-browser-cdp-plugin config contract", () => {
  it("validates declarative configSchema fields against pluginConfigFieldSchema", () => {
    expect(LOCAL_BROWSER_CDP_PLUGIN_ID).toBe("aster.tools.local-browser-cdp");
    expect(LOCAL_BROWSER_CDP_SKILL_ID).toBe("local-browser-cdp");
    for (const field of LOCAL_BROWSER_CDP_CONFIG_SCHEMA) {
      expect(pluginConfigFieldSchema.safeParse(field).success).toBe(true);
    }
  });

  it("normalizes defaults, valid overrides, and invalid fallback values cleanly", () => {
    expect(parseLocalBrowserCdpConfig(null)).toEqual(DEFAULT_LOCAL_BROWSER_CDP_CONFIG);
    expect(parseLocalBrowserCdpConfig({
      browserTarget: "chrome",
      connectionMode: "cdp_endpoint",
      customExecutablePath: " C:\\Chrome\\chrome.exe ",
      cdpEndpointUrl: " http://127.0.0.1:9333 ",
      ignoreCertificateErrors: false,
      keepOpenOnFinish: false,
      preferLocalBrowserByDefault: true,
    })).toEqual({
      browserTarget: "chrome",
      connectionMode: "cdp_endpoint",
      customExecutablePath: "C:\\Chrome\\chrome.exe",
      cdpEndpointUrl: "http://127.0.0.1:9333",
      ignoreCertificateErrors: false,
      keepOpenOnFinish: false,
      preferLocalBrowserByDefault: true,
    });

    expect(parseLocalBrowserCdpConfig({
      browserTarget: "safari",
      connectionMode: "invalid",
      cdpEndpointUrl: "   ",
      ignoreCertificateErrors: "yes",
    })).toEqual(DEFAULT_LOCAL_BROWSER_CDP_CONFIG);
  });
});
