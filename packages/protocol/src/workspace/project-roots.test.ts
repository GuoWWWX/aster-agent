import { describe, expect, it } from "vitest";
import {
  buildProjectRootDisplayNames,
  deriveDefaultProjectName,
  formatMultiRootVirtualPath,
  getProjectRootPaths,
  parseMultiRootPath,
  relativeProjectPathSchema,
  resolveProjectEntryAbsolutePath,
} from "./project.js";

describe("project-roots helpers", () => {
  it("normalizes and deduplicates root paths with rootPath first", () => {
    expect(
      getProjectRootPaths({
        rootPath: "D:\\Code\\App",
        rootPaths: ["D:/Code/App/", "d:\\code\\app", "D:\\Code\\Shared", "D:\\Code\\Shared"],
      }),
    ).toEqual(["D:\\Code\\App", "D:\\Code\\Shared"]);
  });

  it("derives default project name from the first directory basename", () => {
    expect(deriveDefaultProjectName("D:\\Code\\Project\\web-app\\")).toBe("web-app");
    expect(deriveDefaultProjectName("/Users/dev/services/api/")).toBe("api");
  });

  it("parses and formats virtual multi-root paths safely", () => {
    const virtual = formatMultiRootVirtualPath(1, "src/index.ts");
    expect(virtual).toBe("@roots/1/src/index.ts");
    expect(relativeProjectPathSchema.safeParse(virtual).success).toBe(true);
    expect(parseMultiRootPath(2, virtual)).toEqual({
      innerPath: "src/index.ts",
      isVirtualRoot: true,
      rootIndex: 1,
    });
    expect(parseMultiRootPath(2, "src/plain.ts")).toEqual({
      innerPath: "src/plain.ts",
      isVirtualRoot: false,
      rootIndex: 0,
    });
    expect(parseMultiRootPath(2, "@roots/5/src/plain.ts")).toEqual({
      innerPath: "@roots/5/src/plain.ts",
      isVirtualRoot: false,
      rootIndex: 0,
    });
    expect(parseMultiRootPath(1, "@roots/0/src/plain.ts")).toEqual({
      innerPath: "@roots/0/src/plain.ts",
      isVirtualRoot: false,
      rootIndex: 0,
    });
  });

  it("disambiguates duplicate root display names and resolves absolute paths", () => {
    expect(buildProjectRootDisplayNames(["D:\\a\\src", "D:\\b\\src", "D:\\c\\docs"])).toEqual([
      "src (1)",
      "src (2)",
      "docs",
    ]);
    const project = {
      rootPath: "D:\\Code\\frontend",
      rootPaths: ["D:\\Code\\frontend", "D:\\Code\\backend"],
    };
    expect(resolveProjectEntryAbsolutePath(project, "@roots/1/src/server.ts")).toBe(
      "D:\\Code\\backend\\src\\server.ts",
    );
    expect(resolveProjectEntryAbsolutePath(project, "@roots/0")).toBe("D:\\Code\\frontend");
    expect(resolveProjectEntryAbsolutePath(project, "package.json")).toBe(
      "D:\\Code\\frontend\\package.json",
    );
  });
});
