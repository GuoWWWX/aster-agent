import { createElement, type ReactElement } from "react";
import type { MarkdownCalloutTone } from "@agent/markdown";
import { markdownCalloutIcon } from "./markdown-callout-icons.js";

export { markdownCalloutIcon };

/**
 * 图标按 type/tone 动态选择，因此用 createElement 而非 `<Icon />`：
 * 把查表结果赋给大写变量再当 JSX 标签用，会被识别成“在 render 中创建组件”。
 */
export function MarkdownCalloutIcon({
  type,
  tone,
  className,
}: {
  type: string;
  tone: MarkdownCalloutTone;
  className?: string;
}): ReactElement {
  return createElement(markdownCalloutIcon(type, tone), {
    "aria-hidden": "true",
    className,
  });
}
