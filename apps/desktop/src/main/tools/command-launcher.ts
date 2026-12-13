import { spawn } from "node:child_process";
import { terminateProcessTree } from "./terminate-process-tree.js";

export type CommandLaunch = {
  executable: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
};
export type CommandEvents = {
  output(stream: "stdout" | "stderr", chunk: Buffer): void | Promise<void>;
  failed(error: Error): void;
  closed(code: number | null): void;
};
export type CommandHandle = {
  readonly pid?: number | undefined;
  stop(): Promise<void>;
};
export type CommandLauncher = (request: CommandLaunch, events: CommandEvents) => CommandHandle;

/** Only the owner of the subprocess may stop its process tree. */
export const launchCommand: CommandLauncher = (request, events) => {
  const child = spawn(request.executable, request.args, {
    cwd: request.cwd, env: request.env, detached: process.platform !== "win32",
    stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
  });
  for (const name of ["stdout", "stderr"] as const) {
    const pipe = child[name];
    pipe.on("data", (chunk: Buffer) => {
      const sent = events.output(name, chunk);
      if (sent) {
        // Do not let a fast producer fill the IPC channel when the reader is busy.
        pipe.pause();
        void sent.then(() => pipe.resume(), () => pipe.destroy());
      }
    });
  }
  child.once("error", error => events.failed(error));
  child.once("close", code => events.closed(code));
  return {
    pid: child.pid,
    async stop() {
      if (child.pid === undefined || child.exitCode != null || child.signalCode != null) return;
      try {
        await terminateProcessTree(child.pid);
      } catch (error) {
        child.kill();
        throw error;
      }
    },
  };
};
