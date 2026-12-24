import type {
  ComputerUseArguments,
  DisplayFrame,
  DisplayFrameRequest,
  ComputerUseDriverInstallResult,
  ComputerUsePlatform,
  ComputerUseStatus,
} from "@agent/protocol";
import type { ComputerUseExecutionContext } from "./computer-application-permissions.js";

export type ComputerResponse =
  | { ok: true; value: Record<string, unknown> }
  | {
      ok: false;
      code: string;
      completedSteps?: number | undefined;
      failedStep?: number | undefined;
    };

/** Core runtime port implemented by each OS desktop-control backend. */
export interface ComputerControlPort {
  /** Platform capability only. Reading it must not enumerate devices or drivers. */
  readonly supported: boolean;
  getStatus(): ComputerUseStatus;
  start(): Promise<ComputerUseStatus>;
  stop(): void;
  releaseRun(signal: AbortSignal): void;
  takeLiveFrame?(signal: AbortSignal): Promise<{ windowId: string; value: Record<string, unknown> } | null>;
  execute(
    command: ComputerUseArguments,
    signal: AbortSignal,
    context?: ComputerUseExecutionContext,
  ): Promise<ComputerResponse>;
}

/** Extended host port including preview, window recovery, and OS driver/component setup. */
export interface DesktopComputerControlPort extends ComputerControlPort {
  getDisplayFrame?(input: DisplayFrameRequest): Promise<DisplayFrame>;
  openPreview(): Promise<ComputerUseStatus>;
  returnWindows(): Promise<ComputerUseStatus>;
  installVirtualDisplayDriver(): Promise<ComputerUseDriverInstallResult>;
}

/** OS-specific virtual display driver / component readiness and guided installer seam. */
export interface VirtualDisplayDriverProvider {
  readonly platform: ComputerUsePlatform;
  readonly backendId: string;
  readonly backendLabel: string;
  readonly installActionLabel: string | null;
  readonly missingGuidance: string;
  readonly readySummary: string;
  isReady(): boolean;
  invalidateCache(): void;
  install(): Promise<ComputerUseDriverInstallResult>;
}

export function normalizeComputerUsePlatform(platform: string = process.platform): ComputerUsePlatform {
  if (platform === "win32" || platform === "darwin" || platform === "linux") {
    return platform;
  }
  return "unsupported";
}
