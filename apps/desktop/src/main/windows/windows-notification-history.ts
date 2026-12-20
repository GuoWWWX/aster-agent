import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import path from "node:path";
import { createInterface } from "node:readline";
import source from "./notification-history.ps1";

type Result = "banner" | "quiet" | "disabled" | "fallback" | "removed";
type Worker = {
  child: ChildProcessWithoutNullStreams;
  waiting: Array<(result: Result) => void>;
  timer?: NodeJS.Timeout | undefined;
};

/** Electron has no SuppressPopup option. Keep one short-lived WinRT writer per burst.
 * The script is static, and notification content is sent as data over stdin only.
 */
export class WindowsNotificationHistory {
  private worker?: Worker | undefined;
  public constructor(private readonly appId: string) {}

  public store(id: string, xml: string): Promise<Result> {
    return this.request(id, "store", Buffer.from(xml).toString("base64"));
  }

  public remove(id: string): void {
    void this.request(id, "remove");
  }

  public dispose(): void {
    if (this.worker) this.retire(this.worker);
  }

  private request(id: string, operation: "store" | "remove", xml?: string): Promise<Result> {
    try {
      const worker = this.worker ?? this.start();
      clearTimeout(worker.timer);
      return new Promise<Result>(resolve => {
        worker.waiting.push(resolve);
        worker.timer = setTimeout(() => this.fail(worker), 4500);
        worker.child.stdin.write(JSON.stringify({ operation, id, appId: this.appId, xml }) + "\n");
      }).catch(() => { this.fail(worker); return "fallback" as const; });
    } catch {
      return Promise.resolve("fallback");
    }
  }

  private start(): Worker {
    const exe = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const child = spawn(exe, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", source],
      { windowsHide: true, stdio: "pipe" });
    const worker: Worker = { child, waiting: [] };
    this.worker = worker;
    child.stderr.resume();
    child.on("error", () => this.fail(worker));
    child.on("close", () => this.fail(worker));
    child.stdin.on("error", () => this.fail(worker));
    createInterface({ input: child.stdout }).on("line", line => {
      if (line !== "banner" && line !== "quiet" && line !== "disabled" && line !== "removed" && line !== "fallback") return;
      worker.waiting.shift()?.(line);
      if (!worker.waiting.length) {
        clearTimeout(worker.timer);
        worker.timer = setTimeout(() => this.retire(worker), 20_000);
        worker.timer.unref();
      }
    });
    return worker;
  }

  private retire(worker: Worker): void {
    if (this.worker === worker) this.worker = undefined;
    clearTimeout(worker.timer);
    worker.child.stdin.end();
  }

  private fail(worker: Worker): void {
    this.retire(worker);
    for (const resolve of worker.waiting.splice(0)) resolve("fallback");
    if (worker.child.exitCode === null && !worker.child.killed) worker.child.kill();
  }
}
