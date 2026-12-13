import { modelToolParameters, type ModelToolDefinition } from "@agent/core";
import { getToolDisplayMetadata } from "@agent/protocol";
import { z } from "zod";
import type { DeferredToolkitDescriptor } from "../plugins/tool-plugin.js";

export const MAX_CATALOG_PROMPT_CHARS = 2_800;

// The provider sees only the exact-name field. Old conversations and queued
// calls may still use the original "toolkits" argument and handler manifest.
const activationSchema = z.object({
  toolNames: z.array(z.string().trim().min(1).max(160)).max(8).optional()
    .describe("Copy the exact tool names from the text catalog. Only use a bracketed discovery ID for unlisted tools."),
  compareOnly: z.boolean().optional()
    .describe("Only if 2–8 similar names are ambiguous. Return their descriptions without loading parameters or skills."),
  deactivate: z.array(z.string().trim().min(1).max(120)).max(8).optional(),
}).strict();

export const activationInput = activationSchema.extend({ toolkits: activationSchema.shape.toolNames })
  .refine(input => input.toolNames === undefined || input.toolkits === undefined, {
    message: "Use toolNames alone.", path: ["toolNames"],
  })
  .refine(input => !input.compareOnly || (input.deactivate === undefined && input.toolNames !== undefined
    && input.toolNames.length >= 2 && new Set(input.toolNames).size === input.toolNames.length), {
    message: "Comparison requires 2–8 distinct toolNames and no deactivation.", path: ["toolNames"],
  })
  .transform(({ toolNames, toolkits, deactivate, compareOnly }) => ({
    // A model may copy the square brackets printed around a discovery ID.
    // Normalize before plugin warmup. Execution and comparison still use exact names.
    toolkits: (toolNames ?? toolkits ?? []).map(name => compareOnly ? name
      : name.replace(/^\[((?:mcp:|plugin:)?[A-Za-z0-9._-]+)\]$/u, "$1")),
    deactivate, compareOnly,
  }))
  .refine(input => input.toolkits.length > 0 || (input.deactivate?.length ?? 0) > 0, {
    message: "Provide at least one tool name or toolkit to deactivate.", path: ["toolNames"],
  });

export const activationDefinition: ModelToolDefinition = {
  name: "activate_toolkit",
  description: "Load missing parameters and linked skills for 1–8 exact names. If the inputs are known, use call_tool directly. No manual lookup required.",
  parameters: modelToolParameters(activationSchema),
};

const purpose = new Map([
  ["read_app_manual", "查阅 Aster 内置软件手册和插件目录（topic 或 query）"],
  ["office_read_document", "读取文档内容与结构"],
  ["office_write_document", "新建、写入或合并文档"],
  ["office_edit_document", "局部编辑已有文档"],
  ["office_run_script", "用脚本生成或处理文档"],
  ["office_preview_pages", "渲染页面检查排版"],
  ["browser_control", "操作内置浏览器"],
  ["local_browser_control", "操作本机浏览器"],
  ["mcp_list_tools", "查询指定 MCP 服务的工具"],
  ["mcp_call_tool", "按服务和工具名调用 MCP"],
]);

function brief(definition: ModelToolDefinition): string {
  const label = purpose.get(definition.name) ?? getToolDisplayMetadata(definition.name)?.displayName["zh-CN"];
  if (label) return label;
  return definition.description.replace(/^\[(?:Plugin|MCP) [^\]]+\]\s*/u, "")
    .replace(/\s+/gu, " ").trim().slice(0, 52);
}

const header = [
  "## 按需工具（每行是工具名和用途）",
  "根据名称和用途选工具。参数已知且所需技能已就绪时直接 call_tool({tool:\"工具名\",arguments:{}})，复用对话中已有定义。缺参数或技能时才用 activate_toolkit({toolNames:[\"工具名\"]}) 一次加载所选项。仅当多个候选难以区分时加 compareOnly:true 比较简介。方括号内的 ID 仅查未列出的工具。原生工具直接调用。",
].join("\n");

export function buildDeferredCatalog(
  toolkits: readonly DeferredToolkitDescriptor[],
  definitions: ReadonlyMap<string, ModelToolDefinition>,
  initialMcpNames?: ReadonlySet<string>,
): { text: string; mcpNames: ReadonlySet<string> } {
  const mcpNames = new Set<string>();
  // Reserve group names first but leave at least half the text budget for actual tools.
  const groups: { title: string; showTitle: boolean; names: readonly string[]; lines: string[] }[] = [];
  let remaining = MAX_CATALOG_PROMPT_CHARS - header.length - 48;
  for (const kit of toolkits) {
    const server = kit.toolkitId.startsWith("mcp:") ? ` ${kit.title.replace(/\s+/gu, " ").slice(0, 32)}` : "";
    const title = `[${kit.toolkitId}]${server}`;
    if (remaining < title.length + 3 + MAX_CATALOG_PROMPT_CHARS / 2) break;
    remaining -= title.length + 3;
    groups.push({ title, showTitle: server.length > 0, names: kit.toolNames, lines: [] });
  }

  const seen = new Set<string>();
  for (const group of groups) {
    for (const name of group.names) {
      const mcp = name.startsWith("mcp__");
      if (seen.has(name) || (mcp && initialMcpNames && !initialMcpNames.has(name))) continue;
      const definition = definitions.get(name);
      if (!definition) continue;
      seen.add(name);
      const line = `${name} ${brief(definition)}`.trimEnd();
      if (line.length + 1 > remaining) {
        group.showTitle = true;
        group.title += " …";
        // Retain the first omitted name to reproduce this boundary after MCP warmup.
        if (mcp) mcpNames.add(name);
        break;
      }
      if (mcp) mcpNames.add(name);
      remaining -= line.length + 1;
      group.lines.push(line);
    }
  }
  // A fully listed group needs no competing package ID. MCP titles identify the server.
  const lines = groups.flatMap(group => group.showTitle ? [group.title, ...group.lines] : group.lines);
  if (groups.length < toolkits.length) lines.push(`另有 ${toolkits.length - groups.length} 个工具包未列出。`);
  return { text: [header, ...lines].join("\n"), mcpNames };
}
