import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { resolveMcpLauncher } from "./mcp-transports.js";

it("rejects a bare npx launcher before spawning an interactive shell", () => {
  expect(() => resolveMcpLauncher("npx", [], {})).toThrow("缺少服务包名");
  expect(() => resolveMcpLauncher("NPX.cmd", [" "], {})).toThrow("缺少服务包名");
});

it("leaves explicit paths, native launchers and unrelated commands intact", () => {
  for (const command of ["node", "pnpm", "npx.exe", "C:\\bin\\npx.cmd", "npx"]) {
    expect(resolveMcpLauncher(command, ["--version"], { PATH: "" })).toEqual({ command, args: ["--version"] });
  }
});

it.runIf(process.platform === "win32")("resolves the first npm shim without parsing MCP arguments as shell input", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "aster npx "));
  try {
    const args = ["--offline", "demo", "one & two", "a b", "%HOME%"];
    const env = { Path: `relative;"${root}"` };
    const node = path.join(root, "node.exe");
    const cli = path.join(root, "node_modules", "npm", "bin", "npx-cli.js");
    await mkdir(path.dirname(cli), { recursive: true });
    await writeFile(path.join(root, "npx.cmd"), "");
    expect(resolveMcpLauncher("npx", args, env)).toEqual({ command: "npx", args });
    await writeFile(node, "");
    await writeFile(cli, "");
    for (const command of ["npx", "NPX.cmd"]) {
      expect(resolveMcpLauncher(command, args, env)).toEqual({ command: node, args: [cli, ...args] });
    }
    await writeFile(path.join(root, "npx.exe"), "");
    expect(resolveMcpLauncher("npx", args, env)).toEqual({ command: "npx", args });
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});
