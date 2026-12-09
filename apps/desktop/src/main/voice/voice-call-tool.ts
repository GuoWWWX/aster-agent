import { z } from "zod";
import type { RuntimeToolContext } from "../agent/runtime-tool-context.js";
import { BUILTIN_TOOL_PLUGIN_IDS, defineToolPlugin, type AgentToolPlugin } from "../plugins/tool-plugin.js";
import type { VoiceRuntimeController } from "./voice-runtime-controller.js";

const voiceCallParametersSchema = z
  .object({
    action: z.enum(["start", "hang_up", "status"]),
    reason: z.string().trim().max(120).optional(),
  })
  .strict();

/** Exposes voice call dial, hang-up, and status controls as a built-in AI tool. */
export function createVoiceCallToolPlugin(
  voice: VoiceRuntimeController,
): AgentToolPlugin<RuntimeToolContext> {
  return defineToolPlugin({
    allowedRoles: ["conversation", "quick_coordinator"],
    disclosure: {
      mode: "deferred",
      summary: "开启、挂断或查询当前对话的本地/在线语音通话状态",
      title: "语音通话",
      toolkitId: "voice-call",
    },
    description:
      "控制当前对话的本地语音通话。用户说“给我打电话/开启语音通话/我们语音聊”时传 action=\"start\"；用户说“挂断/挂掉电话/结束通话”时传 action=\"hang_up\"；需要确认通话状态或本地语音模型是否就绪时传 action=\"status\"。",
    getPromptSummary: () =>
      "你可以使用 voice_call 工具控制当前对话的语音通话：action=\"start\" 拨打并开启语音通话，action=\"hang_up\" 立即挂断当前通话，action=\"status\" 查看通话和本地模型状态。当用户说“挂断”“结束通话”或要求“给我打电话/语音聊”时直接调用该工具。",
    id: BUILTIN_TOOL_PLUGIN_IDS.voiceCall,
    isAvailable: () => {
      const status = voice.getStatus();
      return status.supported || status.sttReady === true || status.ttsReady === true;
    },
    name: "voice_call",
    parameters: voiceCallParametersSchema,
    async execute({ args, context }) {
      const status = voice.getStatus();
      const config = voice.getConfiguration();
      const sttReady = status.sttReady === true;
      const ttsReady = status.ttsReady === true;

      if (args.action === "status") {
        return {
          action: "status",
          activeSttModelId: config.activeSttModelId,
          activeTtsModelId: config.activeTtsModelId,
          activeVoiceId: config.activeVoiceId,
          voiceDescription: voice.describeSelectedVoice(),
          sessionActive: status.sessionActive,
          sttInstalled: sttReady,
          sttMode: config.sttMode,
          sttReady,
          supported: status.supported,
          ttsInstalled: ttsReady,
          ttsMode: config.ttsMode,
          ttsReady,
        };
      }

      if (args.action === "start") {
        if (!sttReady) {
          return {
            action: "start",
            message: config.sttMode === "online"
              ? "未选择可用的在线语音识别（STT）模型，请先在「设置 → 语音通话」配置在线 STT 后再拨打。"
              : "尚未安装本地语音识别模型，请先在「设置 → 语音」下载语音识别模型后再拨打。",
            ok: false,
            reason: "stt_not_installed",
          };
        }
        await voice.startSession();
        voice.requestCall("start", context.conversationId);
        return {
          action: "start",
          hasTts: ttsReady,
          instruction: ttsReady
            ? "语音通话已接通，可以用简短自然的口语回应用户。"
            : "语音通话已开启（当前未配置可用语音合成音色，仅开启语音输入），可用简短文字回应。",
          ok: true,
          ...(args.reason === undefined ? {} : { reason: args.reason }),
          sessionActive: true,
        };
      }

      voice.requestCall("hang_up", context.conversationId);
      await voice.stopSession();
      return {
        action: "hang_up",
        instruction: "语音通话已挂断，可用简短文字确认已挂断。",
        ok: true,
        ...(args.reason === undefined ? {} : { reason: args.reason }),
        sessionActive: false,
      };
    },
  });
}
