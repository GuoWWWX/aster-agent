import type { ReactElement } from "react";
import { AgentMarkdown } from "../../components/markdown/agent-markdown.js";
import { useSpokenReplies } from "./voice-playback-captions.js";

export function VoiceReplyContent({ messageId, content, streaming }: {
  messageId: string; content: string; streaming: boolean;
}): ReactElement | null {
  const spoken = useSpokenReplies((state) => state.get(messageId));
  if (spoken === undefined) return <AgentMarkdown content={content} streaming={streaming} />;
  if (spoken.length === 0) return null;
  return <div className="whitespace-pre-wrap break-words">{spoken}</div>;
}
