import { describe, expect, it } from "vitest";

import { resolveOfficeToolPath } from "./office-tool-card.js";

describe("Office read card icons", () => {
  it.each(["pdf", "csv", "xlsx", "docx", "pptx"])("resolves the path or result format for %s", format => {
    const path = "reports/sample." + format.toUpperCase();
    expect(resolveOfficeToolPath(JSON.stringify({ path }))).toBe(path);
    expect(resolveOfficeToolPath(null, JSON.stringify({ value: { format } }))).toBe("document." + format);
  });
});
