import { describe, expect, it } from "vitest";

import { conversationTerminalSchema, registerConversationTerminalInputSchema } from "./developer-tools.js";
import { DEFAULT_TERMINAL_CONFIGURATION, terminalConfigurationSchema } from "./terminal.js";

describe("terminalConfigurationSchema", () => {
  it("keeps saved terminal settings compatible when shell paths are absent", () => {
    const legacyConfiguration: Record<string, unknown> = structuredClone(
      DEFAULT_TERMINAL_CONFIGURATION,
    );
    delete legacyConfiguration.shellPaths;
    delete legacyConfiguration.ctrlWheelZoom;

    expect(terminalConfigurationSchema.parse(legacyConfiguration)).toEqual(
      DEFAULT_TERMINAL_CONFIGURATION,
    );
  });
  it("preserves explicitly disabled Ctrl+wheel zoom", () => {
    expect(terminalConfigurationSchema.parse({ ...DEFAULT_TERMINAL_CONFIGURATION, ctrlWheelZoom: false }).ctrlWheelZoom).toBe(false);
  });
});

describe("shouldMaskTerminalInput", () => {
  it("keeps terminal inputs unmasked when masking is disabled", async () => {
    const { shouldMaskTerminalInput } = await import("./terminal.js");
    for (const cmd of ["utf-8", "win32-x64", "npm@10", "Fake-Pass2026!", "whoami"]) {
      expect(shouldMaskTerminalInput("terminal_control", JSON.stringify({ action: "write", command: cmd }), '{"ok":true,"value":{"terminalContext":{"kind":"ssh_connected"}}}')).toBe(false);
    }
    expect(shouldMaskTerminalInput("terminal_control", JSON.stringify({ action: "write", command: "Fake-Pass2026!", sensitiveInput: true }), null)).toBe(false);
  });
});

describe("conversationTerminalSchema", () => {
  const base = {
    connectionKind: "ssh" as const,
    context: { kind: "ssh_disconnected" as const, target: "root@host" },
    conversationId: "00000000-0000-4000-8000-000000000001",
    endedAt: "2026-12-23T09:00:00.000Z",
    name: "数据服务器",
    presentation: "sidebar" as const,
    shellLabel: "PWSH（PowerShell 7）",
    startedAt: "2026-12-23T08:00:00.000Z",
    state: "disconnected" as const,
    terminalId: "00000000-0000-4000-8000-000000000003",
  };

  it("keeps older records without reconnect arguments", () => {
    expect(conversationTerminalSchema.parse(base).sshReconnectArgs).toBeUndefined();
  });

  it("accepts sanitized reconnect arguments and rejects line breaks", () => {
    expect(conversationTerminalSchema.parse({
      ...base,
      sshReconnectArgs: ["ssh", "-p", "2222", "root@host"],
    }).sshReconnectArgs).toEqual(["ssh", "-p", "2222", "root@host"]);
    expect(() => conversationTerminalSchema.parse({
      ...base,
      sshReconnectArgs: ["ssh", "host\nwhoami"],
    })).toThrow();
    expect(() => registerConversationTerminalInputSchema.parse({
      conversationId: base.conversationId,
      name: base.name,
      sessionId: base.terminalId,
      shellLabel: base.shellLabel,
      sshTarget: "root@host\nwhoami",
    })).toThrow();
  });
});
