import { describe, expect, it } from "vitest";
import { buildSshReconnectCommand } from "./conversation-terminal-workspace.js";

describe("buildSshReconnectCommand", () => {
  it.each(["PWSH（PowerShell 7）", "Windows PowerShell", "命令提示符", "Bash"])(
    "leaves the command name and plain arguments unquoted for %s",
    (shell) => {
      // A quoted 'ssh' is a string expression in PowerShell, not a command.
      expect(buildSshReconnectCommand(["ssh", "-p", "2222", "-J", "jump@bastion", "root@10.0.0.8"], shell))
        .toBe("ssh -p 2222 -J jump@bastion root@10.0.0.8");
    },
  );

  it("quotes only the arguments a shell could reinterpret", () => {
    expect(buildSshReconnectCommand(
      ["ssh", "-i", "C:\\keys\\id ed25519", "-oUserKnownHostsFile=hosts.txt", "@host"],
      "PWSH（PowerShell 7）",
    )).toBe("ssh -i 'C:\\keys\\id ed25519' '-oUserKnownHostsFile=hosts.txt' '@host'");
    expect(buildSshReconnectCommand(["ssh", "-i", "C:\\my keys\\id", "root@host"], "命令提示符"))
      .toBe("ssh -i \"C:\\my keys\\id\" root@host");
  });

  it("rejects line breaks and cmd metacharacters instead of concatenating raw values", () => {
    expect(buildSshReconnectCommand(["ssh", "host\nwhoami"], "PowerShell")).toBeNull();
    expect(buildSshReconnectCommand(["ssh", "host%PATH%"], "命令提示符")).toBeNull();
    expect(buildSshReconnectCommand(["rm", "-rf"], "Bash")).toBeNull();
    expect(buildSshReconnectCommand(["ssh", "host'; calc; '"], "PowerShell"))
      .toBe("ssh 'host''; calc; '''");
  });
});
