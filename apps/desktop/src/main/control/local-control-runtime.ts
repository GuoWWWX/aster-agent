import type { LocalControlStatus } from "@agent/protocol";
import type { LocalControlServer } from "./local-control-server.js";

type ControlledServer = Pick<LocalControlServer, "start" | "publish" | "close">;

type LocalControlRuntimeOptions = {
  connectionPath: string;
  createServer: () => ControlledServer;
  envForced: boolean;
  onStarted?: (connectionPath: string) => void;
  reportError: (error: unknown) => void;
};

/** Serializes LocalControlServer lifecycle across env overrides and runtime Settings toggles. */
export class LocalControlRuntime {
  private server: ControlledServer | undefined;
  private desiredSettingEnabled = false;
  private closed = false;
  private transition: Promise<void> = Promise.resolve();
  private readonly connectionPath: string;
  private readonly createServer: () => ControlledServer;
  private readonly envForced: boolean;
  private readonly onStarted: ((connectionPath: string) => void) | undefined;
  private readonly reportError: (error: unknown) => void;

  public constructor(options: LocalControlRuntimeOptions) {
    this.connectionPath = options.connectionPath;
    this.createServer = options.createServer;
    this.envForced = options.envForced;
    this.onStarted = options.onStarted;
    this.reportError = options.reportError;
  }

  public sync(settingEnabled: boolean): Promise<void> {
    this.desiredSettingEnabled = settingEnabled;
    return this.enqueueTransition();
  }

  public async getStatus(): Promise<LocalControlStatus> {
    await this.transition;
    return {
      connectionPath: this.server === undefined ? null : this.connectionPath,
      enabled: this.envForced || this.desiredSettingEnabled,
      envForced: this.envForced,
      running: this.server !== undefined,
    };
  }

  public publish(event: unknown): void {
    this.server?.publish(event);
  }

  public close(): Promise<void> {
    this.closed = true;
    return this.enqueueTransition();
  }

  private enqueueTransition(): Promise<void> {
    const next = this.transition.then(() => this.applyDesiredState());
    this.transition = next.catch(() => undefined);
    return next;
  }

  private async applyDesiredState(): Promise<void> {
    const shouldRun = !this.closed && (this.envForced || this.desiredSettingEnabled);
    if (shouldRun) {
      if (this.server !== undefined) return;
      const server = this.createServer();
      try {
        await server.start(this.connectionPath);
        if (this.closed || (!this.envForced && !this.desiredSettingEnabled)) {
          await server.close();
          return;
        }
        this.server = server;
        this.onStarted?.(this.connectionPath);
      } catch (error) {
        this.reportError(error);
        throw error;
      }
      return;
    }

    const active = this.server;
    if (active === undefined) return;
    this.server = undefined;
    try {
      await active.close();
    } catch (error) {
      this.reportError(error);
      throw error;
    }
  }
}
