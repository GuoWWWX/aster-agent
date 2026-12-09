import type { DesktopBridge } from "@agent/protocol";
import { createAgentTeamBridge } from "./bridge/agent-team-bridge.js";
import { createConversationBridge } from "./bridge/conversation-bridge.js";
import { createWorkspaceBridge } from "./bridge/workspace-bridge.js";

export function createDesktopBridge(): DesktopBridge {
  return {
    ...createWorkspaceBridge(),
    ...createConversationBridge(),
    ...createAgentTeamBridge(),
  };
}
