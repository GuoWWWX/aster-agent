import {
  Bug,
  CircleCheck,
  CircleHelp,
  CircleX,
  ClipboardList,
  Info,
  Lightbulb,
  ListTree,
  MessageSquareQuote,
  MessageSquareWarning,
  OctagonAlert,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";

import type { MarkdownCalloutTone } from "@agent/markdown";

export function markdownCalloutIcon(type: string, tone: MarkdownCalloutTone): LucideIcon {
  if (type === "abstract" || type === "summary" || type === "tldr") return ClipboardList;
  if (type === "important") return MessageSquareWarning;
  if (type === "caution" || type === "danger") return OctagonAlert;
  if (type === "bug") return Bug;
  if (type === "example") return ListTree;
  if (tone === "green") return type === "success" || type === "check" ? CircleCheck : Lightbulb;
  if (tone === "amber") return type === "question" || type === "help" ? CircleHelp : TriangleAlert;
  if (tone === "red") return CircleX;
  if (tone === "slate") return MessageSquareQuote;
  return Info;
}
