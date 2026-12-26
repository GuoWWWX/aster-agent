import { describe, expect, it } from "vitest";
import { createWindowsParsecVddProvider, parsePnputilParsecVddOutput } from "./virtual-display-driver.js";

describe("parsePnputilParsecVddOutput", () => {
  it("returns true when an active connected Parsec Virtual Display Adapter block is present", () => {
    const stdout = [
      "Microsoft PnP Utility",
      "",
      "Instance ID:                ROOT\\DISPLAY\\0000",
      "Device Description:         MuMu Virtual Display Adapter",
      "Status:                     Started",
      "Hardware IDs:               Root\\MuMuVDD",
      "",
      "Instance ID:                ROOT\\PARSEC\\0000",
      "Device Description:         Parsec Virtual Display Adapter",
      "Status:                     Started",
      "Hardware IDs:               Root\\Parsec\\VDA",
      "",
    ].join("\r\n");

    expect(parsePnputilParsecVddOutput(stdout)).toBe(true);
  });

  it("ignores third-party VDDs and empty outputs without false positives", () => {
    const othersOnly = [
      "Instance ID:                ROOT\\DISPLAY\\0001",
      "Device Description:         OrayIddDriver Device",
      "Status:                     Started",
      "Hardware IDs:               Root\\OrayIddDriver",
      "",
      "Instance ID:                ROOT\\DISPLAY\\0003",
      "Device Description:         Todesk Virtual Display Adapter",
      "Status:                     Started",
      "Hardware IDs:               Root\\Todesk\\VDA",
    ].join("\n");

    expect(parsePnputilParsecVddOutput("")).toBe(false);
    expect(parsePnputilParsecVddOutput(othersOnly)).toBe(false);
  });

  it("returns false when Parsec adapter is disabled or disconnected", () => {
    const disabled = [
      "Instance ID:                ROOT\\PARSEC\\0000",
      "Device Description:         Parsec Virtual Display Adapter",
      "Status:                     Disabled",
      "Hardware IDs:               Root\\Parsec\\VDA",
    ].join("\n");

    expect(parsePnputilParsecVddOutput(disabled)).toBe(false);
  });
});

it("does not promise to detach a shared display on a per-run stop", () => {
  expect(createWindowsParsecVddProvider().readySummary).toBe("Parsec 虚拟副屏驱动已就绪。");
});
