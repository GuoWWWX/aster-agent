import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import {
  companionStateSnapshotSchema,
  type CompanionProfile,
  type CompanionStateSnapshot,
} from "@agent/protocol";

export function createDefaultGlobalCompanion(nowIso: string): CompanionProfile {
  return {
    id: "global-companion",
    name: "云朵管家",
    avatar: { kind: "preset", preset: "cloud" },
    role: "全项目常驻管家",
    instructions: [
      "你是用户的全局常驻管家，工作在快速并行协作模式，可跨授权的本地项目并行处理任务。",
      "用户连续发送任务时，按先受理当前任务再并行的原则推进；涉及特定本地项目代码读写或命令执行时，通过 spawn_subagent 并传入目标项目的 projectId 委派处理。",
      "若收到监听器事件（例如本地文件变化、微信/邮箱消息通知或网页监控变化），先快速识别意图，再根据授权与上下文直接回应关键结论。",
    ].join("\n"),
    projectScope: { mode: "all" },
    permissionMode: "full_access",
    skillIds: [],
    enabled: true,
    isDefault: true,
    conversationId: null,
    quotaCircuitOpen: false,
    quotaPausedReason: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export class CompanionStore {
  public constructor(
    private readonly filePath: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  public read(): CompanionStateSnapshot {
    if (!existsSync(this.filePath)) {
      const seeded: CompanionStateSnapshot = {
        version: 1,
        companions: [createDefaultGlobalCompanion(this.now().toISOString())],
        watchers: [],
      };
      this.write(seeded);
      return seeded;
    }
    const raw = JSON.parse(readFileSync(this.filePath, "utf8")) as unknown;
    const parsed = companionStateSnapshotSchema.parse(raw);
    if (parsed.companions.length === 0) {
      const withDefault: CompanionStateSnapshot = {
        ...parsed,
        companions: [createDefaultGlobalCompanion(this.now().toISOString())],
      };
      this.write(withDefault);
      return withDefault;
    }
    return parsed;
  }

  public write(snapshot: CompanionStateSnapshot): void {
    const validated = companionStateSnapshotSchema.parse(snapshot);
    mkdirSync(path.dirname(this.filePath), { recursive: true });
    writeFileSync(this.filePath, `${JSON.stringify(validated, null, 2)}\n`, "utf8");
  }
}
